import assert from 'node:assert/strict';
import test from 'node:test';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { handler } from './api';
import { tagWishlist } from './ai';
import { campusIdentity } from './signup';
import { card, profileDetails, publicProfile } from './store';
import { budgetGroup, compatibleBudgets, type Wishlist } from './contracts';

const wishlist: Wishlist = [
  { name: 'Mystery novel', category: 'BOOKS' },
  { name: 'Cocoa', category: 'SNACKS' },
  { name: 'Pencil case', category: 'STATIONERY' },
];

test('campus gate accepts allowed suffixes and exact demo entries', () => {
  process.env.DEMO_EMAIL_WHITELIST = 'judge@example.com';
  assert.equal(campusIdentity('Student@Campus.AC.IN')?.domain, 'campus.ac.in');
  assert.equal(campusIdentity('student@college.edu')?.demo, false);
  assert.equal(campusIdentity('student@campus.ac.in.example') , undefined);
  assert.equal(campusIdentity('judge@example.com')?.demo, true);
  assert.equal(campusIdentity('another@example.com'), undefined);
});

test('tagging validates structured output and falls back on malformed or failed responses', async () => {
  const result = await tagWishlist(wishlist, async () => JSON.stringify({
    vibe_tags: ['Books', 'Cozy', 'Drawing'],
    budget_tier: 'UNDER_300',
    surprise_gift_ideas: ['Bookmarks', 'Mug', 'Brush'],
  }));
  assert.deepEqual(result.vibeTags, ['books', 'cozy', 'drawing']);
  assert.equal(result.aiFallback, false);
  assert.deepEqual(await tagWishlist(wishlist, async () => 'not JSON'), {
    vibeTags: [], budgetTier: '300_700', surpriseIdeas: [], aiFallback: true,
  });
  assert.equal((await tagWishlist(wishlist, async () => { throw new Error('offline'); })).aiFallback, true);
});

test('profile serialization keeps age, email and campus out of the response', () => {
  const response = publicProfile({
    userId: 'actor', wishlist, vibeTags: [], budgetTier: '300_700', surpriseIdeas: [], aiFallback: false,
    repScore: 100, verifiedSwaps: 0, age: 20, email: 'actor@campus.ac.in', campus: 'campus.ac.in',
    createdAt: '', updatedAt: '', priorityBoost: false,
  });
  assert.equal('age' in response, false);
  assert.equal('email' in response, false);
  assert.equal('campus' in response, false);
});

test('health is public while profile requires verified claims and rejects visitors under 18', async () => {
  const context = {} as Context;
  const invoke = (routeKey: string, claims?: object, age?: number) => handler({
    routeKey, requestContext: { authorizer: claims ? { jwt: { claims, scopes: [] } } : undefined },
    body: age === undefined ? undefined : JSON.stringify({ age, wishlist }),
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer, context, () => {});
  assert.equal((await invoke('GET /health') as { statusCode: number }).statusCode, 200);
  assert.equal((await invoke('GET /profile') as { statusCode: number }).statusCode, 401);
  const claims = { sub: '1a550d56-9302-4626-91fc-9d32f9994277', email: 'student@campus.ac.in', email_verified: true };
  const cognitoClaims = { ...claims, sub: '197e34f8-a0a1-7004-43ff-98fa5e2a412d' };
  for (const verifiedClaims of [claims, cognitoClaims]) {
    const response = await invoke('PUT /profile', verifiedClaims, 17) as { statusCode: number; body: string };
    assert.equal(response.statusCode, 403);
    assert.equal(JSON.parse(response.body).error.code, 'UNDER_AGE');
  }
  assert.equal((await invoke('GET /profile', { ...cognitoClaims, email_verified: false }) as { statusCode: number }).statusCode, 401);
  assert.equal((await invoke('GET /profile', { ...claims, sub: 'invalid-subject' }) as { statusCode: number }).statusCode, 401);
});

test('new high budgets share the legacy index with matching limited to compatible ranges', () => {
  assert.equal(budgetGroup('1000_1500'), '700_PLUS');
  assert.equal(compatibleBudgets('700_PLUS', '1500_PLUS'), true);
  assert.equal(compatibleBudgets('700_1000', '700_PLUS'), true);
  assert.equal(compatibleBudgets('700_1000', '1000_1500'), false);
  assert.equal(compatibleBudgets('300_700', '700_PLUS'), false);
});

test('private profile details stay out of the shared profile representation', () => {
  const profile = {
    userId: 'actor', wishlist, vibeTags: [], budgetTier: '300_700' as const, surpriseIdeas: [],
    repScore: 100, verifiedSwaps: 0, aiFallback: false, displayName: 'Demo Student',
    interests: 'Board games', age: 21, email: 'student@example.edu', campus: 'example.edu',
    createdAt: '', updatedAt: '', priorityBoost: false,
  };
  assert.deepEqual(profileDetails(profile), { displayName: 'Demo Student', interests: 'Board games', age: 21 });
  assert.equal('displayName' in publicProfile(profile), false);
  assert.equal('interests' in publicProfile(profile), false);
  assert.equal('age' in publicProfile(profile), false);
  assert.equal(card(profile).displayName, 'Demo Student');
  assert.equal(card({ ...profile, displayName: '  ' }).displayName, undefined);
  assert.equal('interests' in card(profile), false);
  assert.equal('age' in card(profile), false);
});
