import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPortfolioCatalog,
  queryPortfolioCatalog,
} from '../src/data/portfolio.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map(async (dir) => rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe('buildPortfolioCatalog', () => {
  it('indexes files and computes chunk counts', async () => {
    const root = await mkdtemp(join(tmpdir(), 'portfolio-test-'));
    tempDirs.push(root);

    const docsDir = join(root, 'docs');
    await mkdir(docsDir, { recursive: true });
    await writeFile(join(docsDir, 'notes.txt'), 'hello world', 'utf-8');
    await writeFile(join(docsDir, 'plan.md'), 'alpha beta gamma', 'utf-8');

    const catalog = await buildPortfolioCatalog({
      workspace: root,
      sources: ['./docs'],
      chunkBytes: 5,
      maxFileSizeBytes: 1024,
    });

    expect(catalog.stats.filesIndexed).toBe(2);
    expect(catalog.stats.filesSkipped).toBe(0);
    expect(catalog.items.map((item) => item.path)).toEqual(['docs/notes.txt', 'docs/plan.md']);
    expect(catalog.items[0]?.chunkCount).toBe(3);
    expect(catalog.items[1]?.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('skips files larger than maxFileSizeBytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'portfolio-test-'));
    tempDirs.push(root);

    const sourceDir = join(root, 'source');
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, 'large.bin'), Buffer.alloc(2048));

    const catalog = await buildPortfolioCatalog({
      workspace: root,
      sources: ['./source'],
      chunkBytes: 256,
      maxFileSizeBytes: 1024,
    });

    expect(catalog.stats.filesIndexed).toBe(0);
    expect(catalog.stats.filesSkipped).toBe(1);
  });

  it('supports include and exclude glob filtering', async () => {
    const root = await mkdtemp(join(tmpdir(), 'portfolio-test-'));
    tempDirs.push(root);

    const sourceDir = join(root, 'source');
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, 'readme.md'), '# docs', 'utf-8');
    await writeFile(join(sourceDir, 'data.json'), '{"k":1}', 'utf-8');

    const catalog = await buildPortfolioCatalog({
      workspace: root,
      sources: ['./source'],
      chunkBytes: 256,
      maxFileSizeBytes: 1024,
      includePatterns: ['**/*.md', '**/*.json'],
      excludePatterns: ['**/*.json'],
    });

    expect(catalog.stats.filesIndexed).toBe(1);
    expect(catalog.items[0]?.path).toBe('source/readme.md');
  });

  it('generates local embeddings when requested', async () => {
    const root = await mkdtemp(join(tmpdir(), 'portfolio-test-'));
    tempDirs.push(root);

    const sourceDir = join(root, 'source');
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, 'doc.txt'), 'hello', 'utf-8');

    const catalog = await buildPortfolioCatalog({
      workspace: root,
      sources: ['./source'],
      chunkBytes: 256,
      maxFileSizeBytes: 1024,
      embeddingProvider: 'local',
    });

    expect(catalog.items[0]?.embedding).toBeDefined();
    expect(catalog.items[0]?.embedding?.length).toBe(32);
  });
});

describe('queryPortfolioCatalog', () => {
  it('returns ranked results and respects filters', async () => {
    const root = await mkdtemp(join(tmpdir(), 'portfolio-test-'));
    tempDirs.push(root);

    const sourceDir = join(root, 'source');
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, 'camera-spec.md'), 'spec text', 'utf-8');
    await writeFile(join(sourceDir, 'build-notes.txt'), 'notes text', 'utf-8');

    const catalog = await buildPortfolioCatalog({
      workspace: root,
      sources: ['./source'],
      chunkBytes: 256,
      maxFileSizeBytes: 1024,
    });

    const matches = queryPortfolioCatalog(catalog, {
      query: 'spec',
      extension: 'md',
      limit: 10,
    });

    expect(matches.length).toBe(1);
    expect(matches[0]?.item.path).toBe('source/camera-spec.md');
  });
});
