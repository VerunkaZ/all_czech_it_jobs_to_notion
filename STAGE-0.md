# Stage 0

## Test-first contract

Use synthetic offers and mocked Actor, HTTP, storage and clock boundaries. Capture a failing case before changing each policy. Promote a pending assertion to the required suite with its approved fix.

- Compare Console keys and defaults with omitted and explicit runtime input. Reconcile selectable, enabled and reported sources by identity, including aliases.
- Feed an off-city result and an excluded title before a valid match. Check keyword groups, city, per-source and global boundaries at N and N+1.
- Round-trip Unicode and whitespace at 2,000 units and 99/100 paragraphs. Reject snippets, unrelated vacancies, loops and off-domain redirects before fetching the next hop.
- Replay canonical duplicates across runs. Repair only a unique empty card on opt-in rediscovery. Preserve edited cards and ambiguous matches.
- Mock create, paginated readback, mismatched text and partial failure. Distinguish metadata-only creation from verified text. Check enriched dataset order, preview isolation and durable seen state.
- Race two workers for one offer. Assert one reservation and creation, bounded parallelism, timeout recovery, retry limits and redacted errors.

These are future acceptance criteria. Confirm policy choices before implementation.

## Baseline and scope

Started from main at `9e9f29eb67b3e579bea430fa2d080803a17a324f` in an isolated Codex Cloud checkout (CLI 0.172.0-alpha.2, Node 24.24.0, npm 11.21.3). The unlocked install used --ignore-scripts. Build and 89 tests in 23 allowed files passed. ESLint lacked a flat config. Prettier reported 147 files including generated output and draft contracts. Audit returned ENOLOCK. The first generated lock exposed 19 findings.

- .actor/actor.json links the Console schema and Dockerfile. npm start uses tsx on src/main.ts. npm run start:prod executes dist/main.js.
- src/types.ts defines input and offer interfaces. src/sources.ts and src/sources/ feed filters, canonical identity, dedup and page enrichment. main pushes dataset metadata after enrichment and before notion.ts writes. Written counts include metadata-only creations.
- test/ holds existing fixtures and pipeline mocks. contracts/ adds infrastructure assertions, an empty-source Actor smoke fixture and pending examples. No source, schema or existing test edits.

## Verification

1. RED — all three tooling checks failed before adding the lock, image installs and CI configuration.
2. GREEN — npm ci, npm run build and npm run test:tooling passed. The production-only install with optional packages omitted also succeeded.
3. Refactor — isolated mock setup, restricted Docker copies and formatted tooling. Rechecked tooling (3/3), scoped npm test (89/89, 23 of 24 files) and compiled output (byte-identical to baseline). Run `node --import ./contracts/mock-actor.mjs dist/main.js` after building for an offline startup and exit check. The fixture blocks socket connections and fetch. No deployed Actor or real service was exercised.

CI runs unfiltered npm test. The complete suite and hosted workflow were not verified locally. npm run lint passed with 60 warnings. npm run format:stage covers new tooling and documentation. Full npm run format:check still flags 63 files. Keep the existing tree intact pending a separate mechanical formatting review.

Production and full npm audit both reported 15 high and 4 moderate findings, no additional affected development packages. Root advisories involve basic-ftp, css-what, minimatch and parse5. npm suggested a major Apify migration or no fix. No forced upgrades. CI reports both audits and full formatting as advisory. Review dependency paths separately before deployment. Docker was unavailable. The Node 24 image tag floats and has no digest pin.

See [the locked dependency review](STAGE-0-AUDIT.md) for paths, versions and advisory records.

## Pending work

Run `npm run test:future` separately. All three examples fail as expected (Console 5 versus runtime 30 by static inspection, missing searchQueries, and 198,001 units dropped by the single-toggle builder). Revisit the last assertion at the writer boundary for multi-request designs. Confirm the reported 27 versus 26 source discrepancy and settle defaults first. Then test filter ordering and limits, text persistence and readback, followed by concurrency and recovery. No behavior changes are approved here.
