const { readJson, writeJson } = require('./store.js');

async function loadCollection(filePath) {
  return readJson(filePath, {});
}

async function mergeCollection(filePath, resolvedCards) {
  const existing = await loadCollection(filePath);
  let newCards = 0;
  let updatedCards = 0;

  for (const card of resolvedCards) {
    if (existing[card.oracle_id]) {
      if (existing[card.oracle_id].qty !== card.qty) {
        updatedCards++;
      }
      existing[card.oracle_id].qty = card.qty;
      existing[card.oracle_id].name = card.name;
      existing[card.oracle_id].type_line = card.type_line;
      existing[card.oracle_id].color_identity = card.color_identity;
      existing[card.oracle_id].image_small = card.image_small;
    } else {
      newCards++;
      existing[card.oracle_id] = {
        name: card.name,
        qty: card.qty,
        type_line: card.type_line,
        color_identity: card.color_identity,
        image_small: card.image_small,
      };
    }
  }

  await writeJson(filePath, existing);

  return {
    totalCards: resolvedCards.length,
    newCards,
    updatedCards,
  };
}

module.exports = { loadCollection, mergeCollection };
