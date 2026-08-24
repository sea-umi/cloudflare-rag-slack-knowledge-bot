import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySlackSignature } from '../src/lib/security.js';

test('署名がない場合は拒否する', async () => {
  assert.equal(await verifySlackSignature('body', null, null, 'secret'), false);
});

test('古いタイムスタンプは拒否する', async () => {
  const oldTimestamp = String(Math.floor(Date.now() / 1000) - 301);
  assert.equal(await verifySlackSignature('body', oldTimestamp, 'v0=invalid', 'secret'), false);
});
