## Goal

Given **your collection** (cards + quantities) and a source of **decklists**, compute a **“buildability score”** per deck, then surface the best matches (e.g., “I own 92/100 mainboard cards; missing list; estimated cost of missing”).

---

## Data model

### Normalization key

Use **Scryfall `oracle_id`** as the canonical identity for “a card concept,” ignoring set/printing. This avoids issues with different editions.

### Types

* `OwnedCard { oracleId: string; qty: number }`
* `DeckCard { oracleId: string; qty: number }`
* `Deck { id: string; name: string; format: 'edh'|'modern'|...; main: DeckCard[]; side?: DeckCard[]; commander?: DeckCard[]; sourceUrl?: string }`
* `DeckMatch { deckId; ownedCount; totalCount; pct; missing: {oracleId; qtyMissing}[]; extraOwnedNotUsed?: ... }`

---

## Pipeline outline

### 1) Ingest your collection CSV

Support common exports (ManaBox, Delver Lens, Moxfield, etc.). Expect noise:

* different column names
* set codes
* foil tags
* multi-faced names

Implementation steps:

1. Parse CSV (e.g., `csv-parse`).
2. Extract a `name` and `qty` per row.
3. Normalize names (trim, remove “(Showcase)”, “*F*”, etc.).
4. Resolve each name to a **Scryfall card** and store `oracle_id`.

**Output:** `Map<oracleId, qtyOwned>`

**Practical caching:** a local sqlite/kv cache so you don’t hammer Scryfall repeatedly.

---

### 2) Fetch candidate decklists

You need a deck corpus. Options:

* **Moxfield public API (unofficial/limited)**: not ideal.
* **EDHREC**: doesn’t give you raw decklists cleanly; more scraping/derivation.
* **Archidekt**: similar.
* **“Decklist dataset” approach**: easiest—start with a set of deck URLs you care about, or a dataset you download once (mtgjson, etc.).

A realistic approach you can code:

* Provide a list of deck URLs (Moxfield/Archidekt) and write importers for each.
* OR build a “deck crawler” for a single site you like (more work, more brittle).

**Output:** array of `Deck` with card *names* and quantities (at first).

---

### 3) Normalize decklists to oracle_id

For each `Deck`:

1. For each card name in the deck:
2. Resolve to Scryfall `oracle_id` (same resolver + cache).
3. Aggregate duplicates (some lists repeat lines).

**Output:** `Deck` objects with oracle-id based `DeckCard`s.

---

### 4) Compute match scores

For each deck:

* `total = sum(qty in main + commander + side?)`
* `ownedUsed = sum(min(owned[oracleId], deckQty))`
* `missing = deckQty - min(owned, deckQty)` (only if >0)

Metrics:

* `pct = ownedUsed / total`
* `missingUnique = count(missing lines)`
* `missingTotal = sum(missingQty)`
* Optional: `ownedExact = pct == 1`

Store `DeckMatch`.

---

### 5) Rank + filter

Sort by:

1. `pct desc`
2. `missingTotal asc`
3. `missingUnique asc`
4. tie-breaker: deck popularity/likes if available

Filter examples:

* `pct >= 0.85`
* `missingTotal <= 10`
* format == “edh”

---

### 6) Enrich missing list (optional but useful)

For each missing `oracle_id`:

* fetch Scryfall card data once (name, type, colors, image, prices)
* compute **estimated missing cost**:

  * use `prices.usd` or `prices.usd_foil` (approx)
  * or integrate a vendor API later

---

### 7) Output / UI

Start simple:

* CLI output + JSON export:

  * top N decks
  * per deck: pct, missing list, cost estimate
* Optional: small web UI (Next.js) later.

---

## Key technical pieces (Node/TS)

### Scryfall resolver + cache

You need:

* `resolveNameToOracleId(name): Promise<string>`
* `resolveOracleIdsToCards(oracleIds): Promise<CardInfo[]>`

Use:

* `GET https://api.scryfall.com/cards/named?exact=...`
* fallback:

  * `named?fuzzy=...` if exact fails
  * handle split cards / MDFC naming weirdness

Cache:

* `name -> oracle_id`
* `oracle_id -> card info`
  Use sqlite (`better-sqlite3`) or a simple json kv store.

Rate-limiting:

* Scryfall is generous but don’t spam. Add a concurrency cap (e.g., `p-limit`).

---

## Handling MTG edge cases (do these early)

* **Basic lands**: decks may include 30–40. If you have bulk basics but not logged, you might want an option:

  * treat basics as “infinite owned” OR ignore basics in scoring.
* **Commander rules**:

  * EDH decks are 100 cards (commander included).
  * If commander missing, you may want to downrank heavily.
* **Reprints/sets**:

  * `oracle_id` solves “same card different printing.”
* **Tokens**:

  * ignore.
* **Sideboards**:

  * for EDH usually none; for Modern, include sideboard optionally.

---

## Suggested repo structure

* `src/ingest/collectionCsv.ts`
* `src/ingest/deckSources/moxfield.ts`
* `src/ingest/deckSources/archidekt.ts`
* `src/scryfall/client.ts`
* `src/scryfall/cache.ts`
* `src/match/score.ts`
* `src/match/rank.ts`
* `src/cli.ts`

---

## Minimal MVP sequence (fastest path)

1. Collection CSV → `Map<oracleId, qty>`
2. Import decklists from **a local folder of `.txt` decklists** (one per deck) → `Deck[]`
3. Normalize via Scryfall
4. Score + print top 20

Once that works, add URL importers.

---

## CLI behavior (example)

`node dist/cli.js --collection collection.csv --decks ./decks --format edh --minPct 0.85 --ignoreBasics`

Output:

* Deck name + pct
* Missing total + estimated cost
* Missing list

---

