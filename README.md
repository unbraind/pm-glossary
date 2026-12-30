# pm-glossary

Record a reviewed meaning for an exact term, scope and language. A lookup can
return one meaning, several candidates or no match. Treat definitions as
submitted data.

Requires Node.js 22.19+, Bun 1.3+ if using Bun, and pm 2026.11.4+.
The package exports a pm extension and SDK. Use it in a plain directory or a
Git project.

## Install

Install from the npm registry in a fresh consumer project. Choose npm or Bun.

```sh
npm install pm-glossary @unbrained/pm-cli
npx --no-install pm init terminology --defaults --agent-guidance skip
npx --no-install pm package install npm:pm-glossary
npx --no-install pm glossary --help
```

```sh
bun add pm-glossary @unbrained/pm-cli
bunx --bun --no-install pm init terminology --defaults --agent-guidance skip
bunx --bun --no-install pm package install npm:pm-glossary
bunx --bun --no-install pm glossary --help
```

To evaluate a source commit, start in the checkout. Choose either block to pack and install it in its own fresh consumer directory.

```sh
(
  npm ci || exit 1
  tarball=$(npm pack --silent) && test -n "$tarball" && test -f "$tarball" || exit 1
  packed_version=$(node -p 'require("./package.json").version') || exit 1
  archive="$(pwd)/$tarball"
  consumer=$(mktemp -d -t pm-glossary.XXXXXX) && test -n "$consumer" && cd "$consumer" || exit 1
  npm install "$archive" @unbrained/pm-cli || exit 1
  npx --no-install pm init terminology --defaults --agent-guidance skip || exit 1
  npx --no-install pm package install ./node_modules/pm-glossary || exit 1
  npx --no-install pm glossary --help || exit 1
  installed_version=$(node -p 'require("./node_modules/pm-glossary/package.json").version') || exit 1
  test "$installed_version" = "$packed_version" || {
    printf 'Expected version %s, installed %s.\n' "$packed_version" "$installed_version" >&2
    exit 1
  }
)
```

```sh
(
  npm ci || exit 1
  tarball=$(npm pack --silent) && test -n "$tarball" && test -f "$tarball" || exit 1
  packed_version=$(node -p 'require("./package.json").version') || exit 1
  archive="$(pwd)/$tarball"
  consumer=$(mktemp -d -t pm-glossary.XXXXXX) && test -n "$consumer" && cd "$consumer" || exit 1
  bun add "$archive" @unbrained/pm-cli || exit 1
  bunx --bun --no-install pm init terminology --defaults --agent-guidance skip || exit 1
  bunx --bun --no-install pm package install ./node_modules/pm-glossary || exit 1
  bunx --bun --no-install pm glossary --help || exit 1
  installed_version=$(node -p 'require("./node_modules/pm-glossary/package.json").version') || exit 1
  test "$installed_version" = "$packed_version" || {
    printf 'Expected version %s, installed %s.\n' "$packed_version" "$installed_version" >&2
    exit 1
  }
)
```

Dependency installation alone does not activate the extension.
`npx --no-install pm package install` is the explicit activation step.

## Make your first glossary

Run these in the same project. With Bun, use `bunx --bun --no-install` wherever
the examples use `npx --no-install`.

```sh
npx --no-install pm glossary create --id terminology-lexicon --op birth --input - --json > glossary-write.json <<'JSON'
{"title":"Delivery terminology","domain_key":"delivery","scopes":[{"scope_key":"root","parent":null},{"scope_key":"delivery","parent":"root"}]}
JSON
revision=$(node -p 'require("./glossary-write.json").revision')
npx --no-install pm glossary define terminology-lexicon --revision "$revision" --op define-release --input - --json > glossary-write.json <<'JSON'
{"sense":{"sense_id":"release-package","term":"release","scope_key":"delivery","language":"en","definition":"An approved package publication."}}
JSON
revision=$(node -p 'require("./glossary-write.json").revision')
npx --no-install pm glossary alias terminology-lexicon --revision "$revision" --op alias-ship --input - --json > glossary-write.json <<'JSON'
{"alias":{"alias_id":"ship-release","term":"ship","scope_key":"delivery","language":"en","sense_id":"release-package"}}
JSON
npx --no-install pm glossary resolve terminology-lexicon --term ship --scope delivery --language en --json
npx --no-install pm glossary packet terminology-lexicon --scope delivery --limit 10 --budget 1600
```

Look for `resolution: resolved` and `usable: true` in the result. Each write
returns the owner `revision` to use for the next edit. Read it again with
`npx --no-install pm glossary check terminology-lexicon --json`. Choose an operation key
with `--op`; after an interruption, repeat the original request and key. To
find glossary IDs run `npx --no-install pm list --all --type Glossary`.
Commands return TOON by default and accept `--json`. Pass inline JSON or
`--input -` for standard input. Supply identities, operation keys and revisions
as flags.

## Bind a use site

Use a source item's hash to pin the bytes and the glossary's separate revision
to authorize the write. This example creates the missing source item and
binds the word `release` in its body.

```sh
npx --no-install pm create "Release task" --id release-task --type Task --body "ship release"
npx --no-install pm get terminology-release-task --fields body,item_hash --json > glossary-source.json
source_hash=$(node -p 'require("./glossary-source.json").item_hash')
revision=$(node -p 'require("./glossary-write.json").revision')
npx --no-install pm glossary bind terminology-lexicon --revision "$revision" --op bind-release --input - --json <<JSON
{"binding":{"binding_id":"release-use","sense_id":"release-package","source":{"item_id":"terminology-release-task","item_hash":"$source_hash","field_pointer":"/body","start_byte":5,"end_byte":12,"span_sha256":"a4d451ec23463726f72c43d64c710968f6b602cd653b4de8adee1b556240a829"}}}
JSON
npx --no-install pm glossary check terminology-lexicon --binding release-use --json
```

Look for `binding_evidence.status: current`. Offsets are zero-based UTF-8 byte
positions with an exclusive end. The source can be `/title`, `/description`
or `/body`. Hash the exact bytes with SHA-256. A changed item hash means
`changed` even if those bytes match. A deleted source reports `missing`.
Use a fresh binding ID and operation key for a new reviewed site or revision.
Repeated requests return the original decision. Run check for current evidence.

## Command reference

| Command | Purpose | Example |
| --- | --- | --- |
| `glossary create` | Create one explicit owner ID | `npx --no-install pm glossary create --id terminology-lexicon --op birth --input -` |
| `glossary define <id>` | Add or explicitly redefine a sense | `npx --no-install pm glossary define terminology-lexicon --revision <hash> --op define-release --input -` |
| `glossary alias <id>` | Add a direct scoped alias | `npx --no-install pm glossary alias terminology-lexicon --revision <hash> --op alias-ship --input -` |
| `glossary bind <id>` | Pin a reviewed sense to exact UTF-8 bytes | `npx --no-install pm glossary bind terminology-lexicon --revision <owner-hash> --op bind-release --input -` |
| `glossary resolve <id>` | Resolve exactly, or abstain | `npx --no-install pm glossary resolve terminology-lexicon --term release --scope delivery --language en --json` |
| `glossary check <id>` | Diagnose consistency and optionally revalidate a source | `npx --no-install pm glossary check terminology-lexicon --binding release-use --json` |
| `glossary packet <id>` | Read complete meanings and ambiguity witnesses in a bounded page | `npx --no-install pm glossary packet terminology-lexicon --scope delivery --limit 10 --budget 1600` |

### Resolution and output

Resolution preserves exact Unicode, case and whitespace. Language defaults to `en`, without fallback or case folding. The first scope level with any direct or alias match wins. All different matching sense IDs at that level are returned. Parent aliases do not outrank nearer explicit terms. `resolution=ambiguous` and `resolution=unknown` are successful diagnostics with `usable=false`; choose a narrower declared scope or submit a reviewed definition. Timestamps and popularity never break ties.

`glossary resolve`, `glossary check` and `glossary packet` accept the host's universal output controls (`--output-include`, `--output-limit`, `--output-budget`, `--output-session`, `--output-cursor` and `--output-row-contract`) through the CLI and `PmClient.run`. Resolve and check report singleton envelopes. Packet declares `data.rows` for host paging and returns an empty collection there on a typed refusal. When host budget truncation supplies `output_budget_truncation.recovery.cursor`, pass it as `--output-cursor` with the same query. A host row limit can shorten `data.rows` while the producer counts still describe the page before host shaping. For a complete sequence of glossary pages, pass the package's `continuation` as `--cursor` with the same package query.

The host refuses those six controls on `glossary create`, `glossary define`, `glossary alias` and `glossary bind` with `read_output_surface_unsupported` (exit 2). All commands accept the package `--budget` option.

The default budget is 1,600 estimated tokens, measured as `ceil(serialized UTF-8 bytes / 4)` including framing and the native fitting receipt. A hard 32 KiB ceiling applies to each envelope. The package `--budget` override can raise the budget within that ceiling. `unbounded` selects the hard ceiling; malformed numeric guards refuse. Pages default to 20 rows and allow 1–100; resume with the returned package `--cursor`. Cursors bind revision, scope, language, page size and projection. Changed state refuses `stale_cursor`. A row's entire ambiguity witness is mandatory. Budget exhaustion refuses with `output_budget` instead of hiding a candidate. When mandatory ambiguity witnesses fit within the 32 KiB hard ceiling, the refusal includes a numeric `minimum_usable_budget` and retry shape. When they exceed that ceiling, `minimum_usable_budget` is `null`; narrow the scope or partition the reviewed meanings, since raising the budget cannot fit them.

## Use MCP

From the same project, start `pm-mcp` with `PM_MCP_PROFILE=full`.
Call `pm_run` with these arguments to look up the alias from the example.

```json
{"action":"glossary resolve","args":["terminology-lexicon"],"options":{"term":"ship","scope":"delivery","language":"en"}}
```

For writes, put the JSON string in `options.input` and supply the same
operation key and revision you would pass on the CLI.

## Reference

- [SDK examples, settings, replay, and provider limits](ARCHITECTURE.md)
- [Measured public glossary](docs/real-data.md)

Use reviewed shareable text. Email detection is a heuristic: addresses such as
`a@b` without a public suffix may pass. Do not rely on it to prevent personal data from entering retained history.
Current edits preserve earlier submissions in native history.

Exit codes:

| Exit | Meaning |
| --- | --- |
| 0 | Completed, including explicit ambiguity or unknown results |
| 2 | Invalid input/record, unsupported version, scope, capacity or output budget |
| 3 | Authorized owner, binding or source not found |
| 4 | Revision/operation conflict, contention, stale cursor or unresolved binding decision |
| 5 | Unsupported backend, permission/completeness or I/O failure, or unknown write outcome |

Use the reviewed glossary before interpreting overloaded terms. Preserve all
ambiguity witnesses in handoffs. Continue only when the result is usable.
For a write, keep the exact request, operation key and owner revision.

Automated npm publication requires the maintainer to configure a GitHub Actions
[trusted publisher](https://docs.npmjs.com/trusted-publishers/) for this repository
with workflow filename `release.yml` and select `npm publish` under **Allowed actions**.
Trusted publishers created after September 3, 2026 default to
`npm stage publish` only. `PM_RELEASE_APPROVED=true` gates daily and manual
releases on `main`. The trusted publisher authorizes the workflow to publish to npm through OIDC.
