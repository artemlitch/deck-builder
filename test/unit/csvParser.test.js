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
