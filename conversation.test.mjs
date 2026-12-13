import assert from 'node:assert/strict';
import test from 'node:test';
import { buildConversation, validateNegotiation } from './conversation.mjs';

const keys = {
  reply: 'demo-reply',
  followUp: 'demo-follow-up',
  commitment: 'demo-commitment',
};

function message(id, day, direction, text) {
  return { id, event_at: `2026-12-${day}T10:00:00.000Z`, direction, text };
}

function transition(previous, source, { replyNeeded = false, ...modelEvidence } = {}) {
  const negotiation = validateNegotiation(modelEvidence, [source], [source.id]);
  return buildConversation({ reply_needed: replyNeeded, negotiation }, previous, [source], keys);
}

function extract(source, kind, topic, status, value, dueDate = null) {
  return {
    kind, topic, status, value, due_date: dueDate, message_id: source.id, quote: source.text,
  };
}

test('a later inbound refreshes the same open reply task and a manager answer closes it', () => {
  const question = message('q1', '01', 'inbound', 'Can you share a brief?');
  const reminder = message('q2', '02', 'inbound', 'Please include a timeline.');
  const answer = message('a1', '03', 'outbound', 'Here is the brief and timeline.');
  const next = message('q3', '04', 'inbound', 'Can we review it together?');

  const first = transition(null, question, { replyNeeded: true });
  const refreshed = transition(first.state, reminder, { replyNeeded: true });
  const closed = transition(refreshed.state, answer, { answered_message_id: answer.id });
  const reopened = transition(closed.state, next, { replyNeeded: true });

  assert.deepEqual(first.tasks, [{ key: 'demo-reply', kind: 'reply' }]);
  assert.deepEqual(refreshed.tasks, first.tasks);
  assert.equal(refreshed.state.reply_task.inboundAt, reminder.event_at);
  assert.deepEqual(closed.closeTasks, first.tasks);
  assert.equal(closed.state.reply_task, null);
  assert.deepEqual(reopened.tasks, [{ key: 'demo-reply-q3', kind: 'reply' }]);
});

test('an old outbound event cannot close a reply task for a newer inbound', () => {
  const question = message('q1', '03', 'inbound', 'Can you share a brief?');
  const oldAnswer = message('a0', '02', 'outbound', 'I sent the previous version.');
  const open = transition(null, question, { replyNeeded: true });
  const late = transition(open.state, oldAnswer, { answered_message_id: oldAnswer.id });

  assert.deepEqual(late.closeTasks, []);
  assert.deepEqual(late.state.reply_task, open.state.reply_task);
  assert.equal(late.state.last_direction, 'inbound');
  assert.equal(late.state.last_event_at, question.event_at);
});

test('waiting sets a three-day deadline, survives repeat events, and clears on a newer reply', () => {
  const request = message('a1', '02', 'outbound', 'Can you confirm the pilot date?');
  const oldMessage = message('q0', '01', 'inbound', 'I will look into it.');
  const reply = message('q1', '03', 'inbound', 'The date works.');

  const initial = transition(null, request, { waiting_message_id: request.id });
  const repeated = transition(initial.state, request, { waiting_message_id: request.id });
  const late = transition(repeated.state, oldMessage);
  const resolved = transition(late.state, reply);

  assert.deepEqual(initial.tasks, []);
  assert.equal(initial.state.waiting.status, 'pending');
  assert.equal(initial.state.waiting.dueAt, '2026-12-05T10:00:00.000Z');
  assert.deepEqual(repeated.state.waiting, initial.state.waiting);
  assert.deepEqual(late.state.waiting, initial.state.waiting);
  assert.equal(resolved.state.waiting, null);
  assert.deepEqual(resolved.closeTasks, [{ key: 'demo-follow-up-a1', kind: 'follow_up' }]);
});

test('a proposal preserves the existing agreement until a newer agreement replaces it', () => {
  const initial = message('m1', '02', 'outbound', 'We agreed on a two-week pilot.');
  const proposal = message('m2', '03', 'inbound', 'Could we use a three-week pilot?');
  const accepted = message('m3', '04', 'outbound', 'Agreed on a three-week pilot.');
  const older = message('m0', '01', 'outbound', 'Agreed on a one-week pilot.');
  const agreement = (source, status, value) => extract(source, 'agreement', 'pilot_length', status, value);

  const first = transition(null, initial, { facts: [agreement(initial, 'agreed', 'two-week')] });
  const proposed = transition(first.state, proposal, { facts: [agreement(proposal, 'proposed', 'three-week')] });
  const revised = transition(proposed.state, accepted, { facts: [agreement(accepted, 'agreed', 'three-week')] });
  const late = transition(revised.state, older, { facts: [agreement(older, 'agreed', 'one-week')] });

  assert.deepEqual(proposed.state.current_facts.map(({ slot, value }) => [slot, value]), [
    ['settled', 'two-week'], ['proposed', 'three-week'],
  ]);
  assert.deepEqual(revised.state.current_facts.map(({ slot, value, changed }) => [slot, value, changed]), [
    ['settled', 'three-week', true],
  ]);
  assert.deepEqual(late.state.current_facts, revised.state.current_facts);
  assert.equal(late.state.last_event_at, accepted.event_at);
});

test('rescheduling a manager commitment reuses its task key and updates the due date', () => {
  const first = message('a1', '02', 'outbound', 'I will send the brief on 2026-12-05.');
  const revision = message('a2', '03', 'outbound', 'I will send the brief on 2026-12-07.');
  const commitment = (source, dueDate) => extract(source, 'commitment', 'brief', 'committed', 'send the brief', dueDate);

  const planned = transition(null, first, { facts: [commitment(first, '2026-12-05')] });
  const revised = transition(planned.state, revision, { facts: [commitment(revision, '2026-12-07')] });

  assert.deepEqual(revised.tasks, [{ ...planned.tasks[0], dueDate: '2026-12-07' }]);
  assert.equal(planned.tasks[0].dueDate, '2026-12-05');
  assert.equal(revised.tasks[0].key, 'demo-commitment-brief');
  assert.equal(revised.state.current_facts[0].changed, true);
});

test('only an explicit and valid date in a manager commitment produces a deadline', () => {
  const valid = message('a1', '02', 'outbound', 'I will send the brief on 2026-12-05.');
  const impossible = message('a2', '03', 'outbound', 'I will send the brief on 2026-02-31.');
  const partner = message('q1', '04', 'inbound', 'I will send the brief on 2026-12-07.');
  const commitment = (source, dueDate) => extract(source, 'commitment', 'brief', 'committed', 'send the brief', dueDate);

  for (const [source, proposedDate] of [
    [valid, '2026-12-06'], [impossible, '2026-02-31'], [partner, '2026-12-07'],
  ]) {
    const result = transition(null, source, { facts: [commitment(source, proposedDate)] });
    assert.equal(result.state.current_facts[0].due_date, null);
    assert.deepEqual(result.tasks, []);
  }
});
