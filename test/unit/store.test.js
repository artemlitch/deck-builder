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
