import type { Env } from '../types.js';

export interface SlackMessageTarget {
  channel: string;
  threadTs?: string;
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
      text,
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
      text,
    }),
  });
  const result = (await response.json()) as { ok?: boolean; error?: string };
  if (!response.ok || !result.ok) {
    throw new Error('Slackメッセージ更新に失敗しました: ' + (result.error ?? response.status));
  }
}
