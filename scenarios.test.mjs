import assert from 'node:assert/strict';
import test from 'node:test';
import { validateNegotiation } from './conversation.mjs';
import { createDemoPipeline, runScenario, scenarios } from './scenarios.mjs';

test('approved message yields one open reply task and a draft', () => {
  const result = runScenario('reply');
  assert.equal(result.status, 'created');
  assert.equal(result.analysisRuns, 1);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].kind, 'reply');
  assert.equal(result.tasks[0].status, 'Open');
  assert.ok(result.tasks[0].draft);
});

test('replaying the same event preserves the task and skips analysis', () => {
  const first = runScenario('reply');
  const replay = runScenario('replay');
  assert.equal(replay.status, 'replayed');
  assert.equal(replay.analysisRuns, 1);
  assert.deepEqual(replay.tasks, first.tasks);
});

test('ambiguous matches create one review on repeat without reading the message text', () => {
  const run = createDemoPipeline(() => assert.fail('Unexpected analysis'));
  const input = {
    ...scenarios.review,
    message: { id: 'demo-review', get text() { assert.fail('Unexpected text access'); } },
  };
  assert.equal(run(input).status, 'review');
  const result = run(input);
  assert.equal(result.analysisRuns, 0);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].kind, 'review');
});

test('unapproved chat is blocked before reading even the event ID', () => {
  const run = createDemoPipeline(() => assert.fail('Unexpected analysis'));
  const input = { ...scenarios.blocked };
  Object.defineProperty(input, 'message', { get() { assert.fail('Unexpected message access'); } });
  assert.deepEqual(run(input), {
    status: 'blocked', summary: 'Chat approval is required before reading the message.',
    analysisRuns: 0, tasks: [],
  });
});

test('a model quote absent from the source is discarded', () => {
  const source = scenarios.reply.message;
  const fact = {
    kind: 'agreement', topic: 'pilot_brief', status: 'question', value: 'Monday',
    quote: 'Could you send the pilot brief by Monday?', message_id: source.id,
  };
  const input = { facts: [fact] };
  assert.deepEqual(validateNegotiation(input, [source], [source.id]).facts, []);
  const matchingFact = { ...fact, value: 'Friday', quote: 'Could you send the pilot brief by Friday?' };
  assert.equal(validateNegotiation({ facts: [matchingFact] }, [source], [source.id]).facts.length, 1);
});
