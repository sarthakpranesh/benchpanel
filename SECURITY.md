# Security Policy

## Supported versions

BenchPanel is at 1.x. Security fixes land on the latest `main` and the latest published image
tag.

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting:

https://github.com/sarthakpranesh/benchpanel/security/advisories/new

Do not open a public issue for an undisclosed vulnerability.

Include the affected version or image tag, reproduction steps, impact, and any suggested fix.
Reports are handled on a best-effort basis.

## Scope and trust model

BenchPanel is designed as a single-user, self-hosted tool.

- The HTTP server has no authentication and binds to `127.0.0.1` by default.
- HumanEval executes model-generated Python as the BenchPanel user. The child process has a
  temporary working directory, a stripped environment, and a timeout, but it is **not** a
  security sandbox.
- Generated UI and game artifacts are untrusted HTML. They are isolated in sandboxed iframes and
  served with a sandbox CSP.
- Provider API keys may live in `providers.json` or the local OpenCode auth store. Do not commit
  or share that file.

Do not expose BenchPanel to untrusted users without adding authentication, per-run isolation
(container or VM), rate limits, and TLS.

## Out of scope

- Findings that require running BenchPanel without authentication on an untrusted network
- Models executing harmful code by design
- Vulnerabilities in third-party inference servers or providers
- Issues that require access to the host user account already
