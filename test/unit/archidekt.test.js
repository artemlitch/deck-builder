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
