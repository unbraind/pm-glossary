import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { gitEnvironment, npmEnvironment, testEnvironment } from '../scripts/environment.ts';
import { releaseScripts } from '../scripts/inventory.ts';
import { isMainInvocation } from '../scripts/main-invocation.ts';
import { testTime } from './support/time.ts';

const packageRoot = resolve(import.meta.dirname, '..');
const publicIdentity = 'contributor@example.invalid';

/** Make a disposable package fixture. */
function scratch(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'release-script-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

/** Write a fixture input, creating any parent directories. */
function put(root: string, file: string, content: string): void {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Keep host configuration out of the scratch commands and retain coverage. */
function isolated(root: string): NodeJS.ProcessEnv {
  return {
    ...testEnvironment(npmEnvironment(gitEnvironment(process.env))),
    HOME: root, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1',
    GITHUB_EVENT_NAME: undefined, GITHUB_EVENT_PATH: undefined, npm_command: undefined,
    PM_PATH: join(root, '.agents', 'pm'), PM_GLOBAL_PATH: join(root, 'global-pm'),
    PM_TELEMETRY_DISABLED: '1', PM_SENTRY_DISABLED: '1',
  };
}

/** Run a Node entry point from a disposable repository. */
function node(root: string, argv: string[], extra: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(process.execPath, argv, {
    cwd: root, encoding: 'utf8', env: { ...isolated(root), ...extra }, timeout: testTime(30000),
  });
  assert.ifError(result.error);
  return result;
}

/** Execute the real package launcher with fixture inputs. */
function script(root: string, name: string, args: string[] = [], extra: NodeJS.ProcessEnv = {}, flags: string[] = []) {
  return node(root, [...flags, join(packageRoot, 'scripts', name), ...args], extra);
}

/** Run fixture Git commands with a local synthetic identity. */
function git(root: string, args: string[], extra: NodeJS.ProcessEnv = {}): string {
  const result = spawnSync('git', ['-c', 'user.name=Contributor', '-c', `user.email=${publicIdentity}`, ...args], {
    cwd: root, encoding: 'utf8', env: { ...isolated(root), ...extra }, timeout: testTime(10000),
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

/** Check the exit code and its public diagnostic. */
function verdict(result: ReturnType<typeof script>, status: number, message: RegExp): void {
  assert.equal(result.status, status, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, message);
}

test('release helper inventory and environment preserve supported inputs and coverage', t => {
  const root = scratch(t);
  const scriptsRoot = join(packageRoot, 'scripts');
  const expected = readdirSync(scriptsRoot, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory())
    .map(entry => join(entry.parentPath, entry.name))
    .filter(file => file !== join(scriptsRoot, 'coverage-gate.ts'));
  assert.deepEqual(releaseScripts().sort(), expected.sort());
  const inputs = { Git_Dir: 'other', NPM_CONFIG_REGISTRY: 'private', TEST_SECRET: 'sensitive',
    NODE_TEST_CONTEXT: 'child', NODE_OPTIONS: '--import=collector.mjs', KEEP: 'value' };
  const clean = testEnvironment(npmEnvironment(gitEnvironment(inputs)));
  assert.deepEqual(clean, { KEEP: 'value', NODE_OPTIONS: '--import=collector.mjs',
    npm_config_userconfig: devNull, npm_config_registry: 'https://registry.npmjs.org' });
  assert.equal(isMainInvocation(['node'], import.meta.url), false);
  assert.throws(() => isMainInvocation(['node', join(root, 'missing')], import.meta.url), { code: 'ENOENT' });
});

test('documentation launcher resolves an explicit root and refuses blank or undocumented roots', t => {
  const root = scratch(t);
  put(root, 'package.json', '{"name":"documented-fixture"}');
  put(root, 'src/root.ts', '/** Return the documented test fixture answer. */\nexport const answer = 42;\n');
  verdict(script(root, 'docstring-gate.ts', [root]), 0, /documented/);
  verdict(script(root, 'docstring-gate.ts'), 0, /documented/);
  verdict(script(root, 'docstring-gate.ts', [' ']), 1, /nonblank repository root/);
  put(root, 'src/root.ts', 'export function missing() { return 42; }\n');
  verdict(script(root, 'docstring-gate.ts'), 1, /missing .*docstring/i);
  const importer = `import ${JSON.stringify(pathToFileURL(join(packageRoot, 'scripts/docstring-gate.ts')).href)};\nconsole.log('import completed');\n`;
  put(root, 'check.mjs', importer);
  const result = node(root, ['check.mjs']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'import completed');
});

test('lint and duplication launchers propagate real diagnostics', t => {
  const root = scratch(t);
  put(root, 'package.json', '{"name":"quality-fixture","type":"module","duplicationGate":{"threshold":0}}');
  put(root, 'src/quality.ts', '/** A small documented fixture. */\nexport const quality = 1;\n');
  const lint = script(root, 'lint.ts');
  assert.equal(lint.status, 0, lint.stderr);
  verdict(script(root, 'duplication-gate.ts'), 0, /0% duplicated/);
  put(root, 'src/quality.ts', 'export const quality: any = 1;\n');
  verdict(script(root, 'lint.ts'), 1, /Use a precise type/);
  put(root, 'package.json', '{"name":"quality-fixture","type":"module"}');
  verdict(script(root, 'duplication-gate.ts'), 1, /has no `duplicationGate` block/);
});

test('publish attestation launcher accepts provenance and refuses an unattested tracked workflow', t => {
  const root = scratch(t);
  git(root, ['init', '-q']);
  const workflow = '.github/workflows/release.yml';
  put(root, workflow, 'jobs:\n  release:\n    steps:\n      - run: npm publish --provenance\n');
  git(root, ['add', workflow]);
  verdict(script(root, 'verify-release-publish-attestation.ts', [root]), 0, /every publish invocation is attested/);
  verdict(script(root, 'verify-release-publish-attestation.ts'), 0, /verify-release-publish-attestation:/);
  put(root, workflow, 'jobs:\n  release:\n    steps:\n      - run: npm publish\n');
  verdict(script(root, 'verify-release-publish-attestation.ts', [root]), 1, /FAIL.*release\.yml/);
  verdict(script(root, 'verify-release-publish-attestation.ts', [' ']), 1, /nonblank repository root/);
  const moduleUrl = pathToFileURL(join(packageRoot, 'scripts/verify-release-publish-attestation.ts')).href;
  put(root, 'consumer.mjs', `import ${JSON.stringify(moduleUrl)};\nconsole.log('audit remains opt-in');\n`);
  const result = node(root, ['consumer.mjs']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'audit remains opt-in');
});

test('merge-driver launcher skips artifact and omit-dev installs and rejects broken installations', t => {
  const root = scratch(t);
  put(root, 'package.json', '{"name":"merge-fixture","type":"module"}');
  for (const command of ['pack', 'publish']) {
    verdict(script(root, 'prepare-merge-driver.ts', [], { npm_command: command }), 0, /skipping merge-driver install during artifact creation/);
  }
  verdict(script(root, 'prepare-merge-driver.ts'), 0, /omit-dev install/);

  put(root, 'node_modules', 'blocked lookup directory');
  verdict(script(root, 'prepare-merge-driver.ts'), 1, /MODULE_NOT_FOUND/);
  rmSync(join(root, 'node_modules'));
  mkdirSync(join(root, 'node_modules', 'pm-ops'), { recursive: true });
  verdict(script(root, 'prepare-merge-driver.ts'), 1, /MODULE_NOT_FOUND/);
  put(root, 'node_modules/pm-ops/package.json', '{"name":"pm-ops","exports":{"./package.json":"./package.json","./merge-driver/prepare":"../invalid.mjs"}}');
  verdict(script(root, 'prepare-merge-driver.ts'), 1, /ERR_INVALID_PACKAGE_TARGET/);
  put(root, 'node_modules/pm-ops/package.json', '{"name":"pm-ops","exports":{"./package.json":"./package.json","./merge-driver/prepare":"./missing.mjs"}}');
  verdict(script(root, 'prepare-merge-driver.ts'), 1, /MODULE_NOT_FOUND/);
  put(root, 'node_modules/pm-ops/package.json', '{"name":"pm-ops","exports":{}}');
  verdict(script(root, 'prepare-merge-driver.ts'), 1, /ERR_PACKAGE_PATH_NOT_EXPORTED/);

  rmSync(join(root, 'node_modules', 'pm-ops'), { recursive: true });
  symlinkSync(join(packageRoot, 'node_modules', 'pm-ops'), join(root, 'node_modules', 'pm-ops'), 'junction');
  const path = `--import=${pathToFileURL(join(root, 'missing-runtime.mjs')).href}`;
  put(root, 'missing-runtime.mjs', `process.execPath = ${JSON.stringify(join(root, 'missing-node'))};\n`);
  const unstartable = script(root, 'prepare-merge-driver.ts', [], {}, [path]);
  assert.equal(unstartable.status, 1, unstartable.stderr);
  verdict(script(root, 'prepare-merge-driver.ts'), 0, /this is not a Git checkout/);
  git(root, ['init', '-q']);
  verdict(script(root, 'prepare-merge-driver.ts'), 3, /Tracker is not initialized/);
  const pmRoot = join(root, '.agents', 'pm');
  const initialized = spawnSync(join(packageRoot, 'node_modules', '.bin', 'pm'),
    ['--pm-path', pmRoot, 'init', '--defaults', '--agent-guidance', 'skip'], {
      cwd: root, env: isolated(root), encoding: 'utf8', timeout: testTime(15000),
    });
  assert.ifError(initialized.error);
  assert.equal(initialized.status, 0, initialized.stderr);
  const result = script(root, 'prepare-merge-driver.ts');
  assert.equal(result.status, 0, result.stderr);
  assert.match(git(root, ['config', '--local', '--get-regexp', '^merge\\..*\\.driver$']), /pm/);
});
