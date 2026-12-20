# Amplify build failure y7xju8e0av

## Proposed fix

Build explicitly inside `frontend`, anchor Vite's `root` to that directory, and resolve the pinned router browser modules through absolute aliases. Keep the router packages bundled in the application. A prebuild check now verifies both installed router versions and distribution files and records dependency paths without printing environment variables.

The changes are in `amplify.jsonc`, `amplify.yml`, `frontend/vite.config.ts`, `frontend/package.json`, and `frontend/scripts/`. They are prepared locally; production deployment requires approval.

## Evidence retrieved from AWS

- App/environment: `winter-gift-swap` / `production`, `ap-south-1`.
- Deployment: `y7xju8e0av`, status `FAILED`, reason code `BUILD_FAILED`.
- Source commit: `ab0161744628748d3eef9588c792da2f6ae3a3d5`.
- CloudWatch group: `/aws/amplifygen3/winter-gift-swap/build`; stream: `y7xju8e0av`.
- Retrieved through `GetDeployment` and paginated `GetLogEvents`: 31 log events, 2026-12-20 13:33:51–13:33:57 UTC.
- Installation completed before bundling failed. Deployment step status was `NOT_STARTED`.
- Fatal message at `2026-12-20T13:33:57.142690Z`: `Rollup failed to resolve import "react-router"` from `frontend/node_modules/react-router-dom/dist/index.js`.

The audit and install-script messages preceded the build. The fatal boundary was module resolution inside Vite, rather than an application API, authentication, or a TypeScript compilation error.

## Code mapping and local reproduction

At the failed commit, both router packages were direct dependencies pinned to `6.30.6`. The lockfile also contained both packages, so adding the same dependency or pin again does not address the observed failure.

The previous `frontend/vite.config.ts` used `resolve.dedupe` without an explicit `root`. Vite resolves deduplicated packages from its project root, which defaults to the working directory. Loading that config and resolving `react-router` from `react-router-dom/dist/index.js` produced:

| Launcher directory | Old effective root | Old router resolution |
| --- | --- | --- |
| Repository root | Repository root | Unresolved |
| `frontend` | `frontend` | `frontend/node_modules/react-router/dist/index.js` |

This is a confirmed root-dependent configuration defect and reproduces the unresolved import. **The AWS log does not record Vite's effective root, installed router files, or working directory.** It therefore does not establish whether the hosted failure was triggered by that working directory or another build-environment difference. A fresh isolated install of the unchanged failed commit also built successfully locally. Do not describe the production trigger as conclusively reproduced.

The fix removes that ambiguity by anchoring the root and router entries, explicitly changing directory in the Gen 3 install/build commands, and emitting safe dependency diagnostics. Gen 3 uses `amplify.jsonc`; the legacy `amplify.yml` is retained and now also type-checks before bundling.

## Validation and next step

The regression test resolves both router imports and shared-validator Zod from repository-root and frontend launch contexts. Validation also uses an isolated source checkout with only frontend dependencies installed, so local backend dependencies cannot mask missing frontend dependencies. Local validation runs on Node.js 26 / Linux x64; it does not replace a hosted production build.

After approval, deploy the prepared commit and verify the install diagnostics, successful Vite build, static output in `frontend/dist`, and the production SPA routes. Do not push to a tracked production branch, start a deployment, or retry production automatically before approval.
