# BenchPanel

Benchmark harness for local / self-hosted chat models. Sync a provider's model list,
run five task suites plus a speed probe, and rank models on one leaderboard.

## Quick start

```bash
cp providers.example.json providers.json   # edit: active provider + baseUrl
cp .env.example .env                       # optional: port, host, data dir
npm start                                   # http://127.0.0.1:4173
```

`.env` holds server settings only. Model provider endpoints and keys live in `providers.json`,
which is gitignored. That file can describe several named providers; `active` selects the one
BenchPanel uses. Use a separate `BENCHPANEL_DATA_DIR` per provider: model ids differ between
backends, so sharing one store would leave stale cards from the other server alongside the
new list.

## Docker

```bash
docker build -t sarthakpranesh/benchpanel .
docker run --rm -p 4173:4173 \
  -v "$PWD/providers.json:/app/providers.json:ro" \
  -v benchpanel-data:/data \
  sarthakpranesh/benchpanel
```

Publish a multi-arch image (`linux/amd64` and `linux/arm64`) to Docker Hub as
`sarthakpranesh/benchpanel`:

```bash
./publish.sh
```

The script asks for the release version (default: next minor), writes it to `package.json`, syncs
`package-lock.json` with `npm install --package-lock-only`, pushes
`sarthakpranesh/benchpanel:<version>` plus `latest` (skipped for pre-release tags), then commits
`chore: <version> published` and pushes. Requires Docker/buildx, npm, gum, and a git repository
with a remote. On Linux, missing QEMU binfmt handlers are installed automatically.

## Interface

A card board rather than a table: each model gets a card with a score ring, status pill,
generated UI/game previews, a per-suite ladder and speed metrics. Status chips and a search
box filter the board, and every synced model is shown by default. Each card has a visible
`Hide` control (eye icon) in its action row; hidden models drop off the board and a **Show hidden (n)** switch
in the header reveals them dimmed so they can be restored.
Cards use a masonry layout, so tall and short cards interlock instead of leaving gaps. The report is a
native dialog with sandboxed iframes for the generated page and game, plus 0–10 score sliders
and metric tiles. Light/dark toggle (OS preference on first visit), keyboard-first, `prefers-reduced-motion` aware.

## Workflow

1. Install the model on the inference server.
2. Open the UI and press **Sync models**.
3. Every model appears on the board. New ones show **start now**; finished ones **completed**,
   unscored **needs score**, broken runs **partial** / **failed**. Hide the noise with the toggle in
   each card header.
4. Press **start now** — the suites run sequentially and progress streams into the live log.
5. The model lands in **Needs score**: press **Score it**, play/scroll the generated UI and game in the
   preview panes, and give each a score out of 10. The overall score is computed once both are scored.
6. **Re-run** (or Finish run / Retry) opens a dialog: run everything, or tick just the suites you
   want; unselected suites keep their results. The report has the same action in its header.
7. Press **Report** on any model for per-suite scores, prefill/decode timings and raw results.

## Suites

| Suite | Weight | Method |
| --- | --- | --- |
| HumanEval | 25 | Official `openai/human-eval`: **all 164** Python problems, each candidate executed against the problem's own tests (4 at a time) |
| UI development | 15 | Single-file product page (pure HTML/CSS) generated to a brief, rendered in a sandboxed iframe — **you score it 0–10** |
| Tool calling | 20 | Single call, two-step chain, and a no-tool-needed case |
| Memory recall | 20 | Needle recall at 6k / 18k / 36k chars plus a two-fact aggregate |
| Web game | 20 | Single-file Breakout clone, playable in a sandboxed iframe — **you score it 0–10** |
| Speed probe | — | Streamed: TTFT, prefill tok/s, decode tok/s (measured, not scored) |

## Config

`npm start` loads `.env` when it exists (`--env-file-if-exists`). Start from the committed
templates:

```bash
cp .env.example .env
cp providers.example.json providers.json
```

`.env` is gitignored and holds server/container settings only. Explicit shell variables win
over file values, so `PORT=4200 npm start` still works.

| Server env | Default | Notes |
| --- | --- | --- |
| `PORT` / `HOST` | `4173` / `127.0.0.1` | |
| `BENCHPANEL_DATA_DIR` | `./data` | `state.json` and artifacts live here |
| `BENCHPANEL_PROVIDERS_FILE` | `./providers.json` | provider config path |

`providers.json` is also gitignored and may contain API keys. It can define several providers;
`active` selects the one in use:

```json
{
  "active": "localai",
  "providers": {
    "localai": {
      "label": "LocalAI",
      "baseUrl": "http://localhost:8080/v1"
    },
    "ollama-cloud": {
      "label": "Ollama Cloud",
      "baseUrl": "https://ollama.com/v1",
      "authProvider": "ollama-cloud"
    }
  }
}
```

| Provider field | Notes |
| --- | --- |
| `label` | Name shown in the UI; defaults to the provider key |
| `baseUrl` | OpenAI-compatible root, including `/v1` |
| `apiKey` | Literal key, or empty |
| `apiKeyEnv` | Read the key from this environment variable instead |
| `authProvider` / `authFile` | Read from the OpenCode auth store (`~/.local/share/opencode/auth.json` by default) |

Benchmark timeouts, token budgets, and HumanEval concurrency are internal defaults in
`src/config.js`, not deployment configuration.

## Statuses

| Status | Meaning |
| --- | --- |
| `new` | Synced, never measured → shows **start now** |
| `running` | A run is in progress (progress streams over SSE) |
| `completed` | All five scored suites returned a number; ranked on the leaderboard |
| `review` | All automated suites finished; the generated UI and game are waiting for your 0–10 scores |
| `partial` | Some suites ran but no full score exists (subset run, failed suite, speed-only). Results are kept, the model is not ranked, and it stays resumable from the board |
| `error` | Nothing usable came back — e.g. provider down, or the run was cancelled/blacklisted mid-flight. `run.error` explains why |

A crash mid-run is reconciled to `error` on the next boot, so nothing stays stuck on `running`.
Blacklisting a model cancels its queued or active run at the next suite boundary.

## API

- `GET /api/state` — provider info, runner status, models with results
- `POST /api/sync` — fetch and merge the provider model list
- `GET /api/models/:id` — one model with results and speed
- `POST /api/models/:id/run` — run all suites (or `{"suites":["speed","tools"]}`)
- `POST /api/models/:id/blacklist` — `{"blacklisted":true}`
- `POST /api/models/:id/review` — `{"suite":"ui","score":8}` (0–10; `null` clears)
- `GET /artifacts/<bucket>/<suite>.html` — the generated document, served for the sandboxed iframe
- `POST /api/models/:id/reset` — clear a model's results
- `GET /api/events` — SSE progress stream

## Tests

```bash
npm test     # unit + e2e (mock provider) + headless DOM render
```

`test/unit.mjs` covers extraction, scoring weights, timing math and store hardening.
`test/e2e.mjs` starts a mock provider and asserts sync → run → ranking → blacklist → reset,
plus partial runs, validation, cancellation, dead-provider failure, restart recovery and hostile
ids. `test/dom.mjs` renders the real `public/app.js` against a stubbed `fetch`/DOM so the
board, filters and the hide/show-hidden flow are exercised without a browser.

```bash
npm run test:ui   # optional: real Chromium, 38 checks + screenshots
```

`test/ui-visual.mjs` drives the real UI in headless Chromium: board layout, filters, report
dialog, score saving, light and the toggle, keyboard order, focus retention across polling, and
the mobile breakpoint. It writes screenshots to `$BENCHPANEL_SHOTS` (default
`/tmp/opencode/benchpanel-shots`). It needs the `puppeteer-core` dev dependency plus a local Chromium;
point at one with `BENCHPANEL_BROWSER=/path/to/chrome` (or `--browser=…`).

## Notes

- HumanEval is the real benchmark, not a sample: 164 problems per model, every time. Expect
  roughly a minute per model at concurrency 4, plus the rest of the suites. Python 3 is required.
  The dataset is vendored (MIT) under `vendor/human_eval/`.
- Artifact generation is **streamed**. A silent non-streaming request gets its connection cut by
  ~5-minute idle/write timeouts on local servers long before a slow model finishes; the artifact
  timeout is 30 minutes by default. Measured on this machine: a 4B model needs ~6–8 minutes per
  generated page.
- LocalAI answers HTTP 500 when several generations hit the same loaded model, so HumanEval now
  defaults to one request at a time (with one retry on 5xx).
- Artifact suites retry with double the output budget when a model returns nothing or is
  truncated (`finish_reason: length`). Reasoning models can otherwise spend the whole budget
  thinking and never write a file — that failure is now reported in the suite result instead of
  an empty artifact.
- The UI and game suites produce no automated score: they generate an artifact you inspect and
  rate yourself, so their quality signal is your judgement, not a regex.
- Candidate code from the HumanEval suite runs in a child process with a temp cwd, a stripped
  environment and a timeout — **that is a hygiene boundary, not a security sandbox**. It still has
  your user-level filesystem and network access, so only benchmark models you trust.
- Speed numbers are relative: hosted endpoints queue and buffer, so TTFT and decode rate move
  between runs. The probe takes the best of two runs with a freshly nonced prompt.
