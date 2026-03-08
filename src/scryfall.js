const { readJson, writeJson } = require('./store.js');
const path = require('path');

function createScryfallClient({ fetchFn, cacheDir }) {
  const memoryCache = new Map();
  const RATE_LIMIT_MS = 100;
  let lastCall = 0;
  let diskCache = null;
  let diskCacheLoaded = false;
  let diskCacheDirty = false;
  let saveTimer = null;

  async function rateLimit() {
    const now = Date.now();
    const wait = RATE_LIMIT_MS - (now - lastCall);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCall = Date.now();
  }

  async function getDiskCache() {
    if (!cacheDir) return {};
    if (!diskCacheLoaded) {
      diskCache = await readJson(path.join(cacheDir, 'scryfall.json'), {});
      diskCacheLoaded = true;
    }
    return diskCache;
  }

  function scheduleDiskSave() {
    if (!cacheDir || !diskCacheDirty) return;
    if (saveTimer) return; // already scheduled
    saveTimer = setTimeout(async () => {
      saveTimer = null;
      if (diskCacheDirty && diskCache) {
        diskCacheDirty = false;
        await writeJson(path.join(cacheDir, 'scryfall.json'), diskCache);
      }
    }, 5000); // batch writes every 5 seconds
  }

  async function flushCache() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (cacheDir && diskCacheDirty && diskCache) {
      diskCacheDirty = false;
      await writeJson(path.join(cacheDir, 'scryfall.json'), diskCache);
    }
  }

  async function fetchWithRetry(url, retries = 3) {
    const _fetch = fetchFn || fetch;
    for (let i = 0; i < retries; i++) {
      const resp = await _fetch(url);
      if (resp.status === 429) {
        const retryAfter = parseInt(resp.headers?.get?.('retry-after') || '1', 10);
        await new Promise(r => setTimeout(r, Math.max(retryAfter * 1000, 1000)));
        continue;
      }
      return resp;
    }
    return { ok: false, status: 429 };
  }

  async function resolveCard(name) {
    const normalizedName = name.trim();

    if (memoryCache.has(normalizedName)) {
      return memoryCache.get(normalizedName);
    }

    const cache = await getDiskCache();
    if (cache[normalizedName]) {
      const cached = cache[normalizedName];
      memoryCache.set(normalizedName, cached);
      return cached;
    }

    await rateLimit();
    const exactUrl = `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(normalizedName)}`;
    let resp = await fetchWithRetry(exactUrl);

    if (!resp.ok) {
      await rateLimit();
      const fuzzyUrl = `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(normalizedName)}`;
      resp = await fetchWithRetry(fuzzyUrl);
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
    cache[normalizedName] = result;
    diskCacheDirty = true;
    scheduleDiskSave();

    return result;
  }

  return { resolveCard, flushCache };
}

module.exports = { createScryfallClient };
