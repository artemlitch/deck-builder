const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { mergeCollection, loadCollection } = require('../../src/collection.js');

const TEST_DIR = path.join(__dirname, '..', 'tmp-collection');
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
