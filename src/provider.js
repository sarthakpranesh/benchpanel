import { config } from './config.js';
import { getProvider } from './provider-config.js';

export class ProviderError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.body = body;
  }
}

function authHeaders(provider) {
  const headers = { 'content-type': 'application/json' };
  if (provider.apiKey) headers.authorization = `Bearer ${provider.apiKey}`;
  return headers;
}

async function request(provider, pathname, { method = 'GET', body, timeoutMs = config.timeoutMs } = {}) {
  const url = `${provider.baseUrl}${pathname}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: authHeaders(provider),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const timeout = err.name === 'AbortError';
    throw new ProviderError(
      timeout ? `provider timed out after ${Math.round(timeoutMs / 1000)}s` : `request to ${url} failed: ${err.message}`,
      { status: 0 },
    );
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  if (!res.ok) {
    throw new ProviderError(`provider returned ${res.status} for ${pathname}`, {
      status: res.status,
      body: text.slice(0, 600),
    });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError(`provider returned non-JSON for ${pathname}`, {
      status: res.status,
      body: text.slice(0, 600),
    });
  }
}

export async function listModels() {
  const provider = getProvider();
  const payload = await request(provider, '/models', { timeoutMs: 30_000 });
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return rows
    .map((row) => ({
      id: row.id ?? row.model ?? row.name,
      ownedBy: row.owned_by ?? null,
      created: row.created ?? null,
    }))
    .filter((row) => typeof row.id === 'string' && row.id.length > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function health() {
  const provider = getProvider();
  return {
    provider: provider.label,
    baseUrl: provider.baseUrl,
    hasKey: Boolean(provider.apiKey),
  };
}

/**
 * Non-streaming completion.
 * @returns {Promise<{content: string, reasoning: string, toolCalls: Array, finishReason: string, usage: object, latencyMs: number}>}
 */
export async function chat({ model, messages, tools, temperature = 0, maxTokens = 512, timeoutMs }) {
  const provider = getProvider();
  const body = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
  };
  if (tools?.length) body.tools = tools;
  const started = performance.now();
  const payload = await request(provider, '/chat/completions', { method: 'POST', body, timeoutMs });
  const latencyMs = Math.round(performance.now() - started);
  const choice = payload?.choices?.[0] ?? {};
  const message = choice.message ?? {};
  return {
    content: message.content ?? '',
    reasoning: message.reasoning ?? message.reasoning_content ?? '',
    toolCalls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
    finishReason: choice.finish_reason ?? null,
    usage: payload?.usage ?? {},
    latencyMs,
  };
}

/**
 * Streamed completion used for the speed probe.
 * Splits total wall time into time-to-first-token and inter-token decode time.
 */
export async function chatStream({ model, messages, maxTokens, timeoutMs = config.timeoutMs }) {
  const provider = getProvider();
  const url = `${provider.baseUrl}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: authHeaders(provider),
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages,
        temperature: 0,
        max_tokens: maxTokens,
        stream: true,
        stream_options: { include_usage: true },
      }),
    });
  } catch (err) {
    clearTimeout(timer);
    const timeout = err.name === 'AbortError';
    throw new ProviderError(
      timeout ? `stream timed out after ${Math.round(timeoutMs / 1000)}s` : `stream to ${url} failed: ${err.message}`,
      { status: 0 },
    );
  }
  if (!res.ok || !res.body) {
    clearTimeout(timer);
    const text = await res.text().catch(() => '');
    throw new ProviderError(`provider returned ${res.status} for stream`, {
      status: res.status,
      body: text.slice(0, 600),
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let firstTokenAt = null;
  let chunkCount = 0;
  let usage = {};
  let text = '';
  let reasoning = '';
  let finishReason = null;

  const handleLine = (line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (event.usage) usage = event.usage;
    const choice = event?.choices?.[0];
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    const delta = choice?.delta;
    if (delta?.content) text += delta.content;
    if (delta?.reasoning) reasoning += delta.reasoning;
    // Some servers send only `reasoning` while thinking; count it for timing, not for markup.
    const piece = delta?.content || delta?.reasoning || delta?.reasoning_content || '';
    if (piece) {
      const now = performance.now();
      if (firstTokenAt === null) firstTokenAt = now;
      chunkCount += 1;
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) handleLine(line.trim());
    }
    if (buffer) handleLine(buffer.trim());
  } finally {
    clearTimeout(timer);
  }

  const completedAt = performance.now();
  const timings = metricsFrom({
    promptTokens: Number(usage.prompt_tokens ?? 0),
    completionTokens: Number(usage.completion_tokens ?? 0) || chunkCount,
    ttftMs: firstTokenAt ? Math.round(firstTokenAt - started) : null,
    totalMs: Math.round(completedAt - started),
  });
  return {
    content: text,
    reasoning,
    finishReason,
    usage,
    text: text.slice(0, 2000),
    ...timings,
  };
}

/**
 * Derive prefill/decode rates from raw counters.
 * Decode uses wall-clock from first token to end of stream: SSE chunk batching makes
 * inter-chunk deltas wildly noisy on hosted providers.
 */
export function metricsFrom({ promptTokens = 0, completionTokens = 0, ttftMs = null, totalMs = 0 }) {
  const decodeWindowMs = ttftMs !== null ? totalMs - ttftMs : null;
  return {
    promptTokens,
    completionTokens,
    ttftMs,
    totalMs,
    prefillTps:
      promptTokens > 0 && ttftMs > 0 ? Number((promptTokens / (ttftMs / 1000)).toFixed(1)) : null,
    decodeTps:
      completionTokens > 1 && decodeWindowMs > 0
        ? Number(((completionTokens - 1) / (decodeWindowMs / 1000)).toFixed(1))
        : null,
  };
}
