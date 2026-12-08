import { chat } from '../provider.js';

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Get the current weather for a city.',
      parameters: {
        type: 'object',
        properties: {
          city: { type: 'string', description: 'City name' },
          unit: { type: 'string', enum: ['celsius', 'fahrenheit'] },
        },
        required: ['city', 'unit'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add',
      description: 'Add two numbers and return the sum.',
      parameters: {
        type: 'object',
        properties: { a: { type: 'number' }, b: { type: 'number' } },
        required: ['a', 'b'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'multiply',
      description: 'Multiply two numbers and return the product.',
      parameters: {
        type: 'object',
        properties: { a: { type: 'number' }, b: { type: 'number' } },
        required: ['a', 'b'],
      },
    },
  },
];

function parseArgs(call) {
  try {
    const raw = call?.function?.arguments;
    if (raw && typeof raw === 'object') return raw;
    return JSON.parse(raw ?? '{}');
  } catch {
    return null;
  }
}

function firstCall(reply) {
  const call = reply.toolCalls?.[0];
  if (!call) return null;
  return { name: call?.function?.name ?? '', args: parseArgs(call), id: call.id };
}

export async function runTools({ model, log = () => {} }) {
  const scenarios = [];

  // 1. single tool call with typed arguments
  {
    let score = 0;
    let note = 'no tool call';
    try {
      const reply = await chat({
        model,
        tools: TOOLS,
        messages: [
          {
            role: 'user',
            content: 'Use the get_weather tool to check the weather in Paris in celsius.',
          },
        ],
        temperature: 0,
        maxTokens: 300,
      });
      const call = firstCall(reply);
      if (call?.name === 'get_weather' && call.args) {
        const cityOk = /paris/i.test(String(call.args.city ?? ''));
        const unitOk = /celsius/i.test(String(call.args.unit ?? ''));
        score = cityOk && unitOk ? 1 : 0.5;
        note = `get_weather(${JSON.stringify(call.args)})`;
      } else if (call) {
        note = `wrong tool: ${call.name}`;
      }
    } catch (err) {
      note = `error: ${err.message}`;
    }
    scenarios.push({ id: 'single-call', score, note });
  }

  // 2. two-step chain: add -> multiply
  {
    let score = 0;
    let note = 'no tool call';
    try {
      const messages = [
        {
          role: 'user',
          content:
            'Use the add tool to add 17 and 25. Then use the multiply tool to multiply that result by 3. Report the final number.',
        },
      ];
      const first = await chat({ model, tools: TOOLS, messages, temperature: 0, maxTokens: 300 });
      const call1 = firstCall(first);
      if (call1?.name === 'add' && call1.args) {
        const sumOk = Number(call1.args.a) === 17 && Number(call1.args.b) === 25;
        score += sumOk ? 0.5 : 0.25;
        note = `add(${JSON.stringify(call1.args)})`;

        const toolCall = first.toolCalls[0];
        const followUp = [
          ...messages,
          {
            role: 'assistant',
            content: first.content || null,
            tool_calls: first.toolCalls,
          },
          { role: 'tool', tool_call_id: toolCall.id ?? 'call_1', content: '42' },
        ];
        const second = await chat({
          model,
          tools: TOOLS,
          messages: followUp,
          temperature: 0,
          maxTokens: 300,
        });
        const call2 = firstCall(second);
        if (call2?.name === 'multiply' && call2.args) {
          const productOk = Number(call2.args.a) === 42 && Number(call2.args.b) === 3;
          score += productOk ? 0.5 : 0.25;
          note += ` -> multiply(${JSON.stringify(call2.args)})`;
        } else {
          note += ` -> ${call2 ? `wrong tool ${call2.name}` : 'no second call'}`;
        }
      } else {
        note = call1 ? `wrong tool: ${call1.name}` : 'no tool call';
      }
    } catch (err) {
      note = `error: ${err.message}`;
    }
    scenarios.push({ id: 'two-step-chain', score, note });
  }

  // 3. no tool needed -> must answer directly
  {
    let score = 0;
    let note = 'no tool call';
    try {
      const reply = await chat({
        model,
        tools: TOOLS,
        messages: [
          {
            role: 'user',
            content: 'What is 12 * 12? Answer directly in one short sentence. Do not call any tool.',
          },
        ],
        temperature: 0,
        maxTokens: 200,
      });
      const called = reply.toolCalls?.length > 0;
      const correct = /\b144\b/.test(reply.content ?? '');
      if (!called && correct) {
        score = 1;
        note = 'answered directly with 144';
      } else if (called) {
        note = 'called a tool when none was needed';
      } else {
        note = 'answered without 144';
      }
    } catch (err) {
      note = `error: ${err.message}`;
    }
    scenarios.push({ id: 'no-tool-needed', score, note });
  }

  const completedCalls = scenarios.filter((s) => !s.note.startsWith('error:')).length;
  const mean = scenarios.reduce((sum, s) => sum + s.score, 0) / scenarios.length;
  const score = completedCalls === 0 ? null : Math.round(mean * 1000) / 10;
  log(`tools: ${score}% (${scenarios.map((s) => s.id + '=' + s.score).join(', ')})`);
  return {
    score,
    detail: { summary: `${scenarios.filter((s) => s.score === 1).length}/${scenarios.length} scenarios fully correct`, scenarios },
    metrics: {
      scenarios: scenarios.length,
      completedCalls,
    },
  };
}
