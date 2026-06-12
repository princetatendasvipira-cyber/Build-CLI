# Microsoft Events CLI `preview`

`msevents` is a terminal CLI for searching Microsoft flagship event session catalogs (Build, Ignite, AI Tour).

It fetches public session catalogs, builds a local search index, and returns filtered results — useful for agents, scripts, or quick lookups from the terminal.

## Requirements

This project requires Node.js 22 or later.

```bash
node --version
```

## Installation

### Option A: Run instantly with `npx` (no install)

```bash
npx -y @microsoft/events-cli sessions --query "Microsoft Foundry"
```

### Option B: Install globally

```bash
npm install -g @microsoft/events-cli
msevents sessions --query "Microsoft Foundry"
```

## Commands

```bash
msevents sessions --query "agent orchestration"
msevents sessions --tech "Microsoft Foundry"
msevents sessions --tech "Azure Cosmos DB" --type lab
msevents sessions --speaker "Scott Hanselman"
msevents sessions --tech "Microsoft Foundry" --speaker "Yina Arenas"
msevents sessions --event build-2025 --query "Foundry"
msevents session BRK155
msevents refresh
msevents refresh --event build-2026
msevents status
msevents portfolio ingest --source ./docs ./src
msevents portfolio query --query "requirements" --ext md
```

Available commands:

- `sessions` searches sessions across all cached events.
  - `--query <text>` keyword search across all fields (boosts title)
  - `--tech <name>` search by technology (matches product, tags, topic, languages)
  - `--speaker <name>` search by speaker name
  - `--type <type>` filter by session type (breakout, lab, demo, keynote)
  - `--event <id>` filter to a specific event (e.g., `build-2026`, `ignite-2025`)
  - `--limit <n>` max results (default: 10)
- `session <code>` looks up a specific session by code. Searches all cached events; disambiguates if the code appears in multiple events.
  - `--event <id>` scope to a specific event
- `refresh` checks for session catalog updates and updates the local cache.
  - `--event <id>` check a specific event only
  - `--force` bypass conditional revalidation and re-fetch unconditionally
- `status` shows what's cached and how fresh it is.
- `portfolio ingest` scans local files and writes a JSON catalog that can feed downstream ingestion/compression tooling.
  - `--source <path...>` one or more local files/directories to scan (required)
  - `--out <path>` output JSON path (default: `portfolio-catalog.json`)
  - `--chunk-bytes <n>` logical chunk size used to compute `chunkCount` (default: 4096)
  - `--max-file-size-mb <n>` skip files larger than this threshold in MB (default: 16)
  - `--include <glob...>` include only matching paths (example: `**/*.md`)
  - `--exclude <glob...>` exclude matching paths (example: `**/*.mp4`)
  - `--embed` generate embeddings for each catalog item
  - `--embedding-provider <provider>` embedding provider when `--embed` is set (`local` or `openai`, default: `local`)
  - `--embedding-model <name>` model name used by the provider (default: `text-embedding-3-large`)
  - `--json` print the generated catalog JSON to stdout
- `portfolio query` searches an existing portfolio catalog.
  - `--catalog <path>` catalog JSON path (default: `portfolio-catalog.json`)
  - `--query <text>` text query over item path and keywords
  - `--source <name>` filter by source
  - `--ext <extension>` filter by extension (`md`, `ts`, `json`)
  - `--limit <n>` max results (default: 10)
  - `--json` output structured JSON

The `sessions` and `session` commands output human-readable text by default. Pass `--json` to get structured JSON, which is useful for piping to agents or other tools:

```bash
msevents sessions --query "Foundry" --json | jq '.[].title'
msevents session BRK155 --json
msevents portfolio ingest --source ./skills --json
msevents portfolio ingest --source ./skills --include "**/*.md" --embed
msevents portfolio query --catalog ./portfolio-catalog.json --query "camera" --limit 5
```

For `--embedding-provider openai`, set `OPENAI_API_KEY` in your environment. Do not pass tokens on the command line or store them in scripts.

## Supported events

| Event | Event ID | Status |
|-------|----------|--------|
| Build 2026 | `build-2026` | Live |
| Ignite 2025 | `ignite-2025` | Live |
| Build 2025 | `build-2025` | Live |

Use `--event <id>` to filter to a single event. Without it, commands search across everything cached.

## Behavior

- **Auto-refresh**: search and lookup commands are cache-first. Missing caches are fetched automatically, and existing caches are revalidated only when their next check is due.
- **Revalidation**: due caches use conditional GET (ETag/Last-Modified). A 304 response avoids downloading the catalog body; network failures fall back to stale cache.
- **Network-friendly checks**: recent checks are skipped, stable catalogs are checked less often, and failed checks use backoff with jitter to avoid request spikes.
- **Disambiguation**: if a session code exists in multiple events, the CLI shows options.
- **Results**: 10 by default, `--limit` to override.

## Development

To build and test from source:

```bash
cd cli
npm install
npm run build
npm test
node dist/index.js --help
```
