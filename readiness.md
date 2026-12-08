# BenchPanel — open-source readiness review

_Reviewed 2026-12-08. Scope: publishing the project as a public repository, plus a separate
assessment of running it as a public live service._

## Verdict

**Ready to open-source as a repository after two blocking fixes (license + git history).**
Those are small, mechanical changes.

**Not ready to run as a public hosted service.** The app is an unauthenticated local control
plane that executes model-generated code on the host. That is fine for a self-hosted tool on
`127.0.0.1`; it is not safe as a multi-user public deployment. Details in
[Public deployment](#public-deployment).

## Naming

The project was renamed from **benchy** to **BenchPanel** on 2026-12-08. The old name was
already used by an active local-LLM benchmark (`github.com/andreaborio/benchy`),
`llama-benchy` / `llm-benchy`, the 3D-printing test boat, and packages on both npm and PyPI.
`BenchPanel` had no exact-name software project across npm, PyPI, GitHub, or the web;
`benchpanel.com` and `benchpanel.dev` were unregistered, and the `benchpanel` GitHub handle
was available. The name keeps the benchmark meaning and describes the card-board UI as a
panel of results.

| Area | Status | Summary |
| --- | --- | --- |
| License | **Blocker** | No `LICENSE` file, no `license` field in `package.json` |
| Git history | **Blocker** | Directory is not a git repository; no initial commit |
| Secrets / private data | Pass | No credentials found; `.env` has an empty key; `data/` is ignored |
| Tests | Pass | Unit 34, e2e 112, DOM 20, visual suite all green on Node 20.19 / Python 3.14 |
| CI | Missing | No workflow; tests are offline and fast, so CI is cheap to add |
| Docs | Mostly ready | Strong README, but no Requirements / Install / License sections |
| Security (local use) | Acceptable with notes | Unauthenticated by design; same-origin artifact serving needs a header |
| Security (public deploy) | **Not ready** | No auth, no rate limits, untrusted code execution, stored-XSS path |
| Packaging | Minor gaps | `private: true`, missing npm metadata, no Docker file |
| Community files | Missing | No CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, templates |
| Portability | Good with notes | Node ≥20.11 + Python 3 required; default provider mismatched with `.env.example` |

---

## What was verified

Environment: Linux, Node `v20.19.5`, npm `10.8.2`, Python `3.14.7`.

| Check | Result |
| --- | --- |
| `npm test` | Pass — unit 34/34, e2e 112/112, DOM 20/20 |
| `npm run test:ui` | Pass — full headless Chromium visual suite, screenshots written |
| `node server.js` boot | Serves `/` and `/api/state` with HTTP 200 |
| Secret scan | No keys, tokens, private keys, absolute personal paths, or hostnames in tracked files |
| `npm pack --dry-run` | Excludes `.env`, `data/`, `node_modules/` (via `.gitignore`); no leaks |
| Real benchmark run | **Not performed** — tests use the mock provider; no live provider was called |

Not verified: Windows, macOS, Bun (claimed in `goal.md`), and any hosted provider end to end.

---

## Blockers (fix before publishing)

### 1. No license

There is no `LICENSE` at the repository root and `package.json` has no `license` field.
Without a license, default copyright applies: the code is visible but nobody may legally use,
modify, or redistribute it. This defeats the purpose of open sourcing.

Recommended fix:

- Add an MIT `LICENSE` (compatible with the vendored MIT-licensed HumanEval dataset and the
  project's permissive style).
- Add `"license": "MIT"` to `package.json`.
- Add a short **License** section to the README pointing at `LICENSE` and noting that
  `vendor/human_eval/` is OpenAI's MIT-licensed HumanEval.
- Keep `"private": true` for a GitHub-only project. Remove it only if publishing to npm.

Vendored licensing is already handled correctly: `vendor/human_eval/LICENSE` and
`vendor/human_eval/README.md` contain the MIT text and attribution.

### 2. No git repository

`git status` fails with `fatal: not a git repository`. A public project needs history.

```bash
git init -b main
git add -A
git status        # verify .env, data/, node_modules/ are absent
git commit -m "Initial public release"
```

`.gitignore` currently covers `node_modules/`, `.env`, `data/`, `*.log`, `.DS_Store`. That is
enough to keep the local API key, benchmark results, and generated artifacts out of the first
commit. Recommended hardening:

```gitignore
.env.*
!.env.example
*.tgz
*.tmp
```

The `.env` on disk holds only server settings, so it is not sensitive, but it must never be
committed. Provider endpoints and keys live in `providers.json`, which is also gitignored.

---

## High priority (before inviting contributors)

### 3. Add CI

The test suite is offline, deterministic, and quick — ideal for CI.

```yaml
# .github/workflows/test.yml
name: test
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npm ci
      - run: npm test
```

Add `npm run test:ui` as a separate job only if you install Chromium in CI; it is optional and
already passes locally.

### 4. Same-origin artifact serving (stored-XSS path)

Generated UI/game HTML is model output and must be treated as untrusted. It is rendered in
sandboxed iframes (`sandbox="allow-scripts"`, `public/app.js:220` and `:590`) — that part is
correct. But the raw artifact is also served from the app origin as `text/html` with no
Content-Security-Policy (`server.js:101-128`), and the report links it as
**“Open standalone”** in a new tab (`public/app.js:666`). Opening that link executes arbitrary
model-generated JavaScript on BenchPanel's origin, where it can call the unauthenticated `/api/*`
routes and read state.

Cheapest effective fix: send a sandbox CSP with the artifact response.

```js
'content-security-policy': "sandbox allow-scripts",
```

That keeps the document scriptable but origin-less, so it cannot touch the app's API. Also
consider dropping the “Open standalone” link, or serving artifacts from a separate origin/port.
Not a blocker for local-only use, but it becomes one the moment the server is reachable by
anyone else.

### 5. CSRF / request-origin checks

`readBody` (`server.js:38`) does not require `Content-Type: application/json`, and no route
checks `Origin` or a token. A malicious page can issue a simple cross-origin `POST` to
`http://127.0.0.1:4173/api/sync` (and similar routes), making a local BenchPanel spend the user's
provider credits or mutate results. Impact is limited (no data read-back), but it is easy to
close: require a JSON content type and reject cross-origin requests, or require a startup
token. Do this in the same pass as any public deployment work.

### 6. Resolve the default-provider inconsistency

`src/config.js:30-37` defaults to `https://ollama.com/v1` / “Ollama Cloud” and falls back to
the local OpenCode auth store. `.env.example` instead documents `http://localhost:8080/v1` /
“LocalAI”. README explains both, but public users will hit the hosted default first and may be
confused, or leak usage to a remote endpoint unintentionally.

Recommendation for a public project: default to a local endpoint (for example
`http://localhost:11434/v1` for Ollama, or LocalAI on 8080), and keep the OpenCode auth-store
fallback as a documented convenience rather than the primary path. Make `.env.example`, README,
and `config.js` agree.

### 7. Python preflight

HumanEval needs `python3`. If it is missing, all 164 problems fail one by one inside
`src/sandbox.js` (`runPython`) with spawn errors instead of a clear message. Add a startup or
first-run check that fails fast with “python3 not found on PATH — required for HumanEval”, or
skip the suite with an explicit error.

### 8. README onboarding gaps

The README is detailed and accurate about behaviour, but the top jumps straight to
`npm start`. Add:

- **Requirements:** Node.js ≥ 20.11 (the code uses `import.meta.dirname` and
  `--env-file-if-exists`), Python 3 for HumanEval, no runtime npm dependencies.
- **Install:** `npm install` (dev dependency only; needed for `test:ui`), or note that
  `npm start` works without it.
- **License** section.

### 9. Community and security files

Add short versions of:

- `SECURITY.md` — supported versions and how to report issues privately. Important here because
  the tool runs untrusted model output.
- `CONTRIBUTING.md` — how to run tests, code style (plain ESM, Node stdlib, no new runtime deps).
- `CODE_OF_CONDUCT.md` — Contributor Covenant is standard.
- Optional: `.github/ISSUE_TEMPLATE/` and `PULL_REQUEST_TEMPLATE.md`.

---

## Medium priority

10. **`package.json` metadata** — add `license`, `repository`, `homepage`, `bugs`, `keywords`
    (e.g. `llm`, `benchmark`, `humaneval`, `local-llm`, `ollama`, `localai`). `engines` is
    already correct. Decide whether `private: true` stays.
11. **`goal.md` is stale** — it is an internal spec, and parts no longer match the code: it
    describes a dedicated blacklist section and auto-flagging of non-chat models
    (`outOfScope` is written in old state files but unused in `src/`), and claims Bun
    compatibility that is not tested. Either move it to `docs/design.md` with a “historical
    design notes” note, or trim it so contributors are not misled.
12. **Test-only env vars** — the UI test reads `BENCHPANEL_SHOTS` and `BENCHPANEL_BROWSER`.
    Keep these out of `.env.example`; they are test tooling, not app configuration.
13. **Add screenshots/demo to the README** — the card board is the main differentiator; one
    light and one dark screenshot (the visual test already produces them) materially improves
    first impressions.
14. **Dockerfile / compose example** — optional but cheap: a `node:20-slim` image with Python 3
    and the app on `127.0.0.1`. Useful for self-hosters and for sandboxing later.
15. **Naming consistency** — “artefact” and “artifact” are mixed across README, comments, and
    dataset docs. Pick one (`artifact`, matching the API and data paths).

---

## Low priority / nice to have

- Cap concurrent SSE clients (`server.js:12`) to avoid trivial memory growth.
- Add `x-content-type-options: nosniff` to static responses, not only artifacts.
- Validate `PORT` and numeric env vars (`Number(...)` currently accepts `NaN`).
- Add a startup warning when the provider key is missing, instead of only logging `MISSING`.
- Add `.nvmrc` or a `packageManager` field.
- Add Dependabot/secret scanning once on GitHub (free for public repos).
- Consider a `CHANGELOG.md` and tagged releases.

---

## Privacy and secrets review

No issues found in tracked files:

- No API keys, bearer tokens, private keys, passwords, or credential-shaped strings.
- No absolute personal paths. `providers.example.json` and `.env.example` use placeholders.
- No hostnames, IP addresses, or personal identifiers in source or docs.
- `.env` exists locally but holds only server settings; `providers.json` may hold keys, so both
  are ignored and `npm pack` excludes them.
- `data/` contains benchmark results and generated artifacts from local models. It is ignored
  and must stay ignored; it is machine-specific state, not project data.
- The API never serializes the key to clients: `/api/state` reports only `hasKey`
  (`src/provider.js`), and `publicModel` exposes results, not configuration.

One caveat to document for users: at boot the app can read a provider key from
`~/.local/share/opencode/auth.json`. That is convenient locally, but on a shared or container
host it means the process may pick up a real credential from the home directory. It is
configured with `authProvider` / `authFile` in `providers.json`; the README covers it.

---

## Public deployment

A public repository and a public running instance are different risks. The source can be
published now; a live demo should wait.

| Concern | Current state | Needed for a public instance |
| --- | --- | --- |
| Authentication | None | Auth in front of all `/api/*` routes |
| Authorization | Single implicit user | Per-user state or a single shared read-only demo |
| Untrusted code execution | HumanEval runs model output in a child process as the host user (`src/sandbox.js` explicitly says “not a security sandbox”) | Container/VM isolation per run, no network, read-only FS |
| Stored XSS | Artifacts served same-origin without CSP | CSP `sandbox`, separate artifact origin |
| Abuse / cost | No rate limits; runs can take 30 minutes per artifact | Quotas, queue limits, provider budget caps |
| Persistence | One local JSON file, single process, no locking | Database or single-writer service; backups |
| Resource limits | Unbounded run queue and SSE clients | Concurrency and body/client caps |
| TLS / transport | Plain HTTP, localhost default | Reverse proxy with TLS |
| Privacy | Provider may be remote; results stored locally | Clear data-retention policy |

If a demo is desired earlier, the low-risk option is a **read-only results showcase**: publish
a static export of `data/state.json` plus artifacts, with no control plane, no provider key, and
no run endpoints.

---

## Minimum path to publish

1. Add `LICENSE` (MIT), `package.json` license field, README License section.
2. `git init`, verify ignored files, first commit.
3. Add Requirements / Install / License to the README.
4. Add `.github/workflows/test.yml` running `npm ci && npm test`.
5. Add `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`.
6. Fix the artifact CSP header (one line) and reconsider “Open standalone”.
7. Add the `python3` preflight check.
8. Create the GitHub repository, push, enable secret scanning and Dependabot.

Steps 1–3 are the actual blockers; the rest can land as follow-up pull requests after the
initial public commit.
