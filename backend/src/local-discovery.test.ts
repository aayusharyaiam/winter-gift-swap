import assert from 'node:assert/strict';
import test from 'node:test';
import { getLocalDeck, getLocalMatches, removeLocalMatch, resetLocalDeck, saveLocalProfile, signInLocal, swipeLocal } from '../../frontend/src/local-store';

test('preview reloads keep three sample cards available and an unmatch restores its profile while a block does not', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const items = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value), removeItem: (key: string) => items.delete(key),
  } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else Reflect.deleteProperty(globalThis, 'localStorage'); });
  signInLocal('student@campus.edu', true);
  saveLocalProfile([{ name: 'Book', category: 'BOOKS' }], '300_700', 22, { version: 1, answers: [1, 2, 3, 4, 5], hobbies: ['Reading'] });
  assert.equal(resetLocalDeck().length, 3);
  assert.ok(resetLocalDeck('UNDER_300').every(card => card.budgetTier === 'UNDER_300'));
  assert.equal(getLocalDeck('700_1000').length, 0);
  resetLocalDeck();
  const matched = swipeLocal('sample-1', 'RIGHT').match!;
  assert.ok(matched);
  assert.equal(resetLocalDeck().some(card => card.userId === 'sample-1'), false);
  removeLocalMatch(matched.matchId, false);
  assert.equal(resetLocalDeck().some(card => card.userId === 'sample-1'), true);
  const again = swipeLocal('sample-1', 'RIGHT').match!;
  removeLocalMatch(again.matchId, true);
  for (const id of ['sample-2', 'sample-4']) swipeLocal(id, 'RIGHT');
  assert.equal(getLocalMatches().length, 2);
  const replenished = resetLocalDeck();
  assert.equal(replenished.length, 3);
  assert.ok(replenished.every(card => card.isDemo && !['sample-1', 'sample-2', 'sample-4'].includes(card.userId)));
  for (const card of replenished) swipeLocal(card.userId, 'LEFT');
  assert.equal(getLocalDeck().length, 0);
  assert.equal(resetLocalDeck().length, 3);
});
