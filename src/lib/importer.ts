import type { Env, ImportBatchPayload, ImportDocument } from '../types.js';

function now(): string {
  return new Date().toISOString();
}

export async function importBatch(env: Env, payload: ImportBatchPayload): Promise<{
  importedDocuments: number;
  importedChunks: number;
}> {
  let importedChunks = 0;
  const initialStatements: D1PreparedStatement[] = [];

  for (const item of payload.documents) {
    initialStatements.push(
      env.KNOWLEDGE_DB
        .prepare(
          'INSERT INTO documents ' +
            '(id, source_type, source_key, filename, mime_type, file_size, file_hash, department_id, client_name, document_year, confidentiality, source_url, status, created_at, updated_at) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
            'ON CONFLICT(id) DO UPDATE SET file_hash = excluded.file_hash, updated_at = excluded.updated_at',
        )
        .bind(
          item.metadata.id,
          'local',
          'local:' + item.metadata.sourcePath,
          item.metadata.filename,
          item.metadata.mimeType,
          item.metadata.fileSize,
          item.metadata.sourceHash,
          item.metadata.departmentId,
          item.metadata.clientName ?? null,
          item.metadata.documentYear ?? null,
          item.metadata.confidentiality,
          null,
          'processing',
          now(),
          now(),
        ),
    );
    initialStatements.push(
      env.KNOWLEDGE_DB
        .prepare(
          'INSERT INTO document_versions ' +
            '(id, document_id, version_no, file_hash, parser_name, parser_version, embedding_model, embedding_dimensions, status) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)' +
            ' ON CONFLICT(id) DO UPDATE SET status = excluded.status',
        )
        .bind(
          item.versionId,
          item.metadata.id,
          item.versionNo,
          item.metadata.sourceHash,
          'case7-node-parser',
          '0.1.0',
          env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-001',
          Number(env.GEMINI_EMBEDDING_DIMENSIONS ?? 768),
          'processing',
        ),
    );
    for (const chunk of item.chunks) {
      initialStatements.push(
        env.KNOWLEDGE_DB
          .prepare(
            'INSERT INTO document_chunks ' +
              '(id, version_id, chunk_index, section_title, content, content_hash, page_start, page_end, vector_id, status, metadata_json) ' +
              'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
              'ON CONFLICT(id) DO UPDATE SET content = excluded.content, status = excluded.status',
          )
          .bind(
            chunk.id,
            item.versionId,
            chunk.chunkIndex,
            chunk.sectionTitle,
            chunk.content,
            chunk.id,
            chunk.pageStart,
            chunk.pageEnd,
            chunk.vectorId,
            'pending',
            JSON.stringify(chunk.metadata),
          ),
      );
    }
  }
  if (initialStatements.length > 0) await env.KNOWLEDGE_DB.batch(initialStatements);

  const vectors = payload.documents.flatMap((item) =>
    item.chunks.map((chunk) => ({
      id: chunk.vectorId,
      values: chunk.embedding,
      metadata: {
        department_id: chunk.metadata.departmentId,
        filename: chunk.metadata.filename,
        section_title: chunk.metadata.sectionTitle,
        page_start: chunk.metadata.pageStart,
        page_end: chunk.metadata.pageEnd,
        status: 'active',
      },
    })),
  );
  if (vectors.length > 0) {
    await env.KNOWLEDGE_INDEX.upsert(vectors);
    importedChunks = vectors.length;
  }

  const finalizeStatements: D1PreparedStatement[] = [];
  for (const item of payload.documents) {
    for (const chunk of item.chunks) {
      finalizeStatements.push(
        env.KNOWLEDGE_DB
          .prepare('UPDATE document_chunks SET status = ? WHERE id = ?')
          .bind('indexed', chunk.id),
      );
    }
    finalizeStatements.push(
      env.KNOWLEDGE_DB
        .prepare(
          'UPDATE document_versions SET status = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?',
        )
        .bind('completed', item.versionId),
    );
    finalizeStatements.push(
      env.KNOWLEDGE_DB
        .prepare(
          'UPDATE documents SET status = ?, current_version_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        )
        .bind('active', item.versionId, item.metadata.id),
    );
  }
  if (finalizeStatements.length > 0) await env.KNOWLEDGE_DB.batch(finalizeStatements);
  return { importedDocuments: payload.documents.length, importedChunks };
}

export function validateImportPayload(payload: ImportBatchPayload): string[] {
  const errors: string[] = [];
  if (!payload.runId) errors.push('runIdが必要です');
  if (!Array.isArray(payload.documents) || payload.documents.length === 0) {
    errors.push('documentsが必要です');
  }
  for (const item of payload.documents ?? []) {
    if (!item.versionId || !item.metadata?.id) errors.push('文書IDまたは版IDがありません');
    for (const chunk of item.chunks ?? []) {
      if (!chunk.vectorId || !Array.isArray(chunk.embedding) || chunk.embedding.length === 0) {
        errors.push('Embeddingがないチャンクがあります');
      }
    }
  }
  return errors;
}
