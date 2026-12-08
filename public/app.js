const state = {
  models: [],
  suites: [],
  provider: null,
  runner: null,
  logs: [],
  filter: 'all',
  query: '',
  showHidden: false,
};

const STATUS = {
  new: { label: 'Ready', icon: '●', tone: 'muted' },
  running: { label: 'Running', icon: '◌', tone: 'warn' },
  review: { label: 'Needs score', icon: '★', tone: 'warn' },
  completed: { label: 'Benchmarked', icon: '✓', tone: 'ok' },
  partial: { label: 'Partial', icon: '◑', tone: 'warn' },
  error: { label: 'Failed', icon: '!', tone: 'bad' },
};

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'completed', label: 'Benchmarked' },
  { id: 'review', label: 'Needs score' },
  { id: 'new', label: 'Ready' },
  { id: 'problems', label: 'Problems' },
];

const $ = (selector) => document.querySelector(selector);

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = Boolean(value);
    else if (key === 'disabled') node.disabled = Boolean(value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error ?? `HTTP ${res.status}`);
  return payload;
}

function toast(message, tone = 'info') {
  const node = $('#toast');
  if (!node) return;
  node.textContent = message;
  node.dataset.tone = tone;
  node.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => node.classList.remove('show'), 3200);
}

/* ------------------------------------------------------------------ status */

function statusOf(model) {
  if (model.blacklisted) return { label: 'Hidden', icon: '○', tone: 'muted' };
  return STATUS[model.status] ?? STATUS.new;
}

function pill(text, tone, icon, extra = '') {
  return el('span', { class: `pill ${tone}${extra ? ` ${extra}` : ''}`, 'data-icon': icon, text });
}

function ring(score) {
  const value = typeof score === 'number' ? score : null;
  return el(
    'div',
    {
      class: `ring${value === null ? ' empty' : ''}`,
      style: `--p:${value === null ? 0 : value}`,
      'aria-label': value === null ? 'Not scored' : `Overall score ${value} out of 100`,
      role: 'img',
    },
    [el('span', { text: value === null ? '—' : value.toFixed(1) })],
  );
}

function scoreTone(score) {
  if (score === null || score === undefined) return 'none';
  if (score >= 70) return '';
  if (score >= 40) return 'warn';
  return 'bad';
}

/* ------------------------------------------------------------------ render */

function visibleModels() {
  const query = state.query.trim().toLowerCase();
  let models = state.models.filter((m) => (query ? m.id.toLowerCase().includes(query) : true));

  if (!state.showHidden) models = models.filter((m) => !m.blacklisted);
  if (state.filter === 'completed') models = models.filter((m) => m.status === 'completed');
  if (state.filter === 'review') models = models.filter((m) => m.status === 'review');
  if (state.filter === 'new') models = models.filter((m) => m.status === 'new');
  if (state.filter === 'problems') models = models.filter((m) => ['partial', 'error'].includes(m.status));

  return models.sort((a, b) => {
    if (state.showHidden && a.blacklisted !== b.blacklisted) return a.blacklisted ? 1 : -1;
    const scoreA = typeof a.score === 'number' ? a.score : -1;
    const scoreB = typeof b.score === 'number' ? b.score : -1;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return a.id.localeCompare(b.id);
  });
}

function renderStats() {
  const models = state.models;
  const scored = models.filter((m) => !m.blacklisted && m.status === 'completed').length;
  const review = models.filter((m) => !m.blacklisted && m.status === 'review').length;
  const running = state.runner?.active;
  const visible = models.filter((m) => !m.blacklisted);
  const hidden = models.length - visible.length;
  const parts = [`${visible.length} models`, `${scored} benchmarked`, `${review} awaiting score`];
  if (hidden) parts.push(`${hidden} hidden`);
  if (running) parts.push(`running ${running.model}${running.suite ? ` · ${running.suite}` : ''}`);
  else if (state.runner?.queued?.length) parts.push(`${state.runner.queued.length} queued`);
  const text = parts.join(' · ');
  const host = $('#stats');
  if (host.textContent !== text) host.textContent = text;
}

function renderFilters() {
  const host = $('#filters');
  const visible = state.models.filter((m) => !m.blacklisted);
  const counts = {
    all: visible.length,
    completed: visible.filter((m) => m.status === 'completed').length,
    review: visible.filter((m) => m.status === 'review').length,
    new: visible.filter((m) => m.status === 'new').length,
    problems: visible.filter((m) => ['partial', 'error'].includes(m.status)).length,
    hidden: state.models.length - visible.length,
  };
  if (host.querySelectorAll('[data-filter]').length !== FILTERS.length) {
    host.replaceChildren(
      ...FILTERS.map((filter) =>
        el(
          'button',
          {
            class: 'chip',
            type: 'button',
            'data-filter': filter.id,
            'aria-pressed': 'false',
            onclick: () => {
              state.filter = filter.id;
              for (const chip of host.children) chip.setAttribute('aria-pressed', String(chip.dataset.filter === filter.id));
              renderBoard();
            },
          },
          [el('span', { text: filter.label }), el('span', { class: 'count', text: '0' })],
        ),
      ),
    );
  }
  FILTERS.forEach((filter, index) => {
    const chip = host.children[index];
    chip.setAttribute('aria-pressed', String(state.filter === filter.id));
    const count = chip.querySelector('.count');
    if (count) count.textContent = String(counts[filter.id]);
  });

  // "Show hidden" lives with the other chips so hidden models are easy to find.
  let toggle = host.querySelector('#show-hidden');
  if (counts.hidden === 0) {
    state.showHidden = false;
    toggle?.remove();
    return;
  }
  if (!toggle) {
    toggle = el(
      'button',
      {
        id: 'show-hidden',
        class: 'chip show-hidden',
        type: 'button',
        'aria-pressed': 'false',
        onclick: (event) => {
          state.showHidden = !state.showHidden;
          event.currentTarget.setAttribute('aria-pressed', String(state.showHidden));
          renderBoard();
        },
      },
      [el('span', { text: 'Show hidden' }), el('span', { class: 'count', id: 'hidden-count', text: '0' })],
    );
    host.append(toggle);
  }
  toggle.setAttribute('aria-pressed', String(state.showHidden));
  const count = toggle.querySelector('#hidden-count');
  if (count) count.textContent = String(counts.hidden);
}

const previewCache = new Map();

function previewTile(model, suite, label) {
  const url = model.results?.[suite]?.artifactUrl;
  if (!url) return null;
  const key = `${model.id}:${suite}`;
  let frame = previewCache.get(key);
  if (!frame || frame.dataset.src !== url) {
    frame = el('iframe', {
      src: url,
      'data-src': url,
      sandbox: 'allow-scripts',
      loading: 'lazy',
      tabindex: '-1',
      'aria-hidden': 'true',
      title: `${label} preview for ${model.id}`,
    });
    previewCache.set(key, frame);
  }
  return el('figure', { class: `preview${suite === 'game' ? ' game' : ''}` }, [
    el('div', { class: 'scaled' }, [frame]),
    el('figcaption', { text: label }),
  ]);
}

function suiteRow(model, suite) {
  const result = model.results?.[suite.id];
  const value = typeof result?.score === 'number' ? result.score : null;
  const tone = scoreTone(value);
  return el('div', { class: 'suite' }, [
    el('div', { class: 'suite-label' }, [
      el('span', { text: suite.label }),
      suite.humanReview ? el('span', { class: 'you', text: 'you' }) : null,
    ]),
    el('div', { class: 'suite-value', text: value === null ? '—' : String(value) }),
    el('div', { class: 'suite-track' }, [
      el('div', { class: `suite-fill ${tone}`, style: `width:${value === null ? 0 : Math.max(0, value)}%` }),
    ]),
  ]);
}

function suiteStatusText(model, suite) {
  const result = model.results?.[suite.id];
  if (!result) return 'not run';
  if (suite.metricsOnly) return 'measured';
  if (typeof result.score === 'number') return String(result.score);
  if (result.error) return 'failed';
  return suite.humanReview ? 'needs score' : 'no score';
}

function openRunDialog(model, { mode = 'all' } = {}) {
  const dialog = $('#run-dialog');
  const suitesHost = $('#run-suites');
  const errorNode = $('#run-error');
  const radios = [...dialog.querySelectorAll('input[name="run-mode"]')];

  $('#run-title').textContent = `Run tests — ${model.id}`;
  $('#run-subtitle').textContent =
    mode === 'some'
      ? 'Only the suites you pick will run; the rest keep their current results.'
      : 'A full run replaces every suite result for this model.';

  suitesHost.replaceChildren();
  for (const suite of state.suites ?? []) {
    const value = suiteStatusText(model, suite);
    const checkbox = el('input', {
      type: 'checkbox',
      value: suite.id,
      checked:
        mode === 'some'
          ? typeof model.results?.[suite.id]?.score !== 'number'
          : true,
    });
    suitesHost.append(
      el('label', { class: 'run-suite' }, [
        checkbox,
        el('span', { class: 'name' }, [
          suite.label,
          suite.metricsOnly ? el('span', { class: 'value', text: '  · probe' }) : null,
          suite.humanReview ? el('span', { class: 'you', text: 'you' }) : null,
        ]),
        el('span', {
          class: `value${value === 'needs score' || value === 'no score' ? ' needs' : ''}`,
          text: value,
        }),
      ]),
    );
  }

  const applyMode = () => {
    const selected = radios.find((radio) => radio.checked)?.value ?? 'all';
    suitesHost.disabled = selected !== 'some';
    $('#run-subtitle').textContent =
      selected === 'some'
        ? 'Only the suites you tick will run; the rest keep their current results.'
        : 'A full run replaces every suite result for this model.';
  };
  for (const radio of radios) {
    radio.checked = radio.value === mode;
    radio.onchange = applyMode;
  }
  applyMode();
  errorNode.hidden = true;

  $('#run-start').onclick = async () => {
    const selectedMode = radios.find((radio) => radio.checked)?.value ?? 'all';
    let choices;
    if (selectedMode === 'some') {
      choices = [...suitesHost.querySelectorAll('input[type="checkbox"]')]
        .filter((box) => box.checked)
        .map((box) => box.value);
      if (!choices.length) {
        errorNode.textContent = 'Pick at least one suite, or choose “Everything”.';
        errorNode.hidden = false;
        return;
      }
    }
    dialog.close();
    await startRun(model.id, choices);
  };
  $('#run-cancel').onclick = () => dialog.close();
  $('#run-close').onclick = () => dialog.close();

  dialog.showModal();
  radios.find((radio) => radio.checked)?.focus();
}

function primaryAction(model) {
  const running = model.status === 'running' || state.runner?.active?.model === model.id;
  const queued = (state.runner?.queued ?? []).includes(model.id);
  // hidden cards are restored from the eye toggle in the action row, not a second button
  if (model.blacklisted) return null;
  if (running) {
    return el('button', {
      class: 'btn small danger',
      type: 'button',
      text: 'Cancel',
      'data-focus-key': `cancel:${model.id}`,
      onclick: () => cancelRun(model.id),
    });
  }
  if (model.status === 'review') {
    return el('button', {
      class: 'btn primary small',
      type: 'button',
      text: 'Score it',
      'data-focus-key': `action:${model.id}`,
      onclick: () => openDetail(model.id),
    });
  }
  const labels = {
    completed: 'Re-run',
    partial: 'Finish run',
    error: 'Retry',
    new: 'Start now',
  };
  const resumable = ['completed', 'partial', 'error'].includes(model.status);
  return el('button', {
    class: 'btn primary small',
    type: 'button',
    text: queued ? 'Queued' : labels[model.status] ?? 'Start now',
    'data-focus-key': `action:${model.id}`,
    disabled: queued,
    onclick: () => (resumable ? openRunDialog(model, { mode: model.status === 'partial' ? 'some' : 'all' }) : startRun(model.id)),
  });
}

function modelCard(model, rank) {
  const status = statusOf(model);
  const tiles = [previewTile(model, 'ui', 'UI'), previewTile(model, 'game', 'Game')].filter(Boolean);
  const hasResults = Object.keys(model.results ?? {}).length > 0;
  const suites = hasResults ? state.suites.filter((s) => !s.metricsOnly) : [];
  const speed = model.speed;

  return el('article', {
    class: `card${model.status === 'running' ? ' is-running' : ''}${model.blacklisted ? ' is-hidden' : ''}`,
    'aria-label': rank ? `Rank ${rank}: ${model.id}` : model.id,
  }, [
    el('header', { class: 'card-head' }, [
      el('div', { class: 'card-title' }, [
        rank ? el('span', { class: 'rank-badge', text: `#${rank}` }) : null,
        el('h3', { text: model.id, title: model.id }),
        el('div', { class: 'card-sub' }, [
          pill(status.label, status.tone, status.icon, model.status === 'running' ? 'running' : ''),
        ]),
      ]),
      ring(model.score),
    ]),
    tiles.length
      ? el('div', { class: `previews${tiles.length === 1 ? ' single' : ''}` }, tiles)
      : null,
    suites.length ? el('div', { class: 'suites' }, suites.map((suite) => suiteRow(model, suite))) : null,
    !hasResults ? el('p', { class: 'card-note', text: 'Not benchmarked yet' }) : null,
    speed
      ? el('div', { class: 'speeds' }, [
          el('span', {}, ['TTFT ', el('b', { text: speed.ttftMs != null ? `${speed.ttftMs} ms` : '—' })]),
          el('span', {}, ['prefill ', el('b', { text: speed.prefillTps ?? '—' }), ' t/s']),
          el('span', {}, ['decode ', el('b', { text: speed.decodeTps ?? '—' }), ' t/s']),
        ])
      : null,
    model.run?.error ? el('p', { class: 'card-note', text: model.run.error }) : null,
    el('div', { class: 'card-actions' }, [
      el('button', {
        class: 'btn small',
        type: 'button',
        text: 'Report',
        'aria-label': `Open report for ${model.id}`,
        'data-focus-key': `report:${model.id}`,
        onclick: () => openDetail(model.id),
      }),
      model.status === 'review'
        ? el('button', {
            class: 'btn ghost small',
            type: 'button',
            text: 'Re-run',
            'data-focus-key': `rerun:${model.id}`,
            onclick: () => openRunDialog(model),
          })
        : null,
      primaryAction(model),
      el('button', {
        class: 'btn ghost small hide-toggle',
        type: 'button',
        'aria-label': model.blacklisted ? `Unhide ${model.id}` : `Hide ${model.id}`,
        'aria-pressed': String(Boolean(model.blacklisted)),
        'data-focus-key': `hide:${model.id}`,
        title: model.blacklisted ? 'Show this model again' : 'Hide this model',
        onclick: () => setBlacklist(model.id, !model.blacklisted),
      }, [
        el('span', {
          class: `icon ${model.blacklisted ? 'icon-eye' : 'icon-eye-off'}`,
          'aria-hidden': 'true',
        }),
        el('span', { text: model.blacklisted ? 'Unhide' : 'Hide' }),
      ]),
    ]),
  ]);
}

const cardCache = new Map();
let masonryFrame = null;

function scheduleMasonry() {
  if (masonryFrame) return;
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
  masonryFrame = raf(() => {
    masonryFrame = null;
    layoutMasonry();
  });
}

function layoutMasonry() {
  const host = $('#board');
  if (!host || typeof host.getBoundingClientRect !== 'function') return;
  const cards = [...host.children].filter((node) => node.classList?.contains('card'));
  const rowHeight = 8;
  const gap = 20;
  for (const card of cards) {
    const height = card.getBoundingClientRect().height;
    if (!height) continue;
    card.style.gridRowEnd = `span ${Math.max(1, Math.ceil((height + gap) / (rowHeight + gap)))}`;
  }
}

function renderBoard() {
  const host = $('#board');
  const models = visibleModels();
  const hasAny = state.models.length > 0;
  $('#empty').hidden = hasAny;

  if (!models.length) {
    cardCache.clear();
    if (host.dataset.state !== 'empty') {
      host.replaceChildren(
        hasAny ? el('p', { class: 'card-note', text: 'Nothing matches this filter.' }) : el('div'),
      );
      host.dataset.state = 'empty';
    }
    return;
  }
  host.dataset.state = 'board';

  const activeKey = document.activeElement?.dataset?.focusKey ?? null;
  const seen = new Set();
  const nodes = [];
  let rank = 0;
  for (const model of models) {
    seen.add(model.id);
    if (typeof model.score === 'number') rank += 1;
    const signature = JSON.stringify(model);
    let entry = cardCache.get(model.id);
    if (!entry || entry.signature !== signature) {
      entry = { signature, node: modelCard(model, typeof model.score === 'number' ? rank : null) };
      cardCache.set(model.id, entry);
    }
    nodes.push(entry.node);
  }
  for (const id of [...cardCache.keys()]) if (!seen.has(id)) cardCache.delete(id);

  // Re-appending identical nodes would blur the focused control and reload previews.
  const unchanged =
    host.children.length === nodes.length && nodes.every((node, index) => host.children[index] === node);
  if (!unchanged) host.replaceChildren(...nodes);

  scheduleMasonry();
  if (activeKey && document.activeElement === document.body) {
    document.querySelector(`[data-focus-key="${activeKey}"]`)?.focus();
  }
}

function renderLog() {
  const log = $('#log');
  if (!log) return;
  log.textContent = state.logs.slice(-200).join('\n');
  log.scrollTop = log.scrollHeight;
  $('#log-count').textContent = state.logs.length ? `${state.logs.length} lines` : '';
}

function render() {
  renderStats();
  renderFilters();
  renderBoard();
  renderLog();
}

/* ------------------------------------------------------------------ actions */

function missingSuites(model) {
  return (state.suites ?? [])
    .filter((suite) => typeof model.results?.[suite.id]?.score !== 'number')
    .map((suite) => suite.id);
}

async function startRun(id, suites) {
  try {
    const result = await api(`/api/models/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      body: suites?.length ? { suites } : {},
    });
    toast(result.running ? `Started ${id}` : `Queued ${id}`, 'ok');
    await refresh();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function cancelRun(id) {
  try {
    await api(`/api/models/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
    toast(`Cancelling ${id} — it stops after the current request`, 'ok');
    await refresh();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function setBlacklist(id, hidden) {
  try {
    await api(`/api/models/${encodeURIComponent(id)}/blacklist`, {
      method: 'POST',
      body: { blacklisted: hidden, reason: 'manual' },
    });
    toast(hidden ? `Hid ${id} — use “Show hidden” to bring it back` : `Unhid ${id}`, 'ok');
    await refresh();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

/* ------------------------------------------------------------------ detail */

function metric(value, label) {
  return el('div', { class: 'metric' }, [el('b', { text: value }), el('span', { text: label })]);
}

function artifactBlock(model, suite) {
  const result = model.results?.[suite.id];
  if (!suite.humanReview || !result?.artifactUrl) return null;
  return el('iframe', {
    class: 'artifact',
    src: result.artifactUrl,
    sandbox: 'allow-scripts',
    title: `${suite.label} output for ${model.id}`,
  });
}

function reviewBar(model, suite) {
  const result = model.results?.[suite.id];
  if (!suite.humanReview || !result?.artifactUrl) return null;
  const saved = typeof result?.humanScore === 'number';
  const inputId = `score-${suite.id}`;
  const outId = `out-${suite.id}`;
  const output = el('output', { id: outId, for: inputId, text: String(result?.humanScore ?? 5) });
  const errorNode = el('p', { class: 'error-msg', role: 'alert', hidden: true });
  const savedNode = el('p', { class: 'saved', hidden: !saved, text: saved ? `Saved: ${result.humanScore}/10` : '' });

  const slider = el('input', {
    type: 'range',
    id: inputId,
    min: '0',
    max: '10',
    step: '0.5',
    value: String(result?.humanScore ?? 5),
    'aria-describedby': outId,
    oninput: (event) => {
      output.textContent = event.currentTarget.value;
      errorNode.hidden = true;
    },
  });

  const save = el('button', {
    class: 'btn primary small save-score',
    type: 'button',
    'data-suite': suite.id,
    text: saved ? 'Update score' : 'Save score',
    onclick: async () => {
      const value = Number(slider.value);
      if (!Number.isFinite(value) || value < 0 || value > 10) {
        errorNode.textContent = 'Enter a score between 0 and 10.';
        errorNode.hidden = false;
        slider.setAttribute('aria-invalid', 'true');
        slider.focus();
        return;
      }
      slider.removeAttribute('aria-invalid');
      save.disabled = true;
      try {
        await api(`/api/models/${encodeURIComponent(model.id)}/review`, {
          method: 'POST',
          body: { suite: suite.id, score: value },
        });
        await refresh();
        const fresh = state.models.find((m) => m.id === model.id);
        updateDetailAfterScore(fresh, suite.id);
        toast(`Saved ${value}/10 for ${suite.label}`, 'ok');
      } catch (err) {
        errorNode.textContent = err.message;
        errorNode.hidden = false;
      } finally {
        save.disabled = false;
        save.focus();
      }
    },
  });

  return el('div', { class: 'review-bar' }, [
    el('div', { class: 'row' }, [
      el('label', { for: inputId, text: 'Your score (0–10)' }),
      slider,
      output,
      save,
    ]),
    el('div', { class: 'row' }, [
      el('a', {
        href: result?.artifactUrl ?? '#',
        target: '_blank',
        rel: 'noopener noreferrer',
        text: 'Open standalone',
      }),
      el('span', { class: 'card-note', text: 'Play or scroll the output below, then score it.' }),
    ]),
    errorNode,
    savedNode,
  ]);
}

function suiteReport(model, suite) {
  const result = model.results?.[suite.id];
  const value = typeof result?.score === 'number' ? result.score : null;
  const missingLabel = suite.humanReview
    ? result
      ? 'needs your score'
      : 'not generated'
    : 'not scored';
  const classes = ['report'];
  if (result?.artifactUrl) classes.push('has-preview');
  if (suite.id === 'game') classes.push('game-report');

  return el('section', { class: classes.join(' '), 'data-suite': suite.id }, [
    el('header', { class: 'report-head' }, [
      el('h3', { text: suite.label }),
      value === null
        ? el('span', { class: 'report-score missing', text: missingLabel })
        : el('span', { class: 'report-score', text: String(value) }),
    ]),
    result?.detail?.summary ? el('p', { text: result.detail.summary }) : null,
    reviewBar(model, suite),
    artifactBlock(model, suite),
    result?.error ? el('p', { class: 'error', text: result.error }) : null,
    result?.detail
      ? el('details', {}, [
          el('summary', { text: 'Raw result' }),
          el('pre', { text: JSON.stringify(result.detail, null, 2).slice(0, 8000) }),
        ])
      : null,
  ]);
}

function renderDetail(model) {
  const dialog = $('#detail');
  const body = $('#detail-body');
  body.replaceChildren();
  const status = statusOf(model);
  const speed = model.speed ?? {};
  const scoredSuites = state.suites.filter((s) => !s.metricsOnly);

  body.append(
    el('div', { class: 'detail-top' }, [
      el('div', {}, [
        el('h2', { id: 'detail-title', tabindex: '-1', text: model.id }),
        el('div', { style: 'margin-top:8px' }, [pill(status.label, status.tone, status.icon)]),
      ]),
      el('div', { class: 'spacer' }),
      el('button', {
        class: 'btn small',
        type: 'button',
        text: 'Re-run',
        onclick: () => {
          dialog.close();
          openRunDialog(model);
        },
      }),
      el(
        'div',
        { class: 'header-score' },
        [typeof model.score === 'number' ? ring(model.score) : el('span', { class: 'card-note', text: 'Not scored yet' })],
      ),
      el('button', {
        class: 'icon-btn close',
        type: 'button',
        'aria-label': 'Close report',
        text: '✕',
        onclick: () => dialog.close(),
      }),
    ]),
    el('div', { class: 'detail-body' }, [
      el('div', { class: 'metrics' }, [
        metric(speed.ttftMs != null ? `${speed.ttftMs} ms` : '—', 'TTFT'),
        metric(speed.prefillTps ?? '—', 'prefill tok/s'),
        metric(speed.decodeTps ?? '—', 'decode tok/s'),
        metric(speed.promptTokens ?? '—', 'prompt tokens'),
        metric(speed.completionTokens ?? '—', 'output tokens'),
      ]),
      model.run?.error
        ? el('p', {
            class: model.status === 'error' ? 'error' : 'card-note',
            role: model.status === 'error' ? 'alert' : 'status',
            'data-run-note': 'true',
            text: model.run.error,
          })
        : null,
      el(
        'div',
        { class: 'suite-grid' },
        [
          ...scoredSuites.filter((suite) => !suite.humanReview),
          ...scoredSuites.filter((suite) => suite.humanReview),
        ].map((suite) => suiteReport(model, suite)),
      ),
    ]),
  );
  dialog.showModal();
  body.querySelector('#detail-title')?.focus();
}

function updateDetailAfterScore(model, suiteId) {
  const dialog = $('#detail');
  const result = model.results?.[suiteId];
  const section = dialog.querySelector(`.report[data-suite="${suiteId}"]`);

  if (typeof result?.score === 'number') {
    const scoreNode = section?.querySelector('.report-score');
    if (scoreNode) {
      scoreNode.textContent = String(result.score);
      scoreNode.classList.remove('missing');
    }
  }
  const saved = section?.querySelector('.saved');
  if (saved && typeof result?.humanScore === 'number') {
    saved.hidden = false;
    saved.textContent = `Saved: ${result.humanScore}/10`;
  }
  const summary = section?.querySelector('p');
  if (summary && result?.detail?.summary) summary.textContent = result.detail.summary;

  const top = dialog.querySelector('.detail-top');
  const pillNode = top?.querySelector('.pill');
  if (pillNode) {
    const status = statusOf(model);
    pillNode.className = `pill ${status.tone}`;
    pillNode.setAttribute('data-icon', status.icon);
    pillNode.textContent = status.label;
  }
  const slot = top?.querySelector('.header-score');
  if (slot) {
    slot.replaceChildren(
      typeof model.score === 'number'
        ? ring(model.score)
        : el('span', { class: 'card-note', text: 'Not scored yet' }),
    );
  }
  if (!model.run?.error) dialog.querySelector('[data-run-note]')?.remove();

  const saveButton = section?.querySelector('.save-score');
  if (saveButton && typeof result?.humanScore === 'number') saveButton.textContent = 'Update score';
  const headerNote = dialog.querySelector('.detail-body > p[role="status"]');
  const note = headerNote ?? dialog.querySelector('[data-run-note]');
  if (note && !model.run?.error) note.remove();
}

async function openDetail(id) {
  try {
    const model = await api(`/api/models/${encodeURIComponent(id)}`);
    renderDetail(model);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

/* ------------------------------------------------------------------ refresh */

async function refresh() {
  const payload = await api('/api/state');
  Object.assign(state, payload);
  render();
}

function connectEvents() {
  const source = new EventSource('/api/events');
  source.onmessage = (event) => {
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
    }
    const time = new Date().toLocaleTimeString();
    if (payload.type === 'log') state.logs.push(`${time} ${payload.model}: ${payload.message}`);
    if (payload.type === 'suite:start') {
      state.logs.push(`${time} ${payload.model}: running ${payload.suite}`);
      const panel = $('#log-panel');
      if (panel) panel.open = true;
    }
    if (payload.type === 'suite:done') state.logs.push(`${time} ${payload.model}: ${payload.suite} = ${payload.score ?? 'n/a'}`);
    if (payload.type === 'model:done') {
      state.logs.push(`${time} ${payload.model}: ${payload.status}${payload.score != null ? ` (${payload.score})` : ''}`);
      toast(`${payload.model}: ${STATUS[payload.status]?.label ?? payload.status}`, 'ok');
    }
    if (payload.type === 'sync') toast(`Synced ${payload.total} models (${payload.added.length} new)`, 'ok');
    renderLog();
    if (['model:done', 'sync', 'review', 'idle'].includes(payload.type)) refresh().catch(() => {});
  };
  source.onerror = () => {
    source.close();
    setTimeout(connectEvents, 3000);
  };
}

/* ------------------------------------------------------------------ theme */

function systemTheme() {
  if (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

function applyTheme(mode) {
  const theme = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', theme);
  const button = $('#theme-toggle');
  if (!button) return;
  const next = theme === 'dark' ? 'light' : 'dark';
  button.setAttribute('aria-label', `Switch to ${next} theme`);
  button.title = `Switch to ${next} theme`;
  button.setAttribute('aria-pressed', String(theme === 'dark'));
  const icon = button.querySelector('span');
  if (icon) icon.textContent = theme === 'dark' ? '☾' : '☀';
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem('benchpanel-theme');
  } catch {
    /* storage unavailable */
  }
  applyTheme(saved === 'dark' || saved === 'light' ? saved : systemTheme());
  $('#theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
      localStorage.setItem('benchpanel-theme', next);
    } catch {
      /* storage unavailable */
    }
  });
}

/* ------------------------------------------------------------------ boot */

$('#sync-btn').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = 'Syncing…';
  try {
    const result = await api('/api/sync', { method: 'POST' });
    toast(`Synced ${result.total} models, ${result.added.length} new`, 'ok');
    await refresh();
  } catch (err) {
    toast(`Sync failed: ${err.message}`, 'bad');
  } finally {
    button.disabled = false;
    button.textContent = 'Sync models';
  }
});

document.querySelector('[data-action="sync"]')?.addEventListener('click', () => $('#sync-btn').click());

$('#show-hidden')?.addEventListener('click', (event) => {
  state.showHidden = !state.showHidden;
  event.currentTarget.setAttribute('aria-pressed', String(state.showHidden));
  renderBoard();
});

$('#search').addEventListener('input', (event) => {
  state.query = event.currentTarget.value;
  renderBoard();
});

initTheme();
refresh().catch((err) => toast(`Failed to load state: ${err.message}`, 'bad'));
connectEvents();
setInterval(() => refresh().catch(() => {}), 5000);
