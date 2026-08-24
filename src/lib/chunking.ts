import type { DocumentChunk, DocumentMetadata, ParsedPage } from '../types.js';

const DEFAULT_MAX_CHARACTERS = 2400;

interface Section {
  title: string;
  text: string;
  pageStart: number;
  pageEnd: number;
}

function looksLikeHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 120) return false;
  return /^(?:#{1,6}\s+|\d+(?:\.\d+)*[.)]?\s+|[①-⑳]\s*|【[^】]+】)/.test(trimmed);
}

function splitLongSection(section: Section, maxCharacters: number): Section[] {
  if (section.text.length <= maxCharacters) return [section];

  const result: Section[] = [];
  let start = 0;
  let part = 1;
  while (start < section.text.length) {
    const targetEnd = Math.min(start + maxCharacters, section.text.length);
    let end = targetEnd;
    if (targetEnd < section.text.length) {
      const paragraphBreak = section.text.lastIndexOf('\n', targetEnd);
      if (paragraphBreak > start + Math.floor(maxCharacters * 0.6)) end = paragraphBreak;
    }
    const text = section.text.slice(start, end).trim();
    if (text) {
      result.push({
        ...section,
        title: section.title + '（' + part + '）',
        text,
      });
      part += 1;
    }
    start = end;
  }
  return result;
}

export function splitIntoSections(pages: ParsedPage[]): Section[] {
  const sections: Section[] = [];
  let current: Section | undefined;

  for (const page of pages) {
    const lines = page.text.replace(/\r/g, '').split('\n');
    for (const line of lines) {
      if (looksLikeHeading(line)) {
        if (current?.text.trim()) sections.push(current);
        current = {
          title: line.trim().replace(/^#+\s*/, ''),
          text: '',
          pageStart: page.pageNumber,
          pageEnd: page.pageNumber,
        };
      } else {
        if (!current) {
          current = {
            title: '本文',
            text: '',
            pageStart: page.pageNumber,
            pageEnd: page.pageNumber,
          };
        }
        current.text += line + '\n';
        current.pageEnd = page.pageNumber;
      }
    }
  }
  if (current?.text.trim()) sections.push(current);
  return sections;
}

export function createDocumentChunks(
  document: DocumentMetadata,
  pages: ParsedPage[],
  maxCharacters = DEFAULT_MAX_CHARACTERS,
): DocumentChunk[] {
  const sections = splitIntoSections(pages).flatMap((section) =>
    splitLongSection(section, maxCharacters),
  );

  return sections.map((section, index) => {
    const id = document.id + ':chunk:' + (index + 1);
    return {
      id,
      documentId: document.id,
      sectionTitle: section.title,
      content: section.text.trim(),
      pageStart: section.pageStart,
      pageEnd: section.pageEnd,
      chunkIndex: index,
      vectorId: id,
      metadata: {
        departmentId: document.departmentId,
        filename: document.filename,
        sectionTitle: section.title,
        pageStart: section.pageStart,
        pageEnd: section.pageEnd,
        status: 'active',
      },
    };
  });
}
