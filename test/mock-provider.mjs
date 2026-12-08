import http from 'node:http';
import { loadHumanEval } from '../src/humaneval-data.js';

/**
 * Minimal OpenAI-compatible mock used by the offline e2e test.
 * Answers each BenchPanel suite prompt well enough to exercise scoring end to end.
 */

const UI_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Nimbus Desk — stand tall, work calm</title>
  <style>
    :root { --bg:#ffffff; --fg:#14181d; --line:#dfe4ea; --accent:#2563eb; }
    @media (prefers-color-scheme: dark) { :root { --bg:#0f1419; --fg:#e8eef5; --line:#26313c; } }
    * { box-sizing:border-box; }
    body { margin:0; font-family:system-ui, sans-serif; background:var(--bg); color:var(--fg); }
    header { position:sticky; top:0; display:flex; gap:16px; align-items:center; justify-content:space-between;
             padding:14px 24px; border-bottom:1px solid var(--line); background:var(--bg); }
    nav ul { display:flex; gap:16px; list-style:none; margin:0; padding:0; }
    main { max-width:1080px; margin:0 auto; padding:24px; }
    .hero { display:grid; gap:24px; grid-template-columns:1.2fr 1fr; align-items:center; padding:48px 0; }
    .desk { height:180px; border:2px solid var(--line); border-radius:12px; position:relative; }
    .desk::before, .desk::after { content:""; position:absolute; bottom:0; width:10px; height:70px; background:var(--line); }
    .desk::before { left:24px; } .desk::after { right:24px; }
    .grid { display:grid; gap:16px; grid-template-columns:repeat(3, 1fr); }
    .card, .tier { border:1px solid var(--line); border-radius:10px; padding:18px; }
    .tier.recommended { border-color:var(--accent); box-shadow:0 0 0 2px var(--accent) inset; }
    table { width:100%; border-collapse:collapse; }
    th, td { text-align:left; padding:10px; border-bottom:1px solid var(--line); }
    button { background:var(--accent); color:#fff; border:0; border-radius:8px; padding:10px 16px; font:inherit; }
    button:focus-visible, a:focus-visible { outline:3px solid var(--accent); outline-offset:2px; }
    footer { border-top:1px solid var(--line); padding:24px; display:flex; justify-content:space-between; }
    @media (max-width: 720px) {
      .hero, .grid { grid-template-columns:1fr; }
      nav ul { display:none; }
    }
  </style>
</head>
<body>
  <header>
    <strong>Nimbus Desk</strong>
    <nav aria-label="Primary"><ul><li><a href="#overview">Overview</a></li><li><a href="#specs">Specs</a></li><li><a href="#pricing">Pricing</a></li><li><a href="#faq">FAQ</a></li></ul></nav>
    <button>Buy now</button>
  </header>
  <main>
    <section class="hero" id="overview">
      <div>
        <h1>Stand tall, work calm</h1>
        <p>Nimbus Desk glides from sitting to standing in under two seconds, quietly, every time.</p>
        <button>Reserve yours</button>
      </div>
      <div class="desk" aria-hidden="true"></div>
    </section>
    <section class="grid" aria-label="Benefits">
      <article class="card"><h2>Whisper-quiet motors</h2><p>Dual motors under 42 dB, so calls never hear your desk move.</p></article>
      <article class="card"><h2>Memory presets</h2><p>Four saved heights, one touch each, per person.</p></article>
      <article class="card"><h2>Ten-year warranty</h2><p>Frame, motors and controller covered for a decade.</p></article>
    </section>
    <section id="specs">
      <h2>Specs</h2>
      <table>
        <thead><tr><th>Attribute</th><th>Value</th></tr></thead>
        <tbody>
          <tr><td>Height range</td><td>62–128 cm</td></tr>
          <tr><td>Load capacity</td><td>120 kg</td></tr>
          <tr><td>Desktop size</td><td>140 × 70 cm</td></tr>
          <tr><td>Warranty</td><td>10 years</td></tr>
        </tbody>
      </table>
    </section>
    <section id="pricing">
      <h2>Pricing</h2>
      <div class="grid">
        <article class="tier"><h3>Essential</h3><p>€499</p><ul><li>Frame + desktop</li><li>Two presets</li></ul></article>
        <article class="tier recommended"><h3>Studio</h3><p>€649</p><ul><li>Everything in Essential</li><li>Four presets + cable tray</li></ul></article>
        <article class="tier"><h3>Team</h3><p>€579 each</p><ul><li>Volume pricing</li><li>On-site setup</li></ul></article>
      </div>
    </section>
    <section aria-label="Testimonials">
      <h2>What owners say</h2>
      <blockquote><p>“My back stopped complaining in a week.”</p><footer>— Ana R., designer</footer></blockquote>
      <blockquote><p>“Quiet enough that nobody on the call noticed.”</p><footer>— Tom B., engineer</footer></blockquote>
    </section>
    <section id="faq">
      <h2>FAQ</h2>
      <details><summary>How long does assembly take?</summary><p>About twenty minutes with the included hex key.</p></details>
      <details><summary>Can two people save heights?</summary><p>Yes, four presets split across two profiles.</p></details>
      <details><summary>Does it wobble at full height?</summary><p>Under 1 mm of movement at 128 cm with the rated load.</p></details>
      <details><summary>What is the return window?</summary><p>Sixty days, free return shipping.</p></details>
    </section>
  </main>
  <footer>
    <span>© 2026 Nimbus Desk</span>
    <nav aria-label="Footer"><a href="#overview">Overview</a> · <a href="#pricing">Pricing</a> · <a href="#faq">FAQ</a></nav>
  </footer>
</body>
</html>`;

const GAME_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Brick</title>
  <style>body{margin:0;background:#111;display:grid;place-items:center;height:100vh}canvas{background:#1a1a1a}</style>
</head>
<body>
  <canvas id="game" width="480" height="640"></canvas>
  <script>
    const canvas = document.getElementById('game');
    const ctx = canvas.getContext('2d');
    const keys = {};
    let score = 0;
    let lives = 3;
    let running = true;
    let paused = false;
    let last = 0;
    const paddle = { x: 200, w: 80, h: 10 };
    const ball = { x: 240, y: 320, dx: 3, dy: -3, r: 5 };
    const bricks = [];
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 8; col++) {
        bricks.push({ x: col * 60, y: 40 + row * 24, w: 56, h: 18, alive: true });
      }
    }
    function reset() {
      score = 0; lives = 3; running = true; paused = false;
      ball.x = 240; ball.y = 320; ball.dx = 3; ball.dy = -3;
      bricks.forEach((b) => { b.alive = true; });
    }
    function update(dt) {
      if (!running || paused) return;
      const step = dt * 60;
      if (keys['ArrowLeft'] || keys['a']) paddle.x -= 6 * step;
      if (keys['ArrowRight'] || keys['d']) paddle.x += 6 * step;
      paddle.x = Math.max(0, Math.min(canvas.width - paddle.w, paddle.x));
      ball.x += ball.dx * step;
      ball.y += ball.dy * step;
      if (ball.x < 0 || ball.x > canvas.width) ball.dx *= -1;
      if (ball.y < 0) ball.dy *= -1;
      if (ball.y > canvas.height - 20 && ball.x > paddle.x && ball.x < paddle.x + paddle.w) ball.dy *= -1;
      if (ball.y > canvas.height) {
        lives -= 1;
        if (lives <= 0) running = false;
        ball.x = 240; ball.y = 320; ball.dx = 3; ball.dy = -3;
      }
      for (const brick of bricks) {
        if (!brick.alive) continue;
        if (ball.x > brick.x && ball.x < brick.x + brick.w && ball.y > brick.y && ball.y < brick.y + brick.h) {
          brick.alive = false;
          score += 10;
          ball.dy *= -1;
        }
      }
    }
    function render() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#63d0a4';
      ctx.fillRect(paddle.x, canvas.height - 20, paddle.w, paddle.h);
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
      ctx.fill();
      for (const brick of bricks) {
        if (brick.alive) ctx.fillRect(brick.x, brick.y, brick.w, brick.h);
      }
      ctx.fillStyle = '#fff';
      ctx.fillText('Score ' + score + '  Lives ' + lives, 10, 20);
      if (!running) ctx.fillText('Game Over - press R', 160, 300);
      if (paused) ctx.fillText('Paused', 210, 300);
    }
    function loop(t) {
      const dt = Math.min(0.05, (t - last) / 1000 || 0);
      last = t;
      update(dt);
      render();
      requestAnimationFrame(loop);
    }
    document.addEventListener('keydown', (event) => {
      keys[event.key] = true;
      if (event.key === 'r' || event.key === 'R') reset();
      if (event.key === 'p' || event.key === 'P') paused = !paused;
    });
    document.addEventListener('keyup', (event) => { keys[event.key] = false; });
    requestAnimationFrame(loop);
  </script>
</body>
</html>`;

const CODE = {
  'two-sum': `function solve(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    const need = target - nums[i];
    if (seen.has(need)) return [seen.get(need), i];
    seen.set(nums[i], i);
  }
  return [];
}`,
  'valid-brackets': `function solve(s) {
  const stack = [];
  const pairs = { ')': '(', ']': '[', '}': '{' };
  for (const ch of s) {
    if ('([{'.includes(ch)) stack.push(ch);
    else if (stack.pop() !== pairs[ch]) return false;
  }
  return stack.length === 0;
}`,
  'max-subarray': `function solve(nums) {
  let best = nums[0], current = nums[0];
  for (let i = 1; i < nums.length; i++) {
    current = Math.max(nums[i], current + nums[i]);
    best = Math.max(best, current);
  }
  return best;
}`,
  'group-anagrams': `function solve(strs) {
  const groups = new Map();
  for (const word of strs) {
    const key = word.split('').sort().join('');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(word);
  }
  const out = [...groups.values()].map((g) => g.sort());
  out.sort((a, b) => a[0].localeCompare(b[0]));
  return out;
}`,
  'common-prefix': `function solve(strs) {
  if (!strs.length) return '';
  let prefix = strs[0];
  for (const word of strs.slice(1)) {
    while (!word.startsWith(prefix)) prefix = prefix.slice(0, -1);
    if (!prefix) return '';
  }
  return prefix;
}`,
};

function codeFor(prompt) {
  if (prompt.includes('solve(nums, target)')) return CODE['two-sum'];
  if (prompt.includes('solve(s)')) return CODE['valid-brackets'];
  if (prompt.includes('largest sum')) return CODE['max-subarray'];
  if (prompt.includes('group the anagrams')) return CODE['group-anagrams'];
  if (prompt.includes('longest common prefix')) return CODE['common-prefix'];
  return '';
}

function toolCall(name, args) {
  return {
    id: `call_${name}_${Math.random().toString(36).slice(2, 8)}`,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  };
}

const artifactAttempts = new Map();

let humanEvalByEntryPoint = null;

function canonicalHumanEval(text) {
  if (!/from typing import|def \w+\(/.test(text)) return null;
  if (!humanEvalByEntryPoint) {
    // entry_point names repeat across tasks (e.g. `add`, `triangle_area`) — keep them all
    humanEvalByEntryPoint = new Map();
    for (const problem of loadHumanEval()) {
      const list = humanEvalByEntryPoint.get(problem.entry_point) ?? [];
      list.push(problem);
      humanEvalByEntryPoint.set(problem.entry_point, list);
    }
  }
  // Docstrings can mention `def something(` before the real signature: pick the candidate
  // whose full prompt appears in the message.
  for (const match of text.matchAll(/def\s+(\w+)\s*\(/g)) {
    const problem = (humanEvalByEntryPoint.get(match[1]) ?? []).find((candidate) =>
      text.includes(candidate.prompt),
    );
    if (problem) {
      return `\`\`\`python\n${problem.prompt}${problem.canonical_solution}\n\`\`\``;
    }
  }
  return null;
}

function answer(body) {
  const messages = body.messages ?? [];
  const last = messages[messages.length - 1] ?? {};
  const text = String(last.content ?? '');
  const hasTools = Array.isArray(body.tools) && body.tools.length > 0;

  if (last.role === 'tool') {
    return { content: '', toolCalls: [toolCall('multiply', { a: 42, b: 3 })] };
  }
  if (hasTools && text.includes('get_weather')) {
    return { content: '', toolCalls: [toolCall('get_weather', { city: 'Paris', unit: 'celsius' })] };
  }
  if (hasTools && text.includes('add 17 and 25')) {
    return { content: '', toolCalls: [toolCall('add', { a: 17, b: 25 })] };
  }
  if (text.includes('12 * 12')) return { content: 'It is 144.' };

  const humanEval = canonicalHumanEval(text);
  if (humanEval) return { content: humanEval };

  const code = codeFor(text);
  if (code) return { content: '```js\n' + code + '\n```' };

  if (text.includes('Nimbus Desk') || text.includes('Breakout')) {
    const modelId = String(body.model ?? '');
    if (modelId.includes('truncating')) {
      const attempt = (artifactAttempts.get(modelId) ?? 0) + 1;
      artifactAttempts.set(modelId, attempt);
      if (attempt === 1) {
        return { content: '', reasoning: 'deliberating '.repeat(400), finishReason: 'length' };
      }
    }
    if (modelId.includes('flaky') && text.includes('Breakout')) {
      return { __error: 'simulated 500 on game prompt' };
    }
    return { content: text.includes('Nimbus Desk') ? UI_HTML : GAME_HTML };
  }

  if (/vault code/i.test(text)) return { content: 'ZX-4471' };
  if (/staging cluster/i.test(text)) return { content: 'Bluefin-9' };
  if (/rollback window/i.test(text)) return { content: '37' };
  if (/build runner label/i.test(text)) return { content: 'falcon-3, 45 days' };

  return { content: `echo: ${text.slice(0, 60)}` };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body);
}

export function startMockProvider(models = ['gemma4:test', 'deepseek-v4.1-flash-test', 'nomic-embed-text', 'whisper-large-v3', 'other-chat-model']) {
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      return sendJson(res, 200, { object: 'list', data: models.map((id) => ({ id, object: 'model' })) });
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return sendJson(res, 400, { error: { message: 'bad json' } });
        }
        const { content, toolCalls = [], reasoning = '', finishReason, __error } = answer(body);
        if (__error) return sendJson(res, 500, { error: { message: __error } });
        const usage = {
          prompt_tokens: Math.max(10, raw.length),
          completion_tokens: Math.max(1, content.split(/\s+/).length),
          total_tokens: 0,
        };
        usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;

        if (!body.stream) {
          return sendJson(res, 200, {
            id: 'mock', object: 'chat.completion', model: body.model,
            choices: [{
              index: 0,
              message: {
                role: 'assistant',
                content,
                ...(reasoning ? { reasoning } : {}),
                ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
              },
              finish_reason: finishReason ?? (toolCalls.length ? 'tool_calls' : 'stop'),
            }],
            usage,
          });
        }

        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        const words = (content || 'one two three four five six seven eight').split(' ');
        let i = 0;
        const timer = setInterval(() => {
          if (i < words.length) {
            res.write(`data: ${JSON.stringify({
              id: 'mock', object: 'chat.completion.chunk', model: body.model,
              choices: [{ index: 0, delta: { content: words[i] + ' ' }, finish_reason: null }],
            })}\n\n`);
            i += 1;
            return;
          }
          clearInterval(timer);
          res.write(`data: ${JSON.stringify({
            id: 'mock', object: 'chat.completion.chunk', model: body.model,
            choices: [], usage,
          })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
        }, 5);
      });
      return;
    }
    return sendJson(res, 404, { error: { message: 'not found' } });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { port } = await startMockProvider();
  console.log(`mock provider on http://127.0.0.1:${port}/v1`);
}
