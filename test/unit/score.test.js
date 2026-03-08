const { describe, it } = require('node:test');
const assert = require('node:assert');
const { scoreDeck } = require('../../src/score.js');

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
