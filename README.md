# BenchPanel

**Find out what your local models can actually do.**

BenchPanel is a self-hosted benchmark board for local and self-hosted LLMs. Point it at any
OpenAI-compatible inference server, sync your model list, and get one ranked board showing
coding ability, tool use, memory, UI generation, game generation, and raw speed.

No cloud account. No dashboard subscription. Results stay on your machine.

## Why BenchPanel

- **Real tests, not model judges.** HumanEval candidates are executed against the official
  test functions. Tool calls and memory answers are checked deterministically.
- **The full benchmark.** Every run uses all 164 HumanEval problems — not a sample.
- **Human review where it matters.** UI and game outputs are rendered for you to play with and
  score yourself.
- **Built for local servers.** LocalAI, Ollama, vLLM, LM Studio, llama.cpp, or any hosted
  OpenAI-compatible endpoint.
- **One board for every model.** Compare scores, speed, and per-suite strengths side by side.
- **Resumable.** Re-run one suite or all of them; finished results are kept.

## What it measures

| Suite | Weight | What happens |
| --- | --- | --- |
| **HumanEval** | 25 | All 164 official Python problems. Each candidate runs against the problem's own tests. |
| **UI development** | 15 | Generates a single-file product landing page. You inspect it and score it 0–10. |
| **Tool calling** | 20 | A single call, a two-step tool chain, and a case where no tool should be called. |
| **Memory recall** | 20 | Finds facts placed at different depths in 6k, 18k, and 36k-character contexts. |
| **Web game** | 20 | Generates a playable Breakout clone. You play it and score it 0–10. |
| **Speed probe** | — | Measures time to first token, prefill tok/s, and decode tok/s. Not scored. |

The overall score is the weighted average of the five scored suites, out of 100. A model is
only ranked when every scored suite has a result. UI and game scores are converted from your
0–10 rating into 0–100 before weighting.

## Requirements

- **Node.js 20.11+** to run BenchPanel
- **Python 3** for HumanEval
- An **OpenAI-compatible inference server** with `/v1/models` and `/v1/chat/completions`
- Optional: Docker, if you prefer not to install Node and Python on the host

BenchPanel has **zero runtime npm dependencies**.

## Quick start

```bash
git clone https://github.com/sarthakpranesh/benchpanel.git
cd benchpanel
cp providers.example.json providers.json
# edit providers.json: set `active` and your server's baseUrl
npm start
```

Open **http://127.0.0.1:4173**.

There is no install step for normal use. `npm install` is only needed for the optional browser
tests.

### Configure your inference server

`providers.json` is gitignored and holds your endpoints and keys. A minimal LocalAI setup:

```json
{
  "active": "localai",
  "providers": {
    "localai": {
      "label": "LocalAI",
      "baseUrl": "http://localhost:8080/v1"
    }
  }
}
```

For Ollama:

```json
{
  "active": "ollama",
  "providers": {
    "ollama": {
      "label": "Ollama",
      "baseUrl": "http://localhost:11434/v1"
    }
  }
}
```

You can keep several providers in the file and change `active` to switch. Use a separate
`BENCHPANEL_DATA_DIR` for each provider so model lists and results do not mix.

If your server needs a key, add either:

```json
"apiKey": "your-key"
```

or point at an environment variable:

```json
"apiKeyEnv": "LOCALAI_API_KEY"
```

`providers.json` may contain real keys, so never commit it.

## Benchmark a model

1. **Sync models.** Press **Sync models**. BenchPanel pulls the model list from the configured
   provider.
2. **Start a run.** Pick a model and press **Start now**. The suites run sequentially and stream
   progress into the live log.
3. **Score the creative output.** When the automated suites finish, the model moves to
   **Needs score**. Open its report, play the generated UI and game, and give each a score from
   0–10.
4. **Compare the board.** Completed models are ranked by overall score. Each card shows a score
   ring, per-suite ladder, speed metrics, and previews of the generated work.
5. **Dig into the report.** See per-suite scores, raw results, timings, and the generated
   artifacts.
6. **Re-run selectively.** Choose everything or just the suites you want. Unselected suites keep
   their previous results.

| Status | Meaning |
| --- | --- |
| **Ready** | Synced but not measured yet |
| **Running** | A run is in progress |
| **Needs score** | Automated suites finished; your UI/game scores are needed |
| **Benchmarked** | Fully scored and ranked |
| **Partial** | Some suites ran, but there is no complete score |
| **Failed** | Nothing usable came back; the report explains why |

## Docker

The published image includes Node and Python 3:

```bash
docker run --rm -p 4173:4173 \
  -v "$PWD/providers.json:/app/providers.json:ro" \
  -v benchpanel-data:/data \
  sarthakpranesh/benchpanel
```

Inside a container, `localhost` refers to the container, not your host. Use
`--network host` on Linux, or `host.docker.internal` on Docker Desktop, in the provider
`baseUrl`.

## Server settings

`.env` is optional and only controls the web server and storage. Copy `.env.example` if you want
to change defaults:

```bash
cp .env.example .env
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `4173` / `127.0.0.1` | Where the board listens |
| `BENCHPANEL_DATA_DIR` | `./data` | Where results and generated artifacts are stored |
| `BENCHPANEL_PROVIDERS_FILE` | `./providers.json` | Provider config path |

Benchmark timeouts, token budgets, and HumanEval concurrency are internal defaults.

## Tips and troubleshooting

- **Connection refused** — check the provider `baseUrl` and that the inference server is running.
- **401 / 403** — the provider needs a key. Set `apiKey` or `apiKeyEnv` in `providers.json`.
- **`python3` not found** — install Python 3; HumanEval needs it to execute candidates.
- **Slow UI/game generation** — normal for local models. A small 4B model can take 6–8 minutes
  per generated page.
- **A model is stuck on Partial** — open its report and run the missing suites.
- **Speed looks noisy** — hosted endpoints queue and buffer. Compare runs under similar load.

> **Security note:** HumanEval executes model-generated Python on your machine as your user.
> The child process has a temporary working directory, a stripped environment, and a timeout,
> but that is a hygiene boundary, not a sandbox. Only benchmark models you trust, and do not
> expose BenchPanel to untrusted users.

## License

MIT — see [LICENSE](LICENSE).

HumanEval in `vendor/human_eval/` is MIT-licensed by OpenAI; see its own `LICENSE`.

## Contributing

Architecture, HTTP API, tests, and release steps live in [CONTRIBUTING.md](CONTRIBUTING.md).
