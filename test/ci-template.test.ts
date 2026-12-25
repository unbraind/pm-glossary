/** Guard one full gate per deep job and executable-file routing in PR CI. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { parseDocument } from 'yaml';

interface Step {
  name?: string;
  id?: string;
  uses?: string;
  shell?: string;
  if?: string;
  run?: string;
  'continue-on-error'?: boolean | string;
  with?: Record<string, unknown>;
}
interface Workflow {
  concurrency: { group: string; 'cancel-in-progress': boolean | string };
  on: Record<string, { paths?: string[]; 'paths-ignore'?: string[] } | null>;
  jobs: Record<string, {
    name?: string;
    'runs-on': string;
    'timeout-minutes': number;
    env: Record<string, unknown>;
    strategy: { matrix: Record<string, (string | number)[]> };
    steps: Step[];
  }>;
}

function workflow(name: string): Workflow {
  const document = parseDocument(readFileSync(`.github/workflows/${name}`, 'utf8'), { uniqueKeys: true, strict: true });
  assert.deepEqual(document.errors, [], name);
  return document.toJS() as Workflow;
}

test('all workflows parse strictly with unique mapping keys', () => {
  for (const name of readdirSync('.github/workflows').filter(name => /\.ya?ml$/u.test(name))) workflow(name);
});

test('deep matrix executes exactly one complete gate per job without cancelling active runs', () => {
  const deep = workflow('ci-deep.yml');
  assert.equal(deep.concurrency['cancel-in-progress'], false);
  assert.equal(deep.concurrency.group, 'ci-deep-${{ github.ref }}');
  const job = deep.jobs.deep;
  const matrix = job.strategy.matrix;
  const nodeKey = 'node' in matrix ? 'node' : 'node-version';
  assert.deepEqual(matrix[nodeKey], [22, 26]);
  assert.deepEqual(matrix['package-manager'], ['npm', 'bun']);
  assert.equal(job.name, 'deep (${{ matrix.' + nodeKey + ' }}, ${{ matrix.package-manager }})');
  assert.match(job['runs-on'], /vars\.PM_LOCAL_DEEP != 'off'.*self-hosted.*pm-local.*ubuntu-latest/u);
  assert.equal(job['timeout-minutes'], 120);
  assert.equal(job.env.PM_TEST_DEPTH, 'full');
  assert.equal(job.env.PM_TEST_TIME_SCALE, 3);
  const gates = job.steps.filter(step => step.run?.includes('run release:check'));
  assert.equal(gates.length, 2);
  for (const manager of matrix['package-manager']) {
    const active = gates.filter(step => step.if === `matrix.package-manager == '${manager}'`);
    assert.equal(active.length, 1);
    assert.equal(active[0].run, `${manager} run release:check`);
  }
  const node = job.steps.find(step => step.uses?.startsWith('actions/setup-node@'));
  assert.equal(node?.with?.cache, "${{ runner.environment == 'github-hosted' && 'npm' || '' }}");
  assert.equal(job.steps.find(step => step.uses?.startsWith('oven-sh/setup-bun@'))?.if, "runner.environment == 'github-hosted'");
  assert.ok(job.steps.some(step => step.run === 'bun --version'));
});

const bashError = spawnSync('bash', ['-c', ':']).error as NodeJS.ErrnoException | undefined;
/** Without Bash a local run skips the routing test. CI always runs it and reports the launch failure. */
const needsBash = { skip: !process.env.CI && bashError?.code === 'ENOENT' && 'Requires bash on PATH' };

test('PR detector routes nested executable docs and tracker extensions to code', needsBash, () => {
  const jobs = Object.values(workflow('ci.yml').jobs);
  const detector = jobs.flatMap(job => job.steps).find(step => step.name === 'Detect code changes')?.run ?? '';
  const cases = detector.match(/case "\$path" in[\s\S]*?esac/u)?.[0];
  assert.ok(cases);
  const executable = ['mjs', 'cjs', 'js', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'sh'];
  const codePaths = executable.flatMap(ext => [`.agents/pm/tool.${ext}`, `.agents/pm/nested/tool.${ext}`, `docs/tool.${ext}`, `docs/nested/tool.${ext}`]);
  codePaths.push('.agents/pm/extensions/contract.json', '.agents/pm/extensions/nested/README.md', 'src/code.ts', 'docs/space and\nnewline.sh');
  const cheapPaths = ['.agents/pm/item.toon', '.agents/pm/history/item.jsonl', 'README.md', 'docs/guide.md', 'docs/nested/guide.txt', 'LICENSE', 'CHANGELOG.md'];
  for (const [expected, paths] of [['true', codePaths], ['false', cheapPaths]] as const) {
    const result: SpawnSyncReturns<string> = spawnSync('bash', ['-c', `for path do\ncode=false\n${cases}\nprintf '%s\\n' "$code"\ndone`, 'detector', ...paths], { encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n'), paths.map(() => expected));
  }
});

test('a run without Bash skips the routing test locally and fails in CI', () => {
  const env = { ...process.env, PATH: '', CI: '', NODE_TEST_CONTEXT: undefined };
  const args = ['--test', '--test-reporter=tap', '--test-name-pattern=^PR detector', 'test/ci-template.test.ts'];
  const local = spawnSync(process.execPath, args, { env, encoding: 'utf8' });
  assert.equal(local.status, 0, local.stdout + local.stderr);
  assert.match(local.stdout, /^ok \d+ - PR detector.* # SKIP Requires bash on PATH$/mu);
  const ci = spawnSync(process.execPath, args, { env: { ...env, CI: 'true' }, encoding: 'utf8' });
  assert.equal(ci.status, 1, ci.stdout + ci.stderr);
  assert.match(ci.stdout, /spawnSync bash ENOENT/u);
});

const docsCommands = [
  'npm run changelog:check',
  'npm run pack:dry-run',
  'node --test test/review.test.ts test/identity.test.ts test/build.test.ts test/real-data.test.ts',
];
const docsCondition = "steps.changes.outputs.code != 'true'";
const codeOnly = /^steps\.changes\.outputs\.code == 'true'(?: && matrix\.node-version == \d+)?$/u;

/** Verify the complete set of executable steps that can run for a docs PR. */
function assertDocsWorkflow(jobs: Workflow['jobs']) {
  assert.deepEqual(Object.keys(jobs), ['test'], 'Review additional PR jobs for the documentation path');
  const { steps } = jobs.test;
  const health = steps.find(step => step.run === 'npm run tracker:health');
  const docs = steps.find(step => step.name === 'Documentation and tracker gates');
  assert.ok(health && docs);
  assert.ok(steps.indexOf(health) < steps.indexOf(docs));
  assert.equal(health.if, undefined);
  assert.equal(health['continue-on-error'] ?? false, false);
  assert.equal(docs.if, docsCondition);
  assert.equal(docs['continue-on-error'] ?? false, false);
  assert.deepEqual(docs.run?.trim().split('\n'), docsCommands);

  const docsSteps = steps.filter(step => !codeOnly.test(step.if ?? '')).map(step => {
    const execution = { ...step };
    delete execution.name;
    delete execution.with;
    if (execution['continue-on-error'] === false) delete execution['continue-on-error'];
    if (execution.uses) execution.uses = execution.uses.replace(/@[a-f0-9]{40}$/u, '');
    // Pin the full detector body without duplicating its shell script in this test.
    if (execution.id === 'changes' && execution.run) {
      execution.run = createHash('sha256').update(execution.run).digest('hex');
    }
    return execution;
  });
  assert.deepEqual(docsSteps, [
    { uses: 'actions/checkout' },
    {
      id: 'changes',
      shell: 'bash',
      env: {
        BASE_SHA: '${{ github.event.pull_request.base.sha }}',
        HEAD_SHA: '${{ github.event.pull_request.head.sha }}',
      },
      run: 'f7892d797c2cc1df1a230fcab3e63db9e6754946ddad6b681848571cb9ad6d07',
    },
    { uses: 'actions/setup-node' },
    { run: 'npm ci' },
    { run: 'npm run tracker:health' },
    { run: 'npm run identity:check' },
    { if: docsCondition, run: docsCommands.join('\n') + '\n' },
  ], 'Review executable changes on the documentation path');
}

test('docs and tracker PRs use the shared strict health gate and retain their package checks', () => {
  assertDocsWorkflow(workflow('ci.yml').jobs);
});

test('the docs workflow check rejects extra shell behavior regardless of command spelling or placement', () => {
  const { jobs } = workflow('ci.yml');
  const { steps } = jobs.test;
  const rawHealthCommands = [
    './node_modules/.bin/pm health --strict-exit',
    '"./node_modules/.bin/pm" health "--strict-exit"',
    'npx --no-install pm health --strict-exit',
    'binary=./node_modules/.bin/pm; "$binary" health --strict-exit',
  ];

  for (const run of rawHealthCommands) {
    for (let index = 0; index <= steps.length; index++) {
      for (const condition of [undefined, docsCondition, 'matrix.node-version == 26']) {
        const injected = steps.toSpliced(index, 0, condition ? { run, if: condition } : { run });
        assert.throws(() => assertDocsWorkflow({ test: { ...jobs.test, steps: injected } }), assert.AssertionError);
      }
    }
    for (const [index, step] of steps.entries()) {
      if (step.run === undefined || codeOnly.test(step.if ?? '')) continue;
      const modified = { ...step, run: step.run.trimEnd() + '\n' + run + '\n' };
      assert.throws(() => assertDocsWorkflow({ test: { ...jobs.test, steps: steps.with(index, modified) } }), assert.AssertionError);
    }
    assert.throws(() => assertDocsWorkflow({ ...jobs, extra: { ...jobs.test, steps: [{ run }] } }), assert.AssertionError);
  }

  const codeStep = { if: "steps.changes.outputs.code == 'true'", run: rawHealthCommands[0] };
  assertDocsWorkflow({ test: { ...jobs.test, steps: [...steps, codeStep] } });
});

test('required CodeQL check remains unfiltered on pushes and pull requests', () => {
  const codeql = workflow('codeql.yml');
  for (const event of ['push', 'pull_request']) {
    assert.equal(codeql.on[event]?.paths, undefined);
    assert.equal(codeql.on[event]?.['paths-ignore'], undefined);
  }
});
