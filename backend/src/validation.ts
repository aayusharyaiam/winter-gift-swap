import { demoProfileIds } from './demo-profiles';
import { z } from 'zod';
import { indianStates } from './locations';
import { categories, notificationLimit, reportReasons, tiers, type ProfileDetails } from './contracts';

export const budgetSchema = z.object({ budgetTier: z.enum(tiers) }).strict();
const wishlistItem = z.object({ name: z.string().trim().min(1).max(60), category: z.enum(categories) }).strict();
export const publicTags = z.array(z.string().trim().min(1).max(24)).min(3).max(5).refine(a => new Set(a.map(x => x.toLowerCase())).size === a.length);
export const vibeInput = z.object({ version: z.literal(1), answers: z.array(z.number().int().min(1).max(5)).length(5), hobbies: z.array(z.string().trim().min(1).max(40)).min(1).max(8).refine(a => new Set(a.map(x => x.toLowerCase())).size === a.length) }).strict();
export const vibeEditInput = vibeInput.extend({ vibeTags: publicTags.optional() });
export const campusLocationInput = z.object({
  state: z.enum(indianStates),
  city: z.string().trim().min(1).max(100),
  college: z.string().trim().min(1).max(160),
}).strict();

export const profileDetailsInput = z.object({
  displayName: z.string().trim().min(1).max(60),
  age: z.number().int().min(18).max(100),
  interests: z.string().trim().max(200),
  location: campusLocationInput.optional(),
}).strict();

export const requiredProfileDetailsInput = profileDetailsInput.extend({ location: campusLocationInput });
export function hasCompleteProfileDetails(details: ProfileDetails | null | undefined) {
  if (!details) return false;
  const { displayName, age, interests, location } = details;
  return requiredProfileDetailsInput.safeParse({ displayName, age, interests, location }).success;
}

export const profileInput = z.object({
  age: z.number().int().min(0).max(100).optional(),
  details: requiredProfileDetailsInput.optional(),
  vibe: vibeInput.optional(),
  vibeTags: publicTags.optional(),
  wishlist: z.array(wishlistItem).min(3).max(4),
}).strict();

export const taggingSchema = z.object({
  vibe_tags: z.array(z.string().trim().min(1).max(24).toLowerCase()).min(3).max(5),
  budget_tier: z.enum(tiers),
  surprise_gift_ideas: z.array(z.string().trim().min(1).max(120)).length(3),
}).strict();

// Cognito subjects use UUID-shaped hex strings without guaranteed RFC version or variant bits.
export const userId = z.string().guid();
export const swipeInput = z.object({ targetId: z.union([userId, z.string().refine(id => demoProfileIds.includes(id))]), direction: z.enum(['RIGHT', 'LEFT']) }).strict();
export const messageInput = z.object({ type: z.literal('TEXT'), body: z.string().trim().min(1).max(1000) }).strict();
export const spotSchema = z.object({
  spotName: z.string().trim().min(1),
  spotAddress: z.string().trim().min(1),
  spotLat: z.number().min(-90).max(90),
  spotLng: z.number().min(-180).max(180),
});
const meetupRevision = z.object({ revision: z.number().int().nonnegative() }).strict();
export const meetupEditInput = meetupRevision.extend({
  spot: spotSchema.extend({ spotName: z.string().trim().min(1).max(500), spotAddress: z.string().trim().min(1).max(1000) }).strict().optional(),
  meetupTime: z.iso.datetime({ offset: true }).optional(),
  demoMode: z.boolean().optional(),
});
export const meetupConfirmInput = meetupRevision;
export const notificationInput = z.union([z.object({
  action: z.enum(['READ', 'CLEAR']),
  ids: z.array(z.string().regex(/^[\dTZ:.\-]{24}#[\da-f-]{36}$/i)).min(1).max(notificationLimit),
}).strict(), z.object({ action: z.literal('CLEAR_ALL') }).strict()]);

export const presenceInput = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  demoBypassLocation: z.boolean().optional(),
}).strict();
export const verifyQrInput = z.object({ presenterId: userId, token: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const blockInput = z.object({ blockedUserId: userId }).strict();
export const unmatchInput = z.object({
  block: z.boolean().default(false),
  report: z.object({ reason: z.enum(reportReasons), details: z.string().trim().max(500).optional() }).strict().optional(),
}).strict();
export const reportInput = z.object({
  reportedUserId: userId, matchId: z.string().optional(), reason: z.enum(reportReasons),
  details: z.string().trim().max(500).optional(),
}).strict();

export const meetupReviewInput = z.object({
  punctuality: z.number().int().min(0).max(3),
  communication: z.number().int().min(0).max(3),
  respect: z.number().int().min(0).max(3),
  energy: z.number().int().min(0).max(3),
  rating: z.number().int().min(1).max(5),
}).strict();
