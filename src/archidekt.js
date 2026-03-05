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

    // Search for decks with this commander (v3 API)
    const searchUrl = `https://archidekt.com/api/decks/v3/?commanderName=${encodeURIComponent(commanderName)}&deckFormat=3&orderBy=-viewCount`;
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

    // Fetch the most popular deck's card list
    const decks = [];
    for (const summary of deckSummaries.slice(0, 1)) {
      try {
        const cardsUrl = `https://archidekt.com/api/decks/${summary.id}/v2/cards/`;
        const cardsResp = await _fetch(cardsUrl);
        if (!cardsResp.ok) continue;

        const cardsData = await cardsResp.json();
        const cards = (cardsData.cards || []).map(c => ({
          name: c.card?.oracleCard?.name || '',
          qty: c.quantity || 1,
          categories: c.categories || [],
        })).filter(c => c.name);

        decks.push({
          id: summary.id,
          name: summary.name,
          url: `https://archidekt.com/decks/${summary.id}`,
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
