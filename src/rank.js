function rankAndFilter(scoredDecks, minPct = 0.8) {
  return scoredDecks
    .filter(d => d.pct >= minPct)
    .sort((a, b) => {
      if (b.pct !== a.pct) return b.pct - a.pct;
      return a.missingTotal - b.missingTotal;
    });
}

module.exports = { rankAndFilter };
