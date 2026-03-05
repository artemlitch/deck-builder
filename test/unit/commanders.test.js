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
