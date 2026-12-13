import { buildConversation, validateNegotiation } from './conversation.mjs';

const message = Object.freeze({
  id: 'demo-101',
  direction: 'inbound',
  event_at: '2026-12-01T10:00:00Z',
  text: 'Could you send the pilot brief by Friday? We can review it next week.',
});
const keys = {
  reply: 'demo-reply',
  followUp: 'demo-follow-up',
  commitment: 'demo-commitment',
};

export const scenarios = {
  reply: {
    label: 'New partner message',
    detail: 'An approved chat with one matching contact.',
    message,
    policy: 'allowed',
    matches: 1,
  },
  replay: {
    label: 'Duplicate delivery',
    detail: 'The same event arrives twice.',
    message,
    policy: 'allowed',
    matches: 1,
  },
  review: {
    label: 'Ambiguous contact',
    detail: 'Two contacts could match this chat.',
    message,
    policy: 'allowed',
    matches: 2,
  },
  blocked: {
    label: 'Unapproved chat',
    detail: 'This chat has no access approval.',
    message,
    policy: 'unknown',
    matches: 1,
  },
};

export function createDemoPipeline(analyze) {
  const processed = new Set();
  const tasks = new Map();
  let analysisRuns = 0;
  return input => {
    const snapshot = (status, summary) => ({
      status, summary, analysisRuns, tasks: [...tasks.values()],
    });

    if (input.policy !== 'allowed') {
      return snapshot('blocked', 'Chat approval is required before reading the message.');
    }

    const eventId = input.message.id;
    if (processed.has(eventId)) {
      return snapshot('replayed', 'This event was already processed. The original task is still open.');
    }

    if (input.matches !== 1) {
      const key = `demo-review-${eventId}`;
      tasks.set(key, { key, kind: 'review', title: 'Verify the partner contact', status: 'Open' });
      return snapshot('review', 'A manager can resolve the contact match before analysis.');
    }

    const messages = [input.message];
    const analysis = analyze(input.message);
    analysisRuns += 1;
    const negotiation = validateNegotiation(analysis.negotiation, messages, [eventId]);
    const result = buildConversation({ ...analysis, negotiation }, null, messages, keys);
    for (const task of result.tasks) {
      tasks.set(task.key, {
        ...task, title: 'Send the pilot brief', status: 'Open', draft: analysis.draft_reply,
      });
    }
    processed.add(eventId);
    return snapshot('created', analysis.summary);
  };
}

function fixtureAnalysis(source) {
  return {
    summary: 'The partner asked for the pilot brief by Friday and expects to review it next week.',
    reply_needed: true,
    draft_reply: 'Thanks for the note. I’ll share the pilot brief by Friday so you can review it next week.',
    negotiation: {
      facts: [{
        kind: 'agreement', topic: 'pilot_brief', status: 'question',
        value: 'pilot brief', quote: 'Could you send the pilot brief by Friday?',
        message_id: source.id, due_date: null,
      }],
    },
  };
}

export function runScenario(name) {
  const run = createDemoPipeline(fixtureAnalysis);
  const initial = run(scenarios[name]);
  return name === 'replay' ? run(scenarios[name]) : initial;
}
