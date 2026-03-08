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
