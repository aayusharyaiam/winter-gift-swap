# Contributions

The project was built by a team across frontend, backend, cloud infrastructure, product features and project work. This summary combines reviewed Git history with team-confirmed credit for work integrated by teammates.

## Aayush Arya

**Stack:** React, TypeScript, Vite; Node.js/TypeScript Lambda, DynamoDB, Cognito, Step Functions, AWS SAM and GitHub Actions.

**Contributions:** Campus app foundation and backend/trust flow; original Amazon Bedrock wishlist tagging and icebreaker integration; major app and auth work; meetups, reviews and chat; profile and discovery; deployment; and recent request/notification features.

**Evidence:** [campus app foundation](https://github.com/aayusharyaiam/winter-gift-swap/commit/c741e11), [Bedrock wishlist generation](https://github.com/aayusharyaiam/winter-gift-swap/commit/e803111), [trust workflow and QR](https://github.com/aayusharyaiam/winter-gift-swap/commit/8c5d79d), [app redesign](https://github.com/aayusharyaiam/winter-gift-swap/commit/07187ca), [face check](https://github.com/aayusharyaiam/winter-gift-swap/commit/d4b3fc3), [chat starters](https://github.com/aayusharyaiam/winter-gift-swap/commit/7b69c4c), [activity archive](https://github.com/aayusharyaiam/winter-gift-swap/commit/174f0c3), and local follow-ups [notification centre](https://github.com/aayusharyaiam/winter-gift-swap/commit/0dfba47) and [clear-all and meetup actions](https://github.com/aayusharyaiam/winter-gift-swap/commit/81c362b).

## Krish

**Stack:** TypeScript/React and AWS SAM; AI/ML service integration and weighted ranking, AWS Location, meetup and keepsake features.

**Contributions:** Repository setup and CI, Cognito subject validation, private vibe onboarding, OpenRouter migration and validated generation with deterministic fallbacks, rule-weighted similarity ranking, venue search, proposal actions, keepsakes, legal pages and mobile navigation.

**Evidence:** [repository workspace](https://github.com/aayusharyaiam/winter-gift-swap/commit/c5ee42c), [private vibe, OpenRouter migration and ranking](https://github.com/aayusharyaiam/winter-gift-swap/commit/6686355), [AWS Location search](https://github.com/aayusharyaiam/winter-gift-swap/commit/9b9fb2a), and [meetup proposal actions](https://github.com/aayusharyaiam/winter-gift-swap/commit/aca8fde).

## Krishna Vipul

**Stack:** React/TypeScript frontend and Node.js backend.

**Contributions:** Initial app layout, auth flow, local preview store and DM chat; original achievement UI and backend spam-warning tracking. Later badge and warning fixes were authored by Aayush, so the feature history includes shared iteration.

**Evidence:** [frontend/auth/chat foundation](https://github.com/aayusharyaiam/winter-gift-swap/commit/0bc3a38) and [achievements and spam warnings](https://github.com/aayusharyaiam/winter-gift-swap/commit/0d1b0e9).

## Vijay

**Role:** Cloud infrastructure, frontend and documentation lead.

**Stack and focus:** AWS environment and IAM governance, React frontend and Figma design, Amplify Hosting, SAM/Node.js service integration, and technical documentation.

**Contributions:** Team-confirmed work includes provisioning the project's AWS environment; creating dedicated least-privilege IAM users and policies, including the `Backend-krish` user; and standardizing secure CLI access in `ap-south-1`. Vijay also built and integrated frontend components and contributed Figma designs; configured GitHub-connected Amplify Hosting and environment wiring to SAM/Node.js backend services (API Gateway, Cognito, DynamoDB and Step Functions); and authored deployment guides, developer onboarding checklists and repository documentation.

**Evidence and attribution:** This contribution record is confirmed by Aayush Arya. The work was integrated and committed through teammates, so commit-author counts do not represent Vijay's contribution. No individual GitHub handle or commit count is asserted. The IAM description records the reported contribution and is not an audit of current AWS policies.

## AI and ranking work

Aayush's original backend work integrated Amazon Bedrock for wishlist tagging and chat icebreakers in [`e803111`](https://github.com/aayusharyaiam/winter-gift-swap/commit/e803111). Aayush later added chat starters using the existing generation service in [`7b69c4c`](https://github.com/aayusharyaiam/winter-gift-swap/commit/7b69c4c). Krish's [`6686355`](https://github.com/aayusharyaiam/winter-gift-swap/commit/6686355) migrated generation from Bedrock to OpenRouter and added private vibe onboarding, taxonomy, validated generation and deterministic fallbacks, plus rule-weighted similarity ranking: 40% behavioral answers, 35% hobbies, and 25% wishlist categories. The reviewed history shows service integration and weighted ranking; it does not show a custom model training pipeline.

## Method and scope

The GitHub `main` snapshot reviewed here contains 74 commits through `91e022c`, with nine pull requests. The local history reviewed through `81c362b` contains 76 commits total, including two local commits. Aayush authored 36 non-merge commits in the GitHub snapshot plus two local follow-ups; Krish authored 21 non-merge commits; Krishna Vipul authored two non-merge commits. The GitHub snapshot also contains 15 merge commits (10 by Aayush and five by Krish). Vijay's acknowledgment is based on team confirmation, not an individual Git author count.

Author identities `Aayush`/`Aayush Arya` and `Krish`/`ikrishagarwal` were grouped by matching repository and GitHub history. Four local commits through the review point include AI co-author trailers: `38d2a9a` and merge commits `82c7b28`, `590acd5`, and `0dfba47`.

Counts describe authored commits, not hours, effort, quality, exclusive ownership or all work performed outside Git. Commit and pull request listings: [repository commits](https://github.com/aayusharyaiam/winter-gift-swap/commits/main/) and [merged pull requests](https://github.com/aayusharyaiam/winter-gift-swap/pulls?q=is%3Apr+is%3Amerged).
