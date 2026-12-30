# Architecture

The durable unit is one native `Glossary` owner item in `glossary/`. Native title and description name the lexicon; related dependencies link consuming tasks. The registered object field `glossary_state` holds all authoritative terminology and idempotency data. Native comments and append-only item history retain attribution and reviewed mutations. No package journal, counter, global registry or local item-path API exists.

State version 1 contains `domain_key`, exact language policy, an explicit scope tree, senses, direct aliases, exact use-site bindings and replay receipts. Owners previously written with an empty binding collection remain readable as-is. Strict exported schemas validate normalized submissions and complete stored reads. Native schema registration is extension contribution only. The directory adapter provisions missing native project schema only on explicit creation and refuses incompatible definitions. Unknown versions refuse without rewriting anything.

The scope graph is a single-root parent tree with unique keys, at most 64 nodes and eight levels. Sense and alias scope references must exist. Resolution checks exact surface and language in the requested scope, then parents, stopping at the first level containing a match. A set of sense IDs deduplicates aliases that point to the same sense; all different senses survive. Candidates sort by stable sense ID. No Unicode normalization, case folding, language fallback, fuzzy inference, timestamps or model ranking is applied. Contrast IDs identify different existing senses; diagnostics can report broken references in older structurally readable records.

Aliases have their own identities, surface, language and scope, and point directly to a sense ID. Alias chains, missing targets and cycles cannot be created. A same-level direct term and an alias to another sense create explicit ambiguity. A parent alias cannot defeat a nearer direct term. Unknown and ambiguous outcomes both abstain, but distinguish absence from a witnessed collision.

Each mutation reads its authorized aggregate owner. A fresh binding also reads its selected source field. Native `get` returns the selected full owner document and `item_hash`. The reducer constructs the next complete namespaced object, preserving all peer-owned native fields. `withExpectedItemRevisions([{id,itemHash}], () => client.update(...))` compares under the SDK's native mutation lock; the update includes both the object and an audit comment. Checked receipts must name the owner and have no unchecked expectations. The package never approximates CAS with an unconditional update or its own mutex.

The directory adapter uses the declared custom-field option for persisted project schemas; extension-host dispatch uses its registered field route. Both paths execute native create/update and native revision scopes. Observation callbacks run outside that scope: native scopes advance after their own writes, so nesting an unrelated peer write inside the callback could incorrectly advance the outer expectation. The callback is not an authorization hook or transaction boundary.

Creation requires a caller-owned native ID and uses native create-if-absent. Duplicate-ID recovery validates the stored Glossary schema and the first creation operation/request digest. An unrelated item or different request refuses. Replay keys map to canonical request and committed semantic result digests. Both sides pass the same strict normalizers: stable identifiers and hashes trim; hashes lowercase; lexical surfaces preserve exact Unicode, case and whitespace. JSON object keys sort for hashing; array order remains meaningful. The directory and CLI adapters use the public SDK item-ID normalizer before creation; existing-owner request digests use the canonical ID returned by the native read. Injected providers supply their own identity normalizer or require canonical IDs. Unprefixed and canonical retries therefore share one request identity.

Same key plus identical normalized request returns the original result without appending history, alongside the current observed owner hash. Same key with different content refuses. Commutative additions may retry a lost CAS at most three times, using the original key. A now-owned sense, alias, binding identity or exact use site refuses. Explicit edits and stale decisions never rebase. Every public read/guard/update/receipt boundary has an interleaving or crash test. Two OS processes exercise the native lock separately. An interrupted result may be committed, not committed, or unknown; read-back by original key converges without duplicate audit events. Native history is not rolled back or repaired.

Limits are 128 senses, 256 aliases, 128 bindings, 256 replay receipts, 64 KiB current canonical JSON state, 2,000 Unicode code points per definition, and 8 immutable provenance references per sense. Bounds refuse before owner mutation; successful replay keys never evict. Partition a domain or create an explicit successor when capacity is exhausted. The native history can be larger than current state; retention and redaction remain host policy.

Each binding chooses an existing sense and records one distinct `(item_id,item_hash,field_pointer,start_byte,end_byte)` location and the raw span SHA-256. Before each guarded owner write, only the authorized source field and its hash are requested from the same native item read. The owner CAS serializes concurrent owner changes. A retry requires an unclaimed site, the same target sense content and a new successful read of the pinned source revision. The binding records a point-in-time source observation. A source edit after that observation leaves the recorded evidence historical and becomes visible on the next check. Replays return the committed decision without rereading the source.

`check` reports duplicate alias tuples and broken contrasts and can explicitly revalidate one binding. Source reads distinguish changed revisions, missing and inaccessible items, and byte evidence mismatches without echoing source text or private host diagnostics. A sense can also carry `entity_ref`. Creation accepts `related` item IDs to link consuming work. General sense provenance names `{item_id,item_hash,field_pointer,citation_id?}` and its freshness remains unknown. Invalid scopes and corrupt owner records refuse with remedies.

The SDK host supplies a PmClient-shaped port, authorization and provider conformance evidence. Kernels use no tracker root, filesystem, Git, shell, network or model. The directory adapter uses the public root-oriented PmClient. The identical public request API accepts injected lifecycle ports, but an arbitrary provider is not certified by method presence. Missing native CAS/create-if-absent guarantees refuse `backend_unsupported` before storage access. Additional provider certification remains blocked on upstream issues 1399, 1587 and 1588 and owner-supplied conformance evidence. No hosted backend or database is contacted by this package.

TOON and JSON are scoped native renderer contributions for the same versioned typed envelope. SDK `fitOutputEnvelope` measures both exact serializations, including newline framing and its self-accounting receipt. Mandatory metadata, candidate IDs and definitions, safety warnings, source revisions and ambiguity witnesses never truncate. Optional excerpt omission is unnecessary in this slice because no source excerpts are emitted. The default is 1,600 estimated tokens, with a 32 KiB hard ceiling per envelope. Packets page whole resolution rows, default 20, max 100. Opaque cursors use the public SDK codec and bind native owner revision, query digest, offset, denominator and projection; changing any query component or state refuses instead of mixing versions. Refusals use the same output envelope and native `exit_code` contract, with bounded diagnostic metadata and a concrete remedy.

Privacy checks happen before any submitted content enters history. The public SDK secret scanner detects credential shapes. Additional input guards reject private home paths, common email shapes (email detection is a heuristic), control/bidi sequences, malformed Unicode, executable expressions, prototype keys, cyclic values and excess nesting/size. Ordinary technical vocabulary and instruction-like prose remain inert data. Stored reads validate schema without retroactively imposing new submission policy; serializers escape unsafe historical control bytes. The local collaboration trust boundary does not authenticate authors or add access control.

Verification uses real non-git SDK trackers, not SDK storage mocks. A seeded independent scope oracle compares 500 random operation sequences with SDK read-back, including exact whitespace, relationships and older replays. Public corpus definitions are manually reviewed gold data authored independently from the resolver, pinned to source commits and passage digests. This is an explicit declared-scope correctness sample, not an independent human review or a universal language claim. Instrumentation inventories every emitted production module and counts independent statements/branches/functions/lines. Packed acceptance captures one archive and exercises it with npm, Bun, npx and bunx with Git absent. Development/release tooling uses Git independently from runtime behavior.

The host validates output controls before invoking command handlers. `glossary resolve` and `glossary check` declare singleton envelopes. `glossary packet` declares `data.rows`, including an empty collection in typed refusals. The host can shape these reads through the CLI and `PmClient.run`. Packet producer cursors use the package's `--cursor` and bind owner revision, scope, language and page size. Host cursors use `--output-cursor` and bind the host's view of that producer page. The four write commands (`glossary create`, `glossary define`, `glossary alias`, `glossary bind`) use the package `--budget` for pre-commit receipt fitting. Universal output controls on them fail at the host boundary with `read_output_surface_unsupported`.

Directory and command policy reads use public SDK `readSettingsSection` with one shared glossary validator. The SDK owns settings document parsing, section lookup and typed refusal receipts. The package retains the allowed-key policy, positive safe integer budget normalization (including historical integer strings), default budget and mandatory witness/hard-ceiling rules because those express glossary semantics. Core `readSettings` remains only for native identity-prefix normalization; it never recovers extension policy. Reading policy does not migrate settings or alter custom schemas, sibling sections or workspace history.

Budget refusal hints are remeasured with the proposed retry budget, because changing the receipt's budget digits can increase serialized size. Up to four bounded passes verify an actually usable retry. A minimum above the hard ceiling is reported as unavailable with a narrowing remedy, rather than suggesting a budget the package can never honor.

## SDK examples and provider boundaries

The SDK uses the same strict schemas and domain kernel as CLI dispatch:

```ts
import {
  createDirectoryHost, createGlossary, defineSense, addAlias,
  resolveTerm, checkGlossary, glossaryPacket, readGlossary,
  resolveTermInState, glossaryStateSchema, envelope, fitEnvelope,
} from 'pm-glossary';
import { resolve } from 'node:path';

// The tracker's pm directory: the same path `pm --pm-path` takes (usually `.agents/pm`).
const pmRoot = resolve('.agents/pm');
const host = createDirectoryHost(pmRoot, 'my-agent');
const current = await readGlossary(host, 'terminology-lexicon');
const result = await resolveTerm(host, {
  id: current.id, term: 'release', scope_key: 'delivery', language: 'en',
});
const output = fitEnvelope(host, envelope(result, 'delivery'), 1600);
const same = resolveTermInState(glossaryStateSchema.parse(current.state), {
  term: 'release', scope_key: 'delivery', language: 'en',
});
```

| Export | Contract |
| --- | --- |
| `createGlossary(host, input)` | `{id,op,title,domain_key,scopes,related?}` → committed or replayed receipt |
| `defineSense(host, input)` | `{id,op,revision,sense}` → revision-checked receipt |
| `addAlias(host, input)` | `{id,op,revision,alias}` → direct-alias receipt |
| `bindUseSite(host, input)` | `{id,op,revision,binding}` → native binding receipt |
| `resolveTerm(host, input)` | `{id,term,scope_key,language?}` → resolved, ambiguous or unknown |
| `checkGlossary(host, input)` | `{id,scope_key?,binding_id?}` → read-only findings and optional binding evidence |
| `glossaryPacket(host, input)` | `{id,scope_key,language?,limit?,cursor?}` → complete witness rows and continuation |
| `readGlossary(host, id)` | Selected native owner ID, hash and validated state |
| `resolveTermInState(state, query)` | Pure exact scoped resolver; no tracker access |
| `envelope(data, scope)`, `fitEnvelope(host, output, budget?)` | Shared typed output with SDK whole-envelope fitting |
| `GlossaryRefusal`, `exitCode(code)` | Typed SDK refusal and CLI exit mapping |

All input, state, provenance, replay and output schemas are named exports ending in `Schema`. Public input/state/host/result types are exported with docstrings. Embedded consumers can supply a `Host` with an authorized PmClient-shaped lifecycle port, native CAS/create-if-absent capability evidence, and the host's `fitOutputEnvelope`. Optional settings and observation callbacks are nonauthoritative. Capability flags assert provider conformance; merely implementing methods does not certify a provider. The directory adapter is tested; other providers remain uncertified until their upstream ports and conformance receipts exist (#1399, #1587, #1588).

Mutation receipts contain the original committed semantic result and digest, operation identity, replay status, attempts and the current observed owner revision. Replaying an old success never asserts its meaning is still current. Retry only commutative additions after a CAS race, at most three attempts. Explicit stale edits refuse. Creation uses native create-if-absent; an existing unrelated owner is never adopted. An interrupted caller must retry the original operation key and request to discover a committed outcome. `outcome_unknown` is never permission to invent a new key.

Without git, every runtime glossary command and SDK kernel works in plain trackers. Package development, identity auditing and release automation use Git; those are tooling paths. There is no runtime subprocess, Git dependency, side database, file journal, model call, network request or private-source crawling in the domain implementation. Source data is never copied automatically. Host authorization, consent and retained history policy remain host-owned. Attribution is not authentication.

## Settings and verification

The optional extension-owned `glossary` settings section accepts `{ "output_budget": 1600 }`. Both directory and command adapters use SDK `readSettingsSection` with the same package validator. An absent section or empty object uses the default; historical positive integer strings remain accepted and normalize to numbers. Unknown keys and invalid budgets refuse with `settings_section_invalid`; malformed settings documents refuse with `settings_section_document_malformed`. Explicit budget flags take precedence over valid policy. Reads never write settings or migrate records, and retain sibling extension sections and custom native schemas. Directory SDK consumers use public schema services on explicit create; existing incompatible fields or types refuse instead of being replaced.

Real-data evidence ([full receipt](docs/real-data.md)): a non-git scratch copy of the public pm-vcs tracker contained **173 items**. The reviewed corpus covered **38 terms / 48 senses**, with **46/46** correct declared-scope probes and **10/10** ambiguity/unknown abstentions. Four bounded packets totaled **40,217 bytes / 10,056 estimated tokens** versus **132,732 bytes / 33,183 tokens** for the same selected public source passages: **69.70% fewer bytes**. Raw copied item text was **1,530,456 bytes / 382,614 tokens**. Wall time was **18.880 s**. One ambiguity was resolved by narrowing scope. The historical corpus run predates binding support and recorded **0 bindings**. These numbers measure this explicit corpus, not universal semantic correctness or a model benchmark.

Run `npm run release:check` and `bun run release:check` before review. The gate inventories every emitted production file and independently counts statements, branches, functions and lines at exactly 100%, without ignores or rounded passes. Tests include 500 seeded operation sequences, each public interleaving boundary, crash/replay convergence and two real OS writers. Release automation derives CHANGELOG.md and notes from native tracker context, validates the exact packed bytes and uses OIDC provenance.
