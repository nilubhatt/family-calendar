/* Web Push: VAPID keys are made once and kept in the table, so there is nothing to configure. */
'use strict';
const webpush = require('web-push');

async function vapidKeys(db) {
  let k = await db.getSys('VAPID');
  if (!k) {
    const fresh = webpush.generateVAPIDKeys();
    await db.putSys('VAPID', fresh, true);
    k = await db.getSys('VAPID'); // another instance may have won the race
  }
  return k;
}

function pushSender(db, keys, subject) {
  return async function notify(subs, payload) {
    const body = JSON.stringify(payload);
    const sub = typeof subject === 'function' ? await subject() : subject;
    const options = { TTL: 24 * 3600, urgency: 'high', vapidDetails: { subject: sub, publicKey: keys.publicKey, privateKey: keys.privateKey } };
    await Promise.all(subs.map(async (who) => {
      for (const rec of await db.listPush(who)) {
        try { await webpush.sendNotification({ endpoint: rec.endpoint, keys: rec.keys }, body, options); }
        catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) await db.deletePush(who, rec.id); // phone unsubscribed
          else console.warn('push failed', e.statusCode || e.message);
        }
      }
    }));
  };
}
module.exports = { vapidKeys, pushSender };
