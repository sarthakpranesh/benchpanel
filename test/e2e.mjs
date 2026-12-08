/**
 * Offline end-to-end test: mock OpenAI-compatible provider + real server process.
 * Covers sync, run, ranking, blacklist, reset, error paths, cancellation and restart recovery.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startMockProvider } from './mock-provider.mjs';

const root = path.resolve(import.meta.dirname, '..');
const children = [];
const tempDirs = [];
let passed = 0;
const failures = [];

function check(name, condition, extra = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${extra ? ` — ${extra}` : ''}`);
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function tempDir(prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitFor(url, timeoutMs = 20_000) {
  const started = Date.now();
  for (;;) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      /* retry */
    }
    if (Date.now() - started > timeoutMs) throw new Error(`timeout waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function api(base, pathname, options = {}) {
  const res = await fetch(base + pathname, {
    headers: { 'content-type': 'application/json' },
    ...options,
    body: typeof options.body === 'string' ? options.body : options.body ? JSON.stringify(options.body) : undefined,
  });
  const payload = await res.json().catch(() => ({}));
  return { status: res.status, payload };
}

async function waitForModel(base, id, timeoutMs = 180_000) {
  const started = Date.now();
  for (;;) {
    const { status, payload } = await api(base, `/api/models/${encodeURIComponent(id)}`);
    if (status === 200 && ['completed', 'error', 'partial', 'review'].includes(payload.status)) return payload;
    if (Date.now() - started > timeoutMs) throw new Error(`timeout running ${id}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function scoreReview(base, id, uiScore, gameScore) {
  await api(base, `/api/models/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    body: { suite: 'ui', score: uiScore },
  });
  return api(base, `/api/models/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    body: { suite: 'game', score: gameScore },
  });
}

async function waitForStatus(base, id, statuses, timeoutMs = 120_000) {
  const started = Date.now();
  for (;;) {
    const { payload } = await api(base, `/api/models/${encodeURIComponent(id)}`);
    if (statuses.includes(payload.status)) return payload;
    if (Date.now() - started > timeoutMs) throw new Error(`timeout waiting for ${id} to be ${statuses.join('/')} (was ${payload.status})`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function startBenchy({ env = {}, dataDir, seed = null, baseUrl = 'http://127.0.0.1:1/v1', label = 'mock' }) {
  await fs.mkdir(dataDir, { recursive: true });
  if (seed) {
    await fs.writeFile(path.join(dataDir, 'state.json'), JSON.stringify(seed, null, 2));
  }
  const providersFile = path.join(dataDir, 'providers.json');
  await fs.writeFile(
    providersFile,
    JSON.stringify(
      {
        active: 'mock',
        providers: { mock: { label, baseUrl, apiKey: 'test-key' } },
      },
      null,
      2,
    ),
  );
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      BENCHPANEL_DATA_DIR: dataDir,
      BENCHPANEL_PROVIDERS_FILE: providersFile,
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  child.stdout.on('data', () => {});
  child.stderr.on('data', (chunk) => process.stderr.write(chunk));
  const base = `http://127.0.0.1:${port}`;
  await waitFor(`${base}/api/state`);
  return { child, base, dataDir };
}

const mock = await startMockProvider();

try {
  // =====================================================================
  // Phase 1 — the documented workflow
  // =====================================================================
  console.log('\nphase 1: workflow');
  const dataDir = await tempDir('benchpanel-e2e-');
  const app = await startBenchy({
    dataDir,
    baseUrl: `http://127.0.0.1:${mock.port}/v1`,
  });
  const base = app.base;

  const crossOrigin = await api(base, '/api/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
  });
  check('cross-origin POST is blocked', crossOrigin.status === 403, String(crossOrigin.status));

  const wrongType = await fetch(base + '/api/sync', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: '{}',
  });
  check('non-JSON POST is blocked', wrongType.status === 415, String(wrongType.status));

  const sync = await api(base, '/api/sync', { method: 'POST' });
  check('sync returns 200', sync.status === 200, String(sync.status));
  check('sync reports 5 provider models', sync.payload.total === 5, String(sync.payload.total));
  check('new models are added', sync.payload.added.length === 5);

  let state = (await api(base, '/api/state')).payload;
  const byId = Object.fromEntries(state.models.map((m) => [m.id, m]));
  check('fresh model status is new', byId['gemma4:test']?.status === 'new');
  check('fresh model has no results', Object.keys(byId['gemma4:test']?.results ?? {}).length === 0);
  check('no model is hidden by default', state.models.every((m) => m.blacklisted === false));
  check('embedding model is listed', Boolean(byId['nomic-embed-text']));
  check('whisper model is listed', Boolean(byId['whisper-large-v3']));

  const run = await api(base, '/api/models/gemma4%3Atest/run', { method: 'POST', body: {} });
  check('run accepted with 202', run.status === 202, String(run.status));

  const done = await waitForModel(base, 'gemma4:test');
  check('run completes into review', done.status === 'review', done.status);
  check('review run has no overall score yet', done.score === null, String(done.score));
  check('ui output is stored as an artifact', Boolean(done.results.ui?.artifactUrl), JSON.stringify(done.results.ui ?? {}));
  check('game output is stored as an artifact', Boolean(done.results.game?.artifactUrl));
  check('ui suite has no automated score', done.results.ui?.score === null, String(done.results.ui?.score));
  check('game suite has no automated score', done.results.game?.score === null, String(done.results.game?.score));

  const artifact = await fetch(base + done.results.game.artifactUrl);
  const artifactHtml = await artifact.text();
  check('artifact is served', artifact.status === 200, String(artifact.status));
  check('artifact is html', (artifact.headers.get('content-type') ?? '').includes('text/html'));
  check(
    'artifact is sandboxed by CSP',
    (artifact.headers.get('content-security-policy') ?? '').includes('sandbox'),
    artifact.headers.get('content-security-policy') ?? '',
  );
  check('artifact contains the document', /<html[\s>]/i.test(artifactHtml));
  const traversal = await fetch(base + '/artifacts/../../state.json');
  check('artifact path traversal blocked', traversal.status === 404 || traversal.status === 403, String(traversal.status));

  for (const suite of ['humaneval', 'ui', 'tools', 'memory', 'game', 'speed']) {
    check(`suite ${suite} recorded`, Boolean(done.results?.[suite]), JSON.stringify(Object.keys(done.results ?? {})));
  }
  check('humaneval fully passes with mock code', done.results.humaneval.score === 100, String(done.results.humaneval.score));
  check('memory recalls all needles', done.results.memory.score === 100, String(done.results.memory.score));
  check('tools scenarios all pass', done.results.tools.score === 100, String(done.results.tools.score));

  check('speed metrics recorded', typeof done.speed?.decodeTps === 'number', JSON.stringify(done.speed));
  check('speed has prefill', typeof done.speed?.prefillTps === 'number');

  const partialReview = await api(base, '/api/models/gemma4%3Atest/review', {
    method: 'POST',
    body: { suite: 'ui', score: 8 },
  });
  check('one human score keeps the model in review', partialReview.payload.model.status === 'review', partialReview.payload.model.status);
  check('one human score is not enough for an overall score', partialReview.payload.model.score === null, String(partialReview.payload.model.score));
  const scored = await scoreReview(base, 'gemma4:test', 8, 7);
  check('both human scores complete the run', scored.payload.model.status === 'completed', scored.payload.model.status);
  check('human score is stored out of 10', scored.payload.model.results.game.humanScore === 7, String(scored.payload.model.results.game.humanScore));
  check('human score is scaled into the overall', scored.payload.model.score === 91, String(scored.payload.model.score));
  check('completed model clears the review note', scored.payload.model.run?.error === null, String(scored.payload.model.run?.error));
  check(
    'scored suite summary stops saying awaiting',
    !/awaiting/i.test(scored.payload.model.results.ui.detail?.summary ?? ''),
    scored.payload.model.results.ui.detail?.summary,
  );

  await api(base, '/api/models/deepseek-v4.1-flash-test/run', { method: 'POST', body: {} });
  const second = await waitForModel(base, 'deepseek-v4.1-flash-test');
  check('second model completes into review', second.status === 'review', second.status);
  const secondScored = await scoreReview(base, 'deepseek-v4.1-flash-test', 9, 8);
  check('second model completes after review', secondScored.payload.model.status === 'completed');
  check('second model score reflects human scores', secondScored.payload.model.score === 94.5, String(secondScored.payload.model.score));

  state = (await api(base, '/api/state')).payload;
  const ranked = state.models
    .filter((m) => !m.blacklisted && m.status === 'completed' && typeof m.score === 'number')
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  check('leaderboard has both models', ranked.length === 2, String(ranked.length));
  check('leaderboard sorted descending', ranked[0].score >= ranked[1].score);

  const blacklisted = await api(base, '/api/models/gemma4%3Atest/blacklist', {
    method: 'POST',
    body: { blacklisted: true },
  });
  check('blacklist toggle works', blacklisted.payload.model.blacklisted === true);
  const blockedRun = await api(base, '/api/models/gemma4%3Atest/run', { method: 'POST', body: {} });
  check('blacklisted model cannot run', blockedRun.status === 409, String(blockedRun.status));

  const visible = (await api(base, '/api/state')).payload.models.filter((m) => !m.blacklisted);
  check('blacklisted model excluded from leaderboard set', !visible.some((m) => m.id === 'gemma4:test'));

  const unblacklisted = await api(base, '/api/models/gemma4%3Atest/blacklist', {
    method: 'POST',
    body: { blacklisted: false },
  });
  check('unblacklist works', unblacklisted.payload.model.blacklisted === false);

  await api(base, '/api/models/nomic-embed-text/blacklist', {
    method: 'POST',
    body: { blacklisted: true },
  });
  await api(base, '/api/sync', { method: 'POST' });
  const hiddenAfterSync = (await api(base, '/api/models/nomic-embed-text')).payload;
  check('manual hide survives re-sync', hiddenAfterSync.blacklisted === true);
  await api(base, '/api/models/nomic-embed-text/blacklist', {
    method: 'POST',
    body: { blacklisted: false },
  });
  await api(base, '/api/sync', { method: 'POST' });
  const stillAllowed = (await api(base, '/api/models/nomic-embed-text')).payload;
  check('manual unhide survives re-sync', stillAllowed.blacklisted === false);

  await api(base, '/api/sync', { method: 'POST' });
  const preserved = (await api(base, '/api/models/gemma4%3Atest')).payload;
  check('re-sync preserves results', preserved.results?.humaneval?.score === 100);

  const reset = await api(base, '/api/models/gemma4%3Atest/reset', { method: 'POST' });
  check('reset clears results', Object.keys(reset.payload.model.results).length === 0);
  check('reset flips status back to new', reset.payload.model.status === 'new');
  check('reset clears score', reset.payload.model.score === null);

  const disk = JSON.parse(await fs.readFile(path.join(dataDir, 'state.json'), 'utf8'));
  check('state persisted to disk', Boolean(disk.models['deepseek-v4.1-flash-test']));
  check('reset model persisted without results', Object.keys(disk.models['gemma4:test'].results).length === 0);

  // =====================================================================
  // Phase 2 — partial runs must not rank
  // =====================================================================
  console.log('\nphase 2: partial runs');

  // allowlist is enabled, so use an allowlisted model for the partial run
  const partialModel = 'deepseek-v4.1-flash-test';
  await api(base, `/api/models/${encodeURIComponent(partialModel)}/reset`, { method: 'POST' });
  await api(base, `/api/models/${encodeURIComponent(partialModel)}/run`, {
    method: 'POST',
    body: { suites: ['tools'] },
  });
  const partial = await waitForModel(base, partialModel);
  check('partial run status is partial', partial.status === 'partial', partial.status);
  check('partial run has no overall score', partial.score === null, String(partial.score));
  check('partial run still records the suite', typeof partial.results.tools?.score === 'number');
  const partialState = (await api(base, '/api/state')).payload;
  check(
    'partial model is not on the leaderboard',
    !partialState.models.some(
      (m) => m.id === partialModel && m.status === 'completed' && typeof m.score === 'number',
    ),
  );

  // a subset run on a fully-scored model must keep that score
  await api(base, '/api/models/gemma4%3Atest/run', { method: 'POST', body: {} });
  const fullAgain = await waitForModel(base, 'gemma4:test');
  check('full run needs a fresh review', fullAgain.status === 'review', fullAgain.status);
  check('re-run cleared the old human score', fullAgain.results.ui?.humanScore === null, String(fullAgain.results.ui?.humanScore));
  const rescored = await scoreReview(base, 'gemma4:test', 8, 7);
  check('re-scored model returns to completed', rescored.payload.model.status === 'completed', rescored.payload.model.status);
  await api(base, '/api/models/gemma4%3Atest/run', { method: 'POST', body: { suites: ['speed'] } });
  await waitForStatus(base, 'gemma4:test', ['running']);
  const afterSubset = await waitForModel(base, 'gemma4:test');
  check('subset run keeps completed status', afterSubset.status === 'completed', afterSubset.status);
  check(
    'subset run preserves the full score',
    afterSubset.score === rescored.payload.model.score && afterSubset.score === 91,
    `${afterSubset.score} vs ${rescored.payload.model.score}`,
  );

  // =====================================================================
  // Phase 2b — a failed suite in a subset run must not keep a stale score
  // =====================================================================
  console.log('\nphase 2b: stale score');
  const flakyMock = await startMockProvider(['flaky:1b']);
  const flakyDir = await tempDir('benchpanel-flaky-');
  const perfect = { score: 100, detail: { summary: 'seeded' }, metrics: {}, error: null };
  const seeded = {
    version: 1,
    provider: 'mock',
    models: {
      'flaky:1b': {
        id: 'flaky:1b',
        status: 'completed',
        blacklisted: false,
        blacklistReason: null,
        manualOverride: false,
        outOfScope: false,
        results: {
          humaneval: perfect,
          ui: perfect,
          tools: perfect,
          memory: perfect,
          game: perfect,
          speed: { score: null, detail: { summary: 'seeded' }, metrics: { ttftMs: 1, decodeTps: 1, prefillTps: 1 } },
        },
        score: 100,
        speed: { ttftMs: 1, decodeTps: 1, prefillTps: 1 },
        firstSeenAt: '2026-01-01T00:00:00.000Z',
        lastSyncedAt: '2026-01-01T00:00:00.000Z',
        run: { finishedAt: '2026-01-01T00:00:00.000Z' },
      },
    },
  };
  const flaky = await startBenchy({
    dataDir: flakyDir,
    seed: seeded,
    baseUrl: `http://127.0.0.1:${flakyMock.port}/v1`,
  });
  const staleRun = await api(flaky.base, '/api/models/flaky%3A1b/run', {
    method: 'POST',
    body: { suites: ['tools', 'game'] },
  });
  check('subset run on a seeded model is accepted', staleRun.status === 202, String(staleRun.status));
  await waitForStatus(flaky.base, 'flaky:1b', ['running']);
  const staleAfter = await waitForModel(flaky.base, 'flaky:1b');
  check('failed subset run drops the stale score', staleAfter.score === null, String(staleAfter.score));
  check('failed subset run is partial', staleAfter.status === 'partial', staleAfter.status);
  check('failed suite recorded no score', staleAfter.results.game?.score === null, String(staleAfter.results.game?.score));
  check('successful suite in the same run kept its score', staleAfter.results.tools?.score === 100, String(staleAfter.results.tools?.score));
  const scoreFailedArtifact = await api(flaky.base, '/api/models/flaky%3A1b/review', {
    method: 'POST',
    body: { suite: 'game', score: 5 },
  });
  check('scoring a failed artifact is rejected with 409', scoreFailedArtifact.status === 409, String(scoreFailedArtifact.status));
  flakyMock.server.close();

  // =====================================================================
  // Phase 3 — request validation
  // =====================================================================
  console.log('\nphase 3: validation');
  const badSuite = await api(base, '/api/models/gemma4%3Atest/run', {
    method: 'POST',
    body: { suites: ['nope'] },
  });
  check('unknown suite id rejected with 400', badSuite.status === 400, String(badSuite.status));

  const badJson = await api(base, '/api/models/gemma4%3Atest/run', {
    method: 'POST',
    body: '{"suites": [',
  });
  check('invalid JSON rejected with 400', badJson.status === 400, String(badJson.status));

  const nullBody = await api(base, '/api/models/gemma4%3Atest/run', { method: 'POST', body: 'null' });
  check('JSON null body rejected with 400', nullBody.status === 400, String(nullBody.status));

  const badBool = await api(base, '/api/models/gemma4%3Atest/blacklist', {
    method: 'POST',
    body: { blacklisted: 'false' },
  });
  check('string blacklisted flag rejected with 400', badBool.status === 400, String(badBool.status));

  const emptyBool = await api(base, '/api/models/gemma4%3Atest/blacklist', {
    method: 'POST',
    body: {},
  });
  check('missing blacklisted flag rejected with 400', emptyBool.status === 400, String(emptyBool.status));

  const hugeBody = await fetch(`${base}/api/models/gemma4%3Atest/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ suites: ['tools'], padding: 'x'.repeat(1_200_000) }),
  }).catch((err) => ({ status: 0, error: err }));
  check('oversized body rejected with 413', hugeBody.status === 413, String(hugeBody.status));

  const badEncoding = await fetch(`${base}/api/models/%ZZ`, { method: 'GET' });
  check('malformed id encoding rejected with 400', badEncoding.status === 400, String(badEncoding.status));

  const badScore = await api(base, '/api/models/gemma4%3Atest/review', {
    method: 'POST',
    body: { suite: 'ui', score: 11 },
  });
  check('out-of-range score rejected with 400', badScore.status === 400, String(badScore.status));

  const badReviewSuite = await api(base, '/api/models/gemma4%3Atest/review', {
    method: 'POST',
    body: { suite: 'humaneval', score: 5 },
  });
  check('non-human suite rejected with 400', badReviewSuite.status === 400, String(badReviewSuite.status));

  const unscoredSuite = await api(base, '/api/models/other-chat-model/review', {
    method: 'POST',
    body: { suite: 'ui', score: 5 },
  });
  check('review of an ungenerated suite rejected with 409', unscoredSuite.status === 409, String(unscoredSuite.status));

  const malformedArtifact = await fetch(`${base}/artifacts/%E0%A4%A`);
  check('malformed artifact path returns 4xx', malformedArtifact.status >= 400 && malformedArtifact.status < 500, String(malformedArtifact.status));
  const nullByteArtifact = await fetch(`${base}/artifacts/%00`);
  check('null byte artifact path returns 4xx', nullByteArtifact.status >= 400 && nullByteArtifact.status < 500, String(nullByteArtifact.status));
  const stillAlive = await api(base, '/api/state');
  check('server survives malformed artifact requests', stillAlive.status === 200, String(stillAlive.status));

  const cancelIdle = await api(base, '/api/models/gemma4%3Atest/cancel', { method: 'POST' });
  check('cancelling an idle model returns 409', cancelIdle.status === 409, String(cancelIdle.status));
  const cancelUnknown = await api(base, '/api/models/nope/cancel', { method: 'POST' });
  check('cancelling an unknown model returns 404', cancelUnknown.status === 404, String(cancelUnknown.status));

  const unknownModel = await api(base, '/api/models/does-not-exist');
  check('unknown model returns 404', unknownModel.status === 404, String(unknownModel.status));

  const unknownRoute = await api(base, '/api/nope');
  check('unknown route returns 404', unknownRoute.status === 404, String(unknownRoute.status));

  // =====================================================================
  // Phase 4 — blacklist cancels a queued run
  // =====================================================================
  console.log('\nphase 4: cancellation');
  await api(base, '/api/models/gemma4%3Atest/reset', { method: 'POST' });
  await api(base, '/api/models/deepseek-v4.1-flash-test/reset', { method: 'POST' });
  await api(base, '/api/models/gemma4%3Atest/run', { method: 'POST', body: {} });
  const queued = await api(base, '/api/models/deepseek-v4.1-flash-test/run', { method: 'POST', body: {} });
  check('second run is queued', queued.status === 202, String(queued.status));
  await api(base, '/api/models/deepseek-v4.1-flash-test/blacklist', {
    method: 'POST',
    body: { blacklisted: true },
  });
  const firstDone = await waitForModel(base, 'gemma4:test');
  check('first run still completes', firstDone.status === 'review', firstDone.status);
  const cancelled = (await api(base, '/api/models/deepseek-v4.1-flash-test')).payload;
  check('blacklisted queued run never starts', Object.keys(cancelled.results ?? {}).length === 0, JSON.stringify(cancelled.results));
  check('blacklisted queued run is not completed', cancelled.status !== 'completed', cancelled.status);
  await api(base, '/api/models/deepseek-v4.1-flash-test/blacklist', {
    method: 'POST',
    body: { blacklisted: false },
  });

  // =====================================================================
  // Phase 4b — the queue drains on its own
  // =====================================================================
  console.log('\nphase 4b: queue drains');
  await api(base, '/api/models/gemma4%3Atest/reset', { method: 'POST' });
  await api(base, '/api/models/deepseek-v4.1-flash-test/reset', { method: 'POST' });
  await api(base, '/api/models/gemma4%3Atest/run', { method: 'POST', body: {} });
  const queued2 = await api(base, '/api/models/deepseek-v4.1-flash-test/run', { method: 'POST', body: {} });
  check('second model queues behind the first', queued2.payload.queued === 1, JSON.stringify(queued2.payload));
  const firstOfTwo = await waitForModel(base, 'gemma4:test');
  check('first queued model completes', firstOfTwo.status === 'review', firstOfTwo.status);
  const secondOfTwo = await waitForModel(base, 'deepseek-v4.1-flash-test');
  check('queue continues to the second model', secondOfTwo.status === 'review', secondOfTwo.status);
  check('second queued model produced results', typeof secondOfTwo.results?.humaneval?.score === 'number');
  const drained = (await api(base, '/api/state')).payload.runner;
  check('queue is empty after draining', drained.queued.length === 0 && drained.active === null, JSON.stringify(drained));

  // =====================================================================
  // Phase 5 — dead provider: total failure must be an error, not "0.0"
  // =====================================================================
  console.log('\nphase 5: dead provider + restart recovery');
  const deadDir = await tempDir('benchpanel-dead-');
  const seed = {
    version: 1,
    provider: 'mock',
    models: {
      'stuck:1b': {
        id: 'stuck:1b',
        status: 'running',
        blacklisted: false,
        blacklistReason: null,
        manualOverride: false,
        outOfScope: false,
        results: {},
        score: null,
        speed: null,
        firstSeenAt: '2026-01-01T00:00:00.000Z',
        lastSyncedAt: '2026-01-01T00:00:00.000Z',
        run: { startedAt: '2026-01-01T00:00:00.000Z' },
      },
      'orphan:1b': {
        id: 'orphan:1b',
        status: 'new',
        blacklisted: false,
        blacklistReason: null,
        manualOverride: false,
        outOfScope: false,
        results: {},
        score: null,
        speed: null,
        firstSeenAt: '2026-01-01T00:00:00.000Z',
        lastSyncedAt: '2026-01-01T00:00:00.000Z',
        run: null,
      },
    },
  };
  const dead = await startBenchy({
    dataDir: deadDir,
    seed,
    baseUrl: 'http://127.0.0.1:1/v1',
  });

  const recovered = (await api(dead.base, '/api/models/stuck%3A1b')).payload;
  check('crashed run is reconciled to error', recovered.status === 'error', recovered.status);
  check('reconciled run explains itself', /interrupted/i.test(recovered.run?.error ?? ''), recovered.run?.error ?? '');

  const deadSync = await api(dead.base, '/api/sync', { method: 'POST' });
  check('sync against dead provider returns 502', deadSync.status === 502, String(deadSync.status));

  await api(dead.base, '/api/models/orphan%3A1b/run', { method: 'POST', body: {} });
  const failed = await waitForModel(dead.base, 'orphan:1b', 60_000);
  check('total provider failure is status error', failed.status === 'error', failed.status);
  check('total provider failure has no score', failed.score === null, String(failed.score));
  check('total provider failure explains itself', /provider failure/i.test(failed.run?.error ?? ''), failed.run?.error ?? '');
  check('total provider failure has no humaneval score', failed.results.humaneval?.score === null, String(failed.results.humaneval?.score));

  // =====================================================================
  // Phase 5b — an empty/truncated artifact is retried with a bigger budget
  // =====================================================================
  console.log('\nphase 5b: artifact retry');
  const truncMock = await startMockProvider(['truncating:1b']);
  const truncDir = await tempDir('benchpanel-trunc-');
  const trunc = await startBenchy({
    dataDir: truncDir,
    baseUrl: `http://127.0.0.1:${truncMock.port}/v1`,
  });
  await api(trunc.base, '/api/sync', { method: 'POST' });
  const truncRun = await api(trunc.base, '/api/models/truncating%3A1b/run', {
    method: 'POST',
    body: { suites: ['ui'] },
  });
  check('retry run is accepted', truncRun.status === 202, String(truncRun.status));
  await waitForStatus(trunc.base, 'truncating:1b', ['running']);
  const retried = await waitForModel(trunc.base, 'truncating:1b');
  check('artifact retried after an empty first answer', retried.results.ui?.metrics?.attempts === 2, JSON.stringify(retried.results.ui?.metrics));
  check('retried artifact is saved', Boolean(retried.results.ui?.artifactUrl), JSON.stringify(retried.results.ui));
  check('retry produces no error', retried.results.ui?.error === null, String(retried.results.ui?.error));
  const retriedArtifact = await fetch(trunc.base + retried.results.ui.artifactUrl);
  check('retried artifact is served', retriedArtifact.status === 200, String(retriedArtifact.status));
  truncMock.server.close();

  // =====================================================================
  // Phase 6 — hostile model ids from the provider
  // =====================================================================
  console.log('\nphase 6: hostile model ids');
  const protoMock = await startMockProvider(['__proto__', 'constructor', 'gemma4:proto-test']);
  const protoDir = await tempDir('benchpanel-proto-');
  const proto = await startBenchy({
    dataDir: protoDir,
    baseUrl: `http://127.0.0.1:${protoMock.port}/v1`,
  });
  const protoSync = await api(proto.base, '/api/sync', { method: 'POST' });
  check('hostile ids are skipped on sync', protoSync.payload.skipped?.length === 2, JSON.stringify(protoSync.payload.skipped));
  check('safe id is still added', protoSync.payload.added.includes('gemma4:proto-test'), JSON.stringify(protoSync.payload.added));
  const protoGet = await api(proto.base, '/api/models/__proto__');
  check('__proto__ lookup returns 404', protoGet.status === 404, String(protoGet.status));
  const protoState = (await api(proto.base, '/api/state')).payload;
  check('__proto__ never reaches state', protoState.models.every((m) => m.id !== '__proto__'));
  const protoDisk = JSON.parse(await fs.readFile(path.join(protoDir, 'state.json'), 'utf8'));
  check('__proto__ never reaches disk', !Object.hasOwn(protoDisk.models, '__proto__'));
  protoMock.server.close();
} catch (err) {
  failures.push(`harness error: ${err.message}`);
  console.error(err);
} finally {
  for (const child of children) child.kill('SIGKILL');
  mock.server.close();
  for (const dir of tempDirs) await fs.rm(dir, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}
process.exit(0);
