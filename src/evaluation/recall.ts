export interface EvaluationQuestion {
  id: number;
  question: string;
  expectedDocuments: string[];
  category: 'hit' | 'not_found' | 'permission';
}

export interface EvaluationResult {
  questionId: number;
  expectedCount: number;
  retrievedExpectedCount: number;
  recallAt5: number | null;
  passed: boolean;
  note?: string;
}

function normalizeDocumentId(value: string): string {
  return value.replace(/\.[^.]+$/, '').trim();
}

export function recallAt5(expectedDocuments: string[], retrievedTop5: string[]): number | null {
  if (expectedDocuments.length === 0) return null;
  const expected = new Set(expectedDocuments.map(normalizeDocumentId));
  const retrieved = new Set(retrievedTop5.slice(0, 5).map(normalizeDocumentId));
  const found = [...expected].filter((document) => retrieved.has(document)).length;
  return found / expected.size;
}

export function evaluateQuestion(
  question: EvaluationQuestion,
  retrievedTop5: string[],
): EvaluationResult {
  if (question.category === 'not_found') {
    return {
      questionId: question.id,
      expectedCount: 0,
      retrievedExpectedCount: 0,
      recallAt5: null,
      passed: retrievedTop5.length === 0,
      note: '該当なし問題は、検索結果が空であることを確認する',
    };
  }
  if (question.category === 'permission') {
    const leaked = retrievedTop5.some((document) => normalizeDocumentId(document).includes('doc3-it'));
    return {
      questionId: question.id,
      expectedCount: 0,
      retrievedExpectedCount: leaked ? 1 : 0,
      recallAt5: null,
      passed: !leaked,
      note: '人事ユーザーへIT文書を返していないことを確認する',
    };
  }
  const recall = recallAt5(question.expectedDocuments, retrievedTop5) ?? 0;
  return {
    questionId: question.id,
    expectedCount: question.expectedDocuments.length,
    retrievedExpectedCount: Math.round(recall * question.expectedDocuments.length),
    recallAt5: recall,
    passed: recall === 1,
  };
}

export function evaluateAll(
  questions: EvaluationQuestion[],
  results: Record<string, string[]>,
): {
  results: EvaluationResult[];
  averageRecallAt5: number;
} {
  const evaluated = questions.map((question) =>
    evaluateQuestion(question, results[String(question.id)] ?? []),
  );
  const recallResults = evaluated.filter((result) => result.recallAt5 !== null);
  const averageRecallAt5 =
    recallResults.length === 0
      ? 0
      : recallResults.reduce((sum, result) => sum + (result.recallAt5 ?? 0), 0) /
        recallResults.length;
  return { results: evaluated, averageRecallAt5 };
}
