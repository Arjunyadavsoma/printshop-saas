# Printelyx Homepage — Industry Research

Method: live inspection with headless Chromium (agent-browser) at 1440×900 and
390×844, accessibility-tree snapshots. Inspected 2026-02-14.

Live-inspected: Shopify, Stripe, Linear, Notion, Vercel, Printful.
Inspection blocked (bot protection / geo-block): Uber Eats (Cloudflare
challenge), DoorDash (client-IP block). For those two, patterns below are from
their documented, widely-published mobile marketplace behavior and are marked
accordingly — no claim is made that a live session occurred.

---

## A. Shopify — shopify.com (inspected live)

- **Nav**: logo left; on mobile: logo + primary CTA ("Start for free") +
  hamburger Menu button. Desktop: full nav with product/audience menus.
- **Hero**: video of real merchants; single H1; segmented **tablist for
  audience categories** ("Sell everywhere people shop / Online and in person /
  Across AI and social / Locally and globally") — audience segmentation
  without separate pages.
- **Trust**: logo wall (ChatGPT, Google, Copilot).
- **Sections**: alternating feature rows, each a heading level 3/4 + real
  product imagery; a plan-picker link mid-page; success-story section.
- **Mobile**: CTA visible before menu; headings stay single-column.
- **Strengths**: audience tabs; constant primary CTA; real footage over
  abstraction.
- **Weaknesses**: heavy video hero; very long page.
- **Printelyx adaptation**: keep one constant primary CTA ("Find a print
  shop") in the header on mobile; segment audiences via two clearly-labelled
  sections instead of tabs (simpler, honest for a young marketplace).

## B. Stripe — stripe.com (inspected live)

- **Hero**: typography-led; one long H1 sentence stating the whole value
  proposition; no imagery above the fold in the classic layout.
- **Final CTA block**: two side-by-side cards — "See what you'll pay"
  (pricing transparency) + "Start building" — an excellent dual-intent close.
- **Footer**: complete product/route directory (every route reachable).
- **Strengths**: typographic hierarchy, calm spacing, pricing transparency
  CTA, exhaustive footer.
- **Printelyx adaptation**: transparent-pricing link in the final CTA
  (→ /pricing); footer already follows this pattern (existing SiteFooter
  links every public route — keep it).

## C. Linear — linear.app (inspected live)

- **Hero**: H1 + one supporting line + real product screenshot (honestly
  labelled "A screenshot of the Linear app…").
- **Editorial feature sections**: "FIG 0.1 / FIG 0.2" numbered figures, each
  one sentence.
- **Motion**: extremely restrained; skip-to-content link present.
- **Strengths**: honest product imagery, minimal motion, high information
  density without clutter.
- **Printelyx adaptation**: hero visual = an honest illustrative composition
  of the real product screens (labelled illustrative), never a fake dashboard
  with invented statistics.

## D. Notion — notion.com (inspected live)

- Dismissible announcement banner above nav; nav is a real `<navigation>`
  landmark; main content structured as named `<region>`s.
- **Strengths**: semantic landmarks; clear content regions; audience-
  explain sections.
- **Printelyx adaptation**: wrap each homepage section in a `<section>` with
  an accessible name (aria-labelledby) — aids screen readers and SEO.

## E. Uber Eats — ubereats.com (live inspection blocked: Cloudflare)

Documented marketplace behavior (not live-verified): location-first entry
("Enter delivery address"), search-with-location as THE hero action, cuisine
chips for discovery, bottom tab bar on mobile.

- **Printelyx adaptation**: the hero's primary CTA goes to the real
  location-aware discovery page (`/find-a-shop`), which already implements
  location detect + text search + service chips.

## F. DoorDash — doordash.com (live inspection blocked: client-IP block)

Documented behavior (not live-verified): local-business discovery framing,
"Get food delivered" single intent hero, trust through clear fees rather than
testimonials on first screen.

- **Printelyx adaptation**: lead with the honest economics the product really
  has: 0 % commission, pay the shop directly by UPI, files deleted 24 h after
  pickup.

## G. Vercel — vercel.com (inspected live)

- **Nav**: logo; Products/Resources dropdowns + Enterprise + Pricing; right
  side: "Get a Demo", "Log In", "Sign Up" — **primary CTA first, then
  account entry points**, uncluttered.
- **Strengths**: clean two-tier header hierarchy (marketing links left,
  account actions right); technical credibility through typography.
- **Printelyx adaptation**: same header split — marketing links centre/left,
  "Log in" + "Shopkeeper login" right, primary customer CTA visually dominant.

## H. Printful — printful.com (inspected live)

Print-on-demand marketplace reference: upload-first mental model, help-center
button pinned in chrome, payment/delivery trust marks in footer.

- **Printelyx adaptation**: FAQ mentions the real upload formats explicitly
  (PDF/DOCX/PPTX/XLSX/images) — matching how print customers actually think
  ("will my file work?").

---

## Synthesis — principles frozen for the Printelyx design

1. **One primary CTA, always visible** — "Find a print shop"; secondary
   audience action ("I run a print shop") one tap away, never competing in
   size or colour (Shopify/Vercel pattern).
2. **Honest product visuals** — illustrative composition of real screens,
   labelled as illustrative; no invented metrics (Linear pattern + product
   rule "no fake data").
3. **Semantic structure** — skip link, `<banner>`/`<main>`/`<section>`/
   `<contentinfo>` landmarks, one H1, logical heading order (Notion/Vercel
   pattern).
4. **Pricing transparency close** — final CTA includes pricing link
   (Stripe pattern).
5. **Footer as full route directory** — already implemented by the existing
   SiteFooter; reuse unchanged.
6. **Restraint** — small reveal animations only, `prefers-reduced-motion`
   respected (Linear pattern; the Clear accordion already does this).
7. **Mobile**: content-first stacking, CTA before illustration, hamburger
   menu with visible primary action, 48 px touch targets (existing Clear
   token).
