const factTypes = ['commercial_term', 'geo', 'traffic_source', 'agreement', 'commitment'];
const factStatuses = ['confirmed', 'proposed', 'agreed', 'question', 'committed'];
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const followUpDelay = 3 * 24 * 60 * 60 * 1000;

export const negotiationSchema = {
  type: 'object', additionalProperties: false,
  required: ['facts', 'answered_message_id', 'waiting_message_id'],
  properties: {
    answered_message_id: { type: ['string', 'null'] },
    waiting_message_id: { type: ['string', 'null'] },
    facts: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['kind', 'topic', 'status', 'value', 'message_id', 'quote', 'due_date'],
      properties: {
        kind: { type: 'string', enum: factTypes },
        topic: { type: 'string' },
        status: { type: 'string', enum: factStatuses },
        value: { type: 'string' },
        message_id: { type: 'string' },
        quote: { type: 'string' },
        due_date: { type: ['string', 'null'] },
      },
    } },
  },
};

function explicitDate(date, quote) {
  if (typeof date !== 'string' || !datePattern.test(date) || !quote.includes(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

export function validateNegotiation(value, messages, evidence) {
  const byId = new Map(messages.filter(message => evidence.includes(message.id)).map(message => [message.id, message]));
  const outbound = id => byId.get(id)?.direction === 'outbound' ? id : null;
  const facts = [];
  for (const fact of (Array.isArray(value?.facts) ? value.facts : []).slice(0, 12)) {
    if (!fact || !factTypes.includes(fact.kind) || !factStatuses.includes(fact.status) ||
        typeof fact.topic !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(fact.topic) ||
        typeof fact.value !== 'string' || !fact.value.trim() || fact.value.length > 200 ||
        typeof fact.quote !== 'string' || !fact.quote.trim() || fact.quote.length > 280 ||
        !fact.quote.includes(fact.value)) continue;
    const message = byId.get(fact.message_id);
    if (!message?.text.includes(fact.quote)) continue;
    const due = fact.kind === 'commitment' && fact.status === 'committed' && message.direction === 'outbound'
      ? explicitDate(fact.due_date, fact.quote) : null;
    facts.push({
      kind: fact.kind, topic: fact.topic, status: fact.status, value: fact.value, quote: fact.quote,
      message_id: fact.message_id, observed_at: message.event_at, due_date: due,
    });
  }
  return { facts, answered_message_id: outbound(value?.answered_message_id), waiting_message_id: outbound(value?.waiting_message_id) };
}

export function buildConversation(analysis, previous, messages, keys) {
  const recentFacts = [...analysis.negotiation.facts].sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
  const latest = messages.at(-1);
  const inbound = messages.filter(message => message.direction === 'inbound').at(-1);
  const answer = messages.find(message => message.id === analysis.negotiation.answered_message_id);
  const waitingMessage = messages.find(message => message.id === analysis.negotiation.waiting_message_id);
  const currentFacts = new Map((previous?.current_facts ?? []).map(fact => [`${fact.kind}:${fact.topic}:${fact.slot}`, fact]));
  const commitments = new Map();
  for (const fact of recentFacts) {
    const slot = ['confirmed', 'agreed', 'committed'].includes(fact.status) ? 'settled' : fact.status;
    const index = `${fact.kind}:${fact.topic}:${slot}`;
    const stored = currentFacts.get(index);
    if (stored?.observed_at && Date.parse(stored.observed_at) > Date.parse(fact.observed_at)) continue;
    const changed = slot === 'settled' && stored && (stored.value !== fact.value || stored.due_date !== fact.due_date);
    currentFacts.delete(index);
    currentFacts.set(index, { ...fact, slot, ...(changed || stored?.changed ? { changed: true } : {}) });
    if (slot === 'settled') {
      for (const pending of ['proposed', 'question']) {
        const key = `${fact.kind}:${fact.topic}:${pending}`;
        if (Date.parse(currentFacts.get(key)?.observed_at) <= Date.parse(fact.observed_at)) currentFacts.delete(key);
      }
    }
    if (fact.due_date) {
      commitments.set(fact.topic, { key: `${keys.commitment}-${fact.topic}`, kind: 'commitment', summary: fact.value, dueDate: fact.due_date });
    }
  }
  const tasks = [];
  const closeTasks = [];
  let reply = previous?.reply_task ?? (previous?.reply_needed && !('reply_task' in previous)
    ? { key: keys.reply, inboundAt: previous.last_event_at } : null);
  const priorReplyKey = reply?.key;
  if (reply && answer && latest === answer && (!reply.inboundAt || Date.parse(answer.event_at) > Date.parse(reply.inboundAt))) {
    closeTasks.push({ key: reply.key, kind: 'reply' });
    reply = null;
  }
  if (analysis.reply_needed && inbound) {
    reply = {
      key: priorReplyKey ?? (previous?.reply_cycle_started ? `${keys.reply}-${inbound.id}` : keys.reply),
      inboundAt: new Date(Math.max(Date.parse(inbound.event_at), Date.parse(reply?.inboundAt) || 0)).toISOString(),
    };
    tasks.push({ key: reply.key, kind: 'reply' });
  }
  let waiting = previous?.waiting ?? null;
  if (waiting && inbound && Date.parse(inbound.event_at) > Date.parse(waiting.since)) {
    closeTasks.push({ key: waiting.key, kind: 'follow_up' });
    waiting = null;
  }
  if (!waiting && waitingMessage && latest === waitingMessage && Number.isFinite(Date.parse(waitingMessage.event_at)) &&
      (!previous?.last_event_at || Date.parse(waitingMessage.event_at) > Date.parse(previous.last_event_at))) {
    const since = waitingMessage.event_at;
    const dueAt = new Date(Date.parse(since) + followUpDelay).toISOString();
    waiting = { key: `${keys.followUp}-${waitingMessage.id}`, since, dueAt, afterId: waitingMessage.id, status: 'pending', attempts: 0 };
  }
  tasks.push(...commitments.values());
  const isLatest = Date.parse(latest.event_at) >= (Date.parse(previous?.last_event_at) || 0);
  const state = {
    ...analysis,
    current_facts: [...currentFacts.values()].slice(-40),
    last_event_at: new Date(Math.max(Date.parse(latest.event_at), Date.parse(previous?.last_event_at) || 0)).toISOString(),
    last_direction: isLatest ? latest.direction : previous.last_direction,
    next_commitment: tasks.find(task => task.kind === 'commitment')?.summary,
    reply_task: reply,
    reply_cycle_started: Boolean(reply || previous?.reply_cycle_started || priorReplyKey),
    waiting,
  };
  return { state, tasks, closeTasks };
}
