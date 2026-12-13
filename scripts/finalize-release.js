'use strict';
// After the installer has been signed (signing changes the file): its block map and latest.yml
// again, so the updater's checksum and differential download match the signed file.
//   node scripts/finalize-release.js [distDir]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildBlockMap } = require('app-builder-lib/out/targets/blockmap/blockmap');

async function main() {
  const dist = path.resolve(process.argv[2] || 'dist');
  const { version } = require('../package.json');
  const name = `Trim-Setup-${version}.exe`;
  const file = path.join(dist, name);
  if (!fs.existsSync(file)) throw new Error(`missing ${file}`);
  const data = fs.readFileSync(file);
  const sha512 = crypto.createHash('sha512').update(data).digest('base64');
  await buildBlockMap(file, 'gzip', `${file}.blockmap`);
  const yml = [
    `version: ${version}`,
    'files:',
    `  - url: ${name}`,
    `    sha512: ${sha512}`,
    `    size: ${data.length}`,
    `path: ${name}`,
    `sha512: ${sha512}`,
    `releaseDate: '${new Date().toISOString()}'`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dist, 'latest.yml'), yml);
  console.log(`latest.yml + blockmap for ${name} (${data.length} bytes)`);
}

main().catch((err) => { console.error(err.message || err); process.exit(1); });
