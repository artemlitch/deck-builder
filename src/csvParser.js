const fs = require('fs');
const { parse } = require('csv-parse');

function parseMoxfieldCsv(filePath) {
  return new Promise((resolve, reject) => {
    const cards = [];
    const parser = parse({
      columns: true,
      skip_empty_lines: true,
      trim: true,
    });

    parser.on('readable', () => {
      let record;
      while ((record = parser.read()) !== null) {
        const name = (record['Name'] || '').trim();
        const qty = parseInt(record['Count'] || '0', 10);
        if (name && qty > 0) {
          cards.push({ name, qty });
        }
      }
    });

    parser.on('error', reject);
    parser.on('end', () => resolve(cards));

    fs.createReadStream(filePath).pipe(parser);
  });
}

module.exports = { parseMoxfieldCsv };
