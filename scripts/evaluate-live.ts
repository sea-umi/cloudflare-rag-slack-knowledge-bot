import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RetrievedResult } from '../src/evaluation/recall.js';

interface CsvQuestion {
  id: number;
  question: string;
}

interface SearchResponse {
  answer: string;
  hits: Array<{ filename: string }>;
}

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      values.push(value);
      value = '';
    } else {
      value += char;
    }
  }
  values.push(value);
  return values;
}

function apiRoot(): string {
  const configured = process.env.IMPORT_ENDPOINT;
  if (configured) return configured.replace(/\/admin\/import$/, '');
  return 'https://case7-rag-slack-search.yujianhuanggu636.workers.dev';
}

const userByQuestion: Record<number, string> = {
  1: 'U_DEMO_STRATEGY',
  2: 'U_DEMO_STRATEGY',
  3: 'U_DEMO_HR',
  4: 'U_DEMO_HR',
  5: 'U_DEMO_IT',
  6: 'U_DEMO_IT',
  7: 'U_DEMO_SALES',
  8: 'U_DEMO_SALES',
  10: 'U_DEMO_STRATEGY',
  11: 'U_DEMO_STRATEGY',
  12: 'U_DEMO_HR',
};

async function search(question: string, slackUserId: string): Promise<SearchResponse> {
  const response = await fetch(apiRoot() + '/api/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question, slackUserId }),
  });
  if (!response.ok) throw new Error('検索APIエラー: ' + response.status + ' ' + (await response.text()));
  return (await response.json()) as SearchResponse;
}

async function main(): Promise<void> {
  const csv = await readFile(path.resolve('case7-test-questions.csv'), 'utf8');
  const questions: CsvQuestion[] = csv
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const fields = parseCsvLine(line);
      return { id: Number(fields[0]), question: fields[1] };
    });
  const results: Record<string, RetrievedResult> = {};

  for (const question of questions) {
    if (question.id === 9) {
      const merged = new Map<string, string>();
      for (const user of ['U_DEMO_STRATEGY', 'U_DEMO_HR', 'U_DEMO_IT', 'U_DEMO_SALES']) {
        const response = await search(question.question, user);
        for (const hit of response.hits) merged.set(hit.filename, hit.filename);
      }
      results[String(question.id)] = {
        documents: [...merged.values()].slice(0, 5),
        answer: '部署別検索結果を評価用に統合しました。',
      };
    } else {
      const response = await search(question.question, userByQuestion[question.id]);
      results[String(question.id)] = {
        documents: [...new Set(response.hits.map((hit) => hit.filename))].slice(0, 5),
        answer: response.answer,
      };
    }
    console.log('Q' + question.id + ' 完了');
  }

  const output = path.resolve('tmp/live-search-results.json');
  await writeFile(output, JSON.stringify(results, null, 2), 'utf8');
  console.log('結果を出力しました: ' + output);
}

await main();
