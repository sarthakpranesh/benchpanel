import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  root,
  port: Number(process.env.PORT ?? 4173),
  host: process.env.HOST ?? '127.0.0.1',
  // Server storage. Resolve to an absolute path: artifact serving compares against this prefix.
  dataDir: path.resolve(process.env.BENCHPANEL_DATA_DIR ?? path.join(root, 'data')),
  providersFile: path.resolve(process.env.BENCHPANEL_PROVIDERS_FILE ?? path.join(root, 'providers.json')),

  // Internal benchmark settings. These are not deployment configuration.
  timeoutMs: 180_000,
  artifactTimeoutMs: 1_800_000,
  humanevalRequestTimeoutMs: 300_000,
  artifactTokens: 16_000,
  artifactMaxTokens: 32_000,
  humanevalConcurrency: 1,
  humanevalMaxTokens: 1_024,
  humanevalTimeoutMs: 10_000,
  speedPromptTokens: 900,
  speedMaxTokens: 128,
};
