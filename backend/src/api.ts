import { faceVerified, verifyAccountFace } from './face-verification';
import { demoProfileIds } from './demo-profiles';
import { complete } from './vibe';
import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyHandlerV2WithJWTAuthorizer } from 'aws-lambda';
import { z, ZodError } from 'zod';
import { icebreaker, generateVibe, chatStarters } from './ai';
import { vibeEditInput, blockInput, budgetSchema, meetupReviewInput, meetupConfirmInput, meetupEditInput, messageInput, notificationInput, presenceInput, profileDetailsInput, profileInput, reportInput, spotSchema, swipeInput, unmatchInput, userId, verifyQrInput } from './validation';
import { allowedDiscoverBudget, compatibleBudgets, spamLimits, tiers, type SpamStatus } from './contracts';
import { campusIdentity } from './signup';
import * as store from './store';
import { checkInOpen, distanceMeters, makeQr, verifyQr } from './trust';
import { startWorkflow, stopWorkflow } from './workflow';
import { removeSelfie, selfiePreview, selfieUpload } from './selfie';
import { keepsakePhotos, keepsakeUpload, removeKeepsake } from './keepsakes';
import venueConfig from './spots.json';

import { searchPlaces } from './places';

const campus = spotSchema.parse(venueConfig[0]);

function json(statusCode: number, body: unknown) {
  return { statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) };
}

function failure(statusCode: number, code: string, message: string) {
  return json(statusCode, { error: { code, message } });
}

export const handler: APIGatewayProxyHandlerV2WithJWTAuthorizer = async event => {
  if (event.routeKey === 'GET /health') return json(200, { status: 'ok' });
  const claims = event.requestContext.authorizer?.jwt.claims;
  const actor = userId.safeParse(claims?.sub);
  const identity = campusIdentity(claims?.email);
  if (!actor.success || !identity || (claims?.email_verified !== true && claims?.email_verified !== 'true')) {
    return failure(401, 'UNAUTHORIZED', 'Sign in with a verified campus email.');
  }
  const id = actor.data;
  try {
    if (event.routeKey === 'PUT /profile' && event.body && !event.isBase64Encoded && Buffer.byteLength(event.body) <= 8192) {
      const input = profileInput.parse(JSON.parse(event.body));
      if (input.age !== undefined && input.age < 18) return failure(403, 'UNDER_AGE', 'You must be at least 18 to join Giftfold.');
    }
    const username = typeof claims?.['cognito:username'] === 'string' ? claims['cognito:username'] : undefined;
    const verified = await faceVerified(id, identity.email, username);
    if (event.routeKey === 'GET /account/face-check') return json(200, { verified, email: identity.email });
    if (event.routeKey === 'POST /account/face-check') {
      if (verified) return json(200, { verified: true, email: identity.email });
      if (!event.body || event.isBase64Encoded || Buffer.byteLength(event.body) > 1024) return failure(400, 'INVALID_BODY', 'Send your face check result.');
      const { token } = z.object({ token: z.string().uuid() }).strict().parse(JSON.parse(event.body));
      try { await verifyAccountFace(id, identity.email, token); }
      catch (cause) {
        if (!(cause instanceof Error) || cause.name !== 'TransactionCanceledException') throw cause;
        return failure(400, 'FACE_PROOF_INVALID', 'Face check expired. Check your face again.');
      }
      return json(200, { verified: true, email: identity.email });
    }
    if (!verified) return failure(403, 'FACE_CHECK_REQUIRED', 'Complete your camera face check to continue.');
    if (event.body && (event.isBase64Encoded || Buffer.byteLength(event.body) > 8192)) {
      return failure(400, 'INVALID_BODY', 'Send a JSON body of at most 8 KB.');
    }
    const body: unknown = event.body ? JSON.parse(event.body) : undefined;
    if (event.routeKey === 'PUT /profile') {
      const input = profileInput.parse(body);
      if (input.age !== undefined && input.age < 18) return failure(403, 'UNDER_AGE', 'You must be at least 18 to join Giftfold.');
      const profile = await store.getProfile(id);
      const age = input.details?.age ?? input.age ?? profile?.age;
      if (age === undefined) return failure(400, 'INVALID_INPUT', 'Enter your age.');
      if (age < 18) return failure(403, 'UNDER_AGE', 'You must be at least 18 to join Giftfold.');
      const vibe = input.vibe ?? profile?.vibe;
      if (!profile && !vibe) return failure(400, 'VIBE_REQUIRED', 'Complete your vibe questions.');
      const changed = JSON.stringify(input.wishlist) !== JSON.stringify(profile?.wishlist) || JSON.stringify(vibe) !== JSON.stringify(profile?.vibe);
      const generated = vibe && changed ? await generateVibe(input.wishlist, vibe) : {};
      const now = new Date().toISOString();
      const updated = {
        vibeTags: [], budgetTier: '300_700' as const, surpriseIdeas: [], aiFallback: true, ...profile, ...input.details, userId: id, email: identity.email, campus: identity.domain, age, wishlist: input.wishlist,
        ...generated, ...(vibe && { vibe }),
        ...(profile?.tagsEdited && { vibeTags: profile.vibeTags }), ...(input.vibeTags && { vibeTags: input.vibeTags, tagsEdited: true }), ...(profile && { budgetTier: profile.budgetTier }), repScore: profile?.repScore ?? 100, verifiedSwaps: profile?.verifiedSwaps ?? 0,
        priorityBoost: profile?.priorityBoost ?? false, createdAt: profile?.createdAt ?? now, updatedAt: now,
      };
      await store.saveProfile(updated, profile);
      return json(200, store.publicProfile(updated));
    }
    const profile = await store.getProfile(id);
    if (!profile || profile.campus !== identity.domain) {
      return failure(404, 'PROFILE_REQUIRED', 'Create your campus wishlist first.');
    }
    if (['GET /deck', 'POST /swipes'].includes(event.routeKey) && !complete(profile)) return failure(403, 'VIBE_REQUIRED', 'Complete your vibe questions before discovery.');
    switch (event.routeKey) {
      case 'POST /account/presence': {
        const input = z.object({ sessionId: z.string().uuid(), active: z.boolean() }).strict().parse(body);
        await store.recordPresence(id, input.sessionId, input.active);
        return json(200, { recorded: true });
      }
      case 'GET /users/{id}/presence': {
        const targetId = userId.parse(event.pathParameters?.id);
        const target = await store.getProfile(targetId);
        if (!target || target.campus !== profile.campus || await store.blocked(id, targetId)) return json(200, { online: false });
        return json(200, { online: await store.onlineNow(targetId) });
      }
      case 'GET /matches/{id}/starters': {
        const match = await store.getMatch(event.pathParameters?.id ?? '');
        if (!match || store.matchClosed(match) || (match.userA !== id && match.userB !== id)) {
          return failure(403, 'FORBIDDEN', 'This chat is available to its participants.');
        }
        const peer = await store.getProfile(match.userA === id ? match.userB : match.userA);
        if (!peer) return failure(404, 'PROFILE_UNAVAILABLE', 'This exchange is unavailable.');
        const cached = await store.getChatStarters(match.matchId, id);
        if (cached?.ownerVersion === profile.updatedAt && cached.peerVersion === peer.updatedAt) {
          return json(200, { suggestions: cached.suggestions, source: cached.source });
        }
        const suggestions = await chatStarters(profile, peer);
        await store.saveChatStarters(match, id, suggestions, profile.updatedAt, peer.updatedAt);
        return json(200, suggestions);
      }
      case 'GET /reviews/pending':
        return json(200, { meetups: await store.pendingMeetupReviews(id) });
      case 'GET /profile/vibe':
        return json(200, { vibe: profile.vibe ?? null, vibeTags: profile.vibeTags });
      case 'PUT /profile/vibe': {
        const { vibeTags, ...vibe } = vibeEditInput.parse(body);
        const changed = JSON.stringify(vibe) !== JSON.stringify(profile.vibe);
        const generated = changed ? await generateVibe(profile.wishlist, vibe) : {};
        const updated = { ...profile, ...generated, budgetTier: profile.budgetTier, vibe, ...(profile.tagsEdited && { vibeTags: profile.vibeTags }), ...(vibeTags && { vibeTags, tagsEdited: true }), updatedAt: new Date().toISOString() };
        await store.saveProfile(updated, profile);
        return json(200, store.publicProfile(updated));
      }
      case 'GET /profile':
        return json(200, store.publicProfile(profile));
      case 'GET /profile/details':
        return json(200, store.profileDetails(profile));
      case 'PATCH /profile/details': {
        const details = profileDetailsInput.parse(body);
        await store.setProfileDetails(profile, details);
        return json(200, details);
      }
      case 'GET /profile/selfie':
        return json(200, await selfiePreview(id));
      case 'POST /profile/selfie':
        return json(200, await selfieUpload(id));
      case 'DELETE /profile/selfie':
        await removeSelfie(id);
        return json(200, { removed: true });
      case 'PATCH /profile/budget': {
        const { budgetTier } = budgetSchema.parse(body);
        await store.setBudget(profile, budgetTier);
        return json(200, store.publicProfile({ ...profile, budgetTier }));
      }
      case 'GET /deck': {
        const limit = Number(event.queryStringParameters?.limit ?? 10);
        if (!Number.isInteger(limit) || limit < 1 || limit > 10) return failure(400, 'INVALID_LIMIT', 'Choose a limit from 1 to 10.');
        const budget = event.queryStringParameters?.budgetTier;
        const filter = budget === undefined ? undefined : z.enum([...tiers, 'ALL']).parse(budget);
        if (filter && !allowedDiscoverBudget(profile.budgetTier, filter)) return failure(400, 'BUDGET_FILTER_TOO_HIGH', 'Choose a price range within your saved wishlist budget.');
        return json(200, await store.deck(profile, limit, filter));
      }
      case 'GET /wishlist/requests':
        return json(200, await store.wishlistRequests(profile));
      case 'GET /notifications':
        return json(200, await store.notifications(id));
      case 'POST /notifications': {
        const input = notificationInput.parse(body);
        if (input.action === 'CLEAR_ALL') await store.clearAllNotifications(id);
        else await store.updateNotifications(id, input.action, input.ids);
        return json(200, { updated: true });
      }
      case 'GET /meetups/history':
        return json(200, await store.pastMeetups(id));
      case 'POST /swipes':
      case 'POST /wishlist/requests/{id}': {
        const requestAction = event.routeKey === 'POST /wishlist/requests/{id}';
        const decision = requestAction ? z.object({ decision: z.enum(['ACCEPT', 'REJECT']) }).strict().parse(body).decision : undefined;
        const { targetId, direction } = requestAction
          ? { targetId: userId.parse(event.pathParameters?.id), direction: 'RIGHT' as const } : swipeInput.parse(body);
        if (decision === 'REJECT') {
          await store.declineRequest(id, targetId);
          return json(200, { rejected: true });
        }
        if (requestAction && !complete(profile)) return failure(403, 'VIBE_REQUIRED', 'Complete your vibe questions before accepting requests.');
        if (demoProfileIds.includes(targetId)) {
          if (!await store.saveSwipe(id, targetId, direction)) return failure(409, 'ALREADY_SWIPED', 'This demo wishlist was already requested.');
          return json(200, { matched: false, demo: true });
        }
        const target = await store.getProfile(targetId);
        if (id === targetId || !target || !complete(target) || target.campus !== profile.campus || !compatibleBudgets(target.budgetTier, profile.budgetTier)
            || !await faceVerified(target.userId, target.email) || await store.discoverySuppressed(id, targetId)) return failure(403, 'CARD_UNAVAILABLE', 'This card is no longer available.');
        const [userA, userB] = [id, targetId].sort();
        const matchId = userA + '_' + userB;
        const existing = await store.getMatch(matchId);
        if (existing && existing.status !== 'UNMATCHED') return failure(409, 'CARD_UNAVAILABLE', 'This exchange is already matched or unavailable.');
        const after = await store.consentAfter(existing);
        if (requestAction && !await store.reciprocal(id, targetId, after)) return failure(409, 'REQUEST_UNAVAILABLE', 'This request is no longer available.');
        const alreadyRequested = direction === 'RIGHT' && await store.reciprocal(targetId, id, after);
        if (!await store.saveSwipe(id, targetId, direction, true, requestAction, Boolean(after && !alreadyRequested))) return failure(409, 'ALREADY_SWIPED', 'This request changed. Reload your requests.');
        if (direction === 'LEFT') return json(200, { matched: false });
        if (!await store.reciprocal(id, targetId, after)) {
          if (!alreadyRequested) await store.notifyUser(targetId, { kind: 'REQUEST_RECEIVED' });
          return json(200, { matched: false });
        }
        if (!existing || existing.status === 'UNMATCHED') {
          const created = await store.createMatch({
            matchId, userA, userB, status: 'CHATTING', createdAt: new Date().toISOString(),
            icebreaker: 'What small gift would make a cold day on campus a little warmer?',
          }, [profile, target], existing, after);
          if (created) {
            await store.notifyUser(targetId, { kind: 'REQUEST_ACCEPTED', matchId });
            await store.setIcebreaker(matchId, await icebreaker([profile, target]));
          } else {
            const current = await store.getMatch(matchId);
            if (!current || store.matchClosed(current)) return failure(409, 'CARD_UNAVAILABLE', 'This request changed. Reload Discover.');
          }
        }
        return json(200, { matched: true, matchId });
      }
      case 'GET /locks/{id}/keepsakes':
      case 'POST /locks/{id}/keepsakes':
      case 'DELETE /locks/{id}/keepsakes': {
        const lock = await store.lockForParticipant(event.pathParameters?.id ?? '', id);
        if (!lock) return failure(403, 'FORBIDDEN', 'This meetup is available to its participants.');
        if (event.routeKey.startsWith('GET')) return json(200, await keepsakePhotos(lock));
        if (event.routeKey.startsWith('DELETE')) {
          await removeKeepsake(lock.lockId, id);
          return json(200, { removed: true });
        }
        if (!lock.qrVerified && lock.outcome !== 'VERIFIED_SWAP') {
          return failure(409, 'EXCHANGE_UNVERIFIED', 'Verify the exchange before uploading a keepsake.');
        }
        return json(200, await keepsakeUpload(lock.lockId, id));
      }
      case 'GET /locks/{id}/review':
      case 'POST /locks/{id}/review':
      case 'POST /locks/{id}/repeat': {
        const lock = await store.getLock(event.pathParameters?.id ?? '');
        if (!lock || (lock.userA !== id && lock.userB !== id)) return failure(403, 'FORBIDDEN', 'This meetup is available to its participants.');
        const match = await store.getMatch(lock.matchId);
        if (!match || store.matchClosed(match)) return failure(403, 'FORBIDDEN', 'This exchange is closed.');
        if (event.routeKey.endsWith('/repeat')) {
          if (lock.status === 'CANCELLED' || !lock.outcome || !['VERIFIED_SWAP', 'BOTH_PRESENT_NO_QR'].includes(lock.outcome)) {
            return failure(409, 'MEETUP_INCOMPLETE', 'Complete this meetup before planning another.');
          }
          if (match.activeLockId !== lock.lockId) return json(200, { matchId: match.matchId });
          await store.repeatMeetup(match, lock);
          return json(200, { matchId: match.matchId });
        }
        if (!store.reviewEligible(lock)) return failure(409, 'MEETUP_INCOMPLETE', 'Complete the meetup before leaving feedback.');
        if (event.routeKey.startsWith('POST')) {
          const review = meetupReviewInput.parse(body);
          try { await store.saveMeetupReview(lock, id, review); }
          catch (cause) {
            if (!(cause instanceof Error) || cause.name !== 'TransactionCanceledException') throw cause;
            const saved = await store.meetupReview(lock, id);
            if (!saved.review) return failure(409, 'REVIEW_CHANGED', 'The exchange changed. Reload and try again.');
          }
        }
        return json(200, await store.meetupReview(lock, id));
      }
      case 'GET /locks/{id}': {
        const lock = await store.lockForParticipant(event.pathParameters?.id ?? '', id);
        return lock ? json(200, lock) : failure(403, 'FORBIDDEN', 'This lock is available to its participants.');
      }
      case 'GET /matches/{id}/places':
      case 'GET /matches/{id}/meetup':
      case 'PATCH /matches/{id}/meetup':
      case 'POST /matches/{id}/meetup/reject':
      case 'POST /matches/{id}/meetup/confirm': {
        const matchId = event.pathParameters?.id ?? '';
        const forbidden = () => failure(403, 'FORBIDDEN', 'This match is available to its participants.');
        let match = await store.getMatch(matchId);
        if (!match || store.matchClosed(match) || (match.userA !== id && match.userB !== id)) return forbidden();
        if (event.routeKey === 'GET /matches/{id}/places') {
          if (match.status !== 'CHATTING') return failure(409, 'MATCH_LOCKED', 'This meetup is already locked.');
          const query = z.string().trim().min(1).max(200).parse(event.queryStringParameters?.q);
          try { return json(200, await searchPlaces(query, campus)); }
          catch { return failure(503, 'PLACES_UNAVAILABLE', 'Place search is unavailable. Try again or choose a pin on the map.'); }
        }

        const conflict = () => failure(409, 'MEETUP_CHANGED', 'The meetup changed. Review the latest pin and time.');
        if (event.routeKey === 'PATCH /matches/{id}/meetup') {
          const { revision, spot, meetupTime, demoMode } = meetupEditInput.parse(body);
          if (match.status !== 'CHATTING') return conflict();
          const draft = await store.meetupDraft(match, campus);
          if (draft.revision !== revision) return conflict();
          if (demoMode && process.env.DEMO_MODE_ENABLED !== 'true') return failure(400, 'DEMO_DISABLED', 'Demo mode is disabled.');
          if (meetupTime && Date.parse(meetupTime) <= Date.now()) return failure(400, 'INVALID_MEETUP', 'Choose a future meetup time.');
          try {
            const updated = await store.editMeetup(match, draft, { ...spot, ...(meetupTime && { meetupTime }), ...(demoMode !== undefined && { demoMode }) }, id);
            return json(200, { draft: updated });
          } catch (error) {
            if (store.isConditional(error) || (error instanceof Error && error.name === 'TransactionCanceledException')) return conflict();
            throw error;
          }
        }

        if (event.routeKey === 'POST /matches/{id}/meetup/reject') {
          const { revision } = meetupConfirmInput.parse(body);
          const draft = await store.meetupDraft(match, campus);
          if (match.status !== 'CHATTING' || match.activeLockId || draft.revision !== revision) return conflict();
          try { return json(200, { draft: await store.rejectMeetup(match, draft, campus, id) }); }
          catch (error) {
            if (store.isConditional(error) || (error instanceof Error && error.name === 'TransactionCanceledException')) return conflict();
            throw error;
          }
        }

        const confirm = event.routeKey === 'POST /matches/{id}/meetup/confirm';
        const input = confirm ? meetupConfirmInput.parse(body) : undefined;
        for (let attempt = 0; attempt < 5; attempt++) {
          if (!match || store.matchClosed(match)) return forbidden();
          const draft = await store.meetupDraft(match, campus);
          if (input && (draft.revision !== input.revision || (match.activeLockId && !match.meetup))) return conflict();
          if (match.activeLockId) {
            const lock = await store.getLock(match.activeLockId);
            if (lock) {
              await startWorkflow(lock.lockId);
              return json(200, { draft: { ...draft, spotName: lock.spotName, spotAddress: lock.spotAddress,
                spotLat: lock.spotLat, spotLng: lock.spotLng, meetupTime: lock.meetupTime,
                demoMode: lock.demoMode, userAConfirmed: true, userBConfirmed: true }, lockId: lock.lockId });
            }
          }
          if (!input) return json(200, { draft });
          if (match.status !== 'CHATTING') return conflict();
          if (!draft.meetupTime || Date.parse(draft.meetupTime) <= Date.now()) {
            return failure(400, 'INVALID_MEETUP', 'Choose a future meetup time.');
          }
          try {
            const updated = await store.confirmMeetup(match, draft, id);
            if (updated.lockId) await startWorkflow(updated.lockId);
            return json(200, updated);
          } catch (error) {
            if (!store.isConditional(error) && !(error instanceof Error && error.name === 'TransactionCanceledException')) throw error;
            match = await store.getMatch(matchId);
          }
        }
        return conflict();
      }
      case 'POST /locks/{id}/checkin':
      case 'GET /locks/{id}/qr':
      case 'POST /locks/{id}/verify-qr': {
        const lock = await store.getLock(event.pathParameters?.id ?? '');
        if (!lock || (lock.userA !== id && lock.userB !== id)) return failure(403, 'FORBIDDEN', 'This lock is available to its participants.');
        if (lock.status !== 'LOCKED') return failure(409, 'LOCK_INACTIVE', 'This meetup is no longer active.');
        if (event.routeKey === 'GET /locks/{id}/qr') {
          return json(200, makeQr(lock.hmacSecret, lock.lockId, id));
        }
        if (!checkInOpen(lock)) return failure(409, 'CHECKIN_CLOSED', 'Check-in opens 15 minutes before the meetup.');
        if (event.routeKey === 'POST /locks/{id}/checkin') {
          const { lat, lng, demoBypassLocation } = presenceInput.parse(body);
          if (demoBypassLocation && (!lock.demoMode || process.env.ALLOW_DEMO_BYPASS !== 'true')) {
            return failure(400, 'DEMO_DISABLED', 'Demo location bypass is disabled.');
          }
          const distance = demoBypassLocation ? 0 : distanceMeters(lat, lng, lock);
          if (distance > lock.checkInRadiusMeters) {
            return json(403, { error: { code: 'OUT_OF_RANGE', message: 'Move closer to the agreed venue.' },
              distanceMeters: Math.round(distance), spotName: lock.spotName });
          }
          return json(200, store.lockView(await store.recordCheckIn(lock, id)));
        }
        const { presenterId, token } = verifyQrInput.parse(body);
        const peer = lock.userA === id ? lock.userB : lock.userA;
        if (presenterId !== peer || !verifyQr(lock.hmacSecret, lock.lockId, presenterId, token)) {
          return failure(403, 'INVALID_QR', 'Scan your partner’s current QR code for this meetup.');
        }
        return json(200, store.lockView(await store.recordScan(lock, id)));
      }
      case 'POST /matches/{id}/unmatch': {
        const options = unmatchInput.parse(body);
        const matchId = event.pathParameters?.id ?? '';
        for (let attempt = 0; attempt < 5; attempt++) {
          const match = await store.getMatch(matchId);
          if (!match || (match.userA !== id && match.userB !== id)) return failure(403, 'FORBIDDEN', 'This match is unavailable.');
          const peer = match.userA === id ? match.userB : match.userA;
          const lock = match.activeLockId ? await store.getLock(match.activeLockId) : undefined;
          if (await store.unmatchRecorded(matchId, id)) {
            if (lock?.status === 'CANCELLED') await stopWorkflow(lock.executionArn);
            return json(200, { unmatched: true });
          }
          try { await store.closeExchange(id, peer, match, lock, { ...options, unmatch: true }); }
          catch (error) {
            if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') throw error;
            continue;
          }
          if (lock?.status === 'LOCKED') await stopWorkflow(lock.executionArn);
          return json(200, { unmatched: true });
        }
        return failure(409, 'MATCH_CHANGED', 'The match changed. Try again.');
      }
      case 'POST /blocks': {
        const { blockedUserId } = blockInput.parse(body);
        const target = await store.getProfile(blockedUserId);
        if (blockedUserId === id || target?.campus !== profile.campus) return failure(403, 'FORBIDDEN', 'This campus participant is unavailable.');
        const match = await store.getMatch([id, blockedUserId].sort().join('_'));
        const lock = match?.activeLockId ? await store.getLock(match.activeLockId) : undefined;
        await store.blockUser(id, blockedUserId, match, lock);
        if (lock?.status === 'LOCKED' || lock?.status === 'CANCELLED') await stopWorkflow(lock.executionArn);
        return json(200, { blocked: true });
      }
      case 'POST /reports': {
        const report = reportInput.parse(body);
        const target = await store.getProfile(report.reportedUserId);
        if (report.reportedUserId === id || target?.campus !== profile.campus) return failure(403, 'FORBIDDEN', 'This campus participant is unavailable.');
        if (report.matchId && report.matchId !== [id, report.reportedUserId].sort().join('_')) {
          return failure(403, 'FORBIDDEN', 'This match is unavailable.');
        }
        if (report.matchId && !await store.getMatch(report.matchId)) return failure(403, 'FORBIDDEN', 'This match is unavailable.');
        return json(201, { reportId: await store.reportUser(id, report) });
      }
      case 'GET /matches/{id}/warnings': {
        // Stays readable after the match closes so the sender can see why.
        const match = await store.getMatch(event.pathParameters?.id ?? '');
        if (!match || (match.userA !== id && match.userB !== id)) return failure(403, 'FORBIDDEN', 'This chat is available to its participants.');
        const warningCount = await store.getWarningCount(match.matchId, id);
        return json(200, { warningCount, banned: match.status === 'BLOCKED' && warningCount >= spamLimits.warnings } satisfies SpamStatus);
      }
      case 'GET /matches':
        return json(200, await store.matches(id));
      case 'GET /matches/{id}/messages':
      case 'POST /matches/{id}/messages': {
        const match = await store.getMatch(event.pathParameters?.id ?? '');
        if (!match || store.matchClosed(match) || (match.userA !== id && match.userB !== id)) {
          return failure(403, 'FORBIDDEN', 'This chat is available to its participants.');
        }
        if (event.routeKey.startsWith('GET')) {
          const cursor = event.queryStringParameters?.after;
          if (cursor && !/^[\dTZ:.\-]{24}#[\da-f-]{36}$/i.test(cursor)) return failure(400, 'INVALID_CURSOR', 'Invalid message cursor.');
          return json(200, await store.messages(match.matchId, cursor, match.createdAt));
        }
        const createdAt = new Date().toISOString();
        const input = messageInput.parse(body);
        const otherUser = match.userA === id ? match.userB : match.userA;
        const message = { id: `${createdAt}#${randomUUID()}`, senderId: id, body: input.body, createdAt };
        await store.addMessage(match.matchId, message, otherUser, match.createdAt);
        return json(201, message);
      }
      default:
        return failure(404, 'NOT_FOUND', 'This route does not exist.');
    }
  } catch (error) {
    if (error instanceof ZodError) return failure(400, 'INVALID_INPUT', error.issues[0]?.message ?? 'Invalid request.');
    if (error instanceof SyntaxError) return failure(400, 'INVALID_BODY', 'Send a valid JSON body.');
    if (store.isConditional(error) || (error instanceof Error && error.name === 'TransactionCanceledException')) return failure(409, 'PROFILE_CHANGED', 'Your profile changed. Reload and try again.');
    return failure(500, 'INTERNAL', 'The swap service is temporarily unavailable.');
  }
};
