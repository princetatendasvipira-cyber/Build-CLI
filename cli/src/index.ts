#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { refresh } from './commands/refresh.js';
import { sessions } from './commands/sessions.js';
import { session } from './commands/session.js';
import { status } from './commands/status.js';
import { ingestPortfolio, queryPortfolio } from './commands/portfolio.js';
import { validateEventId } from './commands/common.js';
import { KNOWN_EVENTS } from './config.js';

const knownIds = KNOWN_EVENTS.map((e) => e.id).join(', ');

function readPackageVersion(): string {
  const packageJson: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf-8'),
  );

  if (
    typeof packageJson !== 'object'
    || packageJson === null
    || !('version' in packageJson)
    || typeof packageJson.version !== 'string'
    || packageJson.version.length === 0
  ) {
    throw new Error('Expected package.json to define a string version');
  }

  return packageJson.version;
}

const program = new Command();

program
  .name('msevents')
  .description('Search Microsoft flagship event sessions (Build, Ignite)')
  .version(readPackageVersion())
  .addHelpText('after', `
Run "msevents status" to see available events and cache freshness.
Use --json on any command for structured output (recommended for scripts and agents).`);

program
  .command('refresh')
  .description('Check for session catalog updates')
  .option('--event <id>', `Check a specific event (known: ${knownIds})`)
  .option('--force', 'Bypass conditional revalidation and re-fetch', false)
  .addHelpText('after', `
Examples:
  $ msevents refresh
  $ msevents refresh --event build-2026
  $ msevents refresh --force`)
  .action(async (opts: { event?: string; force: boolean }) => {
    if (opts.event && !validateEventId(opts.event)) return;
    await refresh(opts.event, opts.force);
  });

const sessionsCmd = program
  .command('sessions')
  .description('Search sessions (requires at least one of: --query, --tech, or --speaker)')
  .option('--query <text>', 'Keyword search across title, description, and all fields')
  .option('--tech <name>', 'Search by technology (product, tags, topic, languages)')
  .option('--speaker <name>', 'Search by speaker name')
  .option('--type <type>', 'Filter by session type (e.g., breakout, lab, demo, keynote)')
  .option('--event <id>', `Filter to a specific event (known: ${knownIds})`)
  .option('--limit <n>', 'Max results (default: 10)', '10')
  .option('--json', 'Output as structured JSON (recommended for scripts and agents)', false)
  .addHelpText('after', `
Examples:
  $ msevents sessions --query "AI agents" --json
  $ msevents sessions --tech "Azure Cosmos DB" --limit 5
  $ msevents sessions --speaker "Scott Hanselman"
  $ msevents sessions --query "serverless" --event build-2026
  $ msevents status    # discover available event IDs`)
  .action(async (opts: {
    query?: string;
    tech?: string;
    speaker?: string;
    type?: string;
    event?: string;
    limit: string;
    json: boolean;
  }) => {
    if (!opts.query && !opts.tech && !opts.speaker) {
      console.error('Provide at least one of: --query, --tech, or --speaker');
      process.exitCode = 1;
      return;
    }
    if (opts.event && !validateEventId(opts.event)) return;
    await sessions({ ...opts, limit: parseInt(opts.limit, 10) });
  });

program
  .command('session <code>')
  .description('Get full details for a specific session by its code (e.g., BRK155, KEY01)')
  .option('--event <id>', `Scope to a specific event (known: ${knownIds})`)
  .option('--json', 'Output as structured JSON (recommended for scripts and agents)', false)
  .addHelpText('after', `
Examples:
  $ msevents session BRK155 --json
  $ msevents session KEY01 --event build-2026`)
  .action(async (code: string, opts: { event?: string; json: boolean }) => {
    if (opts.event && !validateEventId(opts.event)) return;
    await session(code, opts);
  });

program
  .command('status')
  .description('Show available events, cached session counts, and cache freshness')
  .option('--json', 'Output as structured JSON (recommended for scripts and agents)', false)
  .addHelpText('after', `
Examples:
  $ msevents status
  $ msevents status --json`)
  .action(async (opts: { json: boolean }) => {
    await status(opts);
  });

const portfolioCmd = program
  .command('portfolio')
  .description('Build a local file catalog for ingestion/compression pipelines');

portfolioCmd
  .command('ingest')
  .description('Scan local sources and generate a JSON portfolio catalog')
  .requiredOption('--source <path...>', 'One or more files/directories to scan')
  .option('--out <path>', 'Output catalog path', 'portfolio-catalog.json')
  .option('--chunk-bytes <n>', 'Logical chunk size for chunkCount', '4096')
  .option('--max-file-size-mb <n>', 'Skip files larger than this size in MB', '16')
  .option('--include <glob...>', 'Only include paths matching glob patterns (example: "**/*.md")')
  .option('--exclude <glob...>', 'Exclude paths matching glob patterns (example: "**/*.mp4")')
  .option('--embed', 'Generate embeddings for each catalog item', false)
  .option(
    '--embedding-provider <provider>',
    'Embedding provider when --embed is set (local|openai)',
    'local',
  )
  .option('--embedding-model <name>', 'Embedding model name (used by provider)', 'text-embedding-3-large')
  .option('--json', 'Print generated catalog JSON to stdout', false)
  .addHelpText('after', `
Examples:
  $ msevents portfolio ingest --source ./docs ./src
  $ msevents portfolio ingest --source ./ --out ./tmp/portfolio.json --max-file-size-mb 8
  $ msevents portfolio ingest --source ./skills --include "**/*.md" --json
  $ OPENAI_API_KEY=... msevents portfolio ingest --source ./skills --embed --embedding-provider openai`)
  .action(async (opts: {
    source: string[];
    out: string;
    chunkBytes: string;
    maxFileSizeMb: string;
    include?: string[];
    exclude?: string[];
    embed: boolean;
    embeddingProvider: 'local' | 'openai';
    embeddingModel: string;
    json: boolean;
  }) => {
    await ingestPortfolio(opts);
  });

portfolioCmd
  .command('query')
  .description('Search an existing portfolio catalog')
  .option('--catalog <path>', 'Path to portfolio catalog JSON', 'portfolio-catalog.json')
  .option('--query <text>', 'Text query over path/keywords')
  .option('--source <name>', 'Filter by source name')
  .option('--ext <extension>', 'Filter by extension (example: md, ts, json)')
  .option('--limit <n>', 'Max results (default: 10)', '10')
  .option('--json', 'Output as structured JSON', false)
  .addHelpText('after', `
Examples:
  $ msevents portfolio query --query "spec"
  $ msevents portfolio query --catalog ./tmp/portfolio.json --ext md --limit 5
  $ msevents portfolio query --source skills --json`)
  .action(async (opts: {
    catalog: string;
    query?: string;
    source?: string;
    ext?: string;
    limit: string;
    json: boolean;
  }) => {
    await queryPortfolio(opts);
  });

program.parse();
