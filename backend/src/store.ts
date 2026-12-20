import { demoProfiles } from './demo-profiles';
import { suggestedCollege } from './locations';
import { faceVerified } from './face-verification';
import type { DiscoverBudget, VibeInput, VibeFeatures, WishlistRequests, WishlistRequest, PastMeetup } from './contracts';
import { complete, compare, explanations } from './vibe';
import { randomBytes, randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand, type QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { summarizeReviews, type StoredReview } from './review-summary';
import type { MeetupReview, PendingMeetupReview, ChatStarterState } from './contracts';
import { allowedDiscoverBudget, budgetCeiling, budgetGroup, matchesDiscoverBudget, notificationLimit, spamLimits, tiers } from './contracts';
import type { AppNotification, MeetupEvent, NotificationKind, ProfileDetails, BudgetTier, Card, ChatMessage, LockView, Match, MeetupDraft, Spot, Outcome, Profile, ProposalMessage, ThreadMessage } from './contracts';

import { evaluate, evaluationTime, reputationEffect, trustSettings } from './trust';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({ endpoint: process.env.DYNAMODB_ENDPOINT }),
  { marshallOptions: { removeUndefinedValues: true } });
const table = () => process.env.TABLE_NAME ?? 'FrostSwapTable';
const user = (id: string) => 'USER#' + id;
const matchKey = (id: string) => 'MATCH#' + id;
const profileKey = (id: string) => ({ PK: user(id), SK: 'PROFILE' });
const tierKey = (campus: string, tier: BudgetTier) => `CAMPUS#${campus}#TIER#${budgetGroup(tier)}`;
const repKey = (rep: number, id: string) => `REP#${String(rep).padStart(4, '0')}#${id}`;

export type StoredProfile = Profile & { location?: ProfileDetails['location']; vibe?: VibeInput; features?: VibeFeatures; tagsEdited?: boolean; email: string; campus: string; age: number; createdAt: string; updatedAt: string; priorityBoost: boolean; displayName?: string; interests?: string };
export function publicProfile(profile: StoredProfile): Profile {
  const { userId, wishlist, vibeTags, budgetTier, surpriseIdeas, repScore, verifiedSwaps, aiFallback } = profile;
  return { userId, wishlist, vibeTags, budgetTier, surpriseIdeas, repScore, verifiedSwaps, aiFallback, vibeComplete: Boolean(complete(profile)) };
}
export function card(profile: Pick<StoredProfile, 'userId' | 'wishlist' | 'vibeTags' | 'repScore' | 'verifiedSwaps'> & Partial<Pick<StoredProfile, 'displayName' | 'budgetTier'>>): Card {
  const { userId, wishlist, vibeTags, repScore, verifiedSwaps } = profile;
  return { userId, wishlist, vibeTags, repScore, sharedInterests: [], verifiedSwapper: verifiedSwaps > 0,
    ...(profile.displayName?.trim() && { displayName: profile.displayName.trim() }), ...(profile.budgetTier && { budgetTier: profile.budgetTier }) };
}

async function get(PK: string, SK: string) {
  return (await db.send(new GetCommand({ TableName: table(), Key: { PK, SK }, ConsistentRead: true }))).Item;
}
async function query(input: Omit<QueryCommandInput, 'TableName'>) {
  const items: Record<string, unknown>[] = [];
  let cursor: QueryCommandInput['ExclusiveStartKey'];
  do {
    const page = await db.send(new QueryCommand({ TableName: table(), ...input, ExclusiveStartKey: cursor }));
    items.push(...(page.Items ?? []));
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return items;
}
async function userItems(id: string, prefix: string) {
  return query({ KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)', ExpressionAttributeValues: {
    ':pk': user(id), ':prefix': prefix,
  }, ConsistentRead: true });
}

export async function getProfile(id: string): Promise<StoredProfile | undefined> {
  return await get(user(id), 'PROFILE') as StoredProfile | undefined;
}

export async function saveProfile(profile: StoredProfile, previous?: StoredProfile) {
  await db.send(new PutCommand({
    TableName: table(), Item: { ...profileKey(profile.userId), ...profile, onboardingComplete: true,
      GSI1PK: tierKey(profile.campus, profile.budgetTier), GSI1SK: repKey(profile.repScore, profile.userId) },
    ConditionExpression: previous ? 'updatedAt = :previous' : 'attribute_not_exists(PK)',
    ...(previous && { ExpressionAttributeValues: { ':previous': previous.updatedAt } }),
  }));
}

export function profileDetails(profile: StoredProfile): ProfileDetails {
  const suggestion = suggestedCollege(profile.campus);
  return { displayName: profile.displayName ?? '', age: profile.age, interests: profile.interests ?? '',
    ...(profile.location && { location: profile.location }), ...(suggestion && { suggestedCollege: suggestion }) };
}

export async function setProfileDetails(profile: StoredProfile, details: ProfileDetails) {
  await db.send(new UpdateCommand({
    TableName: table(), Key: profileKey(profile.userId),
    UpdateExpression: 'SET displayName = :name, age = :age, interests = :interests, updatedAt = :updated' +
      (details.location ? ', #location = :location' : ''),
    ...(details.location && { ExpressionAttributeNames: { '#location': 'location' } }),
    ConditionExpression: 'attribute_exists(PK) AND updatedAt = :previous',
    ExpressionAttributeValues: { ':name': details.displayName, ':age': details.age, ':interests': details.interests,
      ...(details.location && { ':location': details.location }),
      ':updated': new Date().toISOString(), ':previous': profile.updatedAt },
  }));
}

export async function setBudget(profile: StoredProfile, tier: BudgetTier) {
  await db.send(new UpdateCommand({
    TableName: table(), Key: profileKey(profile.userId),
    UpdateExpression: 'SET budgetTier = :tier, GSI1PK = :index, updatedAt = :updated',
    ConditionExpression: 'attribute_exists(PK) AND updatedAt = :previous',
    ExpressionAttributeValues: {
      ':tier': tier, ':index': tierKey(profile.campus, tier), ':updated': new Date().toISOString(), ':previous': profile.updatedAt,
    },
  }));
}

export async function deck(profile: StoredProfile, limit: number, filter: DiscoverBudget = profile.budgetTier) {
  if (!allowedDiscoverBudget(profile.budgetTier, filter)) throw new RangeError('Discovery filters cannot exceed your wishlist budget.');
  const groups = [...new Set((filter === 'ALL' ? tiers.filter(tier => allowedDiscoverBudget(profile.budgetTier, tier)) : [filter]).map(budgetGroup))];
  const [candidates, items] = await Promise.all([
    Promise.all(groups.map(tier => query({ IndexName: 'GSI1', KeyConditionExpression: 'GSI1PK = :partition',
      ExpressionAttributeValues: { ':partition': tierKey(profile.campus, tier) }, ScanIndexForward: false }))).then(pages => pages.flat()),
    query({ KeyConditionExpression: 'PK = :pk', ExpressionAttributeValues: { ':pk': user(profile.userId) }, ConsistentRead: true }),
  ]);
  const excluded = new Set<unknown>([profile.userId]);
  for (const item of items) {
    if (typeof item.SK === 'string' && /^(BLOCK|BLOCKEDBY|REPORTED|REPORTEDBY)#/.test(item.SK)) excluded.add(item.SK.split('#')[1]);
  }
  const eligible = (candidates as StoredProfile[])
    .filter(candidate => complete(candidate) && !excluded.has(candidate.userId) && matchesDiscoverBudget(candidate.budgetTier, filter)
      && budgetCeiling[candidate.budgetTier] <= budgetCeiling[profile.budgetTier]);
  const checks = await Promise.all(eligible.map(async candidate => {
    const [verified, suppressed, match] = await Promise.all([faceVerified(candidate.userId, candidate.email),
      discoverySuppressed(profile.userId, candidate.userId), getMatch([profile.userId, candidate.userId].sort().join('_'))]);
    return verified && !suppressed && (!match || match.status === 'UNMATCHED');
  }));
  const people = eligible.filter((_, index) => checks[index]);
  const demoCount = Math.min(3, people.length ? Math.max(0, limit - 1) : limit);
  const catalog = demoProfiles({ ...profile, budgetTier: filter === 'ALL' ? profile.budgetTier : filter });
  const start = Math.floor(Math.random() * catalog.length);
  const demos = [...catalog.slice(start), ...catalog.slice(0, start)].slice(0, demoCount).sort((a, b) => compare(a, b, profile));
  const real = people.sort((a, b) => compare(a, b, profile)).slice(0, limit - demoCount)
    .map(candidate => ({ ...candidate, isDemo: false as const }));
  // A couple of labeled samples lead into real people, with another sample later in the deck.
  const selected = [...demos.slice(0, 2), ...real.slice(0, 2), ...demos.slice(2), ...real.slice(2)];
  return Promise.all(selected.map(async candidate => ({
    ...card(candidate), isDemo: candidate.isDemo, sharedInterests: explanations(profile, candidate),
    ...(candidate.isDemo ? {} : { reviewSummary: await reviewSummary(candidate.userId) }),
  })));

}

export async function saveSwipe(actor: string, target: string, direction: 'LEFT' | 'RIGHT', trackRequest = false, acceptRequest = false, renewRequest = false) {
  try {
    const swipe = {
      TableName: table(), Item: { PK: user(actor), SK: 'SWIPE#' + target, direction, createdAt: new Date().toISOString(),
        ...(acceptRequest && { reply: true }) },
    };
    if (trackRequest && direction === 'RIGHT') {
      await db.send(new TransactWriteCommand({ TransactItems: [
        { Put: swipe },
        { Update: { TableName: table(), Key: { PK: user(target), SK: 'REQUEST#' + actor },
          UpdateExpression: renewRequest ? 'SET #status = :pending, createdAt = :now'
            : 'SET #status = if_not_exists(#status, :pending), createdAt = if_not_exists(createdAt, :now)',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':pending': 'PENDING', ':now': swipe.Item.createdAt } } },
        ...(acceptRequest ? [{ Update: { TableName: table(), Key: { PK: user(actor), SK: 'REQUEST#' + target },
          UpdateExpression: 'SET #status = :accepted', ConditionExpression: '#status = :pending OR #status = :accepted',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':accepted': 'ACCEPTED', ':pending': 'PENDING' } } }] : []),
      ] }));
    } else if (trackRequest) await db.send(new TransactWriteCommand({ TransactItems: [
      { Put: swipe }, { Delete: { TableName: table(), Key: { PK: user(target), SK: 'REQUEST#' + actor } } },
    ] }));
    else await db.send(new PutCommand(swipe));
  } catch (error) {
    if (!isConditional(error) && !(error instanceof Error && error.name === 'TransactionCanceledException')) throw error;
    return false;
  }
  return true;
}

const notificationKey = (actor: string, id: string) => ({ PK: user(actor), SK: 'NOTIFICATION#' + id });
type NotificationDetails = Pick<AppNotification, 'kind' | 'matchId' | 'spotName' | 'meetupTime'>;

/** Notifications expire after 30 days so an ignored list cannot grow forever. */
function notificationPut(recipient: string, details: NotificationDetails) {
  const createdAt = new Date().toISOString();
  const id = createdAt + '#' + randomUUID();
  return { Put: { TableName: table(), Item: { ...notificationKey(recipient, id), id, createdAt, read: false, ...details,
    expiresAt: Math.floor(Date.now() / 1000) + 30 * 86_400 } } };
}

export async function notifyUser(recipient: string, details: NotificationDetails) {
  // The action that caused this has already succeeded, so a failure here must not fail the request.
  try { await db.send(new PutCommand(notificationPut(recipient, details).Put)); }
  catch (error) { console.error('Notification failed', error); }
}

export async function notifications(actor: string): Promise<AppNotification[]> {
  const page = await db.send(new QueryCommand({ TableName: table(), KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
    ExpressionAttributeValues: { ':pk': user(actor), ':prefix': 'NOTIFICATION#' }, ScanIndexForward: false, Limit: notificationLimit, ConsistentRead: true }));
  return (page.Items ?? []).filter(item => Number(item.expiresAt) > Date.now() / 1000)
    .map(({ id, kind, createdAt, read, matchId, spotName, meetupTime }) => ({ id, kind, createdAt, read, matchId, spotName, meetupTime }) as AppNotification);
}

export async function updateNotifications(actor: string, action: 'READ' | 'CLEAR', ids: string[]) {
  await Promise.all([...new Set(ids)].map(async id => {
    const target = { TableName: table(), Key: notificationKey(actor, id) };
    if (action === 'CLEAR') { await db.send(new DeleteCommand(target)); return; }
    try {
      await db.send(new UpdateCommand({ ...target, UpdateExpression: 'SET #read = :read', ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeNames: { '#read': 'read' }, ExpressionAttributeValues: { ':read': true } }));
    } catch (error) { if (!isConditional(error)) throw error; } // Already cleared elsewhere.
  }));
}

export async function clearAllNotifications(actor: string) {
  const rows = await userItems(actor, 'NOTIFICATION#');
  // Clear the caller's snapshot, including older pages, without deleting later arrivals.
  for (let offset = 0; offset < rows.length; offset += notificationLimit) {
    await updateNotifications(actor, 'CLEAR', rows.slice(offset, offset + notificationLimit)
      .filter(row => typeof row.id === 'string').map(row => row.id as string));
  }
}

export async function declineRequest(actor: string, requester: string) {
  await db.send(new UpdateCommand({ TableName: table(), Key: { PK: user(actor), SK: 'REQUEST#' + requester },
    UpdateExpression: 'SET #status = :declined', ConditionExpression: '#status = :pending',
    ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':pending': 'PENDING', ':declined': 'DECLINED' } }));
}

export async function wishlistRequests(profile: StoredProfile): Promise<WishlistRequests> {
  const actor = profile.userId;
  const [incomingRows, outgoingRows] = await Promise.all([userItems(actor, 'REQUEST#'), userItems(actor, 'SWIPE#')]);
  async function entry(row: Record<string, unknown>, incoming: boolean): Promise<WishlistRequest | null> {
    const peerId = String(row.SK).slice(incoming ? 8 : 6);
    if (peerId.startsWith('demo-') || (incoming ? !['PENDING', 'ACCEPTED'].includes(String(row.status)) : row.direction !== 'RIGHT')) return null;
    const matchId = [actor, peerId].sort().join('_');
    const [peer, match, request] = await Promise.all([getProfile(peerId), getMatch(matchId),
      incoming ? Promise.resolve(row) : get(user(peerId), 'REQUEST#' + actor)]);
    if (!peer || peer.campus !== profile.campus || await discoverySuppressed(actor, peerId) || match?.status === 'BLOCKED') return null;
    const after = await consentAfter(match);
    const activeMatch = match && match.status !== 'UNMATCHED';
    if (after && !incoming && String(row.createdAt ?? '') <= after) return null;
    if (incoming && (activeMatch || !await reciprocal(actor, peerId, after))) return null;
    const status = activeMatch ? 'ACCEPTED' : request?.status === 'DECLINED' ? 'DECLINED' : 'PENDING';
    return { userId: peerId, peer: card(peer), createdAt: String(row.createdAt ?? ''), status,
      ...(!incoming && { initiatedByYou: row.reply !== true }), ...(activeMatch && { matchId }) };
  }
  const clean = (rows: (WishlistRequest | null)[]) => rows.filter((row): row is WishlistRequest => row !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const [incoming, outgoing] = await Promise.all([
    Promise.all(incomingRows.map(row => entry(row, true))), Promise.all(outgoingRows.map(row => entry(row, false))),
  ]);
  return { incoming: clean(incoming), outgoing: clean(outgoing) };
}

function meetupHistoryWrites(lock: Pick<LockRecord, 'lockId' | 'matchId' | 'userA' | 'userB' | 'meetupTime'>) {
  return [lock.userA, lock.userB].map(actor => ({ Put: { TableName: table(), Item: {
    PK: user(actor), SK: 'MEETUP#' + lock.lockId, lockId: lock.lockId, matchId: lock.matchId, meetupTime: lock.meetupTime,
  } } }));
}

export async function pastMeetups(actor: string): Promise<PastMeetup[]> {
  const [history, pointers] = await Promise.all([userItems(actor, 'MEETUP#'), userItems(actor, 'MATCH#')]);
  const matches = await Promise.all(pointers.filter(row => typeof row.matchId === 'string').map(row => getMatch(row.matchId as string)));
  const ids = new Set(history.filter(row => typeof row.lockId === 'string').map(row => row.lockId as string));
  matches.forEach(match => { if (match?.activeLockId) ids.add(match.activeLockId); });
  const rows = await Promise.all([...ids].map(async id => {
    const lock = await getLock(id);
    if (!lock || (lock.userA !== actor && lock.userB !== actor) || lock.status === 'LOCKED' || lock.status === 'CANCELLED') return null;
    const match = await getMatch(lock.matchId);
    return { matchId: lock.matchId, lock: lockView(lock), canMeetAgain: Boolean(match && !matchClosed(match) &&
      lock.outcome && ['VERIFIED_SWAP', 'BOTH_PRESENT_NO_QR'].includes(lock.outcome)) };
  }));
  return rows.filter((row): row is PastMeetup => row !== null)
    .sort((a, b) => b.lock.meetupTime.localeCompare(a.lock.meetupTime));
}

export async function reciprocal(actor: string, target: string, after?: string) {
  const swipe = await get(user(target), 'SWIPE#' + actor);
  return swipe?.direction === 'RIGHT' && (!after || (typeof swipe.createdAt === 'string' && swipe.createdAt > after));
}

export async function blocked(actor: string, target: string) {
  const [first, second] = await Promise.all([get(user(actor), 'BLOCK#' + target), get(user(target), 'BLOCK#' + actor)]);
  return Boolean(first || second);
}

export async function discoverySuppressed(actor: string, target: string) {
  const [isBlocked, reported, reportedBy] = await Promise.all([blocked(actor, target),
    get(user(actor), 'REPORTED#' + target), get(user(target), 'REPORTED#' + actor)]);
  return Boolean(isBlocked || reported || reportedBy);
}

export async function consentAfter(match: Match | undefined) {
  if (match?.status !== 'UNMATCHED') return undefined;
  if (match.unmatchedAt) return match.unmatchedAt;
  // Older unmatched records already have an audit marker, even though their swipes were retained.
  const markers = await Promise.all([match.userA, match.userB].map(actor => get(matchKey(match.matchId), 'UNMATCH#' + actor)));
  return markers.map(row => row?.createdAt).filter((value): value is string => typeof value === 'string').sort().at(-1) ?? match.createdAt;
}

export async function getMatch(id: string): Promise<Match | undefined> {
  return await get(matchKey(id), 'META') as Match | undefined;
}
export async function createMatch(match: Match, profiles: StoredProfile[], previous?: Match, after?: string) {
  const { matchId, userA, userB, status, createdAt } = match;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await db.send(new TransactWriteCommand({ TransactItems: [
        ...profiles.map(profile => ({ Update: { TableName: table(), Key: profileKey(profile.userId),
          ConditionExpression: 'campus = :campus AND budgetTier = :tier',
          UpdateExpression: 'SET priorityBoost = :clear, updatedAt = :now',
          ExpressionAttributeValues: { ':campus': profile.campus, ':tier': profile.budgetTier, ':clear': false, ':now': createdAt } } })),
        ...[[userA, userB], [userB, userA]].flatMap(([actor, peer]) => ['BLOCK#', 'REPORTED#'].map(prefix => ({ ConditionCheck: {
          TableName: table(), Key: { PK: user(actor), SK: prefix + peer }, ConditionExpression: 'attribute_not_exists(PK)',
        } }))),
        ...[userA, userB].map(actor => ({ ConditionCheck: { TableName: table(),
          Key: { PK: user(actor), SK: 'SWIPE#' + (actor === userA ? userB : userA) },
          ConditionExpression: 'direction = :right' + (previous ? ' AND createdAt > :after' : ''),
          ExpressionAttributeValues: { ':right': 'RIGHT', ...(previous && { ':after': after ?? previous.unmatchedAt ?? previous.createdAt }) } } })),
        { Put: { TableName: table(), Item: { PK: matchKey(matchId), SK: 'META', ...match },
          ConditionExpression: previous ? '#status = :unmatched AND ' + (previous.unmatchedAt ? 'unmatchedAt = :previous' : 'createdAt = :previous') : 'attribute_not_exists(PK)',
          ...(previous && { ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':unmatched': 'UNMATCHED', ':previous': previous.unmatchedAt ?? previous.createdAt } }) } },
        ...(previous ? [userA, userB].flatMap(actor => [
          { Delete: { TableName: table(), Key: { PK: matchKey(matchId), SK: 'UNMATCH#' + actor } } },
          { Delete: { TableName: table(), Key: consecutiveKey(matchId, actor) } },
        ]) : []),
        ...[[userA, userB], [userB, userA]].map(([id, otherUserId]) => ({ Put: {
          TableName: table(), Item: { PK: user(id), SK: matchKey(matchId), matchId, otherUserId, status, createdAt },
        } })),
      ] }));
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'TransactionCanceledException') {
        const current = await getMatch(matchId);
        if (current && current.status !== 'UNMATCHED') return false;
        if ('CancellationReasons' in error && Array.isArray(error.CancellationReasons) &&
            error.CancellationReasons.some(reason => reason?.Code === 'TransactionConflict') && attempt < 4) {
          await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
          continue;
        }
      }
      throw error;
    }
  }
  throw new Error('Concurrent match updates prevented creation.');
}
export async function setIcebreaker(id: string, text: string) {
  await db.send(new UpdateCommand({ TableName: table(), Key: { PK: matchKey(id), SK: 'META' },
    UpdateExpression: 'SET icebreaker = :text', ConditionExpression: 'attribute_exists(PK)', ExpressionAttributeValues: { ':text': text } }));
}
export function matchClosed(match: Match) {
  return match.status === 'BLOCKED' || match.status === 'UNMATCHED';
}

export async function matches(id: string) {
  const pointers = await userItems(id, 'MATCH#');
  const rows = await Promise.all(pointers.map(async pointer => {
    if (typeof pointer.matchId !== 'string' || typeof pointer.otherUserId !== 'string') return null;
    const [match, peer] = await Promise.all([getMatch(pointer.matchId), getProfile(pointer.otherUserId)]);
    if (!match || matchClosed(match) || !peer) return null;
    const { matchId, userA, userB, status, createdAt, icebreaker, activeLockId } = match;
    return { matchId, userA, userB, status, createdAt, icebreaker, activeLockId, peer: card(peer) };
  }));
  return rows.filter(row => row !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function messages(id: string, after?: string, since?: string) {
  const page = await db.send(new QueryCommand({
    TableName: table(), KeyConditionExpression: since ? 'PK = :match AND SK BETWEEN :start AND :end' : 'PK = :match AND begins_with(SK, :prefix)',
    ExpressionAttributeValues: { ':match': matchKey(id), ...(since ? { ':start': 'MSG#' + since, ':end': 'MSG#\uffff' } : { ':prefix': 'MSG#' }) },
    ConsistentRead: true, Limit: 100,
    ...(after && (!since || after >= since) && { ExclusiveStartKey: { PK: matchKey(id), SK: 'MSG#' + after } }),
  }));
  return (page.Items ?? []).map(({ id, senderId, body, createdAt, type, proposalPayload, meetupPayload, event, actorId }) => type === 'SWAP_PROPOSAL'
    ? { id, senderId, createdAt, type, proposalPayload }
    : type === 'MEETUP' ? { id, senderId, createdAt, type, meetupPayload, event, actorId } : { id, senderId, body, createdAt }) as ThreadMessage[];
}
export async function addMessage(id: string, message: ChatMessage, receiverId: string, conversationCreatedAt?: string) {
  await db.send(new TransactWriteCommand({ TransactItems: [
    { ConditionCheck: { TableName: table(), Key: { PK: matchKey(id), SK: 'META' },
      ConditionExpression: 'attribute_exists(PK) AND #status <> :blocked AND #status <> :unmatched' + (conversationCreatedAt ? ' AND createdAt = :conversation' : ''),
      ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':blocked': 'BLOCKED', ':unmatched': 'UNMATCHED',
        ...(conversationCreatedAt && { ':conversation': conversationCreatedAt }) },
    } },
    { Put: { TableName: table(), Item: { PK: matchKey(id), SK: 'MSG#' + message.id, type: 'TEXT', ...message } } },
  ] }));
  // The message is already stored, so a tracking failure must not make the client resend it.
  try { await trackSpam(id, message.senderId, receiverId); }
  catch (error) { console.error('Spam tracking failed', error); }
}

export function isConditional(error: unknown) {
  return error instanceof Error && error.name === 'ConditionalCheckFailedException';
}

const consecutiveKey = (matchId: string, userId: string) => ({ PK: `CONSEC#${matchId}#${userId}`, SK: 'META' });
const warningKey = (matchId: string, userId: string) => ({ PK: `WARN#${matchId}#${userId}`, SK: 'META' });

async function increment(Key: { PK: string; SK: string }) {
  const result = await db.send(new UpdateCommand({
    TableName: table(), Key, UpdateExpression: 'ADD #value :one', ReturnValues: 'UPDATED_NEW',
    ExpressionAttributeNames: { '#value': 'value' }, ExpressionAttributeValues: { ':one': 1 },
  }));
  return Number(result.Attributes?.value ?? 0);
}

/** Warn from the sixth message in a row without a reply, and close the chat at the warning limit. */
async function trackSpam(matchId: string, senderId: string, receiverId: string) {
  const [consecutive] = await Promise.all([
    increment(consecutiveKey(matchId, senderId)),
    db.send(new DeleteCommand({ TableName: table(), Key: consecutiveKey(matchId, receiverId) })),
  ]);
  if (consecutive <= spamLimits.unansweredMessages) return;
  if (await increment(warningKey(matchId, senderId)) >= spamLimits.warnings) await closeSpamMatch(matchId);
}

/** Only a plain chat closes automatically, so a confirmed meetup is never cancelled by spam warnings. */
async function closeSpamMatch(matchId: string) {
  try {
    await db.send(new UpdateCommand({
      TableName: table(), Key: { PK: matchKey(matchId), SK: 'META' },
      UpdateExpression: 'SET #status = :blocked', ConditionExpression: '#status = :chatting',
      ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':blocked': 'BLOCKED', ':chatting': 'CHATTING' },
    }));
  } catch (error) { if (!isConditional(error)) throw error; }
}

export async function getWarningCount(matchId: string, userId: string): Promise<number> {
  const { PK, SK } = warningKey(matchId, userId);
  return Number((await get(PK, SK))?.value ?? 0);
}

export type LockRecord = LockView & {
  matchId: string;
  userA: string;
  userB: string;
  proposalId: string;
  hmacSecret: string;
  evaluateAt: string;
  demoMode: boolean;
  checkInRadiusMeters: number;
  userAScannedB?: boolean;
  userBScannedA?: boolean;
  executionArn?: string;
  userACheckedInAt?: string;
  userBCheckedInAt?: string;
};

export async function getLock(id: string) {
  return await get('LOCK#' + id, 'META') as LockRecord | undefined;
}

export function lockView(lock: LockRecord): LockView {
  const { lockId, status, spotName, spotAddress, spotLat, spotLng, meetupTime, userACheckedIn, userBCheckedIn,
    userA, userB, outcome, evaluateAt, demoMode, qrVerified } = lock;
  return { lockId, status, spotName, spotAddress, spotLat, spotLng, meetupTime, userACheckedIn, userBCheckedIn,
    userA, userB, outcome, evaluateAt, demoMode, qrVerified };
}

export async function lockForParticipant(id: string, actor: string) {
  const lock = await getLock(id);
  return lock && (lock.userA === actor || lock.userB === actor) ? lockView(lock) : undefined;
}

export async function meetupDraft(match: Match, campus: Spot): Promise<MeetupDraft> {
  if (match.meetup) return match.meetup;
  const message = match.activeProposalMessageId
    ? await get(matchKey(match.matchId), 'MSG#' + match.activeProposalMessageId) as ProposalMessage | undefined
    : undefined;
  const proposal = message?.proposalPayload;
  const { spotName, spotAddress, spotLat, spotLng } = proposal ?? campus;
  return {
    spotName, spotAddress, spotLat, spotLng, meetupTime: proposal?.meetupTime ?? null,
    revision: 0, userAConfirmed: false, userBConfirmed: false, demoMode: false,
  };
}

function meetupUpdate(match: Match, next: MeetupDraft, lockId?: string, peerConfirmation?: keyof MeetupDraft) {
  const names: Record<string, string> = { '#status': 'status' };
  const values: Record<string, unknown> = { ':chat': 'CHATTING', ':next': next };
  let condition = '#status = :chat AND ';
  if (match.meetup) {
    condition += 'meetup.revision = :revision';
    values[':revision'] = match.meetup.revision;
    if (peerConfirmation) {
      condition += ' AND meetup.#peer = :peerConfirmed';
      names['#peer'] = peerConfirmation;
      values[':peerConfirmed'] = match.meetup[peerConfirmation];
    }
  } else {
    condition += 'attribute_not_exists(meetup)';
  }
  return {
    TableName: table(), Key: { PK: matchKey(match.matchId), SK: 'META' },
    UpdateExpression: lockId ? 'SET meetup = :next, #status = :locked, activeLockId = :lockId' : 'SET meetup = :next',
    ConditionExpression: condition, ExpressionAttributeNames: names,
    ExpressionAttributeValues: { ...values, ...(lockId && { ':locked': 'LOCKED', ':lockId': lockId }) },
  };
}

export async function editMeetup(match: Match, draft: MeetupDraft, changes: Partial<Spot & Pick<MeetupDraft, 'meetupTime' | 'demoMode'>>, actor: string) {
  const updated = { ...draft, ...changes };
  if (Object.entries(changes).every(([key, value]) => draft[key as keyof MeetupDraft] === value)) return draft;
  updated.revision++;
  // Sending a proposal accepts it on the sender's side, so the partner's acceptance completes it.
  const ready = Boolean(updated.meetupTime && Date.parse(updated.meetupTime) > Date.now());
  updated.userAConfirmed = ready && actor === match.userA;
  updated.userBConfirmed = ready && actor === match.userB;
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Update: meetupUpdate(match, updated) },
    ...meetupEventWrites(match, updated, 'UPDATED', actor, ready ? { kind: 'MEETUP_PROPOSED', draft: updated } : undefined),
  ] }));
  return updated;
}

/** The chat's system message plus, when there is something to act on, a notification for the other participant. */
function meetupEventWrites(match: Match, draft: MeetupDraft, event: MeetupEvent, actor: string, notice?: { kind: NotificationKind; draft: MeetupDraft }) {
  const createdAt = new Date().toISOString();
  const id = createdAt + '#' + randomUUID();
  return [
    { Put: { TableName: table(), Item: { PK: matchKey(match.matchId), SK: 'MSG#' + id,
      id, createdAt, senderId: 'SYSTEM', type: 'MEETUP', event, actorId: actor, meetupPayload: draft } } },
    ...(notice ? [notificationPut(actor === match.userA ? match.userB : match.userA, { kind: notice.kind, matchId: match.matchId,
      spotName: notice.draft.spotName, meetupTime: notice.draft.meetupTime ?? undefined })] : []),
  ];
}

export async function rejectMeetup(match: Match, draft: MeetupDraft, campus: Spot, actor: string) {
  const next: MeetupDraft = { ...campus, meetupTime: null, revision: draft.revision + 1,
    userAConfirmed: false, userBConfirmed: false, demoMode: false };
  const cancelled = actor === match.userA ? draft.userAConfirmed : draft.userBConfirmed;
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Update: meetupUpdate(match, next) },
    ...meetupEventWrites(match, next, cancelled ? 'CANCELLED' : 'REJECTED', actor,
      draft.meetupTime ? { kind: cancelled ? 'MEETUP_CANCELLED' : 'MEETUP_REJECTED', draft } : undefined),
  ] }));
  return next;
}

export async function confirmMeetup(match: Match, draft: MeetupDraft, actor: string) {
  const own = actor === match.userA ? 'userAConfirmed' : 'userBConfirmed';
  const peer = actor === match.userA ? 'userBConfirmed' : 'userAConfirmed';
  const next = { ...draft, [own]: true };
  if (draft[own]) return { draft };
  if (!draft[peer]) {
    await db.send(new UpdateCommand(meetupUpdate(match, next, undefined, peer)));
    return { draft: next };
  }

  const { meetupTime, spotName, spotAddress, spotLat, spotLng, demoMode } = draft;
  if (!meetupTime) throw new Error('A meetup time is required');
  const lockId = randomUUID();
  const { userA, userB, matchId } = match;
  const lock: LockRecord = {
    lockId, matchId, userA, userB, proposalId: lockId, spotName, spotAddress, spotLat, spotLng, meetupTime,
    evaluateAt: evaluationTime(meetupTime, demoMode), demoMode, status: 'LOCKED',
    userACheckedIn: false, userBCheckedIn: false, qrVerified: false, checkInRadiusMeters: trustSettings.radiusMeters,
    hmacSecret: randomBytes(32).toString('hex'),
  };
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Put: { TableName: table(), Item: { PK: 'LOCK#' + lockId, SK: 'META', ...lock }, ConditionExpression: 'attribute_not_exists(PK)' } },
    ...meetupHistoryWrites(lock),
    { Update: meetupUpdate(match, next, lockId, peer) },
    ...meetupEventWrites(match, next, 'CONFIRMED', actor, { kind: 'MEETUP_CONFIRMED', draft }),
    ...[userA, userB].map(id => ({ Update: { TableName: table(), Key: { PK: user(id), SK: matchKey(matchId) },
      UpdateExpression: 'SET #status = :locked', ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':locked': 'LOCKED' },
    } })),
  ] }));
  return { draft: next, lockId };
}

export async function saveExecution(lock: LockRecord, executionArn: string) {
  await db.send(new UpdateCommand({
    TableName: table(), Key: { PK: 'LOCK#' + lock.lockId, SK: 'META' },
    UpdateExpression: 'SET executionArn = :arn', ConditionExpression: '#status = :locked',
    ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':arn': executionArn, ':locked': 'LOCKED' },
  }));
}

export async function recordCheckIn(lock: LockRecord, actor: string) {
  const key = actor === lock.userA ? 'userACheckedIn' : 'userBCheckedIn';
  const at = actor === lock.userA ? 'userACheckedInAt' : 'userBCheckedInAt';
  if (lock[key]) return lock;
  const now = new Date().toISOString();
  const result = await db.send(new UpdateCommand({
    TableName: table(), Key: { PK: 'LOCK#' + lock.lockId, SK: 'META' },
    UpdateExpression: 'SET #checked = :yes, #at = if_not_exists(#at, :now)',
    ConditionExpression: '#status = :locked AND evaluateAt > :now',
    ExpressionAttributeNames: { '#checked': key, '#at': at, '#status': 'status' },
    ExpressionAttributeValues: { ':locked': 'LOCKED', ':yes': true, ':now': now }, ReturnValues: 'ALL_NEW',
  }));
  return result.Attributes as LockRecord;
}

export async function recordScan(lock: LockRecord, actor: string) {
  const key = actor === lock.userA ? 'userAScannedB' : 'userBScannedA';
  const result = await db.send(new UpdateCommand({
    TableName: table(), Key: { PK: 'LOCK#' + lock.lockId, SK: 'META' },
    UpdateExpression: 'SET #scan = :yes' + (trustSettings.bothDirections ? '' : ', qrVerified = :yes'),
    ConditionExpression: '#status = :locked AND evaluateAt > :now',
    ExpressionAttributeNames: { '#scan': key, '#status': 'status' },
    ExpressionAttributeValues: { ':locked': 'LOCKED', ':yes': true, ':now': new Date().toISOString() }, ReturnValues: 'ALL_NEW',
  }));
  const updated = result.Attributes as LockRecord;
  if (trustSettings.bothDirections && updated.userAScannedB && updated.userBScannedA && !updated.qrVerified) {
    const both = await db.send(new UpdateCommand({
      TableName: table(), Key: { PK: 'LOCK#' + lock.lockId, SK: 'META' },
      UpdateExpression: 'SET qrVerified = :yes',
      ConditionExpression: '#status = :locked AND userAScannedB = :yes AND userBScannedA = :yes',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':locked': 'LOCKED', ':yes': true }, ReturnValues: 'ALL_NEW',
    }));
    return both.Attributes as LockRecord;
  }
  return updated;
}

export function lockOutcome(lock: LockRecord): Outcome {
  return evaluate({ ...lock, qrVerified: lock.qrVerified || Boolean(lock.userAScannedB && lock.userBScannedA) });
}

export async function resolveLock(lockId: string) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const lock = await getLock(lockId);
    if (!lock || lock.status !== 'LOCKED') return lock;
    if (Date.now() < Date.parse(lock.evaluateAt)) throw new Error('The evaluation window is still open.');

    const outcome = lockOutcome(lock);
    const status = outcome === 'VERIFIED_SWAP' ? 'COMPLETED' : outcome;
    const matchStatus = outcome === 'VERIFIED_SWAP' || outcome === 'BOTH_PRESENT_NO_QR' ? 'COMPLETED' : 'GHOSTED';
    const profiles = await Promise.all([getProfile(lock.userA), getProfile(lock.userB)]);
    if (profiles.some(profile => !profile)) throw new Error('A participant profile was unavailable.');
    const profileUpdates = profiles.map((entry, index) => {
      const profile = entry!;
      const effect = reputationEffect(outcome, index === 0 ? lock.userACheckedIn : lock.userBCheckedIn);
      const score = Math.max(trustSettings.repFloor, profile.repScore + effect.delta);
      return { Update: {
        TableName: table(), Key: profileKey(profile.userId),
        UpdateExpression: 'SET repScore = :score, verifiedSwaps = :verified, priorityBoost = :boost, GSI1SK = :index, updatedAt = :now',
        ConditionExpression: 'repScore = :oldScore AND updatedAt = :previous',
        ExpressionAttributeValues: { ':score': score, ':verified': profile.verifiedSwaps + effect.verified,
          ':boost': profile.priorityBoost || effect.boost, ':index': repKey(score, profile.userId),
          ':oldScore': profile.repScore, ':previous': profile.updatedAt, ':now': new Date().toISOString() },
      } };
    });
    const pk = matchKey(lock.matchId);
    try {
      await db.send(new TransactWriteCommand({ TransactItems: [
        { Update: { TableName: table(), Key: { PK: 'LOCK#' + lockId, SK: 'META' },
          UpdateExpression: 'SET #status = :status, outcome = :outcome',
          ConditionExpression: '#status = :locked AND userACheckedIn = :a AND userBCheckedIn = :b AND qrVerified = :qr AND ' +
            (lock.userAScannedB ? 'userAScannedB = :yes' : 'attribute_not_exists(userAScannedB)') + ' AND ' +
            (lock.userBScannedA ? 'userBScannedA = :yes' : 'attribute_not_exists(userBScannedA)'),
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':status': status, ':outcome': outcome, ':locked': 'LOCKED', ':a': lock.userACheckedIn,
            ':b': lock.userBCheckedIn, ':qr': lock.qrVerified, ...((lock.userAScannedB || lock.userBScannedA) && { ':yes': true }) },
        } },
        ...profileUpdates,
        ...(matchStatus === 'COMPLETED' ? pendingReviewWrites(lock) : []),
        ...[{ PK: pk, SK: 'META' }, ...[lock.userA, lock.userB].map(id => ({ PK: user(id), SK: pk }))].map(Key => ({
          Update: { TableName: table(), Key, UpdateExpression: 'SET #status = :status',
            ConditionExpression: '#status = :locked', ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':status': matchStatus, ':locked': 'LOCKED' },
          },
        })),
      ] }));
      return { ...lock, status, outcome } as LockRecord;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') throw error;
      await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)));
    }
  }
  throw new Error('Concurrent swap updates prevented resolution.');
}

export function blockUser(actor: string, target: string, match?: Match, lock?: LockRecord) {
  return closeExchange(actor, target, match, lock, { block: true });
}

export async function unmatchRecorded(matchId: string, actor: string) {
  return Boolean(await get(matchKey(matchId), 'UNMATCH#' + actor));
}

export async function closeExchange(actor: string, target: string, match: Match | undefined, lock: LockRecord | undefined,
  options: { block: boolean; unmatch?: boolean; report?: { reason: string; details?: string } }) {
  const createdAt = new Date().toISOString();
  const pk = match ? matchKey(match.matchId) : undefined;
  const updateMatch = match && (!options.unmatch || !matchClosed(match)) ? match : undefined;
  await db.send(new TransactWriteCommand({ TransactItems: [
    ...(options.unmatch && pk ? [{ Put: { TableName: table(),
      Item: { PK: pk, SK: 'UNMATCH#' + actor, createdAt }, ConditionExpression: 'attribute_not_exists(PK)',
    } }] : []),
    ...(options.unmatch && updateMatch ? [[actor, target], [target, actor]].flatMap(([owner, peer]) => [
      { Delete: { TableName: table(), Key: { PK: user(owner), SK: 'SWIPE#' + peer } } },
      { Delete: { TableName: table(), Key: { PK: user(owner), SK: 'REQUEST#' + peer } } },
    ]) : []),
    ...(options.block ? [
      { Put: { TableName: table(), Item: { PK: user(actor), SK: 'BLOCK#' + target, createdAt } } },
      { Put: { TableName: table(), Item: { PK: user(target), SK: 'BLOCKEDBY#' + actor, createdAt } } },
    ] : []),
    ...(options.report && match ? [{ Put: { TableName: table(), Item: {
      PK: 'REPORT#' + randomUUID(), SK: 'META', reporterId: actor, reportedUserId: target,
      matchId: match.matchId, reason: options.report.reason, details: options.report.details ?? '', createdAt, status: 'OPEN',
    } } }, ...reportVisibilityWrites(actor, target, createdAt)] : []),
    ...(!match ? [{ ConditionCheck: { TableName: table(), Key: { PK: matchKey([actor, target].sort().join('_')), SK: 'META' },
      ConditionExpression: 'attribute_not_exists(PK)',
    } }] : []),
    ...(pk && updateMatch ? [{ PK: pk, SK: 'META' }, ...[actor, target].map(id => ({ PK: user(id), SK: pk }))].map(Key => ({
      Update: { TableName: table(), Key, UpdateExpression: 'SET #status = :closed, unmatchedAt = :closedAt',
        ConditionExpression: '#status = :previous', ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':closed': options.block ? 'BLOCKED' : 'UNMATCHED', ':previous': updateMatch.status, ':closedAt': createdAt },
      },
    })) : []),
    ...(lock?.status === 'LOCKED' ? [{ Update: { TableName: table(), Key: { PK: 'LOCK#' + lock.lockId, SK: 'META' },
      UpdateExpression: 'SET #status = :cancelled', ConditionExpression: '#status = :locked',
      ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':cancelled': 'CANCELLED', ':locked': 'LOCKED' },
    } }] : []),
  ] }));
}

function reportVisibilityWrites(reporter: string, target: string, createdAt: string) {
  return [
    { Put: { TableName: table(), Item: { PK: user(reporter), SK: 'REPORTED#' + target, createdAt } } },
    { Put: { TableName: table(), Item: { PK: user(target), SK: 'REPORTEDBY#' + reporter, createdAt } } },
  ];
}

export async function reportUser(reporterId: string, report: { reportedUserId: string; matchId?: string; reason: string; details?: string }) {
  const reportId = randomUUID();
  const createdAt = new Date().toISOString();
  await db.send(new TransactWriteCommand({ TransactItems: [{ Put: { TableName: table(), Item: {
    PK: 'REPORT#' + reportId, SK: 'META', reporterId, ...Object.fromEntries(Object.entries(report).filter(([, value]) => value !== undefined)),
    createdAt, status: 'OPEN',
  } } }, ...reportVisibilityWrites(reporterId, report.reportedUserId, createdAt)] }));
  return reportId;
}

export function reviewEligible(lock: LockRecord) {
  return lock.status !== 'CANCELLED' && (lock.qrVerified || lock.outcome === 'VERIFIED_SWAP' || lock.outcome === 'BOTH_PRESENT_NO_QR');
}

export async function reviewSummary(target: string) {
  return summarizeReviews(await userItems(target, 'REVIEW#') as StoredReview[]);
}

export async function meetupReview(lock: LockRecord, actor: string) {
  const peer = actor === lock.userA ? lock.userB : lock.userA;
  const row = await get(user(peer), 'REVIEW#' + lock.lockId + '#' + actor);
  return { review: row ? { punctuality: row.punctuality, communication: row.communication, respect: row.respect, energy: row.energy, rating: row.rating } : null,
    summary: await reviewSummary(peer) };
}

function pendingReviewWrites(lock: LockRecord) {
  return [lock.userA, lock.userB].map(actor => ({ Put: {
    TableName: table(), Item: { PK: user(actor), SK: 'REVIEW_PENDING#' + lock.lockId, lockId: lock.lockId },
  } }));
}

export async function pendingMeetupReviews(actor: string): Promise<PendingMeetupReview[]> {
  const [pending, pointers] = await Promise.all([userItems(actor, 'REVIEW_PENDING#'), userItems(actor, 'MATCH#')]);
  const currentMatches = await Promise.all(pointers
    .filter(pointer => typeof pointer.matchId === 'string')
    .map(pointer => getMatch(pointer.matchId as string)));
  const ids = new Set<string>(pending.filter(row => typeof row.lockId === 'string').map(row => row.lockId as string));
  // Include completed meetups created before the pending-review queue existed.
  currentMatches.forEach(match => { if (match && !matchClosed(match) && match.activeLockId) ids.add(match.activeLockId); });
  const reviews = await Promise.all([...ids].map(async id => {
    const lock = await getLock(id);
    if (!lock || (lock.userA !== actor && lock.userB !== actor) || !reviewEligible(lock)) return null;
    const match = await getMatch(lock.matchId);
    if (!match || matchClosed(match)) return null;
    const peer = actor === lock.userA ? lock.userB : lock.userA;
    if (await get(user(peer), 'REVIEW#' + lock.lockId + '#' + actor)) return null;
    return { lockId: lock.lockId, spotName: lock.spotName, meetupTime: lock.meetupTime };
  }));
  return reviews.filter((row): row is PendingMeetupReview => row !== null)
    .sort((a, b) => a.meetupTime.localeCompare(b.meetupTime) || a.lockId.localeCompare(b.lockId));
}

export async function saveMeetupReview(lock: LockRecord, actor: string, review: MeetupReview) {
  const peer = actor === lock.userA ? lock.userB : lock.userA;
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Delete: { TableName: table(), Key: { PK: user(actor), SK: 'REVIEW_PENDING#' + lock.lockId } } },
    { ConditionCheck: { TableName: table(), Key: { PK: 'LOCK#' + lock.lockId, SK: 'META' },
      ConditionExpression: '#status <> :cancelled AND (qrVerified = :yes OR outcome = :verified OR outcome = :both)',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':cancelled': 'CANCELLED', ':yes': true, ':verified': 'VERIFIED_SWAP', ':both': 'BOTH_PRESENT_NO_QR' } } },
    { ConditionCheck: { TableName: table(), Key: { PK: matchKey(lock.matchId), SK: 'META' },
      ConditionExpression: '#status <> :blocked AND #status <> :unmatched',
      ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':blocked': 'BLOCKED', ':unmatched': 'UNMATCHED' } } },
    { Put: { TableName: table(), Item: { PK: user(peer), SK: 'REVIEW#' + lock.lockId + '#' + actor,
      ...review, reviewerId: actor, lockId: lock.lockId, createdAt: new Date().toISOString() },
      ConditionExpression: 'attribute_not_exists(PK)' } },
  ] }));
}

export async function repeatMeetup(match: Match, lock: LockRecord) {
  const draft: MeetupDraft = { spotName: lock.spotName, spotAddress: lock.spotAddress, spotLat: lock.spotLat, spotLng: lock.spotLng,
    meetupTime: null, revision: (match.meetup?.revision ?? 0) + 1, userAConfirmed: false, userBConfirmed: false, demoMode: lock.demoMode };
  await db.send(new TransactWriteCommand({ TransactItems: [
    ...pendingReviewWrites(lock),
    ...meetupHistoryWrites(lock),
    { Update: { TableName: table(), Key: { PK: matchKey(match.matchId), SK: 'META' },
      UpdateExpression: 'SET #status = :chat, meetup = :draft REMOVE activeLockId, activeProposalMessageId',
      ConditionExpression: '#status = :completed AND activeLockId = :lock',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':chat': 'CHATTING', ':draft': draft, ':completed': 'COMPLETED', ':lock': lock.lockId } } },
    ...[match.userA, match.userB].map(id => ({ Update: { TableName: table(), Key: { PK: user(id), SK: matchKey(match.matchId) },
      UpdateExpression: 'SET #status = :chat', ConditionExpression: '#status = :completed',
      ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':chat': 'CHATTING', ':completed': 'COMPLETED' } } })),
  ] }));
}

export async function getChatStarters(matchId: string, actor: string) {
  return await get(matchKey(matchId), 'STARTERS#' + actor) as
    (ChatStarterState & { ownerVersion: string; peerVersion: string }) | undefined;
}

export async function saveChatStarters(match: Match, actor: string, state: ChatStarterState,
  ownerVersion: string, peerVersion: string) {
  await db.send(new TransactWriteCommand({ TransactItems: [
    { ConditionCheck: { TableName: table(), Key: { PK: matchKey(match.matchId), SK: 'META' },
      ConditionExpression: '#status <> :blocked AND #status <> :unmatched',
      ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':blocked': 'BLOCKED', ':unmatched': 'UNMATCHED' } } },
    { Put: { TableName: table(), Item: { PK: matchKey(match.matchId), SK: 'STARTERS#' + actor,
      ...state, ownerVersion, peerVersion, createdAt: new Date().toISOString() } } },
  ] }));
}

export async function recordPresence(actor: string, sessionId: string, active: boolean) {
  const now = Math.floor(Date.now() / 1000);
  await db.send(new PutCommand({ TableName: table(), Item: {
    PK: user(actor), SK: 'PRESENCE#' + sessionId, lastActiveAt: active ? now : 0, expiresAt: now + 120,
  } }));
}

export async function onlineNow(actor: string) {
  const cutoff = Math.floor(Date.now() / 1000) - 90;
  return (await userItems(actor, 'PRESENCE#')).some(row => typeof row.lastActiveAt === 'number' && row.lastActiveAt > cutoff);
}
