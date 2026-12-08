# BenchPanel — goal

A small, self-hosted web app that benchmarks **local/self-hosted chat models** across
five task suites plus a speed probe, so that a freshly installed model can be scored and
ranked against everything already tested.

## Primary workflow (must work end to end)

1. User installs a new model in the inference server (LocalAI in normal use; any
   OpenAI-compatible endpoint in practice).
2. User opens BenchPanel and clicks **Sync**.
3. BenchPanel fetches the model list from the provider and merges it into its own store.
   - Models with a full five-suite score show **completed**.
   - Measured-but-incomplete models show **partial**, failures show **error**.
   - Models with no results show **start now**.
   - The sync must never wipe existing results, and must not silently resurrect a
     blacklisted model.
4. User clicks **start now** on a model. BenchPanel runs all suites on that model, one at a
   time, and streams progress into the UI (status: running, per-suite progress).
5. When the automated suites finish the model flips to **review**: its results are persisted and
   the generated UI + game are stored as artifacts.
6. Opening the report renders the generated page and game in sandboxed iframes. The user scores
   each out of 10; the human score is stored, converted to 0–100, and the model flips to
   **completed** once every scored suite has a number.
7. Selecting a model shows its report: per-suite score, an overall score, and
   prefill / decode timings.
7. The home view ranks every completed model best → worst.

## Suites (each returns 0–100 + detail)

| Suite | What it measures | Scoring |
| --- | --- | --- |
| `humaneval` | Official HumanEval (`openai/human-eval`): **all 164** Python problems, candidate code executed against each problem's own tests | passed / 164 |
| `ui` | Single-file product landing page built to a fixed brief (pure HTML/CSS) | generated only — rendered in a sandboxed iframe, **human-scored 0–10** |
| `tools` | OpenAI-style function calling: single call, two-step chain, no-call-needed | exact tool name + parseable args, partial credit |
| `memory` | Needle recall at three context sizes/depths + one two-fact aggregate question | correct answers, depth-weighted |
| `game` | Single-file Breakout clone | generated only — playable in a sandboxed iframe, **human-scored 0–10** |
| `speed` | Fixed prompt, streamed | metrics only: TTFT, prefill tok/s, decode tok/s, tokens |

Overall score = weighted mean (humaneval 25, ui 15, tools 20, memory 20, game 20).
`speed` is recorded and displayed but excluded from the weighted score.

## Statuses

- `new` — synced, never measured ("start now").
- `running` — in progress; progress visible in the UI/SSE.
- `review` — automated suites done, generated UI/game awaiting the user's 0–10 scores.
- `completed` — all five scored suites returned a number; ranked.
- `partial` — some suites ran but no full score (subset run, a failed suite, or speed-only).
  Results are kept, the model is **not** ranked, and it stays resumable. A subset run on a
  model that already has all five scores recomputes and keeps its full score.
- `error` — nothing usable returned (provider failure, cancellation, crash). `run.error` says why.

A crash mid-run must reconcile to `error` at boot; nothing may stay stuck on `running`.
A partial run must never produce a leaderboard score.

## Dashboard & report UX

The UI is part of the contract, not a wrapper. It must feel like a modern board
(Pinterest-style cards) while staying accessible.

- **Board**: responsive card grid. Each card shows the model id, a status pill with an
  icon *and* text (never colour alone), a conic score ring, generated UI/game previews,
  a per-suite score ladder, speed metrics, and Report / primary action buttons.
- **Ordering**: scored models rank highest → lowest with a visible rank badge; unscored
  models follow, then by id. Cards flow in a masonry layout so varied heights leave no
  vertical voids.
- **Filters**: status chips with live counts (All, Benchmarked, Needs score, Ready,
  Problems) plus a search box. Chips are real buttons with `aria-pressed`.
- **Every synced model is on the board by default** — the provider list is the source of truth.
- **Hiding is per card**: each card's action row carries a visible labelled control (`Hide` / `Unhide` with an eye icon and `aria-pressed`). Hiding removes the card from the board; a single
  "Show hidden (n)" switch in the header reveals hidden cards dimmed in place, where the same
  control restores them. There is no separate management panel or hidden view.
- **Run dialog**: any Re-run / Finish run / Retry action opens a native dialog with two modes —
  "Everything" (all five scored suites plus the speed probe) and "Only specific suites" (checkbox
  list showing each suite's current value; partial runs preselect the missing ones). Starting
  with no suite selected is refused inline.
- **Report dialog** (native `<dialog>`, `aria-labelledby`):
  - Sticky header with model id, status, overall score, and a labelled close button.
  - Metric tiles for TTFT / prefill / decode / prompt and output tokens.
  - Automated suites first, then full-width UI and game reports with the generated
    artifact rendered in a sandboxed `<iframe>` (`allow-scripts`, titled, no same-origin).
  - A score control per human suite: labelled range input (0–10, step 0.5), live `<output>`,
    Save button, saved confirmation, and an inline `role="alert"` error on failure.
  - Raw results behind `<details>`.
- **Accessibility**: skip link as the first tab stop, semantic landmarks and headings,
  labelled controls, visible `:focus-visible` rings, `aria-live` regions for stats and the
  run log, keyboard-operable dialog (Escape closes), `prefers-reduced-motion` honoured,
  and WCAG AA contrast in both themes.
- **Theming**: exactly two states — light and dark. The first visit follows the OS preference,
  after that the toggle flips between the two and persists.
- **Responsive**: single column and stacked controls at ≤720px.

## Blacklist

- A dedicated section lists every synced model with a toggle.
- Blacklisted models are excluded from the leaderboard, from "start now", and from runs.
- Non-chat models (embedding / TTS / STT / image / rerank) are auto-flagged on sync via
  name patterns, but the user can override either way.

## Constraints

- Zero runtime dependencies; Node stdlib (also runs on Bun).
- State lives in `data/state.json`; no database.
- Provider is OpenAI-compatible: `/models` and `/chat/completions`.
- Provider config lives in `providers.json` (gitignored; `providers.example.json` committed).
  It supports several named OpenAI-compatible providers; `active` selects the one in use.
- `.env` holds server/container settings only (port, host, data dir, providers file).
- Secrets are never written to state; keys come from `providers.json`, `apiKeyEnv`, or the
  local OpenCode auth store.
- A run must be resumable in the sense that re-running a model overwrites only that
  model's results; a failed suite is recorded as an error, not a crash.
- Artifact generation must survive reasoning models: start at a generous output budget, retry
  once with double when the answer is empty or truncated (`finish_reason: length`), and report the
  cause when the budget is exhausted instead of storing an empty artifact.
- Candidate code execution is a hygiene boundary (temp cwd, stripped env, timeout), not a
  security sandbox; this is documented, not assumed.

## Acceptance criteria

- [ ] `npm start` (or `bun server.js`) serves the UI on `PORT` (default 4173).
- [ ] `POST /api/sync` returns models; new ones appear as `start now`, known ones `completed`.
- [ ] `POST /api/models/:id/run` executes all suites and persists results.
- [ ] `/api/state` exposes per-model status, per-suite scores, overall score, speed metrics.
- [ ] Leaderboard is sorted by overall score descending.
- [ ] Blacklisting a model removes it from the leaderboard and blocks runs.
- [ ] Model detail view shows each suite's score plus prefill/decode.
- [ ] Generated UI and game render in a sandboxed `<iframe>` inside the detail view.
- [ ] `POST /api/models/:id/review` stores a 0–10 score, scales it into the weighted overall, and
      promotes `review` → `completed`.
- [ ] Dashboard renders one card per visible model with score ring, status pill, previews,
      suite ladder, speed metrics and actions; blacklisted models are excluded.
- [ ] Filters and search narrow the board without a page reload.
- [ ] Every synced model appears on the board; the per-card hide control removes it and the
      "Show hidden" switch reveals it dimmed for restoring.
- [ ] Report dialog renders generated UI/game in sandboxed iframes and saves 0–10 scores
      that update the model's status and overall score.
- [ ] Theme toggle persists, reduced-motion is honoured, skip link is first in tab order,
      and the layout is single-column under 720px.
- [ ] `npm run test:ui` drives the real UI in headless Chromium and passes (optional,
      requires puppeteer-core + a local Chromium).
- [ ] HumanEval always runs the full 164-problem set (no subset/quick mode).
- [ ] `npm test` runs offline: unit tests, an end-to-end test against a mock OpenAI-compatible
      server (sync → run → results → ranking → blacklist → reset), and a headless DOM render test.
- [ ] Total provider failure produces status `error`, not `completed` with score 0.
- [ ] Blacklisting a queued or active run cancels it.
- [ ] Invalid input (bad JSON, unknown suite, non-boolean flag, oversized body, malformed id)
      returns 4xx, never 5xx or a dropped socket.
- [ ] Provider-supplied ids such as `__proto__` are rejected rather than stored.
- [ ] No secrets in the repo; `.gitignore` covers `data/`.

## Non-goals

- Multi-user auth, accounts, or remote deployment hardening.
- Judging with a second model: UI and game are human-scored, the rest are deterministic checks.
- Image/audio/embedding benchmarking.
- Replacing LocalAI's own model management.
