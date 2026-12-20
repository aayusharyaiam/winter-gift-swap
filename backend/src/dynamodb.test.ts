import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { handler } from './api';
import type { LockView, Outcome, ProposalMessage, Spot, Wishlist } from './contracts';
import * as store from './store';
import { makeQr } from './trust';
import spots from './spots.json';

const endpoint = process.env.DYNAMODB_ENDPOINT;
const venue: Spot = spots[0];
const wishlist: Wishlist = [
  { name: 'Novel', category: 'BOOKS' },
  { name: 'Cocoa', category: 'SNACKS' },
  { name: 'Notebook', category: 'STATIONERY' },
];

test('local DynamoDB exercises the four atomic outcomes, presence privacy, and blocking an active lock',
  { skip: !endpoint, timeout: 25_000 }, async () => {
    assert.match(endpoint!, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/, 'Use a local DynamoDB endpoint for this test.');
    const client = new DynamoDBClient({ endpoint });
    const doc = DynamoDBDocumentClient.from(client);
    const table = 'FrostSwapIntegration' + process.pid;
    process.env.TABLE_NAME = table;
    process.env.DEMO_MODE_ENABLED = 'true';
    await client.send(new CreateTableCommand({
      TableName: table, BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: ['PK', 'SK', 'GSI1PK', 'GSI1SK'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
      KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }, { AttributeName: 'SK', KeyType: 'RANGE' }],
      GlobalSecondaryIndexes: [{ IndexName: 'GSI1', Projection: { ProjectionType: 'ALL' },
        KeySchema: [{ AttributeName: 'GSI1PK', KeyType: 'HASH' }, { AttributeName: 'GSI1SK', KeyType: 'RANGE' }] }],
    }));
    try {
      const call = async (actor: string, routeKey: string, id?: string, body?: unknown) => {
        await doc.send(new PutCommand({ TableName: table, Item: { PK: 'USER#' + actor, SK: 'FACE_VERIFICATION',
          email: actor + '@bit.ac.in', verifiedAt: new Date().toISOString() } }));
        const result = await handler({
          routeKey, pathParameters: id ? { id } : undefined, body: body === undefined ? undefined : JSON.stringify(body),
          requestContext: { authorizer: { jwt: { claims: { sub: actor, email: actor + '@bit.ac.in', email_verified: true } } } },
        } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer, {} as Context, () => {});
        assert.ok(result && typeof result === 'object' && result.body);
        return { status: result.statusCode, body: JSON.parse(result.body) };
      };

      async function fixture() {
        const [userA, userB] = [randomUUID(), randomUUID()].sort();
        const matchId = userA + '_' + userB;
        const createdAt = new Date().toISOString();
        await Promise.all([userA, userB].map(userId => store.saveProfile({
          userId, email: userId + '@bit.ac.in', campus: 'bit.ac.in', age: 20, wishlist, vibeTags: [],
          budgetTier: '300_700', surpriseIdeas: [], repScore: 100, verifiedSwaps: 0, priorityBoost: false,
          aiFallback: true, createdAt, updatedAt: createdAt,
        })));
        const profiles = await Promise.all([store.getProfile(userA), store.getProfile(userB)]);
        const match = { matchId, userA, userB, status: 'CHATTING' as const, createdAt, icebreaker: 'Winter gifts?' };
        await Promise.all([
          store.saveSwipe(userA, userB, 'RIGHT'),
          store.saveSwipe(userB, userA, 'RIGHT'),
        ]);
        assert.equal(await store.reciprocal(userA, userB), true);
        assert.equal(await store.reciprocal(userB, userA), true);
        const results = await Promise.all([0, 1].map(() => store.createMatch(match, profiles.map(profile => profile!))));
        assert.equal(results.filter(Boolean).length, 1);
        assert.equal((await store.matches(userA)).length, 1);
        assert.equal((await store.matches(userB)).length, 1);
        const meetupRoute = 'GET /matches/{id}/meetup';
        const editRoute = 'PATCH /matches/{id}/meetup';
        const confirmRoute = 'POST /matches/{id}/meetup/confirm';
        const initial = await call(userA, meetupRoute, matchId);
        assert.equal(initial.body.draft.spotLat, venue.spotLat);
        const meetupTime = new Date(Date.now() + 60_000).toISOString();
        const proposal: ProposalMessage = {
          id: createdAt + '#' + randomUUID(), senderId: userA, createdAt, type: 'SWAP_PROPOSAL',
          proposalPayload: { ...venue, proposalId: randomUUID(), meetupTime, status: 'PROPOSED' },
        };
        const pk = 'MATCH#' + matchId;
        await doc.send(new PutCommand({ TableName: table, Item: { PK: pk, SK: 'MSG#' + proposal.id, ...proposal } }));
        await doc.send(new UpdateCommand({ TableName: table, Key: { PK: pk, SK: 'META' },
          UpdateExpression: 'SET activeProposalMessageId = :id', ExpressionAttributeValues: { ':id': proposal.id } }));
        const migrated = await call(userB, meetupRoute, matchId);
        assert.equal(migrated.body.draft.meetupTime, meetupTime);
        assert.equal(migrated.body.draft.userAConfirmed, false);
        assert.equal(migrated.body.draft.userBConfirmed, false);
        const first = await call(userA, confirmRoute, matchId, { revision: 0 });
        assert.equal(first.status, 200, JSON.stringify(first.body));
        assert.equal(first.body.lockId, undefined);
        assert.equal(first.body.draft.userAConfirmed, true);

        const resetId = randomUUID();
        const resetMatch = { matchId: resetId, userA, userB, status: 'CHATTING' as const,
          createdAt: new Date().toISOString(), icebreaker: '' };
        await doc.send(new PutCommand({ TableName: table, Item: { PK: 'MATCH#' + resetId, SK: 'META', ...resetMatch } }));
        const pending = await call(userA, editRoute, resetId, { revision: 0, meetupTime });
        assert.equal(pending.status, 200);
        const rejected = await call(userB, 'POST /matches/{id}/meetup/reject', resetId, { revision: 1 });
        assert.equal(rejected.status, 200);
        assert.equal(rejected.body.draft.meetupTime, null);
        assert.equal(rejected.body.draft.revision, 2);
        assert.equal(rejected.body.draft.userAConfirmed, false);
        assert.equal(rejected.body.draft.userBConfirmed, false);
        assert.equal((await call(userA, confirmRoute, resetId, { revision: 1 })).status, 409);
        assert.equal((await call(userB, 'POST /matches/{id}/meetup/reject', resetId, { revision: 1 })).status, 409);

        const finalSpot = { ...venue, spotName: 'Shared pin', spotLat: venue.spotLat + 0.02 };
        const edits = await Promise.all([
          call(userA, editRoute, matchId, { revision: 0, spot: finalSpot, demoMode: true }),
          call(userB, editRoute, matchId, { revision: 0, spot: finalSpot, demoMode: true }),
        ]);
        assert.deepEqual(edits.map(result => result.status).sort(), [200, 409]);
        const edited = edits.findIndex(result => result.status === 200);
        assert.deepEqual([edits[edited].body.draft.userAConfirmed, edits[edited].body.draft.userBConfirmed], [edited === 0, edited === 1]);
        assert.equal((await call(userB, confirmRoute, matchId, { revision: 0 })).status, 409);

        const notifications = await store.messages(matchId);
        const meetupMessages = notifications.filter(message => 'meetupPayload' in message);
        assert.equal(meetupMessages.length, 1, 'Concurrent edits publish exactly one system message');
        assert.equal(meetupMessages[0].senderId, 'SYSTEM');
        assert.ok('meetupPayload' in meetupMessages[0] && meetupMessages[0].meetupPayload.revision === 1);

        const confirmed = await Promise.all([
          call(userA, confirmRoute, matchId, { revision: 1 }),
          call(userB, confirmRoute, matchId, { revision: 1 }),
          call(userB, confirmRoute, matchId, { revision: 1 }),
        ]);
        for (const response of confirmed) assert.equal(response.status, 200, JSON.stringify(response.body));
        const lockId = confirmed.find(result => result.body.lockId)?.body.lockId;
        assert.ok(lockId);
        assert.ok(confirmed.every(result => !result.body.lockId || result.body.lockId === lockId));
        assert.equal((await call(userB, confirmRoute, matchId, { revision: 1 })).body.lockId, lockId);
        assert.equal((await call(userB, editRoute, matchId, { revision: 1, spot: venue })).status, 409);
        assert.equal((await call(userB, 'POST /matches/{id}/meetup/reject', matchId, { revision: 1 })).status, 409);
        const accepted = await call(userB, 'GET /locks/{id}', lockId);
        const lock = accepted.body as LockView;
        assert.equal(lock.spotLat, finalSpot.spotLat);
        assert.equal(lock.spotLng, finalSpot.spotLng);
        assert.equal('hmacSecret' in accepted.body, false);
        assert.equal((await call(randomUUID(), 'GET /locks/{id}', lock.lockId)).status, 404);
        return { userA, userB, matchId, lock };
      }

      const scenarios: { outcome: Outcome; inA: boolean; inB: boolean; qr: boolean; scores: [number, number] }[] = [
        { outcome: 'VERIFIED_SWAP', inA: false, inB: false, qr: true, scores: [110, 110] },
        { outcome: 'ONE_SIDED_GHOST', inA: true, inB: false, qr: false, scores: [105, 75] },
        { outcome: 'MUTUAL_FLAKE', inA: false, inB: false, qr: false, scores: [95, 95] },
        { outcome: 'BOTH_PRESENT_NO_QR', inA: true, inB: true, qr: false, scores: [100, 100] },
      ];
      for (const scenario of scenarios) {
        const { userA, userB, lock } = await fixture();
        const outOfRange = await call(userA, 'POST /locks/{id}/checkin', lock.lockId, { lat: 0, lng: 0 });
        assert.equal(outOfRange.body.error.code, 'OUT_OF_RANGE');
        assert.equal((await call(userA, 'POST /locks/{id}/checkin', lock.lockId,
          { lat: venue.spotLat, lng: venue.spotLng })).body.error.code, 'OUT_OF_RANGE');
        assert.equal((await call(userA, 'POST /locks/{id}/checkin', lock.lockId,
          { lat: 0, lng: 0, demoBypassLocation: true })).body.error.code, 'DEMO_DISABLED');
        for (const actor of [scenario.inA && userA, scenario.inB && userB]) {
          if (!actor) continue;
          const response = await call(actor, 'POST /locks/{id}/checkin', lock.lockId, { lat: lock.spotLat, lng: lock.spotLng });
          assert.equal(response.status, 200, JSON.stringify(response.body));
          assert.equal('lat' in response.body, false);
          assert.equal('lng' in response.body, false);
        }
        if (scenario.qr) {
          const current = (await store.getLock(lock.lockId))!;
          const own = makeQr(current.hmacSecret, lock.lockId, userA).payload;
          const scan = { presenterId: own.presenterId, token: own.token };
          assert.equal((await call(userA, 'POST /locks/{id}/verify-qr', lock.lockId, scan)).body.error.code, 'INVALID_QR');
          assert.equal((await call(userB, 'POST /locks/{id}/verify-qr', lock.lockId, scan)).body.qrVerified, true);
        }
        const record = (await store.getLock(lock.lockId))!;
        assert.equal('lat' in record, false);
        assert.equal('lng' in record, false);
        await doc.send(new UpdateCommand({ TableName: table, Key: { PK: 'LOCK#' + lock.lockId, SK: 'META' },
          UpdateExpression: 'SET evaluateAt = :past', ExpressionAttributeValues: { ':past': new Date(Date.now() - 1000).toISOString() } }));
        const outcomes = await Promise.all([store.resolveLock(lock.lockId), store.resolveLock(lock.lockId)]);
        assert.deepEqual(outcomes.map(result => result?.outcome), [scenario.outcome, scenario.outcome]);
        const profiles = await Promise.all([store.getProfile(userA), store.getProfile(userB)]);
        assert.deepEqual(profiles.map(profile => profile?.repScore), scenario.scores);
      }

      const ended = await fixture();
      const detailsRoute = '/profile/details';
      const blank = await call(ended.userA, `GET ${detailsRoute}`);
      assert.equal(blank.body.displayName, '');
      const details = { displayName: 'Campus Swapper', age: 22, interests: 'Board games' };
      assert.equal((await call(ended.userA, `PATCH ${detailsRoute}`, undefined, details)).status, 200);
      assert.deepEqual((await call(ended.userA, `GET ${detailsRoute}`)).body, details);
      assert.equal((await call(ended.userB, `GET ${detailsRoute}`)).body.displayName, '');
      assert.equal('displayName' in (await call(ended.userA, 'GET /profile')).body, false);
      assert.equal((await call(ended.userA, `PATCH ${detailsRoute}`, undefined, { ...details, displayName: 'Updated Name' })).status, 200);
      assert.equal((await store.getProfile(ended.userA))?.displayName, 'Updated Name');
      const unmatch = 'POST /matches/{id}/unmatch';
      assert.equal((await call(ended.userA, unmatch, ended.matchId, {})).status, 200);
      assert.equal((await store.getMatch(ended.matchId))?.status, 'UNMATCHED');
      assert.equal(await store.blocked(ended.userA, ended.userB), false);
      assert.equal((await store.getLock(ended.lock.lockId))?.status, 'CANCELLED');
      assert.deepEqual(await store.matches(ended.userA), []);
      assert.equal((await call(ended.userB, 'GET /matches/{id}/messages', ended.matchId)).status, 403);
      const options = { block: true, report: { reason: 'OTHER', details: 'Integration test' } };
      assert.equal((await call(ended.userB, unmatch, ended.matchId, options)).status, 200);
      assert.equal((await call(ended.userB, unmatch, ended.matchId, options)).status, 200);
      assert.equal(await store.blocked(ended.userA, ended.userB), true);
      const reports = await doc.send(new ScanCommand({ TableName: table,
        FilterExpression: 'begins_with(PK, :prefix) AND matchId = :match',
        ExpressionAttributeValues: { ':prefix': 'REPORT#', ':match': ended.matchId },
      }));
      assert.equal(reports.Count, 1);

      const { userA, userB, lock, matchId } = await fixture();
      process.env.SELFIE_BUCKET = 'frostswap-integration-selfies';
      const grant = await call(userA, 'POST /profile/selfie', undefined, { userId: userB });
      assert.equal(grant.status, 200);
      assert.equal(grant.body.fields.key, 'selfies/' + userA + '.jpg');
      const policy = JSON.parse(Buffer.from(grant.body.fields.Policy, 'base64').toString());
      assert.ok(policy.conditions.some((condition: unknown) => Array.isArray(condition) && condition[0] === 'content-length-range' && condition[2] === 1024 * 1024));
      assert.equal(grant.body.fields['Content-Type'], 'image/jpeg');
      const report = await call(userB, 'POST /reports', undefined, { reportedUserId: userA, matchId, reason: 'OTHER' });
      assert.equal(report.status, 201);
      assert.equal((await call(userB, 'POST /blocks', undefined, { blockedUserId: userA })).status, 200);
      assert.equal((await store.getLock(lock.lockId))?.status, 'CANCELLED');
      assert.deepEqual(await store.matches(userA), []);
      assert.equal((await call(userA, 'GET /matches/{id}/messages', matchId)).status, 403);
      assert.equal((await store.getProfile(userB))?.repScore, 100);
    } finally {
      await client.send(new DeleteTableCommand({ TableName: table }));
    }
  });
