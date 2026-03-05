# Testing Strategy

All tests use **Node.js built-in test runner** (`node --test`) with `assert`. No external test frameworks.

---

## Unit Tests

### 1. CSV Parsing (`src/ingest/collectionCsv.ts`)

- Parse a valid Moxfield CSV export with known columns (`Name`, `Quantity`, `Scryfall ID`, etc.)
- Handle missing optional columns gracefully
- Strip decorators from card names (e.g., "(Showcase)", foil markers)
- Skip rows with empty/invalid card names
- Correctly extract quantity as a number

**Test data:** Small fixture CSV files in `test/fixtures/` with known cards and edge cases.

### 2. Collection Merge (`src/collection/store.ts`)

- First upload creates a new collection
- Second upload merges: new cards added, existing card quantities updated (use higher qty or sum — per design)
- Merging with an empty CSV doesn't wipe existing data
- Collection keyed by `oracle_id`

**Test data:** Two small JSON collection maps, assert merged output.

### 3. Scryfall Name Resolution (`src/scryfall/client.ts`)

- Mock HTTP responses (no real API calls in unit tests)
- Exact name match returns correct `oracle_id`
- Fuzzy fallback triggered when exact fails
- Split/MDFC card names resolved correctly (e.g., "Fire // Ice")
- Cache hit skips HTTP call
- Rate limiting: verify concurrency cap is respected

**Mocking approach:** Inject a fetch function or use a simple HTTP interceptor. Test against saved Scryfall JSON responses in `test/fixtures/scryfall/`.

### 4. Archidekt Deck Fetching (`src/ingest/deckSources/archidekt.ts`)

- Mock HTTP responses
- Parse a deck response into `Deck` type with correct card names and quantities
- Handle pagination (multiple pages of search results)
- Handle API errors (404, 500) gracefully
- Cache TTL: expired cache triggers re-fetch, fresh cache returns stored data

**Test data:** Saved Archidekt JSON responses in `test/fixtures/archidekt/`.

### 5. Commander Detection (`src/match/commanders.ts`)

- Given a collection, identify cards with type_line containing "Legendary Creature"
- Also detect "Legendary Planeswalker" with "can be your commander" text
- Exclude non-legendary creatures

**Test data:** Small collection with mix of legendary and non-legendary cards, with mock Scryfall card data.

### 6. Deck Scoring (`src/match/score.ts`)

- 100% match: own all cards in deck → pct = 1.0
- Partial match: own 80/100 cards → pct = 0.8, missing list has 20 entries
- Quantity-aware: deck needs 2x of a card, own 1 → 1 missing
- Basic lands ignored when `ignoreBasics` flag set
- Commander missing → still scored but flagged
- Empty deck → handle gracefully (no crash, score = 0 or skipped)

### 7. Ranking (`src/match/rank.ts`)

- Decks sorted by pct desc, then missingTotal asc
- Filter threshold: only decks >= 80% returned
- Empty results handled (no crash)

---

## Integration Tests

### 8. Upload → Store round-trip

- POST a CSV to `/api/collection/upload`
- GET `/api/collection` and verify cards are stored correctly
- POST a second CSV, GET again and verify merge

### 9. Scan → Results round-trip

- Seed a known collection
- Mock Archidekt + Scryfall external calls at the HTTP level
- POST `/api/scan`, poll `/api/scan/status` until complete
- GET `/api/results` and verify scored decks are returned, sorted, filtered to >80%

### 10. Cache behavior

- First scan makes external API calls (mocked)
- Second scan within TTL window uses cached data (verify no new HTTP calls)
- Scan after TTL expiry re-fetches

---

## End-to-End Browser Test (Chrome DevTools MCP)

This test is run autonomously by the agent using the Chrome DevTools MCP tools. It exercises the full flow against real APIs with a real test CSV. The server must be running on `http://localhost:3000` before starting.

### Prerequisites

- The server is running: `node src/server.js` (start it in background, capture PID)
- A test CSV file exists at `test/fixtures/test.csv` containing a small but realistic Moxfield export (~50-100 cards including at least 2-3 legendary creatures that are popular EDH commanders, e.g., "Atraxa, Praetors' Voice", "Muldrotha, the Gravetide")
- Chrome is available for DevTools connection

### Step-by-step procedure

**Phase 1: Start the server**

1. Run `node src/server.js` in the background using Bash with `run_in_background`
2. Wait for the server to be ready by polling `http://localhost:3000` with `curl` (retry up to 5 times with 1s sleep)
3. If the server fails to start, read the process output, diagnose, fix, and retry

**Phase 2: Open the app in Chrome**

4. Use `mcp__chrome-devtools__navigate_page` to open `http://localhost:3000`
5. Use `mcp__chrome-devtools__take_screenshot` to verify the page loaded — expect to see an upload form with a file input and an upload button
6. If the page shows an error or is blank, check server logs and the browser console via `mcp__chrome-devtools__list_console_messages` — fix and retry

**Phase 3: Upload the test CSV**

7. Use `mcp__chrome-devtools__upload_file` to set the file input to `test/fixtures/test.csv`
8. Use `mcp__chrome-devtools__click` on the upload/submit button
9. Use `mcp__chrome-devtools__wait_for` to wait for a success indicator (e.g., text like "Collection uploaded" or a card count appearing on the page)
10. Use `mcp__chrome-devtools__take_screenshot` to capture the post-upload state
11. **Verify upload via API:** Use Bash to `curl http://localhost:3000/api/collection` and confirm:
    - Response is valid JSON
    - Contains the expected number of unique cards (cross-reference with the CSV)
    - At least one known card from the CSV appears with the correct quantity
12. If upload fails, check `mcp__chrome-devtools__list_console_messages` for client errors and server logs for backend errors — fix and retry

**Phase 4: Trigger the scan**

13. Use `mcp__chrome-devtools__click` on the "Scan" / "Find Decks" button
14. Use `mcp__chrome-devtools__take_screenshot` to verify a loading/progress indicator appears (e.g., "Scanning..." text, a spinner, or a progress message like "Checking commander 1/3...")
15. **Monitor scan progress:** Poll the scan status by either:
    - Watching the UI: Use `mcp__chrome-devtools__wait_for` with a timeout of 120s for a results table or "Scan complete" indicator to appear
    - OR polling the API: Use Bash to `curl http://localhost:3000/api/scan/status` every 5s until status is "complete" or "error"
16. If the scan takes longer than 120s, take a screenshot and check server logs to see if it's stuck or still making API calls
17. If the scan errors, read the server logs and `mcp__chrome-devtools__list_console_messages` — diagnose whether it's a Scryfall rate limit, Archidekt API issue, or a code bug — fix and retry

**Phase 5: Verify results**

18. Use `mcp__chrome-devtools__take_screenshot` to capture the results page
19. **Verify results are displayed in the UI:** Use `mcp__chrome-devtools__take_snapshot` to get the DOM and confirm:
    - A results table/list is present
    - Each result row contains: deck name, match percentage (≥80%), missing card count
    - Results are sorted by match percentage descending
    - At least 1 deck result is shown (if 0 results, that may indicate a real problem — investigate)
20. **Verify results via API:** Use Bash to `curl http://localhost:3000/api/results` and confirm:
    - Response is valid JSON
    - Is a non-empty array (if the test CSV has popular commanders, expect at least a few hits)
    - Each result has fields: `deckName` (or similar), `pct` (≥ 0.80), `missing` (array), `totalCount`, `ownedCount`
    - Results are sorted by `pct` descending
    - The `missing` array for each deck contains card names/IDs and quantities
21. **Spot-check one result:** Pick the top result from the API response:
    - Verify `ownedCount + missingTotal == totalCount` (math checks out)
    - Verify `pct` equals `ownedCount / totalCount` (within rounding tolerance)
    - If the result includes a source URL, use `curl` or `mcp__chrome-devtools__navigate_page` to confirm the Archidekt deck actually exists

**Phase 6: Click into a result**

22. Use `mcp__chrome-devtools__click` on the first result row in the UI
23. Use `mcp__chrome-devtools__take_screenshot` to verify a detail view appears showing:
    - Deck name and match percentage
    - List of missing cards with quantities
24. Use `mcp__chrome-devtools__take_snapshot` to verify the missing cards list is present in the DOM

**Phase 7: Cleanup**

25. Kill the server process (use the PID captured in step 1)
26. Delete `data/collection.json` if it was created (to leave a clean state for next run)

### Success criteria

- CSV upload completes without error and collection is persisted correctly
- Scan runs to completion within 120s
- At least 1 deck result is returned with ≥80% match
- Results math is internally consistent (ownedCount + missing = total)
- UI displays results in a readable table with the correct data
- No uncaught exceptions in server logs or browser console

### CRITICAL: Failure recovery protocol

**Any failure at any step means the entire test is invalid.** You cannot resume mid-flow after a code fix because server state, browser state, and cached data may be corrupted or stale.

On ANY error at ANY step:

1. **Stop the test immediately.** Do not continue to the next step.
2. Take a screenshot of the current browser state.
3. Read server logs (stdout/stderr from the background process).
4. Read browser console messages via `mcp__chrome-devtools__list_console_messages`.
5. Diagnose the root cause and fix the code.
6. **Kill the server process.**
7. **Delete all test artifacts:** `data/collection.json`, any cache files in `data/cache/`.
8. **Restart the entire test from Phase 1, Step 1.** No exceptions — do not skip phases or resume from where you left off.

This is non-negotiable. A partial test run after a code fix proves nothing — the fix may have side effects on earlier phases, and leftover state from the failed run can mask bugs. Always start clean.

---

## Test Execution

```bash
# Run all unit + integration tests
node --test test/**/*.test.js

# Run a specific test file
node --test test/unit/score.test.js
```

## Test File Structure

```
test/
├── fixtures/
│   ├── moxfield-export.csv
│   ├── moxfield-export-2.csv
│   ├── scryfall/
│   │   ├── card-exact.json
│   │   └── card-fuzzy.json
│   └── archidekt/
│       ├── deck-detail.json
│       └── search-results.json
├── unit/
│   ├── csvParse.test.js
│   ├── collectionMerge.test.js
│   ├── scryfallClient.test.js
│   ├── archidektClient.test.js
│   ├── commanders.test.js
│   ├── score.test.js
│   └── rank.test.js
└── integration/
    ├── upload.test.js
    ├── scan.test.js
    └── cache.test.js
```
