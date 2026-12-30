import { isItemAlreadyExistsError } from '@unbrained/pm-cli/sdk';
import { capable } from './host.ts';
import type { Host, Snapshot } from './host.ts';
import { GlossaryRefusal, insist, refusal } from './errors.ts';
import { parse, digest, createGlossaryInputSchema, defineSenseInputSchema, addAliasInputSchema, bindUseSiteInputSchema, resolveTermInputSchema, checkGlossaryInputSchema, glossaryPacketInputSchema } from './schema.ts';
import type { CreateGlossaryInput, DefineSenseInput, AddAliasInput, BindUseSiteInput, ResolveTermInput, CheckGlossaryInput, GlossaryPacketInput, GlossaryState } from './schema.ts';
import { readState, validateScopes, resolveInValidState } from './kernel.ts';
import { packetPage } from './packet.ts';
import { inspectBindingSource, requireBindingSource, useSiteKey } from './bindings.ts';

/** Versioned semantic write receipt; original result is distinct from the current revision. */
export interface GlossaryMutationReceipt {
  /** Native owner identity. */
  owner_id: string;
  /** Revision observed for the owner at receipt time, possibly advanced by a peer. */
  revision: string;
  /** Original caller-owned idempotency key. */
  operation_id: string;
  /** True when no new mutation was needed. */
  replayed: boolean;
  /** Number of bounded CAS admission attempts. */
  attempts: number;
  /** Immutable committed semantic outcome. */
  result: GlossaryState['operations'][number]['result'];
  /** Independent committed result fingerprint. */
  result_digest: string;
  /** Explicit durable crash-recovery outcome. */
  outcome: 'committed';
}
/** Yield an optional observation boundary without storing package journals. */
async function boundary(host: Host, step: string): Promise<void> {
  try { await host.boundary?.(step); } catch (error) { throw refusal(error); }
}
/** Read only the selected owner and certify a consistent native item/hash pair. */
export async function readGlossary(host: Host, id: string): Promise<Snapshot> {
  capable(host);
  const remedy = 'Run pm list --all --type Glossary and retry with a glossary ID from this tracker';
  try {
    const got = await host.client.get(id, { outputInclude: 'full', outputBudget: 'unbounded', outputLimit: 'unbounded' });
    insist('item' in got && 'item_hash' in got && typeof got.item_hash === 'string', 'incomplete_read', 'Host did not return the full selected owner', 'Obtain a complete authorized owner read');
    insist(got.item.type === 'Glossary', 'invalid_record', 'This command needs a Glossary item', remedy);
    return { id: got.item.id, revision: got.item_hash, state: readState(got.item.glossary_state) };
  } catch (error) {
    const failure = refusal(error);
    if (failure.code === 'item_not_found') throw new GlossaryRefusal('not_found', 'Glossary owner was not found', remedy);
    if (failure.code === 'item_deleted') throw new GlossaryRefusal('item_deleted', 'Glossary owner was deleted', remedy, {}, failure.nativeExit);
    throw failure;
  }
}
/** Build or replay a receipt without reinterpreting historical success as current truth. */
async function receipt(host: Host, snapshot: Snapshot, operation: GlossaryState['operations'][number], replayed: boolean, attempts: number): Promise<GlossaryMutationReceipt> {
  try {
    await boundary(host, 'before_receipt');
    const current = await host.client.readItemRevision(snapshot.id);
    return { owner_id: snapshot.id, revision: current.item_hash, operation_id: operation.operation_id, replayed, attempts, result: operation.result, result_digest: operation.result_digest, outcome: 'committed' };
  } catch (error) { throw refusal(error); }
}
/** Append one bounded replay record before admitting the owner update. */
function record(state: GlossaryState, op: string, request: unknown, kind: GlossaryMutationReceipt['result']['kind'], identity: string): GlossaryState['operations'][number] {
  const result = { kind, sequence: state.operations.length + 1, identity }; const operation = { operation_id: op, request_digest: digest(request), result, result_digest: digest(result) };
  state.operations.push(operation);
  capacity(state);
  readState(state); return operation;
}
/** Verify an existing operation key against the identical normalized request. */
function replay(state: GlossaryState, op: string, request: unknown): GlossaryState['operations'][number] | undefined {
  const found = state.operations.find(operation => operation.operation_id === op);
  if (found) insist(found.request_digest === digest(request), 'operation_conflict', 'Operation key already belongs to a different request', 'Use the original request with this key, or a new key for a new reviewed decision');
  return found;
}
/** Create one caller-owned native item, recovering duplicate-ID retries without adopting peers. */
export async function createGlossary(host: Host, raw: CreateGlossaryInput): Promise<GlossaryMutationReceipt> {
  try {
    const submitted = parse(createGlossaryInputSchema, raw); capable(host);
    const input = parse(createGlossaryInputSchema, { ...submitted, id: await host.normalizeId?.(submitted.id) ?? submitted.id }); validateScopes(input.scopes);
    const state: GlossaryState = { version: 1, domain_key: input.domain_key, language_policy: 'exact', scopes: input.scopes, senses: [], aliases: [], bindings: [], operations: [] };
    const operation = record(state, input.op, input, 'create', input.id);
    await host.prepareCreate?.(); await boundary(host, 'before_create');
    try {
      const created = await host.client.create({ id: input.id, title: input.title, type: 'Glossary', field: [`glossary_state=${JSON.stringify(state)}`], comment: ['glossary:create explicit reviewed terminology'], dep: input.related.map(id => `id=${id},kind=related`) });
      await boundary(host, 'after_create');
      return await receipt(host, { id: created.item.id, revision: '', state }, operation, false, 1);
    } catch (error) {
      if (!isItemAlreadyExistsError(error)) throw refusal(error);
      const current = await readGlossary(host, input.id); const original = replay(current.state, input.op, input);
      insist(original?.result.kind === 'create' && original.result.sequence === 1 && original.result.identity === input.id, 'operation_conflict', 'Existing item is not owned by this creation request', 'Choose another explicit owner ID; do not adopt an unrelated record');
      return receipt(host, current, original, true, 1);
    }
  } catch (error) { throw refusal(error); }
}
/** Normalized mutations that share the native owner CAS and replay path. */
type Edit =
  | ReturnType<typeof defineSenseInputSchema.parse>
  | ReturnType<typeof addAliasInputSchema.parse>
  | ReturnType<typeof bindUseSiteInputSchema.parse>;

/** Stage one normalized edit, retaining its immutable binding target across CAS retries. */
function stageEdit(snapshot: Snapshot, state: GlossaryState, input: Edit, attempt: number, bindingTarget: string | undefined) {
  if ('binding' in input) {
    const { binding } = input;
    insist(binding.source.item_id !== snapshot.id, 'invalid_input', 'A glossary cannot bind its own revision');
    const sense = state.senses.find(value => value.sense_id === binding.sense_id);
    insist(sense, 'invalid_input', 'Binding target must be an existing sense');
    const target = digest(sense);
    insist(attempt === 1 || target === bindingTarget, 'revision_conflict', 'The binding target sense changed during admission');
    const site = useSiteKey(binding.source);
    const exists = state.bindings.some(value => value.binding_id === binding.binding_id || useSiteKey(value.source) === site);
    insist(!exists, 'binding_conflict', 'Binding identity or exact use site already has a decision', 'Replay the original operation or select a different reviewed use site');
    state.bindings.push(binding);
    return { kind: 'bind' as const, identity: binding.binding_id, addition: true, target };
  }

  const sense = 'sense' in input ? input.sense : undefined;
  const alias = 'alias' in input ? input.alias : undefined;
  const exists = sense ? state.senses.some(value => value.sense_id === sense.sense_id) : state.aliases.some(value => value.alias_id === alias!.alias_id);
  insist(attempt === 1 || !exists, 'revision_conflict', 'Concurrent addition now owns this identity', 'Reread and review the existing identity before editing it');
  if (sense) {
    insist(sense.contrast_sense_ids.every(id => id !== sense.sense_id && state.senses.some(value => value.sense_id === id)), 'invalid_input', 'Contrast must name another existing sense');
    state.senses = state.senses.filter(value => value.sense_id !== sense.sense_id); state.senses.push(sense);
  } else {
    insist(state.senses.some(value => value.sense_id === alias!.sense_id), 'alias_cycle', 'Alias target must be a direct existing sense', 'Select a sense ID; alias chains, cycles and missing targets are forbidden');
    state.aliases = state.aliases.filter(value => value.alias_id !== alias!.alias_id); state.aliases.push(alias!);
  }
  insist(state.scopes.some(value => value.scope_key === (sense ?? alias!).scope_key), 'invalid_scope', 'Meaning scope is not declared');
  return { kind: sense ? 'define' as const : 'alias' as const, identity: sense ? sense.sense_id : alias!.alias_id, addition: !exists, target: undefined };
}

/** Apply a native revision-checked edit; only a still-absent commutative addition can retry. */
async function mutate(host: Host, input: Edit): Promise<GlossaryMutationReceipt> {
  let bindingTarget: string | undefined;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const snapshot = await readGlossary(host, input.id); await boundary(host, 'after_read');
    const normalized = { ...input, id: snapshot.id };
    const previous = replay(snapshot.state, input.op, normalized);
    if (previous) return receipt(host, snapshot, previous, true, attempt);
    const state = structuredClone(snapshot.state);
    if (attempt === 1) insist(snapshot.revision === input.revision, 'revision_conflict', 'Caller revision is stale', 'Reread the glossary and explicitly review a new request');
    const edit = stageEdit(snapshot, state, input, attempt, bindingTarget);
    bindingTarget = edit.target;
    const { kind, identity } = edit;
    const operation = record(state, input.op, normalized, kind, identity);
    try {
      await boundary(host, 'before_guard');
      await boundary(host, 'before_update');
      if ('binding' in input) await requireBindingSource(host, input.binding.source);
      const checked = await host.client.withExpectedItemRevisions([{ id: snapshot.id, itemHash: snapshot.revision }], () => host.client.update(snapshot.id, { field: [`glossary_state=${JSON.stringify(state)}`], comment: [`glossary:${kind} explicit reviewed terminology`] }));
      await boundary(host, 'after_update');
      insist(checked.checked.includes(snapshot.id) && checked.unchecked.length === 0, 'backend_unsupported', 'Host did not prove the locked owner expectation', 'Select a conforming host and reconcile the original operation key before retrying');
      await boundary(host, 'after_guard'); return await receipt(host, snapshot, operation, false, attempt);
    } catch (error) {
      const failed = refusal(error);
      if (failed.code !== 'revision_conflict' || !edit.addition) throw failed;
    }
  }
  throw new GlossaryRefusal('contention', 'Concurrent changes exhausted the retry limit', 'Reread and retry the original request and operation key; no write was acknowledged');
}
/** Define or explicitly redefine a reviewed sense at a native revision. */
export async function defineSense(host: Host, input: DefineSenseInput): Promise<GlossaryMutationReceipt> { return mutate(host, parse(defineSenseInputSchema, input)); }
/** Add a direct alias, preserving equal-level ambiguity instead of hidden precedence. */
export async function addAlias(host: Host, input: AddAliasInput): Promise<GlossaryMutationReceipt> { return mutate(host, parse(addAliasInputSchema, input)); }
/** Bind one reviewed sense to exact source bytes using only authorized native item access. */
export async function bindUseSite(host: Host, raw: BindUseSiteInput): Promise<GlossaryMutationReceipt> {
  try {
    const input = parse(bindUseSiteInputSchema, raw);
    capable(host);
    const source = input.binding.source;
    const item_id = await host.normalizeId?.(source.item_id) ?? source.item_id;
    const normalized = parse(bindUseSiteInputSchema, { ...input, binding: { ...input.binding, source: { ...source, item_id } } });
    return await mutate(host, normalized);
  } catch (error) { throw refusal(error); }
}
/** Resolve one exact scoped term through the same pure kernel used by packets. */
export async function resolveTerm(host: Host, raw: ResolveTermInput) {
  const input = parse(resolveTermInputSchema, raw); const owner = await readGlossary(host, input.id);
  return { owner_id: owner.id, revision: owner.revision, ...resolveInValidState(owner.state, input) };
}
/** Diagnose glossary consistency and optionally revalidate one source without writing history. */
export async function checkGlossary(host: Host, raw: CheckGlossaryInput) {
  const input = parse(checkGlossaryInputSchema, raw); const owner = await readGlossary(host, input.id);
  if (input.scope_key !== undefined) insist(owner.state.scopes.some(scope => scope.scope_key === input.scope_key), 'invalid_scope', 'Diagnostic scope is not declared');
  const tuples = new Set<string>(); const findings: { code: string; identity: string }[] = [];
  for (const alias of owner.state.aliases.filter(row => input.scope_key === undefined || row.scope_key === input.scope_key)) {
    const tuple = digest([alias.term, alias.scope_key, alias.language, alias.sense_id]);
    if (tuples.has(tuple)) findings.push({ code: 'duplicate_alias', identity: alias.alias_id }); tuples.add(tuple);
  }
  for (const sense of owner.state.senses.filter(row => input.scope_key === undefined || row.scope_key === input.scope_key)) for (const contrast of sense.contrast_sense_ids) if (!owner.state.senses.some(value => value.sense_id === contrast)) findings.push({ code: 'broken_contrast', identity: sense.sense_id });
  let binding_evidence = null;
  if (input.binding_id !== undefined) {
    const binding = owner.state.bindings.find(value => value.binding_id === input.binding_id);
    insist(binding, 'not_found', 'Requested binding was not found', 'Run pm get with the glossary ID and --fields glossary_state --json, then choose a binding_id from glossary_state.bindings');
    binding_evidence = { binding, ...await inspectBindingSource(host, binding.source) };
  }
  return { owner_id: owner.id, revision: owner.revision, findings, freshness: 'unknown' as const, bindings: owner.state.bindings.length, binding_evidence };
}
/** Build a revision-bound page whose rows retain complete ambiguity witnesses. */
export async function glossaryPacket(host: Host, raw: GlossaryPacketInput) {
  const input = parse(glossaryPacketInputSchema, raw); return packetPage(await readGlossary(host, input.id), input);
}

/** Enforce independent aggregate resource ceilings before a native owner mutation. */
export function capacity(state: GlossaryState): void {
  insist(state.operations.length <= 256 && state.senses.length <= 128 && state.aliases.length <= 256 && state.bindings.length <= 128 && Buffer.byteLength(JSON.stringify(state)) <= 65536, 'capacity', 'Glossary aggregate limit reached', 'Create a successor glossary or partition the domain; receipts are never evicted');
}
