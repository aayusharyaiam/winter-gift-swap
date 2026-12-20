import assert from 'node:assert/strict';
import test from 'node:test';
import { DynamoDBDocumentClient, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { handler } from './api';
import { MemoryTable } from './memory-dynamodb';
import { deterministicFeatures } from './vibe';
import { demoProfileIds } from './demo-profiles';

const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const pair = a + '_' + b;
const old = '2026-01-01T00:00:00.000Z';
const closed = '2026-01-02T00:00:00.000Z';

function setup(t: any, status: 'CHATTING' | 'UNMATCHED' = 'CHATTING') {
  const table = new MemoryTable();
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Offline test provider'); });
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof QueryCommand) {
      if (command.input.IndexName) return { Items: [...table.items.values()].filter(item => item.SK === 'PROFILE') };
      if (!command.input.ExpressionAttributeValues?.[':prefix']) return { Items: [...table.items.values()]
        .filter(item => item.PK === command.input.ExpressionAttributeValues?.[':pk']) };
    }
    return table.send(command);
  });
  const vibe = { version: 1 as const, answers: [1, 2, 3, 4, 5], hobbies: ['Reading'] };
  const wishlist = [{ name: 'Book', category: 'BOOKS' as const }];
  for (const [actor, peer] of [[a, b], [b, a]]) {
    table.put({ PK: 'USER#' + actor, SK: 'PROFILE', userId: actor, email: actor + '@campus.edu', campus: 'campus.edu', age: 22,
      vibe, features: deterministicFeatures(wishlist, vibe), wishlist, vibeTags: ['bookish'], budgetTier: '300_700',
      repScore: 100, verifiedSwaps: 0, createdAt: old, updatedAt: old, priorityBoost: false });
    table.put({ PK: 'USER#' + actor, SK: 'FACE_VERIFICATION', email: actor + '@campus.edu', verifiedAt: old });
    table.put({ PK: 'USER#' + actor, SK: 'MATCH#' + pair, matchId: pair, otherUserId: peer, status });
    table.put({ PK: 'USER#' + actor, SK: 'SWIPE#' + peer, direction: 'RIGHT', createdAt: old });
  }
  table.put({ PK: 'MATCH#' + pair, SK: 'META', matchId: pair, userA: a, userB: b, status, createdAt: old, icebreaker: '' });
  if (status === 'UNMATCHED') table.put({ PK: 'MATCH#' + pair, SK: 'UNMATCH#' + a, createdAt: closed });
  async function call(actor: string, routeKey: string, body?: unknown, id = pair) {
    await new Promise(resolve => setTimeout(resolve, 2));
    const result = await handler({ routeKey, pathParameters: { id }, body: body && JSON.stringify(body),
      requestContext: { authorizer: { jwt: { claims: { sub: actor, email: actor + '@campus.edu', email_verified: true } } } },
    } as never, {} as never, () => {});
    assert.ok(result && typeof result === 'object' && result.body);
    if (routeKey === 'GET /deck') assert.equal(result.statusCode, 200, result.body);
    return { status: result.statusCode, body: JSON.parse(result.body) };
  }
  const swipe = (actor: string, targetId: string, direction: 'LEFT' | 'RIGHT') => call(actor, 'POST /swipes', { targetId, direction });
  const real = async (actor: string) => (await call(actor, 'GET /deck')).body.filter((card: any) => !card.isDemo).map((card: any) => card.userId);
  return { table, call, swipe, real };
}

test('unmatched partners return, need fresh mutual consent to rematch, and can unmatch again without losing history', async t => {
  const { table, call, swipe, real } = setup(t);
  table.put({ PK: 'USER#' + a, SK: 'MEETUP#old', lockId: 'old' });
  table.put({ PK: 'MATCH#' + pair, SK: 'MSG#old', id: 'old', body: 'Previous conversation' });
  assert.deepEqual(await real(a), []);
  assert.equal((await call(a, 'POST /matches/{id}/unmatch', {})).status, 200);
  assert.equal(table.get('USER#' + a, 'SWIPE#' + b), undefined);
  assert.equal(table.get('USER#' + b, 'SWIPE#' + a), undefined);
  assert.deepEqual(await real(a), [b]);
  assert.deepEqual(await real(b), [a]);
  assert.equal((await swipe(a, b, 'RIGHT')).body.matched, false);
  assert.deepEqual(await real(a), [b]);
  assert.equal((await swipe(b, a, 'RIGHT')).body.matched, true);
  assert.equal(table.get('MATCH#' + pair, 'META')?.status, 'CHATTING');
  assert.equal(table.get('MATCH#' + pair, 'UNMATCH#' + a), undefined);
  assert.ok(table.get('USER#' + a, 'MEETUP#old'));
  assert.ok(table.get('MATCH#' + pair, 'MSG#old'));
  assert.deepEqual(await real(a), []);
  assert.equal((await call(a, 'POST /matches/{id}/unmatch', {})).status, 200);
  assert.equal(table.get('MATCH#' + pair, 'META')?.status, 'UNMATCHED');
});

test('legacy unmatched swipes cannot silently rematch and a fresh request can be accepted from Requests', async t => {
  const { call, swipe, real } = setup(t, 'UNMATCHED');
  assert.deepEqual(await real(a), [b]);
  assert.equal((await swipe(a, b, 'RIGHT')).body.matched, false);
  const requests = await call(b, 'GET /wishlist/requests');
  assert.equal(requests.body.incoming[0].userId, a);
  const accepted = await call(b, 'POST /wishlist/requests/{id}', { decision: 'ACCEPT' }, a);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.matched, true);
  assert.deepEqual(await real(a), []);
});

test('reports keep both users out of each other’s discovery and stale swipe attempts are refused', async t => {
  const { call, real, swipe } = setup(t, 'UNMATCHED');
  assert.equal((await call(a, 'POST /reports', { reportedUserId: b, reason: 'OTHER' })).status, 201);
  assert.deepEqual(await real(a), []);
  assert.deepEqual(await real(b), []);
  assert.equal((await swipe(a, b, 'RIGHT')).status, 403);
  assert.equal((await swipe(b, a, 'RIGHT')).status, 403);
});

test('withdrawing a request while the other person accepts cannot create a match', async t => {
  const { table, swipe } = setup(t, 'UNMATCHED');
  await swipe(a, b, 'RIGHT');
  const send = table.send;
  table.send = async command => {
    if (command instanceof TransactWriteCommand && command.input.TransactItems?.some(item => item.Put?.Item?.PK === 'MATCH#' + pair)) {
      table.put({ PK: 'USER#' + a, SK: 'SWIPE#' + b, direction: 'LEFT', createdAt: new Date().toISOString() });
    }
    return send(command);
  };
  assert.equal((await swipe(b, a, 'RIGHT')).status, 409);
  assert.equal(table.get('MATCH#' + pair, 'META')?.status, 'UNMATCHED');
});

test('all demo choices replay on refresh and passing a pending real request withdraws it without hiding the profile', async t => {
  const { call, swipe, table, real } = setup(t, 'UNMATCHED');
  for (const id of demoProfileIds) table.put({ PK: 'USER#' + a, SK: 'SWIPE#' + id, direction: 'RIGHT', createdAt: old });
  const first = (await call(a, 'GET /deck')).body;
  assert.equal(first.filter((card: any) => card.isDemo).length, 3);
  assert.ok(first[0].isDemo && first[1].isDemo);
  for (const card of first.filter((card: any) => card.isDemo)) {
    assert.equal((await swipe(a, card.userId, 'LEFT')).status, 200);
  }
  assert.equal((await call(a, 'GET /deck')).body.filter((card: any) => card.isDemo).length, 3);
  await swipe(a, b, 'RIGHT');
  assert.equal((await call(b, 'GET /wishlist/requests')).body.incoming.length, 1);
  assert.equal((await swipe(a, b, 'LEFT')).status, 200);
  assert.equal((await call(b, 'GET /wishlist/requests')).body.incoming.length, 0);
  assert.deepEqual(await real(a), [b]);
});
