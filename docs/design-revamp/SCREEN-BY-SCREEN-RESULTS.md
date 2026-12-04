# SCREEN-BY-SCREEN RESULTS — browser-verified evidence

Verification method: agent-browser (headless Chromium) against the live dev
server; every flow below was exercised interactively and captured in
`screenshots/` (14 files). Zero page errors and zero console errors across the
final sweep.

| Screen | Verified interactions | Screenshot |
|---|---|---|
| Shell | Sidebar collapse 232→56→232px; `/` focuses search; typed query + Enter → Orders with results; sync button refreshes; account dropdown | desktop-overview.png |
| Overview | Real metrics render (₹ revenue, pending split); order row → drawer; "View all →" cross-links | desktop-overview.png, mobile-overview.png |
| Order detail | Full lifecycle exercised: PX-1041 confirm payment → start printing → mark ready (pickup code 1938 issued) — each transition re-verified via API (`status: printing` etc.); cancel dialog opens with destructive styling | — (drawer) |
| Orders | Status tab filter (Awaiting payment → exactly 1 order); search "priya" → exactly her 2 orders; empty state with clear-search action; payment + period selects present | desktop-orders.png |
| Print Queue | Tab counts live (Waiting 4→5 after retry, Failed 1→0); hold → "Held" + Release appears; failed job retry via confirm dialog re-queues (attempt 2); outcome-unknown tab shows "Verify first" instead of retry; API refuses retry of unknown jobs (409 with explanation) | desktop-queue.png, mobile-queue.png |
| Printers | Hierarchy renders 3 device groups + 5 printers + "No printers discovered" for tablet; Canon shows warning detail; Xerox shows Disabled; Epson "Set default for color" → real `set_default_printer` DeviceCommand persisted (status `requested`, verified via API) + honest UI note | desktop-printers.png |
| Devices | Device list with workload; detail drawer: details, rename form, commands (Refresh printers / Diagnostics), per-device command history with lifecycle states | desktop-devices.png |
| Customers | Search + metrics + drawer (subagent-verified E2E incl. mobile 390px) | desktop-customers.png |
| Pricing | Slab edit, add/remove rule, duplicate-rule 400 surfaced inline + toast, full save round-trip persisted (subagent-verified) | desktop-pricing.png |
| Reports | 7/14/30-day ranges, bar chart tooltips, breakdowns (subagent-verified) | desktop-reports.png |
| Notifications | Unread highlighting, click-to-read (badge syncs), mark-all-read | desktop-notifications.png |
| Diagnostics | Sync cards, command history table, audit timeline | desktop-diagnostics.png |
| Settings | Diff-only PATCH (network-verified `{"acceptingOrders":false}`), paused warning banner (subagent-verified) | desktop-settings.png |
| Account | Profile save, honest security note, staff table | desktop-account.png |

## Responsive verification (measured, not eyeballed)

- 390px: `document.documentElement.scrollWidth` = 390 on overview, queue,
  printers, devices (no horizontal overflow); bottom nav + More sheet work.
- 1440px: sidebar layout, no overflow.
- Footer: on mobile, fully clears the fixed bottom nav after scrolling
  (measured footerBottom 788 < navTop 791); on desktop with short content,
  pins to viewport bottom (footerBottom 1200 = viewportH 1200), pushed
  naturally on long pages.

## VLM design review loops (3 rounds)

- Round 1 found: mobile table clipped → replaced with stacked cards; bare
  URGENT text → pill; colored metric numbers → neutral (tone dot on icons);
  dev badge overlap → `devIndicators: false`.
- Round 2 confirmed all fixed; found held-job mislabel ("Cancelled" pill on a
  held job) → switched to JobStatus (Held pill); queue badge semantics
  inconsistency → unified to waiting+processing (badge 7 = KPI 7, verified).
- Round 3 (printers/queue): moved device status pill beside device name;
  verified footer spelling (VLM misread) and mobile last-card visibility via
  DOM measurement (fully visible).
