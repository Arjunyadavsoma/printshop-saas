/**
 * Sprint 5 (Premium UI plan §5.11 / P0-6): generate the unified P-lockup
 * icon set from geometry — deterministic, no font dependency:
 *   public/icons/icon-192.png / icon-512.png        (purpose: any — rounded disc)
 *   public/icons/icon-maskable-192/512.png          (purpose: maskable — full-bleed)
 * Rasterised with sharp (bundled). Re-run any time the brand changes:
 *   bun scripts/generate-brand-icons.mjs
 */
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';

const BLUE = '#1D4ED8';
const BLUE_DEEP = '#1E40AF';

/** The P glyph — stem + bowl ring, white, designed for the 512 viewBox. */
const P_GLYPH = `
  <rect x="182" y="146" width="78" height="220" rx="26" fill="#FFFFFF"/>
  <circle cx="258" cy="236" r="56" fill="none" stroke="#FFFFFF" stroke-width="76"/>
`;

/** purpose: any — rounded-corner disc. */
const discSvg = (r) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${BLUE}"/>
      <stop offset="1" stop-color="${BLUE_DEEP}"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${r}" fill="url(#g)"/>
  ${P_GLYPH}
</svg>`;

/** purpose: maskable — full-bleed square (the launcher mask crops it);
 *  glyph sits inside the 80% safe zone. */
const maskableSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${BLUE}"/>
      <stop offset="1" stop-color="${BLUE_DEEP}"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" fill="url(#g)"/>
  ${P_GLYPH}
</svg>`;

mkdirSync('public/icons', { recursive: true });

const jobs = [
  ['public/icons/icon-192.png', discSvg(118), 192],
  ['public/icons/icon-512.png', discSvg(118), 512],
  ['public/icons/icon-maskable-192.png', maskableSvg(), 192],
  ['public/icons/icon-maskable-512.png', maskableSvg(), 512],
];

for (const [out, svg, size] of jobs) {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(out);
  console.log('wrote', out, size + 'x' + size);
}

// Keep the SVG source in lockstep with the shipped raster set (the old
// amber-printer source was the pre-unification design).
const sourceSvg = discSvg(118);
writeFileSync('public/icon-source.svg', sourceSvg);
console.log('wrote public/icon-source.svg (unified P lockup)');
