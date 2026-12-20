# Giftfold web app

A React 18 and Vite app with Cognito sign-in, private age confirmation, wishlist tagging and budget selection, blind swipes, incoming exchange requests, archived meetups and keepsakes, matches, polling chat, structured meetup proposals, location check-in, rotating QR handoff, and unmatch with optional block and report.

Signed-in navigation order is **Discover**, **Match**, **Badges**, **Wishlist**, **Guide**, **Profile**; **Match** uses the existing `/matches` route and **Badges** opens `/achievements`. Discover presents one full swipe card with two stacked previews and a separated wishlist count; decorative underlay titles are omitted to keep stacked cards legible. Right-swipe/accept paints a green tint over the card and left-swipe/reject paints red, with strength tracking the drag and reset after failed or canceled actions. Guide practice uses stacked cards. Both demo contexts use stable fictional Indian names for sample wishlist profiles, which remain explicitly identified as fictional demo content. After a verified exchange or an evaluated completion where both partners were present without QR, a private five-question review covering punctuality, communication, respect, energy, and an overall 1–5 rating appears when an eligible user opens the app. The app checks for pending reviews at startup and on return to the foreground; **Later** postpones the prompt until a later app visit. Community cards show aggregate rating and count, never individual answers. Repeat meetup planning is available after eligible completion.

Discover always includes three clearly labeled fictional AI demo wishlists and can also show eligible campus profiles. Demo profile names are stable fictional Indian names, never claims about real people. The three demo profiles rotate among six on fetch; up to two real profiles precede the third demo, with remaining real profiles after it. Vibe ranking is preserved within each group. Connected-app candidates must be face checked and complete, and are excluded when already in an active match, blocked or reported in either direction. Left-swiped profiles and unmatched profiles can return on reload; matching with someone again requires a fresh mutual right swipe. Reports suppress only that pair from discovery and swiping; they do not block unrelated app features. **Reload Discover** fetches a fresh deck. Local preview replenishes exactly three fictional demo cards and simulates match/block exclusions; it does not show real people. Cards show the owner's saved per-gift budget and display name (with a generic campus wishlist fallback for legacy blank names); age, email, interests and campus location remain private. The **Price range** filter shows its own range by default or can browse another range up to the maximum tier in your saved wishlist budget. **All ranges within my budget** includes every tier at or below that ceiling. Changing this filter does not change your saved budget. A lower browsing range can include people whose saved budget is incompatible for an exchange; the normal matching checks remain in place, and an incompatible right swipe offers a link to adjust your budget while passing remains available. Demo card prices also stay within the selected filter and your saved budget. Cards and DM headers show an approximate online indicator when a user's app has reported activity within the last 90 seconds; presence is unavailable when that status cannot be checked.

Chat offers conversation starters generated from your wishlist, vibe tags and hobbies, and your partner's wishlist, public vibe tags and broad hobby categories. Suggestions are cached per participant and match, and refresh when either profile's inputs change. If generation fails, contextual local suggestions are shown. Selecting a suggestion fills the composer so it can be edited; the app never sends it automatically.

Meetup proposals, acceptances, rejections and cancellations appear as centered system cards in the DM, separate from left/right aligned chat messages. Sending a proposal counts as the sender's acceptance; the other participant can accept from the chat or planner to lock that revision. A change creates a new revision. Either participant can reject or cancel a pending proposal; these actions notify the other participant.

After unmatch and a fresh mutual match, the DM starts with no messages from the previous conversation. Old message rows remain in DynamoDB but are outside the new match's conversation time window; archived meetups and keepsake photos remain intact. Poll state, cursor and draft text reset when the match is recreated.

Chat also shows a spam warning from your own count (`/matches/{id}/warnings`) once you have sent more than five messages in a row without a reply. Five warnings close a chat that is not a confirmed meetup, and the thread then shows a closed notice. A reply from your partner resets the unanswered count but not the warnings.

**Badges** (`/achievements`) lists achievements computed in the browser (`src/badges.ts`) from your current matches, completed meetups, verified swaps and wishlist. Nothing is stored on the backend. Locked secret badges show a generic name and hide their goal until unlocked.

## Connect the app

Copy the keys from `.env.example` into a local `.env.local` or the Amplify Hosting build environment:

| Variable | SAM output |
| --- | --- |
| `VITE_API_URL` | `ApiUrl` |
| `VITE_USER_POOL_ID` | `UserPoolId` |
| `VITE_USER_POOL_CLIENT_ID` | `UserPoolClientId` |
| `VITE_LOCATION_MAP_KEY` | Optional Amazon Location map key. Without it, the venue map uses an OpenStreetMap embed. |

Run `npm ci` and `npm run dev` in this directory. Without the three AWS values, the app opens the guided sample deck. The sample deck uses fictional wishlists and runs in the browser. The root Amplify build file builds this app. Configure an SPA rewrite for deep links when hosting it.

## Frontend production build

Amplify installs the frontend from `frontend/package-lock.json`. Gen 3 install and build commands explicitly run from `frontend`. Keep the direct `react-router` and `react-router-dom` dependencies pinned to the same version: the app imports both packages, including router exports used by `react-router-dom`. Vite anchors `root` to the frontend directory, deduplicates router and Zod packages, and aliases the router browser modules to their pinned frontend installation. Shared backend validators resolve Zod from the frontend installation.

To reproduce the frontend-only production build from a clean checkout, run `npm ci`, `npm run test:build`, `npm run check`, and `npm run build` in this directory. `test:build` verifies router and Zod resolution from both repository-root and frontend launch contexts and checks that router modules are not externalized. A prebuild install check reports safe package versions and installed paths and fails on inconsistent/missing router packages without exposing environment values. The production bundle may report a large-chunk advisory; that advisory does not fail the build. The local check is not hosted production validation; see the [Amplify incident note](../docs/deployment-y7xju8e0av.md).

For the judge stage only, set `VITE_DEMO_MODE_ENABLED=true` and optionally `VITE_ALLOW_DEMO_BYPASS=true` in tandem with the backend parameters. The lock screen shows the outcome countdown and the final reputation once resolved. Camera scanning and geolocation require a secure browser context.

## Required account face check

After sign-in, the app checks account verification and profile completion before loading protected app routes, presence, or reviews. Accounts without a saved face check, including accounts created before this requirement, must complete the camera prompt. New accounts enter name, age, optional interests, and required state/UT, city, and college during onboarding after email/face verification. Existing accounts with missing required details see a required completion dialog after face verification; they can save details or sign out. State and city suggestions are searchable; users can add an unlisted city manually. Known campus email domains can suggest a college, which remains editable. These fields are self-reported profile data, not verified campus identity or matching filters. Local preview stores profile edits in browser storage. If verification service loading fails, use **Retry account verification**. Deploy the backend update before releasing this frontend so authenticated profile routes support the new flow.

## Personal Details availability

If Profile cannot load Personal Details, verify that API Gateway exposes both `GET /profile/details` and `PATCH /profile/details` on the configured stage. Backend changes pushed to `main` deploy automatically through **Deploy backend**; manual dispatch remains available. The workflow smoke-checks face-check routes and CORS after deployment. A frontend deployment alone does not add API routes, and a missing deployed route can surface as a browser CORS error.

## Walkthrough

The **Wishlist** navigation tab opens **Requests** and **Past meetups**. Requests lists incoming pending/accepted exchanges and outgoing swipe statuses; accept or reject incoming requests there. Request rows are compact, independently expandable boxes; their gifts and tags appear when opened, while actions stay available outside the collapsed area. Preview mode only reflects simulated matches and does not invent incoming requests. Past meetups retains each archived lock, outcome, and its private keepsake gallery across **Meet again**. Galleries load on expansion; uploads remain available only for eligible verified exchanges, and each owner can replace or delete their own photo. Use **Edit my wishlist** to return to the existing wishlist editor.

For signed-in connected accounts, a notification centre (bell in the header, with an unread count) lists request and meetup activity. Popups show one notification in full or a combined summary, close after four seconds, and keep the notification in the centre until it is cleared. You can mark all read, clear one, clear selected, or clear all. Clear all removes the caller's full notification snapshot, including items older than the newest 100 returned by `GET /notifications`; the centre displays the newest 100 sorted latest first. The centre is not shown in local preview mode. The centre loads `GET /notifications` when opened and polls every 15 seconds while the page is visible, and again when it becomes visible. The last popup time is kept per account in browser storage, so normal polls do not repeat popups. Notifications are in-app only: they do not request operating-system permission and are not delivered in the background. Sample demo swipes do not create notifications.

1. Enter your campus email, agree to the camera face check, and capture one visible face. Create the account within five minutes, then confirm your campus email. Complete name, age, and campus state/UT, city, and college in onboarding; interests are optional. Use two approved accounts on the same domain to test the exchange.
2. Add three or four wishlist gifts and choose a budget. Existing accounts must complete any missing name, age, or campus location after face verification. Edit saved personal and campus details from **Profile**. Open **Edit my wishlist** from the **Wishlist** tab to update gifts and budget.
3. Request an exchange from both accounts, then open the private DM from **Matches**.
4. Open **Meetup** from Matches or the DM. Propose a venue and a future time in IST. Either partner can suggest a change or reply later. Sending the proposal counts as your acceptance. The plan locks when your partner accepts it from the chat or the meetup page. Either partner can reject or cancel a pending proposal; a new proposal creates a revision. A repeat meetup starts with no time and neither side confirmed.
5. Open check-in and tap **I’m Here** when the check-in window opens. Use the partner’s QR or the copy-and-paste code. After a verified exchange, each participant can share one meetup keepsake photo, visible to both participants. You can replace or delete your own photo.
6. To end the exchange, open the match or chat options and select **Unmatch**. Select either or both optional checkboxes before confirming.

The venue picker uses the same JSON catalog as the backend. See the [backend guide](../backend/README.md) for deployment and judge seeding.

## Interaction design

The wishlist is the focus of discovery. Horizontal drags update card transform and direction feedback on animation frames. Short drags settle back. A committed swipe animates the card away and advances after the server confirms the action. Buttons and arrow keys are alternatives to dragging. Reduced-motion preferences skip the card movement.

References for interaction ideas: [Hinge prompts](https://help.hinge.co/hc/en-us/articles/36311352171539-How-do-I-edit-my-Prompts) and [Kim Berry’s card swipe study](https://dribbble.com/shots/6076102-Card-Swipe).

The landing page includes a signup card with direct account creation and sign-in links. Guide has five selectable steps, Back and Next controls, and a repeatable practice wishlist. Camera verification runs only in the AWS-connected app and requires HTTPS or localhost.

After a meetup is completed, **Meet again** is available from the completed meetup, the Matches card, and the chat tools. It starts another meetup plan with the same person. Guide practice also advances to the next step automatically after the correct swipe; a wrong swipe resets the practice card and explains the expected direction.
