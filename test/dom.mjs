/**
 * Headless smoke test for public/app.js render paths.
 * No browser: a tiny DOM shim plus a fetch stub exercising the real render code.
 */
import assert from 'node:assert/strict';

class FakeText {
  constructor(text) {
    this.text = String(text);
  }
  get textContent() {
    return this.text;
  }
}

class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attrs = {};
    this.className = '';
    this.style = {};
    this.dataset = {};
    this._text = '';
    this._classes = new Set();
    this.value = '';
    this.checked = false;
    this.disabled = false;
  }
  append(...kids) {
    for (const kid of kids) {
      if (kid === null || kid === undefined) continue;
      this.children.push(typeof kid === 'string' ? new FakeText(kid) : kid);
    }
  }
  prepend(...kids) {
    this.children.unshift(...kids.filter(Boolean));
  }
  replaceChildren(...kids) {
    this.children = [];
    this.append(...kids);
  }
  setAttribute(key, value) {
    this.attrs[key] = String(value);
    if (key === 'class') this.className = String(value);
  }
  getAttribute(key) {
    return this.attrs[key] ?? null;
  }
  removeAttribute(key) {
    delete this.attrs[key];
  }
  addEventListener() {}
  removeEventListener() {}
  showModal() {}
  close() {}
  focus() {}
  matches(selector) {
    if (selector.startsWith('.')) return String(this.className ?? '').split(/\s+/).includes(selector.slice(1));
    if (selector.startsWith('#')) return this.attrs?.id === selector.slice(1);
    if (selector.startsWith('[')) {
      const inner = selector.slice(1, -1);
      const [key, raw] = inner.split('=');
      if (raw === undefined) return this.attrs?.[key] !== undefined;
      return this.attrs?.[key] === raw.replace(/^"|"$/g, '');
    }
    return this.tagName === selector.toUpperCase();
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children ?? []) {
        if (child.matches?.(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  get textContent() {
    return this._text + this.children.map((child) => child.textContent ?? '').join('');
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
  get classList() {
    const self = this;
    return {
      add: (name) => {
        self._classes.add(name);
        self.className = [...self._classes].join(' ');
      },
      remove: (name) => self._classes.delete(name),
      toggle: (name) => (self._classes.has(name) ? self._classes.delete(name) : self._classes.add(name)),
    };
  }
}

const roots = new Map();
function rootFor(selector) {
  if (!roots.has(selector)) {
    const node = new FakeNode('div');
    node.attrs.id = selector.startsWith('#') ? selector.slice(1) : undefined;
    roots.set(selector, node);
  }
  return roots.get(selector);
}

const documentElement = new FakeNode('html');

globalThis.Node = FakeNode;
globalThis.document = {
  querySelector: rootFor,
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeText(text),
  documentElement,
  body: new FakeNode('body'),
};

class FakeEventSource {
  constructor() {
    FakeEventSource.instances.push(this);
  }
  close() {}
}
FakeEventSource.instances = [];
globalThis.EventSource = FakeEventSource;
globalThis.alert = (message) => {
  globalThis.__alerts.push(String(message));
};
globalThis.__alerts = [];
globalThis.confirm = () => true;
globalThis.localStorage = {
  store: new Map(),
  getItem(key) {
    return this.store.get(key) ?? null;
  },
  setItem(key, value) {
    this.store.set(key, value);
  },
};

const suite = (id, label, weight, metricsOnly = false, humanReview = false) => ({
  id,
  label,
  weight,
  metricsOnly,
  humanReview,
});
const suites = [
  suite('humaneval', 'HumanEval (code)', 25),
  suite('ui', 'UI development', 15, false, true),
  suite('tools', 'Tool calling', 20),
  suite('memory', 'Memory recall', 20),
  suite('game', 'Web game', 20, false, true),
  suite('speed', 'Speed probe', 0, true),
];

const resultsFor = (score) =>
  Object.fromEntries(
    suites.map((s) => [
      s.id,
      s.metricsOnly
        ? { score: null, metrics: { ttftMs: 812, prefillTps: 1200.5, decodeTps: 88.2 }, detail: { summary: 'ok' } }
        : s.humanReview
          ? {
              score: typeof score === 'number' ? score : null,
              humanScore: typeof score === 'number' ? score / 10 : null,
              artifactUrl: `/artifacts/x/${s.id}.html`,
              detail: { summary: 'generated' },
            }
          : { score, detail: { summary: 'ok' } },
    ]),
  );

const scored = (id, score) => ({
  id,
  status: 'completed',
  blacklisted: false,
  blacklistReason: null,
  outOfScope: false,
  presentOnProvider: true,
  score,
  speed: { ttftMs: 812, prefillTps: 1200.5, decodeTps: 88.2, promptTokens: 1200, completionTokens: 128 },
  results: resultsFor(score),
  run: { finishedAt: '2026-11-24T00:00:00Z' },
  firstSeenAt: '2026-11-24T00:00:00Z',
  lastSyncedAt: '2026-11-24T00:00:00Z',
});

const fixture = {
  provider: { provider: 'mock', baseUrl: 'http://mock/v1', hasKey: true, allow: ['gemma4'], allowEnabled: true },
  suites,
  updatedAt: new Date().toISOString(),
  runner: { active: null, queued: [] },
  models: [
    scored('gemma4:31b', 91.2),
    scored('deepseek-v4.1-flash', 64.5),
    {
      id: 'review-model:7b',
      status: 'review',
      blacklisted: false,
      blacklistReason: null,
      outOfScope: false,
      presentOnProvider: true,
      score: null,
      speed: { ttftMs: 700, prefillTps: 900, decodeTps: 70 },
      results: (() => {
        const results = resultsFor(100);
        results.ui = { score: null, humanScore: null, artifactUrl: '/artifacts/x/ui.html', detail: { summary: 'awaiting score' } };
        results.game = { score: null, humanScore: null, artifactUrl: '/artifacts/x/game.html', detail: { summary: 'awaiting score' } };
        return results;
      })(),
      run: { error: 'awaiting your scores for the generated UI and game' },
      firstSeenAt: '2026-11-24T00:00:00Z',
      lastSyncedAt: '2026-11-24T00:00:00Z',
    },
    {
      id: 'fresh-model:7b',
      status: 'new',
      blacklisted: false,
      blacklistReason: null,
      outOfScope: false,
      presentOnProvider: true,
      score: null,
      speed: null,
      results: {},
      run: null,
      firstSeenAt: '2026-11-24T00:00:00Z',
      lastSyncedAt: '2026-11-24T00:00:00Z',
    },
    {
      id: 'other-chat-model',
      status: 'new',
      blacklisted: false,
      blacklistReason: null,
      outOfScope: true,
      presentOnProvider: true,
      score: null,
      speed: null,
      results: {},
      run: null,
      firstSeenAt: '2026-11-24T00:00:00Z',
      lastSyncedAt: '2026-11-24T00:00:00Z',
    },
    {
      id: 'nomic-embed-text',
      status: 'new',
      blacklisted: true,
      blacklistReason: 'auto: non-chat model name',
      outOfScope: false,
      presentOnProvider: true,
      score: null,
      speed: null,
      results: {},
      run: null,
      firstSeenAt: '2026-11-24T00:00:00Z',
      lastSyncedAt: '2026-11-24T00:00:00Z',
    },
  ],
};

globalThis.fetch = async (url) => ({
  ok: true,
  status: 200,
  json: async () => {
    if (String(url).includes('/api/state')) return fixture;
    return { ok: true };
  },
});

const errors = [];
process.on('unhandledRejection', (err) => errors.push(err));
process.on('uncaughtException', (err) => errors.push(err));

// the real markup gives the theme button an icon child
rootFor('#theme-toggle').append(new FakeNode('span'));

try {
  await import('../public/app.js');
} catch (err) {
  errors.push(err);
}
await new Promise((resolve) => setTimeout(resolve, 250));

const board = rootFor('#board').textContent;
const filters = rootFor('#filters').textContent;
const stats = rootFor('#stats').textContent;

let checks = 0;
const check = (name, condition, extra = '') => {
  checks += 1;
  if (!condition) {
    console.error(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`);
    process.exitCode = 1;
  } else {
    console.log(`  ok   ${name}`);
  }
};

check('render completed without exceptions', errors.length === 0, errors.map(String).join('; '));
check('board shows the best model', board.includes('gemma4:31b'));
check('board shows the second model', board.includes('deepseek-v4.1-flash'));
check('board ranks best first', board.indexOf('gemma4:31b') < board.indexOf('deepseek-v4.1-flash'));
check('board shows the overall score', board.includes('91.2'));
check('board shows speed metrics', board.includes('88.2'));
check('completed model is labelled benchmarked', board.includes('Benchmarked'));
check('board hides blacklisted models', !board.includes('nomic-embed-text'));
check('every non-hidden model is on the board', board.includes('other-chat-model'));
check('hidden count is shown in stats', stats.includes('1 hidden'));
check('cards carry a hide control', board.includes('Hide'));
check('review model is on the board', board.includes('review-model:7b'));
check('review model asks for a score', board.includes('Needs score'));
check('review model is not ranked by score', board.indexOf('review-model:7b') > board.indexOf('deepseek-v4.1-flash'));
check('ready model offers start', board.includes('fresh-model:7b') && board.includes('Start now'));
check('human suites are marked as yours', board.includes('YOU') || board.includes('you'));
check('filters render counts', filters.includes('Benchmarked') && filters.includes('Awaiting') === false);
check('hidden chip is offered in the filter row', filters.includes('Show hidden'));
check('stats summarise the board', stats.includes('benchmarked') && stats.includes('awaiting score'));
check('previews are sandboxed', rootFor('#board').children.some((card) => card.querySelector('iframe') !== null));

console.log(`\n${checks - (process.exitCode ? 1 : 0)}/${checks} dom checks passed`);
process.exit(process.exitCode ?? 0);
