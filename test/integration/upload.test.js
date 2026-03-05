const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'tmp-integration', 'data');

// We need to set env vars before requiring server
process.env.DATA_DIR = DATA_DIR;

describe('upload API', () => {
  let server;

  beforeEach(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(path.join(__dirname, '..', 'tmp-integration'), { recursive: true, force: true });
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
