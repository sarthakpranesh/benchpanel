/**
 * Optional visual/interaction check for the dashboard and report dialog.
 * Requires puppeteer-core + a local Chromium; not part of `npm test`.
 *
 *   node test/ui-visual.mjs [--browser /path/to/chrome]
 *
 * Screenshots land in $BENCHPANEL_SHOTS (default: /tmp/opencode/benchpanel-shots).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const root = path.resolve(import.meta.dirname, '..');
const shots = process.env.BENCHPANEL_SHOTS ?? '/tmp/opencode/benchpanel-shots';
const browserPath =
  process.argv.find((a) => a.startsWith('--browser='))?.split('=')[1] ??
  process.env.BENCHPANEL_BROWSER ??
  `${os.homedir()}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;

const UI_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Nimbus Desk</title>
<style>body{font-family:system-ui;margin:0;color:#14181d}header{display:flex;justify-content:space-between;padding:16px 24px;border-bottom:1px solid #e6e1da}
main{padding:32px;max-width:900px;margin:0 auto}h1{font-size:32px}.grid{display:grid;gap:14px;grid-template-columns:repeat(3,1fr)}
.card{border:1px solid #e6e1da;border-radius:12px;padding:16px}.hero{display:grid;grid-template-columns:1.2fr 1fr;gap:20px;align-items:center}
.desk{height:140px;border:2px solid #e6e1da;border-radius:12px}button{background:#111;color:#fff;border:0;border-radius:8px;padding:10px 16px}</style>
</head><body><header><strong>Nimbus Desk</strong><nav>Overview · Specs · Pricing</nav></header>
<main><section class="hero"><div><h1>Stand tall, work calm</h1><p>Height-adjustable desk for home offices.</p><button>Buy now</button></div><div class="desk"></div></section>
<section class="grid"><div class="card"><h3>Whisper-quiet</h3><p>Under 42 dB.</p></div><div class="card"><h3>Presets</h3><p>Four heights.</p></div><div class="card"><h3>Warranty</h3><p>Ten years.</p></div></section></main></body></html>`;

const GAME_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Brick</title>
<style>body{margin:0;background:#111;display:grid;place-items:center;height:100vh}canvas{background:#1a1a1a}</style></head>
<body><canvas id="c" width="480" height="640"></canvas><script>
const ctx=document.getElementById('c').getContext('2d');let t=0;const bricks=[];for(let r=0;r<5;r++)for(let c=0;c<8;c++)bricks.push({x:c*60,y:40+r*24,w:56,h:18});
function loop(){ctx.fillStyle='#151515';ctx.fillRect(0,0,480,640);ctx.fillStyle='#63d0a4';ctx.fillRect(200+Math.sin(t/40)*120,610,80,10);
ctx.beginPath();ctx.arc(240+Math.sin(t/30)*90,320,5,0,Math.PI*2);ctx.fillStyle='#fff';ctx.fill();
ctx.fillStyle='#3b82f6';for(const b of bricks)ctx.fillRect(b.x,b.y,b.w,b.h);ctx.fillStyle='#fff';ctx.fillText('Score 120',10,20);t++;requestAnimationFrame(loop)}loop();
</script></body></html>`;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'benchpanel-visual-'));
await fs.mkdir(path.join(dir, 'artifacts', 'demo'), { recursive: true });
await fs.writeFile(path.join(dir, 'artifacts', 'demo', 'ui.html'), UI_HTML);
await fs.writeFile(path.join(dir, 'artifacts', 'demo', 'game.html'), GAME_HTML);

const speed = { ttftMs: 812, prefillTps: 1204.5, decodeTps: 88.2, promptTokens: 1200, completionTokens: 128 };
const suiteScores = { humaneval: 100, tools: 100, memory: 75 };
const scoredResults = (humanUi, humanGame) => ({
  ...Object.fromEntries(Object.entries(suiteScores).map(([id, score]) => [id, { score, detail: { summary: 'ok' }, metrics: {} }])),
  ui: { score: humanUi * 10, humanScore: humanUi, artifactUrl: '/artifacts/demo/ui.html', detail: { summary: 'generated' } },
  game: { score: humanGame * 10, humanScore: humanGame, artifactUrl: '/artifacts/demo/game.html', detail: { summary: 'generated' } },
  speed: { score: null, detail: { summary: 'ok' }, metrics: speed },
});

const state = {
  version: 1,
  updatedAt: new Date().toISOString(),
  provider: 'demo',
  models: {
    'gemma4:31b': {
      id: 'gemma4:31b', status: 'completed', blacklisted: false, blacklistReason: null, manualOverride: false,
      outOfScope: false, results: scoredResults(9, 9), score: 92, speed,
      firstSeenAt: new Date().toISOString(), lastSyncedAt: new Date().toISOString(), run: { finishedAt: new Date().toISOString() },
    },
    'deepseek-v4.1-flash': {
      id: 'deepseek-v4.1-flash', status: 'completed', blacklisted: false, blacklistReason: null, manualOverride: false,
      outOfScope: false, results: scoredResults(7, 6), score: 84, speed,
      firstSeenAt: new Date().toISOString(), lastSyncedAt: new Date().toISOString(), run: { finishedAt: new Date().toISOString() },
    },
    'review-model:12b': {
      id: 'review-model:12b', status: 'review', blacklisted: false, blacklistReason: null, manualOverride: false,
      outOfScope: false,
      results: {
        humaneval: { score: 80, detail: { summary: '13/16 hidden test cases passed' }, metrics: {} },
        ui: { score: null, humanScore: null, artifactUrl: '/artifacts/demo/ui.html', detail: { summary: '9 480 chars generated — awaiting your score out of 10' } },
        tools: { score: 100, detail: { summary: '3/3 scenarios fully correct' }, metrics: {} },
        memory: { score: 50, detail: { summary: '2/4 recalls correct' }, metrics: {} },
        game: { score: null, humanScore: null, artifactUrl: '/artifacts/demo/game.html', detail: { summary: '7 899 chars generated — play it and score out of 10' } },
        speed: { score: null, detail: { summary: 'ok' }, metrics: speed },
      },
      score: null, speed,
      firstSeenAt: new Date().toISOString(), lastSyncedAt: new Date().toISOString(),
      run: { error: 'awaiting your scores for the generated UI and game' },
    },
    'qwen3.6:35b': {
      id: 'qwen3.6:35b', status: 'new', blacklisted: false, blacklistReason: null, manualOverride: false,
      outOfScope: false, results: {}, score: null, speed: null,
      firstSeenAt: new Date().toISOString(), lastSyncedAt: new Date().toISOString(), run: null,
    },
    'other-chat-model': {
      id: 'other-chat-model', status: 'new', blacklisted: false, blacklistReason: null, manualOverride: false,
      outOfScope: true, results: {}, score: null, speed: null,
      firstSeenAt: new Date().toISOString(), lastSyncedAt: new Date().toISOString(), run: null,
    },
    'nomic-embed-text': {
      id: 'nomic-embed-text', status: 'new', blacklisted: true, blacklistReason: 'auto: non-chat model name', manualOverride: false,
      outOfScope: false, results: {}, score: null, speed: null,
      firstSeenAt: new Date().toISOString(), lastSyncedAt: new Date().toISOString(), run: null,
    },
  },
};
await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify(state, null, 2));
const providersFile = path.join(dir, 'providers.json');
await fs.writeFile(
  providersFile,
  JSON.stringify({ active: 'demo', providers: { demo: { label: 'demo', baseUrl: 'http://127.0.0.1:1/v1' } } }),
);

const port = await freePort();
const server = spawn(process.execPath, ['server.js'], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    BENCHPANEL_DATA_DIR: dir,
    BENCHPANEL_PROVIDERS_FILE: providersFile,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', () => {});
server.stderr.on('data', (chunk) => process.stderr.write(chunk));

const failures = [];
const check = (name, condition, extra = '') => {
  if (condition) console.log(`  ok   ${name}`);
  else {
    failures.push(`${name}${extra ? ` — ${extra}` : ''}`);
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`);
  }
};

await fs.mkdir(shots, { recursive: true });
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 60; i += 1) {
  try {
    if ((await fetch(`${base}/api/state`)).ok) break;
  } catch {
    /* retry */
  }
  await new Promise((r) => setTimeout(r, 200));
}

const browser = await puppeteer.launch({
  executablePath: browserPath,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
});

try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.goto(base, { waitUntil: 'networkidle2' });
  await page.waitForSelector('.card');

  check('no console or page errors', errors.length === 0, errors.join('; '));
  check('all non-hidden models render', (await page.$$('.card')).length === 5, String((await page.$$('.card')).length));
  check('hidden model not on the board', !(await page.$eval('#board', (n) => n.textContent)).includes('nomic-embed-text'));
  const spans = await page.$$eval('.card', (nodes) => nodes.map((n) => n.style.gridRowEnd));
  check('cards get masonry row spans', spans.every((value) => value.startsWith('span ')), JSON.stringify(spans));
  check(
    'board is grid-laid-out',
    (await page.$eval('#board', (n) => getComputedStyle(n).display)) === 'grid',
  );

  await page.screenshot({ path: path.join(shots, 'board-light.png'), fullPage: true });

  // explicit dark theme (before scoring, so light/dark are comparable)
  await page.evaluate(() => localStorage.setItem('benchpanel-theme', 'dark'));
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForSelector('.card');
  const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('dark theme applies', darkBg === 'rgb(14, 16, 19)', darkBg);
  await page.screenshot({ path: path.join(shots, 'board-dark.png'), fullPage: true });
  await page.evaluate(() => localStorage.removeItem('benchpanel-theme'));
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForSelector('.card');


  // re-run dialog: everything vs specific suites
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('gemma4:31b'));
    [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Re-run').click();
  });
  await page.waitForSelector('#run-dialog[open]');
  check('re-run opens a run dialog', true);
  check('run dialog offers two modes', (await page.$$('#run-dialog input[name="run-mode"]')).length === 2);
  check('run dialog lists every suite', (await page.$$('#run-dialog .run-suite')).length === 6);
  check(
    'suite picker is disabled for a full run',
    await page.$eval('#run-suites', (node) => node.disabled === true),
  );
  await page.evaluate(() => {
    document.querySelector('#run-dialog input[value="some"]').click();
  });
  check(
    'suite picker enables for specific suites',
    await page.$eval('#run-suites', (node) => node.disabled === false),
  );
  await page.screenshot({ path: path.join(shots, 'run-dialog.png') });
  await page.evaluate(() => document.querySelector('#run-cancel').click());
  await new Promise((r) => setTimeout(r, 200));
  check('run dialog closes on cancel', (await page.$('#run-dialog[open]')) === null);

  // open the report for the review model
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('review-model:12b'));
    [...card.querySelectorAll('button')].find((b) => b.textContent.includes('Score it')).click();
  });
  await page.waitForSelector('dialog[open]');
  check('report dialog opens', Boolean(await page.$('dialog[open] #detail-title')));
  const barVisible = await page.evaluate(() => {
    const bar = document.querySelector('dialog .review-bar');
    if (!bar) return false;
    const rect = bar.getBoundingClientRect();
    return rect.top < window.innerHeight && rect.bottom > 0;
  });
  check('score control is visible when the report opens', barVisible);
  check('report previews the generated UI', Boolean(await page.$('dialog iframe.artifact')));
  check('report has two score sliders', (await page.$$('dialog input[type="range"]')).length === 2);

  const metrics = await page.$eval('dialog .metrics', (n) => n.textContent);
  check('report shows speed metrics', metrics.includes('812 ms') && metrics.includes('1204.5'));

  await page.screenshot({ path: path.join(shots, 'report-light.png') });

  // save a score and watch the status flip
  await page.evaluate(() => {
    const bar = document.querySelector('dialog .review-bar');
    const slider = bar.querySelector('input[type="range"]');
    slider.value = '8';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    bar.querySelector('.save-score').click();
  });
  await page.waitForFunction(
    () => document.querySelector('dialog .report[data-suite="ui"] .saved')?.textContent?.includes('8'),
    { timeout: 10_000 },
  );
  check('saving a score updates the report', true);
  const saveFocus = await page.evaluate(() => document.activeElement?.classList?.contains('save-score') ?? false);
  check('focus returns to the save control', saveFocus);

  await page.evaluate(() => {
    const section = document.querySelector('dialog .report[data-suite="game"]');
    const slider = section.querySelector('input[type="range"]');
    slider.value = '7';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    section.querySelector('.save-score').click();
  });
  await page.waitForFunction(
    () => document.querySelector('dialog .header-score .ring') !== null,
    { timeout: 10_000 },
  );
  check('report header gains the overall ring after the final score', true);
  const staleNote = await page.evaluate(() => document.querySelector('dialog [data-run-note]') !== null);
  check('report drops the awaiting-scores note', staleNote === false);
  const updatedLabel = await page.evaluate(
    () => document.querySelector('dialog .report[data-suite="ui"] .save-score')?.textContent ?? '',
  );
  check('save button switches to update', updatedLabel === 'Update score', updatedLabel);
  check(
    'dialog iframes survive the score save',
    await page.evaluate(() => document.querySelectorAll('dialog iframe.artifact').length === 2),
  );

  await page.evaluate(() => document.querySelector('dialog .close').click());
  await new Promise((r) => setTimeout(r, 400));

  // polling must not steal keyboard focus or reload previews
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('gemma4:31b'));
    card.querySelector('[data-focus-key]').focus();
  });
  const focusedBefore = await page.evaluate(() => document.activeElement?.dataset?.focusKey ?? '');
  await new Promise((r) => setTimeout(r, 6200));
  const focusedAfter = await page.evaluate(() => document.activeElement?.dataset?.focusKey ?? '');
  check('focus survives the polling refresh', focusedBefore !== '' && focusedBefore === focusedAfter, `${focusedBefore} -> ${focusedAfter}`);

  // theme toggle: exactly two states, no third/system option
  const themeBefore = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  await page.click('#theme-toggle');
  await new Promise((r) => setTimeout(r, 250));
  const themeAfter = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  await page.click('#theme-toggle');
  await new Promise((r) => setTimeout(r, 250));
  const themeBack = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  check(
    'theme toggle has exactly two states',
    themeBefore !== themeAfter && themeBack === themeBefore && [themeBefore, themeAfter].every((t) => t === 'light' || t === 'dark'),
    `${themeBefore} -> ${themeAfter} -> ${themeBack}`,
  );
  check(
    'theme button labels the next state',
    /switch to (light|dark) theme/i.test(await page.$eval('#theme-toggle', (n) => n.getAttribute('aria-label') ?? '')),
  );
  await page.screenshot({ path: path.join(shots, 'board-theme.png'), fullPage: true });

  // filters (clicked with the keyboard, focus must stay on the chip)
  await page.evaluate(() => {
    const chip = [...document.querySelectorAll('.chip')].find((c) => c.textContent.includes('Needs score'));
    chip.focus();
    chip.click();
  });
  await new Promise((r) => setTimeout(r, 200));
  const filtered = await page.$eval('#board', (n) => n.textContent);
  check('filter narrows the board', !filtered.includes('gemma4:31b'), filtered.slice(0, 80));
  const chipFocus = await page.evaluate(() => document.activeElement?.className ?? '');
  check('filter keeps keyboard focus on the chip', chipFocus.includes('chip'), chipFocus);

  // hide a card from its own header, then restore it from the Hidden filter
  await page.evaluate(() => {
    [...document.querySelectorAll('.chip')].find((c) => c.textContent.includes('All')).click();
  });
  await new Promise((r) => setTimeout(r, 300));
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('other-chat-model'));
    card.querySelector('.hide-toggle').click();
  });
  await new Promise((r) => setTimeout(r, 600));
  check(
    'hide control removes the card',
    !(await page.$eval('#board', (n) => n.textContent)).includes('other-chat-model'),
  );
  check(
    'hide control is labelled on every card',
    (await page.$$eval('.hide-toggle', (nodes) => nodes.every((n) => /(Hide|Unhide)/.test(n.textContent)))),
  );
  const hiddenCount = await page.$eval('#hidden-count', (n) => n.textContent);
  check('hidden chip counts hidden models', hiddenCount === '2', hiddenCount);
  check(
    'hidden chip sits in the filter row',
    await page.evaluate(() => document.querySelector('#filters #show-hidden') !== null),
  );

  await page.click('#show-hidden');
  await new Promise((r) => setTimeout(r, 400));
  const hiddenBoard = await page.$eval('#board', (n) => n.textContent);
  check('show hidden reveals the hidden card dimmed', hiddenBoard.includes('other-chat-model'));
  check(
    'hidden card is marked',
    await page.evaluate(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('other-chat-model'));
      return card?.classList.contains('is-hidden') ?? false;
    }),
  );
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('other-chat-model'));
    [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Unhide').click();
  });
  await new Promise((r) => setTimeout(r, 600));
  await page.click('#show-hidden');
  await new Promise((r) => setTimeout(r, 300));
  check(
    'unhide restores the card',
    (await page.$eval('#board', (n) => n.textContent)).includes('other-chat-model'),
  );

  // keyboard: skip link + focus visibility
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForSelector('.card');
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => document.activeElement?.className ?? '');
  check('skip link is the first tab stop', focused.includes('skip-link'), focused);

  // mobile layout
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForSelector('.card');
  const cols = await page.$eval('#board', (n) => getComputedStyle(n).gridTemplateColumns.split(' ').length);
  check('single column on mobile', cols === 1, String(cols));
  await page.screenshot({ path: path.join(shots, 'board-mobile.png'), fullPage: true });

  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('review-model:12b'));
    [...card.querySelectorAll('button')].find((b) => b.textContent.includes('Report')).click();
  });
  await page.waitForSelector('dialog[open]');
  const mobileBar = await page.evaluate(() => {
    const bar = document.querySelector('dialog .review-bar');
    if (!bar) return { visible: false, top: -1, height: window.innerHeight };
    const rect = bar.getBoundingClientRect();
    return { visible: rect.top < window.innerHeight && rect.bottom > 0, top: Math.round(rect.top), height: window.innerHeight };
  });
  check('score control is visible on mobile too', mobileBar.visible, JSON.stringify(mobileBar));
  await page.screenshot({ path: path.join(shots, 'report-mobile.png') });
} catch (err) {
  failures.push(`harness error: ${err.message}`);
  console.error(err);
} finally {
  await browser.close();
  server.kill('SIGKILL');
  await fs.rm(dir, { recursive: true, force: true });
}

console.log(`\nscreenshots in ${shots}`);
if (failures.length) {
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}
console.log('all visual checks passed');
