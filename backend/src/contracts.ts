export const tiers = ['UNDER_300', '300_700', '700_1000', '1000_1500', '1500_PLUS', '700_PLUS'] as const;
export const categories = ['BOOKS', 'STATIONERY', 'SNACKS', 'TECH', 'WINTERWEAR', 'BEAUTY', 'GAMES', 'DECOR', 'OTHER'] as const;
export type BudgetTier = typeof tiers[number];
export function budgetGroup(tier: BudgetTier): BudgetTier {
  return tier === 'UNDER_300' || tier === '300_700' ? tier : '700_PLUS';
}
export function compatibleBudgets(a: BudgetTier, b: BudgetTier) {
  return a === b || ((a === '700_PLUS' || b === '700_PLUS') && budgetGroup(a) === budgetGroup(b));
}
export type DiscoverBudget = BudgetTier | 'ALL';
export const budgetCeiling: Record<BudgetTier, number> = {
  UNDER_300: 300, '300_700': 700, '700_1000': 1000, '1000_1500': 1500, '1500_PLUS': Infinity, '700_PLUS': Infinity,
};
export function allowedDiscoverBudget(saved: BudgetTier, filter: DiscoverBudget) {
  return filter === 'ALL' || budgetCeiling[filter] <= budgetCeiling[saved];
}
export function matchesDiscoverBudget(tier: BudgetTier, filter: DiscoverBudget) {
  return filter === 'ALL' || tier === filter || (filter === '700_PLUS' && budgetGroup(tier) === '700_PLUS');
}
export type CampusLocation = { state: string; city: string; college: string };
export type ProfileDetails = { displayName: string; age: number; interests: string; location?: CampusLocation; suggestedCollege?: string };
export type Wishlist = { name: string; category: typeof categories[number] }[];
export type VibeInput = { version: 1; answers: number[]; hobbies: string[] };
export type VibeFeatures = { hobbyCategories: string[]; wishlistCategories: string[]; generatedAt: string; source: string };
export type Profile = {
  vibeComplete?: boolean;
  userId: string;
  wishlist: Wishlist;
  vibeTags: string[];
  budgetTier: BudgetTier;
  surpriseIdeas: string[];
  repScore: number;
  verifiedSwaps: number;
  aiFallback: boolean;
};
export type Card = Pick<Profile, 'userId' | 'wishlist' | 'vibeTags' | 'repScore'> & { displayName?: string; budgetTier?: BudgetTier; verifiedSwapper: boolean; sharedInterests: string[]; reviewSummary?: ReviewSummary; isDemo?: boolean };

export const spamLimits = { unansweredMessages: 5, warnings: 5 } as const;
export type SpamStatus = { warningCount: number; banned: boolean };

export type Match = {
  unmatchedAt?: string;
  matchId: string;
  userA: string;
  userB: string;
  status: 'CHATTING' | 'LOCKED' | 'COMPLETED' | 'GHOSTED' | 'BLOCKED' | 'UNMATCHED';
  activeLockId?: string;
  createdAt: string;
  icebreaker: string;
  activeProposalMessageId?: string;
  meetup?: MeetupDraft;
};
export type ChatMessage = { id: string; senderId: string; body: string; createdAt: string };

export type Spot = { spotName: string; spotAddress: string; spotLat: number; spotLng: number };
export type MeetupDraft = Spot & {
  meetupTime: string | null;
  revision: number;
  userAConfirmed: boolean;
  userBConfirmed: boolean;
  demoMode: boolean;
};
export type MeetupState = { draft: MeetupDraft; lockId?: string };
export type Proposal = Spot & { proposalId: string; meetupTime: string; status: 'PROPOSED' | 'ACCEPTED' | 'SUPERSEDED' };
export type ProposalMessage = Omit<ChatMessage, 'body'> & { type: 'SWAP_PROPOSAL'; proposalPayload: Proposal };
export type MeetupEvent = 'UPDATED' | 'REJECTED' | 'CANCELLED' | 'CONFIRMED';
export type MeetupMessage = Omit<ChatMessage, 'body'> & { type: 'MEETUP'; event: MeetupEvent; actorId?: string; meetupPayload: MeetupDraft };
export type ThreadMessage = ChatMessage | ProposalMessage | MeetupMessage;
export type Outcome = 'VERIFIED_SWAP' | 'ONE_SIDED_GHOST' | 'MUTUAL_FLAKE' | 'BOTH_PRESENT_NO_QR';
export type QrPayload = { lockId: string; presenterId: string; token: string };
export const reportReasons = ['HARASSMENT', 'ROMANTIC_PRESSURE', 'UNSAFE_MEETUP', 'FAKE_PROFILE', 'OTHER'] as const;
export type LockView = Spot & {
  lockId: string;
  meetupTime: string;
  status: 'LOCKED' | 'COMPLETED' | 'ONE_SIDED_GHOST' | 'MUTUAL_FLAKE' | 'BOTH_PRESENT_NO_QR' | 'CANCELLED';
  outcome?: Outcome;
  evaluateAt: string;
  demoMode: boolean;
  qrVerified: boolean;
  userA: string;
  userB: string;
  userACheckedIn: boolean;
  userBCheckedIn: boolean;
};

export type Keepsakes = { photos: { uploaderId: string; url: string }[]; expiresInSec: number };
export type WishlistRequest = { userId: string; peer: Card; createdAt: string; status: 'PENDING' | 'ACCEPTED' | 'DECLINED'; matchId?: string; initiatedByYou?: boolean };
export type WishlistRequests = { incoming: WishlistRequest[]; outgoing: WishlistRequest[] };
export type PastMeetup = { matchId: string; lock: LockView; canMeetAgain: boolean };

export type MeetupReview = { punctuality: number; communication: number; respect: number; energy: number; rating: number };
export type ReviewSummary = { count: number; averageRating: number; vibeTags: string[] };
export type ReviewState = { review: MeetupReview | null; summary: ReviewSummary };

export type NotificationKind = 'REQUEST_RECEIVED' | 'REQUEST_ACCEPTED' | 'MEETUP_PROPOSED' | 'MEETUP_CONFIRMED' | 'MEETUP_REJECTED' | 'MEETUP_CANCELLED';
export type AppNotification = { id: string; kind: NotificationKind; createdAt: string; read: boolean; matchId?: string; spotName?: string; meetupTime?: string };
export const notificationLimit = 100;

export type PendingMeetupReview = { lockId: string; spotName: string; meetupTime: string };
export type ChatStarterState = { suggestions: string[]; source: 'ai' | 'fallback' };
