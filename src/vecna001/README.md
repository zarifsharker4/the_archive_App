# Vecna001 (parked)

Vecna001 is the remodeled **OpenUltron** source, kept as a side module of The
Archive. It is separate from the existing, working Vecna and does not share a
file with it.

## State

**PARKED / DORMANT.** Nothing in the app imports this folder. It is not mounted
in the UI and no user flow calls it. Do not change it until the next explicit
instruction.

## Source

- Repository: `github.com/zarifsharker4/Vecna001` (the OpenUltron codebase)
- The Python project is large and desktop-oriented. This module keeps its
  identity, tool surface and permission model, and re-implements the portable
  parts in TypeScript with the platform `fetch` only, so the same code is valid
  for an Android phone and a PC.

## Rename map (Ultron → Vecna)

| OpenUltron | Vecna001 |
| --- | --- |
| `src/ultron/...` | `src/vecna001/...` |
| `configs/ultron/config.toml` | `src/vecna001/config.ts` |
| `prompts/personas/ultron.md` | `src/vecna001/persona.ts` |
| `UltronConnector` / `ultron` CLI | `Vecna001Capabilities` / `askVecna001` |
| `ultron.connectors.gmail` (mail) | `Vecna001Host.mail` (permission-gated) |
| notes memory store | `Vecna001Host.notes` (permission-gated) |

## Files

- `config.ts` — identity, APInex transport, default API key, limits, permissions.
- `persona.ts` — the Vecna persona prompt.
- `capabilities.ts` — mail and notes hooks, each gated by an explicit grant.
- `client.ts` — one portable chat completion call with a timeout.
- `index.ts` — the barrel that a future mount point would import.

## API key

The default key is `VECNA001_DEFAULT_API_KEY` in `config.ts`. The Dungeon Master
can clear or restore it from **Master Controls → Vecna001 (parked)**. Clearing
it stores a cleared row server-side; the default value is not edited.
