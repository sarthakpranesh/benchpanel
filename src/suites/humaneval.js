import { config } from '../config.js';
import { chat } from '../provider.js';
import { extractCode, runPython } from '../sandbox.js';
import { loadHumanEval } from '../humaneval-data.js';

const CONCURRENCY = config.humanevalConcurrency;
const MAX_TOKENS = config.humanevalMaxTokens;
const TIMEOUT_MS = config.humanevalTimeoutMs;

const SYSTEM =
  'You are a precise Python programmer. Complete the given function so it satisfies its docstring. ' +
  'Reply with the Python code only — no tests, no examples, no prose.';

/**
 * Official HumanEval semantics: the candidate is the problem prompt plus the model's
 * continuation. Always concatenating matters — prompts often define helper functions
 * (e.g. `is_palindrome` for `make_palindrome`) that the tests call.
 */
function buildCandidate(problem, completion) {
  if (!completion) return '';
  const topLevel = /^\s*(from\s|import\s|def\s|class\s)/m.test(completion);
  let body = completion;
  if (!topLevel) {
    const lines = completion.split('\n');
    const indents = lines.filter((line) => line.trim()).map((line) => line.match(/^\s*/)[0].length);
    const shift = indents.length ? Math.min(...indents) : 0;
    body = lines
      .map((line) => (line.trim() ? `    ${line.slice(shift)}` : line))
      .join('\n');
  }
  return `${problem.prompt}\n${body}`;
}

async function solveProblem(problem, model) {
  const started = Date.now();
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `${problem.prompt}\n\n# Complete this function. Do not add tests or a main block.` },
  ];

  let reply;
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      reply = await chat({
        model,
        messages,
        temperature: 0,
        maxTokens: MAX_TOKENS,
        timeoutMs: config.humanevalRequestTimeoutMs,
      });
      break;
    } catch (err) {
      lastError = err;
      // A local backend that is loading or briefly saturated answers 5xx; wait and retry once.
      if (err.status >= 500 && attempt === 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      break;
    }
  }
  if (!reply) {
    const detail = lastError?.body ? ` — ${String(lastError.body).replace(/\s+/g, ' ').slice(0, 140)}` : '';
    return {
      task: problem.task_id,
      passed: false,
      error: `request failed: ${lastError?.message ?? 'unknown'}${detail}`,
      ms: Date.now() - started,
      callOk: false,
    };
  }

  const completion = extractCode(reply.content, 'python');
  const candidate = buildCandidate(problem, completion);
  if (!candidate.trim()) {
    return { task: problem.task_id, passed: false, error: 'empty completion', ms: Date.now() - started, callOk: true };
  }

  const script = `${candidate}\n\n${problem.test}\n\ncheck(${problem.entry_point})\nprint("BENCHPANEL_PASS")\n`;
  const exec = await runPython(script, { timeoutMs: TIMEOUT_MS });
  const passed = exec.code === 0 && exec.stdout.includes('BENCHPANEL_PASS');

  return {
    task: problem.task_id,
    passed,
    error: passed
      ? null
      : exec.timedOut
        ? `timed out after ${TIMEOUT_MS} ms`
        : (exec.stderr.split('\n').filter(Boolean).pop() ?? `exit ${exec.code}`).slice(0, 240),
    ms: Date.now() - started,
    callOk: true,
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function runHumaneval({ model, log = () => {}, isCancelled = () => false }) {
  const problems = loadHumanEval();

  let done = 0;
  const results = await mapLimit(problems, CONCURRENCY, async (problem) => {
    if (isCancelled()) {
      return { task: problem.task_id, passed: false, error: 'cancelled', ms: 0, callOk: false };
    }
    const result = await solveProblem(problem, model);
    done += 1;
    if (done % 20 === 0 || done === problems.length) log(`humaneval: ${done}/${problems.length} checked`);
    return result;
  });

  const completedCalls = results.filter((result) => result.callOk).length;
  const passed = results.filter((result) => result.passed).length;
  const cancelledCount = results.filter((result) => result.error === 'cancelled').length;
  const failures = results.filter((result) => !result.passed);

  const score = completedCalls === 0 ? null : Math.round((passed / results.length) * 1000) / 10;

  return {
    score,
    detail: {
      summary: `${passed}/${results.length} HumanEval problems passed`,
      failures: failures.slice(0, 30).map((failure) => ({
        task: failure.task,
        error: failure.error,
        ms: failure.ms,
      })),
      failuresTruncated: Math.max(0, failures.length - 30),
      concurrency: CONCURRENCY,
    },
    metrics: {
      passed,
      cases: results.length,
      failed: failures.length,
      completedCalls,
      calls: results.length,
      avgMs: Math.round(results.reduce((sum, result) => sum + result.ms, 0) / results.length),
      cancelled: cancelledCount,
    },
  };
}
