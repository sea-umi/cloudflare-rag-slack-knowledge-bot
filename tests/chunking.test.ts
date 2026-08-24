import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocumentChunks, splitIntoSections } from '../src/lib/chunking.js';
import type { DocumentMetadata, ParsedPage } from '../src/types.js';

const pages: ParsedPage[] = [
  {
    pageNumber: 1,
    text: '# 現状の課題\n窓口業務に時間がかかっています。\n\n# ROI試算\n年間1.2億円の削減を見込みます。',
  },
];

const metadata: DocumentMetadata = {
  id: 'doc_test',
  filename: 'sample.pdf',
  departmentId: 'strategy',
  departmentName: '戦略',
  confidentiality: '社内',
  sourcePath: 'sample.pdf',
  sourceHash: 'hash',
  mimeType: 'application/pdf',
  fileSize: 100,
};

test('見出し単位でセクションを分割できる', () => {
  const sections = splitIntoSections(pages);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].title, '現状の課題');
  assert.equal(sections[1].title, 'ROI試算');
});

test('チャンクに部署と出典メタデータを付与できる', () => {
  const chunks = createDocumentChunks(metadata, pages);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[1].metadata.departmentId, 'strategy');
  assert.equal(chunks[1].pageStart, 1);
  assert.match(chunks[1].content, /1.2億円/);
});
