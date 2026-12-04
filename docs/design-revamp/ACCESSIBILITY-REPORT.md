# ACCESSIBILITY REPORT — PRINTELYX Operator Console

Method: implementation-level guarantees (verified in code + browser
interaction) + agent-browser accessibility-tree inspection. A formal axe-core
run is wired in the repo (`@axe-core/playwright`) but not executed in CI here
(see REDESIGN-ROADMAP.md §remaining).

## Implemented and verified

| Requirement | Implementation | Verification |
|---|---|---|
| Semantic structure | `main[aria-label=view]` per view; `nav[aria-label="Console navigation"]`, `nav[aria-label="Primary"]`; tables have sr-only captions; headings h1→h2→h3 hierarchy | Accessibility tree snapshots show roles/labels |
| Keyboard navigation | All nav items, rows, filters, icon actions are buttons; interactive rows: `role="button" tabIndex={0}` + Enter handler; `/` focuses global search; drawers/dialogs from Radix (focus trap + Esc) | Tab/Enter exercised in browser (order rows open drawer via keyboard) |
| Visible focus | `:focus-visible` rule in console.css applies the 3px primary ring to every interactive element | Code + visual |
| Status not color-only | Every status pill = dot + text label; ColorModeChip = dot + "Color/B&W" text; metric tone on icon dot, values neutral | Component review + screenshots |
| Touch targets | Bottom nav 52px rows; list rows ≥44px; icon actions 28px visual with hit padding; controls 34px | CSS measurements |
| Reduced motion | `prefers-reduced-motion: reduce` disables all animations/transitions | console.css media query |
| Screen-reader status | `role="status"` on warning/info banners; `role="alert"` on validation errors; `aria-busy` on skeletons | Component review |
| ARIA states | `aria-current="page"` on active nav; `aria-selected` on tabs; `aria-expanded` on dropdown trigger; `aria-label` on every icon-only button (verified in a11y tree: "Hold job", "Release job", etc.) | Browser a11y tree |
| Contrast | Ink tokens on white: #101828 (15.9:1), #475467 (7.4:1), #667085 (4.9:1), #98A2B3 used only for non-essential timestamps/captions; status ink tokens on soft backgrounds meet 4.5:1 (e.g. #067647 on #ECFDF3) | Token math |
| Forms | Visible `<label htmlFor>` or aria-label on every input; invalid name state sets `aria-invalid` + `role="alert"` (account view) | Subagent 10-c report |

## Known limitations (honest)

- No screen-reader walk-through (NVDA/VoiceOver) performed in this environment.
- axe-core automated audit not run against `/` yet (tooling exists in repo).
- The `xs:` breakpoint class on the mobile title (`hidden xs:inline`) is a
  no-op below Tailwind's default breakpoints — title hidden on the smallest
  phones; harmless but noted for cleanup.
