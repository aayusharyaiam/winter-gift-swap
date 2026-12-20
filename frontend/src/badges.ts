import type { Match, Profile } from '../../backend/src/contracts';

export type BadgeConcept =
  | 'first-connection'
  | 'getting-social'
  | 'connection-builder'
  | 'social-butterfly'
  | 'first-hello'
  | 'friendship-builder'
  | 'gift-master'
  | 'thoughtful-giver'
  | 'trustworthy-friend'
  | 'wishlist-starter'
  | 'city-explorer'
  | 'connection-legend';

export type BadgeRarity = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'legendary';
export type BadgeStatus = 'locked' | 'unlocked';
export type BadgeCategory = 'all' | 'matches' | 'meetups' | 'gifts' | 'trust' | 'discovery' | 'wishlist' | 'special';

export type Badge = {
  id: string;
  name: string;
  description: string;
  criteria: string;
  rarity: BadgeRarity;
  status: BadgeStatus;
  progress: number;
  total: number;
  concept: BadgeConcept;
  categories: Exclude<BadgeCategory, 'all'>[];
  secret: boolean;
};

type Metric = 'matches' | 'meetups' | 'swaps' | 'wishlist';
type BadgeRule = Omit<Badge, 'status' | 'progress' | 'secret'> & { metric: Metric; secret?: boolean };

const rules: BadgeRule[] = [
  { id: 'first-connection', name: 'First Connection', description: 'Every great friendship starts with one connection.', criteria: 'Make your first match', rarity: 'bronze', metric: 'matches', total: 1, concept: 'first-connection', categories: ['matches'] },
  { id: 'wishlist-starter', name: 'Wishlist Starter', description: 'Your gift ideas are out in the world.', criteria: 'Create your wishlist', rarity: 'bronze', metric: 'wishlist', total: 1, concept: 'wishlist-starter', categories: ['wishlist', 'gifts'] },
  { id: 'connection-builder', name: 'Connection Builder', description: 'Three connections and counting.', criteria: 'Make 3 matches', rarity: 'silver', metric: 'matches', total: 3, concept: 'connection-builder', categories: ['matches'] },
  { id: 'getting-social', name: 'Getting Social', description: 'Your conversations are picking up.', criteria: 'Make 5 matches', rarity: 'silver', metric: 'matches', total: 5, concept: 'getting-social', categories: ['matches'] },
  { id: 'social-butterfly', name: 'Social Butterfly', description: 'You know people all over campus.', criteria: 'Make 8 matches', rarity: 'gold', metric: 'matches', total: 8, concept: 'social-butterfly', categories: ['matches', 'special'] },
  { id: 'first-hello', name: 'First Hello', description: 'You said hello in person.', criteria: 'Complete 1 meetup', rarity: 'bronze', metric: 'meetups', total: 1, concept: 'first-hello', categories: ['meetups'] },
  { id: 'city-explorer', name: 'City Explorer', description: 'You keep finding good places to meet.', criteria: 'Complete 2 meetups', rarity: 'silver', metric: 'meetups', total: 2, concept: 'city-explorer', categories: ['discovery', 'meetups'] },
  { id: 'friendship-builder', name: 'Friendship Builder', description: 'Three meetups, three shared moments.', criteria: 'Complete 3 meetups', rarity: 'silver', metric: 'meetups', total: 3, concept: 'friendship-builder', categories: ['meetups'] },
  { id: 'thoughtful-giver', name: 'Thoughtful Giver', description: 'Your first verified gift exchange.', criteria: 'Verify 1 swap', rarity: 'silver', metric: 'swaps', total: 1, concept: 'thoughtful-giver', categories: ['gifts', 'meetups'] },
  { id: 'gift-master', name: 'Gift Master', description: 'Gift giving is your thing.', criteria: 'Verify 3 swaps', rarity: 'gold', metric: 'swaps', total: 3, concept: 'gift-master', categories: ['gifts', 'meetups'] },
  { id: 'trustworthy-friend', name: 'Trustworthy Friend', description: 'You show up and follow through.', criteria: 'Verify 5 swaps', rarity: 'gold', metric: 'swaps', total: 5, concept: 'trustworthy-friend', categories: ['trust'] },
  { id: 'secret-connection', name: 'Secret Connection', description: 'A whole circle of connections.', criteria: 'Make 10 matches', rarity: 'gold', metric: 'matches', total: 10, concept: 'first-connection', categories: ['matches', 'special'], secret: true },
  { id: 'secret-gift', name: 'Secret Gift', description: 'Seven gifts, seven smiles.', criteria: 'Verify 7 swaps', rarity: 'platinum', metric: 'swaps', total: 7, concept: 'gift-master', categories: ['gifts', 'meetups', 'special'], secret: true },
  { id: 'secret-trust', name: 'Secret Trust', description: 'Trusted again and again.', criteria: 'Verify 10 swaps', rarity: 'diamond', metric: 'swaps', total: 10, concept: 'trustworthy-friend', categories: ['trust', 'special'], secret: true },
];

/** Derive every badge from current matches and profile data. Locked secret badges reveal nothing about how to earn them. */
export function getUserBadges(profile: Profile | null, matches: Pick<Match, 'status'>[]): Badge[] {
  const metrics: Record<Metric, number> = {
    matches: matches.length,
    meetups: matches.filter(match => match.status === 'COMPLETED').length,
    swaps: profile?.verifiedSwaps ?? 0,
    wishlist: profile?.wishlist.length ? 1 : 0,
  };
  const badges = rules.map(({ metric, secret = false, ...rule }): Badge => {
    const progress = Math.min(metrics[metric], rule.total);
    const status = progress >= rule.total ? 'unlocked' : 'locked';
    return secret && status === 'locked'
      ? { ...rule, secret, status, name: 'Secret badge', description: 'Keep swapping to reveal it.', criteria: 'Hidden until unlocked', progress: 0, total: 1 }
      : { ...rule, secret, status, progress };
  });
  const open = badges.filter(badge => !badge.secret);
  const earned = open.filter(badge => badge.status === 'unlocked').length;
  return [...badges, {
    id: 'connection-legend', name: 'Connection Legend', description: 'You have done it all.', criteria: 'Earn every badge that is not secret',
    rarity: 'legendary', concept: 'connection-legend', categories: ['discovery', 'special'], secret: false,
    progress: earned, total: open.length, status: earned === open.length ? 'unlocked' : 'locked',
  }];
}
