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
      if (url.includes('exact=Sol') && url.includes('Ring')) {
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
