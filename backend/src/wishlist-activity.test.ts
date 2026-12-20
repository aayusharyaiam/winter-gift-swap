import assert from 'node:assert/strict';
import test from 'node:test';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { declineRequest, pastMeetups, repeatMeetup, saveSwipe, wishlistRequests, type LockRecord, type StoredProfile } from './store';
import { backfillActivity } from '../scripts/backfill-activity';

const actor = '11111111-1111-4111-8111-111111111111';
const sender = '22222222-2222-4222-8222-222222222222';
const profile = (userId: string) => ({ userId, campus: 'campus.edu', email: userId + '@campus.edu',
  wishlist: [{ name: 'Book', category: 'BOOKS' }], vibeTags: ['bookish'], repScore: 100, verifiedSwaps: 0 }) as StoredProfile;

test('request creation and acceptance are atomic with swipes, and rejection only updates an owned pending request', async t => {
  let writes: any[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof TransactWriteCommand) { writes = command.input.TransactItems!; return {}; }
    assert.ok(command instanceof UpdateCommand);
    assert.deepEqual(command.input.Key, { PK: 'USER#' + actor, SK: 'REQUEST#' + sender });
    assert.equal(command.input.ConditionExpression, '#status = :pending');
    assert.equal(command.input.ExpressionAttributeValues![':declined'], 'DECLINED');
    return {};
  });
  assert.equal(await saveSwipe(actor, sender, 'RIGHT', true), true);
  assert.equal(writes[0].Put.Item.SK, 'SWIPE#' + sender);
  assert.deepEqual(writes[1].Update.Key, { PK: 'USER#' + sender, SK: 'REQUEST#' + actor });
  assert.match(writes[1].Update.UpdateExpression, /if_not_exists/);
  assert.equal(await saveSwipe(actor, sender, 'RIGHT', true, true), true);
  assert.equal(writes[0].Put.Item.reply, true);
  assert.deepEqual(writes[2].Update.Key, { PK: 'USER#' + actor, SK: 'REQUEST#' + sender });
  assert.match(writes[2].Update.ConditionExpression, /:pending OR #status = :accepted/);
  await declineRequest(actor, sender);
});

test('request lists exclude matches, blocks and demos and show the recipient decision for outgoing requests', async t => {
  const matched = '33333333-3333-4333-8333-333333333333';
  const blocked = '44444444-4444-4444-8444-444444444444';
  const outgoing = '55555555-5555-4555-8555-555555555555';
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    const input = command.input;
    if (command instanceof QueryCommand) return { Items: input.ExpressionAttributeValues[':prefix'] === 'REQUEST#'
      ? [sender, matched, blocked].map(id => ({ SK: 'REQUEST#' + id, status: 'PENDING', createdAt: '2026-12-01' }))
      : [{ SK: 'SWIPE#' + outgoing, direction: 'RIGHT' }, { SK: 'SWIPE#demo-campus-books', direction: 'RIGHT' }] };
    assert.ok(command instanceof GetCommand);
    const { PK, SK } = input.Key;
    if (SK === 'PROFILE') return { Item: profile(PK.slice(5)) };
    if (SK === 'SWIPE#' + actor) return { Item: { direction: 'RIGHT' } };
    if (SK === 'REQUEST#' + actor) return { Item: { status: 'DECLINED' } };
    if (SK === 'BLOCK#' + blocked) return { Item: {} };
    if (PK.startsWith('MATCH#') && PK.includes(matched)) return { Item: { status: 'CHATTING' } };
    return {};
  });
  const requests = await wishlistRequests(profile(actor));
  assert.deepEqual(requests.incoming.map(row => row.userId), [sender]);
  assert.deepEqual(requests.outgoing.map(row => [row.userId, row.status]), [[outgoing, 'DECLINED']]);
  assert.equal(requests.outgoing[0].initiatedByYou, true);
  assert.equal('email' in requests.incoming[0].peer, false);
});

test('meet again keeps durable links to the original meetup while history excludes active and unrelated locks and secrets', async t => {
  const old = { lockId: 'old', matchId: 'pair', userA: actor, userB: sender, status: 'COMPLETED',
    outcome: 'VERIFIED_SWAP', meetupTime: '2026-12-01T12:00:00Z', hmacSecret: 'private', qrVerified: true,
    spotName: 'Campus cafe', spotAddress: 'Campus', spotLat: 1, spotLng: 2 } as LockRecord;
  const match = { matchId: 'pair', userA: actor, userB: sender, status: 'COMPLETED' as const, activeLockId: old.lockId, createdAt: '', icebreaker: '' };
  let tx: any[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof TransactWriteCommand) { tx = command.input.TransactItems!; return {}; }
    if (command instanceof QueryCommand) return { Items: command.input.ExpressionAttributeValues![':prefix'] === 'MEETUP#'
      ? ['old', 'active', 'unrelated'].map(lockId => ({ lockId })) : [{ matchId: 'pair' }] };
    if (command instanceof GetCommand) {
      const pk = command.input.Key!.PK;
      if (pk === 'LOCK#old') return { Item: old };
      if (pk === 'LOCK#active') return { Item: { ...old, lockId: 'active', status: 'LOCKED' } };
      if (pk === 'LOCK#unrelated') return { Item: { ...old, userA: 'someone', userB: 'else' } };
      return { Item: { ...match, status: 'CHATTING', activeLockId: 'active' } };
    }
    throw new Error('Unexpected command');
  });
  await repeatMeetup(match, old);
  const historyWrites = tx.filter(item => item.Put?.Item?.SK === 'MEETUP#old');
  assert.deepEqual(historyWrites.map(item => item.Put.Item.PK).sort(), ['USER#' + actor, 'USER#' + sender]);
  assert.equal(tx.some(item => item.Delete?.Key?.PK === 'LOCK#old'), false);
  assert.equal(tx.some(item => item.Put?.Item?.PK === 'LOCK#old'), false);
  const history = await pastMeetups(actor);
  assert.deepEqual(history.map(row => row.lock.lockId), ['old']);
  assert.equal(history[0].canMeetAgain, true);
  assert.equal('hmacSecret' in history[0].lock, false);
});

test('activity backfill paginates, recovers older locks and requests, and preserves existing decisions on repeated runs', async t => {
  const records = new Map<string, any>([['USER#' + sender + '/REQUEST#' + actor, { status: 'DECLINED' }]]);
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof ScanCommand) {
      assert.ok(!Object.values(command.input.ExpressionAttributeNames!).includes('hmacSecret'));
      return command.input.ExclusiveStartKey ? { Items: [{ PK: 'USER#' + actor, SK: 'SWIPE#' + sender, direction: 'RIGHT' },
        { PK: 'REPORT#legacy', SK: 'META', reporterId: actor, reportedUserId: sender }] }
        : { Items: [{ PK: 'LOCK#old', SK: 'META', lockId: 'old', matchId: 'pair', userA: actor, userB: sender, meetupTime: '2026-12-01' }], LastEvaluatedKey: { PK: 'next' } };
    }
    assert.ok(command instanceof PutCommand);
    assert.equal(command.input.ConditionExpression, 'attribute_not_exists(PK)');
    const item = command.input.Item!;
    const key = item.PK + '/' + item.SK;
    if (records.has(key)) throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' });
    records.set(key, item);
    return {};
  });
  const db = DynamoDBDocumentClient.from(new (await import('@aws-sdk/client-dynamodb')).DynamoDBClient({}));
  assert.deepEqual(await backfillActivity(db, 'table', false), { candidates: 5, inserted: 0, applied: false });
  assert.equal((await backfillActivity(db, 'table', true)).inserted, 4);
  assert.equal((await backfillActivity(db, 'table', true)).inserted, 0);
  assert.equal(records.get('USER#' + sender + '/REQUEST#' + actor).status, 'DECLINED');
  assert.ok(records.has('USER#' + actor + '/REPORTED#' + sender));
  assert.ok(records.has('USER#' + sender + '/REPORTEDBY#' + actor));
});
