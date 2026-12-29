import { testTime } from './support/time.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { testEnvironment, npmEnvironment } from '../scripts/environment.ts';

test('coverage gate rejects missing source, weakened policy, ignored code and empty tests',()=>{
  const root=mkdtempSync(join(tmpdir(),'glossary-gate-'));
  try{
    for(const dir of ['scripts','src/nested','dist/src/nested','test'])mkdirSync(join(root,dir),{recursive:true});
    mkdirSync(join(root, 'scripts', 'nested'));
    writeFileSync(join(root, 'scripts', 'coverage-gate.ts'), 'throw new Error("runner is outside the measured suite");');
    const manifest={type:'module',coverageGate:{thresholds:{statements:100,branches:100,functions:100,lines:100},ignore:[] as string[]}};
    const save=()=>writeFileSync(join(root,'package.json'),JSON.stringify(manifest));save();
    const code='export function answer(flag){let result=1;if(flag){result=2;}return result;}';writeFileSync(join(root,'index.ts'),code);writeFileSync(join(root,'dist/index.js'),code);
    const run=()=>spawnSync(process.execPath,[resolve('scripts/coverage-gate.ts')],{cwd:root,env:testEnvironment(npmEnvironment(process.env)),encoding:'utf8',timeout:testTime(30000)});
    writeFileSync(join(root,'src/nested/missing.ts'),'export const missing=1;');const unemitted=run();assert.notEqual(unemitted.status,0);assert.match(unemitted.stderr,/Emitted source inventory differs/);
    writeFileSync(join(root,'dist/src/nested/missing.js'),'export const missing=1;');const notLoaded=run();assert.notEqual(notLoaded.status,0);assert.match(notLoaded.stdout+notLoaded.stderr,/nonzero|unskipped|absent/);
    writeFileSync(join(root, 'scripts', 'nested', 'release.ts'), `const arm: string = process.argv[2];
if (arm === 'left') console.log('left');
else console.log('right');
`);
    writeFileSync(join(root, 'test', 'positive.test.ts'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { answer } from '../dist/index.js';
test('runtime and release script branches', () => {
  assert.equal(answer(true), 2);
  assert.equal(answer(false), 1);
  for (const arm of ['left', 'right']) {
    const child = spawnSync(process.execPath, ['scripts/nested/release.ts', arm], { encoding: 'utf8', timeout: 5000 });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout.trim(), arm);
  }
});
`);
    const absent=run();assert.notEqual(absent.status,0);assert.match(absent.stderr,/Required sources are absent[^\n]+missing\.js/);
    rmSync(join(root,'src/nested/missing.ts'));rmSync(join(root,'dist/src/nested/missing.js'));const green=run();assert.equal(green.status,0,green.stderr);
    const summary = JSON.parse(readFileSync(join(root, 'coverage', 'summary.json'), 'utf8'));
    assert.ok(summary.statements.total > summary.lines.total);
    assert.equal(summary.statements.covered, summary.statements.total);
    const report = JSON.parse(readFileSync(join(root, 'coverage', 'coverage-final.json'), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(Object.keys(report).sort(), ['dist/index.js', 'scripts/nested/release.ts'].map(file => join(root, file)));
    const untestedScript = join(root, 'scripts', 'nested', 'untested.ts');
    writeFileSync(untestedScript, 'export const absent = true;');
    assert.match(run().stderr, /Required sources are absent[^\n]+untested\.ts/);
    rmSync(untestedScript);
    manifest.coverageGate.thresholds.lines=99;save();assert.match(run().stderr,/exactly 100 percent/);manifest.coverageGate.thresholds.lines=100;
    manifest.coverageGate.ignore=['src/nested/missing.ts'];save();assert.match(run().stderr,/without ignores/);manifest.coverageGate.ignore=[];save();
    writeFileSync(join(root,'dist/index.js'),'/* istanbul ignore next */ export const value=1;');assert.match(run().stderr,/Coverage ignores are forbidden/);
  }finally{rmSync(root,{recursive:true,force:true});}
});
