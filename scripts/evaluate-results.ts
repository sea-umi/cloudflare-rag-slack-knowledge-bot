import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { evaluateAll, type EvaluationQuestion, type RetrievedResult } from '../src/evaluation/recall.js';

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

function classify(type: string): EvaluationQuestion['category'] {
  if (type.includes('該当なし')) return 'not_found';
  if (type.includes('RLS')) return 'permission';
  return 'hit';
}

async function main(): Promise<void> {
  const csvPath = path.resolve('case7-test-questions.csv');
  const resultsPath = path.resolve(process.argv[2] ?? 'tmp/search-results.json');
  const outputPath = path.resolve(process.argv[3] ?? 'tmp/recall-report.json');
  const csv = await readFile(csvPath, 'utf8');
  const questions: EvaluationQuestion[] = csv
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const fields = parseCsvLine(line);
      return {
        id: Number(fields[0]),
        question: fields[1],
        expectedDocuments:
          fields[2] === '（記載なし）' || fields[2] === '（RLS検証）'
            ? []
            : fields[2].split('/').map((value) => value.trim()),
        category: classify(fields[4]),
      };
    });
  const results = JSON.parse(await readFile(resultsPath, 'utf8')) as Record<
    string,
    string[] | RetrievedResult
  >;
  const report = evaluateAll(questions, results);
  await writeFile(outputPath, JSON.stringify(report, null, 2), 'utf8');
  console.log('平均Recall@5: ' + (report.averageRecallAt5 * 100).toFixed(1) + '%');
  for (const result of report.results) {
    console.log(
      'Q' +
        result.questionId +
        ': ' +
        (result.passed ? 'PASS' : 'FAIL') +
        (result.recallAt5 === null ? '' : ' Recall@5=' + result.recallAt5.toFixed(2)),
    );
  }
}

await main();
