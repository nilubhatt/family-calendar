const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../server/app.js');
const { memoryDb } = require('../web/js/service.js');

const users = { 'tok-nil': { sub: 'n', email: 'nil@example.com', name: 'Nil' }, 'tok-sab': { sub: 's', email: 'sab@example.com', name: 'Sabrina' } };
function make() {
  const sent = [];
  const handler = createHandler(async () => ({
    db: memoryDb(),
    verify: async (h) => users[(h.authorization || '').replace('Bearer ', '')] || null,
    notify: async (subs, p) => sent.push({ subs, ...p }),
    assistant: null,
    publicConfig: { region: 'us-east-2', userPoolId: 'pool', clientId: 'client' },
    seed: { people: [{ email: 'nil@example.com', name: 'Nil', role: 'parent' }, { email: 'sab@example.com', name: 'Sabrina', role: 'caregiver' }] },
  }));
  const call = (method, path, tok, body, qs) => handler({ rawPath: path, requestContext: { http: { method } }, headers: tok ? { authorization: 'Bearer ' + tok } : {},
    body: body ? JSON.stringify(body) : undefined, queryStringParameters: qs });
  return { handler, call, sent };
}
const parse = (r) => JSON.parse(r.body);

test('serves the app shell and blocks path tricks', async () => {
  const { call } = make();
  const r = await call('GET', '/');
  assert.equal(r.statusCode, 200);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.match(r.headers['content-security-policy'], /cognito-idp\.us-east-1\.amazonaws\.com/);
  assert.equal((await call('GET', '/../package.json')).statusCode, 404);
  assert.equal((await call('GET', '/%2e%2e/package.json')).statusCode, 404);
});

test('api: auth required, config is public', async () => {
  const { call } = make();
  assert.equal((await call('GET', '/api/me')).statusCode, 401);
  assert.deepEqual(parse(await call('GET', '/api/config')), { region: 'us-east-2', userPoolId: 'pool', clientId: 'client' });
});

test('api: full flow through the handler', async () => {
  const { call, sent } = make();
  assert.equal(parse(await call('GET', '/api/me', 'tok-nil')).groups[0].role, 'parent');
  await call('GET', '/api/me', 'tok-sab');
  const ev = parse(await call('POST', '/api/groups/home/events', 'tok-nil', { title: 'Swim', date: '2026-12-02', start: '16:00', tags: ['jishu'] }));
  assert.ok(ev.id);
  assert.equal(sent.at(-1).subs[0], 's');
  const sab = parse(await call('GET', '/api/groups/home', 'tok-sab'));
  assert.deepEqual(sab.unseen, [ev.id]);
  assert.equal(parse(await call('PUT', '/api/groups/home/events/' + ev.id, 'tok-sab', { input: { title: 'x' } })).error, 'Only the person who added this can change it');
  await call('POST', '/api/groups/home/seen', 'tok-sab', { ids: [ev.id] });
  assert.equal(parse(await call('GET', '/api/groups/home', 'tok-nil')).seenBy[ev.id].s, 'seen');
  const r = await call('POST', '/api/groups/home/assistant', 'tok-nil', { text: 'hi' });
  assert.equal(r.statusCode, 503);
  assert.equal((await call('DELETE', '/api/groups/home/events/' + ev.id, 'tok-nil')).statusCode, 200);
  assert.equal(sent.at(-1).title, 'Cancelled: Swim');
});

test('schedule events run the clock', async () => {
  const { handler } = make();
  const r = await handler({ source: 'aws.events', 'detail-type': 'Scheduled Event' });
  assert.deepEqual(Object.keys(r).sort(), ['cleaned', 'draftReminders', 'headsUps', 'nudges']);
});
