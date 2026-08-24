import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

const port = Number(process.env.SEARCH_UI_PORT ?? 8787);
const endpoint = process.env.SEARCH_ENDPOINT ?? 'https://case7-rag-slack-search.yujianhuanggu636.workers.dev/api/search';
const htmlPath = path.resolve('public/search.html');

function send(response: import('node:http').ServerResponse, status: number, body: string, type: string): void {
  response.writeHead(status, { 'content-type': type + '; charset=utf-8' });
  response.end(body);
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === 'GET' && request.url === '/') {
      send(response, 200, await readFile(htmlPath, 'utf8'), 'text/html');
      return;
    }
    if (request.method === 'POST' && request.url === '/api/search') {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: Buffer.concat(chunks),
      });
      send(response, upstream.status, await upstream.text(), 'application/json');
      return;
    }
    send(response, 404, JSON.stringify({ error: 'not_found' }), 'application/json');
  } catch (error) {
    console.error(error);
    send(
      response,
      502,
      JSON.stringify({
        error: 'local_search_ui_error',
        message: '検索APIへの接続に失敗しました。画面から直接再試行します。',
      }),
      'application/json',
    );
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('検索画面: http://127.0.0.1:' + port);
  console.log('検索API: ' + endpoint);
});
