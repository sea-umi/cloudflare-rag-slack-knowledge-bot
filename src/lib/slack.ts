import type { Env } from '../types.js';

export interface SlackMessageTarget {
  channel: string;
  threadTs?: string;
}

/**
 * Geminiが返す一般的なMarkdownを、Slackで読みやすい表記へ整える。
 * SlackのmrkdwnではMarkdownの「**太字**」がそのまま表示されるため、
 * 記号を残さず通常の文章として表示する。
 */
export function formatSlackText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
    .replace(/^\s*[*-]\s+/gm, '• ')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/\*\*([\s\S]*?)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*/g, '')
    .trim();
}

export async function postSlackMessage(
  env: Env,
  target: SlackMessageTarget,
  text: string,
): Promise<string | undefined> {
  if (!env.SLACK_BOT_TOKEN) throw new Error('SLACK_BOT_TOKENが設定されていません');
  const response = await fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + env.SLACK_BOT_TOKEN,
      'content-type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      channel: target.channel,
      thread_ts: target.threadTs,
      text: formatSlackText(text),
    }),
  });
  const result = (await response.json()) as { ok?: boolean; error?: string; ts?: string };
  if (!response.ok || !result.ok) {
    throw new Error('Slack投稿に失敗しました: ' + (result.error ?? response.status));
  }
  return result.ts;
}

export async function updateSlackMessage(
  env: Env,
  target: SlackMessageTarget & { messageTs: string },
  text: string,
): Promise<void> {
  if (!env.SLACK_BOT_TOKEN) throw new Error('SLACK_BOT_TOKENが設定されていません');
  const response = await fetch('https://slack.com/api/chat.update', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + env.SLACK_BOT_TOKEN,
      'content-type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      channel: target.channel,
      ts: target.messageTs,
      text: formatSlackText(text),
    }),
  });
  const result = (await response.json()) as { ok?: boolean; error?: string };
  if (!response.ok || !result.ok) {
    throw new Error('Slackメッセージ更新に失敗しました: ' + (result.error ?? response.status));
  }
}
