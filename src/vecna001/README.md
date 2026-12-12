# Vecna001 (isolated test bench)

Vecna001 is the remodeled **OpenUltron** source, kept as a side module of The
Archive. It is separate from the existing, working Vecna and does not share a
file with it.

## State

**ISOLATED / TEST BENCH ONLY.** No user flow imports this folder and no member
page mounts it. The only caller is the Master Controls test bench
(`src/components/archive/Vecna001TestBench.tsx`), gated to the Dungeon Master.

The existing Vecna, the tier mapping (Standard → Demo-dog, Pro → Demogorgon,
Ultra → Vecna, Master Owner → Vecna) and the backup snapshot are untouched.

## Source

- Repository: `github.com/zarifsharker4/Vecna001` (the OpenUltron codebase).
- The Python project is large and desktop-oriented. This module keeps its
  identity, its full tool surface and its permission model, and re-implements
  the portable parts in TypeScript with the platform `fetch` only, so the same
  code is valid for an Android phone and a PC.

## Rename map (Ultron → Vecna)

| OpenUltron | Vecna001 |
| --- | --- |
| `src/ultron/...` | `src/vecna001/...` |
| `configs/ultron/config.toml` | `src/vecna001/config.ts` |
| `prompts/personas/ultron.md` | `src/vecna001/persona.ts` |
| `@ToolRegistry.register("...")` in `src/ultron/tools/*.py` | `src/vecna001/tools.ts` |
| `ultron.connectors.gmail` (mail) | `Vecna001Host.mail` (permission-gated) |
| notes memory store | `Vecna001Host.notes` (permission-gated) |

## Files

- `config.ts` — identity, APInex transport, default API key, the OpenRouter test
  key pool, limits, scopes and the permission helpers.
- `persona.ts` — the Vecna persona prompt.
- `tools.ts` — every tool from the source repository, with the scope that gates
  it.
- `capabilities.ts` — mail and notes hooks, the permission error types, the
  deterministic simulated output per tool and the gated runner.
- `client.ts` — the portable chat call, plus the pooled call with automatic
  fallback between test keys.
- `index.ts` — the barrel the test bench imports.

## Permission model

Ten scopes: `mail`, `notes`, `files`, `browser`, `system`, `network`,
`knowledge`, `media`, `agents`, `automation`. All start off. A grant is stored
server-side and checked in the `runTest` action, so a revoked scope blocks the
very next run. Without the grant, nothing runs and the bench shows a
permission-required state.

## Running a capability

- `llm` (chat completion) makes a real OpenRouter call through the managed key
  pool. Keys are tried in order; the result names the key that answered and the
  attempts that failed.
- Every other capability returns labelled simulated output (`simulated: true`).
  The bench never touches a real shell, file system, inbox or channel just to
  prove the contract.

## API keys

- APInex default: `VECNA001_DEFAULT_API_KEY` in `config.ts`. The Dungeon Master
  can clear or restore it from **Master Controls → API Handler → Vecna001**.
- OpenRouter test pool: `VECNA001_TEST_KEYS` in `config.ts`. The Dungeon Master
  can disable, remove or restore keys from **Master Controls → Vecna001 test
  bench**. Values never leave the server; the bench shows a masked hint only.
