const { loadCollection } = require('./collection.js');
const { findCommanders } = require('./commanders.js');
const { createArchidektClient } = require('./archidekt.js');
const { createScryfallClient } = require('./scryfall.js');
const { scoreDeck } = require('./score.js');
const { rankAndFilter } = require('./rank.js');

function createScanner({ collectionPath, cacheDir }) {
  const archidekt = createArchidektClient({ fetchFn: null, cacheDir });
  const scryfall = createScryfallClient({ fetchFn: null, cacheDir });

  let scanState = {
    status: 'idle',
    commanders: [],
    results: [],
  };

  function getStatus() {
    return {
      status: scanState.status,
      commanders: scanState.commanders.map(c => ({
        name: c.name,
        image_small: c.image_small,
        status: c.status,
        decksFound: c.decksFound,
      })),
    };
  }

  function getResults() {
    return scanState.results;
  }

  async function run({ threshold = 0.8 } = {}) {
    scanState.status = 'scanning';
    scanState.results = [];

    const collection = await loadCollection(collectionPath);
    const commanders = findCommanders(collection);

    if (commanders.length === 0) {
      scanState.status = 'complete';
      return;
    }

    scanState.commanders = commanders.map(c => ({
      ...c,
      status: 'waiting',
      decksFound: 0,
    }));

    const allScored = [];

    // Process each commander independently in parallel
    async function processCommander(commander) {
      commander.status = 'searching';

      const decks = await archidekt.searchByCommander(commander.name);
      commander.decksFound = decks.length;
      commander.status = 'scoring';

      const scored = [];
      for (const deck of decks) {
        for (const card of deck.cards) {
          const resolved = await scryfall.resolveCard(card.name);
          if (resolved) {
            card.oracle_id = resolved.oracle_id;
          }
        }

        deck.cards = deck.cards.filter(c => c.oracle_id);

        scored.push({
          ...scoreDeck(deck, collection),
          commanderName: commander.name,
          commanderImage: commander.image_small,
        });
      }

      commander.status = 'complete';
      return scored;
    }

    const results = await Promise.all(
      scanState.commanders.map(c => processCommander(c))
    );

    for (const scored of results) {
      allScored.push(...scored);
    }

    await scryfall.flushCache();
    scanState.results = rankAndFilter(allScored, threshold);
    scanState.status = 'complete';
  }

  return { run, getStatus, getResults };
}

module.exports = { createScanner };
