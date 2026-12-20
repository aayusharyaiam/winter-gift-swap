import assert from 'node:assert/strict';
import test from 'node:test';
import type { Profile } from './contracts';
import { getUserBadges } from '../../frontend/src/badges';

const profile = (verifiedSwaps: number) => ({ wishlist: [{ name: 'Book', category: 'BOOKS' }], verifiedSwaps }) as Profile;
const matches = (count: number, completed = 0) => Array.from({ length: count }, (_, i) => ({ status: i < completed ? 'COMPLETED' : 'CHATTING' })) as { status: 'COMPLETED' | 'CHATTING' }[];
const unlocked = (badges: ReturnType<typeof getUserBadges>) => badges.filter(badge => badge.status === 'unlocked').map(badge => badge.id);

test('badges follow real activity and are stable between renders', () => {
  assert.deepEqual(unlocked(getUserBadges(null, [])), []);
  assert.deepEqual(unlocked(getUserBadges(profile(0), [])), ['wishlist-starter']);
  const badges = getUserBadges(profile(1), matches(3, 1));
  assert.deepEqual(unlocked(badges), ['first-connection', 'wishlist-starter', 'connection-builder', 'first-hello', 'thoughtful-giver']);
  assert.deepEqual(getUserBadges(profile(1), matches(3, 1)), badges);
  assert.ok(badges.every(badge => badge.progress <= badge.total));
});

test('locked secret badges hide their goal and the legend badge needs every public badge', () => {
  const secret = getUserBadges(profile(0), matches(9)).find(badge => badge.id === 'secret-connection')!;
  assert.deepEqual([secret.name, secret.criteria, secret.progress, secret.total], ['Secret badge', 'Hidden until unlocked', 0, 1]);
  const legend = getUserBadges(profile(5), matches(8, 3)).find(badge => badge.id === 'connection-legend')!;
  assert.equal(legend.status, 'unlocked');
  assert.equal(unlocked(getUserBadges(profile(10), matches(10, 3))).length, 15);
});
