import assert from 'node:assert/strict';
import test from 'node:test';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { handler } from './api';

const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const outsider = '33333333-3333-4333-8333-333333333333';

function setup(t: any, status: string) {
  const match = { matchId: 'pair', userA: a, userB: b, status };
  const counters = new Map<string, number>();
  const state = { match, counters, sent: 0, failCounters: false };
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    const { Key, ExpressionAttributeValues: values } = command.input;
    if (command instanceof TransactWriteCommand) { state.sent++; return {}; }
    if (command instanceof GetCommand) {
      if (Key.SK === 'FACE_VERIFICATION') return { Item: { email: Key.PK.slice(5) + '@campus.edu', verifiedAt: 'now' } };
      if (Key.SK === 'PROFILE') return { Item: { userId: Key.PK.slice(5), campus: 'campus.edu' } };
      if (Key.PK === 'MATCH#pair') return { Item: { ...match } };
      return { Item: counters.has(Key.PK) ? { value: counters.get(Key.PK) } : undefined };
    }
    if (state.failCounters) throw new Error('throttled');
    if (command instanceof DeleteCommand) { counters.delete(Key.PK); return {}; }
    assert.ok(command instanceof UpdateCommand);
    if (Key.PK === 'MATCH#pair') {
      if (match.status !== values[':chatting']) throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' });
      match.status = values[':blocked'];
      return {};
    }
    counters.set(Key.PK, (counters.get(Key.PK) ?? 0) + 1);
    return { Attributes: { value: counters.get(Key.PK) } };
  });
  async function call(actor: string, routeKey: string, body?: unknown) {
    const result = await handler({
      routeKey, pathParameters: { id: 'pair' }, body: body && JSON.stringify(body),
      requestContext: { authorizer: { jwt: { claims: { sub: actor, email: actor + '@campus.edu', email_verified: true } } } },
    } as never, {} as never, () => {});
    assert.ok(result && typeof result === 'object' && result.body);
    return { status: result.statusCode, body: JSON.parse(result.body) };
  }
  const send = (actor: string) => call(actor, 'POST /matches/{id}/messages', { type: 'TEXT', body: 'Hello' });
  const warnings = (actor: string) => call(actor, 'GET /matches/{id}/warnings');
  return { state, send, warnings };
}

test('normal conversation never warns and a reply resets the unanswered count', async t => {
  const { send, warnings } = setup(t, 'CHATTING');
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < 5; i++) assert.equal((await send(a)).status, 201);
    assert.equal((await send(b)).status, 201);
  }
  assert.deepEqual((await warnings(a)).body, { warningCount: 0, banned: false });
});

test('unanswered messages warn from the sixth, close the chat at five warnings and stay private to the sender', async t => {
  const { state, send, warnings } = setup(t, 'CHATTING');
  for (let i = 0; i < 6; i++) await send(a);
  assert.deepEqual((await warnings(a)).body, { warningCount: 1, banned: false });
  assert.deepEqual((await warnings(b)).body, { warningCount: 0, banned: false });
  assert.equal((await warnings(outsider)).status, 403);
  for (let i = 0; i < 4; i++) assert.equal((await send(a)).status, 201);
  assert.equal(state.match.status, 'BLOCKED');
  assert.equal((await send(a)).status, 403);
  assert.deepEqual((await warnings(a)).body, { warningCount: 5, banned: true });
  assert.equal((await warnings(b)).body.banned, false);
});

test('spam warnings never close a confirmed meetup and a tracking failure does not fail a sent message', async t => {
  const { state, send, warnings } = setup(t, 'LOCKED');
  for (let i = 0; i < 12; i++) assert.equal((await send(a)).status, 201);
  assert.equal(state.match.status, 'LOCKED');
  assert.equal((await warnings(a)).body.banned, false);
  t.mock.method(console, 'error', () => {});
  state.failCounters = true;
  assert.equal((await send(a)).status, 201);
});
