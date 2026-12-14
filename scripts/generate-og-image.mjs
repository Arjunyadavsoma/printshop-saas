/**
 * Sprint 5 (Premium UI plan): OG/social card on the unified P lockup.
 * 1200x630 — blue gradient ground, the P disc at left, "Printelyx"
 * wordmark + tagline to the right. Re-run: bun scripts/generate-og-image.mjs
 */
import sharp from 'sharp';

const P_DISC = `
  <rect x="0" y="0" width="220" height="220" rx="58" fill="#FFFFFF" opacity="0.13"/>
  <rect x="70" y="70" width="220" height="220" rx="58" fill="#FFFFFF"/>
  <rect x="149" y="133" width="34" height="96" rx="11" fill="#1D4ED8"/>
  <circle cx="182" cy="172" r="24" fill="none" stroke="#1D4ED8" stroke-width="33"/>
`;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1D4ED8"/>
      <stop offset="1" stop-color="#1E40AF"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.25" cy="0.35" r="0.9">
      <stop offset="0" stop-color="#3B82F6" stop-opacity="0.35"/>
      <stop offset="1" stop-color="#3B82F6" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#glow)"/>

  ${P_DISC}

  <text x="330" y="210" font-family="DejaVu Sans" font-weight="bold" font-size="86" fill="#FFFFFF">Printelyx</text>
  <text x="332" y="278" font-family="DejaVu Sans" font-weight="normal" font-size="38" fill="#DBEAFE">Print without the queue.</text>
  <text x="332" y="330" font-family="DejaVu Sans" font-weight="normal" font-size="30" fill="#BFDBFE">Find a print shop near you, upload, pay the shop by UPI, pick it up.</text>

  <text x="330" y="520" font-family="DejaVu Sans" font-weight="bold" font-size="34" fill="#FFFFFF">0% commission</text>
  <text x="530" y="520" font-family="DejaVu Sans" font-weight="normal" font-size="34" fill="#BFDBFE">· files deleted after pickup</text>
</svg>`;

await sharp(Buffer.from(svg)).png().toFile('public/og.png');
console.log('wrote public/og.png (1200x630, unified brand)');
