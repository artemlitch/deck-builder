const { readJson, writeJson } = require('./store.js');
const path = require('path');

function createScryfallClient({ fetchFn, cacheDir }) {
  const memoryCache = new Map();
  const RATE_LIMIT_MS = 100;
  let lastCall = 0;

  async function rateLimit() {
    const now = Date.now();
    const wait = RATE_LIMIT_MS - (now - lastCall);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCall = Date.now();
  }

  async function loadDiskCache() {
    if (!cacheDir) return {};
    return readJson(path.join(cacheDir, 'scryfall.json'), {});
  }

  async function saveDiskCache(cache) {
    if (!cacheDir) return;
    await writeJson(path.join(cacheDir, 'scryfall.json'), cache);
  }

  async function resolveCard(name) {
    const normalizedName = name.trim();

    if (memoryCache.has(normalizedName)) {
      return memoryCache.get(normalizedName);
    }

    const diskCache = await loadDiskCache();
    if (diskCache[normalizedName]) {
      const cached = diskCache[normalizedName];
      memoryCache.set(normalizedName, cached);
      return cached;
    }

    await rateLimit();
    const _fetch = fetchFn || fetch;
    const exactUrl = `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(normalizedName)}`;
    let resp = await _fetch(exactUrl);

    if (!resp.ok) {
      await rateLimit();
      const fuzzyUrl = `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(normalizedName)}`;
      resp = await _fetch(fuzzyUrl);
    }

    if (!resp.ok) {
      return null;
    }

    const card = await resp.json();
    const result = {
      oracle_id: card.oracle_id,
      name: card.name,
      type_line: card.type_line,
      color_identity: card.color_identity,
      image_small: card.image_uris?.small || null,
    };

    memoryCache.set(normalizedName, result);
    diskCache[normalizedName] = result;
    await saveDiskCache(diskCache);

    return result;
  }

  return { resolveCard };
}

module.exports = { createScryfallClient };
