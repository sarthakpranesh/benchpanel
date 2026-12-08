# BenchPanel

**Find out what your local models can actually do.**

BenchPanel is a self-hosted benchmark board for local and self-hosted LLMs. Point it at any
OpenAI-compatible inference server, sync your model list, and get one ranked board showing
coding ability, tool use, memory, UI generation, game generation, and raw speed.

No BenchPanel account. No dashboard subscription. Results stay on your machine.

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

- **Docker + Docker Compose** (recommended)
- An **OpenAI-compatible inference server** with `/v1/models` and `/v1/chat/completions`
- For running from source: **Node.js 20.11+** and **Python 3**

The published image already includes Node and Python. BenchPanel has **zero runtime npm
dependencies**.

## Quick start with Docker Compose

Create a directory and two files.

```bash
mkdir benchpanel
cd benchpanel
```

`providers.json` — point this at Ollama Cloud:

```json
{
  "active": "ollama-cloud",
  "providers": {
    "ollama-cloud": {
      "label": "Ollama Cloud",
      "baseUrl": "https://ollama.com/v1",
      "apiKeyEnv": "OLLAMA_API_KEY"
    }
  }
}
```

`compose.yaml`:

```yaml
services:
  benchpanel:
    image: sarthakpranesh/benchpanel:latest
    ports:
      - "4173:4173"
    environment:
      OLLAMA_API_KEY: "your-ollama-cloud-key"
    volumes:
      - ./providers.json:/app/providers.json:ro
      - ./data:/data
```

Replace `your-ollama-cloud-key` with your key, then start it:

```bash
docker compose up -d
```

Open **http://127.0.0.1:4173**.

The Compose snippet above is the minimal Ollama Cloud setup. For the full Compose file — explicit
server settings, local-only port binding, host mapping, local data directory, and restart policy —
see [`compose.yaml`](compose.yaml).

The stack:

- pulls `sarthakpranesh/benchpanel:latest`
- publishes port `4173` on all interfaces
- mounts `./providers.json` read-only
- writes results to `./data`
- sets `OLLAMA_API_KEY` in the Compose environment

The full `compose.yaml` binds the port to `127.0.0.1` by default and reads `OLLAMA_API_KEY` from
your shell. Use that if you only need local access.

### Configure your inference server

Change `baseUrl` in `providers.json` to match your server. From inside the container,
`localhost` means the container itself, so use `host.docker.internal`.

- Ollama Cloud: `https://ollama.com/v1` (set `OLLAMA_API_KEY`)
- Local Ollama: `http://host.docker.internal:11434/v1`
- LocalAI: `http://host.docker.internal:8080/v1`
- Any other OpenAI-compatible server: use its host address and `/v1` root

The minimal compose file targets Ollama Cloud. To use a local server from Docker on Linux, add
this to the service:

```yaml
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

If you point BenchPanel at a local inference server, it must listen on `0.0.0.0` (or the Docker
bridge), not only `127.0.0.1`. For Ollama, for example:

```bash
OLLAMA_HOST=0.0.0.0:11434 ollama serve
```

If your server needs a key, add either:

```json
"apiKey": "your-key"
```

or point at an environment variable:

```json
"apiKeyEnv": "LOCALAI_API_KEY"
```

`providers.json` may contain real keys, so never commit it. You can keep several providers in
the file and change `active` to switch.

For Docker, prefer `apiKey` or `apiKeyEnv`; the OpenCode auth-store fallback reads the
container's home directory, not your host's, unless you mount that file yourself.

### Manage the stack

```bash
docker compose logs -f          # follow logs
docker compose pull             # fetch a newer image
docker compose up -d            # restart with the new image
docker compose down             # stop, keep results
```

Both samples keep results in `./data`; delete that directory to reset.

To pin a release, change the image tag in `compose.yaml`, or use the version variable in the full
file:

```bash
BENCHPANEL_VERSION=0.0.2 docker compose up -d
```

### Run from source

From a source checkout, for development:

```bash
cp providers.example.json providers.json
cp .env.example .env
npm start
```

With a source run, use `localhost` in `providers.json` (for example
`http://localhost:11434/v1`). `npm start` needs Node 20.11+ and Python 3.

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

## Server settings

These apply to source runs; the full `compose.yaml` sets the same values explicitly for Docker.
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
