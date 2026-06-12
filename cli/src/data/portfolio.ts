import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { PortfolioCatalog, PortfolioItem, PortfolioQueryResult } from '../contracts.js';

const EXCLUDED_DIRS = new Set(['.git', 'node_modules', 'dist']);

const LOCAL_EMBEDDING_DIM = 32;

function toKeywords(pathValue: string): string[] {
  return Array.from(
    new Set(
      pathValue
        .toLowerCase()
        .split(/[^a-z0-9]+/g)
        .filter((part) => part.length > 2),
    ),
  ).slice(0, 20);
}

function normalizePath(pathValue: string): string {
  return pathValue.replaceAll('\\', '/');
}

function globToRegExp(pattern: string): RegExp {
  const normalized = normalizePath(pattern);
  let re = '^';

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    const next = normalized[i + 1];

    if (ch === '*') {
      if (next === '*') {
        re += '.*';
        i += 1;
      } else {
        re += '[^/]*';
      }
      continue;
    }

    if (ch === '?') {
      re += '.';
      continue;
    }

    if (/[-/\\^$+?.()|[\]{}]/.test(ch)) {
      re += `\\${ch}`;
      continue;
    }

    re += ch;
  }

  re += '$';
  return new RegExp(re, 'i');
}

function includesByPattern(pathValue: string, patterns: string[]): boolean {
  if (patterns.length === 0) return true;
  return patterns.some((pattern) => globToRegExp(pattern).test(pathValue));
}

function excludesByPattern(pathValue: string, patterns: string[]): boolean {
  if (patterns.length === 0) return false;
  return patterns.some((pattern) => globToRegExp(pattern).test(pathValue));
}

function localEmbedding(text: string): number[] {
  const vector = new Array<number>(LOCAL_EMBEDDING_DIM).fill(0);

  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    const idx = i % LOCAL_EMBEDDING_DIM;
    vector[idx] = (vector[idx] ?? 0) + ((code % 31) - 15);
  }

  const magnitude = Math.sqrt(vector.reduce((acc, value) => acc + (value * value), 0));
  if (magnitude === 0) return vector;
  return vector.map((value) => Number((value / magnitude).toFixed(6)));
}

async function openAIEmbedding(input: string, model: string): Promise<number[]> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is required when using --embedding-provider openai');
  }

  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      input,
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI embedding request failed (${response.status})`);
  }

  const body = await response.json() as {
    data?: Array<{ embedding?: number[] }>;
  };

  const embedding = body.data?.[0]?.embedding;
  if (!embedding || embedding.length === 0) {
    throw new Error('OpenAI embedding response did not contain a vector');
  }

  return embedding;
}

async function buildEmbedding(
  provider: 'none' | 'local' | 'openai',
  model: string,
  text: string,
): Promise<number[] | undefined> {
  if (provider === 'none') return undefined;
  if (provider === 'local') return localEmbedding(text);
  return openAIEmbedding(text, model);
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  const stream = createReadStream(filePath);

  return new Promise((resolveHash, rejectHash) => {
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolveHash(hash.digest('hex')));
    stream.on('error', rejectHash);
  });
}

async function* walkFiles(entryPath: string): AsyncGenerator<string> {
  const fileStat = await stat(entryPath);
  if (fileStat.isFile()) {
    yield entryPath;
    return;
  }

  if (!fileStat.isDirectory()) {
    return;
  }

  const entries = await readdir(entryPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && EXCLUDED_DIRS.has(entry.name)) {
      continue;
    }

    const fullPath = resolve(entryPath, entry.name);
    if (entry.isFile()) {
      yield fullPath;
      continue;
    }

    if (entry.isDirectory()) {
      yield* walkFiles(fullPath);
    }
  }
}

export interface BuildPortfolioOptions {
  sources: string[];
  chunkBytes: number;
  maxFileSizeBytes: number;
  includePatterns?: string[];
  excludePatterns?: string[];
  embeddingProvider?: 'none' | 'local' | 'openai';
  embeddingModel?: string;
  workspace?: string;
}

export async function buildPortfolioCatalog(
  opts: BuildPortfolioOptions,
): Promise<PortfolioCatalog> {
  const workspace = resolve(opts.workspace ?? process.cwd());
  const sourceRoots = opts.sources.map((source) => resolve(workspace, source));
  const includePatterns = opts.includePatterns ?? [];
  const excludePatterns = opts.excludePatterns ?? [];
  const embeddingProvider = opts.embeddingProvider ?? 'none';
  const embeddingModel = opts.embeddingModel ?? 'text-embedding-3-large';
  const items: PortfolioItem[] = [];

  let filesSkipped = 0;
  let totalBytes = 0;

  for (const sourceRoot of sourceRoots) {
    try {
      for await (const filePath of walkFiles(sourceRoot)) {
        const fileStat = await stat(filePath);

        if (fileStat.size > opts.maxFileSizeBytes) {
          filesSkipped += 1;
          continue;
        }

        const relPath = normalizePath(relative(workspace, filePath));
        if (!includesByPattern(relPath, includePatterns) || excludesByPattern(relPath, excludePatterns)) {
          filesSkipped += 1;
          continue;
        }

        const ext = extname(filePath).slice(1).toLowerCase();
        const sourceName = basename(sourceRoot) || sourceRoot;
        const keywords = toKeywords(relPath);

        totalBytes += fileStat.size;

        items.push({
          source: sourceName,
          path: relPath,
          extension: ext,
          sizeBytes: fileStat.size,
          modifiedAt: fileStat.mtime.toISOString(),
          sha256: await sha256File(filePath),
          chunkCount: Math.max(1, Math.ceil(fileStat.size / opts.chunkBytes)),
          keywords,
          embedding: await buildEmbedding(
            embeddingProvider,
            embeddingModel,
            `${relPath} ${keywords.join(' ')}`,
          ),
        });
      }
    } catch {
      filesSkipped += 1;
    }
  }

  items.sort((a, b) => a.path.localeCompare(b.path));

  return {
    generatedAt: new Date().toISOString(),
    workspace,
    chunkBytes: opts.chunkBytes,
    maxFileSizeBytes: opts.maxFileSizeBytes,
    sources: opts.sources,
    embeddingProvider,
    embeddingModel,
    stats: {
      filesIndexed: items.length,
      filesSkipped,
      totalBytes,
    },
    items,
  };
}

export async function writePortfolioCatalog(outputPath: string, catalog: PortfolioCatalog): Promise<void> {
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf-8');
}

export async function readPortfolioCatalog(catalogPath: string): Promise<PortfolioCatalog> {
  const content = await readFile(catalogPath, 'utf-8');
  const parsed = JSON.parse(content) as unknown;

  if (
    typeof parsed !== 'object'
    || parsed === null
    || !('items' in parsed)
    || !Array.isArray(parsed.items)
  ) {
    throw new Error('Invalid portfolio catalog format');
  }

  return parsed as PortfolioCatalog;
}

export interface QueryPortfolioOptions {
  query?: string;
  source?: string;
  extension?: string;
  limit: number;
}

export function queryPortfolioCatalog(
  catalog: PortfolioCatalog,
  opts: QueryPortfolioOptions,
): PortfolioQueryResult[] {
  const query = opts.query?.toLowerCase().trim();
  const sourceFilter = opts.source?.toLowerCase().trim();
  const extensionFilter = opts.extension?.toLowerCase().replace('.', '').trim();

  const results: PortfolioQueryResult[] = [];

  for (const item of catalog.items) {
    if (sourceFilter && item.source.toLowerCase() !== sourceFilter) continue;
    if (extensionFilter && item.extension.toLowerCase() !== extensionFilter) continue;

    const haystack = `${item.path} ${item.keywords.join(' ')}`.toLowerCase();
    let score = 1;

    if (query) {
      if (!haystack.includes(query)) continue;
      score = 5;
      if (item.path.toLowerCase().includes(query)) score += 3;
      if (item.keywords.some((keyword) => keyword.includes(query))) score += 2;
    }

    results.push({ item, score });
  }

  return results
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.item.path.localeCompare(b.item.path);
    })
    .slice(0, Math.max(1, opts.limit));
}
