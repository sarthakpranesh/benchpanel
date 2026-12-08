# Contributing to BenchPanel

Thanks for helping improve BenchPanel. This document covers the project internals, development
setup, HTTP API, tests, and release process.

## Development setup

Requirements: Node.js 20.11+, Python 3, and an OpenAI-compatible inference server for manual
testing.

```bash
git clone https://github.com/sarthakpranesh/benchpanel.git
cd benchpanel
cp providers.example.json providers.json
cp .env.example .env
npm install          # dev dependency (puppeteer-core) for the browser tests
npm start            # http://127.0.0.1:4173
npm test             # unit + offline end-to-end + DOM tests
```

`npm install` is not needed to run the server: BenchPanel has zero runtime npm dependencies.
It is only needed for `npm run test:ui`.

Use a separate `BENCHPANEL_DATA_DIR` when switching providers, so model lists and results do not
mix.

## Project layout

| Path | Responsibility |
| --- | --- |
| `server.js` | HTTP server, static files, JSON API, SSE stream, artifact serving |
| `src/config.js` | Server settings and internal benchmark defaults |
| `src/provider-config.js` | Loads `providers.json`, selects `active`, resolves API keys |
| `src/provider.js` | OpenAI-compatible client: `/models`, chat, streaming chat |
| `src/store.js` | JSON persistence, model state, artifacts, human scores |
| `src/runner.js` | Run queue, suite state machine, weighted scoring, cancellation |
| `src/sandbox.js` | Code/document extraction and child-process execution |
| `src/humaneval-data.js` | Loads the vendored 164-problem HumanEval dataset |
| `src/suites/` | One module per suite: HumanEval, UI, game, tools, memory, speed |
| `public/` | The web UI (vanilla HTML/CSS/ES modules) |
| `test/` | Unit, end-to-end, DOM, and browser tests |
| `vendor/human_eval/` | Official HumanEval dataset and MIT license |
| `Dockerfile`, `compose.yaml` / `publish.sh` | Container image, local compose stack, and release helper |

## How a run works

1. `POST /api/sync` calls the active provider's `/models` endpoint and merges the ids into the
   store. Existing results are never destroyed.
2. `POST /api/models/:id/run` queues the model. The runner executes suites sequentially so a
   local server is not hit by two suites at once.
3. Each suite returns `{ score, detail, metrics, error?, artifact? }`. The runner stores the
   result and streams progress over SSE.
4. If a suite produces HTML, the artifact is written under
   `data/artifacts/<hash>-<slug>/<suite>.html` and served for a sandboxed iframe.
5. UI and game suites start with no automated score. When the run finishes, the model enters
   `review` and waits for two human scores.
6. `weightedScore()` returns an overall score only when all five scored suites have a numeric
   result. Partial runs keep their results but are not ranked.

A crash mid-run is reconciled at boot: unfinished models become `error` instead of staying on
`running` forever.

## Provider configuration

`src/provider-config.js` reads `providers.json`, picks the entry named by `active`, and resolves
the key in this order:

1. `apiKey`
2. `apiKeyEnv` (an environment variable name)
3. `authProvider` / `authFile` (OpenCode auth store, default
   `~/.local/share/opencode/auth.json`)

The config is loaded lazily and cached for the life of the process. Restart BenchPanel after
changing providers. `baseUrl` must include the API root, usually `/v1`.

`providers.json` and `.env` are gitignored. Never commit them; they may contain keys.

## Storage

- `data/state.json` holds provider label, models, per-suite results, run state, and scores.
- Writes use a temporary file plus rename, so a crash does not leave a half-written state file.
- An unreadable `state.json` is copied to `state.json.corrupt-<timestamp>` before the server
  starts with empty state.
- `data/artifacts/` holds generated HTML. Both `data/` and artifacts are machine-specific and
  gitignored.

## Suites and scoring

| Suite | Weight | Implementation |
| --- | --- | --- |
| HumanEval | 25 | All 164 problems; candidate code executed with `python3` against official tests |
| UI development | 15 | Streamed single-file HTML generation; human-scored 0–10 |
| Tool calling | 20 | Single call, add→multiply chain, and no-tool-needed scenarios |
| Memory recall | 20 | Needle recall at 6k / 18k / 36k chars plus a two-fact aggregate |
| Web game | 20 | Streamed single-file Breakout clone; human-scored 0–10 |
| Speed probe | — | Two streamed runs; best TTFT, prefill tok/s, decode tok/s |

Human scores are stored as `humanScore` (0–10) and converted to `score` (0–100) so all suites
share the same weight scale.

Benchmark timeouts, artifact token budgets, HumanEval concurrency, and speed-probe sizes are
internal defaults in `src/config.js`.

## HTTP API

- `GET /api/state` — provider, runner status, suites, and models with results
- `POST /api/sync` — fetch and merge the provider model list
- `GET /api/models/:id` — one model with results and speed
- `POST /api/models/:id/run` — run all suites, or `{ "suites": ["speed", "tools"] }`
- `POST /api/models/:id/cancel` — cancel a queued or active run
- `POST /api/models/:id/blacklist` — `{ "blacklisted": true }`
- `POST /api/models/:id/review` — `{ "suite": "ui", "score": 8 }` (0–10; `null` clears)
- `POST /api/models/:id/reset` — clear a model's results
- `GET /api/events` — SSE progress stream
- `GET /artifacts/<bucket>/<suite>.html` — generated document for the sandboxed iframe

Request bodies are JSON objects, limited to 1 MB. Mutating requests must send
`Content-Type: application/json`; cross-origin `Origin` headers are rejected. Provider-supplied
model ids such as `__proto__` are rejected by the store.

## Tests

```bash
npm test        # unit + e2e + DOM
npm run test:ui # optional real-browser checks
```

- `test/unit.mjs` — code/document extraction, scoring weights, timing math, store hardening,
  corrupt-state recovery, artifact paths, human-score conversion.
- `test/e2e.mjs` — starts a mock OpenAI-compatible provider and a real server process. Covers
  sync, runs, ranking, human review, blacklist, reset, partial runs, cancellation, dead-provider
  failure, restart recovery, artifact retry, and hostile ids.
- `test/dom.mjs` — renders `public/app.js` against a stubbed `fetch`/DOM, checking board,
  filters, previews, status text, and hide/show-hidden behaviour without a browser.
- `test/ui-visual.mjs` — drives the real UI in headless Chromium: layout, report dialog, score
  saving, theme toggle, keyboard order, focus retention, and mobile layout. Uses
  `BENCHPANEL_BROWSER` for the Chromium path and writes screenshots to `BENCHPANEL_SHOTS`
  (default `/tmp/opencode/benchpanel-shots`).

Keep tests offline. The intended CI command is `npm ci && npm test`; the browser suite is
optional.

## Contribution guidelines

- Keep the runtime dependency-free: Node standard library only.
- Keep the test suite deterministic and offline. The mock provider exists for this reason.
- Match the existing ESM style and minimal-comment convention.
- Add or update tests for behaviour changes.
- Do not commit `.env`, `providers.json`, `data/`, or generated screenshots.
- Do not weaken the security notes around code execution.

## Security model

HumanEval executes model-generated Python as the BenchPanel user. `src/sandbox.js` gives the
child a temp working directory, stripped environment, and timeout, but it is **not** a security
sandbox: the child still has user-level filesystem and network access.

The HTTP server has no authentication and binds to `127.0.0.1` by default. Do not expose it to
untrusted users without adding auth, isolation, and rate limits. Generated artifacts are
untrusted HTML; keep them in sandboxed iframes and do not open them as trusted same-origin pages.

## Release

`publish.sh`:

1. Prompts for the release version (default: next minor).
2. Writes it to `package.json` and syncs `package-lock.json` with
   `npm install --package-lock-only`.
3. Builds and pushes `linux/amd64` and `linux/arm64` images to
   `sarthakpranesh/benchpanel`.
4. Commits `chore: <version> published` and pushes.

Requires Docker/buildx, npm, gum, and a git repository with a remote.
