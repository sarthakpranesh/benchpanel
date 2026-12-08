import crypto from 'node:crypto';
import { config } from '../config.js';
import { chatStream } from '../provider.js';

const VOCAB = (
  'signal latency buffer window queue worker socket packet cache shard replica index batch ' +
  'frame stream chunk kernel thread scheduler memory storage network protocol vector scalar ' +
  'matrix tensor token prompt context window budget sample trace span metric gauge histogram'
).split(' ');

function buildPrompt(targetTokens) {
  const nonce = crypto.randomBytes(6).toString('hex');
  const words = Math.max(64, Math.floor(targetTokens * 1.05));
  const parts = [`Benchmark session ${nonce}.`];
  for (let i = 1; i < words; i += 1) {
    parts.push(VOCAB[(i * 11 + nonce.charCodeAt(i % 6)) % VOCAB.length]);
    if (i % 14 === 0) parts.push(String(i));
  }
  parts.push(
    '\n\nTask: reply with a numbered list from 1 to 40, each line just the number and a random hyphenated two-word phrase.',
  );
  return parts.join(' ');
}

export async function runSpeed({ model, log = () => {} }) {
  const prompt = buildPrompt(config.speedPromptTokens);
  const runs = [];

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await chatStream({
        model,
        maxTokens: config.speedMaxTokens,
        messages: [
          { role: 'system', content: 'Follow the task exactly. Output only the list.' },
          { role: 'user', content: prompt },
        ],
      });
      runs.push(result);
      log(`speed run ${attempt + 1}: ttft=${result.ttftMs}ms decode=${result.decodeTps} t/s`);
      if (!result.decodeTps) break;
    } catch (err) {
      log(`speed run ${attempt + 1}: error ${err.message}`);
    }
  }

  if (runs.length === 0) {
    return {
      score: null,
      detail: { summary: 'speed probe failed', runs: [] },
      error: 'speed probe failed',
    };
  }

  const best = runs.reduce((a, b) => ((b.decodeTps ?? 0) > (a.decodeTps ?? 0) ? b : a));
  return {
    score: null,
    detail: {
      summary: `TTFT ${best.ttftMs} ms, decode ${best.decodeTps ?? '?'} tok/s, prefill ${best.prefillTps ?? '?'} tok/s`,
      runs: runs.map((r) => ({
        promptTokens: r.promptTokens,
        completionTokens: r.completionTokens,
        ttftMs: r.ttftMs,
        totalMs: r.totalMs,
        prefillTps: r.prefillTps,
        decodeTps: r.decodeTps,
      })),
    },
    metrics: {
      ttftMs: best.ttftMs,
      prefillTps: best.prefillTps,
      decodeTps: best.decodeTps,
      promptTokens: best.promptTokens,
      completionTokens: best.completionTokens,
      totalMs: best.totalMs,
    },
  };
}
