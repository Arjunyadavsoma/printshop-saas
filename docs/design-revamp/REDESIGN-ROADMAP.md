# REDESIGN ROADMAP — executed priorities & remaining work

## Executed in this session (P0–P2 complete, P3 partial)

| Priority | Work | Status |
|---|---|---|
| P0 | Repository + screen + design audit | Done (BASELINE-AUDIT, DESIGN-CRITIQUE, SCREEN-INVENTORY, COMPONENT-INVENTORY) |
| P0 | Design system + shared tokens | Done (`console.css`, `kit.tsx`, `status.tsx`) |
| P0 | Navigation + application shell | Done (`shell.tsx`, desktop sidebar + mobile tabs + More sheet) |
| P1 | Dashboard | Done (overview.tsx — metrics, orders, queue, devices, fleet, activity) |
| P1 | Printer management | Done (hierarchy, detail drawer, defaults + real command lifecycle) |
| P1 | Device management | Done (cards, workload, commands + history) |
| P1 | Orders + print queue | Done (filters, detail drawer, state machine; queue tabs + hold/release/retry/cancel + outcome-unknown guard) |
| P2 | Customers, pricing, settings | Done (subagents 10-a/b, browser-verified) |
| P2 | Notifications + activity | Done (10-c) |
| P2 | Web responsive refinement | Done (mobile card lists, 390px verified no-overflow, safe-area) |
| P3 | Accessibility | Core done (ARIA, keyboard, focus, contrast); formal audit doc = ACCESSIBILITY-REPORT.md |
| P3 | Performance | Measured informally (fast navigations, no new deps, polling paused when hidden); see PERFORMANCE-REPORT.md |
| P3 | Cross-platform visual QA | Web done via screenshots + VLM review loops; Windows/Android = below |

## Remaining (environment-gated, honest scope)

1. **Windows PrintEXE WPF redesign** — requires a Windows build environment
   (this sandbox is Linux; the WPF solution exists at
   github.com/Arjunyadavsoma/PrintEXE). Contract for the port: consume the same
   `/api/console/*` DTO shapes; map `--px-*` tokens to WPF resource
   dictionaries (steel-blue #3056D3 primary, blue-violet accent, status ink/
   soft/border triples, 6/8px radii, 13px/46px-row density); sidebar +
   collapsible rail shell mirrors `shell.tsx`; Fluent 2 focus visuals replace
   the web focus ring.
2. **Android shopkeeper app** — exists at `android-app/`; port the mobile
   patterns from this console (bottom 5-tab nav, stacked cards, status pills)
   to Material 3 with the same token mapping and the same API contracts.
3. **Formal Lighthouse/axe CI runs** — the sandbox has Lighthouse + axe
   configured (`lighthouserc.json`, `@axe-core/playwright`); wire the new `/`
   route into those suites when CI is available.
4. **Real-device verification of physical print flows** — owner-gated (per
   security restrictions: no physical test prints without approval).
5. **Auth wiring for the console in production** — preview mode resolves the
   demo shop directly (documented in `service.ts`); production must gate
   `/api/console/*` behind owner/operator auth (existing `withAuth` can wrap
   the route handlers).
