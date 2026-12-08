import * as store from './store.js';
import { runHumaneval } from './suites/humaneval.js';
import { runUi } from './suites/ui.js';
import { runTools } from './suites/tools.js';
import { runMemory } from './suites/memory.js';
import { runGame } from './suites/game.js';
import { runSpeed } from './suites/speed.js';

export const SUITES = [
  { id: 'humaneval', label: 'HumanEval (164)', weight: 25, run: runHumaneval },
  { id: 'ui', label: 'UI development', weight: 15, run: runUi, humanReview: true },
  { id: 'tools', label: 'Tool calling', weight: 20, run: runTools },
  { id: 'memory', label: 'Memory recall', weight: 20, run: runMemory },
  { id: 'game', label: 'Web game', weight: 20, run: runGame, humanReview: true },
  { id: 'speed', label: 'Speed probe', weight: 0, run: runSpeed, metricsOnly: true },
];

const queue = [];
const cancelled = new Set();
let active = null;
let onEvent = () => {};

export function httpError(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

export function setEventSink(fn) {
  onEvent = fn;
}

export function runnerStatus() {
  return {
    active: active
      ? {
          model: active.model,
          suite: active.suite,
          startedAt: active.startedAt,
          completed: active.completed,
          total: active.total,
        }
      : null,
    queued: queue.map((entry) => entry.id),
  };
}

export function enqueue(id, options = {}) {
  const model = store.getModel(id);
  if (!model) throw httpError(404, 'unknown model');
  if (model.blacklisted) throw httpError(409, 'model is blacklisted');
  if (options.suites !== undefined) {
    if (!Array.isArray(options.suites) || options.suites.length === 0) {
      throw httpError(400, 'suites must be a non-empty array');
    }
    const unknown = options.suites.filter((suite) => !SUITES.some((s) => s.id === suite));
    if (unknown.length) throw httpError(400, `unknown suite(s): ${unknown.join(', ')}`);
  }
  if (active?.model === id) throw httpError(409, 'model is already running');
  if (queue.some((entry) => entry.id === id)) throw httpError(409, 'model is already queued');

  cancelled.delete(id);
  queue.push({ id, options });
  pump();
  return { queued: queue.findIndex((entry) => entry.id === id) + 1, running: Boolean(active) };
}

/** Drop a queued run and signal an active one to stop at the next suite boundary. */
export function cancel(id) {
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    if (queue[i].id === id) queue.splice(i, 1);
  }
  if (active?.model === id) cancelled.add(id);
}

async function pump() {
  if (active) return;
  while (queue.length) {
    const { id, options } = queue.shift();
    const model = store.getModel(id);
    if (!model || model.blacklisted || cancelled.has(id)) {
      cancelled.delete(id);
      continue;
    }
    active = {
      model: id,
      suite: null,
      startedAt: new Date().toISOString(),
      completed: 0,
      total: SUITES.length,
    };
    try {
      await runModel(id, options);
    } catch (err) {
      store.setStatus(id, 'error');
      store.setRun(id, { error: String(err.message ?? err), finishedAt: new Date().toISOString() });
    } finally {
      active = null;
      cancelled.delete(id);
      onEvent({ type: 'idle' });
    }
  }
}

/**
 * Weighted score across the five scored suites. Returns null unless every scored suite
 * has a numeric result, so partial or half-failed runs never masquerade as a complete score.
 */
export function weightedScore(results) {
  const scored = SUITES.filter((suite) => !suite.metricsOnly);
  if (scored.some((suite) => typeof results?.[suite.id]?.score !== 'number')) return null;
  const total = scored.reduce((sum, suite) => sum + results[suite.id].score * suite.weight, 0);
  return Math.round((total / 100) * 10) / 10;
}

export async function runModel(id, { suites } = {}) {
  const model = store.getModel(id);
  if (!model) throw httpError(404, 'unknown model');

  const selected = suites?.length ? SUITES.filter((s) => suites.includes(s.id)) : SUITES;
  const partial = selected.length !== SUITES.length;
  const priorScore = typeof model.score === 'number' ? model.score : null;
  if (active) {
    active.total = selected.length;
    active.completed = 0;
    active.suite = null;
  }

  store.setStatus(id, 'running');
  store.setRun(id, {
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
    partial,
    suites: selected.map((s) => s.id),
    completedSuites: [],
  });

  const log = (message) => onEvent({ type: 'log', model: id, message });
  log(`starting ${selected.length} suites on ${id}`);

  for (const suite of selected) {
    const current = store.getModel(id);
    if (cancelled.has(id) || current?.blacklisted) break;

    if (active) active.suite = suite.id;
    store.setRun(id, { currentSuite: suite.id });
    onEvent({ type: 'suite:start', model: id, suite: suite.id });
    const startedAt = new Date();
    const isCancelled = () => cancelled.has(id) || Boolean(store.getModel(id)?.blacklisted);
    try {
      const result = await suite.run({ model: id, log, isCancelled });
      const entry = {
        score: typeof result.score === 'number' ? result.score : null,
        detail: result.detail ?? null,
        metrics: result.metrics ?? null,
        error: result.error ?? null,
        ranAt: startedAt.toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
      };
      if (result.artifact?.html) {
        const saved = store.saveArtifact(id, suite.id, result.artifact.html);
        entry.artifactUrl = saved.url;
        entry.artifactBytes = saved.bytes;
        entry.humanScore = null;
      }
      store.recordSuite(id, suite.id, entry);
      if (suite.metricsOnly && entry.metrics) store.setSpeed(id, entry.metrics);
      onEvent({ type: 'suite:done', model: id, suite: suite.id, score: entry.score });
      log(`${suite.id} finished: ${entry.score ?? 'n/a'}`);
    } catch (err) {
      const entry = {
        score: null,
        detail: null,
        metrics: null,
        error: String(err.message ?? err),
        ranAt: startedAt.toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
      };
      store.recordSuite(id, suite.id, entry);
      onEvent({ type: 'suite:error', model: id, suite: suite.id, error: entry.error });
      log(`${suite.id} failed: ${entry.error}`);
    }
    if (active) active.completed += 1;
    store.setRun(id, { completedSuites: Object.keys(store.getModel(id)?.results ?? {}) });
  }

  const fresh = store.getModel(id);
  const results = fresh?.results ?? {};
  const stopped = cancelled.has(id) || Boolean(fresh?.blacklisted);
  cancelled.delete(id);

  const attemptedScored = selected.some((suite) => !suite.metricsOnly);
  const completedCalls = selected
    .filter((suite) => !suite.metricsOnly)
    .reduce(
      (sum, suite) =>
        sum + (results[suite.id]?.metrics?.completedCalls ?? (typeof results[suite.id]?.score === 'number' ? 1 : 0)),
      0,
    );

  // A subset run recomputes the full score when every suite still has a number (e.g. speed-only
  // after a full run); otherwise it keeps the previous score instead of demoting the model.
  // If a suite that this run actually touched failed, the stale score no longer reproduces.
  const fullScore = weightedScore(results);
  const selectedScoredOk = selected
    .filter((suite) => !suite.metricsOnly)
    .every((suite) => typeof results[suite.id]?.score === 'number');
  const score = partial ? (selectedScoredOk ? (fullScore ?? priorScore) : null) : fullScore;

  const scoredSuites = SUITES.filter((suite) => !suite.metricsOnly);
  const humanPending = scoredSuites.some(
    (suite) =>
      suite.humanReview &&
      results[suite.id] &&
      !results[suite.id].error &&
      typeof results[suite.id].score !== 'number',
  );
  const autoFailed = scoredSuites.some(
    (suite) => !suite.humanReview && results[suite.id] && typeof results[suite.id].score !== 'number',
  );

  let status;
  let runError = null;

  if (stopped) {
    status = 'error';
    runError = fresh?.blacklisted
      ? 'cancelled: model was blacklisted mid-run'
      : 'cancelled: run cancelled';
  } else if (attemptedScored && completedCalls === 0) {
    status = 'error';
    runError = 'provider failure: no suite completed a model response';
  } else if (score !== null) {
    status = 'completed';
  } else if (humanPending && !autoFailed) {
    status = 'review';
    runError = 'awaiting your scores for the generated UI and game';
  } else if (partial) {
    status = 'partial';
    runError = `partial run: ${selected.map((s) => s.id).join(', ')} — no overall score`;
  } else {
    status = 'partial';
    runError = 'incomplete: one or more suites produced no score';
  }

  store.setScore(id, status === 'completed' ? score : null);
  store.setStatus(id, status);
  store.setRun(id, {
    finishedAt: new Date().toISOString(),
    currentSuite: null,
    error: runError,
    partial,
  });
  onEvent({ type: 'model:done', model: id, score: status === 'completed' ? score : null, status });
  return status === 'completed' ? score : null;
}

/**
 * Recompute the weighted score after human review. Promotes review → completed once every
 * scored suite has a number, and demotes completed → review if a re-run cleared a human score.
 */
export function recompute(id) {
  const model = store.getModel(id);
  if (!model) return null;
  const results = model.results ?? {};
  const score = weightedScore(results);
  store.setScore(id, score);

  // A run in flight owns the status; scoring the previous results must not mark it complete.
  if (active?.model === id) return store.getModel(id);

  if (score !== null) {
    if (model.status !== 'completed') store.setStatus(id, 'completed');
    if (model.run?.error) store.setRun(id, { error: null });
  } else if (['completed', 'review'].includes(model.status)) {
    store.setStatus(id, 'review');
  }
  return store.getModel(id);
}

export function resetRunner() {
  queue.length = 0;
  active = null;
  cancelled.clear();
}
