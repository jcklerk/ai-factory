# AI Factory — Hermes Multi-Agent Software Factory

A local-first, Dockerized multi-agent software factory with human checkpoints, specialty builders, Hindsight agent memory, and optional GitHub Issue Board sync.

## Architecture

- **Frontend (`apps/web`)**: React 19 + Vite + TanStack Router (file-based) + TanStack Query + shadcn/ui + `@ui-sdk/react` (`ui-sdk.dev`)
- **Backend (`apps/api`)**: Bun 1.5.0 + Hono + Drizzle ORM + SQLite (`bun:sqlite`) + SSE live updates
- **Agent Execution**: Ephemeral **Hermes** Docker containers (`docker/hermes-runner.Dockerfile`) spawned per task run against isolated git worktrees, with **isolated credentials** configured in the web dashboard
- **Agent Memory**: **Hindsight** (`hindsight.ai`) container with per-project memory banks (`retain` / `recall` / `reflect`)
- **Local AI Passthrough**: Connects to host LLM servers (Glimmer, Ollama, LM Studio, vLLM) via `host.docker.internal`

## Multi-Step Agent Flow

1. **Ingest Agent (Interactive)**: Human ↔ Ingest chat turns ideas or major changes into structured tasks with assigned builder specialties.
2. **Validation Agent**: Checks work against acceptance criteria.
3. **Specialty Builder Agents**: Routed by task specialty (`frontend`, `backend`, `ios`, `android`, `fullstack`, or custom) in isolated git worktrees.
4. **QA Agent**: Reviews code quality, edge cases, types, and tests.
5. **Security Agent**: Audits diffs for vulnerabilities, injection, auth flaws, and secrets.
   - Code issues in Validation / QA / Security automatically return to the Builder with review comments (up to `maxBuilderLoops`).
   - Non-code/ambiguous issues or exceeded retry loops escalate to **Human Review**.
6. **Human Review Checkpoint**: Inspect diffs, agent verdicts, and review thread. Approve or send back.
7. **Integration Agent**: Runs after human approval to check merge readiness and merge into the default branch.

## Quick Start (Docker)

```bash
cp .env.example .env
# Build the ephemeral Hermes runner image
docker compose --profile runner build hermes-runner
# Start API, Web Dashboard, and Hindsight
docker compose up --build -d
```

- Web Dashboard: http://localhost:5173
- API Health: http://localhost:3001/api/health
- Hindsight UI: http://localhost:9999

## Local Development (without Docker)

```bash
bun install
bun run dev:api   # http://localhost:3001
bun run dev:web   # http://localhost:5173
```
