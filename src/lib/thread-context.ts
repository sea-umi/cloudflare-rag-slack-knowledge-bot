import type { DepartmentId, Env } from '../types.js';

export type ThreadMessageRole = 'user' | 'assistant';

export interface ThreadMessage {
  role: ThreadMessageRole;
  text: string;
}

const MAX_CONTEXT_MESSAGES = 8;
const MAX_MESSAGE_LENGTH = 4000;

function threadKey(channelId: string, threadTs: string, ownerUserId: string): string {
  return `${channelId}:${threadTs}:${ownerUserId}`;
}

function parseContext(value: string | null | undefined): ThreadMessage[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((message): message is ThreadMessage => {
      if (typeof message !== 'object' || message === null) return false;
      const candidate = message as { role?: unknown; text?: unknown };
      return (
        (candidate.role === 'user' || candidate.role === 'assistant') &&
        typeof candidate.text === 'string'
      );
    });
  } catch {
    return [];
  }
}

export async function getThreadContext(
  env: Env,
  channelId: string,
  threadTs: string,
  ownerUserId: string,
  departmentId: DepartmentId,
): Promise<ThreadMessage[]> {
  const row = await env.KNOWLEDGE_DB
    .prepare(
      'SELECT context_json FROM slack_thread_contexts ' +
        'WHERE thread_key = ? AND owner_user_id = ? AND department_id = ? ' +
        "AND expires_at > datetime('now')",
    )
    .bind(threadKey(channelId, threadTs, ownerUserId), ownerUserId, departmentId)
    .first<{ context_json: string }>();
  return parseContext(row?.context_json);
}

export async function saveThreadContext(
  env: Env,
  channelId: string,
  threadTs: string,
  ownerUserId: string,
  departmentId: DepartmentId,
  userText: string,
  assistantText: string,
): Promise<void> {
  const existing = await getThreadContext(env, channelId, threadTs, ownerUserId, departmentId);
  const context = [
    ...existing,
    { role: 'user' as const, text: userText.slice(0, MAX_MESSAGE_LENGTH) },
    { role: 'assistant' as const, text: assistantText.slice(0, MAX_MESSAGE_LENGTH) },
  ].slice(-MAX_CONTEXT_MESSAGES);
  const key = threadKey(channelId, threadTs, ownerUserId);
  await env.KNOWLEDGE_DB
    .prepare(
      'INSERT INTO slack_thread_contexts ' +
        '(thread_key, channel_id, thread_ts, owner_user_id, department_id, context_json, expires_at) ' +
        "VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+10 days')) " +
        'ON CONFLICT(thread_key) DO UPDATE SET ' +
        'context_json = excluded.context_json, updated_at = CURRENT_TIMESTAMP, ' +
        "expires_at = datetime('now', '+10 days')",
    )
    .bind(key, channelId, threadTs, ownerUserId, departmentId, JSON.stringify(context))
    .run();
}

export async function deleteExpiredThreadContexts(env: Env): Promise<void> {
  await env.KNOWLEDGE_DB
    .prepare("DELETE FROM slack_thread_contexts WHERE expires_at <= datetime('now')")
    .run();
}

export async function deleteOldProcessedSlackEvents(env: Env): Promise<void> {
  await env.KNOWLEDGE_DB
    .prepare("DELETE FROM processed_slack_events WHERE processed_at <= datetime('now', '-10 days')")
    .run();
}
