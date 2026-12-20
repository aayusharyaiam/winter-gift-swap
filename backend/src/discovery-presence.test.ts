import assert from 'node:assert/strict';
import test from 'node:test';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { deck, saveSwipe, onlineNow, recordPresence, type StoredProfile } from './store';
import { deterministicFeatures } from './vibe';
import { demoProfileIds } from './demo-profiles';

const vibe = { version: 1 as const, answers: [1, 2, 3, 4, 5], hobbies: ['Reading'] };
const wishlist = [{ name: 'Book', category: 'BOOKS' as const }];
const owner = { userId: 'owner', email: 'owner@campus.edu', campus: 'campus.edu', age: 22, wishlist, vibe,
  features: deterministicFeatures(wishlist, vibe), vibeTags: ['bookish'], budgetTier: '300_700',
  repScore: 100, verifiedSwaps: 0, surpriseIdeas: [], aiFallback: true, updatedAt: '', createdAt: '', priorityBoost: false } as StoredProfile;

test('passed, pending and unmatched people return in vibe order; active matches, blocks and reports stay excluded', async t => {
  const candidates = ['passed', 'accepted', 'unmatched', 'matched', 'blocked', 'blockedBy', 'reported', 'other'].map(userId => ({ ...owner, userId, email: userId + '@campus.edu',
    ...(userId === 'other' && { vibe: { ...vibe, answers: [5, 4, 3, 2, 1] } }) }));
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof GetCommand) {
      const { PK, SK } = command.input.Key!;
      if (SK === 'FACE_VERIFICATION') return { Item: { email: String(PK).slice(5) + '@campus.edu', verifiedAt: 'now' } };
      if (PK === 'MATCH#matched_owner') return { Item: { status: 'CHATTING' } };
      if (PK === 'MATCH#owner_unmatched') return { Item: { status: 'UNMATCHED' } };
      if (PK === 'USER#blockedBy' && SK === 'BLOCK#owner') return { Item: {} };
      return {};
    }
    if (command instanceof QueryCommand) {
      if (command.input.IndexName) return { Items: candidates };
      if (command.input.ExpressionAttributeValues?.[':prefix'] === 'REVIEW#') return { Items: [] };
      return { Items: [{ SK: 'SWIPE#passed', direction: 'LEFT' }, { SK: 'SWIPE#accepted', direction: 'RIGHT' },
        { SK: 'BLOCK#blocked' }, { SK: 'REPORTED#reported' }, { SK: 'MATCH#owner_unmatched', otherUserId: 'unmatched' }] };
    }
    throw new Error('Unexpected command');
  });
  const cards = await deck(owner, 10);
  assert.deepEqual(cards.filter(card => !card.isDemo).map(card => card.userId), ['accepted', 'passed', 'unmatched', 'other']);
  assert.equal(cards.filter(card => card.isDemo).length, 3);
  assert.ok(cards.filter(card => card.isDemo).every(card => demoProfileIds.includes(card.userId)));
  assert.deepEqual((await deck(owner, 10)).filter(card => !card.isDemo).map(card => card.userId), cards.filter(card => !card.isDemo).map(card => card.userId));
});

test('replayed demo or pending wishlists can be saved and passed again', async t => {
  let previous: string | undefined;
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: PutCommand) => {
    previous = command.input.Item?.direction;
    return {};
  });
  assert.equal(await saveSwipe('owner', 'peer', 'LEFT'), true);
  assert.equal(await saveSwipe('owner', 'peer', 'RIGHT'), true);
  assert.equal(await saveSwipe('owner', 'peer', 'LEFT'), true);
  assert.equal(previous, 'LEFT');
});

test('presence expires and one hidden tab does not hide another active tab', async t => {
  const now = Math.floor(Date.now() / 1000);
  let sessions = [{ lastActiveAt: 0 }, { lastActiveAt: now - 30 }];
  let item: any;
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof QueryCommand) return { Items: sessions };
    if (command instanceof PutCommand) { item = command.input.Item; return {}; }
    throw new Error('Unexpected command');
  });
  assert.equal(await onlineNow('owner'), true);
  sessions = [{ lastActiveAt: now - 91 }];
  assert.equal(await onlineNow('owner'), false);
  await recordPresence('owner', 'tab-a', true);
  assert.equal(item.PK, 'USER#owner');
  assert.equal(item.SK, 'PRESENCE#tab-a');
  assert.ok(item.expiresAt > now);
  await recordPresence('owner', 'tab-a', false);
  assert.equal(item.lastActiveAt, 0);
});

test('AI demo swipes are stored as demo choices without creating human matches', async t => {
  const { handler } = await import('./api');
  const actor = '11111111-1111-4111-8111-111111111111';
  let swipe: any;
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof GetCommand) {
      if (command.input.Key?.SK === 'FACE_VERIFICATION') return { Item: { email: 'student@campus.edu', verifiedAt: 'now' } };
      return { Item: { ...owner, userId: actor, email: 'student@campus.edu' } };
    }
    if (command instanceof PutCommand) { swipe = command.input.Item; return {}; }
    throw new Error('Demo swipe attempted an unexpected match operation');
  });
  const result = await handler({
    routeKey: 'POST /swipes', body: JSON.stringify({ targetId: demoProfileIds[0], direction: 'RIGHT' }),
    requestContext: { authorizer: { jwt: { claims: { sub: actor, email: 'student@campus.edu', email_verified: true } } } },
  } as never, {} as never, () => {});
  assert.ok(result && typeof result === 'object' && result.body);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(result.body), { matched: false, demo: true });
  assert.equal(swipe.SK, 'SWIPE#' + demoProfileIds[0]);
  assert.equal(swipe.PK, 'USER#' + actor);
});
