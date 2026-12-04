# PERFORMANCE REPORT — PRINTELYX Operator Console

Method: implementation-level analysis + server timing from the dev log. A
formal Lighthouse run was not executed in this environment (Lighthouse CI
config exists at `lighthouserc.json` and can be wired to `/` later — see
REDESIGN-ROADMAP.md).

## Bundle discipline

- **Zero new dependencies** for the console: shadcn/ui + lucide + sonner
  (all pre-installed). No chart library — the Reports revenue chart is
  div-based bars (~40 lines vs recharts' weight on the bundle).
- Single-page view switching: no route transitions, no per-view code
  splitting needed at this size; view components are small (150–550 lines).
- `next.config` retains aggressive immutable caching for static chunks.

## Network behavior (measured from dev log + network observations)

- Initial load: 1 bootstrap call (`/api/console/bootstrap`, ~40–70ms server
  time) covers shell + overview: shop, metrics, devices, printers, recent
  orders, notifications, queue preview.
- View switches use per-URL stale-while-revalidate cache — revisiting a view
  renders instantly from cache, refreshes in background.
- Bootstrap polls every 20s **only when the tab is visible**
  (`document.visibilityState`), keeping badges live without idle waste.
- Server endpoints return aggregates (counts computed in SQL/Prisma
  `groupBy`/`count`), not raw lists to be counted client-side — the legacy
  portal's "fetch 200 orders and count in JS" pattern is gone.
- All list endpoints bounded (`take` limits: orders by window ≤90d, queue 200,
  notifications 60, commands 30, audit 100).

## Rendering

- Tables render ≤~60 rows in practice (seeded dataset: 16 orders, 13 jobs);
  no virtualization needed; sticky headers are pure CSS.
- Relative times re-render on a 30s interval per component (cheap state tick),
  not per-second timers.
- Animations are opacity/transform-only, 150–180ms, `prefers-reduced-motion`
  respected.
- No layout-shift sources: skeletons reserve space; font-display swap on the
  preloaded faces.

## Server-side

- SQLite reads are indexed (schema carries `@@index` on shopId/status paths
  used by every console query).
- Mutations use transactions where multi-row consistency matters (order
  lifecycle, printer defaults, pricing replace).
- Dev-mode Prisma query logging (`log: ['query']`) is dev-only and does not
  run in production.

## Windows / Android performance

Out of scope in this sandbox (no WPF/Android runtime) — startup/responsiveness
targets are documented as pending in REDESIGN-ROADMAP.md.
