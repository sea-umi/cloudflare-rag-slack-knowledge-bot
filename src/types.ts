export type DepartmentId = 'strategy' | 'business' | 'it' | 'hr' | 'sales' | 'admin';
export type DepartmentName = '戦略' | '業務' | 'IT' | '人事' | '営業' | '管理';
export type Confidentiality = '公開' | '社内' | '機密' | '極秘';

export interface ParsedPage {
  pageNumber: number;
  text: string;
}

export interface DocumentMetadata {
  id: string;
  filename: string;
  departmentId: DepartmentId;
  departmentName: DepartmentName;
  clientName?: string;
  documentYear?: number;
  confidentiality: Confidentiality;
  sourcePath: string;
  sourceHash: string;
  mimeType: string;
  fileSize: number;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  sectionTitle: string;
  content: string;
  pageStart: number;
  pageEnd: number;
  chunkIndex: number;
  vectorId: string;
  metadata: {
    departmentId: DepartmentId;
    filename: string;
    sectionTitle: string;
    pageStart: number;
    pageEnd: number;
    status: 'active';
  };
}

export interface SearchHit {
  chunkId: string;
  documentId: string;
  filename: string;
  departmentId: DepartmentId;
  sectionTitle: string;
  content: string;
  pageStart: number;
  pageEnd: number;
  score: number;
}

export interface ImportChunk {
  id: string;
  documentId: string;
  sectionTitle: string;
  content: string;
  pageStart: number;
  pageEnd: number;
  chunkIndex: number;
  vectorId: string;
  embedding: number[];
  metadata: {
    departmentId: DepartmentId;
    filename: string;
    sectionTitle: string;
    pageStart: number;
    pageEnd: number;
    status: 'active';
  };
}

export interface ImportDocument {
  metadata: DocumentMetadata;
  versionId: string;
  versionNo: number;
  chunks: ImportChunk[];
}

export interface ImportBatchPayload {
  runId: string;
  documents: ImportDocument[];
}

export interface Env {
  KNOWLEDGE_DB: D1Database;
  KNOWLEDGE_INDEX: VectorizeIndex;
  GEMINI_API_KEY: string;
  GEMINI_EMBEDDING_MODEL?: string;
  GEMINI_GENERATION_MODEL?: string;
  GEMINI_EMBEDDING_DIMENSIONS?: string;
  SLACK_SIGNING_SECRET?: string;
  SLACK_BOT_TOKEN?: string;
  SLACK_THREAD_CONTEXT_ENABLED?: string;
  SLACK_PROGRESS_ENABLED?: string;
  INGESTION_ADMIN_TOKEN?: string;
}
