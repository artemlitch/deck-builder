const express = require('express');
const path = require('path');
const multer = require('multer');
const os = require('os');
const { parseMoxfieldCsv } = require('./csvParser.js');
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
