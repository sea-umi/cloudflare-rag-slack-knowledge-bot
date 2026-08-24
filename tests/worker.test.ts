import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import type { Env } from '../src/types.js';

type SlackPost = { channel: string; thread_ts?: string; text: string };

class FakeStatement {
  private values: unknown[] = [];

  constructor(
    private readonly sql: string,
    private readonly users: Map<string, string>,
    private readonly overrides: Map<string, string> = new Map(),
  ) {}

  bind(...values: unknown[]): FakeStatement {
    this.values = values;
    return this;
  }

  async first<T>(): Promise<T | null> {
    if (this.sql.includes('FROM user_departments')) {
      const departmentId = this.users.get(String(this.values[0]));
      return departmentId ? ({ department_id: departmentId } as T) : null;
    }
    if (this.sql.includes('FROM channel_department_overrides')) {
      const key = `${String(this.values[0])}:${String(this.values[1])}`;
      const departmentId = this.overrides.get(key);
      return departmentId ? ({ department_id: departmentId } as T) : null;
    }
    if (this.sql.includes('FROM processed_slack_events')) return null;
    return null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    return { results: [] };
  }

  async run(): Promise<{ success: true }> {
    return { success: true };
  }
}

function createEnv(
  users: Map<string, string>,
  overrides: Map<string, string> = new Map(),
): Env {
  const database = {
    prepare: (sql: string) => new FakeStatement(sql, users, overrides),
  } as unknown as D1Database;
  const index = {
    query: async () => ({ matches: [] }),
  } as unknown as VectorizeIndex;
  return {
    KNOWLEDGE_DB: database,
    KNOWLEDGE_INDEX: index,
    GEMINI_API_KEY: 'test-gemini-key',
    SLACK_BOT_TOKEN: 'test-slack-token',
    SLACK_SIGNING_SECRET: 'test-signing-secret',
  };
}

async function sign(body: string, timestamp: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`v0:${timestamp}:${body}`),
  );
  return (
    'v0=' +
    Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  );
}

async function slackEvent(
  payload: unknown,
  env: Env,
  waitUntil: Promise<unknown>[],
): Promise<Response> {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  return worker.fetch(
    new Request('https://example.test/slack/events', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-slack-request-timestamp': timestamp,
        'x-slack-signature': await sign(body, timestamp, env.SLACK_SIGNING_SECRET ?? ''),
      },
      body,
    }),
    env,
    { waitUntil: (promise: Promise<unknown>) => waitUntil.push(promise) } as unknown as ExecutionContext,
  );
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('スレッド内の質問は元メッセージのthread_tsへ返信する', async () => {
  const posted: SlackPost[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({ embedding: { values: [0.1] } }), { status: 200 });
    }
    posted.push(JSON.parse(String(init?.body)) as SlackPost);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const env = createEnv(new Map([['U_TEST', 'strategy']]));
  const pending: Promise<unknown>[] = [];
  const response = await slackEvent(
    {
      type: 'event_callback',
      event_id: 'Ev_thread_1',
      event: {
        type: 'app_mention',
        user: 'U_TEST',
        channel: 'C_TEST',
        ts: '1710000000.000002',
        thread_ts: '1710000000.000001',
        text: '<@BKNOWLEDGE> ROI試算を含む提案はどれですか？',
      },
    },
    env,
    pending,
  );

  assert.equal(response.status, 200);
  await Promise.all(pending);
  assert.deepEqual(posted, [
    {
      channel: 'C_TEST',
      thread_ts: '1710000000.000001',
      text: '該当する文書はありません。',
    },
  ]);
});

test('質問本文からBotメンションを除去して検索する', async () => {
  const requests: string[] = [];
  const posted: SlackPost[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('generativelanguage.googleapis.com')) {
      requests.push(String(init?.body));
      return new Response(JSON.stringify({ embedding: { values: [0.1] } }), { status: 200 });
    }
    posted.push(JSON.parse(String(init?.body)) as SlackPost);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const env = createEnv(new Map([['U_TEST', 'strategy']]));
  const pending: Promise<unknown>[] = [];
  await slackEvent(
    {
      type: 'event_callback',
      event_id: 'Ev_mention_1',
      event: {
        type: 'app_mention',
        user: 'U_TEST',
        channel: 'C_TEST',
        ts: '1710000000.000003',
        text: '<@BKNOWLEDGE>   ROI試算を含む提案はどれですか？  ',
      },
    },
    env,
    pending,
  );

  await Promise.all(pending);
  assert.equal(requests.length, 1);
  const embeddingRequest = JSON.parse(requests[0]) as { content: { parts: [{ text: string }] } };
  assert.equal(embeddingRequest.content.parts[0].text, 'ROI試算を含む提案はどれですか？');
  assert.equal(posted[0].text, '該当する文書はありません。');
});

test('部署未登録ユーザーは検索せず、権限エラーをスレッドへ返す', async () => {
  const posted: SlackPost[] = [];
  globalThis.fetch = async (_input, init) => {
    posted.push(JSON.parse(String(init?.body)) as SlackPost);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const env = createEnv(new Map());
  const pending: Promise<unknown>[] = [];
  await slackEvent(
    {
      type: 'event_callback',
      event_id: 'Ev_permission_1',
      event: {
        type: 'app_mention',
        user: 'U_UNREGISTERED',
        channel: 'C_TEST',
        ts: '1710000000.000004',
        thread_ts: '1710000000.000001',
        text: '<@BKNOWLEDGE> 機密文書を検索してください',
      },
    },
    env,
    pending,
  );

  await Promise.all(pending);
  assert.deepEqual(posted, [
    {
      channel: 'C_TEST',
      thread_ts: '1710000000.000001',
      text: '利用者の部署が登録されていないため検索できません。',
    },
  ]);
});

test('検証用のチャンネル部門設定は指定ユーザーだけに適用する', async () => {
  const posted: SlackPost[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({ embedding: { values: [0.1] } }), { status: 200 });
    }
    posted.push(JSON.parse(String(init?.body)) as SlackPost);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const env = createEnv(
    new Map([['U_TEST', 'admin']]),
    new Map([['C_STRATEGY:U_TEST', 'strategy']]),
  );
  const pending: Promise<unknown>[] = [];
  await slackEvent(
    {
      type: 'event_callback',
      event_id: 'Ev_channel_override_1',
      event: {
        type: 'app_mention',
        user: 'U_TEST',
        channel: 'C_STRATEGY',
        ts: '1710000000.000005',
        text: '<@BKNOWLEDGE> 部門確認 strategy',
      },
    },
    env,
    pending,
  );

  await Promise.all(pending);
  assert.deepEqual(posted, [
    {
      channel: 'C_STRATEGY',
      thread_ts: '1710000000.000005',
      text: '該当する文書はありません。',
    },
  ]);
});
