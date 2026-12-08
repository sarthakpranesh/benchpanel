/**
 * Unit tests for the pure pieces: code/document extraction, scoring, timing math,
 * and store hardening against hostile ids / interrupted runs / corrupt state.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

let passed = 0;
const failures = [];
function ok(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push(`${name}: ${err.message}`);
    console.log(`  FAIL ${name} — ${err.message}`);
  }
}
async function okAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push(`${name}: ${err.message}`);
    console.log(`  FAIL ${name} — ${err.message}`);
  }
}

// Config reads env at import time, so set the temp data dir before importing src modules.
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'benchpanel-unit-'));
process.env.BENCHPANEL_DATA_DIR = dataDir;

const { extractCode, extractDocument, fencedBlocks } = await import('../src/sandbox.js');
const { weightedScore } = await import('../src/runner.js');
const { metricsFrom } = await import('../src/provider.js');

console.log('\nsandbox extraction');
const CODE = 'function solve(a) {\n  return a;\n}';

ok('```js fence', () => assert.equal(extractCode('```js\n' + CODE + '\n```', 'js'), CODE));
ok('```javascript fence', () => assert.equal(extractCode('```javascript\n' + CODE + '\n```', 'js'), CODE));
ok('```JS fence (uppercase)', () => assert.equal(extractCode('```JS\n' + CODE + '\n```', 'js'), CODE));
ok('```mjs fence', () => assert.equal(extractCode('```mjs\n' + CODE + '\n```', 'js'), CODE));
ok('prose before fence', () => assert.equal(extractCode('Here you go:\n```js\n' + CODE + '\n```\nDone.', 'js'), CODE));
ok(
  'picks js block out of several languages',
  () =>
    assert.equal(
      extractCode('```python\nprint(1)\n```\n```js\n' + CODE + '\n```', 'js'),
      CODE,
    ),
);
ok('no fence, prose stripped', () => assert.equal(extractCode('Sure! Here it is:\n' + CODE, 'js'), CODE));
ok('no fence, stray fence line dropped', () => assert.equal(extractCode(CODE + '\n```', 'js'), CODE));
ok('empty input', () => assert.equal(extractCode('', 'js'), ''));
ok('single-line fence', () => assert.equal(extractCode('```js const x = 1;```', 'js'), 'const x = 1;'));
ok('fencedBlocks finds every block', () => assert.equal(fencedBlocks('```js\na\n```\n```html\n<b>\n```').length, 2));

const DOC = '<!doctype html>\n<html lang="en"><body>hi</body></html>';
ok('fenced html document', () => assert.equal(extractDocument('```html\n' + DOC + '\n```'), DOC));
ok('unfenced doc with prose', () => assert.equal(extractDocument('Here is the page:\n' + DOC + '\nEnjoy.'), DOC));
ok('doc without closing html', () =>
  assert.equal(extractDocument('```html\n<!doctype html><html><body>x'), '<!doctype html><html><body>x'));
ok('unfenced doc keeps inline script (regression)', () => {
  const page = '<!doctype html>\n<html><head><script>\nlet annual = false;\n</script></head></html>';
  assert.equal(extractDocument(page), page);
});

console.log('\nscoring');
const scoreAll = (value) => ({
  humaneval: { score: value },
  ui: { score: value },
  tools: { score: value },
  memory: { score: value },
  game: { score: value },
  speed: { score: null },
});
ok('all 100 => 100', () => assert.equal(weightedScore(scoreAll(100)), 100));
ok('all 0 => 0', () => assert.equal(weightedScore(scoreAll(0)), 0));
ok('speed ignored', () => assert.equal(weightedScore(scoreAll(80)), 80));
ok('weighted mix', () => {
  const results = {
    humaneval: { score: 100 },
    ui: { score: 0 },
    tools: { score: 50 },
    memory: { score: 0 },
    game: { score: 0 },
  };
  assert.equal(weightedScore(results), 35);
});
ok('partial suite set => null', () => assert.equal(weightedScore({ humaneval: { score: 100 } }), null));
ok('missing game => null', () => {
  const results = scoreAll(100);
  delete results.game;
  assert.equal(weightedScore(results), null);
});
ok('failed suite => null', () => {
  const results = scoreAll(100);
  results.ui = { score: null, error: 'boom' };
  assert.equal(weightedScore(results), null);
});
ok('empty results => null', () => assert.equal(weightedScore({}), null));

console.log('\ntiming math');
ok('zero counters do not divide by zero', () => {
  const t = metricsFrom({ promptTokens: 0, completionTokens: 0, ttftMs: 0, totalMs: 0 });
  assert.equal(t.prefillTps, null);
  assert.equal(t.decodeTps, null);
});
ok('no first token yet', () => {
  const t = metricsFrom({ promptTokens: 500, completionTokens: 0, ttftMs: null, totalMs: 900 });
  assert.equal(t.prefillTps, null);
  assert.equal(t.decodeTps, null);
});
ok('prefill and decode', () => {
  const t = metricsFrom({ promptTokens: 1000, completionTokens: 100, ttftMs: 500, totalMs: 2000 });
  assert.equal(t.prefillTps, 2000);
  assert.equal(t.decodeTps, 66);
});
ok('single token yields no decode rate', () => {
  const t = metricsFrom({ promptTokens: 10, completionTokens: 1, ttftMs: 100, totalMs: 200 });
  assert.equal(t.decodeTps, null);
});

// ---------------------------------------------------------------------------
console.log('\nstore hardening');
await okAsync('hostile ids are skipped, safe ones added', async () => {
  const store = await import('../src/store.js');
  const result = store.syncModels(['__proto__', 'constructor', 'prototype', 'gemma4:one', '']);
  assert.deepEqual(result.added, ['gemma4:one']);
  assert.equal(result.skipped.length, 4);
  assert.equal(store.getModel('__proto__'), null);
  assert.equal(store.getModel('constructor'), null);
  assert.equal(Object.keys(store.publicState().models).length, 1);
  assert.equal(Object.getPrototypeOf({}), Object.prototype, 'prototype not polluted');
});

await okAsync('results survive a re-sync', async () => {
  await fs.mkdir(dataDir, { recursive: true });
  const stateFile = path.join(dataDir, 'state.json');
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  state.models['gemma4:one'].results.humaneval = { score: 87.5 };
  state.models['gemma4:one'].status = 'completed';
  state.models['gemma4:one'].score = 87.5;
  await fs.writeFile(stateFile, JSON.stringify(state));
  const store = await import('../src/store.js?resync');
  store.syncModels(['gemma4:one', 'gemma4:two']);
  const model = store.getModel('gemma4:one');
  assert.equal(model.results.humaneval.score, 87.5);
  assert.equal(model.status, 'completed');
  assert.equal(store.getModel('gemma4:two').status, 'new');
});

await okAsync('a relative data dir resolves to an absolute path', async () => {
  const previous = process.env.BENCHPANEL_DATA_DIR;
  process.env.BENCHPANEL_DATA_DIR = './data/relative-check';
  const fresh = await import('../src/config.js?relative');
  assert.ok(path.isAbsolute(fresh.config.dataDir), fresh.config.dataDir);
  process.env.BENCHPANEL_DATA_DIR = previous;
});

await okAsync('artifacts are written and addressable', async () => {
  const store = await import('../src/store.js?artifact');
  const saved = store.saveArtifact('vendor/model:7b', 'game', '<!doctype html><html></html>');
  assert.match(saved.url, /^\/artifacts\//);
  assert.ok(saved.bytes > 0);
  const file = path.join(process.env.BENCHPANEL_DATA_DIR, saved.url);
  assert.match(await fs.readFile(file, 'utf8'), /<html>/);
  assert.ok(saved.url.includes('game.html'));
});

await okAsync('human score scales 0-10 into 0-100 and can be cleared', async () => {
  const store = await import('../src/store.js?human');
  store.recordSuite('gemma4:one', 'ui', { score: null, metrics: { completedCalls: 1 } });
  store.setHumanScore('gemma4:one', 'ui', 8);
  assert.equal(store.getModel('gemma4:one').results.ui.score, 80);
  assert.equal(store.getModel('gemma4:one').results.ui.humanScore, 8);
  store.setHumanScore('gemma4:one', 'ui', 7.5);
  assert.equal(store.getModel('gemma4:one').results.ui.score, 75);
  store.setHumanScore('gemma4:one', 'ui', null);
  assert.equal(store.getModel('gemma4:one').results.ui.score, null);
  assert.equal(store.setHumanScore('gemma4:one', 'not-run', 5), null);
});

await okAsync('interrupted run is reconciled on load', async () => {
  const stateFile = path.join(dataDir, 'state.json');
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  state.models['gemma4:two'].status = 'running';
  state.models['gemma4:two'].run = { startedAt: '2026-01-01T00:00:00.000Z' };
  await fs.writeFile(stateFile, JSON.stringify(state));
  const store = await import('../src/store.js?recover');
  const model = store.getModel('gemma4:two');
  assert.equal(model.status, 'error');
  assert.match(model.run.error, /interrupted/);
});

await okAsync('corrupt state is backed up, not silently dropped', async () => {
  const damagedDir = await fs.mkdtemp(path.join(os.tmpdir(), 'benchpanel-corrupt-'));
  const file = path.join(damagedDir, 'state.json');
  await fs.writeFile(file, '{ not json');
  const { config } = await import('../src/config.js');
  config.dataDir = damagedDir; // STATE_FILE is resolved at store import time
  const store = await import('../src/store.js?corrupt');
  store.load();
  const entries = await fs.readdir(damagedDir);
  assert.ok(entries.some((name) => name.startsWith('state.json.corrupt-')), entries.join(','));
  await fs.rm(damagedDir, { recursive: true, force: true });
});

await fs.rm(dataDir, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}
