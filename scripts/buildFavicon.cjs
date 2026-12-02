// Deterministic raster fallbacks from the editable SVG. No external image service.
// Run: node scripts/buildFavicon.cjs (requires the project's sharp dependency).
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
async function main() {
  const root = path.resolve(__dirname, '..');
  const svg = await fs.readFile(path.join(root, 'src/app/icon.svg'));
  const sizes = [16, 32, 48];
  const images = await Promise.all(sizes.map(size => sharp(svg, { density: 288 }).resize(size, size).png().toBuffer()));
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  images.forEach((data, index) => {
    const entry = 6 + index * 16;
    header[entry] = sizes[index]; header[entry + 1] = sizes[index];
    header.writeUInt16LE(1, entry + 4); header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8); header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  await fs.writeFile(path.join(root, 'src/app/favicon.ico'), Buffer.concat([header, ...images]));
  await sharp(svg, { density: 288 }).resize(180, 180).flatten({ background: '#111111' }).png().toFile(path.join(root, 'src/app/apple-icon.png'));
  console.log('Generated favicon.ico (16/32/48) and apple-icon.png (180).');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
