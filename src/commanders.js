function findCommanders(collection) {
  const commanders = [];

  for (const [oracleId, card] of Object.entries(collection)) {
    if (card.type_line && card.type_line.includes('Legendary Creature')) {
      commanders.push({
        oracle_id: oracleId,
        name: card.name,
        type_line: card.type_line,
        color_identity: card.color_identity,
        image_small: card.image_small,
      });
    }
  }

  return commanders;
}

module.exports = { findCommanders };
