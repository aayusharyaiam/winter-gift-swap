import type { VibeInput } from '../../backend/src/contracts';
import { vibeEditInput } from '../../backend/src/validation';
import { deterministicFeatures, explanations, compare } from '../../backend/src/vibe';
import type { Card, ChatMessage, Match, MeetupDraft, MeetupState, Profile, Spot, ProfileDetails, ThreadMessage, Wishlist } from '../../backend/src/contracts';
import venueConfig from '../../backend/src/spots.json';
import { demoProfiles } from '../../backend/src/demo-profiles';
import { allowedDiscoverBudget, type DiscoverBudget } from '../../backend/src/contracts';

export type MatchCard = Match & { peer: Card };

const STORAGE_KEY = 'giftfold:local-session:v1';
const defaultSpot: Spot = (venueConfig as Spot[])[0] ?? {
  spotName: 'BIT Canteen',
  spotAddress: 'BIT Patna Campus',
  spotLat: 25.5961,
  spotLng: 85.0867,
};

function emptyMeetupDraft(): MeetupDraft {
  return {
    ...defaultSpot,
    meetupTime: null,
    revision: 0,
    userAConfirmed: false,
    userBConfirmed: false,
    demoMode: true,
  };
}

interface LocalSessionState {
  vibe?: VibeInput;
  tagsEdited?: boolean;
  email: string;
  actor: string;
  profile: Profile | null;
  deckIds: string[];
  blockedIds?: string[];
  profileDetails?: ProfileDetails;
  acceptedIds?: string[];
  matches: MatchCard[];
  messages: Record<string, ThreadMessage[]>;
  meetups: Record<string, MeetupState>;
}

export const sampleDeckCards: Card[] = [
  {
    userId: 'sample-1', isDemo: true,
    repScore: 112,
    sharedInterests: [],
    verifiedSwapper: true,
    vibeTags: ['bookish', 'cozy', 'crafty'],
    wishlist: [
      { name: 'A paperback mystery', category: 'BOOKS' },
      { name: 'Spiced hot chocolate', category: 'SNACKS' },
      { name: 'A pocket sketchbook', category: 'STATIONERY' },
    ],
  },
  {
    userId: 'sample-2', isDemo: true,
    repScore: 105,
    sharedInterests: [],
    verifiedSwapper: true,
    vibeTags: ['playful', 'retro', 'campus-regular'],
    wishlist: [
      { name: 'A small card game', category: 'GAMES' },
      { name: 'Patterned winter socks', category: 'WINTERWEAR' },
      { name: 'A desk plant pot', category: 'DECOR' },
    ],
  },
  {
    userId: 'sample-3', isDemo: true,
    repScore: 100,
    sharedInterests: [],
    verifiedSwapper: false,
    vibeTags: ['creative', 'slow mornings'],
    wishlist: [
      { name: 'A set of brush pens', category: 'STATIONERY' },
      { name: 'Loose-leaf masala chai', category: 'SNACKS' },
      { name: 'A poetry collection', category: 'BOOKS' },
    ],
  },
  {
    userId: 'sample-4', isDemo: true,
    repScore: 118,
    sharedInterests: [],
    verifiedSwapper: true,
    vibeTags: ['night-owl', 'tech-curious', 'chai-lover'],
    wishlist: [
      { name: 'Braided USB-C cable', category: 'TECH' },
      { name: 'Dark chocolate wafers', category: 'SNACKS' },
      { name: 'Warm knit beanie', category: 'WINTERWEAR' },
    ],
  },
];

// Sample partners who already liked the user so swiping right unlocks a real DM!
const mutualSampleIds = new Set(['sample-1', 'sample-2', 'sample-4']);

const icebreakersByPeer: Record<string, string> = {
  'sample-1': 'Both of you enjoy cozy winter reads — ask what mystery author they like!',
  'sample-2': 'Game night meets winter coziness — ask which card game they want to try!',
  'sample-4': 'Late-night chai & campus tech vibes — plan a quick swap at BIT Canteen!',
};

function readState(): LocalSessionState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as LocalSessionState) : null;
  } catch {
    return null;
  }
}

function writeState(state: LocalSessionState | null) {
  try {
    if (!state) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors in restricted browser contexts
  }
}

export function getLocalSession(): LocalSessionState | null {
  return readState();
}

export function signInLocal(email: string, createProfile = false): LocalSessionState {
  const normalized = email.trim().toLowerCase();
  const existing = readState();
  if (existing && existing.email === normalized) return existing;

  const actor = `local-${normalized.replace(/[^a-z0-9]/g, '-')}`;
  const state: LocalSessionState = {
    email: normalized,
    actor,
    profile: createProfile
      ? null
      : {
          userId: actor,
          budgetTier: '300_700',
          repScore: 100,
          verifiedSwaps: 1,
          aiFallback: false,
          vibeTags: ['cozy', 'campus-swapper'],
          surpriseIdeas: ['Handwritten winter note', 'Hot chocolate sachet'],
          wishlist: [
            { name: 'A pocket notebook', category: 'STATIONERY' },
            { name: 'Masala chai tin', category: 'SNACKS' },
            { name: 'Warm woollen socks', category: 'WINTERWEAR' },
          ],
        },
    deckIds: sampleDeckCards.map(c => c.userId),
    matches: [],
    messages: {},
    meetups: {},
  };
  writeState(state);
  return state;
}

export function signOutLocal() {
  writeState(null);
}

export function saveLocalProfile(wishlist: Wishlist, budgetTier: Profile['budgetTier'] = '300_700', age?: number, vibe?: VibeInput): Profile {
  const state = readState();
  if (vibe) vibeEditInput.parse(vibe);
  const actor = state?.actor ?? 'local-student';
  const profile: Profile = {
    userId: actor,
    vibeComplete: Boolean(vibe ?? state?.vibe),
    budgetTier,
    repScore: state?.profile?.repScore ?? 100,
    verifiedSwaps: state?.profile?.verifiedSwaps ?? 1,
    aiFallback: false,
    vibeTags: state?.tagsEdited ? state.profile?.vibeTags ?? ['cozy','thoughtful','curious'] : [...new Set([...(vibe ?? state?.vibe ? deterministicFeatures(wishlist,(vibe ?? state?.vibe)!).hobbyCategories.filter(x=>x!=='other') : []),'thoughtful','cozy','curious'])].slice(0,5),
    surpriseIdeas: ['A pocket notebook', 'A warm drink mix', 'A handmade winter card'],
    wishlist,
  };
  if (state) {
    if (vibe) state.vibe = vibe;
    state.profile = profile;
    if (age !== undefined && !state.profileDetails) state.profileDetails = { displayName: '', age, interests: '' };
    writeState(state);
  }
  return profile;
}

export function updateLocalDetails(details: ProfileDetails): ProfileDetails {
  const state = readState();
  if (!state?.profile) throw new Error('Create your wishlist first.');
  state.profileDetails = details;
  writeState(state);
  return details;
}

export function updateLocalBudget(budgetTier: Profile['budgetTier']): Profile {
  const state = readState();
  if (!state?.profile) throw new Error('Create your wishlist first.');
  state.profile = { ...state.profile, budgetTier };
  writeState(state);
  return state.profile;
}

export function getLocalDeck(filter?: DiscoverBudget): Card[] {
  const state = readState();
  const remaining = state?.deckIds ?? sampleDeckCards.map(c => c.userId);
  if (!state?.profile?.vibeComplete || !state.vibe) return [];
  if (filter && !allowedDiscoverBudget(state.profile.budgetTier, filter)) return [];
  const sampleBudget = filter && filter !== 'ALL' ? filter : state.profile.budgetTier;
  const owner = { ...state.profile, vibe: state.vibe, features: deterministicFeatures(state.profile.wishlist, state.vibe) };
  const cards: Card[] = [...sampleDeckCards, ...demoProfiles({ ...state.profile, budgetTier: sampleBudget }).map(card => ({ ...card, verifiedSwapper: false, sharedInterests: [] }))];
  return cards.filter(card => remaining.includes(card.userId)).map(card => ({...card, vibe: {version: 1 as const, answers:[3,3,3,3,3], hobbies:card.vibeTags}, features:deterministicFeatures(card.wishlist,{version:1,answers:[3,3,3,3,3],hobbies:card.vibeTags})})).sort((a,b)=>compare(a,b,owner)).map(c=>({userId:c.userId,wishlist:c.wishlist,vibeTags:c.vibeTags,repScore:c.repScore,verifiedSwapper:c.verifiedSwapper,isDemo:true,budgetTier:sampleBudget,sharedInterests:explanations(owner,c)}));
}

export function resetLocalDeck(filter?: DiscoverBudget): Card[] {
  const state = readState();
  if (state) {
    const matchedPeers = new Set([...state.matches.map(m => m.peer.userId), ...(state.blockedIds ?? [])]);
    const candidates = [...sampleDeckCards, ...(state.profile ? demoProfiles(state.profile) : [])].filter(c => !matchedPeers.has(c.userId));
    state.deckIds = candidates.slice(0, 3).map(c => c.userId);
    writeState(state);
  }
  return getLocalDeck(filter);
}

export function swipeLocal(targetId: string, direction: 'LEFT' | 'RIGHT'): { matched: boolean; match?: MatchCard } {
  const state = readState();
  if (!state?.profile?.vibeComplete) throw new Error('VIBE_REQUIRED');
  if (!state || state.blockedIds?.includes(targetId)) return { matched: false };
  state.deckIds = state.deckIds.filter(id => id !== targetId);
  if (direction === 'RIGHT') state.acceptedIds = [...new Set([...(state.acceptedIds ?? []), targetId])];

  if (direction === 'RIGHT' && mutualSampleIds.has(targetId)) {
    const existing = state.matches.find(m => m.peer.userId === targetId);
    if (existing) {
      writeState(state);
      return { matched: true, match: existing };
    }
    const peer = sampleDeckCards.find(c => c.userId === targetId);
    if (peer) {
      const matchId = `match-${targetId}`;
      const match: MatchCard = {
        matchId,
        userA: state.actor,
        userB: peer.userId,
        status: 'CHATTING',
        icebreaker: icebreakersByPeer[targetId] ?? 'You both liked each other’s wishlists — say hi and plan a campus swap!',
        createdAt: new Date().toISOString(),
        peer,
      };
      state.matches = [match, ...state.matches];
      state.messages[matchId] = [
        {
          id: `${Date.now()}-0`,
          senderId: peer.userId,
          body: 'Hey! Super excited we matched for the gift swap 🎁 I loved your wishlist!',
          createdAt: new Date().toISOString(),
        },
      ];
      state.meetups[matchId] = {
        draft: emptyMeetupDraft(),
      };
      writeState(state);
      return { matched: true, match };
    }
  }

  writeState(state);
  return { matched: false };
}

export function getLocalMatches(): MatchCard[] {
  return (readState()?.matches ?? []).map(match => ({ ...match, peer: { ...match.peer, isDemo: true } }));
}

export function getLocalMessages(matchId: string): ThreadMessage[] {
  return readState()?.messages[matchId] ?? [];
}

export function sendLocalMessage(matchId: string, body: string): ChatMessage {
  const state = readState();
  if (!state) throw new Error('Sign in to send messages.');
  const trimmed = body.trim();
  const msg: ChatMessage = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    senderId: state.actor,
    body: trimmed,
    createdAt: new Date().toISOString(),
  };
  const list = state.messages[matchId] ?? [];
  state.messages[matchId] = [...list, msg];
  writeState(state);
  return msg;
}

export function appendLocalPartnerReply(matchId: string, userText: string): ChatMessage | null {
  const state = readState();
  const match = state?.matches.find(m => m.matchId === matchId);
  if (!state || !match) return null;

  const lower = userText.toLowerCase();
  let reply = 'Sounds awesome! When are you usually free on campus to swap? 😊';
  if (lower.includes('canteen') || lower.includes('nescafe') || lower.includes('nescafé') || lower.includes('spot') || lower.includes('where')) {
    reply = 'BIT Canteen or Nescafé works great for me! Tap "Meetup" above if you want to lock a time.';
  } else if (lower.includes('time') || lower.includes('tomorrow') || lower.includes('today') || lower.includes('pm') || lower.includes('am')) {
    reply = 'That timing works! Let’s lock it in using the meetup planner so we both get our QR codes.';
  } else if (lower.includes('hi') || lower.includes('hey') || lower.includes('hello')) {
    reply = 'Hey! Really looking forward to this exchange ✨ Which item from my wishlist caught your eye?';
  }

  const msg: ChatMessage = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    senderId: match.peer.userId,
    body: reply,
    createdAt: new Date().toISOString(),
  };
  state.messages[matchId] = [...(state.messages[matchId] ?? []), msg];
  writeState(state);
  return msg;
}

export function getLocalMeetup(matchId: string): MeetupState {
  return readState()?.meetups[matchId] ?? { draft: emptyMeetupDraft() };
}

export function proposeLocalMeetup(matchId: string, spot: Spot, meetupTime: string): MeetupState {
  const state = readState();
  if (!state) throw new Error('Sign in first.');
  const current = state.meetups[matchId] ?? { draft: emptyMeetupDraft() };
  const next: MeetupState = {
    draft: {
      ...spot,
      meetupTime,
      revision: current.draft.revision + 1,
      userAConfirmed: true,
      userBConfirmed: false,
      demoMode: true,
    },
  };
  state.meetups[matchId] = next;
  const proposalMsg: ThreadMessage = {
    id: `${Date.now()}-prop`,
    senderId: state.actor,
    type: 'SWAP_PROPOSAL',
    proposalPayload: {
      ...spot,
      proposalId: `prop-${Date.now()}`,
      meetupTime,
      status: 'PROPOSED',
    },
    createdAt: new Date().toISOString(),
  };
  state.messages[matchId] = [...(state.messages[matchId] ?? []), proposalMsg];
  writeState(state);
  return next;
}

export function removeLocalMatch(matchId: string, block: boolean) {
  const state = readState();
  if (!state) return;
  const match = state.matches.find(m => m.matchId === matchId);
  if (block && match) state.blockedIds = [...new Set([...(state.blockedIds ?? []), match.peer.userId])];
  if (match) state.acceptedIds = state.acceptedIds?.filter(id => id !== match.peer.userId);
  state.matches = state.matches.filter(m => m.matchId !== matchId);
  delete state.messages[matchId];
  delete state.meetups[matchId];
  writeState(state);
}

export function saveLocalVibe(input: VibeInput & { vibeTags?: string[] }): Profile {
 const parsed = vibeEditInput.parse(input); const state=readState(); if(!state?.profile) throw new Error('Profile required');
 const {vibeTags,...vibe}=parsed; state.vibe=vibe; state.profile.vibeComplete=true;
 if(vibeTags){state.profile.vibeTags=vibeTags;state.tagsEdited=true;}
 else if(!state.tagsEdited)state.profile.vibeTags=[...new Set([...deterministicFeatures(state.profile.wishlist,vibe).hobbyCategories,'thoughtful','cozy','curious'])].slice(0,5);
 writeState(state);return state.profile;
}
