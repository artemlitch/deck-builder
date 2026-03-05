# Deck Builder Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a local web app where you upload your MTG collection CSV, and it automatically finds EDH decks on Archidekt that you can almost build (≥80% match).

**Architecture:** Express server with JSON file storage. Upload pipeline parses Moxfield CSV, resolves card names via Scryfall API, merges into collection. Scan pipeline detects legendary creatures in collection, searches Archidekt for EDH decks per commander, scores each deck against owned cards, and returns ranked results. Vanilla HTML/JS frontend.

**Tech Stack:** Node.js, Express, csv-parse, node built-in test runner, vanilla HTML/CSS/JS

**Reference docs:**
- Design: `docs/plans/2026-03-05-deck-builder-design.md`
- Testing: `testing.md`
- Original spec: `start.md`

---

### CHECKPOINT 0: Test Data Verification (before any implementation)

**This checkpoint verifies the test CSV is valid and the card names will resolve on Scryfall. Run this before writing any code.**

**Step 1: Verify the test CSV exists and has expected row counts**

```bash
echo "Total rows (excl header):" && tail -n +2 test/fixtures/test.csv | wc -l
echo "Total card count (sum of quantities):" && tail -n +2 test/fixtures/test.csv | awk -F',' '{sum += $1} END {print sum}'
```

Expected:
- ~435 rows
- ~621 total cards (including quantities)
- If the file is missing or empty: the CSV was not created — go back and create it

**Step 2: Verify CSV format is parseable**

```bash
node -e "
const fs = require('fs');
const lines = fs.readFileSync('test/fixtures/test.csv', 'utf-8').split('\n');
const header = lines[0];
console.log('Header:', header);
if (!header.includes('Count') || !header.includes('Name')) {
  console.error('FAIL: CSV header missing Count or Name columns');
  process.exit(1);
}
// Check a few lines parse correctly (handle quoted fields with commas)
let errors = 0;
for (let i = 1; i < Math.min(20, lines.length); i++) {
  const line = lines[i].trim();
  if (!line) continue;
  // Simple check: first field should be a number
  const count = parseInt(line.split(',')[0], 10);
  if (isNaN(count) || count <= 0) {
    console.error('FAIL line', i+1, ': bad count in:', line.substring(0, 80));
    errors++;
  }
}
if (errors > 0) { process.exit(1); }
console.log('PASS: CSV format looks correct');
"
```

**Step 3: Spot-check that key card names resolve on Scryfall**

Test 3 cards from different sources — one TMNT commander, one TMNT Team-Up, one Foundations staple. Use WebFetch or curl to hit Scryfall's fuzzy endpoint.

Cards to test:
- `Leonardo, the Balance` (TMNT Commander — Legendary Creature)
- `Splinter, Aging Champion` (TMNT Team-Up — Legendary Creature)
- `Lyra Dawnbringer` (Foundations Starter — Legendary Creature)

For each card, verify Scryfall returns:
- A valid `oracle_id`
- A `type_line` containing "Legendary Creature"
- A non-null `image_uris.small`

If any card fails to resolve: the card name in the CSV may be wrong. Check Scryfall's search manually, find the correct name, and fix the CSV.

**Step 4: Count legendary creatures in the CSV**

```bash
echo "Cards that are likely legendary creatures (for commander detection):"
echo "These are the commanders the scan will search for on Archidekt."
echo "The CSV must contain at least 2-3 legendary creatures for a meaningful test."
```

The CSV should contain legendary creatures from all three sources:
- **TMNT Commander:** Leonardo, Donatello, Splinter, Raphael, Michelangelo (5 commanders)
- **TMNT Team-Up:** Various legendary creatures (Splinter Aging Champion, Leonardo Big Brother, etc.)
- **Foundations Starter:** Lyra Dawnbringer, Linden, Aurelia, Ayli, Halana and Alena, Ramos, Lathliss, Surrak, Fynn, etc.

The exact count depends on how Scryfall classifies each card. Expect at least 15+ legendary creatures total.

**Step 5: Verify the CSV contains enough EDH staples for deck matching**

The CSV should include common EDH cards that appear in many Archidekt decks:
- Sol Ring, Arcane Signet, Command Tower (present in nearly every EDH deck)
- Cultivate, Swiftfoot Boots, Blasphemous Act (common inclusions)
- Various dual lands, temples, guildgates (common mana bases)

These overlaps are what will produce ≥80% matches. If these cards are missing from the CSV, the scan will find 0 results.

```bash
grep -i "Sol Ring\|Arcane Signet\|Command Tower\|Cultivate\|Swiftfoot Boots" test/fixtures/test.csv
```

Expected: At least 5 matches (some appear twice from different sources — that's fine, the merge logic will handle it).

**Checkpoint 0 result: If all 5 steps pass, the test data is ready. Proceed to Task 1.**

---

### Task 1: Project scaffolding

**Files:**
- Create: `package.json`
- Create: `src/server.js`
- Create: `.gitignore`

**Step 1: Initialize project and install dependencies**

```bash
cd /Users/artemlitch/projects/deck_builder
npm init -y
npm install express csv-parse multer
```

**Step 2: Create .gitignore**

```
node_modules/
data/
```

**Step 3: Create minimal server that starts and serves a hello page**

Create `src/server.js`:

```js
const express = require('express');
const path = require('path');

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

module.exports = app;
```

Create `public/index.html`:

```html
<!DOCTYPE html>
<html><head><title>Deck Builder</title></head>
<body><h1>Deck Builder</h1><p>Server is running.</p></body>
</html>
```

**Step 4: Verify server starts**

```bash
node src/server.js &
curl http://localhost:3000/api/health
# Expected: {"status":"ok"}
kill %1
```

**Step 5: Commit**

```bash
git add package.json package-lock.json src/server.js public/index.html .gitignore
git commit -m "feat: project scaffolding with Express server"
```

---

### Task 2: JSON file store utility

**Files:**
- Create: `src/store.js`
- Create: `test/unit/store.test.js`

**Step 1: Write the failing test**

Create `test/unit/store.test.js`:

```js
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { readJson, writeJson } = require('../../src/store.js');

const TEST_DIR = path.join(__dirname, '..', 'tmp');
const TEST_FILE = path.join(TEST_DIR, 'test.json');

describe('store', () => {
  beforeEach(() => {
    fs.mkdirSync(TEST_DIR, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  });

  it('returns default value when file does not exist', async () => {
    const result = await readJson(TEST_FILE, { fallback: 'yes' });
    assert.deepStrictEqual(result, { fallback: 'yes' });
  });

  it('reads a previously written JSON file', async () => {
    const data = { oracle_id_1: { name: 'Sol Ring', qty: 2 } };
    await writeJson(TEST_FILE, data);
    const result = await readJson(TEST_FILE, {});
    assert.deepStrictEqual(result, data);
  });

  it('creates parent directories if they do not exist', async () => {
    const nested = path.join(TEST_DIR, 'a', 'b', 'file.json');
    await writeJson(nested, { x: 1 });
    const result = await readJson(nested, {});
    assert.deepStrictEqual(result, { x: 1 });
  });
});
```

**Step 2: Run test to verify it fails**

```bash
node --test test/unit/store.test.js
# Expected: FAIL — cannot find module '../../src/store.js'
```

**Step 3: Write minimal implementation**

Create `src/store.js`:

```js
const fs = require('fs/promises');
const path = require('path');

async function readJson(filePath, defaultValue) {
  try {
    const data = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    if (err.code === 'ENOENT') return defaultValue;
    throw err;
  }
}

async function writeJson(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

module.exports = { readJson, writeJson };
```

**Step 4: Run test to verify it passes**

```bash
node --test test/unit/store.test.js
# Expected: 3 tests passing
```

**Step 5: Commit**

```bash
git add src/store.js test/unit/store.test.js
git commit -m "feat: JSON file store utility with read/write"
```

---

### Task 3: Scryfall client with cache

**Files:**
- Create: `src/scryfall.js`
- Create: `test/unit/scryfall.test.js`
- Create: `test/fixtures/scryfall/sol-ring-exact.json`
- Create: `test/fixtures/scryfall/fuzzy-lightning.json`

**Step 1: Create test fixtures**

Save realistic Scryfall API response snippets. Create `test/fixtures/scryfall/sol-ring-exact.json`:

```json
{
  "object": "card",
  "oracle_id": "9b4e3b3f-e243-4f1e-bffa-7230f2f5cdb4",
  "name": "Sol Ring",
  "type_line": "Artifact",
  "color_identity": [],
  "image_uris": {
    "small": "https://cards.scryfall.io/small/front/8/a/8a2a7c35-a3c5-4a1f-9e2e-6f1f8a37063e.jpg"
  }
}
```

Create `test/fixtures/scryfall/fuzzy-lightning.json`:

```json
{
  "object": "card",
  "oracle_id": "b7ee1882-d1d4-4f16-b22e-4e9e2a7e391b",
  "name": "Lightning Bolt",
  "type_line": "Instant",
  "color_identity": ["R"],
  "image_uris": {
    "small": "https://cards.scryfall.io/small/front/f/2/f29ba16f-c8fb-42fe-aabf-87089cb214a7.jpg"
  }
}
```

**Step 2: Write the failing test**

Create `test/unit/scryfall.test.js`:

```js
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createScryfallClient } = require('../../src/scryfall.js');

const solRingResponse = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'scryfall', 'sol-ring-exact.json'), 'utf-8')
);
const lightningBoltResponse = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'scryfall', 'fuzzy-lightning.json'), 'utf-8')
);

describe('scryfall client', () => {
  it('resolves a card name via exact match', async () => {
    const fetchCalls = [];
    const mockFetch = async (url) => {
      fetchCalls.push(url);
      if (url.includes('exact=Sol+Ring')) {
        return { ok: true, json: async () => solRingResponse };
      }
      return { ok: false, status: 404 };
    };

    const client = createScryfallClient({ fetchFn: mockFetch, cacheDir: null });
    const result = await client.resolveCard('Sol Ring');

    assert.strictEqual(result.oracle_id, '9b4e3b3f-e243-4f1e-bffa-7230f2f5cdb4');
    assert.strictEqual(result.name, 'Sol Ring');
    assert.strictEqual(result.type_line, 'Artifact');
    assert.strictEqual(fetchCalls.length, 1);
  });

  it('falls back to fuzzy search when exact fails', async () => {
    const fetchCalls = [];
    const mockFetch = async (url) => {
      fetchCalls.push(url);
      if (url.includes('exact=')) {
        return { ok: false, status: 404 };
      }
      if (url.includes('fuzzy=')) {
        return { ok: true, json: async () => lightningBoltResponse };
      }
      return { ok: false, status: 404 };
    };

    const client = createScryfallClient({ fetchFn: mockFetch, cacheDir: null });
    const result = await client.resolveCard('Lightning Blt');

    assert.strictEqual(result.oracle_id, 'b7ee1882-d1d4-4f16-b22e-4e9e2a7e391b');
    assert.strictEqual(result.name, 'Lightning Bolt');
    assert.strictEqual(fetchCalls.length, 2);
  });

  it('uses cache on second call for same card', async () => {
    let callCount = 0;
    const mockFetch = async (url) => {
      callCount++;
      return { ok: true, json: async () => solRingResponse };
    };

    const client = createScryfallClient({ fetchFn: mockFetch, cacheDir: null });
    await client.resolveCard('Sol Ring');
    await client.resolveCard('Sol Ring');

    assert.strictEqual(callCount, 1);
  });
});
```

**Step 3: Run test to verify it fails**

```bash
node --test test/unit/scryfall.test.js
# Expected: FAIL — cannot find module '../../src/scryfall.js'
```

**Step 4: Write minimal implementation**

Create `src/scryfall.js`:

```js
const { readJson, writeJson } = require('./store.js');
const path = require('path');

function createScryfallClient({ fetchFn, cacheDir }) {
  const memoryCache = new Map();
  const RATE_LIMIT_MS = 100;
  let lastCall = 0;

  async function rateLimit() {
    const now = Date.now();
    const wait = RATE_LIMIT_MS - (now - lastCall);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCall = Date.now();
  }

  async function loadDiskCache() {
    if (!cacheDir) return {};
    return readJson(path.join(cacheDir, 'scryfall.json'), {});
  }

  async function saveDiskCache(cache) {
    if (!cacheDir) return;
    await writeJson(path.join(cacheDir, 'scryfall.json'), cache);
  }

  async function resolveCard(name) {
    const normalizedName = name.trim();

    if (memoryCache.has(normalizedName)) {
      return memoryCache.get(normalizedName);
    }

    const diskCache = await loadDiskCache();
    if (diskCache[normalizedName]) {
      const cached = diskCache[normalizedName];
      memoryCache.set(normalizedName, cached);
      return cached;
    }

    await rateLimit();
    const _fetch = fetchFn || fetch;
    const exactUrl = `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(normalizedName)}`;
    let resp = await _fetch(exactUrl);

    if (!resp.ok) {
      await rateLimit();
      const fuzzyUrl = `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(normalizedName)}`;
      resp = await _fetch(fuzzyUrl);
    }

    if (!resp.ok) {
      return null;
    }

    const card = await resp.json();
    const result = {
      oracle_id: card.oracle_id,
      name: card.name,
      type_line: card.type_line,
      color_identity: card.color_identity,
      image_small: card.image_uris?.small || null,
    };

    memoryCache.set(normalizedName, result);
    diskCache[normalizedName] = result;
    await saveDiskCache(diskCache);

    return result;
  }

  return { resolveCard };
}

module.exports = { createScryfallClient };
```

**Step 5: Run test to verify it passes**

```bash
node --test test/unit/scryfall.test.js
# Expected: 3 tests passing
```

**Step 6: Commit**

```bash
git add src/scryfall.js test/unit/scryfall.test.js test/fixtures/scryfall/
git commit -m "feat: Scryfall client with exact/fuzzy resolution and caching"
```

---

### Task 4: CSV parser for Moxfield exports

**Files:**
- Create: `src/csvParser.js`
- Create: `test/unit/csvParser.test.js`
- Create: `test/fixtures/moxfield-export.csv`

**Step 1: Create test fixture**

Create `test/fixtures/moxfield-export.csv` — a realistic Moxfield CSV export:

```csv
Count,Tradelist Count,Name,Edition,Condition,Language,Foil,Tags,Last Modified,Collector Number,Alter,Proxy,Purchase Price
1,,Sol Ring,Commander Masters,Near Mint,English,,,"2024-01-15 10:30:00",274,false,false,
3,,Lightning Bolt,Double Masters,Near Mint,English,,,"2024-01-15 10:30:00",117,false,false,
1,,Atraxa Praetors' Voice,Commander Masters,Near Mint,English,,,"2024-01-15 10:30:00",2,false,false,
2,,Swords to Plowshares,Commander Masters,Near Mint,English,foil,,"2024-01-15 10:30:00",56,false,false,
1,,"Fire // Ice",Ultimate Masters,Near Mint,English,,,"2024-01-15 10:30:00",225,false,false,
```

**Step 2: Write the failing test**

Create `test/unit/csvParser.test.js`:

```js
const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { parseMoxfieldCsv } = require('../../src/csvParser.js');

const FIXTURE_PATH = path.join(__dirname, '..', 'fixtures', 'moxfield-export.csv');

describe('csvParser', () => {
  it('parses a Moxfield CSV into card name/qty pairs', async () => {
    const cards = await parseMoxfieldCsv(FIXTURE_PATH);

    assert.strictEqual(cards.length, 5);
    assert.deepStrictEqual(cards[0], { name: 'Sol Ring', qty: 1 });
    assert.deepStrictEqual(cards[1], { name: 'Lightning Bolt', qty: 3 });
  });

  it('handles card names with special characters', async () => {
    const cards = await parseMoxfieldCsv(FIXTURE_PATH);

    const atraxa = cards.find(c => c.name.includes('Atraxa'));
    assert.ok(atraxa, 'Should find Atraxa');
    assert.strictEqual(atraxa.qty, 1);
  });

  it('handles split card names with //', async () => {
    const cards = await parseMoxfieldCsv(FIXTURE_PATH);

    const fireIce = cards.find(c => c.name.includes('Fire'));
    assert.ok(fireIce, 'Should find Fire // Ice');
    assert.strictEqual(fireIce.qty, 1);
  });

  it('skips rows with qty of 0 or missing name', async () => {
    const cards = await parseMoxfieldCsv(FIXTURE_PATH);
    const invalid = cards.find(c => !c.name || c.qty <= 0);
    assert.strictEqual(invalid, undefined);
  });
});
```

**Step 3: Run test to verify it fails**

```bash
node --test test/unit/csvParser.test.js
# Expected: FAIL — cannot find module
```

**Step 4: Write minimal implementation**

Create `src/csvParser.js`:

```js
const fs = require('fs');
const { parse } = require('csv-parse');

function parseMoxfieldCsv(filePath) {
  return new Promise((resolve, reject) => {
    const cards = [];
    const parser = parse({
      columns: true,
      skip_empty_lines: true,
      trim: true,
    });

    parser.on('readable', () => {
      let record;
      while ((record = parser.read()) !== null) {
        const name = (record['Name'] || '').trim();
        const qty = parseInt(record['Count'] || '0', 10);
        if (name && qty > 0) {
          cards.push({ name, qty });
        }
      }
    });

    parser.on('error', reject);
    parser.on('end', () => resolve(cards));

    fs.createReadStream(filePath).pipe(parser);
  });
}

module.exports = { parseMoxfieldCsv };
```

**Step 5: Run test to verify it passes**

```bash
node --test test/unit/csvParser.test.js
# Expected: 4 tests passing
```

**Step 6: Commit**

```bash
git add src/csvParser.js test/unit/csvParser.test.js test/fixtures/moxfield-export.csv
git commit -m "feat: Moxfield CSV parser"
```

---

### Task 5: Collection store with merge logic

**Files:**
- Create: `src/collection.js`
- Create: `test/unit/collection.test.js`

**Step 1: Write the failing test**

Create `test/unit/collection.test.js`:

```js
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { mergeCollection, loadCollection } = require('../../src/collection.js');

const TEST_DIR = path.join(__dirname, '..', 'tmp');
const COLLECTION_PATH = path.join(TEST_DIR, 'collection.json');

describe('collection store', () => {
  beforeEach(() => {
    fs.mkdirSync(TEST_DIR, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  });

  it('creates a new collection from resolved cards', async () => {
    const resolved = [
      { oracle_id: 'aaa', name: 'Sol Ring', qty: 2, type_line: 'Artifact', color_identity: [], image_small: null },
      { oracle_id: 'bbb', name: 'Lightning Bolt', qty: 3, type_line: 'Instant', color_identity: ['R'], image_small: null },
    ];

    const stats = await mergeCollection(COLLECTION_PATH, resolved);
    assert.strictEqual(stats.totalCards, 2);
    assert.strictEqual(stats.newCards, 2);
    assert.strictEqual(stats.updatedCards, 0);

    const collection = await loadCollection(COLLECTION_PATH);
    assert.strictEqual(collection['aaa'].qty, 2);
    assert.strictEqual(collection['bbb'].qty, 3);
  });

  it('merges: updates existing qty, adds new cards', async () => {
    const first = [
      { oracle_id: 'aaa', name: 'Sol Ring', qty: 2, type_line: 'Artifact', color_identity: [], image_small: null },
    ];
    await mergeCollection(COLLECTION_PATH, first);

    const second = [
      { oracle_id: 'aaa', name: 'Sol Ring', qty: 4, type_line: 'Artifact', color_identity: [], image_small: null },
      { oracle_id: 'ccc', name: 'Mana Crypt', qty: 1, type_line: 'Artifact', color_identity: [], image_small: null },
    ];
    const stats = await mergeCollection(COLLECTION_PATH, second);

    assert.strictEqual(stats.totalCards, 2);
    assert.strictEqual(stats.newCards, 1);
    assert.strictEqual(stats.updatedCards, 1);

    const collection = await loadCollection(COLLECTION_PATH);
    assert.strictEqual(collection['aaa'].qty, 4);
    assert.strictEqual(collection['ccc'].qty, 1);
  });

  it('does not wipe existing cards when uploading a disjoint set', async () => {
    const first = [
      { oracle_id: 'aaa', name: 'Sol Ring', qty: 2, type_line: 'Artifact', color_identity: [], image_small: null },
    ];
    await mergeCollection(COLLECTION_PATH, first);

    const second = [
      { oracle_id: 'bbb', name: 'Lightning Bolt', qty: 1, type_line: 'Instant', color_identity: ['R'], image_small: null },
    ];
    await mergeCollection(COLLECTION_PATH, second);

    const collection = await loadCollection(COLLECTION_PATH);
    assert.strictEqual(collection['aaa'].qty, 2);
    assert.strictEqual(collection['bbb'].qty, 1);
  });
});
```

**Step 2: Run test to verify it fails**

```bash
node --test test/unit/collection.test.js
# Expected: FAIL — cannot find module
```

**Step 3: Write minimal implementation**

Create `src/collection.js`:

```js
const { readJson, writeJson } = require('./store.js');

async function loadCollection(filePath) {
  return readJson(filePath, {});
}

async function mergeCollection(filePath, resolvedCards) {
  const existing = await loadCollection(filePath);
  let newCards = 0;
  let updatedCards = 0;

  for (const card of resolvedCards) {
    if (existing[card.oracle_id]) {
      if (existing[card.oracle_id].qty !== card.qty) {
        updatedCards++;
      }
      existing[card.oracle_id].qty = card.qty;
      existing[card.oracle_id].name = card.name;
      existing[card.oracle_id].type_line = card.type_line;
      existing[card.oracle_id].color_identity = card.color_identity;
      existing[card.oracle_id].image_small = card.image_small;
    } else {
      newCards++;
      existing[card.oracle_id] = {
        name: card.name,
        qty: card.qty,
        type_line: card.type_line,
        color_identity: card.color_identity,
        image_small: card.image_small,
      };
    }
  }

  await writeJson(filePath, existing);

  return {
    totalCards: resolvedCards.length,
    newCards,
    updatedCards,
  };
}

module.exports = { loadCollection, mergeCollection };
```

**Step 4: Run test to verify it passes**

```bash
node --test test/unit/collection.test.js
# Expected: 3 tests passing
```

**Step 5: Commit**

```bash
git add src/collection.js test/unit/collection.test.js
git commit -m "feat: collection store with merge logic"
```

---

### CHECKPOINT A: Foundation Verification (after Tasks 1-5)

**This checkpoint is mandatory. Do not proceed to Task 6 until every step below passes. On ANY failure: stop, fix the code, and re-run this entire checkpoint from step 1.**

**Step 1: Verify all files exist**

```bash
ls -la src/server.js src/store.js src/scryfall.js src/csvParser.js src/collection.js public/index.html
```

Expected: All 6 files listed with non-zero size. If any file is missing, a task was skipped — go back and complete it.

**Step 2: Run all unit tests**

```bash
node --test test/unit/store.test.js test/unit/scryfall.test.js test/unit/csvParser.test.js test/unit/collection.test.js
```

Expected output: All tests pass (0 failures). Count the passing tests — expect at least:
- store: 3 tests
- scryfall: 3 tests
- csvParser: 4 tests
- collection: 3 tests
- **Total: ≥13 passing, 0 failing**

If any test fails: read the error, fix, re-run this entire checkpoint from step 1.

**Step 3: Start the server and verify health endpoint**

```bash
node src/server.js &
SERVER_PID=$!
sleep 1
curl -s http://localhost:3000/api/health
```

Expected: `{"status":"ok"}`

If the server fails to start: read the error output, fix `src/server.js`, kill the process, re-run from step 1.

**Step 4: Verify the static page is served**

Use `mcp__chrome-devtools__navigate_page` to open `http://localhost:3000`.
Use `mcp__chrome-devtools__take_screenshot` to capture the page.

Expected: A page loads with the heading "Deck Builder" visible. If blank or error, check `mcp__chrome-devtools__list_console_messages` and server stderr.

**Step 5: Verify CSV parsing works end-to-end in isolation**

```bash
node -e "
const { parseMoxfieldCsv } = require('./src/csvParser.js');
parseMoxfieldCsv('./test/fixtures/moxfield-export.csv').then(cards => {
  console.log('Cards parsed:', cards.length);
  console.log('First card:', JSON.stringify(cards[0]));
  if (cards.length < 3) { console.error('FAIL: expected at least 3 cards'); process.exit(1); }
  if (!cards[0].name || !cards[0].qty) { console.error('FAIL: card missing name or qty'); process.exit(1); }
  console.log('PASS');
});
"
```

Expected: `PASS` with cards parsed showing name and qty.

**Step 6: Verify Scryfall client resolves a real card (live API call)**

```bash
node -e "
const { createScryfallClient } = require('./src/scryfall.js');
const client = createScryfallClient({ fetchFn: null, cacheDir: null });
client.resolveCard('Sol Ring').then(card => {
  console.log('Resolved:', JSON.stringify(card));
  if (!card.oracle_id) { console.error('FAIL: no oracle_id'); process.exit(1); }
  if (card.name !== 'Sol Ring') { console.error('FAIL: wrong name'); process.exit(1); }
  if (card.type_line !== 'Artifact') { console.error('FAIL: wrong type_line'); process.exit(1); }
  console.log('PASS');
});
"
```

Expected: `PASS` with a valid Scryfall card object including oracle_id, name, type_line.

**Step 7: Verify collection merge works end-to-end in isolation**

```bash
node -e "
const fs = require('fs');
const path = require('path');
const { mergeCollection, loadCollection } = require('./src/collection.js');
const testPath = '/tmp/deck_builder_checkpoint_a.json';

async function run() {
  // Clean
  try { fs.unlinkSync(testPath); } catch {}

  // First merge
  const stats1 = await mergeCollection(testPath, [
    { oracle_id: 'aaa', name: 'Sol Ring', qty: 2, type_line: 'Artifact', color_identity: [], image_small: null },
  ]);
  if (stats1.newCards !== 1) { console.error('FAIL: expected 1 new card, got', stats1.newCards); process.exit(1); }

  // Second merge — update existing + add new
  const stats2 = await mergeCollection(testPath, [
    { oracle_id: 'aaa', name: 'Sol Ring', qty: 4, type_line: 'Artifact', color_identity: [], image_small: null },
    { oracle_id: 'bbb', name: 'Mana Crypt', qty: 1, type_line: 'Artifact', color_identity: [], image_small: null },
  ]);
  if (stats2.updatedCards !== 1) { console.error('FAIL: expected 1 updated, got', stats2.updatedCards); process.exit(1); }
  if (stats2.newCards !== 1) { console.error('FAIL: expected 1 new, got', stats2.newCards); process.exit(1); }

  // Verify final state
  const collection = await loadCollection(testPath);
  if (collection['aaa'].qty !== 4) { console.error('FAIL: Sol Ring qty should be 4, got', collection['aaa'].qty); process.exit(1); }
  if (collection['bbb'].qty !== 1) { console.error('FAIL: Mana Crypt qty should be 1'); process.exit(1); }

  // Verify old card still exists after disjoint merge
  if (!collection['aaa']) { console.error('FAIL: Sol Ring was wiped'); process.exit(1); }

  // Clean up
  fs.unlinkSync(testPath);
  console.log('PASS');
}
run();
"
```

Expected: `PASS`

**Step 8: Cleanup**

```bash
kill $SERVER_PID 2>/dev/null
```

**Checkpoint A result: If all 8 steps pass, proceed to Task 6. If any step failed, you must have already fixed and re-run from step 1.**

---

### Task 6: Upload API endpoint

**Files:**
- Modify: `src/server.js`
- Create: `test/integration/upload.test.js`

**Step 1: Write the failing integration test**

Create `test/integration/upload.test.js`:

```js
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'tmp', 'data');
const COLLECTION_PATH = path.join(DATA_DIR, 'collection.json');
const CACHE_DIR = path.join(DATA_DIR, 'cache');

// We need to set env vars before requiring server
process.env.DATA_DIR = DATA_DIR;

describe('upload API', () => {
  let server;

  beforeEach((t) => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(path.join(__dirname, '..', 'tmp'), { recursive: true, force: true });
    if (server) server.close();
  });

  it('POST /api/collection/upload accepts a CSV and returns stats', async () => {
    const app = require('../../src/server.js');
    server = app.listen(0);
    const port = server.address().port;

    const csvPath = path.join(__dirname, '..', 'fixtures', 'moxfield-export.csv');
    const boundary = '----TestBoundary';
    const csvContent = fs.readFileSync(csvPath, 'utf-8');

    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="collection.csv"',
      'Content-Type: text/csv',
      '',
      csvContent,
      `--${boundary}--`,
    ].join('\r\n');

    const response = await fetch(`http://localhost:${port}/api/collection/upload`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body,
    });

    const result = await response.json();
    assert.strictEqual(response.status, 200);
    assert.ok(result.totalCards > 0);
    assert.ok(typeof result.newCards === 'number');
  });

  it('GET /api/collection returns stored cards', async () => {
    const app = require('../../src/server.js');
    server = app.listen(0);
    const port = server.address().port;

    // First upload
    const csvPath = path.join(__dirname, '..', 'fixtures', 'moxfield-export.csv');
    const boundary = '----TestBoundary';
    const csvContent = fs.readFileSync(csvPath, 'utf-8');
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="collection.csv"',
      'Content-Type: text/csv',
      '',
      csvContent,
      `--${boundary}--`,
    ].join('\r\n');

    await fetch(`http://localhost:${port}/api/collection/upload`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body,
    });

    // Then fetch
    const response = await fetch(`http://localhost:${port}/api/collection`);
    const collection = await response.json();

    assert.strictEqual(response.status, 200);
    assert.ok(Object.keys(collection).length > 0);
  });
});
```

**Step 2: Run test to verify it fails**

```bash
node --test test/integration/upload.test.js
# Expected: FAIL — upload route not defined
```

**Step 3: Add upload route to server**

Modify `src/server.js` to add upload and collection endpoints. The full updated file:

```js
const express = require('express');
const path = require('path');
const multer = require('multer');
const os = require('os');
const { parseMoxfieldCsvBuffer } = require('./csvParser.js');
const { createScryfallClient } = require('./scryfall.js');
const { mergeCollection, loadCollection } = require('./collection.js');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const COLLECTION_PATH = path.join(DATA_DIR, 'collection.json');
const CACHE_DIR = path.join(DATA_DIR, 'cache');

const upload = multer({ dest: os.tmpdir() });
const scryfall = createScryfallClient({ fetchFn: null, cacheDir: CACHE_DIR });

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.post('/api/collection/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const cards = await parseMoxfieldCsv(req.file.path);
    const resolved = [];

    for (const card of cards) {
      const scryfallData = await scryfall.resolveCard(card.name);
      if (scryfallData) {
        resolved.push({ ...scryfallData, qty: card.qty });
      }
    }

    const stats = await mergeCollection(COLLECTION_PATH, resolved);
    res.json(stats);
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/collection', async (req, res) => {
  try {
    const collection = await loadCollection(COLLECTION_PATH);
    res.json(collection);
  } catch (err) {
    console.error('Collection read error:', err);
    res.status(500).json({ error: err.message });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
```

**Note:** Also update `src/csvParser.js` to add a `parseMoxfieldCsv` that accepts a file path (already done) and ensure the import in server.js matches the export name. The server uses `parseMoxfieldCsv` from csvParser.js which already accepts a file path.

**Step 4: Run test to verify it passes**

```bash
node --test test/integration/upload.test.js
# Expected: 2 tests passing
```

Note: The integration test hits real Scryfall API for card resolution. This is acceptable for integration tests. If Scryfall is slow, the test may take 10-30s due to rate limiting with 5 cards.

**Step 5: Commit**

```bash
git add src/server.js test/integration/upload.test.js
git commit -m "feat: upload CSV endpoint with Scryfall resolution"
```

---

### Task 7: Commander detection

**Files:**
- Create: `src/commanders.js`
- Create: `test/unit/commanders.test.js`

**Step 1: Write the failing test**

Create `test/unit/commanders.test.js`:

```js
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { findCommanders } = require('../../src/commanders.js');

describe('findCommanders', () => {
  it('identifies legendary creatures', () => {
    const collection = {
      'aaa': { name: 'Atraxa, Praetors\' Voice', qty: 1, type_line: 'Legendary Creature — Phyrexian Angel Horror', color_identity: ['W','U','B','G'], image_small: 'https://img/atraxa.jpg' },
      'bbb': { name: 'Sol Ring', qty: 2, type_line: 'Artifact', color_identity: [], image_small: null },
      'ccc': { name: 'Muldrotha, the Gravetide', qty: 1, type_line: 'Legendary Creature — Elemental Avatar', color_identity: ['U','B','G'], image_small: 'https://img/muldrotha.jpg' },
      'ddd': { name: 'Birds of Paradise', qty: 4, type_line: 'Creature — Bird', color_identity: ['G'], image_small: null },
    };

    const commanders = findCommanders(collection);

    assert.strictEqual(commanders.length, 2);
    assert.ok(commanders.some(c => c.name === 'Atraxa, Praetors\' Voice'));
    assert.ok(commanders.some(c => c.name === 'Muldrotha, the Gravetide'));
  });

  it('returns empty array when no legendary creatures exist', () => {
    const collection = {
      'aaa': { name: 'Sol Ring', qty: 1, type_line: 'Artifact', color_identity: [], image_small: null },
    };

    const commanders = findCommanders(collection);
    assert.strictEqual(commanders.length, 0);
  });

  it('includes oracle_id and image in results', () => {
    const collection = {
      'aaa': { name: 'Atraxa, Praetors\' Voice', qty: 1, type_line: 'Legendary Creature — Phyrexian Angel Horror', color_identity: ['W','U','B','G'], image_small: 'https://img/atraxa.jpg' },
    };

    const commanders = findCommanders(collection);
    assert.strictEqual(commanders[0].oracle_id, 'aaa');
    assert.strictEqual(commanders[0].image_small, 'https://img/atraxa.jpg');
  });
});
```

**Step 2: Run test to verify it fails**

```bash
node --test test/unit/commanders.test.js
# Expected: FAIL — cannot find module
```

**Step 3: Write minimal implementation**

Create `src/commanders.js`:

```js
function findCommanders(collection) {
  const commanders = [];

  for (const [oracleId, card] of Object.entries(collection)) {
    if (card.type_line && card.type_line.includes('Legendary Creature')) {
      commanders.push({
        oracle_id: oracleId,
        name: card.name,
        type_line: card.type_line,
        color_identity: card.color_identity,
        image_small: card.image_small,
      });
    }
  }

  return commanders;
}

module.exports = { findCommanders };
```

**Step 4: Run test to verify it passes**

```bash
node --test test/unit/commanders.test.js
# Expected: 3 tests passing
```

**Step 5: Commit**

```bash
git add src/commanders.js test/unit/commanders.test.js
git commit -m "feat: commander detection from collection"
```

---

### Task 8: Archidekt client with cache

**Files:**
- Create: `src/archidekt.js`
- Create: `test/unit/archidekt.test.js`
- Create: `test/fixtures/archidekt/search-results.json`
- Create: `test/fixtures/archidekt/deck-detail.json`

**Step 1: Create test fixtures**

Create `test/fixtures/archidekt/search-results.json` — a simplified Archidekt search response:

```json
{
  "count": 2,
  "next": null,
  "results": [
    { "id": 12345, "name": "Atraxa Superfriends", "owner": { "username": "player1" } },
    { "id": 67890, "name": "Atraxa Infect", "owner": { "username": "player2" } }
  ]
}
```

Create `test/fixtures/archidekt/deck-detail.json` — a simplified deck detail:

```json
{
  "id": 12345,
  "name": "Atraxa Superfriends",
  "url": "https://archidekt.com/decks/12345",
  "categories": [
    {
      "name": "Commander",
      "includedInDeck": true
    },
    {
      "name": "Mainboard",
      "includedInDeck": true
    }
  ],
  "cards": [
    { "quantity": 1, "card": { "oracleCard": { "name": "Atraxa, Praetors' Voice" } }, "categories": ["Commander"] },
    { "quantity": 1, "card": { "oracleCard": { "name": "Sol Ring" } }, "categories": ["Mainboard"] },
    { "quantity": 1, "card": { "oracleCard": { "name": "Mana Crypt" } }, "categories": ["Mainboard"] },
    { "quantity": 1, "card": { "oracleCard": { "name": "Deepglow Skate" } }, "categories": ["Mainboard"] },
    { "quantity": 3, "card": { "oracleCard": { "name": "Island" } }, "categories": ["Mainboard"] }
  ]
}
```

**Step 2: Write the failing test**

Create `test/unit/archidekt.test.js`:

```js
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createArchidektClient } = require('../../src/archidekt.js');

const searchResults = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'archidekt', 'search-results.json'), 'utf-8')
);
const deckDetail = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'archidekt', 'deck-detail.json'), 'utf-8')
);

describe('archidekt client', () => {
  it('searches for decks by commander name', async () => {
    const mockFetch = async (url) => {
      if (url.includes('/api/decks/cards/')) {
        return { ok: true, json: async () => searchResults };
      }
      if (url.includes('/api/decks/12345/')) {
        return { ok: true, json: async () => deckDetail };
      }
      if (url.includes('/api/decks/67890/')) {
        return { ok: true, json: async () => ({ ...deckDetail, id: 67890, name: 'Atraxa Infect' }) };
      }
      return { ok: false, status: 404 };
    };

    const client = createArchidektClient({ fetchFn: mockFetch, cacheDir: null });
    const decks = await client.searchByCommander("Atraxa, Praetors' Voice");

    assert.strictEqual(decks.length, 2);
    assert.strictEqual(decks[0].name, 'Atraxa Superfriends');
    assert.ok(decks[0].cards.length > 0);
  });

  it('parses deck cards with names and quantities', async () => {
    const mockFetch = async (url) => {
      if (url.includes('/api/decks/cards/')) {
        return { ok: true, json: async () => ({ ...searchResults, results: [searchResults.results[0]] }) };
      }
      if (url.includes('/api/decks/12345/')) {
        return { ok: true, json: async () => deckDetail };
      }
      return { ok: false, status: 404 };
    };

    const client = createArchidektClient({ fetchFn: mockFetch, cacheDir: null });
    const decks = await client.searchByCommander("Atraxa, Praetors' Voice");

    const deck = decks[0];
    const solRing = deck.cards.find(c => c.name === 'Sol Ring');
    assert.ok(solRing);
    assert.strictEqual(solRing.qty, 1);
  });

  it('handles API errors gracefully', async () => {
    const mockFetch = async () => ({ ok: false, status: 500 });

    const client = createArchidektClient({ fetchFn: mockFetch, cacheDir: null });
    const decks = await client.searchByCommander('Nonexistent Commander');

    assert.deepStrictEqual(decks, []);
  });
});
```

**Step 3: Run test to verify it fails**

```bash
node --test test/unit/archidekt.test.js
# Expected: FAIL — cannot find module
```

**Step 4: Write minimal implementation**

Create `src/archidekt.js`:

```js
const { readJson, writeJson } = require('./store.js');
const path = require('path');

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function createArchidektClient({ fetchFn, cacheDir }) {
  const _fetch = fetchFn || fetch;

  async function loadCache() {
    if (!cacheDir) return {};
    return readJson(path.join(cacheDir, 'archidekt.json'), {});
  }

  async function saveCache(cache) {
    if (!cacheDir) return;
    await writeJson(path.join(cacheDir, 'archidekt.json'), cache);
  }

  async function searchByCommander(commanderName) {
    // Check cache
    const cache = await loadCache();
    const cached = cache[commanderName];
    if (cached && (Date.now() - cached.cached_at) < CACHE_TTL_MS) {
      return cached.decks;
    }

    // Search for decks with this commander
    const searchUrl = `https://archidekt.com/api/decks/cards/?commanders=${encodeURIComponent(commanderName)}&formats=3&orderBy=-createdAt&pageSize=50`;
    let searchResp;
    try {
      searchResp = await _fetch(searchUrl);
    } catch (err) {
      console.error(`Archidekt search failed for ${commanderName}:`, err.message);
      return [];
    }

    if (!searchResp.ok) return [];

    const searchData = await searchResp.json();
    const deckSummaries = searchData.results || [];

    // Fetch full deck details
    const decks = [];
    for (const summary of deckSummaries) {
      try {
        const detailUrl = `https://archidekt.com/api/decks/${summary.id}/`;
        const detailResp = await _fetch(detailUrl);
        if (!detailResp.ok) continue;

        const detail = await detailResp.json();
        const cards = (detail.cards || []).map(c => ({
          name: c.card?.oracleCard?.name || '',
          qty: c.quantity || 1,
          categories: c.categories || [],
        })).filter(c => c.name);

        decks.push({
          id: detail.id,
          name: detail.name,
          url: `https://archidekt.com/decks/${detail.id}`,
          cards,
        });
      } catch (err) {
        console.error(`Failed to fetch deck ${summary.id}:`, err.message);
      }
    }

    // Save to cache
    cache[commanderName] = { decks, cached_at: Date.now() };
    await saveCache(cache);

    return decks;
  }

  return { searchByCommander };
}

module.exports = { createArchidektClient };
```

**Step 5: Run test to verify it passes**

```bash
node --test test/unit/archidekt.test.js
# Expected: 3 tests passing
```

**Step 6: Commit**

```bash
git add src/archidekt.js test/unit/archidekt.test.js test/fixtures/archidekt/
git commit -m "feat: Archidekt client with search and caching"
```

---

### CHECKPOINT B: API Layer Verification (after Tasks 6-8)

**This checkpoint is mandatory. Do not proceed to Task 9 until every step below passes. On ANY failure: stop, fix the code, and re-run this entire checkpoint from step 1.**

**Step 1: Run all unit and integration tests**

```bash
node --test test/unit/*.test.js test/integration/*.test.js
```

Expected: All tests pass. Count — expect at least:
- Previous 13 unit tests still passing
- commanders: 3 tests
- archidekt: 3 tests
- integration/upload: 2 tests
- **Total: ≥21 passing, 0 failing**

If any test fails: fix, re-run this entire checkpoint from step 1.

**Step 2: Start the server**

```bash
node src/server.js &
SERVER_PID=$!
sleep 1
curl -s http://localhost:3000/api/health | node -e "
const chunks = []; process.stdin.on('data', c => chunks.push(c)); process.stdin.on('end', () => {
  const d = JSON.parse(chunks.join(''));
  if (d.status !== 'ok') { console.error('FAIL: health not ok'); process.exit(1); }
  console.log('PASS: server healthy');
});
"
```

**Step 3: Upload a CSV via the API and verify the response**

```bash
curl -s -X POST http://localhost:3000/api/collection/upload \
  -F "file=@test/fixtures/moxfield-export.csv" | node -e "
const chunks = []; process.stdin.on('data', c => chunks.push(c)); process.stdin.on('end', () => {
  const d = JSON.parse(chunks.join(''));
  console.log('Upload response:', JSON.stringify(d));
  if (typeof d.totalCards !== 'number' || d.totalCards === 0) { console.error('FAIL: totalCards is 0 or missing'); process.exit(1); }
  if (typeof d.newCards !== 'number') { console.error('FAIL: newCards missing'); process.exit(1); }
  console.log('PASS: upload returned valid stats');
});
"
```

Expected: `PASS` with totalCards > 0. This hits real Scryfall API so may take 5-30s due to rate limiting.

**Step 4: Verify collection is persisted and queryable**

```bash
curl -s http://localhost:3000/api/collection | node -e "
const chunks = []; process.stdin.on('data', c => chunks.push(c)); process.stdin.on('end', () => {
  const d = JSON.parse(chunks.join(''));
  const keys = Object.keys(d);
  console.log('Collection has', keys.length, 'cards');
  if (keys.length === 0) { console.error('FAIL: collection is empty'); process.exit(1); }

  // Find a card and verify structure
  const first = d[keys[0]];
  if (!first.name) { console.error('FAIL: card missing name'); process.exit(1); }
  if (typeof first.qty !== 'number') { console.error('FAIL: card missing qty'); process.exit(1); }
  if (!first.type_line) { console.error('FAIL: card missing type_line'); process.exit(1); }
  console.log('First card:', JSON.stringify(first));
  console.log('PASS: collection is persisted with correct structure');
});
"
```

**Step 5: Verify commander detection from the persisted collection**

```bash
node -e "
const { loadCollection } = require('./src/collection.js');
const { findCommanders } = require('./src/commanders.js');
const path = require('path');
const DATA_DIR = process.env.DATA_DIR || './data';

async function run() {
  const collection = await loadCollection(path.join(DATA_DIR, 'collection.json'));
  const commanders = findCommanders(collection);
  console.log('Found', commanders.length, 'commanders:');
  for (const c of commanders) {
    console.log(' -', c.name, '(type:', c.type_line, ')');
    if (!c.oracle_id) { console.error('FAIL: commander missing oracle_id'); process.exit(1); }
    if (!c.name) { console.error('FAIL: commander missing name'); process.exit(1); }
    if (!c.type_line.includes('Legendary Creature')) { console.error('FAIL: non-legendary detected as commander'); process.exit(1); }
  }
  if (commanders.length === 0) { console.error('FAIL: no commanders found — check if CSV has legendary creatures and type_line is stored'); process.exit(1); }
  console.log('PASS');
}
run();
"
```

Expected: At least 1 commander found from the test fixture CSV (the fixture has Atraxa). If 0 found, the type_line isn't being stored correctly during upload — fix the upload pipeline.

**Step 6: Verify Archidekt client can search for a commander (live API call)**

```bash
node -e "
const { createArchidektClient } = require('./src/archidekt.js');
const client = createArchidektClient({ fetchFn: null, cacheDir: null });

async function run() {
  console.log('Searching Archidekt for Atraxa decks...');
  const decks = await client.searchByCommander(\"Atraxa, Praetors' Voice\");
  console.log('Found', decks.length, 'decks');
  if (decks.length === 0) { console.error('FAIL: no decks returned — check Archidekt API URL and response parsing'); process.exit(1); }

  const deck = decks[0];
  console.log('First deck:', deck.name, '- cards:', deck.cards.length);
  if (!deck.name) { console.error('FAIL: deck missing name'); process.exit(1); }
  if (!deck.id) { console.error('FAIL: deck missing id'); process.exit(1); }
  if (deck.cards.length === 0) { console.error('FAIL: deck has no cards'); process.exit(1); }

  const card = deck.cards[0];
  if (!card.name) { console.error('FAIL: card missing name'); process.exit(1); }
  if (typeof card.qty !== 'number') { console.error('FAIL: card missing qty'); process.exit(1); }

  console.log('Sample card:', JSON.stringify(card));
  console.log('PASS');
}
run();
" 2>&1
```

Expected: `PASS` with real Archidekt decks returned. This is a live API call — if it fails, inspect the error message:
- Network error → check internet
- 404/403 → Archidekt API URL may have changed — inspect response and fix URL
- Empty results → try a different commander name or check query params

**Step 7: Upload via Chrome DevTools to verify the UI upload flow works**

Use `mcp__chrome-devtools__navigate_page` to open `http://localhost:3000`.
Use `mcp__chrome-devtools__take_screenshot` — verify the upload form is visible.
Use `mcp__chrome-devtools__upload_file` to select `test/fixtures/moxfield-export.csv` on the file input.
Use `mcp__chrome-devtools__click` on the Upload button.
Use `mcp__chrome-devtools__wait_for` to wait for a success message (text containing "cards" and a number).
Use `mcp__chrome-devtools__take_screenshot` — verify the success message shows card counts.

If the upload button doesn't work or no success message appears:
- Check `mcp__chrome-devtools__list_console_messages` for JS errors
- Check server logs for backend errors
- Fix and re-run from step 1

**Step 8: Cleanup**

```bash
kill $SERVER_PID 2>/dev/null
rm -rf data/
```

**Checkpoint B result: If all 8 steps pass, proceed to Task 9. If any step failed, you must have already fixed and re-run from step 1.**

---

### Task 9: Deck scoring

**Files:**
- Create: `src/score.js`
- Create: `test/unit/score.test.js`

**Step 1: Write the failing test**

Create `test/unit/score.test.js`:

```js
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { scoreDeck } = require('../../src/score.js');

const BASIC_LANDS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];

describe('scoreDeck', () => {
  it('scores a 100% match', () => {
    const collection = {
      'aaa': { name: 'Sol Ring', qty: 1 },
      'bbb': { name: 'Mana Crypt', qty: 1 },
    };
    const deck = {
      id: 1, name: 'Test Deck', url: '',
      cards: [
        { name: 'Sol Ring', qty: 1, oracle_id: 'aaa' },
        { name: 'Mana Crypt', qty: 1, oracle_id: 'bbb' },
      ],
    };

    const result = scoreDeck(deck, collection);
    assert.strictEqual(result.pct, 1.0);
    assert.strictEqual(result.ownedCount, 2);
    assert.strictEqual(result.totalCount, 2);
    assert.strictEqual(result.missing.length, 0);
  });

  it('scores a partial match', () => {
    const collection = {
      'aaa': { name: 'Sol Ring', qty: 1 },
    };
    const deck = {
      id: 1, name: 'Test Deck', url: '',
      cards: [
        { name: 'Sol Ring', qty: 1, oracle_id: 'aaa' },
        { name: 'Mana Crypt', qty: 1, oracle_id: 'bbb' },
        { name: 'Arcane Signet', qty: 1, oracle_id: 'ccc' },
        { name: 'Command Tower', qty: 1, oracle_id: 'ddd' },
      ],
    };

    const result = scoreDeck(deck, collection);
    assert.strictEqual(result.pct, 0.25);
    assert.strictEqual(result.ownedCount, 1);
    assert.strictEqual(result.totalCount, 4);
    assert.strictEqual(result.missing.length, 3);
  });

  it('is quantity-aware', () => {
    const collection = {
      'aaa': { name: 'Sol Ring', qty: 1 },
    };
    const deck = {
      id: 1, name: 'Test Deck', url: '',
      cards: [
        { name: 'Sol Ring', qty: 3, oracle_id: 'aaa' },
      ],
    };

    const result = scoreDeck(deck, collection);
    assert.strictEqual(result.ownedCount, 1);
    assert.strictEqual(result.totalCount, 3);
    assert.strictEqual(result.missing[0].qtyMissing, 2);
  });

  it('ignores basic lands', () => {
    const collection = {
      'aaa': { name: 'Sol Ring', qty: 1 },
    };
    const deck = {
      id: 1, name: 'Test Deck', url: '',
      cards: [
        { name: 'Sol Ring', qty: 1, oracle_id: 'aaa' },
        { name: 'Island', qty: 10, oracle_id: 'island' },
        { name: 'Forest', qty: 8, oracle_id: 'forest' },
      ],
    };

    const result = scoreDeck(deck, collection);
    assert.strictEqual(result.pct, 1.0);
    assert.strictEqual(result.totalCount, 1);
  });

  it('handles empty deck', () => {
    const collection = { 'aaa': { name: 'Sol Ring', qty: 1 } };
    const deck = { id: 1, name: 'Empty', url: '', cards: [] };

    const result = scoreDeck(deck, collection);
    assert.strictEqual(result.pct, 0);
    assert.strictEqual(result.totalCount, 0);
  });
});
```

**Step 2: Run test to verify it fails**

```bash
node --test test/unit/score.test.js
# Expected: FAIL — cannot find module
```

**Step 3: Write minimal implementation**

Create `src/score.js`:

```js
const BASIC_LANDS = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']);

function scoreDeck(deck, collection) {
  const nonBasicCards = deck.cards.filter(c => !BASIC_LANDS.has(c.name));

  if (nonBasicCards.length === 0) {
    return {
      deckId: deck.id,
      deckName: deck.name,
      deckUrl: deck.url,
      pct: 0,
      ownedCount: 0,
      totalCount: 0,
      missingTotal: 0,
      missing: [],
    };
  }

  let totalCount = 0;
  let ownedCount = 0;
  const missing = [];

  for (const card of nonBasicCards) {
    totalCount += card.qty;
    const owned = collection[card.oracle_id]?.qty || 0;
    const matched = Math.min(owned, card.qty);
    ownedCount += matched;

    const qtyMissing = card.qty - matched;
    if (qtyMissing > 0) {
      missing.push({
        name: card.name,
        oracle_id: card.oracle_id,
        qtyMissing,
      });
    }
  }

  const pct = totalCount > 0 ? ownedCount / totalCount : 0;

  return {
    deckId: deck.id,
    deckName: deck.name,
    deckUrl: deck.url,
    pct: Math.round(pct * 1000) / 1000,
    ownedCount,
    totalCount,
    missingTotal: missing.reduce((sum, m) => sum + m.qtyMissing, 0),
    missing,
  };
}

module.exports = { scoreDeck };
```

**Step 4: Run test to verify it passes**

```bash
node --test test/unit/score.test.js
# Expected: 5 tests passing
```

**Step 5: Commit**

```bash
git add src/score.js test/unit/score.test.js
git commit -m "feat: deck scoring with basic land exclusion"
```

---

### Task 10: Deck ranking and filtering

**Files:**
- Create: `src/rank.js`
- Create: `test/unit/rank.test.js`

**Step 1: Write the failing test**

Create `test/unit/rank.test.js`:

```js
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { rankAndFilter } = require('../../src/rank.js');

describe('rankAndFilter', () => {
  it('filters out decks below threshold', () => {
    const scored = [
      { deckName: 'Good Deck', pct: 0.9, missingTotal: 5 },
      { deckName: 'Bad Deck', pct: 0.5, missingTotal: 30 },
      { deckName: 'Ok Deck', pct: 0.8, missingTotal: 10 },
    ];

    const result = rankAndFilter(scored, 0.8);
    assert.strictEqual(result.length, 2);
    assert.ok(result.every(d => d.pct >= 0.8));
  });

  it('sorts by pct desc, then missingTotal asc', () => {
    const scored = [
      { deckName: 'B', pct: 0.85, missingTotal: 10 },
      { deckName: 'A', pct: 0.9, missingTotal: 5 },
      { deckName: 'C', pct: 0.85, missingTotal: 3 },
    ];

    const result = rankAndFilter(scored, 0.8);
    assert.strictEqual(result[0].deckName, 'A');
    assert.strictEqual(result[1].deckName, 'C');
    assert.strictEqual(result[2].deckName, 'B');
  });

  it('returns empty array when no decks pass threshold', () => {
    const scored = [
      { deckName: 'Bad', pct: 0.5, missingTotal: 30 },
    ];

    const result = rankAndFilter(scored, 0.8);
    assert.strictEqual(result.length, 0);
  });
});
```

**Step 2: Run test to verify it fails**

```bash
node --test test/unit/rank.test.js
# Expected: FAIL — cannot find module
```

**Step 3: Write minimal implementation**

Create `src/rank.js`:

```js
function rankAndFilter(scoredDecks, minPct = 0.8) {
  return scoredDecks
    .filter(d => d.pct >= minPct)
    .sort((a, b) => {
      if (b.pct !== a.pct) return b.pct - a.pct;
      return a.missingTotal - b.missingTotal;
    });
}

module.exports = { rankAndFilter };
```

**Step 4: Run test to verify it passes**

```bash
node --test test/unit/rank.test.js
# Expected: 3 tests passing
```

**Step 5: Commit**

```bash
git add src/rank.js test/unit/rank.test.js
git commit -m "feat: deck ranking and filtering"
```

---

### Task 11: Scan API endpoints

**Files:**
- Modify: `src/server.js`
- Create: `src/scanner.js`

**Step 1: Create the scanner module**

This orchestrates the full scan pipeline: find commanders → search Archidekt → resolve card names → score → rank. It tracks per-commander progress.

Create `src/scanner.js`:

```js
const { loadCollection } = require('./collection.js');
const { findCommanders } = require('./commanders.js');
const { createArchidektClient } = require('./archidekt.js');
const { createScryfallClient } = require('./scryfall.js');
const { scoreDeck } = require('./score.js');
const { rankAndFilter } = require('./rank.js');

function createScanner({ collectionPath, cacheDir }) {
  const archidekt = createArchidektClient({ fetchFn: null, cacheDir });
  const scryfall = createScryfallClient({ fetchFn: null, cacheDir });

  let scanState = {
    status: 'idle',
    commanders: [],
    results: [],
  };

  function getStatus() {
    return {
      status: scanState.status,
      commanders: scanState.commanders.map(c => ({
        name: c.name,
        image_small: c.image_small,
        status: c.status,
        decksFound: c.decksFound,
      })),
    };
  }

  function getResults() {
    return scanState.results;
  }

  async function run() {
    scanState.status = 'scanning';
    scanState.results = [];

    const collection = await loadCollection(collectionPath);
    const commanders = findCommanders(collection);

    if (commanders.length === 0) {
      scanState.status = 'complete';
      return;
    }

    scanState.commanders = commanders.map(c => ({
      ...c,
      status: 'waiting',
      decksFound: 0,
    }));

    const allScored = [];

    // Process commanders sequentially to respect rate limits
    for (const commander of scanState.commanders) {
      commander.status = 'searching';

      const decks = await archidekt.searchByCommander(commander.name);
      commander.decksFound = decks.length;
      commander.status = 'scoring';

      // Resolve card names in each deck to oracle_ids
      for (const deck of decks) {
        for (const card of deck.cards) {
          const resolved = await scryfall.resolveCard(card.name);
          if (resolved) {
            card.oracle_id = resolved.oracle_id;
          }
        }

        // Filter out cards that couldn't be resolved
        deck.cards = deck.cards.filter(c => c.oracle_id);

        const scored = scoreDeck(deck, collection);
        allScored.push({
          ...scored,
          commanderName: commander.name,
          commanderImage: commander.image_small,
        });
      }

      commander.status = 'complete';
    }

    scanState.results = rankAndFilter(allScored, 0.8);
    scanState.status = 'complete';
  }

  return { run, getStatus, getResults };
}

module.exports = { createScanner };
```

**Step 2: Add scan routes to server**

Add these routes to `src/server.js` (after the existing routes, before the listen call):

```js
const { createScanner } = require('./scanner.js');

const scanner = createScanner({ collectionPath: COLLECTION_PATH, cacheDir: CACHE_DIR });

app.post('/api/scan', async (req, res) => {
  const status = scanner.getStatus();
  if (status.status === 'scanning') {
    return res.status(409).json({ error: 'Scan already in progress' });
  }

  // Start scan in background (don't await)
  scanner.run().catch(err => {
    console.error('Scan error:', err);
  });

  res.json({ status: 'started' });
});

app.get('/api/scan/status', (req, res) => {
  res.json(scanner.getStatus());
});

app.get('/api/results', (req, res) => {
  res.json(scanner.getResults());
});
```

**Step 3: Verify all existing tests still pass**

```bash
node --test test/unit/*.test.js
# Expected: all tests passing
```

**Step 4: Commit**

```bash
git add src/scanner.js src/server.js
git commit -m "feat: scan pipeline with per-commander progress tracking"
```

---

### CHECKPOINT C: Scoring Pipeline Verification (after Tasks 9-11)

**This checkpoint is mandatory. Do not proceed to Task 12 until every step below passes. On ANY failure: stop, fix the code, and re-run this entire checkpoint from step 1.**

**Step 1: Run all unit tests**

```bash
node --test test/unit/*.test.js
```

Expected: All tests pass. Count — expect at least:
- Previous tests still passing
- score: 5 tests
- rank: 3 tests
- **Total: ≥24 passing, 0 failing**

**Step 2: Verify scoring logic with a controlled scenario**

```bash
node -e "
const { scoreDeck } = require('./src/score.js');

// Scenario: own 3 of 4 non-basic cards in a deck
const collection = {
  'aaa': { name: 'Sol Ring', qty: 1 },
  'bbb': { name: 'Mana Crypt', qty: 1 },
  'ccc': { name: 'Arcane Signet', qty: 1 },
};

const deck = {
  id: 1, name: 'Test Deck', url: 'https://archidekt.com/decks/1',
  cards: [
    { name: 'Sol Ring', qty: 1, oracle_id: 'aaa' },
    { name: 'Mana Crypt', qty: 1, oracle_id: 'bbb' },
    { name: 'Arcane Signet', qty: 1, oracle_id: 'ccc' },
    { name: 'Demonic Tutor', qty: 1, oracle_id: 'ddd' },
    { name: 'Island', qty: 10, oracle_id: 'island' },
    { name: 'Forest', qty: 5, oracle_id: 'forest' },
  ],
};

const result = scoreDeck(deck, collection);
console.log('Score result:', JSON.stringify(result, null, 2));

// Verify
if (result.pct !== 0.75) { console.error('FAIL: expected pct 0.75, got', result.pct); process.exit(1); }
if (result.ownedCount !== 3) { console.error('FAIL: expected ownedCount 3, got', result.ownedCount); process.exit(1); }
if (result.totalCount !== 4) { console.error('FAIL: expected totalCount 4 (basics excluded), got', result.totalCount); process.exit(1); }
if (result.missing.length !== 1) { console.error('FAIL: expected 1 missing card, got', result.missing.length); process.exit(1); }
if (result.missing[0].name !== 'Demonic Tutor') { console.error('FAIL: wrong missing card'); process.exit(1); }
if (result.ownedCount + result.missingTotal !== result.totalCount) { console.error('FAIL: math does not add up'); process.exit(1); }
console.log('PASS: scoring math is correct, basics excluded');
"
```

**Step 3: Verify ranking and filtering**

```bash
node -e "
const { rankAndFilter } = require('./src/rank.js');

const scored = [
  { deckName: 'A', pct: 0.95, missingTotal: 3 },
  { deckName: 'B', pct: 0.70, missingTotal: 20 },
  { deckName: 'C', pct: 0.85, missingTotal: 10 },
  { deckName: 'D', pct: 0.85, missingTotal: 5 },
  { deckName: 'E', pct: 0.50, missingTotal: 40 },
];

const result = rankAndFilter(scored, 0.8);
console.log('Ranked:', result.map(d => d.deckName + ' ' + d.pct + ' missing:' + d.missingTotal));

if (result.length !== 3) { console.error('FAIL: expected 3 decks above 80%, got', result.length); process.exit(1); }
if (result[0].deckName !== 'A') { console.error('FAIL: first should be A (95%)'); process.exit(1); }
if (result[1].deckName !== 'D') { console.error('FAIL: second should be D (85%, 5 missing — less than C)'); process.exit(1); }
if (result[2].deckName !== 'C') { console.error('FAIL: third should be C (85%, 10 missing)'); process.exit(1); }
console.log('PASS: ranking order and filtering correct');
"
```

**Step 4: Start server and test the full scan API pipeline with real APIs**

```bash
node src/server.js &
SERVER_PID=$!
sleep 1

# Upload the test CSV first
curl -s -X POST http://localhost:3000/api/collection/upload \
  -F "file=@test/fixtures/test.csv" | node -e "
const chunks = []; process.stdin.on('data', c => chunks.push(c)); process.stdin.on('end', () => {
  const d = JSON.parse(chunks.join(''));
  console.log('Upload:', d.totalCards, 'cards,', d.newCards, 'new');
  if (d.totalCards === 0) { console.error('FAIL: no cards uploaded'); process.exit(1); }
  console.log('PASS: upload');
});
"
```

Wait for upload to complete (may take 30-60s for Scryfall resolution).

**Step 5: Trigger scan and poll until complete**

```bash
# Trigger scan
curl -s -X POST http://localhost:3000/api/scan
echo "Scan started, polling status..."

# Poll every 5s for up to 180s
for i in $(seq 1 36); do
  sleep 5
  STATUS=$(curl -s http://localhost:3000/api/scan/status)
  echo "Poll $i: $STATUS" | head -c 200
  echo ""
  SCAN_STATUS=$(echo "$STATUS" | node -e "const c=[]; process.stdin.on('data',d=>c.push(d)); process.stdin.on('end',()=>{const s=JSON.parse(c.join('')).status; process.stdout.write(s);})")
  if [ "$SCAN_STATUS" = "complete" ]; then
    echo "Scan complete!"
    break
  fi
  if [ "$i" = "36" ]; then
    echo "FAIL: scan did not complete within 180s"
    exit 1
  fi
done
```

Expected: Scan completes within 180s. The status endpoint should show commanders progressing through waiting → searching → scoring → complete.

**Step 6: Verify scan results via API**

```bash
curl -s http://localhost:3000/api/results | node -e "
const chunks = []; process.stdin.on('data', c => chunks.push(c)); process.stdin.on('end', () => {
  const results = JSON.parse(chunks.join(''));
  console.log('Total results:', results.length);

  if (!Array.isArray(results)) { console.error('FAIL: results is not an array'); process.exit(1); }

  // Check sorting
  for (let i = 1; i < results.length; i++) {
    if (results[i].pct > results[i-1].pct) {
      console.error('FAIL: results not sorted by pct desc at index', i);
      process.exit(1);
    }
  }

  // Check each result structure
  for (const r of results.slice(0, 3)) {
    console.log(' -', r.deckName, ':', Math.round(r.pct * 100) + '%', '| missing:', r.missingTotal, '/', r.totalCount);
    if (!r.deckName) { console.error('FAIL: missing deckName'); process.exit(1); }
    if (typeof r.pct !== 'number' || r.pct < 0.8) { console.error('FAIL: pct below threshold or not a number'); process.exit(1); }
    if (!Array.isArray(r.missing)) { console.error('FAIL: missing is not an array'); process.exit(1); }
    if (r.ownedCount + r.missingTotal !== r.totalCount) {
      console.error('FAIL: math does not add up for', r.deckName, ':', r.ownedCount, '+', r.missingTotal, '!=', r.totalCount);
      process.exit(1);
    }
  }

  if (results.length === 0) {
    console.log('WARNING: 0 results — this may be OK if the test CSV cards do not match any Archidekt decks at 80%+');
    console.log('Check if commanders were detected and Archidekt returned decks');
  } else {
    console.log('PASS: results are valid, sorted, and math checks out');
  }
});
"
```

**Step 7: Verify scan status shows commander details**

```bash
curl -s http://localhost:3000/api/scan/status | node -e "
const chunks = []; process.stdin.on('data', c => chunks.push(c)); process.stdin.on('end', () => {
  const status = JSON.parse(chunks.join(''));
  console.log('Status:', status.status);
  console.log('Commanders:', status.commanders.length);

  if (status.status !== 'complete') { console.error('FAIL: scan not complete'); process.exit(1); }
  if (!status.commanders || status.commanders.length === 0) { console.error('FAIL: no commanders in status'); process.exit(1); }

  for (const c of status.commanders) {
    console.log(' -', c.name, '| status:', c.status, '| decks:', c.decksFound, '| image:', c.image_small ? 'yes' : 'NO');
    if (!c.name) { console.error('FAIL: commander missing name'); process.exit(1); }
    if (c.status !== 'complete') { console.error('FAIL: commander not complete:', c.name); process.exit(1); }
    if (!c.image_small) { console.error('WARNING: commander missing image_small — UI will show no image for', c.name); }
  }
  console.log('PASS');
});
"
```

**Step 8: Cleanup**

```bash
kill $SERVER_PID 2>/dev/null
rm -rf data/
```

**Checkpoint C result: If all 8 steps pass, the entire backend pipeline works end-to-end with real APIs. Proceed to Task 12. If any step failed, you must have already fixed and re-run from step 1.**

---

### Task 12: Frontend UI

**Files:**
- Modify: `public/index.html`

**Step 1: Build the complete single-page UI**

Replace `public/index.html` with the full UI. This is one file with inline CSS and JS:

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Deck Builder</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 960px; margin: 0 auto; padding: 20px; background: #1a1a2e; color: #e0e0e0; }
    h1 { margin-bottom: 20px; color: #fff; }
    h2 { margin: 20px 0 10px; color: #ccc; }
    section { background: #16213e; border-radius: 8px; padding: 20px; margin-bottom: 20px; }
    button { background: #0f3460; color: #fff; border: none; padding: 10px 20px; border-radius: 4px; cursor: pointer; font-size: 14px; }
    button:hover { background: #1a4a8a; }
    button:disabled { background: #333; cursor: not-allowed; }
    input[type="file"] { margin-right: 10px; }
    .status-msg { margin-top: 10px; padding: 8px; border-radius: 4px; }
    .success { background: #1b4332; color: #95d5b2; }
    .error { background: #5c1a1a; color: #f5a0a0; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid #2a2a4a; }
    th { background: #0f3460; color: #fff; }
    tr:hover { background: #1a2a4e; }
    .commander-row { display: flex; align-items: center; gap: 10px; }
    .commander-row img { width: 40px; height: 56px; border-radius: 3px; object-fit: cover; }
    .result-row { cursor: pointer; }
    .missing-detail { display: none; background: #0d1b2a; padding: 10px; }
    .missing-detail.open { display: table-row; }
    .missing-list { padding: 10px; }
    .pct-bar { width: 60px; height: 12px; background: #333; border-radius: 6px; display: inline-block; overflow: hidden; vertical-align: middle; margin-right: 6px; }
    .pct-fill { height: 100%; background: #2ecc71; border-radius: 6px; }
    #scan-progress { margin-top: 10px; }
  </style>
</head>
<body>
  <h1>Deck Builder</h1>

  <!-- Upload Section -->
  <section id="upload-section">
    <h2>Upload Collection</h2>
    <form id="upload-form">
      <input type="file" id="csv-file" accept=".csv" />
      <button type="submit">Upload</button>
    </form>
    <div id="upload-status"></div>
  </section>

  <!-- Scan Section -->
  <section id="scan-section">
    <h2>Find Decks</h2>
    <button id="scan-btn" disabled>Find Decks</button>
    <div id="scan-progress"></div>
  </section>

  <!-- Results Section -->
  <section id="results-section" style="display:none;">
    <h2>Results</h2>
    <table id="results-table">
      <thead>
        <tr>
          <th>Deck Name</th>
          <th>Commander</th>
          <th>Match %</th>
          <th>Missing</th>
          <th>Total</th>
        </tr>
      </thead>
      <tbody id="results-body"></tbody>
    </table>
  </section>

  <script>
    const uploadForm = document.getElementById('upload-form');
    const csvFile = document.getElementById('csv-file');
    const uploadStatus = document.getElementById('upload-status');
    const scanBtn = document.getElementById('scan-btn');
    const scanProgress = document.getElementById('scan-progress');
    const resultsSection = document.getElementById('results-section');
    const resultsBody = document.getElementById('results-body');

    let hasCollection = false;

    // Check if collection exists on load
    fetch('/api/collection')
      .then(r => r.json())
      .then(data => {
        if (Object.keys(data).length > 0) {
          hasCollection = true;
          scanBtn.disabled = false;
          uploadStatus.innerHTML = '<div class="status-msg success">Collection loaded (' + Object.keys(data).length + ' cards)</div>';
        }
      })
      .catch(() => {});

    // Upload
    uploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!csvFile.files[0]) return;

      const formData = new FormData();
      formData.append('file', csvFile.files[0]);

      uploadStatus.innerHTML = '<div class="status-msg">Uploading and resolving cards...</div>';

      try {
        const resp = await fetch('/api/collection/upload', { method: 'POST', body: formData });
        const result = await resp.json();

        if (resp.ok) {
          uploadStatus.innerHTML = '<div class="status-msg success">' +
            result.totalCards + ' cards processed (' + result.newCards + ' new, ' + result.updatedCards + ' updated)</div>';
          hasCollection = true;
          scanBtn.disabled = false;
        } else {
          uploadStatus.innerHTML = '<div class="status-msg error">Error: ' + (result.error || 'Upload failed') + '</div>';
        }
      } catch (err) {
        uploadStatus.innerHTML = '<div class="status-msg error">Error: ' + err.message + '</div>';
      }
    });

    // Scan
    scanBtn.addEventListener('click', async () => {
      scanBtn.disabled = true;
      resultsSection.style.display = 'none';
      scanProgress.innerHTML = '<div class="status-msg">Starting scan...</div>';

      try {
        await fetch('/api/scan', { method: 'POST' });
        pollStatus();
      } catch (err) {
        scanProgress.innerHTML = '<div class="status-msg error">Error: ' + err.message + '</div>';
        scanBtn.disabled = false;
      }
    });

    function pollStatus() {
      const interval = setInterval(async () => {
        try {
          const resp = await fetch('/api/scan/status');
          const status = await resp.json();

          renderCommanderProgress(status.commanders);

          if (status.status === 'complete') {
            clearInterval(interval);
            scanBtn.disabled = false;
            loadResults();
          }
        } catch (err) {
          clearInterval(interval);
          scanProgress.innerHTML += '<div class="status-msg error">Polling error: ' + err.message + '</div>';
          scanBtn.disabled = false;
        }
      }, 2000);
    }

    function renderCommanderProgress(commanders) {
      if (!commanders || commanders.length === 0) return;

      let html = '<table><thead><tr><th>Commander</th><th>Status</th><th>Decks Found</th></tr></thead><tbody>';

      for (const c of commanders) {
        const img = c.image_small ? '<img src="' + c.image_small + '" alt="' + c.name + '">' : '';
        html += '<tr><td><div class="commander-row">' + img + '<span>' + c.name + '</span></div></td>';
        html += '<td>' + c.status + '</td>';
        html += '<td>' + c.decksFound + '</td></tr>';
      }

      html += '</tbody></table>';
      scanProgress.innerHTML = html;
    }

    async function loadResults() {
      try {
        const resp = await fetch('/api/results');
        const results = await resp.json();

        if (results.length === 0) {
          scanProgress.innerHTML += '<div class="status-msg">No decks found with ≥80% match.</div>';
          return;
        }

        resultsBody.innerHTML = '';

        for (const deck of results) {
          const pctDisplay = Math.round(deck.pct * 100);
          const pctColor = pctDisplay >= 90 ? '#2ecc71' : pctDisplay >= 80 ? '#f39c12' : '#e74c3c';

          const row = document.createElement('tr');
          row.className = 'result-row';
          row.innerHTML =
            '<td>' + deck.deckName + '</td>' +
            '<td><div class="commander-row">' +
              (deck.commanderImage ? '<img src="' + deck.commanderImage + '">' : '') +
              '<span>' + (deck.commanderName || '') + '</span>' +
            '</div></td>' +
            '<td><span class="pct-bar"><span class="pct-fill" style="width:' + pctDisplay + '%;background:' + pctColor + '"></span></span>' + pctDisplay + '%</td>' +
            '<td>' + deck.missingTotal + '</td>' +
            '<td>' + deck.totalCount + '</td>';

          // Missing detail row
          const detailRow = document.createElement('tr');
          detailRow.className = 'missing-detail';
          let missingHtml = '<td colspan="5"><div class="missing-list"><strong>Missing cards:</strong><ul>';
          for (const m of deck.missing) {
            missingHtml += '<li>' + m.name + (m.qtyMissing > 1 ? ' x' + m.qtyMissing : '') + '</li>';
          }
          missingHtml += '</ul>';
          if (deck.deckUrl) {
            missingHtml += '<a href="' + deck.deckUrl + '" target="_blank" style="color:#6ea8fe;">View on Archidekt</a>';
          }
          missingHtml += '</div></td>';
          detailRow.innerHTML = missingHtml;

          row.addEventListener('click', () => {
            detailRow.classList.toggle('open');
          });

          resultsBody.appendChild(row);
          resultsBody.appendChild(detailRow);
        }

        resultsSection.style.display = 'block';
      } catch (err) {
        scanProgress.innerHTML += '<div class="status-msg error">Failed to load results: ' + err.message + '</div>';
      }
    }
  </script>
</body>
</html>
```

**Step 2: Manually verify in browser**

Start the server and open in Chrome:

```bash
node src/server.js
# Open http://localhost:3000 in browser, verify page loads with upload form
```

**Step 3: Commit**

```bash
git add public/index.html
git commit -m "feat: frontend UI with upload, scan progress, and results"
```

---

### Task 13: Create test CSV fixture

**Files:**
- Create: `test/fixtures/test.csv`

**Step 1: Create a realistic Moxfield export with known commanders**

Create `test/fixtures/test.csv` — a small collection (~30 cards) with 2 popular EDH commanders and staple cards that should appear in many Archidekt decks for those commanders:

```csv
Count,Tradelist Count,Name,Edition,Condition,Language,Foil,Tags,Last Modified,Collector Number,Alter,Proxy,Purchase Price
1,,Atraxa Praetors' Voice,Commander Masters,Near Mint,English,,,"2024-01-15",2,false,false,
1,,Sol Ring,Commander Masters,Near Mint,English,,,"2024-01-15",274,false,false,
1,,Command Tower,Commander Masters,Near Mint,English,,,"2024-01-15",309,false,false,
1,,Arcane Signet,Commander Masters,Near Mint,English,,,"2024-01-15",227,false,false,
1,,Swords to Plowshares,Commander Masters,Near Mint,English,,,"2024-01-15",56,false,false,
1,,Demonic Tutor,Commander Masters,Near Mint,English,,,"2024-01-15",116,false,false,
1,,Rhystic Study,Commander Masters,Near Mint,English,,,"2024-01-15",91,false,false,
1,,Smothering Tithe,Commander Masters,Near Mint,English,,,"2024-01-15",57,false,false,
1,,Cyclonic Rift,Commander Masters,Near Mint,English,,,"2024-01-15",73,false,false,
1,,Teferi's Protection,Commander Masters,Near Mint,English,,,"2024-01-15",58,false,false,
1,,Deepglow Skate,Commander Masters,Near Mint,English,,,"2024-01-15",64,false,false,
1,,Inexorable Tide,Commander Masters,Near Mint,English,,,"2024-01-15",77,false,false,
1,,Contagion Engine,Commander Masters,Near Mint,English,,,"2024-01-15",229,false,false,
1,,Astral Cornucopia,Commander Masters,Near Mint,English,,,"2024-01-15",228,false,false,
1,,Everflowing Chalice,Commander Masters,Near Mint,English,,,"2024-01-15",235,false,false,
1,,Kodama's Reach,Commander Masters,Near Mint,English,,,"2024-01-15",162,false,false,
1,,Cultivate,Commander Masters,Near Mint,English,,,"2024-01-15",155,false,false,
1,,Beast Within,Commander Masters,Near Mint,English,,,"2024-01-15",150,false,false,
1,,Anguished Unmaking,Commander Masters,Near Mint,English,,,"2024-01-15",185,false,false,
1,,Vindicate,Commander Masters,Near Mint,English,,,"2024-01-15",210,false,false,
1,,Wrath of God,Commander Masters,Near Mint,English,,,"2024-01-15",63,false,false,
1,,Counterspell,Commander Masters,Near Mint,English,,,"2024-01-15",68,false,false,
1,,Swan Song,Commander Masters,Near Mint,English,,,"2024-01-15",95,false,false,
1,,Heroic Intervention,Commander Masters,Near Mint,English,,,"2024-01-15",161,false,false,
1,,Muldrotha the Gravetide,Dominaria,Near Mint,English,,,"2024-01-15",199,false,false,
1,,Sakura-Tribe Elder,Commander Masters,Near Mint,English,,,"2024-01-15",170,false,false,
1,,Eternal Witness,Commander Masters,Near Mint,English,,,"2024-01-15",157,false,false,
1,,Mystic Remora,Commander Masters,Near Mint,English,,,"2024-01-15",83,false,false,
1,,Lightning Greaves,Commander Masters,Near Mint,English,,,"2024-01-15",243,false,false,
1,,Swiftfoot Boots,Commander Masters,Near Mint,English,,,"2024-01-15",260,false,false,
```

This CSV includes:
- 2 legendary creatures (Atraxa, Muldrotha) that are popular EDH commanders
- ~28 staple EDH cards commonly found in Atraxa and Muldrotha decks
- This should produce ≥80% matches for at least some Archidekt decks

**Step 2: Commit**

```bash
git add test/fixtures/test.csv
git commit -m "feat: test CSV fixture with Atraxa and Muldrotha collection"
```

---

### CHECKPOINT D: UI and Full Integration Verification (after Tasks 12-13)

**This checkpoint is mandatory. Do not proceed to Task 14 until every step below passes. On ANY failure: stop, fix the code, and re-run this entire checkpoint from step 1.**

**Step 1: Verify all source files exist**

```bash
ls -la public/index.html test/fixtures/test.csv src/server.js src/scanner.js src/score.js src/rank.js src/archidekt.js src/scryfall.js src/csvParser.js src/collection.js src/commanders.js src/store.js
```

Expected: All 12 files listed with non-zero size.

**Step 2: Start the server**

```bash
rm -rf data/
node src/server.js &
SERVER_PID=$!
sleep 1
curl -s http://localhost:3000/api/health
```

Expected: `{"status":"ok"}`

**Step 3: Verify the UI loads correctly in Chrome**

Use `mcp__chrome-devtools__navigate_page` to open `http://localhost:3000`.
Use `mcp__chrome-devtools__take_screenshot`.

Verify in the screenshot:
- Page title "Deck Builder" is visible
- Upload section with file input and "Upload" button is visible
- "Find Decks" button is visible (should be disabled since no collection yet)
- No JavaScript errors — check `mcp__chrome-devtools__list_console_messages`

**Step 4: Upload test.csv via the browser UI**

Use `mcp__chrome-devtools__upload_file` to select `test/fixtures/test.csv` on the file input element.
Use `mcp__chrome-devtools__click` on the "Upload" button.
Use `mcp__chrome-devtools__wait_for` to wait for text matching "cards" to appear (the success message like "30 cards processed").

This step may take 30-60s because the server resolves each card name via Scryfall API.

Use `mcp__chrome-devtools__take_screenshot` after the wait completes.

Verify:
- A success message is displayed showing card counts (e.g., "30 cards processed (30 new, 0 updated)")
- No error messages visible
- The "Find Decks" button should now be enabled

If upload hangs or fails:
- Check `mcp__chrome-devtools__list_console_messages` for client-side errors
- Check server logs for backend errors (Scryfall timeouts, parse errors)
- Fix and re-run from step 1

**Step 5: Verify the "Find Decks" button becomes enabled**

Use `mcp__chrome-devtools__take_snapshot` to get the DOM.
Find the "Find Decks" button element and verify it does NOT have the `disabled` attribute.

If still disabled: the upload success handler isn't enabling it — fix `public/index.html` and re-run from step 1.

**Step 6: Click "Find Decks" and monitor commander progress in the UI**

Use `mcp__chrome-devtools__click` on the "Find Decks" button.

Wait 5 seconds, then use `mcp__chrome-devtools__take_screenshot`.

Verify the screenshot shows:
- A commander progress table is visible
- At least one commander row with a card image, name, and status (e.g., "searching" or "waiting")
- The "Find Decks" button should be disabled during scan

If no progress table appears:
- Check `mcp__chrome-devtools__list_console_messages` — look for fetch errors to `/api/scan` or `/api/scan/status`
- Check server logs — look for scan errors
- Fix and re-run from step 1

**Step 7: Wait for scan to complete**

Use `mcp__chrome-devtools__wait_for` with a timeout of 180000ms (3 minutes) for either:
- A results table to appear (look for text "Match %" or a table header)
- OR text "No decks found" to appear

If timeout: take a screenshot, check server logs, check if scan is stuck on a particular commander. Fix and re-run from step 1.

Use `mcp__chrome-devtools__take_screenshot` after completion.

**Step 8: Verify results display in the UI**

Use `mcp__chrome-devtools__take_snapshot` to get the DOM.

Verify:
- The results section is visible (`display` is not `none`)
- A results table exists with headers: Deck Name, Commander, Match %, Missing, Total
- At least one result row is present (if the test CSV commanders are popular enough)
- Each result row shows a percentage ≥80%
- Commander images are visible (img elements with src attributes pointing to Scryfall)

If results section is hidden or empty:
- Check API: `curl -s http://localhost:3000/api/results` — if empty, the scan found no 80%+ matches (may need to adjust test CSV or threshold)
- Check `mcp__chrome-devtools__list_console_messages` for JS errors in the results rendering
- Fix and re-run from step 1

**Step 9: Click a result row and verify the detail expansion**

Use `mcp__chrome-devtools__click` on the first result row in the results table.
Use `mcp__chrome-devtools__take_screenshot`.

Verify:
- An expanded detail section is visible below the clicked row
- It shows "Missing cards:" with a list of card names
- Each missing card shows a quantity (e.g., "Demonic Tutor" or "Demonic Tutor x2")
- A link to view the deck on Archidekt is present

If the detail doesn't expand:
- Check `mcp__chrome-devtools__list_console_messages` for click handler errors
- Check the DOM with `mcp__chrome-devtools__take_snapshot` — verify the `.missing-detail` row exists and the toggle class logic works
- Fix and re-run from step 1

**Step 10: Cross-validate UI results with API results**

```bash
curl -s http://localhost:3000/api/results | node -e "
const chunks = []; process.stdin.on('data', c => chunks.push(c)); process.stdin.on('end', () => {
  const results = JSON.parse(chunks.join(''));
  console.log('API results count:', results.length);
  if (results.length > 0) {
    const top = results[0];
    console.log('Top deck:', top.deckName, Math.round(top.pct * 100) + '%');
    console.log('Missing', top.missingTotal, 'of', top.totalCount, 'cards');
    console.log('PASS: API and UI should show the same data');
  } else {
    console.log('WARNING: 0 results from API — UI should show empty state');
  }
});
"
```

Use `mcp__chrome-devtools__take_snapshot` to get the DOM and verify the first result row's deck name and percentage match the API response.

**Step 11: Cleanup**

```bash
kill $SERVER_PID 2>/dev/null
rm -rf data/
```

**Checkpoint D result: If all 11 steps pass, the entire app works end-to-end through the browser. Proceed to Task 14. If any step failed, you must have already fixed and re-run from step 1.**

---

### Task 14: Run all unit tests and fix any issues

**Step 1: Run the full unit test suite**

```bash
node --test test/unit/*.test.js
# Expected: all tests passing
```

**Step 2: Fix any failures**

If any tests fail, read the error, fix the code, re-run. Iterate until green.

**Step 3: Commit if any fixes were made**

```bash
git add -A
git commit -m "fix: resolve test failures"
```

---

### Task 15: End-to-end browser test

**This task follows the procedure in `testing.md` → "End-to-End Browser Test (Chrome DevTools MCP)" exactly.**

Refer to `testing.md` for the full step-by-step procedure. Summary:

1. Start server in background
2. Open `http://localhost:3000` in Chrome via MCP
3. Upload `test/fixtures/test.csv` via the file input
4. Verify upload succeeded (screenshot + API check)
5. Click "Find Decks" button
6. Monitor scan progress via polling
7. Verify results appear (screenshot + API check + math validation)
8. Click a result row to see missing cards
9. Cleanup: kill server, delete data files

**CRITICAL:** On ANY failure at ANY step — stop, diagnose, fix, kill server, delete all artifacts, restart from step 1. See `testing.md` "Failure recovery protocol" section.

**Step 1: Start server**

```bash
node src/server.js &
# Poll until ready
curl http://localhost:3000/api/health
```

**Step 2-9: Follow testing.md E2E procedure exactly**

Use Chrome DevTools MCP tools as specified.

**Step 10: Commit final working state**

```bash
git add -A
git commit -m "feat: deck builder MVP — upload, scan, results"
```

---

## File tree at completion

```
deck_builder/
├── .gitignore
├── package.json
├── package-lock.json
├── start.md
├── testing.md
├── docs/plans/
│   ├── 2026-03-05-deck-builder-design.md
│   └── 2026-03-05-deck-builder-implementation.md
├── public/
│   └── index.html
├── src/
│   ├── server.js
│   ├── store.js
│   ├── scryfall.js
│   ├── csvParser.js
│   ├── collection.js
│   ├── commanders.js
│   ├── archidekt.js
│   ├── score.js
│   ├── rank.js
│   └── scanner.js
├── test/
│   ├── fixtures/
│   │   ├── test.csv
│   │   ├── moxfield-export.csv
│   │   ├── scryfall/
│   │   │   ├── sol-ring-exact.json
│   │   │   └── fuzzy-lightning.json
│   │   └── archidekt/
│   │       ├── search-results.json
│   │       └── deck-detail.json
│   ├── unit/
│   │   ├── store.test.js
│   │   ├── scryfall.test.js
│   │   ├── csvParser.test.js
│   │   ├── collection.test.js
│   │   ├── commanders.test.js
│   │   ├── score.test.js
│   │   └── rank.test.js
│   └── integration/
│       └── upload.test.js
└── data/ (gitignored, created at runtime)
    ├── collection.json
    └── cache/
        ├── scryfall.json
        └── archidekt.json
```

---

Plan complete and saved to `docs/plans/2026-03-05-deck-builder-implementation.md`. Two execution options:

**1. Subagent-Driven (this session)** — I dispatch a fresh subagent per task, review between tasks, fast iteration

**2. Parallel Session (separate)** — Open new session with executing-plans, batch execution with checkpoints

Which approach?