# Deck Builder — Implementation Continuation Guide

## Current Status

**Checkpoint 0: Test Data Verification** — COMPLETE
- test/fixtures/test.csv verified: 684 rows, 870 total cards, correct CSV header
- 160 legendary creatures flagged in Tags column
- EDH staples present (Sol Ring, Arcane Signet, Command Tower, etc.)
- Scryfall resolution spot-checked for Leonardo, the Balance and Lyra Dawnbringer — both resolve correctly

**Tasks 1-5: Foundation Modules** — NOT STARTED
**Tasks 6-8: API Layer** — NOT STARTED
**Tasks 9-11: Scoring Pipeline** — NOT STARTED
**Task 12: Frontend UI** — NOT STARTED
**Task 13: Test CSV** — ALREADY DONE (skip this task — real CSV exists with TMNT, Foundations, Spider-Man cards)
**Tasks 14-15: Final Tests & E2E** — NOT STARTED

## What To Do

Execute the implementation plan at `docs/plans/2026-03-05-deck-builder-implementation.md` task-by-task, starting from **Task 1**.

### Execution approach

For each task:
1. Follow the plan's code exactly (it has complete code for every file)
2. Use TDD: write failing test → implement → verify pass
3. Commit after each task
4. At each checkpoint (A, B, C, D), run ALL verification steps before proceeding

### Key rules

- **CommonJS** (`require()`), NOT ES modules
- **Node.js built-in test runner** (`node --test`) with `node:test` and `node:assert`
- No external test frameworks
- Task 13 is already done — skip it (test CSV already exists at `test/fixtures/test.csv`)
- Checkpoints are mandatory gates — do not proceed past a checkpoint until every step passes
- On ANY checkpoint failure: fix, then re-run the entire checkpoint from step 1

### Task sequence

| Task | Description | Checkpoint After |
|------|-------------|-----------------|
| 1 | Project scaffolding (package.json, Express server, .gitignore) | — |
| 2 | JSON file store utility (src/store.js) | — |
| 3 | Scryfall client with cache (src/scryfall.js) | — |
| 4 | CSV parser for Moxfield exports (src/csvParser.js) | — |
| 5 | Collection store with merge logic (src/collection.js) | **Checkpoint A** (≥13 tests) |
| 6 | Upload API endpoint (modify src/server.js) | — |
| 7 | Commander detection (src/commanders.js) | — |
| 8 | Archidekt client with cache (src/archidekt.js) | **Checkpoint B** (≥21 tests, Chrome DevTools) |
| 9 | Deck scoring (src/score.js) | — |
| 10 | Deck ranking and filtering (src/rank.js) | — |
| 11 | Scan API endpoints (src/scanner.js, modify src/server.js) | **Checkpoint C** (≥24 tests, real APIs) |
| 12 | Frontend UI (public/index.html) | **Checkpoint D** (full Chrome DevTools E2E) |
| ~~13~~ | ~~Test CSV~~ (SKIP — already exists) | — |
| 14 | Run all unit tests, fix issues | — |
| 15 | Full E2E browser test per testing.md | — |

### Reference files

- **Full implementation plan** (complete code for every module): `docs/plans/2026-03-05-deck-builder-implementation.md`
- **Design doc**: `docs/plans/2026-03-05-deck-builder-design.md`
- **Testing strategy & E2E procedure**: `testing.md`
- **Original spec**: `start.md`
- **Test CSV**: `test/fixtures/test.csv` (684 rows, 870 cards, 160 legendary creatures)

### Git state

- Branch: `main`
- Last commit: feat: add Spider-Man cards and flag legendary creatures in test CSV
- Working tree: clean
