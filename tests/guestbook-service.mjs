import assert from 'node:assert/strict';
import { receive } from '../services/guestbook/worker.mjs';

const origin = 'https://wenshuishi0528.github.io';
const payload = { nickname: '望月', message: '昨夜看到了北斗\n![外链](https://example.org/a)' };
let saved = [];
const send = (body, options = {}) =>
  receive(
    new Request('https://example.org/messages', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...options.headers },
      body: JSON.stringify(body),
    }),
    (value) => value === origin,
    () => options.limit !== false,
    async (issue) => {
      saved.push(issue);
      return 12;
    }
  );
const response = await send(payload);
assert.equal(response.status, 201);
assert.deepEqual(await response.json(), { number: 12 });
assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
assert.deepEqual(saved[0].labels, ['starorbit-guestbook']);
assert.equal(
  saved[0].body,
  '    望月\n    \n    昨夜看到了北斗\n    ![外链](https://example.org/a)'
);
assert.equal((await send(payload, { limit: false })).status, 429);
assert.equal((await send(payload, { headers: { Origin: 'https://example.org' } })).status, 403);
for (const bad of [null, {}, { ...payload, nickname: 'A\nB' }, { ...payload, message: ' ' }]) {
  assert.equal((await send(bad)).status, 400);
}
assert.equal((await send({ ...payload, message: 'A'.repeat(9000) })).status, 413);
assert.equal(saved.length, 1);
