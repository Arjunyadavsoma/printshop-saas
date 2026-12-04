# DESIGN SYSTEM — PRINTELYX Operator Console v1.0

Direction: professional blue-and-white SaaS (Linear/Stripe/Vercel reference
set), steel-blue primary with blue-violet accent, neutral greys, restrained
shadows, 6/8px radii. Light theme only (polished first, per spec).

## Tokens (single source: `src/components/console/console.css`)

### Brand
| Token | Value | Use |
|---|---|---|
| `--px-primary` | #3056D3 | primary actions, active nav, links |
| `--px-primary-hover` | #2848B8 / `--px-primary-active` #21409F | button states |
| `--px-primary-soft` | #EEF2FD (+ border #D5E0FA) | tinted surfaces, active nav bg |
| `--px-violet` | #6941C6 (+ soft #F4F3FF) | accent: mobile devices, outcome-unknown, sync |

### Neutrals
`--px-bg` #F5F6F8 · `--px-surface` #FFF · `--px-surface-2` #FAFBFC ·
`--px-border` #E4E7EC · `--px-border-strong` #D0D5DD · ink #101828 / #475467 /
#667085 / #98A2B3 (primary → faint text).

### Status (always ink + soft + border triple; rendered as dot+label pills)
success #067647 · warning #B54708 · danger #B42318 · info #175CD3 ·
neutral #364152 — each with `-soft` background and `-border` variants.

### Shape, depth, motion
radii 6/8/12px (`--px-radius-sm`/`-`/`-lg`) · `--px-shadow-card`
0 1px 2px 4% · `--px-shadow-pop` for drawers/menus · `--px-control-h` 34px ·
motion 150ms cubic-bezier(0.2,0,0,1) · `--px-focus-ring` 3px 22% primary.

## Typography
Body face Atkinson Hyperlegible (existing app font, highly legible), brand
wordmark Nunito 800. Scale: page title 18px/700, section 13px/700 (SectionCard),
table 13px, secondary 12px, caption/eyebrow 11px uppercase tracked. All
numeric data uses `.px-num` (font-variant-numeric: tabular-nums) — money,
counts, timestamps align in columns.

## Status semantics (status.tsx)
Six families, one renderer. Rules: never color alone (dot + text label);
live states pulse (`px-live-dot`); held ≠ cancelled (distinct pills);
outcome-unknown is violet (attention, not failure).

## Interaction standards
Every control: default/hover/focus-visible (`--px-focus-ring`)/active/disabled
(+opacity 40%)/busy (spinner or "Working…"). Destructive actions require
ConfirmDialog. Success only after API confirmation — `useApiAction` toasts the
server's actual message; remote device operations display their real
DeviceCommand lifecycle ("queued — executes when <device> acknowledges"),
never a pre-claimed success.

## Layout
Desktop: fixed 232px sidebar (collapsible to 56px icon rail w/ tooltips) +
sticky topbar; content max-w 1240px. Mobile (<lg): topbar + 5-tab bottom nav
(Overview/Orders/Queue/Printers/More) + More bottom sheet; tables become
stacked cards; safe-area insets respected; footer clears the nav
(`.px-main-col` padding). Footer sticks to viewport bottom on short pages
(`min-h-screen flex flex-col` + `flex-1` main) and pushes naturally on long
pages.

## Cross-platform contract (Windows WPF / Android)
Same tokens as WPF resource dictionaries / Material 3 theme overlays; same
12-view IA; same status families and text labels; same API DTOs
(`src/lib/console/service.ts`). Windows: Fluent 2 focus visuals, sidebar+rail
shell, 46px rows. Android: bottom-nav + card list patterns from the mobile web
implementation, 44px touch targets.
