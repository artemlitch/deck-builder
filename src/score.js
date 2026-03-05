const BASIC_LANDS = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']);

function scoreDeck(deck, collection) {
  const nonBasicCards = deck.cards.filter(c => !BASIC_LANDS.has(c.name));

  if (nonBasicCards.length === 0) {
    return {
      deckId: deck.id,
      deckName: deck.name,
      deckUrl: deck.url,
      pct: 0,
      ownedCount: 0,
      totalCount: 0,
      missingTotal: 0,
      missing: [],
    };
  }

  let totalCount = 0;
  let ownedCount = 0;
  const missing = [];

  for (const card of nonBasicCards) {
    totalCount += card.qty;
    const owned = collection[card.oracle_id]?.qty || 0;
    const matched = Math.min(owned, card.qty);
    ownedCount += matched;

    const qtyMissing = card.qty - matched;
    if (qtyMissing > 0) {
      missing.push({
        name: card.name,
        oracle_id: card.oracle_id,
        qtyMissing,
      });
    }
  }

  const pct = totalCount > 0 ? ownedCount / totalCount : 0;

  return {
    deckId: deck.id,
    deckName: deck.name,
    deckUrl: deck.url,
    pct: Math.round(pct * 1000) / 1000,
    ownedCount,
    totalCount,
    missingTotal: missing.reduce((sum, m) => sum + m.qtyMissing, 0),
    missing,
  };
}

module.exports = { scoreDeck };
