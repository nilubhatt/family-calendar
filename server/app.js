/* One Lambda: serves the web app, the JSON API, and the 5-minute clock.
   Reached through a Lambda Function URL (no 30-second API Gateway limit, so Claude has time to read a PDF). */
'use strict';
const fs = require('fs');
const path = require('path');
const { createService, AppError } = require('../web/js/service.js');

const WEB = path.join(__dirname, '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
  `connect-src 'self' https://cognito-idp.${process.env.AWS_REGION || 'us-east-1'}.amazonaws.com; ` +
  "worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'";

function json(status, body) {
  return { statusCode: status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) };
}

function serveStatic(rawPath) {
  let rel = decodeURIComponent(rawPath || '/').replace(/\\/g, '/');
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(WEB, rel));
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(404, { error: 'Not found' });
  const ext = path.extname(file);
  const binary = ext === '.png' || ext === '.ico' || ext === '.woff2';
  const noCache = ext === '.html' || rel === '/sw.js' || ext === '.webmanifest';
  return {
    statusCode: 200,
    headers: { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': noCache ? 'no-cache' : 'public, max-age=300',
      'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' },
    body: fs.readFileSync(file).toString(binary ? 'base64' : 'utf8'),
    isBase64Encoded: binary,
  };
}

/* deps: { db, verify(headers) -> user|null, assistant, notify, vapidPublicKey, publicConfig, seed } */
function createHandler(depsPromise) {
  let ready;
  async function init() {
    const d = await depsPromise();
    const svc = createService({ db: d.db, notify: d.notify, assistant: d.assistant, vapidPublicKey: d.vapidPublicKey });
    if (d.seed) await svc.ensureSeed(d.seed);
    return { d, svc };
  }

  return async function handler(event) {
    ready = ready || init().catch((e) => { ready = null; throw e; });
    const { d, svc } = await ready;

    // EventBridge schedule: heads-ups, reminders, nudges.
    if (event && (event.source === 'aws.events' || event['detail-type'] || event.tick)) return svc.tick();

    const method = (event.requestContext && event.requestContext.http && event.requestContext.http.method) || event.httpMethod || 'GET';
    const p = event.rawPath || event.path || '/';
    if (!p.startsWith('/api/')) return method === 'GET' ? serveStatic(p) : json(405, { error: 'Method not allowed' });

    try {
      if (p === '/api/config' && method === 'GET') return json(200, d.publicConfig || {});
      const user = await d.verify(event.headers || {});
      if (!user) return json(401, { error: 'Please sign in again' });
      if (d.rememberOrigin && event.headers && event.headers.host) await d.rememberOrigin('https://' + event.headers.host);

      let body = {};
      if (event.body) {
        const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
        try { body = JSON.parse(raw); } catch (e) { return json(400, { error: 'Bad request' }); }
      }
      const q = event.queryStringParameters || {};
      const seg = p.split('/').filter(Boolean).map(decodeURIComponent); // ['api', ...]

      if (p === '/api/me' && method === 'GET') return json(200, await svc.me(user));
      if (p === '/api/push' && method === 'POST') return json(200, await svc.savePush(user, body.subscription));
      if (p === '/api/push' && method === 'DELETE') return json(200, await svc.removePush(user, body.endpoint));

      if (seg[1] === 'groups' && seg[2]) {
        const gid = seg[2];
        const rest = seg.slice(3).join('/');
        if (!rest && method === 'GET') return json(200, await svc.bootstrap(user, gid));
        if (rest === 'events' && method === 'POST') return json(200, await svc.createEvent(user, gid, body));
        if (seg[3] === 'events' && seg[4] && method === 'PUT') return json(200, await svc.updateEvent(user, gid, seg[4], body.input || {}, { scope: body.scope, occurrence: body.occurrence }));
        if (seg[3] === 'events' && seg[4] && method === 'DELETE') return json(200, await svc.deleteEvent(user, gid, seg[4], { scope: q.scope, occurrence: q.occurrence }));
        if (rest === 'approve' && method === 'POST') return json(200, await svc.approve(user, gid, body.ids || []));
        if (rest === 'keep' && method === 'POST') return json(200, await svc.keep(user, gid, body.id));
        if (rest === 'seen' && method === 'POST') return json(200, await svc.markSeen(user, gid, body.ids || []));
        if (rest === 'settings' && method === 'PUT') return json(200, await svc.updateSettings(user, gid, body));
        if (rest === 'assistant' && method === 'POST') return json(200, await svc.runAssistant(user, gid, body));
        if (rest === 'photos' && method === 'GET') return json(200, await svc.getPhotos(user, gid));
        if (seg[3] === 'photos' && seg[4] && method === 'PUT') return json(200, await svc.setPhoto(user, gid, seg[4], body.data));
        if (seg[3] === 'photos' && seg[4] && method === 'DELETE') return json(200, await svc.setPhoto(user, gid, seg[4], null));
      }
      return json(404, { error: 'Not found' });
    } catch (e) {
      if (e instanceof AppError || (e.status && e.status < 600)) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: 'Something went wrong. Try again.' });
    }
  };
}

/* Production wiring, used by Lambda. */
function productionDeps() {
  const { dynamoDb } = require('./db.js');
  const { cognitoVerifier } = require('./auth.js');
  const { claudeAssistant } = require('./assistant.js');
  const { vapidKeys, pushSender } = require('./push.js');
  const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
  const env = process.env;
  return async () => {
    const db = dynamoDb(env.TABLE_NAME);
    let origin = await db.getSys('ORIGIN');
    const keys = await vapidKeys(db);
    const getApiKey = async () => (await new SSMClient({}).send(new GetParameterCommand({ Name: env.CLAUDE_KEY_PARAM, WithDecryption: true }))).Parameter.Value;
    const people = [
      { email: env.PARENT1_EMAIL, name: env.PARENT1_NAME, role: 'parent' },
      { email: env.PARENT2_EMAIL, name: env.PARENT2_NAME, role: 'parent' },
      { email: env.CAREGIVER_EMAIL, name: env.CAREGIVER_NAME, role: 'caregiver' },
    ].filter((x) => x.email);
    return {
      db,
      verify: cognitoVerifier(env.USER_POOL_ID, env.USER_POOL_CLIENT_ID),
      assistant: claudeAssistant(getApiKey),
      // Push services want a contact address; the app's own web address keeps emails out of it.
      notify: pushSender(db, keys, async () => (await db.getSys('ORIGIN')) || 'https://aws.amazon.com'),
      rememberOrigin: async (o) => { if (!origin) { origin = o; await db.putSys('ORIGIN', o); } },
      vapidPublicKey: keys.publicKey,
      publicConfig: { region: env.AWS_REGION, userPoolId: env.USER_POOL_ID, clientId: env.USER_POOL_CLIENT_ID },
      seed: { gid: 'home', name: env.GROUP_NAME || 'Home', tz: env.TIME_ZONE || 'America/Chicago', people },
    };
  };
}

const handler = process.env.AWS_LAMBDA_FUNCTION_NAME ? createHandler(productionDeps()) : null;
module.exports = { handler, createHandler, serveStatic };
