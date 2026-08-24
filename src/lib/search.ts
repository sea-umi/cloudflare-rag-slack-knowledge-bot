import { embedText, generateAnswer } from './gemini.js';
import { maskSensitiveText } from './masking.js';
import type { ThreadMessage } from './thread-context.js';
import type { DepartmentId, Env, SearchHit } from '../types.js';

interface VectorMatch {
  id: string;
  score?: number;
}

const genericTerms = new Set([
  '提案',
  '提案書',
  '文書',
  '内容',
  '案件',
  '報告書',
  '教えて',
  'あります',
  '検索',
]);

function hasSpecificTerm(question: string, hits: SearchHit[]): boolean {
  const terms = question.match(/[一-龥々ぁ-んァ-ヶA-Za-z0-9]{2,}/g) ?? [];
  const specificTerms = terms.filter((term) => !genericTerms.has(term) && term.length >= 2);
  const content = hits.map((hit) => hit.content).join('\n');
  return specificTerms.some((term) => content.includes(term));
}

function isNoAnswer(answer: string): boolean {
  return /該当する(?:文書|記載)はありません/.test(answer);
}

export async function getUserDepartment(
  env: Env,
  slackUserId: string,
): Promise<DepartmentId | null> {
  const row = await env.KNOWLEDGE_DB
    .prepare('SELECT department_id FROM user_departments WHERE slack_user_id = ? AND active = 1')
    .bind(slackUserId)
    .first<{ department_id: DepartmentId }>();
  return row?.department_id ?? null;
}

/**
 * 動作確認用の部門切替を取得する。
 * チャンネル全体ではなく、チャンネルとSlackユーザーの組み合わせに限定する。
 */
export async function getChannelDepartmentOverride(
  env: Env,
  channelId: string,
  slackUserId: string,
): Promise<DepartmentId | null> {
  const row = await env.KNOWLEDGE_DB
    .prepare(
      'SELECT department_id FROM channel_department_overrides ' +
        'WHERE channel_id = ? AND slack_user_id = ? AND active = 1',
    )
    .bind(channelId, slackUserId)
    .first<{ department_id: DepartmentId }>();
  return row?.department_id ?? null;
}

export async function searchKnowledge(
  env: Env,
  question: string,
  departmentId: DepartmentId,
  topK = 5,
): Promise<SearchHit[]> {
  const queryVector = await embedText(env, question, 'RETRIEVAL_QUERY');
  const result = await env.KNOWLEDGE_INDEX.query(queryVector, {
    topK,
    returnMetadata: 'all',
    filter: { department_id: departmentId, status: 'active' },
  });
  const matches = (result.matches ?? []) as VectorMatch[];
  if (matches.length === 0) return [];

  const placeholders = matches.map(() => '?').join(', ');
  const rows = await env.KNOWLEDGE_DB
    .prepare(
      'SELECT c.id AS chunk_id, d.id AS document_id, d.filename, d.department_id, ' +
        'c.section_title, c.content, c.page_start, c.page_end, c.vector_id ' +
        'FROM document_chunks c ' +
        'JOIN document_versions v ON v.id = c.version_id AND v.status = ? ' +
        'JOIN documents d ON d.id = v.document_id AND d.current_version_id = v.id AND d.status = ? ' +
        'WHERE c.status = ? AND d.department_id = ? AND c.vector_id IN (' +
        placeholders +
        ')',
    )
    .bind('completed', 'active', 'indexed', departmentId, ...matches.map((match) => match.id))
    .all<{
      chunk_id: string;
      document_id: string;
      filename: string;
      department_id: DepartmentId;
      section_title: string;
      content: string;
      page_start: number;
      page_end: number;
      vector_id: string;
    }>();

  const scoreByVectorId = new Map(matches.map((match) => [match.id, match.score ?? 0]));
  return rows.results
    .map((row) => ({
      chunkId: row.chunk_id,
      documentId: row.document_id,
      filename: row.filename,
      departmentId: row.department_id,
      sectionTitle: row.section_title,
      content: row.content,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      score: scoreByVectorId.get(row.vector_id) ?? 0,
    }))
    .sort((left, right) => right.score - left.score);
}

export async function answerQuestion(
  env: Env,
  question: string,
  departmentId: DepartmentId,
  threadContext: ThreadMessage[] = [],
): Promise<{ answer: string; hits: SearchHit[] }> {
  const safeQuestion = maskSensitiveText(question);
  const priorQuestions = threadContext
    .filter((message) => message.role === 'user')
    .slice(-2)
    .map((message) => message.text);
  const retrievalQuestion = [...priorQuestions, safeQuestion].join('\n');
  const hits = await searchKnowledge(env, retrievalQuestion, departmentId);
  if (hits.length === 0) {
    return { answer: '該当する文書はありません。', hits };
  }
  try {
    const answer = await generateAnswer(env, safeQuestion, hits, threadContext);
    if (isNoAnswer(answer) && threadContext.length > 0) {
      // 古い否定回答の影響が疑われる場合だけ、履歴なしで一度再生成する。
      const retryAnswer = await generateAnswer(env, safeQuestion, hits, []);
      if (!isNoAnswer(retryAnswer)) return { answer: retryAnswer, hits };
    }
    return { answer, hits };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/429|quota|resource_exhausted/i.test(message)) throw error;
    if (!hasSpecificTerm(question, hits)) {
      return { answer: '該当する記載はありません。', hits };
    }
    const sources = hits
      .slice(0, 3)
      .map(
        (hit, index) =>
          '[' +
          (index + 1) +
          '] ' +
          hit.filename +
          ' / ' +
          hit.sectionTitle +
          ' / p.' +
          hit.pageStart +
          '-' +
          hit.pageEnd,
      )
      .join('\n');
    return {
      answer:
        '現在、Geminiの無料利用枠に達したため要約を生成できません。検索候補の出典を確認してください。\n' +
        sources,
      hits,
    };
  }
}
