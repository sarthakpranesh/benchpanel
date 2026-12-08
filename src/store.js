import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const STATE_FILE = path.join(config.dataDir, 'state.json');
export const ARTIFACTS_DIR = path.join(config.dataDir, 'artifacts');
const UNSAFE_IDS = new Set(['__proto__', 'constructor', 'prototype']);
const EMPTY = { version: 1, updatedAt: null, provider: null, models: {} };

let state = null;

function ensureDir() {
  fs.mkdirSync(config.dataDir, { recursive: true });
}

export function isUnsafeId(id) {
  return UNSAFE_IDS.has(id);
}

export function load() {
  if (state) return state;
  ensureDir();
  try {
    state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      // Keep the damaged file instead of silently nuking history.
      const backup = `${STATE_FILE}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(STATE_FILE, backup);
        console.warn(`BenchPanel: unreadable state.json, backed up to ${backup}`);
      } catch {
        console.warn('BenchPanel: unreadable state.json, could not back it up');
      }
    }
    state = structuredClone(EMPTY);
  }

  if (!state.models || typeof state.models !== 'object') state.models = {};
  let dirty = false;

  for (const key of Object.keys(state.models)) {
    if (isUnsafeId(key)) {
      delete state.models[key];
      dirty = true;
    }
  }

  // A crash mid-run must not leave a run "in flight" forever, even if the status was
  // rewritten by a review while it was active.
  for (const model of Object.values(state.models)) {
    if (model?.run?.currentSuite) {
      model.run = {
        ...model.run,
        currentSuite: null,
        finishedAt: model.run.finishedAt ?? new Date().toISOString(),
      };
      if (model.status === 'running') {
        model.status = 'error';
        model.run.error = model.run.error ?? 'interrupted: BenchPanel restarted mid-run';
      }
      dirty = true;
    }
  }

  // A crash mid-run must not leave a model pinned on "running" forever.
  for (const model of Object.values(state.models)) {
    if (model?.status === 'running' && !model.run?.currentSuite) {
      model.status = 'error';
      model.run = {
        ...(model.run ?? {}),
        error: model.run?.error ?? 'interrupted: BenchPanel restarted mid-run',
        finishedAt: new Date().toISOString(),
      };
      dirty = true;
    }
  }

  if (dirty) save();
  return state;
}

export function save() {
  ensureDir();
  state.updatedAt = new Date().toISOString();
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

export function getModel(id) {
  load();
  if (isUnsafeId(id) || !Object.hasOwn(state.models, id)) return null;
  return state.models[id];
}

export function allModels() {
  load();
  return Object.values(state.models);
}

export function createModel(id) {
  return {
    id,
    status: 'new',
    blacklisted: false,
    blacklistReason: null,
    manualOverride: false,
    results: {},
    score: null,
    speed: null,
    firstSeenAt: new Date().toISOString(),
    lastSyncedAt: new Date().toISOString(),
    run: null,
  };
}

/** Merge a provider model list into the store. Never destroys results. */
export function syncModels(ids, providerLabel = null) {
  load();
  const now = new Date().toISOString();
  const present = new Set(ids);
  const added = [];
  const skipped = [];

  for (const id of ids) {
    if (isUnsafeId(id) || !id) {
      skipped.push(id);
      continue;
    }
    if (!Object.hasOwn(state.models, id)) {
      state.models[id] = createModel(id);
      added.push(id);
      continue;
    }
    const existing = state.models[id];
    existing.lastSyncedAt = now;
  }

  for (const model of Object.values(state.models)) {
    model.presentOnProvider = present.has(model.id);
  }
  if (providerLabel) state.provider = providerLabel;
  save();
  return { added, skipped, total: ids.length };
}

export function setBlacklist(id, blacklisted, reason = 'manual') {
  const model = getModel(id);
  if (!model) return null;
  model.blacklisted = Boolean(blacklisted);
  model.blacklistReason = blacklisted ? reason : null;
  model.manualOverride = true;
  if (blacklisted && model.status === 'running') model.status = 'error';
  save();
  return model;
}

/**
 * Persist a generated single-file artifact (HTML) so the UI can render it in a sandboxed
 * iframe. Returns a URL relative to the server root.
 */
export function saveArtifact(modelId, suite, html) {
  ensureDir();
  const slug = modelId.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 40) || 'model';
  const bucket = crypto.createHash('sha1').update(modelId).digest('hex').slice(0, 12);
  const rel = path.posix.join(`${bucket}-${slug}`, `${suite}.html`);
  const full = path.join(ARTIFACTS_DIR, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, html, 'utf8');
  return { url: `/artifacts/${rel}`, bytes: Buffer.byteLength(html) };
}

/** Human review score (0..10). Stored as 0..100 in `score` so weights stay uniform. */
export function setHumanScore(id, suite, value) {
  const model = getModel(id);
  const result = model?.results?.[suite];
  if (!result) return null;
  if (value === null) {
    result.humanScore = null;
    result.score = null;
    result.reviewedAt = null;
  } else {
    result.humanScore = value;
    result.score = Math.round(value * 10 * 10) / 10;
    result.reviewedAt = new Date().toISOString();
    if (result.detail && typeof result.detail === 'object') {
      const chars = result.metrics?.chars;
      result.detail.summary = `Human-scored ${value}/10${chars ? ` (${chars} chars generated)` : ''}`;
    }
  }
  save();
  return model;
}

export function resetResults(id) {
  const model = getModel(id);
  if (!model) return null;
  model.results = {};
  model.score = null;
  model.speed = null;
  model.status = 'new';
  model.run = null;
  save();
  return model;
}

export function recordSuite(id, suite, result) {
  const model = getModel(id);
  if (!model) return null;
  model.results[suite] = result;
  save();
  return model;
}

export function setRun(id, patch) {
  const model = getModel(id);
  if (!model) return null;
  model.run = { ...(model.run ?? {}), ...patch };
  save();
  return model;
}

export function setStatus(id, status) {
  const model = getModel(id);
  if (!model) return null;
  model.status = status;
  save();
  return model;
}

/** Score only. Status transitions are explicit so partial runs are not mistaken for results. */
export function setScore(id, score) {
  const model = getModel(id);
  if (!model) return null;
  model.score = score;
  save();
  return model;
}

export function setSpeed(id, speed) {
  const model = getModel(id);
  if (!model) return null;
  model.speed = speed;
  save();
  return model;
}

export function publicState() {
  load();
  return {
    updatedAt: state.updatedAt,
    provider: state.provider,
    models: Object.values(state.models),
  };
}
