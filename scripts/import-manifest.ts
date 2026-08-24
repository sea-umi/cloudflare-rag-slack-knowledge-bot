import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { mapWithConcurrency, withRetry } from '../src/lib/concurrency.js';
import { embedText } from '../src/lib/gemini.js';
import type { Env, ImportBatchPayload, ImportChunk } from '../src/types.js';

interface Manifest {
  documents: Array<{
    metadata: ImportBatchPayload['documents'][number]['metadata'];
    chunks: Omit<ImportChunk, 'embedding'>[];
  }>;
}

function getOption(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function getNumber(name: string, fallback: number): number {
  return Number(getOption(name, String(fallback)));
}

async function main(): Promise<void> {
  const manifestPath = path.resolve(getOption('--manifest', 'tmp/ingest-manifest.json'));
  const endpoint = getOption(
    '--endpoint',
    process.env.IMPORT_ENDPOINT ?? 'http://127.0.0.1:8787/admin/import',
  );
  const token = process.env.INGESTION_ADMIN_TOKEN;
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEYを設定してください');
  if (!token) throw new Error('INGESTION_ADMIN_TOKENを設定してください');

  const batchDocuments = getNumber('--batch-documents', 100);
  const concurrency = getNumber('--concurrency', 5);
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Manifest;
  const embeddingEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_EMBEDDING_MODEL: process.env.GEMINI_EMBEDDING_MODEL,
    GEMINI_EMBEDDING_DIMENSIONS: process.env.GEMINI_EMBEDDING_DIMENSIONS,
  } as Env;

  for (let start = 0; start < manifest.documents.length; start += batchDocuments) {
    const documentBatch = manifest.documents.slice(start, start + batchDocuments);
    const documents = [];
    for (const document of documentBatch) {
      const chunks = await mapWithConcurrency(
        document.chunks,
        async (chunk) => {
          const embedding = await withRetry(() =>
            embedText(embeddingEnv, chunk.content, 'RETRIEVAL_DOCUMENT'),
          );
          return { ...chunk, embedding };
        },
        concurrency,
      );
      documents.push({
        metadata: document.metadata,
        versionId: document.metadata.id + ':v1',
        versionNo: 1,
        chunks,
      });
      console.log(document.metadata.filename + ': ' + chunks.length + 'チャンクをEmbeddingしました');
    }

    const payload: ImportBatchPayload = {
      runId: 'run_' + Date.now() + '_' + start,
      documents,
    };
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const responseText = await response.text();
    if (!response.ok) {
      throw new Error('取込APIが失敗しました (' + response.status + '): ' + responseText);
    }
    console.log('取込完了: ' + responseText);
  }
}

await main();
