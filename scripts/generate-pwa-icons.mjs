// scripts/generate-pwa-icons.mjs
// Run with: node scripts/generate-pwa-icons.mjs
import sharp from 'sharp'
import { mkdirSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')
const src = join(root, 'public', 'icon.svg')
const outDir = join(root, 'public', 'icons')

mkdirSync(outDir, { recursive: true })

const sizes = [
  { name: 'icon-192x192.png', size: 192 },
  { name: 'icon-512x512.png', size: 512 },
]

for (const { name, size } of sizes) {
  await sharp(src)
    .resize(size, size, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toFile(join(outDir, name))
  console.log(`✓ Generated ${name}`)
}

// Maskable icon — adds padding so the logo isn't clipped by Android's mask
// Safe zone = 80% of icon, so we resize to 80% and pad the rest
await sharp(src)
  .resize(Math.round(512 * 0.8), Math.round(512 * 0.8), {
    fit: 'contain',
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  })
  .extend({
    top: Math.round(512 * 0.1),
    bottom: Math.round(512 * 0.1),
    left: Math.round(512 * 0.1),
    right: Math.round(512 * 0.1),
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  })
  .png()
  .toFile(join(outDir, 'icon-maskable-512x512.png'))

console.log('✓ Generated icon-maskable-512x512.png (rounded black logo, safe zone padded)')

// Apple touch icon (180x180, solid #1e1c1a background so iOS applies its own mask cleanly)
await sharp(src)
  .resize(180, 180, {
    fit: 'contain',
    background: { r: 30, g: 28, b: 26, alpha: 1 },
  })
  .flatten({ background: '#1e1c1a' })
  .png()
  .toFile(join(root, 'public', 'apple-icon.png'))

console.log('✓ Generated public/apple-icon.png (180x180)')
console.log('\n🎉 All PWA icons generated in public/icons/ and public/apple-icon.png')
