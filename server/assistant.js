/* Claude turns rough notes, photos, flyers and PDFs into calendar changes.
   It can search the web, then answers with one propose_changes call. */
'use strict';
const Anthropic = require('@anthropic-ai/sdk');
const { systemPrompt } = require('../web/js/prompt.js');

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const nullable = (type, extra) => ({ type: [type, 'null'], ...(extra || {}) });

const PROPOSE_TOOL = {
  name: 'propose_changes',
  description: 'Add, change or cancel events on the family calendar. Call this exactly once, at the end, with every change. ' +
    'Use an empty changes list when nothing should change. Every field must be present; use null for anything that does not apply ' +
    '(for an update, null means keep the current value).',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'changes'],
    properties: {
      summary: { type: 'string', description: 'One or two plain sentences for the parent saying what you did, and anything you were unsure about.' },
      changes: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['action', 'eventId', 'title', 'date', 'endDate', 'allDay', 'start', 'end', 'tags', 'repeatFreq', 'repeatUntil', 'location', 'notes', 'headsUpMinutes'],
          properties: {
            action: { type: 'string', enum: ['create', 'update', 'delete'] },
            eventId: nullable('string', { description: 'Id of the existing event, for update and delete.' }),
            title: nullable('string', { description: 'Short title, like "Jishu early release" or "Date night".' }),
            date: nullable('string', { description: 'Start date, YYYY-MM-DD.' }),
            endDate: nullable('string', { description: 'Last day, YYYY-MM-DD, for multi-day all-day events like a school break.' }),
            allDay: nullable('boolean'),
            start: nullable('string', { description: 'Start time, 24-hour HH:MM, local time.' }),
            end: nullable('string', { description: 'End time, 24-hour HH:MM, local time.' }),
            tags: { type: 'array', items: { type: 'string' }, description: 'Who it is for: tag ids from the list. Empty for an update that keeps them.' },
            repeatFreq: { type: 'string', enum: ['keep', 'none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'yearly'],
              description: 'How it repeats. "none" for a one-off; "keep" leaves an existing event as it is.' },
            repeatUntil: nullable('string', { description: 'Last date of a repeating event, YYYY-MM-DD.' }),
            location: nullable('string'),
            notes: nullable('string', { description: 'Useful details for Sabrina, like what to pack or pickup changes.' }),
            headsUpMinutes: nullable('integer', { description: 'Minutes before the event to remind Sabrina. Null for the default.' }),
          },
        },
      },
    },
  },
};

function contentBlocks(ctx) {
  const blocks = [];
  for (const f of ctx.files || []) {
    const data = String(f.data || '').replace(/^data:[^,]*,/, '');
    if (!data) continue;
    if (f.type === 'application/pdf') blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data }, title: f.name || 'document' });
    else if (/^image\/(jpeg|png|gif|webp)$/.test(f.type)) blocks.push({ type: 'image', source: { type: 'base64', media_type: f.type, data } });
  }
  blocks.push({ type: 'text', text: `From ${ctx.userName}: ${ctx.text || '(see attachments)'}` });
  return blocks;
}

function claudeAssistant(getApiKey) {
  let client;
  return {
    async propose(ctx) {
      if (!client) client = new Anthropic({ apiKey: await getApiKey(), maxRetries: 2, timeout: 10 * 60 * 1000 });
      const messages = [{ role: 'user', content: contentBlocks(ctx) }];
      const params = {
        model: MODEL,
        max_tokens: 16000,
        system: systemPrompt(ctx),
        tools: [
          { type: 'web_search_20260209', name: 'web_search', max_uses: 5,
            user_location: { type: 'approximate', timezone: ctx.tz, country: 'US' } },
          PROPOSE_TOOL,
        ],
      };
      for (let i = 0; i < 6; i++) {
        const res = await client.messages.create({ ...params, messages });
        if (res.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: res.content }); continue; }
        if (res.stop_reason === 'refusal') throw Object.assign(new Error('Claude could not help with that one.'), { status: 422 });
        const call = res.content.find((b) => b.type === 'tool_use' && b.name === 'propose_changes');
        if (call) return { summary: call.input.summary, changes: call.input.changes || [] };
        if (res.stop_reason === 'max_tokens') throw Object.assign(new Error('That was too much to read at once. Try fewer pages.'), { status: 422 });
        // Plain text, no tool call: Claude is asking something.
        const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
        return { summary: '', question: text || 'Could you say a bit more?', changes: [] };
      }
      throw Object.assign(new Error('Claude took too long. Try again.'), { status: 504 });
    },
  };
}

module.exports = { claudeAssistant, systemPrompt, contentBlocks, PROPOSE_TOOL };
