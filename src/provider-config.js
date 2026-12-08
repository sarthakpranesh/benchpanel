import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from './config.js';

function expandHome(file) {
  return file.startsWith('~/') ? path.join(os.homedir(), file.slice(2)) : file;
}

function readAuthKey(file, provider) {
  const candidates = [
    file ? expandHome(file) : null,
    path.join(os.homedir(), '.local/share/opencode/auth.json'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const auth = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      const entry = auth[provider];
      if (entry && typeof entry.key === 'string' && entry.key) return entry.key;
    } catch {
      /* ignore: no auth store available */
    }
  }
  return '';
}

function normalizeProvider(id, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`providers.json: provider "${id}" must be an object`);
  }
  const baseUrl = String(raw.baseUrl ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error(`providers.json: provider "${id}" needs an http(s) baseUrl`);
  }

  let apiKey = typeof raw.apiKey === 'string' ? raw.apiKey : '';
  if (!apiKey && typeof raw.apiKeyEnv === 'string' && raw.apiKeyEnv) {
    apiKey = process.env[raw.apiKeyEnv] ?? '';
  }
  if (!apiKey && typeof raw.authProvider === 'string' && raw.authProvider) {
    apiKey = readAuthKey(raw.authFile, raw.authProvider);
  }

  return {
    id,
    label: typeof raw.label === 'string' && raw.label ? raw.label : id,
    baseUrl,
    apiKey,
  };
}

export function loadProviderConfig(file = config.providersFile) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`provider config not found: ${file} (copy providers.example.json to providers.json)`);
    }
    throw new Error(`cannot read provider config ${file}: ${err.message}`);
  }

  const providers = doc?.providers;
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) {
    throw new Error(`providers.json: "providers" must be an object`);
  }
  const ids = Object.keys(providers);
  if (!ids.length) throw new Error(`providers.json: no providers defined`);

  const active = doc.active ?? (ids.length === 1 ? ids[0] : '');
  if (!active || !Object.hasOwn(providers, active)) {
    throw new Error(`providers.json: "active" must be one of: ${ids.join(', ')}`);
  }
  return normalizeProvider(active, providers[active]);
}

let cached = null;

export function getProvider() {
  if (!cached) cached = loadProviderConfig();
  return cached;
}

export function resetProvider() {
  cached = null;
}
