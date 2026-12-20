# Giftfold backend

SAM provisions `FrostSwapTable` with the campus, budget, and reputation GSI, a Cognito pool with a pre-signup trigger, and a JWT-authorized HTTP API. The health route is public. Authenticated routes use the JWT subject and derive campus from the verified email domain. The authenticated account can read and edit its name, age, interests, and self-reported state/UT, city, and college via `GET /profile/details` and `PATCH /profile/details`. Location stays in the same private profile record; it does not change verified campus identity or discovery matching. `PUT /profile` accepts an optional backwards-compatible `details` object; when present, it requires complete personal and campus details and saves them with the initial profile. Legacy callers may omit it. Existing profile requests that omit location preserve any saved location. Discovery cards omit these details, and responses omit the lock HMAC secret.

Wishlist-card serialization includes the owner's trimmed display name and saved per-gift budget tier. Other personal details, including age, email, interests and campus location, remain outside card responses; public owner-profile serialization is unchanged. `GET /deck` accepts an optional `budgetTier` query: a valid tier selects that range, and `ALL` includes distinct campus/budget groups up through the caller's saved budget ceiling. Omitting the parameter keeps the caller's own range. The backend rejects invalid tiers and tiers above the caller's saved ceiling; filtering never changes the saved budget. `700_PLUS` and legacy `1500_PLUS`/`700_PLUS` unbounded profile tiers retain open-ended upper bounds rather than artificial caps. Browsing a lower range can show a profile whose saved gift budget is incompatible with yours; swipe exchange compatibility checks remain unchanged and can reject that right swipe.

Profile tagging and chat icebreakers use OpenRouter. Failed generation uses deterministic categories, tags and suggestions. `GET /matches/{id}/starters` authorizes match participants and returns exactly three validated suggestions generated from the caller's wishlist, vibe tags, and hobbies plus the other participant's wishlist, public vibe tags, and broad assessed hobby categories. Raw peer answers and private identity fields are excluded from the prompt. Results are cached per match and caller and refreshed after either profile's relevant inputs change. Discovery requires five behavioral answers and hobbies; private features rank eligible profiles before limiting. Matching remains a mutual swipe. DynamoDB transactions create one match and its participant pointers. A counterproposal resets both confirmations. The meetup locks only after both partners confirm the same revision. The lock stores the agreed venue and time and starts a Standard Step Functions execution using a deterministic name.

After unmatch and a fresh mutual match, message reads are bounded to messages created at or after the new match's `createdAt`, so previous chat text and system cards do not appear in the new DM, including when an old pagination cursor is supplied. Older message rows remain in DynamoDB; this is a visibility boundary, not physical deletion. Writes check the match generation so stale in-flight sends from the prior conversation are rejected. Historical meetup pointers, locks, reviews and keepsakes remain preserved.

Discovery always includes three labeled fictional AI demo wishlists, selected from six sample profiles on each fetch, alongside eligible real campus profiles. The normal limit is ten. Each group keeps its own vibe ordering, with up to two real candidates before the third demo card. Real candidates must have a completed vibe and verified face check, and are excluded for active matches, blocks or reports in either direction. Passed profiles and unmatched profiles can return; a fresh mutual right swipe is required to rematch. Unmatch clears both users' swipe/request pointers and records an unmatched time; match creation conditionally verifies both right swipes and clears stale unmatch markers. Reports write private pair suppression markers used by discovery and swipe eligibility, without blocking unrelated features. The deployment backfill also indexes legacy reports. Deploy the backend and run its workflow backfill before relying on these rules in the hosted frontend.

The Wishlist tab uses authenticated `GET /wishlist/requests` and `POST /wishlist/requests/{requesterId}` (`ACCEPT` or `REJECT`) for incoming and outgoing request activity. Acceptance reuses mutual-swipe eligibility gates and writes match/request state atomically. Outgoing request results may include `initiatedByYou`; older records without the marker are treated as user-initiated for notification purposes. Swipe replies may include `reply: true` to distinguish a reply from a newly sent request. These optional response markers preserve compatibility with existing request records and clients. `GET /meetups/history` returns participant-only sanitized archived locks; each new lock writes history pointers, and repeat meetup preserves the prior pointer before replacing the active lock. Keepsake objects remain keyed to their original lock, so starting another meetup does not remove past photos.

## Notifications

`GET /notifications` returns the caller's newest 100 unexpired notifications from `USER#<userId>` / `NOTIFICATION#<iso time>#<uuid>`, sorted newest first. Kinds are `REQUEST_RECEIVED`, `REQUEST_ACCEPTED`, `MEETUP_PROPOSED`, `MEETUP_CONFIRMED`, `MEETUP_REJECTED` and `MEETUP_CANCELLED`. Each item expires after 30 days. `POST /notifications` accepts `{ action, ids }` for `READ` or `CLEAR` (one to 100 ids), or `{ action: "CLEAR_ALL" }` without IDs. Clear all queries the caller's complete notification snapshot across pages and deletes in batches, so older notifications outside the latest-100 view are included; repeated clear-all calls are safe. All mutations are scoped to the authenticated caller. Meetup notifications are written in the same transaction as the meetup change. Request notifications use `notifyUser`, which logs failures and does not fail the request. `backend/src/memory-dynamodb.ts` is a test-only in-memory table that supports the expression subset the backend uses.

## Legacy activity backfill

After SAM deployment, the backend workflow runs `scripts/backfill-activity.ts` before API smoke checks. It scans legacy locks and real right swipes and conditionally inserts missing meetup/request pointers; existing request decisions are preserved. The default is dry-run. To run manually, use `npx tsx scripts/backfill-activity.ts --table FrostSwapTable --apply` from this directory with authorized AWS credentials. The deployment role needs DynamoDB Scan and PutItem on the table; the runtime Lambda does not need Scan. The backfill adds links only and does not modify locks, decisions, or photos.

## Signup face check

The custom signup form calls `POST /signup/face-check` with the campus email and a camera JPEG after explicit consent. The Python Lambda uses Amazon Rekognition DetectFaces and requires exactly one face with at least 95% confidence. Giftfold stores an email-bound proof for five minutes, and the Cognito pre-signup trigger consumes it once. Camera images and face attributes are excluded from database storage. DynamoDB TTL cleans up temporary proof and rate-limit records.

The public endpoint has API Gateway throttling and ten-minute limits per email and hashed source IP. Face detection checks the image for a face. It does not establish identity, uniqueness, or liveness. Existing sign-ins continue through Cognito. Administrator-created demo accounts use the existing administrative flow.

## Required face check for signed-in accounts

The JWT-authorized `GET /account/face-check` reports whether the account has a permanent face-check record; `POST /account/face-check` consumes a short-lived, email-bound proof to save one. Signup consumes its proof transactionally while recording a marker that is migrated to the Cognito subject on the account's first authenticated check. Existing accounts without that marker are prompted to verify. Protected API routes enforce verification, and discovery excludes unchecked candidates before ranking and limiting results; swipe also rechecks its target. Health and account bootstrap/verification routes remain available to support startup. Face-check records store the verified email, timestamp, and method, never the camera image. Detection does not establish identity or liveness.

Deploy the backend before the frontend so account verification, profile, request, and history routes are available. All existing accounts without a signup marker must complete the camera check after deployment; existing accounts missing required personal/campus details then complete them in the frontend gate. Pushing backend changes to `main` automatically runs the GitHub Actions **Deploy backend** workflow; it also remains available through manual dispatch. The workflow deploys the SAM stack, backfills legacy activity pointers, then verifies health, face-check and activity routes, authentication, and CORS. A missing API Gateway route can appear as a browser CORS failure, so confirm deployment completed before releasing the frontend.

Deploy the SAM backend before releasing the signup frontend. The deployment includes the Python 3.13 runtime, DetectFaces permission, proof consumption permission, and TTL configuration. Run the Python checks with `python3 -m unittest discover -s src/face-check -p 'test_*.py'` from this directory. Verify camera permission, one-face success, no-face and multi-face rejection, proof expiration, and campus email confirmation on the HTTPS stage.

## Prepare a deployment

1. Review the BIT Patna prototype venues in `src/spots.json`. Each entry has `spotName`, `spotAddress`, `spotLat`, and `spotLng`.
2. From this directory, run `npm ci`, `npm run check`, `npm test`, and `npm run build`. With the AWS SAM CLI installed, run `sam validate --lint` and `PATH="$PWD/node_modules/.bin:$PATH" sam build`.
3. Connect the frontend to Amplify Hosting and use its HTTPS origin as the SAM `FrontendOrigin` parameter. Deploy in `ap-south-1` with the team's authorized AWS profile, or push backend changes to `main` for automatic GitHub Actions deployment. SAM outputs `ApiUrl`, `UserPoolId`, and `UserPoolClientId`.
4. Enter those outputs in the frontend deployment environment. Configure an SPA rewrite to `/index.html` for browser routes via Amplify Hosting.

Set the backend-only OpenRouterApiKey secret parameter and OpenRouterModel (default openrouter/free). Before deployment, verify current free-route limits, provider data policies and structured JSON support with a representative request. Use an explicit free model override if needed; never silently switch to paid models. Requests time out after six seconds without retries.

## BIT Patna venues

| Preset | Public map pin |
| --- | --- |
| BIT Canteen, BIT Main Building | 25.5956683, 85.0867724. [Canteen listing and map](https://yappe.in/bihar/patna/bit-canteen/214738) |
| Nescafé, BIT Campus | 25.5945625, 85.087078125. [Campus plus code H3VP+RRG](https://magicpin.in/Patna/Bailey-Square-Mall/Restaurant/Nescafe/store/2064a5b) |
| Sardar-Ji-Bakhsh Coffee, Airport Road | 25.602195, 85.0914612. [Café map listing](https://www.nearfind.app/listing/sardar-ji-bakhsh-coffee-airport-road-patna-800001) |

The browser and Lambda share the preset catalog. The planner also supports venue search and pin placement with the configured map. The coordinates are public listing pins. Verify the exact meeting point on a phone before using it for the later GPS check-in.

## Private selfies

The verified account can request a two-minute S3 form for its own JPEG object, fetch a short-lived preview link, or delete its photo. The upload policy caps the JPEG at 1 MiB, and the bucket blocks public access. The browser resizes and re-encodes the selection before sending it. Selfies are excluded from cards, messages, AI prompts and matching. Verify upload, preview and deletion with two distinct Giftfold accounts on the hosted stage.

## Seed judge accounts

Use a dedicated demo pool/stack configuration. Set the approved demo domain in the SAM `DemoEmailWhitelist` parameter. Before executing the script, provide `FROSTSWAP_SEED_DEMO=true`, `DEMO_USER_POOL_ID`, `DEMO_EMAIL_DOMAIN`, and `DEMO_ACCOUNT_PASSWORD` through your local environment. Run `npm run seed` with the team AWS profile. The script reuses existing accounts and profiles, seeds two participants per tier, and creates two pre-made matches. Share the approved demo access separately once it has been verified. Seeded profiles have no vibe answers, display name or campus location, so each seeded account completes those steps on first sign-in before Discover and swipes work. The two pre-made matches (accounts 3 and 4, and accounts 5 and 6) do not depend on that step.

## Trust workflow and local integration testing

The state machine waits until evaluation, branches by outcome, and finalizes. The apply task re-reads the lock and atomically writes the outcome, participant reputation, match status, and inbox pointers. A retry cannot apply a reputation change twice. Check-in stores presence and timestamp. QR verifies the other participant’s HMAC against the current or previous 60-second bucket. Private reports are stored for review. The `POST /matches/{id}/unmatch` route closes the DM and cancels an active lock without a score change. Optional blocks and reports are stored in the same transaction.

With DynamoDB Local running on port 8187, run the complete backend suite:

```sh
DYNAMODB_ENDPOINT=http://127.0.0.1:8187 AWS_REGION=ap-south-1 \
  AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local npm test
```

The added integration test uses a temporary table and tests privacy, revision-based locking, retry behavior, all four reputation outcomes, blocking, and unmatching. Without a local endpoint, the pure tests still run.

Set SAM parameters `DemoModeEnabled` and `AllowDemoBypass` only for the judge stage. The frontend must enable the corresponding demo controls at build time. `RequireBothQrDirections` toggles the one-scan default.

## Deployment verification

From two separate browser sessions, verify Cognito email confirmation, fallback on OpenRouter failure, discovery, reciprocal swipes, private chat, counter-proposal, and a meetup proposal that the partner accepts from the chat. Confirm signed-out HTTP requests receive 401 on protected routes. Then verify a live Step Functions execution, the four score outcomes, camera and geolocation on two phones over HTTPS, a blocked lock cancelling its workflow, and the absence of device coordinates in DynamoDB and logs. Configure verify-QR route throttling for the target stage.

## Chat spam warnings

`spamLimits` in `src/contracts.ts` sets five unanswered messages and five warnings. `POST /matches/{id}/messages` increments the sender's consecutive count in `CONSEC#<match>#<user>` and clears the other participant's count, so a reply resets the unanswered count. From the sixth consecutive message each message adds one warning in `WARN#<match>#<user>`; warnings are not reset by replies. At the fifth warning a `CHATTING` match is set to `BLOCKED`. A `LOCKED` match is never closed this way. Warning tracking runs after the message is stored, so a tracking failure does not fail the send. `GET /matches/{id}/warnings` returns only the caller's own `warningCount` and a `banned` flag, which is true only for a `BLOCKED` match with five warnings.

## Meetup reviews and repeat planning

`GET /reviews/pending` returns eligible completed meetups awaiting the authenticated participant's review. Completion and repeat planning atomically maintain per-user pending review entries; the getter also finds eligible older completions. The app can poll this route at startup, on focus/visibility, and periodically while open. `GET /locks/{id}/review` and `POST /locks/{id}/review` require an authenticated participant and a verified exchange or an evaluated `BOTH_PRESENT_NO_QR` completion. The five responses cover punctuality, communication, respect, energy, and an overall 1–5 rating. A participant has one immutable review per lock; duplicate saves are idempotent. Saving removes the pending entry. Review metadata is stored in DynamoDB under the recipient `USER` partition with sort key `REVIEW#<lockId>#<actorId>`. Community cards aggregate average rating and review count; computed energy uses each unique partner's latest review. Individual answers are not disclosed. Structured feedback is retained for future matching model improvements and does not currently alter AI training or existing ranking.

`POST /locks/{id}/repeat` is available only after `VERIFIED_SWAP` or evaluated `BOTH_PRESENT_NO_QR` completion. It reopens the same match chat with a fresh draft that has no time and neither side confirmed. The next proposal counts as the proposer's acceptance, and the partner's accept locks it. Previous lock and review records remain intact. Deploy the backend to expose these review and repeat routes before releasing the frontend.

## Shared meetup keepsakes

`GET`, `POST`, and `DELETE /locks/{id}/keepsakes` require authenticated meetup membership. GET returns both available photos with uploader IDs and 120-second signed URLs. POST requires a verified exchange and grants a JPEG upload of at most 1 MB for the authenticated caller. DELETE removes only the caller's photo. Participant access remains available after completion.

Photos use `keepsakes/{meetupId}/{uploaderId}.jpg` in the existing private bucket, separately from owner-only profile selfies. No database migration is required. The check-in page refreshes previews every 15 seconds and after mutations, with photo failures isolated from check-in controls.
