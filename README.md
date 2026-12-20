# Giftfold

Giftfold is a photo-free, platonic campus winter gift exchange. Students post a wishlist, swipe within a budget tier, and meet after a mutual match and a locked public meetup plan. Presence check-ins and rotating partner QR codes feed an AWS Step Functions reputation workflow.

The three team specs in `awh.zip` use the original working name FrostSwap.

## How Giftfold works

- Create a campus account with a camera face check and campus email confirmation, then provide your name, age, state/UT, city, and college during onboarding. Your display name appears on wishlist cards; age, interests, and campus location remain private. Location is self-reported, while verified campus identity still comes from the email domain. Then add three or four wishlist gifts and choose one of six per-gift budgets. Discover shows eligible wishlists and lets you filter by per-gift price range up to your saved budget. A lower browsing filter does not change the budget required for an exchange.
- A mutual exchange request opens a private DM. Open **Meetup** from Matches or the DM to propose a venue and time. Sending the proposal counts as your acceptance, so your partner's **Accept** locks the meetup. Check-in opens only after it locks. Either partner can reject or cancel a proposal, or send a new one before it locks.
- The signed-in navigation is **Discover**, **Match**, **Badges**, **Wishlist**, **Guide**, **Profile**. Discover always mixes three clearly labeled fictional AI demo wishlists with eligible campus profiles, including when the real deck is otherwise empty. Demo names are stable fictional Indian names. Right swipes tint green and left swipes tint red. In the connected app, passed wishlists can return on reload; unmatched people can reappear after a fresh mutual right swipe. Active matches, blocks and reports suppress the pair from discovery.
- After a verified exchange or a both-present completion without QR, a private five-question review (punctuality, communication, respect, energy, and an overall 1–5 rating) appears when the app opens. **Later** postpones it until a later app visit. Community cards show average rating and review count. Participants can also plan another meetup with the same match.
- Chat offers AI generated conversation starters built from your wishlist, vibe tags and hobbies, and your partner's wishlist, public vibe tags and broad hobby categories. If generation fails, local suggestions appear. A starter fills the composer for editing; it is never sent automatically.
- Chat limits one-sided messaging: the sixth message in a row without a reply adds a spam warning, and five warnings close a chat that is not a confirmed meetup. Only you see your own warning count. A confirmed meetup is never closed this way.
- **Badges** (nav label for `/achievements`) show achievements derived from your current matches, completed meetups, verified swaps and wishlist. Nothing is stored on the backend, and locked secret badges hide their goal until you unlock them.
- Use the **Wishlist** tab to review incoming requests and browse past meetups and their keepsake photos. Edit gifts and budget from **Profile**. Vibe tags are generated from your wishlist and private vibe answers. Discover ranks candidates by vibe similarity (answers, hobby categories and wishlist categories). A match still requires a mutual swipe.
- A **notification centre** (bell in the header, with an unread count) lists requests received or accepted and meetups proposed, confirmed, rejected or cancelled. Popups show one notification in full or a combined summary, close after four seconds, and leave the notification in the centre until you clear it. You can mark all read, clear one, clear selected, or clear all notifications, including older items beyond the newest 100 shown. The centre is not available in local preview mode. Wishlist request rows start collapsed and expand to show gifts and tags; they can be expanded or collapsed individually.
- Meetup proposal and confirmation events also appear as centered system cards in the DM; ordinary messages remain aligned to each sender's side.
- Use **Unmatch** from either conversation entry point to close the exchange, with optional blocking and reporting.

## Codebase

- [Frontend](frontend/README.md) contains the active React/Vite app for Amplify Hosting.
- [Backend](backend/README.md) contains the active SAM stack, Lambda endpoints, and judge-seeding instructions.
- [Feature guide](feature.md) describes every feature, the architecture diagrams, the API routes and known limitations.
- [Contributions](CONTRIBUTIONS.md) summarizes the team, each contributor's work, representative evidence, and the limits of commit-based counts, including Vijay's AWS account and IAM governance contributions.
- [Progress by spec block](docs/progress.md) and the [submission draft](docs/submission.md) track the handoff.

```text
React on Amplify Hosting → Cognito → API Gateway HTTP API
                                         ↓
                                  Node.js 24 Lambda
                                  ↙              ↘
                          DynamoDB/GSI1       OpenRouter
                                         ↓
                              Step Functions trust workflow
```

The diagram omits some services. The private S3 bucket holds selfies and meetup keepsakes, Amazon Rekognition checks the signup face, and Amazon Location Places powers venue search. [feature.md](feature.md) has the full diagram.

## Build and verify

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm --prefix backend run check
npm --prefix backend test
npm --prefix backend run build
npm --prefix frontend run check
npm --prefix frontend run build
```

To try the onboarding guide and swipe deck with sample wishlists and no AWS account, run `npm --prefix frontend run dev` after installing dependencies.

See the backend and frontend guides for the SAM outputs, deployment variables, and the two-account walkthrough. The prototype uses BIT Patna. The shared catalog in `backend/src/spots.json` includes BIT Canteen, Nescafé on campus, and a nearby café on Airport Road. Boys Hostel 1, Boys Hostel 2, Boys Hostel 3, and Girls Hostel 1 are campus residences. The meetup picker offers communal venues where participants can meet in person. See the backend guide for the source pins.

New users can rehearse both gestures and learn how a mutual like, private DM, and confirmed meetup work. An optional private selfie uses a locked-down S3 bucket and is excluded from discovery and vibe generation.

## AWS deployment checks

Backend changes pushed to `main` under `backend/` deploy through GitHub Actions. The workflow runs backend and face-check checks, validates/builds the SAM template, deploys the `frostswap` stack in `ap-south-1`, backfills legacy meetup and request activity pointers, then smoke-checks health, face-check and activity routes, authentication, and browser CORS. Backfill is additive and idempotent; it preserves decisions and does not alter photos. It can also be started manually with **Deploy backend**. Set repository variables `AWS_DEPLOY_ROLE_ARN` and `FRONTEND_ORIGIN` only when overriding the workflow defaults. A frontend-only release does not create backend API routes.

The Amplify build failure investigation and local fix for deployment `y7xju8e0av` are documented in [the deployment incident note](docs/deployment-y7xju8e0av.md). The deployment failure occurred before deployment began. The code and local build checks are prepared; validate against production only after explicit approval.

| Check | Result |
| --- | --- |
| Lambda Node.js 24 in Mumbai | AWS documents support in all Regions. |
| OpenRouter chat completions | The default model is `openrouter/free`; the API key and model are stack parameters. Requests time out after 6 seconds and fall back to deterministic output. |
| Target AWS account, available credits, OpenRouter request, Cognito email, DynamoDB live transactions, Amplify HTTPS | Verify against the deployment account and stage. |
| Step Functions, phone geolocation and QR | Implemented. AWS execution and real-phone HTTPS checks are pending. |
| Preset public venues | BIT Patna catalog populated from public map listings. |

[AWS Lambda runtime announcement](https://aws.amazon.com/about-aws/whats-new/2025/11/aws-lambda-nodejs-24/)

Inspired by *Secret Santa, Sorted* in the [Winter Hacks brief](https://www.wemakedevs.org/aws/winter). OpenAI Codex assisted with the implementation and local verification.

## Development workflow

After each completed task, a `gpt-6-luna` subagent reviews and updates README documentation for the full set of user-visible, configuration, and workflow changes, choosing the repository-root, frontend, or backend README as relevant. Documentation for unaffected areas does not need edits. The subagent then commits all task changes together. Keep updates concise and avoid gratuitous history. The user handles pushes.
