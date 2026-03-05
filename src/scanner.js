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

  async function run() {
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

    // Process commanders sequentially to respect rate limits
    for (const commander of scanState.commanders) {
      commander.status = 'searching';

      const decks = await archidekt.searchByCommander(commander.name);
      commander.decksFound = decks.length;
      commander.status = 'scoring';

      // Resolve card names in each deck to oracle_ids
      for (const deck of decks) {
        for (const card of deck.cards) {
          const resolved = await scryfall.resolveCard(card.name);
          if (resolved) {
            card.oracle_id = resolved.oracle_id;
          }
        }

        // Filter out cards that couldn't be resolved
        deck.cards = deck.cards.filter(c => c.oracle_id);

        const scored = scoreDeck(deck, collection);
        allScored.push({
          ...scored,
          commanderName: commander.name,
          commanderImage: commander.image_small,
        });
      }

      commander.status = 'complete';
    }

    scanState.results = rankAndFilter(allScored, 0.8);
    scanState.status = 'complete';
  }

  return { run, getStatus, getResults };
}

module.exports = { createScanner };
