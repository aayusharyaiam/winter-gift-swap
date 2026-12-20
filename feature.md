# Giftfold feature guide

Giftfold is a photo-free, platonic campus winter gift exchange for students with a verified campus email. A student creates an account with a camera face check, saves a three-or-four-gift wishlist with a private vibe questionnaire, and swipes on other wishlists in the same campus and budget group. A mutual right swipe opens a private chat. Both partners then agree on a public venue and time, check in near it, and verify the exchange with a rotating QR code. An AWS Step Functions workflow resolves each meetup after its window and updates reputation. The prototype is built for BIT Patna. Source of truth is the code; deployment steps live in the [root README](README.md), the [backend guide](backend/README.md) and the [frontend guide](frontend/README.md).

## Architecture

### System overview

```mermaid
flowchart LR
  Browser["Browser React 18 and Vite app"]
  Amplify["Amplify Hosting builds frontend with amplify.yml"]
  Cognito["Cognito user pool with email sign-in"]
  PreSignUp["Lambda Signup pre-signup trigger signup.handler"]
  Api["API Gateway HTTP API with CampusJwt authorizer"]
  Routes["Lambda Routes api.handler Node.js 24"]
  FaceCheck["Lambda FaceCheck Python 3.13 index.handler"]
  Rekognition["Amazon Rekognition DetectFaces"]
  Trust["Lambda TrustTasks workflow.handler"]
  Workflow["Step Functions SwapWorkflow STANDARD"]
  Logs["CloudWatch LogGroup SwapLogs 14 days"]
  Table["DynamoDB FrostSwapTable with GSI1"]
  Bucket["S3 Selfies bucket for selfies and keepsakes"]
  Places["Amazon Location Places SearchText in ap-south-1"]
  MapStyle["Map style Amazon Location Standard or OpenStreetMap embed"]
  OpenRouter["OpenRouter chat completions default openrouter/free"]

  Browser -->|"loads app"| Amplify
  Browser -->|"sign-up and sign-in"| Cognito
  Browser -->|"HTTPS with JWT"| Api
  Browser -->|"presigned POST and signed GET"| Bucket
  Browser -->|"map tiles"| MapStyle
  Cognito -->|"PreSignUp"| PreSignUp
  Api -->|"POST signup face-check"| FaceCheck
  Api -->|"all other routes"| Routes
  FaceCheck --> Rekognition
  FaceCheck --> Table
  PreSignUp --> Table
  Routes --> Table
  Routes --> Bucket
  Routes -->|"StartExecution and StopExecution"| Workflow
  Routes --> Places
  Routes --> OpenRouter
  Workflow -->|"evaluate apply finalize"| Trust
  Trust --> Table
  Workflow --> Logs
```

The face-check Lambda and the Routes Lambda are both reached through the same HTTP API. The face-check route is the only public route besides `GET /health`.

### Sign-up and face check

```mermaid
sequenceDiagram
  actor Student
  participant Web as Browser app
  participant FC as FaceCheck Lambda
  participant Rek as Rekognition
  participant DB as DynamoDB
  participant Cog as Cognito
  participant Pre as Signup Lambda
  participant API as Routes Lambda
  Student->>Web: Enter campus email and give consent
  Web->>FC: POST signup face-check with email and JPEG
  FC->>DB: Update FACE_RATE counters for email and IP hash
  FC->>Rek: DetectFaces
  Rek-->>FC: Face details
  FC->>DB: Put FACE_PROOF item with 5 minute expiry
  FC-->>Web: Token and expiresIn 300
  Web->>Cog: signUp with faceProof in validation data
  Cog->>Pre: PreSignUp trigger
  Pre->>DB: Delete proof and put FACE_SIGNUP marker
  Cog-->>Student: Email confirmation code
  Student->>Web: Enter code and sign in
  Web->>API: GET account face-check
  API->>DB: Copy FACE_SIGNUP marker to USER FACE_VERIFICATION
  API-->>Web: verified true
```

Accounts created before this flow, or whose marker is missing, run the camera check in the app and call `POST /account/face-check` with the proof token. Until that succeeds, every protected route returns `FACE_CHECK_REQUIRED`.

### Swipe to match to meetup to outcome

```mermaid
sequenceDiagram
  participant A as Student A
  participant B as Student B
  participant API as Routes Lambda
  participant DB as DynamoDB
  participant SFN as Step Functions
  participant TT as TrustTasks Lambda
  A->>API: POST swipes RIGHT
  API->>DB: Save swipe
  B->>API: POST swipes RIGHT
  API->>DB: Transaction creates match in CHATTING state
  API-->>B: matched true and matchId
  A->>API: POST match messages
  API->>DB: Store message
  A->>API: PATCH match meetup with venue and time
  API->>DB: New revision with both confirmations cleared
  B->>API: POST meetup confirm for the revision
  A->>API: POST meetup confirm for the same revision
  API->>DB: Transaction creates LOCK and sets match LOCKED
  API->>SFN: StartExecution named swap with lock id
  A->>API: POST locks checkin with GPS inside the window
  API->>DB: Set checked-in flag and time
  B->>API: POST locks checkin with GPS inside the window
  API->>DB: Set checked-in flag and time
  A->>API: GET locks qr
  API-->>A: Rotating HMAC payload
  B->>API: POST locks verify-qr with A payload
  API->>DB: Set qrVerified and scan flags
  SFN->>TT: evaluate after evaluateAt
  TT-->>SFN: Outcome
  SFN->>TT: apply
  TT->>DB: Transaction sets lock outcome, reputation and match status
  SFN->>TT: finalize
```

Check-in opens 15 minutes before the meetup and closes at `evaluateAt` (meetup time plus a 30 minute grace period, or 15 seconds after lock creation in demo mode). QR verification needs the current lock and the partner's current token, but not a distance check.

### Match status

```mermaid
stateDiagram-v2
  [*] --> CHATTING: mutual swipe creates match
  CHATTING --> LOCKED: both confirm same revision
  LOCKED --> COMPLETED: outcome VERIFIED_SWAP or BOTH_PRESENT_NO_QR
  LOCKED --> GHOSTED: outcome ONE_SIDED_GHOST or MUTUAL_FLAKE
  COMPLETED --> CHATTING: Meet again starts a new plan
  CHATTING --> BLOCKED: fifth spam warning
  CHATTING --> BLOCKED: block
  LOCKED --> BLOCKED: block
  COMPLETED --> BLOCKED: block
  GHOSTED --> BLOCKED: block
  UNMATCHED --> BLOCKED: block after unmatch
  CHATTING --> UNMATCHED: unmatch
  LOCKED --> UNMATCHED: unmatch
  COMPLETED --> UNMATCHED: unmatch
  GHOSTED --> UNMATCHED: unmatch
```

The transitions above are the ones in `backend/src/store.ts`: `createMatch`, `confirmMeetup`, `resolveLock`, `repeatMeetup`, `trackSpam` (through `closeSpamMatch`, which only applies from `CHATTING`) and `closeExchange`. A block also writes `BLOCK` records, and an unmatch writes an `UNMATCH` record. A `LOCKED` match can never go to a spam closure.

The lock record has its own status, shown below. Block and unmatch cancel an active lock.

```mermaid
stateDiagram-v2
  [*] --> LOCKED: confirmMeetup
  LOCKED --> COMPLETED: VERIFIED_SWAP
  LOCKED --> BOTH_PRESENT_NO_QR: both checked in and no QR
  LOCKED --> ONE_SIDED_GHOST: only one checked in
  LOCKED --> MUTUAL_FLAKE: neither checked in
  LOCKED --> CANCELLED: block or unmatch
```

### Chat spam warnings

```mermaid
flowchart TD
  Send["Sender posts a message"] --> Closed{"Match BLOCKED or UNMATCHED?"}
  Closed -->|"yes"| Reject["Reject with 403"]
  Closed -->|"no"| Store["Store message in MATCH partition"]
  Store --> Count["Increment CONSEC for sender and delete CONSEC for receiver"]
  Count --> Over{"Consecutive count above 5?"}
  Over -->|"no"| NoWarn["No warning"]
  Over -->|"yes"| Warn["Increment WARN for sender"]
  Warn --> Limit{"Warnings 5 or more?"}
  Limit -->|"no"| Visible["Sender sees warning count of 5"]
  Limit -->|"yes"| Chatting{"Match still CHATTING?"}
  Chatting -->|"yes"| Block["Set match to BLOCKED"]
  Chatting -->|"no, LOCKED"| Keep["Meetup stays open"]
```

Constants come from `spamLimits` in `backend/src/contracts.ts`. `GET /matches/{id}/warnings` returns only the caller's own count. The tracking step runs after the message is stored; if it fails the send still succeeds.

### DynamoDB key layout

Table `FrostSwapTable` uses on-demand billing, keys `PK` and `SK`, and a sparse `GSI1` with projection ALL. TTL attribute `expiresAt` cleans up temporary items. The table is retained on stack deletion.

| Item | PK | SK | Notes |
| --- | --- | --- | --- |
| Profile | `USER#<userId>` | `PROFILE` | Wishlist, tags, budget, reputation, private vibe and details. `GSI1PK` is `CAMPUS#<campus>#TIER#<budget group>`, `GSI1SK` is `REP#<4-digit score>#<userId>` |
| Face-check record | `USER#<userId>` | `FACE_VERIFICATION` | Verified email, time and method. No image |
| Signup marker | `FACE_SIGNUP#<username>` | `VERIFIED` | Migrated to the account record on first authenticated check |
| Face proof | `FACE_PROOF#<token>` | `PROOF` | Email-bound, `expiresAt` five minutes ahead, consumed once |
| Face rate limit | `FACE_RATE#EMAIL#<hash>` or `FACE_RATE#IP#<hash>` | 10-minute window | `attempts` counter, `expiresAt` 20 minutes ahead |
| Swipe | `USER#<actor>` | `SWIPE#<target>` | Direction, `reply` flag for accepted requests |
| Request | `USER#<target>` | `REQUEST#<requester>` | `PENDING`, `ACCEPTED` or `DECLINED` |
| Block | `USER#<blocker>` and `USER#<blocked>` | `BLOCK#<target>` and `BLOCKEDBY#<blocker>` | Mirrored block records |
| Match pointer | `USER#<userId>` | `MATCH#<matchId>` | `otherUserId`, `status` |
| Match | `MATCH#<matchId>` | `META` | Status, icebreaker, `activeLockId`, meetup draft |
| Message or meetup event | `MATCH#<matchId>` | `MSG#<iso time>#<uuid>` | Text, proposal or meetup event |
| Chat starters cache | `MATCH#<matchId>` | `STARTERS#<userId>` | Suggestions with the profile versions they were built from |
| Unmatch record | `MATCH#<matchId>` | `UNMATCH#<userId>` | Idempotency for unmatch |
| Lock | `LOCK#<lockId>` | `META` | Venue, time, `evaluateAt`, check-in flags, QR flags, outcome, `executionArn`, `hmacSecret` (never returned) |
| Meetup history pointer | `USER#<userId>` | `MEETUP#<lockId>` | Lookup for past meetups |
| Presence | `USER#<userId>` | `PRESENCE#<sessionId>` | `lastActiveAt`, `expiresAt` 120 seconds ahead |
| Pending review | `USER#<userId>` | `REVIEW_PENDING#<lockId>` | Removed when the review is saved |
| Review | `USER#<recipient>` | `REVIEW#<lockId>#<reviewerId>` | Five answers, immutable per lock |
| Spam counters | `CONSEC#<matchId>#<userId>` and `WARN#<matchId>#<userId>` | `META` | Numeric `value` |
| Report | `REPORT#<uuid>` | `META` | Reason, details, `status` OPEN |

Sources: `backend/src/store.ts`, `backend/src/face-verification.ts`, `backend/src/face-check/index.py`, `backend/src/signup.ts`.

### CI/CD deploy flow

```mermaid
flowchart LR
  Push["Push to main touching backend or the workflow file"] --> Job["GitHub Actions Deploy backend"]
  Manual["Manual workflow dispatch"] --> Job
  Job --> Checks["npm ci then check, test and build for backend"]
  Checks --> PyTests["Python unit tests for face-check"]
  PyTests --> Sam["sam validate with lint and sam build"]
  Sam --> Oidc["Assume AWS deploy role in ap-south-1"]
  Oidc --> Deploy["sam deploy stack frostswap with FrontendOrigin"]
  Deploy --> Backfill["Backfill legacy activity pointers"]
  Backfill --> Verify["verify-deployment.py checks health, routes and CORS"]
  Amplify["Amplify Hosting builds frontend from amplify.yml"]
```

The workflow file is `.github/workflows/deploy-backend.yml`. It passes only `FrontendOrigin` as a SAM parameter override. The frontend is built separately by Amplify.

## Features

### Accounts and safety

- **Campus sign-up gate.** Only `.ac.in` and `.edu` domains (default `ALLOWED_EMAIL_SUFFIXES`) plus `DEMO_EMAIL_WHITELIST` entries can sign up; other domains are rejected by the Cognito pre-signup trigger. Sources: `backend/src/signup.ts`, `backend/template.yaml` (`Pool`, `Signup`), `frontend/src/auth.tsx`.
- **Camera face check at sign-up.** The browser asks for consent, captures one frame and sends it to `POST /signup/face-check`. The Lambda requires exactly one face at 95% confidence or more, returns a five-minute proof, and limits attempts per email and per hashed IP address. Camera images are not stored. Sources: `backend/src/face-check/index.py`, `frontend/src/face-check.tsx`, `frontend/src/auth.tsx`, `backend/src/signup.ts`.
- **Face check for existing and signed-in accounts.** `GET` and `POST /account/face-check` record a permanent verification, and protected routes require it. Sources: `backend/src/api.ts`, `backend/src/face-verification.ts`, `frontend/src/account-face-check.tsx`, `frontend/src/main.tsx`.
- **Age gate.** The onboarding form requires an 18+ confirmation and the API rejects ages under 18 with `UNDER_AGE`. Sources: `frontend/src/main.tsx`, `backend/src/validation.ts`, `backend/src/api.ts`.
- **Block, report and unmatch.** Block closes the shared match and cancels an active lock. Reports are stored privately. Unmatch closes the match with optional block and report. Sources: `backend/src/store.ts` (`closeExchange`, `reportUser`), `backend/src/api.ts`, `frontend/src/safety.tsx`.
- **Private selfie.** Optional, owner-only JPEG in the private bucket. Shown only to its owner and excluded from cards, messages and matching. Sources: `backend/src/selfie.ts`, `frontend/src/selfie.tsx`, `frontend/src/photo.ts`.
- **Legal pages.** `/privacy`, `/terms` and `/disclaimer` are static text. Sources: `frontend/src/legal.tsx`, `frontend/src/main.tsx`.
- **Password reset and code resend.** Amplify Auth flows for sign-in, confirmation code, and password reset. Source: `frontend/src/auth.tsx`.

### Profile and wishlist

- **Wishlist.** Three or four gifts, each with a name of up to 60 characters and one of nine categories. Sources: `backend/src/validation.ts`, `backend/src/contracts.ts`, `frontend/src/main.tsx` (`Onboarding`), route `/profile/wishlist`.
- **Vibe questionnaire.** Five answers on a 1 to 5 scale and one to eight hobbies. Stored privately, never shown on the public profile. Sources: `backend/src/vibe.ts`, `backend/src/validation.ts`, `frontend/src/vibe.tsx`.
- **Generated tags, budget and surprise ideas.** OpenRouter returns vibe tags, a budget tier and three gift ideas; any failure falls back to deterministic keyword features, fixed tags and `aiFallback: true`. Sources: `backend/src/ai.ts` (`generateVibe`), `backend/src/vibe.ts` (`deterministicFeatures`).
- **Public tags.** Three to five unique tags, editable by the owner, shown on cards. Sources: `backend/src/validation.ts` (`publicTags`), `frontend/src/vibe.tsx`.
- **Personal details and campus location.** Name, age, interests, and a self-reported state or union territory, city and college. Owner-only through `GET` and `PATCH /profile/details`. Existing accounts with missing required fields see a completion dialog. Sources: `backend/src/validation.ts`, `backend/src/locations.ts`, `backend/src/store.ts` (`profileDetails`, `setProfileDetails`), `frontend/src/profile.tsx`, `frontend/src/campus-location.tsx`. The city list used by the location picker is `frontend/src/data/india-cities.json`.
- **Gift budget.** Six labels (under 300 to above 1500 plus "any amount above 700") map to three index groups for compatibility. Sources: `backend/src/contracts.ts`, `backend/src/store.ts` (`setBudget`), `frontend/src/budget.tsx`.

### Discovery

- **Ranked deck.** Up to ten candidates from the same campus and budget group, ordered by vibe similarity, then priority boost, then reputation, then user ID. Excludes yourself, people you have right-swiped, matches and blocks. Candidates need a complete vibe and a face check. Sources: `backend/src/store.ts` (`deck`), `backend/src/vibe.ts` (`similarity`, `compare`), `backend/src/api.ts` (`GET /deck`).
- **Shared-interest notes.** Each card can show up to two lines explaining shared vibe tags or wishlist categories. Sources: `backend/src/vibe.ts` (`explanations`), `frontend/src/deck.tsx`.
- **Swipe controls.** Drag, buttons, or arrow keys. A committed swipe waits for the server response. Reduced motion skips the card movement. Sources: `frontend/src/deck.tsx` (`SwipeCard`), `frontend/src/guide.tsx`.
- **Reload passed wishlists.** Re-fetches the deck; people you passed on return in ranking order. Sources: `frontend/src/main.tsx` (`Deck`), `backend/src/store.ts` (`deck` excludes only right swipes).
- **Sample wishlists.** When fewer than six real candidates exist, the deck can add authored fictional wishlists marked "AI demo". Right-swiping one only saves it. Sources: `backend/src/demo-profiles.ts`, `frontend/src/demo-names.ts`, `frontend/src/presence.tsx` (`UserBadge`).
- **Community summary.** Cards show average rating and review count for partners who reviewed the person. Sources: `backend/src/review-summary.ts`, `frontend/src/deck.tsx`.

### Requests and matching

- **Swipe and mutual match.** A right swipe is stored; if the other person already swiped right, a transaction creates one match with both pointers, clears priority boosts, and checks for blocks. The match ID is the two sorted user IDs. Sources: `backend/src/api.ts` (`POST /swipes`), `backend/src/store.ts` (`saveSwipe`, `reciprocal`, `createMatch`), `frontend/src/chat.tsx` (`MatchCelebrationModal`).
- **Icebreaker.** Each new match gets a generated icebreaker, with a fixed fallback. Sources: `backend/src/ai.ts` (`icebreaker`), `backend/src/store.ts` (`setIcebreaker`).
- **Request inbox.** Incoming and outgoing requests, accept or reject, and a notice when accepted. Requests start collapsed on the Wishlist tab. Sources: `backend/src/store.ts` (`wishlistRequests`, `declineRequest`), `backend/src/api.ts` (`/wishlist/requests`), `frontend/src/wishlist-activity.tsx`.
- **Notification centre.** A bell in the header shows the unread count and opens a centre listing request and meetup activity, sorted newest first. `GET /notifications` returns up to the newest 100 unexpired items; each expires after 30 days. Popups show one notification or a combined summary for four seconds and then step aside. The centre supports mark all read, clear one, clear selected, and clear all. Clear all uses `{ action: "CLEAR_ALL" }` and removes the caller's full notification snapshot across pages, including older items outside the 100-item display. Mutations are account-scoped. The centre is not available in local preview mode. Demo activity and acceptances you made yourself do not notify. Sources: `frontend/src/notifications.tsx`, `frontend/src/notification-state.ts`, `backend/src/api.ts`.
- **Matches list.** Searchable by gift, vibe tag or icebreaker; shows status labels and an online indicator. Sources: `backend/src/store.ts` (`matches`), `frontend/src/chat.tsx` (`Matches`), `frontend/src/presence.tsx`.

### Chat

- **Messages.** Plain text, one to 1,000 characters, sent to a participant-only thread. The thread polls every two seconds, with partner details every five seconds. Sources: `backend/src/store.ts` (`messages`, `addMessage`), `backend/src/api.ts` (`/matches/{id}/messages`), `frontend/src/chat.tsx` (`ChatThread`).
- **Conversation starters.** Exactly three suggestions for the caller, from their wishlist, vibe tags and hobbies plus the partner's wishlist, public tags and broad hobby categories. Cached per match and caller, refreshed when either profile changes, and shown with a fallback. Selecting one fills the composer; it is never sent automatically. Sources: `backend/src/ai.ts` (`chatStarters`), `backend/src/api.ts` (`/matches/{id}/starters`), `frontend/src/chat-starters.tsx`.
- **Spam warnings.** See the chat spam diagram. Sixth unanswered message adds a warning; fifth warning closes a `CHATTING` chat. The sender sees their count and a closed notice. Sources: `backend/src/store.ts` (`trackSpam`, `closeSpamMatch`, `getWarningCount`), `backend/src/api.ts` (`/matches/{id}/warnings`), `backend/src/contracts.ts` (`spamLimits`), `frontend/src/chat.tsx`.
- **Partner wishlist and chat tools.** A drawer shows the partner's gifts; the tools menu has block, report and unmatch. Sources: `frontend/src/chat.tsx`, `frontend/src/safety.tsx`.

### Meetups

- **Proposal and revisions.** Either partner proposes a venue and a future time in IST. Every edit increments a revision and clears both confirmations. Rejecting resets the draft. Sources: `backend/src/store.ts` (`meetupDraft`, `editMeetup`, `rejectMeetup`), `backend/src/api.ts` (`/matches/{id}/meetup*`), `frontend/src/shared-meetup.tsx`, `frontend/src/chat.tsx` (`MeetupPage`), `frontend/src/meetup-time.ts`.
- **Mutual confirmation and lock.** Both partners must confirm the same revision. The transaction creates a lock with a random 32-byte secret and sets the match to `LOCKED`; the workflow starts. Sources: `backend/src/store.ts` (`confirmMeetup`), `backend/src/workflow.ts` (`startWorkflow`).
- **Venues.** Preset venues from `backend/src/spots.json`, plus search and a draggable pin. The map uses an Amazon Location style when a key is configured, otherwise an OpenStreetMap embed. Sources: `frontend/src/meetup-map.tsx`, `frontend/src/shared-meetup.tsx`.
- **Place search.** Up to eight results biased to campus, five-second timeout, and a 503 response that tells the user to pick a pin instead. Sources: `backend/src/places.ts`, `backend/src/api.ts` (`/matches/{id}/places`).
- **Meet again.** After a verified exchange or a both-present completion, the same match reopens with a fresh plan and earlier lock and reviews stay intact. Sources: `backend/src/store.ts` (`repeatMeetup`), `backend/src/api.ts` (`/locks/{id}/repeat`), `frontend/src/repeat-meetup.tsx`.
- **Past meetups.** Archived locks with outcome, venue, photos and Meet again. Sources: `backend/src/store.ts` (`pastMeetups`), `frontend/src/wishlist-activity.tsx` (`PastMeetups`).

### Check-in and trust

- **Check-in.** "I'm Here" reads the browser location once. The server accepts it only inside the window and within 150 metres (default) of the venue, and stores only the checked-in flag and time. Sources: `backend/src/trust.ts` (`checkInOpen`, `distanceMeters`), `backend/src/store.ts` (`recordCheckIn`), `backend/src/api.ts` (`/locks/{id}/checkin`), `frontend/src/meetup.tsx`.
- **Rotating QR handoff.** The presenter's QR is an HMAC over lock, presenter and a 60-second bucket. The partner scans it or pastes the code; the server accepts the current or previous bucket and compares in constant time. Sources: `backend/src/trust.ts` (`makeQr`, `verifyQr`), `backend/src/store.ts` (`recordScan`), `frontend/src/meetup.tsx`, `frontend/src/vendor/qr-encoder.mjs`.
- **Outcome evaluation.** A Standard Step Functions execution waits until `evaluateAt`, evaluates the lock, applies one transaction, and finalizes. Sources: `backend/workflow.asl.json`, `backend/src/workflow.ts`, `backend/src/store.ts` (`resolveLock`), `backend/src/trust.ts` (`evaluate`).
- **Outcomes and reputation.** Verified swap gives both +10 and one verified swap. One-sided ghost gives -25 to the absent partner and +5 plus priority boost to the one who came. Mutual flake gives -5 to both. Both present without QR changes nothing. Reputation never falls below zero. Sources: `backend/src/trust.ts` (`reputationEffect`), `backend/src/trust.ts` (`trustSettings.repFloor`).
- **Lock screen.** Shows the countdown, both check-in states, the outcome and the reputation once resolved. Sources: `frontend/src/meetup.tsx` (`LockedMeetup`).

### Reviews and keepsakes

- **Meetup review.** Five answers (punctuality, communication, respect, energy and an overall 1 to 5 rating). One review per lock per reviewer, saved once. Prompted on app open and on return to the app; "Later" postpones it. Sources: `backend/src/store.ts` (`saveMeetupReview`, `pendingMeetupReviews`), `backend/src/api.ts` (`/locks/{id}/review`, `/reviews/pending`), `frontend/src/meetup-review.tsx`.
- **Community summary.** Average rating, review count, and the most common energy label, using each partner's latest review. Individual answers are not shown. Sources: `backend/src/review-summary.ts`, `frontend/src/deck.tsx`, `frontend/src/shared-meetup.tsx`.
- **Keepsake photos.** After a verified exchange, each participant can upload one JPEG (1 MB limit) to a private prefix for that meetup. Both see signed URLs valid for 120 seconds; each can delete their own. Sources: `backend/src/keepsakes.ts`, `backend/src/api.ts` (`/locks/{id}/keepsakes`), `frontend/src/keepsakes.tsx`.

### Badges

- **Badges page.** Route `/achievements`, nav label **Badges**. Shows earned count, current matches, completed meetups and verified swaps, a category filter, and a detail dialog for each badge. Sources: `frontend/src/achievements.tsx`, `frontend/src/main.tsx`, `frontend/src/badge-collection.tsx`, `frontend/src/badge-category-filter.tsx`, `frontend/src/badge-detail-modal.tsx`, `frontend/src/achievement-stats.tsx`, `frontend/src/achievement-hero.tsx`, `frontend/src/profile-badge-showcase.tsx`, `frontend/src/badge-artwork.tsx`, `frontend/src/badge-card.tsx`, `frontend/src/badge-progress.tsx`.
- **Badge rules.** Fourteen rules use four metrics: current matches, matches now `COMPLETED`, `verifiedSwaps`, and whether the wishlist has items. A "Connection Legend" badge unlocks when every non-secret badge is unlocked. Secret badges show "Secret badge" and "Hidden until unlocked" until earned. Nothing is stored on the backend. Sources: `frontend/src/badges.ts`. The rule tests in `backend/src/badges.test.ts` cover the locked-secret and legend behaviour.

### Notifications

- **In-app request popups.** See Requests and matching.
- **Review prompt.** A modal dialog opened when a pending review exists; polls every 30 seconds and on focus. Sources: `frontend/src/meetup-review.tsx`, `backend/src/store.ts` (`pendingMeetupReviews`).
- **Presence heartbeat.** Each signed-in browser reports active and hidden state every 30 seconds. Presence expires after 120 seconds; "online" means activity in the last 90 seconds. Sources: `frontend/src/presence.tsx`, `backend/src/store.ts` (`recordPresence`, `onlineNow`), `backend/src/api.ts` (`/account/presence`, `/users/{id}/presence`).
- **Chat and meetup refresh.** Messages every two seconds; meetup details every five seconds; lock status every three seconds; keepsakes every 15 seconds. Sources: `frontend/src/chat.tsx`, `frontend/src/meetup.tsx`, `frontend/src/keepsakes.tsx`.
- **Match celebration.** Modal when a swipe makes a match. Sources: `frontend/src/chat.tsx`.
- No push notifications, email notifications or background work exist. Popups appear only while the app is open.

### Demo mode

- **Backend switches.** `DEMO_MODE_ENABLED` allows demo meetups (15-second outcome window). `ALLOW_DEMO_BYPASS` allows a check-in without location for demo locks. `RequireBothQrDirections` (SAM parameter) turns on two-way QR verification. `DemoEmailWhitelist` auto-confirms listed campus emails or domains. Sources: `backend/template.yaml`, `backend/src/api.ts`, `backend/src/trust.ts`, `backend/src/signup.ts`.
- **Frontend switches.** `VITE_DEMO_MODE_ENABLED` shows the demo meetup option; `VITE_ALLOW_DEMO_BYPASS` shows the demo check-in button. Sources: `frontend/src/shared-meetup.tsx`, `frontend/src/meetup.tsx`, `frontend/.env.example`.
- **Judge seed.** `backend/scripts/seed.ts` creates six demo accounts and two pre-made matches, guarded by `FROSTSWAP_SEED_DEMO`. See the backend guide for its limits.
- **Local preview.** Without the three API environment values, the app runs on browser storage with sample wishlists and simulated replies. Sources: `frontend/src/local-store.ts`, `frontend/src/auth.tsx`, `frontend/src/main.tsx`.
- **Guide.** Five steps with a practice card; the app does not call the backend for practice swipes. Sources: `frontend/src/guide.tsx`.

### Operations

- **Infrastructure.** SAM stack with the table (TTL, retained), private S3 bucket, Cognito pool and client, HTTP API with CORS and a JWT authorizer, two Node.js 24 functions, the Python face-check function, the Standard state machine, and a 14-day log group. Source: `backend/template.yaml`.
- **Throttling.** `POST /signup/face-check` allows a burst of five and a rate of two requests per second. Source: `backend/template.yaml`.
- **Deploy workflow.** Backend checks, tests, SAM validate and build, deploy, backfill and verification. Source: `.github/workflows/deploy-backend.yml`.
- **Legacy activity backfill.** Idempotent insertion of missing lookup pointers, dry run by default. Source: `backend/scripts/backfill-activity.ts`.
- **Post-deploy verification.** Health, browser-facing routes, 401 and CORS checks, with retries. Source: `backend/scripts/verify-deployment.py`.
- **Frontend hosting.** Amplify build: `amplify.yml` (Node 24, `frontend/dist`); `amplify.jsonc` names the app and sets the SPA fallback. Sources: `amplify.yml`, `amplify.jsonc`.
- **Scripts and tests.** Root scripts forward to backend and frontend packages; backend tests run with `tsx --test`, and the face-check tests run with `unittest`. Sources: `package.json`, `backend/package.json`, `frontend/package.json`, `backend/src/*.test.ts`, `backend/src/face-check/test_face_check.py`.
- **Parameters and config.** `backend/samconfig.toml` holds default region and stack name; the frontend reads `VITE_API_URL`, `VITE_USER_POOL_ID`, `VITE_USER_POOL_CLIENT_ID` and `VITE_LOCATION_MAP_KEY` from `frontend/.env.example`.

## API routes

The table lists every `AWS::Serverless::HttpApi` event in `backend/template.yaml`, in template order. It has 45 routes. Two are public (`Authorizer: NONE`); the rest use the default `CampusJwt` authorizer. Every route except `GET /health` and `POST /signup/face-check` also goes through the server's campus-email check. Except for the two account face-check routes, every route also requires a completed face check, which the server enforces before routing.

| Method | Path | Purpose | Auth |
| --- | --- | --- | --- |
| POST | `/signup/face-check` | Camera face check before signup; returns a five-minute proof token bound to the campus email | None |
| GET | `/health` | Health check | None |
| GET | `/profile/vibe` | Read the caller's private vibe answers, hobbies and public tags | JWT, campus email and face check |
| PUT | `/profile/vibe` | Save vibe answers, hobbies and optional public tags; regenerates tags and features when inputs change | JWT, campus email and face check |
| POST | `/account/presence` | Report whether a browser session is active, for approximate online status | JWT, campus email and face check |
| GET | `/users/{id}/presence` | Approximate online status of a campus peer (false when blocked or on another campus) | JWT, campus email and face check |
| GET | `/matches/{id}/starters` | Three conversation starters for a match, AI-generated or fallback, cached per caller | JWT, campus email and face check |
| GET | `/reviews/pending` | Completed meetups still waiting for the caller's review | JWT, campus email and face check |
| GET | `/locks/{id}/review` | Caller's own review of a meetup and the partner's community summary | JWT, campus email and face check |
| POST | `/locks/{id}/review` | Submit the five-question meetup review once | JWT, campus email and face check |
| POST | `/locks/{id}/repeat` | Reopen the match chat for another meetup plan after an eligible completion | JWT, campus email and face check |
| GET | `/account/face-check` | Whether the signed-in account has a permanent face-check record | JWT, campus email |
| POST | `/account/face-check` | Save a face-check record from a valid proof token | JWT, campus email |
| GET | `/profile` | Public profile: wishlist, tags, budget, reputation and swap count | JWT, campus email and face check |
| PUT | `/profile` | Create or update the profile and wishlist, with optional personal details and vibe | JWT, campus email and face check |
| PATCH | `/profile/budget` | Change the per-gift budget tier | JWT, campus email and face check |
| GET | `/profile/details` | Owner-only personal details and campus location | JWT, campus email and face check |
| PATCH | `/profile/details` | Update personal details and campus location | JWT, campus email and face check |
| GET | `/locks/{id}/keepsakes` | Both keepsake photos for a meetup as short-lived signed URLs | JWT, campus email and face check |
| POST | `/locks/{id}/keepsakes` | Presigned upload for the caller's keepsake photo after a verified exchange | JWT, campus email and face check |
| DELETE | `/locks/{id}/keepsakes` | Delete only the caller's keepsake photo | JWT, campus email and face check |
| GET | `/profile/selfie` | Signed preview URL of the caller's private selfie, or null | JWT, campus email and face check |
| POST | `/profile/selfie` | Presigned upload for the caller's private selfie | JWT, campus email and face check |
| DELETE | `/profile/selfie` | Delete the caller's private selfie | JWT, campus email and face check |
| GET | `/deck` | Ranked candidate wishlists, up to ten | JWT, campus email and face check |
| POST | `/swipes` | Record a left or right swipe; a mutual right swipe creates a match | JWT, campus email and face check |
| GET | `/wishlist/requests` | Incoming and outgoing exchange request activity | JWT, campus email and face check |
| POST | `/wishlist/requests/{id}` | Accept or reject an incoming request | JWT, campus email and face check |
| GET | `/meetups/history` | Caller's archived meetups with a repeat-eligibility flag | JWT, campus email and face check |
| GET | `/matches` | Open matches with peer cards | JWT, campus email and face check |
| GET | `/matches/{id}/messages` | Message page for a match, with an after cursor | JWT, campus email and face check |
| POST | `/matches/{id}/messages` | Send a text message to a match | JWT, campus email and face check |
| GET | `/matches/{id}/warnings` | Caller's own spam warning count and banned flag | JWT, campus email and face check |
| GET | `/matches/{id}/meetup` | Current meetup draft and active lock id | JWT, campus email and face check |
| PATCH | `/matches/{id}/meetup` | Propose or edit venue, time and demo flag; starts a new revision | JWT, campus email and face check |
| POST | `/matches/{id}/meetup/confirm` | Confirm the current revision; both confirmations create the lock | JWT, campus email and face check |
| POST | `/matches/{id}/meetup/reject` | Reject the current draft and reset it | JWT, campus email and face check |
| GET | `/matches/{id}/places` | Venue search through Amazon Location Places | JWT, campus email and face check |
| GET | `/locks/{id}` | Lock view for participants | JWT, campus email and face check |
| POST | `/locks/{id}/checkin` | Check in with coordinates inside the radius and window; coordinates are not stored | JWT, campus email and face check |
| GET | `/locks/{id}/qr` | Rotating HMAC QR payload for the caller | JWT, campus email and face check |
| POST | `/locks/{id}/verify-qr` | Verify the partner's current QR token | JWT, campus email and face check |
| POST | `/matches/{id}/unmatch` | Close the match with optional block and report; cancels an active lock | JWT, campus email and face check |
| POST | `/blocks` | Block a campus participant and close any shared match | JWT, campus email and face check |
| POST | `/reports` | File a private report about a campus participant | JWT, campus email and face check |

## Known limitations

These are evident from the code and are not features.

- **Spam closures look like blocks.** A spam-closed chat is stored with the same `BLOCKED` status as a user block (`closeSpamMatch` in `backend/src/store.ts`). The warnings route reports `banned` for any `BLOCKED` match with five or more warnings (`backend/src/api.ts`), so a user block can also show as banned to that user.
- **Spam closure updates only the match record.** `closeSpamMatch` does not update the per-user `MATCH#` pointers, which still say `CHATTING`. The match list reads the match record, so closed chats stay hidden, but the pointers are stale.
- **Badge progress can go down.** Badges count current matches, which drop out of `/matches` when closed, and count completed meetups only while a match is `COMPLETED`. A repeat meetup returns the match to `CHATTING` (`backend/src/store.ts`, `repeatMeetup`), so the count falls. Source: `frontend/src/badges.ts`.
- **Seeded demo accounts need onboarding.** The seed writes no vibe, display name or campus location (`backend/scripts/seed.ts`). Deck and swipe return `VIBE_REQUIRED` until vibe onboarding is done, and the completion gate asks for details.
- **Deploy workflow passes one parameter.** `.github/workflows/deploy-backend.yml` overrides only `FrontendOrigin`. The OpenRouter key, demo switches and whitelist are not passed in CI, so they depend on values already in the stack.
- **Face check detects a face only.** The Lambda checks for exactly one face. It does not confirm identity, uniqueness or liveness (`backend/src/face-check/index.py`).
- **QR verification has no distance check.** `POST /locks/{id}/verify-qr` checks the check-in window, the lock status and the token, but not the location (`backend/src/api.ts`). The partner can verify with a copy of the token from the current or previous 60-second bucket, so a screenshot works within that window.
- **Reports have no reader.** `reportUser` writes `REPORT#` items; no route or screen reads them (`backend/src/store.ts`, `backend/src/api.ts`).
- **No account deletion or data export route.** `frontend/src/legal.tsx` says so, and the template has no such route.
- **Reviews do not affect ranking.** Review data is summarized on cards only (`backend/src/review-summary.ts`).
- **Deck cost grows with the tier.** Each `GET /deck` reads the whole campus and budget partition, checks each candidate's face-check record, and reads a review summary per card (`backend/src/store.ts`, `deck` and `reviewSummary`).
- **Passed wishlists return on reload.** The deck excludes only right swipes and blocks, so a passed person can return on the next deck load. This is intended for "Reload passed wishlists", but it is not a permanent pass.
- **Notifications need an open app.** Notification polling and popups run only in an open browser tab (`frontend/src/notifications.tsx`). Notifications also remain in the centre until cleared or their 30-day expiry.
- **Presence is best effort.** The heartbeat ignores failures, so the indicator can show "Status unavailable" (`frontend/src/presence.tsx`).
- **Scanner import depends on the install layout.** `frontend/src/meetup.tsx` imports `../node_modules/html5-qrcode/esm/index.js` directly.
- **Local preview is not the backend.** Browser-storage mode simulates replies and matches and does not enforce backend rules (`frontend/src/local-store.ts`).
- **Legal dates are fixed text.** `frontend/src/legal.tsx` hard-codes the last-updated date.

## Contributors

Contributions are taken from the Git history and the pull request list of this repository. Merge commits are not counted as authored work, and lock files, generated files and data files are left out of the descriptions. Three commits by Aayush Arya carry AI co-author trailers (`38d2a9a` and two merge commits); the other commits carry none.

### Aayush Arya

[@aayusharyaiam](https://github.com/aayusharyaiam) is the repository owner. Commits appear under three author identities, all mapped to this person (a personal address, a display-name-only variant, and the GitHub no-reply address). The commits cover 36 non-merge changes across the whole app.

- **Foundation and campus build-out.** The first campus gift-swap build, the team-specification flow, the BIT Patna venues, and the trust workflow with presence, QR and safety: `c741e11`, `e803111`, `f0dd88d`, `8c5d79d`, `4f3bd9b`, `1a02188`, `3a573d4`.
- **Frontend redesign and the Giftfold app.** `bd827c7`, `07187ca`, `9a6df03`, `e6e02a9`, `93c4790`, `effbc4c`, `84275f3`.
- **Signup and account verification.** Signup face detection, required face check for signed-in accounts, and the guide: `d4b3fc3`, `fae050b`, `e81a7ac`.
- **Meetups, reviews and chat.** Meetup reviews and repeat planning, chat starters, review prompts, and repeat meetup access: `a82a53e`, `7b69c4c`, `c577d1b`.
- **Profile, discovery and requests.** Campus location details, demo discovery profiles with presence indicators, wishlist request and meetup archive, request notifications: `230b762`, `938094a`, `ebfff68`, `174f0c3`, `b2d893f`.
- **Deployment and hosting.** Backend packaging and smoke tests in GitHub Actions, automated deployment with face-check route verification, and Amplify dependency resolution: `28f2f05`, `dfc4890`, `25a12e8`, `28a1e74`, `16a120c`, `15dcdc8`, `9f80b84`, `ad0a4cd`.
- **Badges and spam-warning follow-up.** Fixes that completed the badge and spam-warning feature from PR #9: `38d2a9a`.
- **Documentation workflow.** `564c3f6`, `67b23ea`.

### Krish

[@ikrishagarwal](https://github.com/ikrishagarwal) (shown as Krish in some commits) contributed 21 non-merge commits and opened PRs #1, #2, #3, #5, #6, #7 and #8.

- **Repository setup and CI.** Git ignore rules (`dc65f64`, PR #1), the pnpm workspace (`c5ee42c`), package scripts (`0467a50`), and the manual AWS SAM deployment workflow (`438d70e`, `d8242b7`, PR #2).
- **Auth and validation.** Accepting Cognito subject identifiers (`fc37355`, `3dd698b`, PR #3) and shared validators for frontend-only builds (`9c9a8fc`).
- **Private vibe onboarding and similarity ranking.** `6686355`, PR #7.
- **Meetups.** Live place search and the shared pin (`9b9fb2a`), system messages and proposal actions (`aca8fde`), editable map pin dragging (`ac314e6`), and the search icon (`76764a7`).
- **Meetup keepsakes.** The participant photo API (`30c3bb4`), inline photos on check-in (`4edb999`), and the preview layout fix (`bee7f32`, PR #6).
- **Legal pages, branding and navigation.** Public policies and footer links (`9ece1ec`, PR #5), the gift favicon (`5a82085`), and the pinned mobile navigation (`a441a12`).
- **Documentation.** Progress and README updates (`1d5e655`, PR #8).

### Vipul Krishna

[@KrishnaVipul14](https://github.com/KrishnaVipul14) (Vipul Krishna) contributed the following two commits and opened PRs #4 and #9.

- **Frontend UI, auth flow and DM chat.** `0bc3a38` (PR #4): the chat thread, the local preview store, the auth flow, the main layout and the stylesheet.
- **Achievements and spam warnings.** `0d1b0e9` (PR #9): the original badge and achievements pages, badge artwork and detail components, the spam-warning tracking in the backend store, and the chat warning notice. Follow-up fixes were committed under Aayush Arya's account in `38d2a9a`, as listed above.
