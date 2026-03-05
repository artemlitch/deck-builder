# Deck Builder — Design Document

## Overview

A local web app that lets you upload your MTG collection (Moxfield CSV export), automatically finds EDH/Commander decks on Archidekt that you can almost build, and ranks them by match percentage.

## Stack

- **Server:** Node.js + Express
- **Frontend:** Vanilla HTML/CSS/JS (single page, no framework)
- **Storage:** JSON files on disk (`data/` directory)
- **External APIs:** Scryfall (card resolution), Archidekt (deck search)

## Architecture

```
Browser (vanilla HTML/JS)
  | HTTP
Node.js Express server (port 3000)
  |- POST /api/collection/upload  (CSV upload + merge)
  |- GET  /api/collection         (view current collection)
  |- POST /api/scan               (trigger deck discovery)
  |- GET  /api/scan/status        (poll scan progress)
  |- GET  /api/results            (get scored decks)
  |
Local JSON files (data/)
  |- collection.json              (oracle_id -> {name, qty, type_line, color_identity})
  |- cache/scryfall.json          (card name -> oracle_id + metadata)
  |- cache/archidekt.json         (commander name -> decks, 24h TTL)
  |
External APIs
  |- Scryfall: card name resolution
  |- Archidekt: deck search by commander
```

## Data Flow: Upload

1. User uploads Moxfield CSV via file input
2. Server parses CSV with `csv-parse`
3. Extracts rows: `{ name, qty }`
4. For each card name, resolves to `oracle_id` via Scryfall:
   - Check `data/cache/scryfall.json` first
   - If miss: `GET https://api.scryfall.com/cards/named?exact={name}`
   - If exact fails: retry with `?fuzzy={name}`
   - Cache the result
   - Rate limit: 100ms between Scryfall calls
5. Merge into `collection.json`:
   - Key: `oracle_id`
   - If exists: update quantity to new value
   - If new: add entry
   - Store metadata: `name`, `type_line`, `color_identity`
6. Return `{ totalCards, newCards, updatedCards }` to client

## Data Flow: Scan

1. User clicks "Find Decks"
2. Server reads `collection.json`
3. Identifies commanders: cards where `type_line` contains "Legendary Creature"
4. For each commander (concurrency cap: 2-3):
   - Check Archidekt cache (24h TTL)
   - If miss: `GET https://archidekt.com/api/decks/cards/?commanders={name}&formats=edh&pageSize=50`
   - Paginate up to ~100 decks per commander
   - For each deck: `GET https://archidekt.com/api/decks/{id}/` for full card list
   - Resolve card names to oracle_ids (Scryfall, cached)
   - Cache results
5. Score each deck:
   - For each card: `matched = min(owned_qty, deck_qty)`
   - `total = sum(all deck card quantities)`
   - `ownedCount = sum(matched)`
   - `pct = ownedCount / total`
   - `missing = cards where deck_qty > owned_qty`
   - Ignore basic lands
6. Filter: `pct >= 0.80`
7. Sort: `pct desc`, then `missingTotal asc`
8. Store results, mark scan complete

## Scan Status

`GET /api/scan/status` returns per-commander progress:

```json
{
  "status": "scanning",
  "commanders": [
    { "name": "Atraxa, Praetors' Voice", "imageUrl": "...", "status": "complete", "decksFound": 47 },
    { "name": "Muldrotha, the Gravetide", "imageUrl": "...", "status": "searching", "decksFound": 23 },
    { "name": "Korvold, Fae-Cursed King", "imageUrl": "...", "status": "waiting", "decksFound": 0 }
  ]
}
```

## UI

Single page, three sections:

### Upload Section (top)
- File input + "Upload" button
- Success message: "X cards loaded (Y new, Z updated)"

### Scan Section (middle)
- "Find Decks" button (disabled until collection exists)
- Commander progress table during scan:
  - Small card image (Scryfall `image_uris.small`)
  - Commander name
  - Status: Waiting / Searching / Scoring / Complete
  - Deck count

### Results Section (bottom)
- Table: Deck Name | Commander (image + name) | Match % | Missing Cards | Total Cards
- Sorted by match % descending
- Click row to expand: shows missing cards list (name + quantity needed)

## Storage Schema

### collection.json
```json
{
  "oracle_id_1": { "name": "Lightning Bolt", "qty": 4, "type_line": "Instant", "color_identity": ["R"] },
  "oracle_id_2": { "name": "Atraxa, Praetors' Voice", "qty": 1, "type_line": "Legendary Creature — Phyrexian Angel Horror", "color_identity": ["W","U","B","G"] }
}
```

### cache/scryfall.json
```json
{
  "Lightning Bolt": { "oracle_id": "...", "name": "Lightning Bolt", "type_line": "Instant", "color_identity": ["R"], "image_small": "https://...", "cached_at": 1709654400000 }
}
```

### cache/archidekt.json
```json
{
  "Atraxa, Praetors' Voice": { "decks": [...], "cached_at": 1709654400000 }
}
```

## Edge Cases

- **Basic lands:** Ignored in scoring (Plains, Island, Swamp, Mountain, Forest)
- **Split/MDFC cards:** Scryfall fuzzy search handles "Fire // Ice" style names
- **Tokens:** Ignored
- **Commander missing from collection:** Still scored, not special-cased
- **Archidekt API errors:** Log and skip that commander, continue with others
- **Scryfall rate limits:** 100ms delay between calls, retry on 429
