import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ParsedPage } from '../types.js';

// pdf-parse v1 has no stable bundled TypeScript declaration.
// @ts-expect-error package is consumed through its documented default export.
import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';

export async function parsePdf(filePath: string): Promise<ParsedPage[]> {
  const buffer = await readFile(filePath);
  const result = await pdfParse(buffer);
  const pageTexts = result.text.split('\f');
  return pageTexts
    .map((text: string, index: number) => ({
      pageNumber: index + 1,
      text: text.trim(),
    }))
    .filter((page: ParsedPage) => page.text.length > 0);
}

export async function parseDocx(filePath: string): Promise<ParsedPage[]> {
  const result = await mammoth.extractRawText({ path: filePath });
  return [{ pageNumber: 1, text: result.value.trim() }];
}

export async function parseDocument(filePath: string): Promise<ParsedPage[]> {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === '.pdf') return parsePdf(filePath);
  if (extension === '.docx') return parseDocx(filePath);
  throw new Error('対応していない拡張子です: ' + extension);
}
