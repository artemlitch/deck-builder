const { readJson, writeJson } = require('./store.js');
const path = require('path');

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function createArchidektClient({ fetchFn, cacheDir }) {
  const _fetch = fetchFn || fetch;

  async function loadCache() {
    if (!cacheDir) return {};
    return readJson(path.join(cacheDir, 'archidekt.json'), {});
  }

  async function saveCache(cache) {
    if (!cacheDir) return;
    await writeJson(path.join(cacheDir, 'archidekt.json'), cache);
  }

  async function searchByCommander(commanderName) {
    // Check cache
    const cache = await loadCache();
    const cached = cache[commanderName];
    if (cached && (Date.now() - cached.cached_at) < CACHE_TTL_MS) {
      return cached.decks;
    }

    // Search for decks with this commander
    const searchUrl = `https://archidekt.com/api/decks/cards/?commanders=${encodeURIComponent(commanderName)}&formats=3&orderBy=-createdAt&pageSize=50`;
    let searchResp;
    try {
      searchResp = await _fetch(searchUrl);
    } catch (err) {
      console.error(`Archidekt search failed for ${commanderName}:`, err.message);
      return [];
    }

    if (!searchResp.ok) return [];

    const searchData = await searchResp.json();
    const deckSummaries = searchData.results || [];

    // Fetch full deck details
    const decks = [];
    for (const summary of deckSummaries) {
      try {
        const detailUrl = `https://archidekt.com/api/decks/${summary.id}/`;
        const detailResp = await _fetch(detailUrl);
        if (!detailResp.ok) continue;

        const detail = await detailResp.json();
        const cards = (detail.cards || []).map(c => ({
          name: c.card?.oracleCard?.name || '',
          qty: c.quantity || 1,
          categories: c.categories || [],
        })).filter(c => c.name);

        decks.push({
          id: detail.id,
          name: detail.name,
          url: `https://archidekt.com/decks/${detail.id}`,
          cards,
        });
      } catch (err) {
        console.error(`Failed to fetch deck ${summary.id}:`, err.message);
      }
    }

    // Save to cache
    cache[commanderName] = { decks, cached_at: Date.now() };
    await saveCache(cache);

    return decks;
  }

  return { searchByCommander };
}

module.exports = { createArchidektClient };
