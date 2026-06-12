import { resolve } from 'node:path';
import {
  buildPortfolioCatalog,
  queryPortfolioCatalog,
  readPortfolioCatalog,
  writePortfolioCatalog,
} from '../data/portfolio.js';

export interface PortfolioIngestOptions {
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
}

export interface PortfolioQueryOptions {
  catalog: string;
  query?: string;
  source?: string;
  ext?: string;
  limit: string;
  json: boolean;
}

export async function ingestPortfolio(opts: PortfolioIngestOptions): Promise<void> {
  if (!opts.source || opts.source.length === 0) {
    console.error('Provide at least one --source path');
    process.exitCode = 1;
    return;
  }

  const chunkBytes = Number.parseInt(opts.chunkBytes, 10);
  const maxFileSizeMb = Number.parseInt(opts.maxFileSizeMb, 10);

  if (!Number.isFinite(chunkBytes) || chunkBytes <= 0) {
    console.error('--chunk-bytes must be a positive integer');
    process.exitCode = 1;
    return;
  }

  if (!Number.isFinite(maxFileSizeMb) || maxFileSizeMb <= 0) {
    console.error('--max-file-size-mb must be a positive integer');
    process.exitCode = 1;
    return;
  }

  const catalog = await buildPortfolioCatalog({
    sources: opts.source,
    chunkBytes,
    maxFileSizeBytes: maxFileSizeMb * 1024 * 1024,
    includePatterns: opts.include,
    excludePatterns: opts.exclude,
    embeddingProvider: opts.embed ? opts.embeddingProvider : 'none',
    embeddingModel: opts.embeddingModel,
  });

  const outPath = resolve(process.cwd(), opts.out);
  await writePortfolioCatalog(outPath, catalog);

  if (opts.json) {
    console.log(JSON.stringify(catalog, null, 2));
    return;
  }

  console.log(`Catalog written to ${outPath}`);
  console.log(`Indexed ${catalog.stats.filesIndexed} file(s); skipped ${catalog.stats.filesSkipped}; total bytes ${catalog.stats.totalBytes}`);
}

export async function queryPortfolio(opts: PortfolioQueryOptions): Promise<void> {
  const limit = Number.parseInt(opts.limit, 10);
  if (!Number.isFinite(limit) || limit <= 0) {
    console.error('--limit must be a positive integer');
    process.exitCode = 1;
    return;
  }

  const catalog = await readPortfolioCatalog(resolve(process.cwd(), opts.catalog));
  const results = queryPortfolioCatalog(catalog, {
    query: opts.query,
    source: opts.source,
    extension: opts.ext,
    limit,
  });

  if (opts.json) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  if (results.length === 0) {
    console.log('No portfolio items matched.');
    return;
  }

  console.log(`Found ${results.length} portfolio item(s):`);
  for (const result of results) {
    console.log(`- [${result.item.source}] ${result.item.path} (${result.item.sizeBytes} bytes, score=${result.score})`);
  }
}
