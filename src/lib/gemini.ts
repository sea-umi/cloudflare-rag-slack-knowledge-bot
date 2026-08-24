import type { Env, SearchHit } from '../types.js';
import { maskSensitiveText } from './masking.js';
import type { ThreadMessage } from './thread-context.js';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

interface GeminiEmbeddingResponse {
  embedding?: { values?: number[] };
  embeddings?: Array<{ values?: number[] }>;
}

interface GeminiGenerateResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
}

async function geminiRequest<T>(
  env: Env,
  model: string,
  operation: string,
  body: unknown,
): Promise<T> {
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEYが設定されていません');
  const response = await fetch(GEMINI_BASE_URL + '/' + model + ':' + operation, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': env.GEMINI_API_KEY,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error('Gemini API error (' + response.status + '): ' + detail.slice(0, 500));
  }
  return (await response.json()) as T;
}

export async function embedText(
  env: Env,
  text: string,
  taskType = 'RETRIEVAL_DOCUMENT',
): Promise<number[]> {
  const model = env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-001';
  const body = {
    content: { parts: [{ text }] },
    taskType,
    outputDimensionality: Number(env.GEMINI_EMBEDDING_DIMENSIONS ?? 768),
  };
  const result = await geminiRequest<GeminiEmbeddingResponse>(env, model, 'embedContent', body);
  const values = result.embedding?.values ?? result.embeddings?.[0]?.values;
  if (!values?.length) throw new Error('GeminiからEmbeddingが返されませんでした');
  return values;
}

export async function generateAnswer(
  env: Env,
  question: string,
  hits: SearchHit[],
  threadContext: ThreadMessage[] = [],
): Promise<string> {
  const model = env.GEMINI_GENERATION_MODEL ?? 'gemini-3.6-flash';
  const context = hits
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
        hit.pageEnd +
        '\n' +
        maskSensitiveText(hit.content),
    )
    .join('\n\n');
  const usableThreadContext: ThreadMessage[] = [];
  for (const message of threadContext) {
    if (
      message.role === 'assistant' &&
      /該当する(?:文書|記載)はありません/.test(message.text)
    ) {
      // 否定回答だけでなく、その直前の質問も履歴から外し、モデルの誤った結論を引き継がない。
      if (usableThreadContext.at(-1)?.role === 'user') usableThreadContext.pop();
      continue;
    }
    usableThreadContext.push(message);
  }
  const conversation = usableThreadContext.length
    ? '\n\nスレッド内の会話履歴:\n' +
      usableThreadContext
        .map((message) => (message.role === 'user' ? '利用者: ' : 'アシスタント: ') + message.text)
        .join('\n')
    : '';
  const prompt =
    'あなたは社内文書検索アシスタントです。以下の検索結果だけを根拠に日本語で回答してください。\n' +
    '文書に書かれていない事実の追加や推測は禁止です。明記されていない場合は「文書に明記された記載はありません」と答えてください。\n' +
    'ただし、文書内に複数の数値・施策が記載され、利用者が比較や順位付けを求めている場合は、文書に書かれた数値だけを単純比較して整理してください。\n' +
    '利用者が合計を求める場合は、対象範囲が明確で重複しない記載金額だけを合算し、「文書記載の金額を合算した計算値」と明示してください。\n' +
    '追加質問では、会話履歴にある直前回答の事実も検索結果と照合して活用してください。\n' +
    'その場合は「文書に順位の明記はありませんが、記載された数値を比較すると」と前置きし、ROIそのものを新たに計算しないでください。\n' +
    '最後に「出典: [番号] ファイル名 / セクション / ページ」の形式で出典を列挙してください。\n\n' +
    '質問:\n' +
    maskSensitiveText(question) +
    conversation +
    '\n\n検索結果:\n' +
    (context || '検索結果なし');
  const result = await geminiRequest<GeminiGenerateResponse>(env, model, 'generateContent', {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.1 },
  });
  const answer = result.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('')
    .trim();
  if (!answer) throw new Error('Geminiから回答が返されませんでした');
  return answer;
}
