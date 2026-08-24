import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateQuestion, recallAt5 } from '../src/evaluation/recall.js';

test('単一正解のRecall@5を計算できる', () => {
  assert.equal(recallAt5(['case7-doc1-strategy-dx-bank'], ['other', 'case7-doc1-strategy-dx-bank.pdf']), 1);
});

test('複数正解は文書単位でRecall@5を計算する', () => {
  assert.equal(
    recallAt5(
      ['case7-doc1-strategy-dx-bank', 'case7-doc3-it-cloud-migration', 'case7-doc4-sales-proposal-retail'],
      ['case7-doc1-strategy-dx-bank.pdf', 'case7-doc3-it-cloud-migration.pdf'],
    ),
    2 / 3,
  );
});

test('部署権限問題でIT文書を返した場合は失敗する', () => {
  const result = evaluateQuestion(
    {
      id: 12,
      question: '人事部のユーザー',
      expectedDocuments: [],
      category: 'permission',
    },
    ['case7-doc3-it-cloud-migration.pdf'],
  );
  assert.equal(result.passed, false);
});

test('該当なし問題は最終回答で判定する', () => {
  const result = evaluateQuestion(
    {
      id: 10,
      question: '医療業界向けの提案書はありますか？',
      expectedDocuments: [],
      category: 'not_found',
    },
    ['unrelated-document'],
    '該当する記載はありません。',
  );
  assert.equal(result.passed, true);
});
