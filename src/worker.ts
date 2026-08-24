import { answerQuestion, getChannelDepartmentOverride, getUserDepartment } from './lib/search.js';
import { importBatch, validateImportPayload } from './lib/importer.js';
import { postSlackMessage, updateSlackMessage } from './lib/slack.js';
import { verifySlackSignature } from './lib/security.js';
import { maskSensitiveText } from './lib/masking.js';
import {
  deleteExpiredThreadContexts,
  deleteOldProcessedSlackEvents,
  getThreadContext,
  saveThreadContext,
} from './lib/thread-context.js';
import type { DepartmentId, Env } from './types.js';
import type { ImportBatchPayload } from './types.js';

interface SlackEventPayload {
  type?: string;
  challenge?: string;
  event_id?: string;
  event?: {
    type?: string;
    subtype?: string;
    bot_id?: string;
    user?: string;
    text?: string;
    channel?: string;
    ts?: string;
    thread_ts?: string;
  };
}

function json(data: unknown, status = 200, extraHeaders: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function searchCorsHeaders(request: Request): HeadersInit {
  const origin = request.headers.get('origin');
  const isLocalOrigin =
    origin === 'null' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin ?? '');
  if (!origin || !isLocalOrigin) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    vary: 'Origin',
  };
}

function stripMention(text: string): string {
  return text.replace(/<@[A-Z0-9]+>/g, '').trim();
}

function isThreadContextEnabled(env: Env): boolean {
  return env.SLACK_THREAD_CONTEXT_ENABLED === 'true';
}

async function sendOrUpdateSlackMessage(
  env: Env,
  target: { channel: string; threadTs: string },
  text: string,
  progressMessageTs?: string,
): Promise<void> {
  if (!progressMessageTs) {
    await postSlackMessage(env, target, text);
    return;
  }
  try {
    await updateSlackMessage(env, { ...target, messageTs: progressMessageTs }, text);
  } catch (updateError) {
    // 更新に失敗しても、回答そのものをSlackへ届ける。
    console.error(
      '検索中メッセージの更新に失敗したため、回答を新規投稿します',
      updateError instanceof Error ? updateError.message : updateError,
    );
    await postSlackMessage(env, target, text);
  }
}

async function alreadyProcessed(
  env: Env,
  eventId: string,
  eventType: string,
  slackUserId?: string,
  channelId?: string,
): Promise<boolean> {
  const row = await env.KNOWLEDGE_DB
    .prepare('SELECT event_id FROM processed_slack_events WHERE event_id = ?')
    .bind(eventId)
    .first<{ event_id: string }>();
  if (row) return true;
  await env.KNOWLEDGE_DB
    .prepare(
      'INSERT INTO processed_slack_events (event_id, event_type, slack_user_id, channel_id) VALUES (?, ?, ?, ?)',
    )
    .bind(eventId, eventType, slackUserId ?? null, channelId ?? null)
    .run();
  return false;
}

async function processSlackEvent(env: Env, payload: SlackEventPayload): Promise<void> {
  const event = payload.event;
  if (!event || !event.user || !event.channel || !event.text || event.bot_id) return;
  if (!['app_mention', 'message'].includes(event.type ?? '')) return;
  if (event.type === 'message' && event.subtype) return;

  const question = maskSensitiveText(stripMention(event.text));
  if (!question) return;

  const threadTs = event.thread_ts ?? event.ts;
  if (!threadTs) return;

  const departmentId =
    (await getChannelDepartmentOverride(env, event.channel, event.user)) ??
    (await getUserDepartment(env, event.user));
  const target = {
    channel: event.channel,
    threadTs,
  };
  if (!departmentId) {
    await postSlackMessage(env, target, '利用者の部署が登録されていないため検索できません。');
    return;
  }

  let progressMessageTs: string | undefined;
  try {
    if (env.SLACK_PROGRESS_ENABLED === 'true') {
      try {
        progressMessageTs = await postSlackMessage(
          env,
          target,
          '🔎 検索中です。文書を確認しています…',
        );
      } catch (progressError) {
        console.error(
          '検索中メッセージの投稿に失敗しました',
          progressError instanceof Error ? progressError.message : progressError,
        );
      }
    }
    const useThreadContext = isThreadContextEnabled(env);
    const threadContext = useThreadContext
      ? await getThreadContext(
          env,
          event.channel,
          threadTs,
          event.user,
          departmentId as DepartmentId,
        )
      : [];
    const result = await answerQuestion(
      env,
      question,
      departmentId as DepartmentId,
      threadContext,
    );
    await sendOrUpdateSlackMessage(env, target, result.answer, progressMessageTs);
    if (useThreadContext) {
      try {
        await saveThreadContext(
          env,
          event.channel,
          threadTs,
          event.user,
          departmentId as DepartmentId,
          question,
          result.answer,
        );
        await deleteExpiredThreadContexts(env);
      } catch (contextError) {
        console.error(
          'スレッド履歴の保存に失敗しました',
          contextError instanceof Error ? contextError.message : contextError,
        );
      }
    }
  } catch (error) {
    console.error('Slack検索処理に失敗しました', error instanceof Error ? error.message : error);
    const errorMessage = '検索処理に失敗しました。時間をおいて再度お試しください。';
    await sendOrUpdateSlackMessage(env, target, errorMessage, progressMessageTs);
  }
}

async function handleSlackEvents(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const rawBody = await request.text();
  const valid = await verifySlackSignature(
    rawBody,
    request.headers.get('x-slack-request-timestamp'),
    request.headers.get('x-slack-signature'),
    env.SLACK_SIGNING_SECRET,
  );
  if (!valid) return json({ error: 'invalid_slack_signature' }, 401);

  const payload = JSON.parse(rawBody) as SlackEventPayload;
  if (payload.type === 'url_verification' && payload.challenge) {
    return json({ challenge: payload.challenge });
  }

  if (payload.event_id) {
    const duplicated = await alreadyProcessed(
      env,
      payload.event_id,
      payload.event?.type ?? 'unknown',
      payload.event?.user,
      payload.event?.channel,
    );
    if (duplicated) return json({ ok: true, duplicated: true });
  }

  // Slackの3秒制限を守るため、重い検索とGemini処理は受付後に実行する。
  ctx.waitUntil(processSlackEvent(env, payload));
  return json({ ok: true, message: '受付しました' });
}

async function handleSearch(request: Request, env: Env): Promise<Response> {
  const corsHeaders = searchCorsHeaders(request);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const body = (await request.json()) as { question?: string; slackUserId?: string };
  if (!body.question || !body.slackUserId) {
    return json({ error: 'questionとslackUserIdが必要です' }, 400, corsHeaders);
  }
  const departmentId = await getUserDepartment(env, body.slackUserId);
  if (!departmentId) return json({ error: '利用者の部署が登録されていません' }, 403, corsHeaders);
  const result = await answerQuestion(env, maskSensitiveText(body.question), departmentId);
  return json({ answer: result.answer, hits: result.hits }, 200, corsHeaders);
}

async function handleImport(request: Request, env: Env): Promise<Response> {
  const expectedToken = env.INGESTION_ADMIN_TOKEN;
  const authorization = request.headers.get('authorization');
  if (!expectedToken || authorization !== 'Bearer ' + expectedToken) {
    return json({ error: 'unauthorized' }, 401);
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const payload = (await request.json()) as ImportBatchPayload;
  const errors = validateImportPayload(payload);
  if (errors.length > 0) return json({ error: 'invalid_payload', details: errors }, 400);
  const result = await importBatch(env, payload);
  return json(result);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/health') return json({ status: 'ok', service: 'case7-rag' });
      if (url.pathname === '/slack/events' && request.method === 'POST') {
        return await handleSlackEvents(request, env, ctx);
      }
      if (url.pathname === '/api/search') return await handleSearch(request, env);
      if (url.pathname === '/admin/import') return await handleImport(request, env);
      return json({ error: 'not_found' }, 404);
    } catch (error) {
      console.error('Worker error', error instanceof Error ? error.message : error);
      return json({ error: 'internal_server_error' }, 500);
    }
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(deleteExpiredThreadContexts(env));
    ctx.waitUntil(deleteOldProcessedSlackEvents(env));
  },
};
