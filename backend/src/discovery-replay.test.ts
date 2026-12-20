import assert from 'node:assert/strict';
import test from 'node:test';
import { DynamoDBDocumentClient, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { handler } from './api';
import { MemoryTable } from './memory-dynamodb';
import { deterministicFeatures } from './vibe';
import { demoProfileIds } from './demo-profiles';
import { addMessage } from './store';
import { budgetGroup, budgetCeiling, type BudgetTier } from './contracts';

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
      if (command.input.IndexName) return { Items: [...table.items.values()].filter(item => item.SK === 'PROFILE' &&
        command.input.ExpressionAttributeValues?.[':partition'] === `CAMPUS#${item.campus}#TIER#${budgetGroup(item.budgetTier)}`) };
      if (command.input.ExpressionAttributeValues?.[':pk'] && !command.input.ExpressionAttributeValues?.[':prefix']) return { Items: [...table.items.values()]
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
  async function call(actor: string, routeKey: string, body?: unknown, id = pair, queryStringParameters?: Record<string, string>) {
    await new Promise(resolve => setTimeout(resolve, 2));
    const result = await handler({ routeKey, pathParameters: { id }, body: body && JSON.stringify(body), queryStringParameters,
      requestContext: { authorizer: { jwt: { claims: { sub: actor, email: actor + '@campus.edu', email_verified: true } } } },
    } as never, {} as never, () => {});
    assert.ok(result && typeof result === 'object' && result.body);
    return { status: result.statusCode, body: JSON.parse(result.body) };
  }
  const swipe = (actor: string, targetId: string, direction: 'LEFT' | 'RIGHT') => call(actor, 'POST /swipes', { targetId, direction });
  const real = async (actor: string) => {
    const result = await call(actor, 'GET /deck');
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.filter((card: any) => !card.isDemo).map((card: any) => card.userId);
  };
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

test('a rematch starts with an empty DM even after a long old thread, and fresh messages and cursors stay in the new conversation', async t => {
  const { table, call, swipe } = setup(t);
  let oldCursor = '';
  for (let index = 0; index < 120; index++) {
    const createdAt = new Date(Date.UTC(2026, 0, 1, 1, 0, index)).toISOString();
    const id = createdAt + '#33333333-3333-4333-8333-333333333333';
    oldCursor = id;
    table.put({ PK: 'MATCH#' + pair, SK: 'MSG#' + id, id, createdAt, senderId: a, body: 'Old conversation', type: 'TEXT' });
  }
  table.put({ PK: 'USER#' + a, SK: 'MEETUP#archive', lockId: 'archive' });
  assert.equal((await call(a, 'GET /matches/{id}/messages')).body.length, 100);
  await call(a, 'POST /matches/{id}/unmatch', {});
  assert.equal((await call(a, 'GET /matches/{id}/messages')).status, 403);
  await swipe(a, b, 'RIGHT');
  await swipe(b, a, 'RIGHT');
  assert.deepEqual((await call(a, 'GET /matches/{id}/messages')).body, []);
  assert.deepEqual((await call(b, 'GET /matches/{id}/messages', undefined, pair, { after: oldCursor })).body, []);
  const sent = await call(a, 'POST /matches/{id}/messages', { type: 'TEXT', body: 'A fresh hello' });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const page = await call(b, 'GET /matches/{id}/messages', undefined, pair, { after: oldCursor });
  assert.deepEqual(page.body.map((row: any) => row.body), ['A fresh hello']);
  assert.deepEqual((await call(b, 'GET /matches/{id}/messages', undefined, pair, { after: sent.body.id })).body, []);
  assert.ok(table.get('USER#' + a, 'MEETUP#archive'));
  const stale = { id: oldCursor, createdAt: old, senderId: a, body: 'Stale in-flight message' };
  await assert.rejects(addMessage(pair, stale, b, old), { name: 'TransactionCanceledException' });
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

test('Discover publishes saved names and actual budgets while filters obey the caller’s wishlist ceiling', async t => {
  const { table, call } = setup(t, 'UNMATCHED');
  const base = table.get('USER#' + b, 'PROFILE')!;
  table.put({ ...base, displayName: 'Krish', interests: 'Private interests', location: { state: 'Bihar', city: 'Patna', college: 'Private college' } });
  const peers = [
    ['33333333-3333-4333-8333-333333333333', 'UNDER_300', 'Ananya'],
    ['44444444-4444-4444-8444-444444444444', '700_1000', 'Kabir'],
    ['55555555-5555-4555-8555-555555555555', '700_PLUS', 'Meera'],
  ] as const;
  for (const [id, budgetTier, displayName] of peers) {
    table.put({ ...base, PK: 'USER#' + id, userId: id, email: id + '@campus.edu', budgetTier, displayName });
    table.put({ PK: 'USER#' + id, SK: 'FACE_VERIFICATION', email: id + '@campus.edu', verifiedAt: old });
  }
  const all = await call(a, 'GET /deck', undefined, pair, { budgetTier: 'ALL' });
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.ok(all.body.every((card: any) => budgetCeiling[card.budgetTier as BudgetTier] <= 700));
  assert.deepEqual(all.body.filter((card: any) => !card.isDemo).map((card: any) => card.userId).sort(), [b, peers[0][0]].sort());
  const krish = all.body.find((card: any) => card.userId === b);
  assert.equal(krish.displayName, 'Krish');
  assert.equal(krish.budgetTier, '300_700');
  for (const key of ['email', 'age', 'location', 'interests', 'vibe', 'features']) assert.equal(key in krish, false);
  const lower = await call(a, 'GET /deck', undefined, pair, { budgetTier: 'UNDER_300' });
  assert.equal(lower.status, 200);
  assert.ok(lower.body.every((card: any) => card.budgetTier === 'UNDER_300'));
  assert.equal((await call(a, 'GET /deck')).body.filter((card: any) => !card.isDemo).length, 1);
  const above = await call(a, 'GET /deck', undefined, pair, { budgetTier: '700_1000' });
  assert.equal(above.status, 400);
  assert.equal(above.body.error.code, 'BUDGET_FILTER_TOO_HIGH');
  assert.equal((await call(a, 'GET /deck', undefined, pair, { budgetTier: 'unsupported' })).status, 400);
  assert.equal(table.get('USER#' + a, 'PROFILE')?.budgetTier, '300_700');
  assert.equal((await call(a, 'POST /swipes', { targetId: peers[0][0], direction: 'RIGHT' })).status, 403);
  await call(b, 'PATCH /profile/details', { displayName: 'Krish Agarwal', age: 22, interests: 'Private interests' });
  assert.equal((await call(a, 'GET /deck')).body.find((card: any) => card.userId === b).displayName, 'Krish Agarwal');
});
