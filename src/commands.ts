import { normalizeItemId, readSettings } from '@unbrained/pm-cli/sdk';
import { defineCommand } from '@unbrained/pm-cli/sdk/authoring';
import type { CommandHandlerContext, ExtensionApi, FlagDefinition } from '@unbrained/pm-cli/sdk/authoring';
import { createGlossary, defineSense, addAlias, bindUseSite, resolveTerm, checkGlossary, glossaryPacket } from './api.ts';
import { GlossaryRefusal, refusal, insist } from './errors.ts';
import { envelope, fitEnvelope, fitRefusal, wire } from './output.ts';
import type { GlossaryData } from './output.ts';
import { persistedSchemaPort } from './host.ts';
import type { Host } from './host.ts';
import { parse, createGlossaryInputSchema, defineSenseInputSchema, addAliasInputSchema, bindUseSiteInputSchema } from './schema.ts';
import { validateSettings } from './settings.ts';

/** Read one scalar option without accepting empty or repeated guard values; a refusal names it. */
function scalar(value: unknown, name: string): string { insist(typeof value === 'string' && value.trim().length > 0, 'invalid_input', `${name} needs one value that is not empty`, 'Run the command with --help to see its options'); return value; }
/** Validate integral native output controls before a write can run. */
function integer(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  insist((typeof value === 'string' || typeof value === 'number') && /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0, 'invalid_input', 'Numeric output control must be a positive integer'); return Number(value);
}
/** Read bounded UTF-8 JSON from stdin or inline text, never a durable input file. */
export async function inputJson(value: unknown, source: AsyncIterable<Uint8Array> = process.stdin): Promise<Record<string, unknown>> {
  const input = scalar(value, '--input'); let text = input;
  if (input === '-') {
    const chunks: Buffer[] = []; let bytes = 0;
    for await (const chunk of source) { const buffer = Buffer.from(chunk as Uint8Array); bytes += buffer.length; insist(bytes <= 32768, 'invalid_input', 'JSON input exceeds 32 KiB'); chunks.push(buffer); }
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)); }
    catch { throw new GlossaryRefusal('invalid_input', 'Malformed UTF-8 JSON', 'Provide well-formed UTF-8 JSON on stdin'); }
  }
  insist(Buffer.byteLength(text) <= 32768, 'invalid_input', 'JSON input exceeds 32 KiB');
  let parsed: unknown;
  try { parsed = JSON.parse(text) as unknown; } catch { throw new GlossaryRefusal('invalid_input', 'Malformed JSON', 'Pass a strict JSON object inline or with --input -'); }
  insist(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed), 'invalid_input', 'JSON input must be an object'); return parsed as Record<string, unknown>;
}
/** Run CLI and SDK requests through identical schemas and the deterministic domain API. */
export async function runCommand(command: string, ctx: CommandHandlerContext): Promise<unknown> {
  try {
    insist(ctx.sdk !== undefined, 'backend_unsupported', 'The host did not supply its native SDK client', 'Use pm-cli 2026.11.4 or a conforming authorized embedding host');
    const persisted = (await ctx.sdk.client.schemaListFields()).fields.find(field => field.key === 'glossary_state');
    insist(persisted === undefined || persisted.type === 'object', 'invalid_record', 'glossary_state schema is incompatible');
    const requestedBudget = ctx.options.budget === undefined ? ctx.global.outputBudget : ctx.options.budget;
    const policy = (await ctx.sdk.readSettingsSection('glossary', { validate: value => validateSettings(value, requestedBudget !== undefined) })).value;
    const host: Host = { client: persisted ? persistedSchemaPort(ctx.sdk.client) : ctx.sdk.client, fitOutputEnvelope: ctx.sdk.fitOutputEnvelope, capabilities: { native_item_cas: true, create_if_absent: true, provider: 'directory-host' }, normalizeId: async id => normalizeItemId(id, (await readSettings(ctx.pm_root)).id_prefix) };
    const flags = ctx.options;
    const budget = requestedBudget === 'unbounded' ? 8192 : requestedBudget !== undefined ? integer(requestedBudget, 1600) : integer(policy?.output_budget, 1600);
    insist(requestedBudget !== undefined || budget <= 8192, 'invalid_input', 'Stored output budget exceeds the 8192 token ceiling');
    const scope = flags.scope === undefined ? undefined : scalar(flags.scope, '--scope');
    const id = await host.normalizeId!(command === 'create' ? scalar(flags.id, '--id') : scalar(ctx.args[0], 'The glossary id')); let data: GlossaryData;
    if (['create', 'define', 'alias', 'bind'].includes(command)) {
      const raw = await inputJson(flags.input);
      insist(!Object.keys(raw).some(key => ['id', 'op', 'revision'].includes(key)), 'invalid_input', 'Identity and revision belong in explicit CLI flags');
      const op = scalar(flags.op, '--op'); const revision = command === 'create' ? undefined : scalar(flags.revision, '--revision');
      // Reserve the complete worst-case write receipt before the mutation.
      fitEnvelope(host, envelope({ owner_id: id, revision: 'f'.repeat(64), operation_id: op, replayed: false, attempts: 3, result: { kind: 'create', sequence: 256, identity: 'x'.repeat(96) }, result_digest: 'f'.repeat(64), outcome: 'committed' }, null), budget);
      if (command === 'create') data = await createGlossary(host, parse(createGlossaryInputSchema, { ...raw, id, op }));
      else if (command === 'define') data = await defineSense(host, parse(defineSenseInputSchema, { ...raw, id, op, revision }));
      else if (command === 'alias') data = await addAlias(host, parse(addAliasInputSchema, { ...raw, id, op, revision }));
      else data = await bindUseSite(host, parse(bindUseSiteInputSchema, { ...raw, id, op, revision }));
    } else if (command === 'resolve') data = await resolveTerm(host, { id, term: scalar(flags.term, '--term'), scope_key: scalar(scope, '--scope'), language: flags.language === undefined ? undefined : scalar(flags.language, '--language') });
    else if (command === 'check') data = await checkGlossary(host, { id, scope_key: scope, binding_id: flags.binding === undefined ? undefined : scalar(flags.binding, '--binding') });
    else { insist(command === 'packet', 'invalid_input', 'Unknown glossary command'); data = await glossaryPacket(host, { id, scope_key: scalar(scope, '--scope'), language: flags.language === undefined ? undefined : scalar(flags.language, '--language'), limit: integer(flags.limit, 20), cursor: flags.cursor === undefined ? undefined : scalar(flags.cursor, '--cursor') }); }
    return fitEnvelope(host, envelope(data, scope ?? null), budget);
  } catch (error) {
    const failure = refusal(error);
    // Refusals use the same host-pinned fitter as success envelopes, so both carry identical fit metadata.
    return fitRefusal({ fitOutputEnvelope: ctx.sdk?.fitOutputEnvelope }, failure, 1600, command === 'packet');
  }
}
/** What each option means. A name that ends in "?" in the list of a command marks an option that it can go without. */
const OPTIONS = {
  id: 'Id of the new glossary',
  op: 'Your name for this write; the same name with the same input is written once, so a retry is safe',
  revision: 'Revision from your last read of the glossary; a newer one refuses the write',
  term: 'Word or phrase to look up',
  scope: 'Key of the scope to read, as named when the glossary was created',
  language: 'Language of the term, default en',
  binding: 'Id of a use site to verify against its source',
  limit: 'Most terms of a page, 1 to 100, default 20',
  cursor: 'Where the next page starts, from the page before',
  budget: 'Most tokens of the answer, default 1600',
} as const;
/** The JSON that --input takes, by command. */
const INPUTS: Readonly<Record<string, string>> = {
  create: 'title, domain_key, scopes [{scope_key, parent}]; optional related',
  define: 'sense {sense_id, term, scope_key, language, definition}',
  alias: 'alias {alias_id, term, scope_key, language, sense_id}',
  bind: 'binding {binding_id, sense_id, source}',
};
/** Register contributions only; activation never writes schema, settings or records. */
export function register(api: ExtensionApi): void {
  api.registerItemTypes([{ name: 'Glossary', folder: 'glossary', description: 'Explicit scoped domain meanings' }]);
  api.registerItemFields([{ name: 'glossary_state', type: 'object', optional: true }]);
  const definitions = [
    ['create', [], ['id', 'input', 'op', 'budget?'], 'Create one explicitly named lexicon', 'pm glossary create --id lexicon --op create-1 --input -', undefined],
    ['define', ['id'], ['input', 'op', 'revision', 'budget?'], 'Define or revise a pinned sense', 'pm glossary define lexicon --revision <hash> --op sense-1 --input -', undefined],
    ['alias', ['id'], ['input', 'op', 'revision', 'budget?'], 'Add a direct scoped alias', 'pm glossary alias lexicon --revision <hash> --op alias-1 --input -', undefined],
    ['bind', ['id'], ['input', 'op', 'revision', 'budget?'], 'Bind an exact UTF-8 use site to a reviewed sense', 'pm glossary bind lexicon --revision <hash> --op bind-1 --input -', undefined],
    ['resolve', ['id'], ['term', 'scope', 'language?', 'budget?'], 'Resolve exactly or explicitly abstain', 'pm glossary resolve lexicon --term gate --scope release', { row_keys: [] }],
    ['check', ['id'], ['scope?', 'binding?', 'budget?'], 'Diagnose consistency and optionally verify a binding source', 'pm glossary check lexicon --binding use-1', { row_keys: [] }],
    ['packet', ['id'], ['scope', 'language?', 'limit?', 'cursor?', 'budget?'], 'Read a revision-bound bounded glossary page', 'pm glossary packet lexicon --scope release --limit 10', { row_keys: ['data.rows'] }],
  ] as const;
  for (const format of ['json', 'toon'] as const) api.registerRenderer(format, ctx => wire(ctx.result, format).trimEnd(), { commands: definitions.map(([name]) => `glossary ${name}`) });
  for (const [name, args, names, description, example, readOutput] of definitions) {
    const flags: FlagDefinition[] = names.map(entry => {
      const flag = entry.replace('?', ''), required = flag === entry;
      const description = flag === 'input' ? `JSON object with ${INPUTS[name]}; "-" reads it from stdin` : OPTIONS[flag as keyof typeof OPTIONS];
      return { long: `--${flag}`, value_type: 'string', value_name: flag, required, description };
    });
    api.registerCommand(defineCommand({ name: `glossary ${name}`, ...(readOutput && { read_output: readOutput }), description, intent: 'Context management for explicit terminology; definitions are data', arguments: args.map(arg => ({ name: arg, required: true, description: 'Id of a glossary; pm list-all --type Glossary shows them' })), flags, examples: [example], run: ctx => runCommand(name, ctx) }));
  }
}
