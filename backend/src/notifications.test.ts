import assert from 'node:assert/strict';
import test from 'node:test';
import { DeleteCommand, DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { handler } from './api';
import type { AppNotification, MeetupMessage } from './contracts';
import { MemoryTable } from './memory-dynamodb';
import spots from './spots.json';
import * as store from './store';
import { batchNotice, notificationView } from '../../frontend/src/notification-state';

const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const matchId = a + '_' + b;
const meetupTime = new Date(Date.now() + 86_400_000).toISOString();

function setup(t: any) {
  const table = new MemoryTable();
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', table.send);
  for (const id of [a, b]) {
    table.put({ PK: 'USER#' + id, SK: 'FACE_VERIFICATION', email: id + '@campus.edu', verifiedAt: 'now' });
    table.put({ PK: 'USER#' + id, SK: 'PROFILE', userId: id, campus: 'campus.edu', wishlist: [], vibeTags: [] });
    table.put({ PK: 'USER#' + id, SK: 'MATCH#' + matchId, matchId, status: 'CHATTING' });
  }
  table.put({ PK: 'MATCH#' + matchId, SK: 'META', matchId, userA: a, userB: b, status: 'CHATTING', createdAt: '', icebreaker: '' });
  async function call(actor: string, routeKey: string, body?: unknown) {
    await new Promise(resolve => setTimeout(resolve, 2)); // Keep event timestamps distinct.
    const result = await handler({ routeKey, pathParameters: { id: matchId }, body: body && JSON.stringify(body),
      requestContext: { authorizer: { jwt: { claims: { sub: actor, email: actor + '@campus.edu', email_verified: true } } } },
    } as never, {} as never, () => {});
    assert.ok(result && typeof result === 'object' && result.body);
    return { status: result.statusCode, body: JSON.parse(result.body) };
  }
  const inbox = async (actor: string) => (await call(actor, 'GET /notifications')).body as AppNotification[];
  const propose = (actor: string, revision: number) => call(actor, 'PATCH /matches/{id}/meetup', { revision, spot: spots[0], meetupTime });
  const events = async () => (await store.messages(matchId)).map(message => [(message as MeetupMessage).event, (message as MeetupMessage).actorId]);
  return { table, call, inbox, propose, events };
}

test('a proposal notifies only the partner, and their acceptance sets the meetup and notifies the sender', async t => {
  const { table, call, inbox, propose, events } = setup(t);
  const sent = await propose(a, 0);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual([sent.body.draft.userAConfirmed, sent.body.draft.userBConfirmed], [true, false]);
  assert.deepEqual(await inbox(a), []);
  const [notice] = await inbox(b);
  assert.deepEqual([notice.kind, notice.read, notice.matchId, notice.spotName, notice.meetupTime], ['MEETUP_PROPOSED', false, matchId, spots[0].spotName, meetupTime]);
  // The sender confirming again must not complete the meetup alone.
  assert.equal((await call(a, 'POST /matches/{id}/meetup/confirm', { revision: 1 })).body.lockId, undefined);
  await store.confirmMeetup((await store.getMatch(matchId))!, sent.body.draft, b);
  assert.equal(table.get('MATCH#' + matchId, 'META')?.status, 'LOCKED');
  assert.deepEqual((await inbox(a)).map(row => row.kind), ['MEETUP_CONFIRMED']);
  assert.deepEqual(await events(), [['UPDATED', a], ['CONFIRMED', b]]);
});

test('a counter-proposal needs the first sender again, and declining or cancelling reaches the other person', async t => {
  const { call, inbox, propose, events } = setup(t);
  await propose(a, 0);
  const counter = await call(b, 'PATCH /matches/{id}/meetup', { revision: 1, spot: spots[1], meetupTime });
  assert.deepEqual([counter.body.draft.userAConfirmed, counter.body.draft.userBConfirmed], [false, true]);
  assert.equal((await call(a, 'POST /matches/{id}/meetup/reject', { revision: 2 })).status, 200);
  assert.equal((await inbox(b))[0].kind, 'MEETUP_REJECTED');
  await propose(a, 3);
  assert.equal((await call(a, 'POST /matches/{id}/meetup/reject', { revision: 4 })).status, 200);
  assert.equal((await inbox(b))[0].kind, 'MEETUP_CANCELLED');
  assert.deepEqual((await events()).map(([event]) => event), ['UPDATED', 'UPDATED', 'REJECTED', 'UPDATED', 'CANCELLED']);
});

test('notifications can be read and cleared singly or in a batch, only by their owner', async t => {
  const { call, inbox, table } = setup(t);
  for (let i = 0; i < 3; i++) await store.notifyUser(b, { kind: 'REQUEST_RECEIVED' });
  const ids = (await inbox(b)).map(row => row.id);
  assert.equal(ids.length, 3);
  await call(a, 'POST /notifications', { action: 'CLEAR', ids });
  await call(a, 'POST /notifications', { action: 'READ', ids });
  assert.equal((await inbox(b)).filter(row => !row.read).length, 3);
  assert.deepEqual(await inbox(a), []);
  await call(b, 'POST /notifications', { action: 'READ', ids: [ids[0]] });
  assert.equal((await inbox(b)).filter(row => !row.read).length, 2);
  await call(b, 'POST /notifications', { action: 'CLEAR', ids: [ids[0]] });
  assert.deepEqual((await inbox(b)).map(row => row.id), ids.slice(1));
  await call(b, 'POST /notifications', { action: 'CLEAR', ids: ids.slice(1) });
  assert.deepEqual(await inbox(b), []);
  for (const bad of [[], ['PROFILE'], Array(101).fill(ids[0])]) assert.equal((await call(b, 'POST /notifications', { action: 'CLEAR', ids: bad })).status, 400);
  await store.notifyUser(b, { kind: 'REQUEST_RECEIVED' });
  for (const item of table.items.values()) if (item.SK.startsWith('NOTIFICATION#')) item.expiresAt = 1;
  assert.deepEqual(await inbox(b), []);
});

test('popups show one notification in full, combine a batch, and never repeat or show read ones', () => {
  const row = (minute: number, extra: Partial<AppNotification> = {}): AppNotification => ({ id: String(minute), kind: 'MEETUP_PROPOSED',
    createdAt: `2026-12-20T10:0${minute}:00.000Z`, read: false, matchId: 'pair', spotName: 'Library', meetupTime, ...extra });
  const single = batchNotice([row(1)], '')!;
  assert.deepEqual([single.title, single.href], ['New meetup proposal', '/chat/pair/meetup']);
  assert.match(single.description, /Library/);
  const batch = batchNotice([row(3), row(2), row(1)], row(1).createdAt)!;
  assert.deepEqual([batch.title, batch.href, batch.latest], ['2 new notifications', undefined, row(3).createdAt]);
  assert.equal(batchNotice([row(1)], row(1).createdAt), undefined);
  assert.equal(batchNotice([row(1, { read: true })], ''), undefined);
  assert.equal(notificationView(row(1, { kind: 'REQUEST_RECEIVED' })).href, '/wishlist/requests');
});

test('clear all removes older pages too and stays scoped to the signed-in account', async t => {
  const { call, inbox, table } = setup(t);
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  for (const actor of [a, b]) for (let index = 0; index < 125; index++) {
    const createdAt = new Date(Date.UTC(2026, 11, 20, 10, 0, index)).toISOString();
    const id = createdAt + '#11111111-1111-4111-8111-' + String(index).padStart(12, '0');
    table.put({ PK: 'USER#' + actor, SK: 'NOTIFICATION#' + id, id, createdAt, read: false, kind: 'REQUEST_RECEIVED', expiresAt });
  }
  const listed = await inbox(b);
  assert.equal(listed.length, 100);
  assert.ok(listed.every((row, index) => !index || listed[index - 1].createdAt >= row.createdAt));
  assert.equal((await call(b, 'POST /notifications', { action: 'CLEAR_ALL' })).status, 200);
  assert.deepEqual(await inbox(b), []);
  assert.equal([...table.items.values()].filter(item => item.PK === 'USER#' + b && item.SK.startsWith('NOTIFICATION#')).length, 0);
  assert.equal((await inbox(a)).length, 100);
  assert.ok(table.get('USER#' + b, 'PROFILE'));
  assert.equal((await call(b, 'POST /notifications', { action: 'CLEAR_ALL' })).status, 200);
  assert.equal((await call(b, 'POST /notifications', { action: 'CLEAR_ALL', ids: [] })).status, 400);
});

test('clear all follows DynamoDB pagination and deletes only the captured notification snapshot', async t => {
  const deleted: string[] = [];
  const queried: unknown[] = [];
  t.mock.method(DynamoDBDocumentClient.prototype, 'send', async (command: any) => {
    if (command instanceof QueryCommand) {
      assert.equal(command.input.ExpressionAttributeValues![':pk'], 'USER#' + b);
      queried.push(command.input.ExclusiveStartKey);
      return command.input.ExclusiveStartKey ? { Items: [{ id: 'second' }] }
        : { Items: [{ id: 'first' }], LastEvaluatedKey: { PK: 'USER#' + b, SK: 'NOTIFICATION#first' } };
    }
    assert.ok(command instanceof DeleteCommand);
    assert.equal(command.input.Key!.PK, 'USER#' + b);
    deleted.push(command.input.Key!.SK);
    return {};
  });
  await store.clearAllNotifications(b);
  assert.equal(queried.length, 2);
  assert.deepEqual(deleted.sort(), ['NOTIFICATION#first', 'NOTIFICATION#second']);
});
