import { testTime } from './support/time.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { decideDailyRelease } from 'pm-ops/daily-release';
import { verify } from 'pm-ops/attestation';
import { fixture } from './helpers.ts';
import { gitEnvironment, npmEnvironment } from '../scripts/environment.ts';

test('CI health accepts plain and Git trackers but rejects corrupt or drifted native history', async t => {
  const { root, pmRoot, id } = await fixture(t);
  const env = {
    ...Object.fromEntries(Object.entries(gitEnvironment(npmEnvironment(process.env))).filter(([key]) => !/^PM_/i.test(key))),
    PM_PATH: pmRoot, PM_AUTHOR: 'fixture', PM_TELEMETRY_DISABLED: '1', PM_SENTRY_DISABLED: '1',
    HOME: root, GIT_CEILING_DIRECTORIES: root, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  };
  const options = { cwd: root, env, encoding: 'utf8' as const, timeout: testTime(30000) };
  const script = resolve('scripts/tracker-health.ts');
  /** Assert both the process exit code and the native verdict for this fixture. */
  function checkHealth(failure?: RegExp) {
    const run = spawnSync(process.execPath, [script], options);
    assert.equal(run.status, failure ? 1 : 0, run.stdout + run.stderr);
    const result = JSON.parse(run.stdout) as { ok: boolean; failed_because: string[] };
    assert.equal(result.ok, !failure);
    if (failure) assert.match(result.failed_because.join(','), failure, run.stdout);
  }

  const history = join(pmRoot, 'history', `${id}.jsonl`);
  const original = readFileSync(history, 'utf8');
  await t.test('plain tracker', () => {
    checkHealth();
    appendFileSync(history, 'not-json\n');
    checkHealth(/history/);
  });

  writeFileSync(history, original);
  const git = spawnSync('git', ['init', '--template='], options);
  assert.equal(git.status, 0, git.stderr);
  await t.test('Git checkout without merge setup', () => checkHealth());
  await t.test('malformed history in Git', () => {
    appendFileSync(history, 'not-json\n');
    checkHealth(/history/);
  });
  await t.test('item content drifted from intact history in Git', () => {
    writeFileSync(history, original);
    const item = join(pmRoot, 'glossary', `${id}.toon`);
    const content = readFileSync(item, 'utf8');
    writeFileSync(item, content.replace(/^title:.*$/m, 'title: Unrecorded edit'));
    checkHealth(/history_drift_hash_mismatch/);
  });
  assert.match(readFileSync('.github/workflows/ci.yml','utf8'),/run: npm run tracker:health/);
});

test('daily release remains main-only and approval-gated with exact archived provenance publishing',()=>{
  const workflow=readFileSync('.github/workflows/release.yml','utf8');
  assert.match(workflow,/uses: unbraind\/pm-ops\/\.github\/workflows\/daily-release\.yml@[a-f0-9]{40}/u);
  assert.doesNotMatch(workflow,/npm publish/u);
  // Only active (non-comment) lines count. The caller pins a pm-github release commit by full SHA with
  // its version comment; Dependabot updates both. The deprecated pm-github-version fallback stays absent.
  const syncLines=readFileSync('.github/workflows/pm-github-sync.yml','utf8').split('\n').filter(line=>!/^\s*#/.test(line));
  const syncCallers=syncLines.filter(line=>/^\s*uses:\s*unbraind\/pm-github\/\.github\/workflows\/pm-github-sync\.yml@/.test(line));
  assert.equal(syncCallers.length,1,'exactly one active pm-github sync caller');
  assert.match(syncCallers[0],/^\s*uses:\s*unbraind\/pm-github\/\.github\/workflows\/pm-github-sync\.yml@[0-9a-f]{40} # pm-github \d{4}\.\d{2}\.\d{2}\s*$/);
  // Any active mention counts (block, flow, quoted or spaced keys); trailing comments are stripped first.
  assert.equal(syncLines.some(line=>line.replace(/\s#.*$/,'').includes('pm-github-version')),false,'the deprecated pm-github-version input must not be set');
  assert.deepEqual(verify(process.cwd()).failures,[]);
});
test('canonical pm-ops release planner covers no-change dependency-only collision and stale PR decisions',()=>{
  const base={existingPrs:[],mainSha:'a'.repeat(40),lastRelease:{tag:'v2026.11.4',sha:'b'.repeat(40)},today:'2026.11.5',hasChanges:true,releaseTags:['v2026.11.4']};
  const unchanged=decideDailyRelease({...base,hasChanges:false});assert.equal(unchanged.should_release,false);
  const dependency=decideDailyRelease(base);assert.equal(dependency.should_release,true);assert.equal(dependency.npm_version,'2026.11.5');
  const collision=decideDailyRelease({...base,releaseTags:['v2026.11.4','v2026.11.5'],publishedToday:true});assert.equal(collision.should_release,false);
  const stale=decideDailyRelease({...base,existingPrs:[{number:4,headRefName:'release/v2026.11.4',isCrossRepository:false,author:{login:'github-actions[bot]'}}]});assert.equal(stale.base_sha,base.mainSha);

});
