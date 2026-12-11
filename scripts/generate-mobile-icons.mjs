#!/usr/bin/env node
/**
 * Generate the Android/iOS app-icon assets for the two React Native apps
 * (mobile-apps/apps/consumer + mobile-apps/apps/shopkeeper) — programmatically,
 * from one brand-consistent printer glyph, so the repo no longer ships with
 * asset placeholders and `expo prebuild` / EAS / gradle builds stop failing
 * on the missing icon files referenced by app.config.ts.
 *
 * Outputs per app (all 1024×1024 PNG):
 *   assets/icon.png             — legacy/full icon: solid brand background +
 *                                 centered printer glyph (no baked rounding —
 *                                 launchers mask it themselves)
 *   assets/adaptive-icon.png    — Android adaptive foreground: glyph only,
 *                                 transparent, inside the 66% safe zone
 *   assets/adaptive-icon-bg.png — Android adaptive background: solid brand
 *                                 colour
 *
 * Brand identities (docs/ecosystem + mobile-apps/README):
 *   Consumer  "Printelyx"          — blue #2563EB on white, glyph white on blue
 *   Shopkeeper "Printelyx Business" — steel-blue #334E68 + violet #5B4BC4
 *
 * Usage: node scripts/generate-mobile-icons.mjs   (run from repo root;
 * uses the root project's `sharp` dependency)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

/** One flat printer glyph: sheet feeding in → body → output page.
 * viewBox 0 0 1024 1024. `accent` = the LED dot on the body. */
function printerGlyph({ bg, accent }) {
  const ink = `${bg}`; // "printed" lines borrow the background colour
  return `
  <!-- sheet feeding in (top, behind body) -->
  <rect x="392" y="196" width="240" height="310" rx="26" fill="#FFFFFF"/>
  <rect x="436" y="252" width="152" height="20" rx="10" fill="${ink}" opacity="0.22"/>
  <rect x="436" y="300" width="152" height="20" rx="10" fill="${ink}" opacity="0.22"/>
  <rect x="436" y="348" width="104" height="20" rx="10" fill="${ink}" opacity="0.22"/>
  <!-- printer body -->
  <rect x="262" y="466" width="500" height="212" rx="52" fill="#FFFFFF"/>
  <circle cx="668" cy="572" r="28" fill="${accent}"/>
  <!-- output page (front, emerging) -->
  <rect x="352" y="626" width="320" height="188" rx="26" fill="#FFFFFF"/>
  <rect x="396" y="682" width="232" height="18" rx="9" fill="${ink}" opacity="0.22"/>
  <rect x="396" y="724" width="168" height="18" rx="9" fill="${ink}" opacity="0.22"/>`;
}

const APPS = [
  {
    dir: 'mobile-apps/apps/consumer',
    bg: '#2563EB',
    accent: '#5B4BC4',
  },
  {
    dir: 'mobile-apps/apps/shopkeeper',
    bg: '#334E68',
    accent: '#5B4BC4',
  },
];

const SIZE = 1024;

async function render(svgBody, file) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${svgBody}</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  writeFileSync(file, png);
  console.log(`  ✓ ${file} (${png.length} bytes)`);
}

for (const app of APPS) {
  const assets = resolve(root, app.dir, 'assets');
  mkdirSync(assets, { recursive: true });

  const glyph = printerGlyph({ bg: app.bg, accent: app.accent });

  console.log(`→ ${app.dir}`);

  // 1. Legacy icon — solid brand background, glyph at 88% (fill the frame).
  await render(
    `<rect width="${SIZE}" height="${SIZE}" fill="${app.bg}"/>
     <g transform="translate(512 512) scale(0.88) translate(-512 -512)">${glyph}</g>`,
    resolve(assets, 'icon.png'),
  );

  // 2. Adaptive foreground — transparent, glyph scaled into the 66% safe
  //    zone (launchers crop the outer third).
  await render(
    `<g transform="translate(512 512) scale(0.62) translate(-512 -512)">${glyph}</g>`,
    resolve(assets, 'adaptive-icon.png'),
  );

  // 3. Adaptive background — solid brand colour.
  await render(`<rect width="${SIZE}" height="${SIZE}" fill="${app.bg}"/>`, resolve(assets, 'adaptive-icon-bg.png'));
}

console.log('Done — 6 assets generated.');
