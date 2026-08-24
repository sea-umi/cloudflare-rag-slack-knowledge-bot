import test from 'node:test';
import assert from 'node:assert/strict';
import { maskSensitiveText } from '../src/lib/masking.js';

test('Geminiへ送る前に代表的な機密情報形式をマスクする', () => {
  const input = '連絡先 test@example.com、電話 090-1234-5678、キー xoxb-12345678901234567890';
  const masked = maskSensitiveText(input);

  assert.equal(masked.includes('test@example.com'), false);
  assert.equal(masked.includes('090-1234-5678'), false);
  assert.equal(masked.includes('xoxb-12345678901234567890'), false);
  assert.match(masked, /\[MASKED_EMAIL\]/);
  assert.match(masked, /\[MASKED_PHONE\]/);
  assert.match(masked, /\[MASKED_API_KEY\]/);
});
