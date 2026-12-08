import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

/**
 * Official HumanEval (openai/human-eval), vendored as HumanEval.jsonl.gz.
 * 164 hand-written Python problems with their own test functions.
 * Dataset: MIT licence — see vendor/human_eval/LICENSE.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DATASET_PATH = path.join(HERE, '..', 'vendor', 'human_eval', 'HumanEval.jsonl.gz');

let cache = null;

export function loadHumanEval() {
  if (cache) return cache;
  const raw = fs.readFileSync(DATASET_PATH);
  const jsonl = DATASET_PATH.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
  const problems = jsonl
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));

  if (problems.length !== 164) {
    throw new Error(`HumanEval dataset should contain 164 problems, found ${problems.length}`);
  }
  cache = problems;
  return cache;
}
