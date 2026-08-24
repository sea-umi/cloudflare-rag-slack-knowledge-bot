import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createDocumentChunks } from '../src/lib/chunking.js';
import { parseDocument } from '../src/ingest/parsers.js';
import type { DepartmentId, DepartmentName, DocumentMetadata } from '../src/types.js';

const departmentByKeyword: Array<[string, DepartmentId, DepartmentName]> = [
  ['strategy', 'strategy', '戦略'],
  ['hr-', 'hr', '人事'],
  ['it-', 'it', 'IT'],
  ['sales-', 'sales', '営業'],
];

function getOption(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function inferDepartment(filename: string): [DepartmentId, DepartmentName] {
  const lower = filename.toLowerCase();
  const found = departmentByKeyword.find(([keyword]) => lower.includes(keyword));
  if (!found) throw new Error('部署をファイル名から判定できません: ' + filename);
  return [found[1], found[2]];
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const result: string[] = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.wrangler' || entry.name === 'tmp') continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...(await listFiles(fullPath)));
    else if (['.pdf', '.docx'].includes(path.extname(entry.name).toLowerCase())) result.push(fullPath);
  }
  return result;
}

async function main(): Promise<void> {
  const input = path.resolve(getOption('--input', '.'));
  const output = path.resolve(getOption('--output', 'tmp/ingest-manifest.json'));
  const files = await listFiles(input);
  const documents = [];
  for (const filePath of files) {
    const filename = path.basename(filePath);
    const [departmentId, departmentName] = inferDepartment(filename);
    const buffer = await readFile(filePath);
    const sourceHash = createHash('sha256').update(buffer).digest('hex');
    const metadata: DocumentMetadata = {
      id: 'doc_' + sourceHash.slice(0, 16),
      filename,
      departmentId,
      departmentName,
      confidentiality: '社内',
      sourcePath: path.relative(input, filePath),
      sourceHash,
      mimeType:
        path.extname(filePath).toLowerCase() === '.pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileSize: buffer.byteLength,
    };
    const pages = await parseDocument(filePath);
    const chunks = createDocumentChunks(metadata, pages);
    documents.push({ metadata, pageCount: pages.length, chunks });
    console.log(filename + ': ' + pages.length + 'ページ, ' + chunks.length + 'チャンク');
  }
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(
    output,
    JSON.stringify({ generatedAt: new Date().toISOString(), documents }, null, 2),
    'utf8',
  );
  console.log('manifest: ' + output);
  console.log('このdry-runではGemini・D1・Vectorizeへ接続していません。');
}

await main();
