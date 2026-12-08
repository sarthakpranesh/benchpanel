import { config } from '../config.js';
import { chatStream } from '../provider.js';
import { extractDocument } from '../sandbox.js';

const INITIAL_TOKENS = config.artifactTokens;
const MAX_TOKENS = config.artifactMaxTokens;

/**
 * Generate a single-file HTML artifact.
 *
 * Reasoning models can burn the whole output budget before writing any content
 * (`finish_reason: "length"`, empty `content`). So: start with a generous budget, retry
 * once with double when the answer is empty/truncated, and shrink instead of failing when
 * the provider rejects the request size.
 */
export async function generateHtml({ model, messages, log = () => {} }) {
  let budget = INITIAL_TOKENS;
  let attempt = 0;
  let html = '';
  let reply = null;
  let exhausted = false;

  for (let tries = 0; tries < 3; tries += 1) {
    attempt += 1;
    try {
      // Streamed on purpose: a silent non-streaming request gets its connection cut by
      // ~5-minute idle/write timeouts on local servers before a slow model finishes.
      reply = await chatStream({
        model,
        messages,
        maxTokens: budget,
        timeoutMs: config.artifactTimeoutMs,
      });
    } catch (err) {
      // Some backends reject a large max_tokens; shrink and try again.
      if (err.status >= 400 && err.status < 500 && budget > 4000) {
        budget = Math.floor(budget / 2);
        log(`artifact request rejected (${err.status}); retrying with ${budget} tokens`);
        continue;
      }
      throw err;
    }

    html = extractDocument(reply.content);
    const reasoningChars = (reply.reasoning ?? '').length;
    const empty = html.trim().length < 40;
    const truncated = reply.finishReason === 'length';
    log(
      `attempt ${attempt}: ${html.length} chars, finish ${reply.finishReason ?? '?'}` +
        (reasoningChars ? `, ${reasoningChars} reasoning chars` : ''),
    );

    if (!empty && !truncated) {
      return { html, reply, attempts: attempt, exhausted: false };
    }
    if (budget >= MAX_TOKENS) {
      exhausted = true;
      break;
    }
    budget = Math.min(MAX_TOKENS, budget * 2);
  }

  return { html, reply, attempts: attempt, exhausted };
}

export function describeEmptyOutput(reply) {
  if (!reply) return 'model returned no output';
  const reasoning = (reply.reasoning ?? '').length;
  if (reasoning) {
    return `model used its entire ${reply.usage?.completion_tokens ?? 'output'} token budget on reasoning (finish_reason=${reply.finishReason}) and wrote no file`;
  }
  return `model returned no file (finish_reason=${reply.finishReason ?? 'unknown'})`;
}
