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

export interface RetrievedResult {
  documents: string[];
  answer?: string;
}

function normalizeDocumentId(value: string): string {
  return value.replace(/\.[^.]+$/, '').trim();
}

function documentMatches(expected: string, retrieved: string): boolean {
  const expectedId = normalizeDocumentId(expected);
  const retrievedId = normalizeDocumentId(retrieved);
  return (
    expectedId === retrievedId ||
    retrievedId.startsWith(expectedId + '-') ||
    expectedId.startsWith(retrievedId + '-')
  );
}

export function recallAt5(expectedDocuments: string[], retrievedTop5: string[]): number | null {
  if (expectedDocuments.length === 0) return null;
  const expected = expectedDocuments.map(normalizeDocumentId);
  const retrieved = retrievedTop5.slice(0, 5);
  const found = expected.filter((document) =>
    retrieved.some((candidate) => documentMatches(document, candidate)),
  ).length;
  return found / expected.length;
}

export function evaluateQuestion(
  question: EvaluationQuestion,
  retrievedTop5: string[],
  answer = '',
): EvaluationResult {
  if (question.category === 'not_found') {
    const noAnswer = /該当する記載はありません|該当する文書はありません/.test(answer);
    return {
      questionId: question.id,
      expectedCount: 0,
      retrievedExpectedCount: 0,
      recallAt5: null,
      passed: noAnswer,
      note: '該当なし問題は、最終回答が該当なしになっていることを確認する',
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
  results: Record<string, string[] | RetrievedResult>,
): {
  results: EvaluationResult[];
  averageRecallAt5: number;
} {
  const evaluated = questions.map((question) => {
    const input = results[String(question.id)] ?? [];
    const value = Array.isArray(input) ? { documents: input } : input;
    return evaluateQuestion(question, value.documents, value.answer);
  });
  const recallResults = evaluated.filter((result) => result.recallAt5 !== null);
  const averageRecallAt5 =
    recallResults.length === 0
      ? 0
      : recallResults.reduce((sum, result) => sum + (result.recallAt5 ?? 0), 0) /
        recallResults.length;
  return { results: evaluated, averageRecallAt5 };
}
