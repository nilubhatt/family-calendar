/* DynamoDB single-table storage behind the same interface as memoryDb(). */
'use strict';
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { AppError } = require('../web/js/service.js');

function dynamoDb(tableName, client) {
  const doc = DynamoDBDocumentClient.from(client || new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  const T = tableName;
  const strip = (it) => { if (!it) return it; const o = { ...it }; delete o.PK; delete o.SK; delete o.ttl; return o; };

  async function get(PK, SK) { return strip((await doc.send(new GetCommand({ TableName: T, Key: { PK, SK } }))).Item); }
  async function put(PK, SK, data, extra) { await doc.send(new PutCommand({ TableName: T, Item: { ...data, PK, SK }, ...extra })); }
  async function del(PK, SK) { await doc.send(new DeleteCommand({ TableName: T, Key: { PK, SK } })); }
  async function query(PK, prefix) {
    const out = []; let start;
    do {
      const r = await doc.send(new QueryCommand({ TableName: T, KeyConditionExpression: prefix ? 'PK = :p AND begins_with(SK, :s)' : 'PK = :p',
        ExpressionAttributeValues: prefix ? { ':p': PK, ':s': prefix } : { ':p': PK }, ExclusiveStartKey: start }));
      out.push(...r.Items.map(strip)); start = r.LastEvaluatedKey;
    } while (start);
    return out;
  }
  const isCond = (e) => e && e.name === 'ConditionalCheckFailedException';

  return {
    async getSys(key) { const it = await get('SYS', key); return it ? it.value : undefined; },
    async putSys(key, value, ifAbsent) {
      try { await put('SYS', key, { value }, ifAbsent ? { ConditionExpression: 'attribute_not_exists(PK)' } : {}); return true; }
      catch (e) { if (isCond(e)) return false; throw e; }
    },
    async listGroups() { return query('GROUPS'); },
    async getGroup(gid) { return get('GROUPS', gid); },
    async putGroup(g) { await put('GROUPS', g.gid, g); },
    async getMember(gid, sub) { return get('GROUP#' + gid, 'MEMBER#' + sub); },
    async putMember(m) { await put('GROUP#' + m.gid, 'MEMBER#' + m.sub, m); await put('USER#' + m.sub, 'GROUP#' + m.gid, { gid: m.gid }); },
    async listMembers(gid) { return query('GROUP#' + gid, 'MEMBER#'); },
    async listUserGroups(sub) { return (await query('USER#' + sub, 'GROUP#')).map((x) => x.gid); },
    async putInvite(inv) { await put('EMAIL#' + inv.email, 'INVITE#' + inv.gid, inv); },
    async listInvites(email) { return query('EMAIL#' + email, 'INVITE#'); },
    async deleteInvite(email, gid) { await del('EMAIL#' + email, 'INVITE#' + gid); },
    async listEvents(gid) { return query('GROUP#' + gid, 'EVENT#'); },
    async getEvent(gid, id) { return get('GROUP#' + gid, 'EVENT#' + id); },
    async putEvent(ev, prevRev) {
      const cond = prevRev ? { ConditionExpression: 'rev = :r', ExpressionAttributeValues: { ':r': prevRev } } : { ConditionExpression: 'attribute_not_exists(PK)' };
      try { await put('GROUP#' + ev.groupId, 'EVENT#' + ev.id, ev, cond); }
      catch (e) { if (isCond(e)) throw new AppError(409, 'Someone else just changed this. Refresh and try again.'); throw e; }
    },
    async deleteEventHard(gid, id) { await del('GROUP#' + gid, 'EVENT#' + id); },
    async listSeen(gid) { return query('GROUP#' + gid, 'SEEN#'); },
    async putSeen(r) { await put('GROUP#' + r.gid, 'SEEN#' + r.eventId + '#' + r.sub, r); },
    async listPush(sub) { return query('USER#' + sub, 'PUSH#'); },
    async putPush(sub, rec) { await put('USER#' + sub, 'PUSH#' + rec.id, { ...rec, owner: sub }); },
    async deletePush(sub, id) { await del('USER#' + sub, 'PUSH#' + id); },
    async listPhotos(gid) { return query('GROUP#' + gid, 'PHOTO#'); },
    async listPhotoVersions(gid) {
      // Just the keys and versions, so the minute-by-minute refresh doesn't pull the pictures.
      const r = await doc.send(new QueryCommand({ TableName: T, KeyConditionExpression: 'PK = :p AND begins_with(SK, :s)',
        ExpressionAttributeValues: { ':p': 'GROUP#' + gid, ':s': 'PHOTO#' }, ProjectionExpression: '#k, v', ExpressionAttributeNames: { '#k': 'key' } }));
      return r.Items;
    },
    async putPhoto(p) { await put('GROUP#' + p.gid, 'PHOTO#' + p.key, p); },
    async deletePhoto(gid, key) { await del('GROUP#' + gid, 'PHOTO#' + key); },
    async markSent(gid, key, ttlSec) {
      try {
        await put('GROUP#' + gid, 'SENT#' + key, { at: Date.now() }, { ConditionExpression: 'attribute_not_exists(PK)' });
        if (ttlSec) await put('GROUP#' + gid, 'SENT#' + key, { at: Date.now(), ttl: Math.floor(Date.now() / 1000) + ttlSec });
        return true;
      } catch (e) { if (isCond(e)) return false; throw e; }
    },
  };
}
module.exports = { dynamoDb };
