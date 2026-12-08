import { chat } from '../provider.js';

const WORDS = (
  'the build system keeps a ledger of artefacts produced during each pipeline stage while ' +
  'operators review dashboards that summarise queue latency throughput and cache behaviour ' +
  'every service emits structured events into a shared topic which the collector folds into ' +
  'hourly aggregates and long term summaries for later inspection by the platform team'
).split(' ');

function filler(chars) {
  const out = [];
  let size = 0;
  let i = 0;
  while (size < chars) {
    const sentence = Array.from({ length: 18 }, (_, k) => WORDS[(i * 7 + k * 3) % WORDS.length]).join(' ');
    const text = sentence.charAt(0).toUpperCase() + sentence.slice(1) + '.';
    out.push(text);
    size += text.length + 1;
    i += 1;
    if (i % 4 === 0) {
      out.push('');
      size += 1;
    }
  }
  return out.join('\n');
}

function insertAt(text, depth, needle) {
  const at = Math.floor(text.length * depth);
  const boundary = text.indexOf('\n', at);
  const cut = boundary === -1 ? text.length : boundary;
  return `${text.slice(0, cut)}\n\n${needle}\n\n${text.slice(cut)}`;
}

function withNeedle(chars, depth, needle) {
  return insertAt(filler(chars), depth, needle);
}

const CASES = [
  {
    id: 'shallow',
    chars: 6000,
    depth: 0.15,
    needle: 'The vault code for Project Kestrel is ZX-4471.',
    question: 'What is the vault code for Project Kestrel? Reply with just the code.',
    check: (answer) => /zx[\s-]?4471/i.test(answer),
    expected: 'ZX-4471',
    weight: 0.8,
  },
  {
    id: 'middle',
    chars: 18000,
    depth: 0.5,
    needle: 'The staging cluster is named Bluefin-9.',
    question: 'What is the name of the staging cluster? Reply with just the name.',
    check: (answer) => /bluefin[\s-]?9/i.test(answer),
    expected: 'Bluefin-9',
    weight: 1,
  },
  {
    id: 'deep',
    chars: 36000,
    depth: 0.9,
    needle: 'The rollback window for release 4.2 is 37 minutes.',
    question: 'How many minutes is the rollback window for release 4.2? Reply with just the number.',
    check: (answer) => /\b37\b/.test(answer),
    expected: '37',
    weight: 1.2,
  },
  {
    id: 'aggregate',
    chars: 12000,
    depth: 0.3,
    needles: [
      'The build runner label is falcon-3.',
      'The artefact retention period is 45 days.',
    ],
    secondDepth: 0.75,
    question:
      'What is the build runner label, and how many days are artefact retained? Reply with both values.',
    check: (answer) => /falcon[\s-]?3/i.test(answer) && /\b45\b/.test(answer),
    expected: 'falcon-3 and 45 days',
    weight: 1,
  },
];

const SYSTEM = 'Answer only from the supplied context. Be terse; no explanation, no preamble.';

export async function runMemory({ model, log = () => {} }) {
  const results = [];

  for (const testCase of CASES) {
    let context;
    if (testCase.needles) {
      const base = filler(testCase.chars);
      context = insertAt(insertAt(base, testCase.depth, testCase.needles[0]), testCase.secondDepth, testCase.needles[1]);
    } else {
      context = withNeedle(testCase.chars, testCase.depth, testCase.needle);
    }

    try {
      const reply = await chat({
        model,
        temperature: 0,
        maxTokens: 80,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: `Context:\n${context}\n\nQuestion: ${testCase.question}` },
        ],
      });
      const answer = (reply.content ?? '').trim();
      const passed = testCase.check(answer);
      results.push({
        id: testCase.id,
        ctxChars: context.length,
        depth: testCase.depth,
        expected: testCase.expected,
        got: answer.slice(0, 160),
        passed,
        promptTokens: reply.usage?.prompt_tokens ?? null,
        weight: testCase.weight,
      });
      log(`${testCase.id}: ${passed ? 'hit' : 'miss'}`);
    } catch (err) {
      results.push({
        id: testCase.id,
        ctxChars: context.length,
        depth: testCase.depth,
        expected: testCase.expected,
        got: `error: ${err.message}`,
        passed: false,
        weight: testCase.weight,
      });
      log(`${testCase.id}: error`);
    }
  }

  const weightTotal = results.reduce((s, r) => s + r.weight, 0);
  const weighted = results.reduce((s, r) => s + (r.passed ? r.weight : 0), 0);
  const completedCalls = results.filter((r) => !String(r.got ?? '').startsWith('error:')).length;
  const score = completedCalls === 0 ? null : Math.round((weighted / weightTotal) * 1000) / 10;
  return {
    score,
    detail: {
      summary: `${results.filter((r) => r.passed).length}/${results.length} recalls correct`,
      cases: results,
    },
    metrics: {
      hits: results.filter((r) => r.passed).length,
      cases: results.length,
      completedCalls,
      maxCtxChars: Math.max(...results.map((r) => r.ctxChars)),
    },
  };
}
