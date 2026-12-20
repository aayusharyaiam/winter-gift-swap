import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { handler } from './api';
import { deterministicFeatures } from './vibe';
const id = '197e34f8-a0a1-7004-43ff-98fa5e2a412d';
const vibe = { version: 1 as const, answers: [1, 2, 3, 4, 5], hobbies: ['Reading'] };
const wishlist = [{ name: 'Book', category: 'BOOKS' as const }, { name: 'Novel', category: 'BOOKS' as const }, { name: 'Paper', category: 'STATIONERY' as const }];
const original = DynamoDBDocumentClient.prototype.send;
test('vibe lifecycle preserves edits, gates legacy users, ranks before limit and checks concurrency', async () => {
    let profile: any = { userId: id, email: 'student@campus.ac.in', campus: 'campus.ac.in', age: 22, wishlist, vibeTags: ['cozy', 'reader', 'curious'], budgetTier: '300_700', repScore: 100, verifiedSwaps: 0, priorityBoost: false, createdAt: 'old', updatedAt: 'old', surpriseIdeas: [], aiFallback: true };
    let conflict = false;
    let candidates: any[] = [];
    DynamoDBDocumentClient.prototype.send = (async (command: any) => {
        if (command instanceof GetCommand && command.input.Key?.SK === 'FACE_VERIFICATION')
            return { Item: command.input.Key.PK === 'USER#unverified' ? undefined : { email: profile.email, verifiedAt: '2026-01-01' } };
        if (command instanceof GetCommand)
            return command.input.Key?.SK === 'PROFILE' ? { Item: profile } : {};
        if (command instanceof PutCommand) {
            assert.equal(command.input.ConditionExpression, 'updatedAt = :previous');
            assert.equal(command.input.ExpressionAttributeValues?.[':previous'], profile.updatedAt);
            if (conflict)
                throw Object.assign(new Error('conflict'), { name: 'ConditionalCheckFailedException' });
            profile = command.input.Item;
            return {};
        }
        if (command instanceof QueryCommand)
            return { Items: command.input.IndexName ? candidates : [] };
        throw new Error('unexpected command');
    }) as typeof original;
    const invoke = async (routeKey: string, body?: unknown) => await handler({ routeKey, requestContext: { authorizer: { jwt: { claims: { sub: id, email: 'student@campus.ac.in', email_verified: true }, scopes: [] } } }, body: body ? JSON.stringify(body) : undefined, queryStringParameters: { limit: '1' } } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer, {} as Context, () => { }) as {
        statusCode: number;
        body: string;
    };
    try {
        assert.equal(JSON.parse((await invoke('GET /deck')).body).error.code, 'VIBE_REQUIRED');
        assert.equal(JSON.parse((await invoke('POST /swipes', {})).body).error.code, 'VIBE_REQUIRED');
        assert.equal((await invoke('PUT /profile/vibe', vibe)).statusCode, 200);
        assert.ok(profile.features);
        assert.equal(profile.vibe.version, 1);
        const tags = ['my books', 'my art', 'my music'];
        await invoke('PUT /profile/vibe', { ...vibe, vibeTags: tags });
        await invoke('PUT /profile', { wishlist: [...wishlist.slice(0, 2), { name: 'Pencil', category: 'STATIONERY' }] });
        assert.deepEqual(profile.vibeTags, tags);
        const best = { ...profile, userId: 'z', priorityBoost: false, repScore: 0 };
        const worse = { ...profile, userId: 'a', vibe: { ...vibe, answers: [5, 4, 3, 2, 1] }, features: deterministicFeatures(wishlist, { ...vibe, hobbies: ['Football'] }), priorityBoost: true, repScore: 999 };
        candidates = [{ ...best, userId: 'unverified', repScore: 1000 }, worse, best, { ...best, userId: id }, { ...best, userId: 'legacy', vibe: undefined }];
        const deck = JSON.parse((await invoke('GET /deck')).body);
        assert.equal(deck.length, 1);
        assert.equal(deck[0].userId, 'z');
        assert.equal('features' in deck[0], false);
        conflict = true;
        assert.equal((await invoke('PUT /profile/vibe', vibe)).statusCode, 409);
    }
    finally {
        DynamoDBDocumentClient.prototype.send = original;
    }
});
