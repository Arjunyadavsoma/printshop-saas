# COMPONENT GUIDELINES — PRINTELYX Operator Console

## Rules of composition

1. **Tokens only.** No raw hex, no Tailwind color utilities in console
   components. Color comes from `--px-*` vars, `status.tsx` pills, or kit
   components. (Verified in review: Save button computed style = the primary
   token value.)
2. **Status = pill, dot + label.** Use the family components
   (`OrderStatus`, `JobStatus`…). Never invent new status semantics or
   color-only indicators. Status color never tints data values (metric numbers
   are neutral ink; tone lives on the icon dot).
3. **Every view** = `PageHeader` → optional filters/metric row → `SectionCard`s
   → content with three mandatory states: loading (`TableSkeleton`/
   `CardsSkeleton`), empty (`EmptyState` with actionable copy), error
   (`ErrorState` with retry).
4. **Data is real.** Fetch via `useConsoleFetch` (stale-while-revalidate) —
   never hardcode sample values. Counts for tabs/badges come from the server
   response, never client-side recounting.
5. **Mutations** go through `useApiAction` (busy state, real toast, error
   surfacing) and refetch affected queries + bootstrap. Destructive actions use
   `ConfirmDialog` with `destructive` styling.
6. **Details live in drawers** (`DetailDrawer`), not pages: eyebrow ("Order
   PX-1041"), title (human identity), KeyValue sections, footer actions that
   follow the entity's real state machine — hide actions that the state
   disallows.
7. **Tables**: `.px-table` inside `overflow-x-auto` on ≥md; below md render
   stacked cards (`md:hidden` list + `hidden md:block` table). Sticky header,
   46px rows, right-aligned numeric columns with `.px-num`, sr-only
   `<caption>`, `th scope="col"`.
8. **Rows are buttons**: `role="button" tabIndex={0}` + Enter key handler;
   chevron affordance; hover row tint.
9. **Money** = `money(paise)` (₹, en-IN grouping). Edit money in rupees,
   store/send paise (`Math.round(r × 100)`).
10. **Relative times** via `RelativeTime` (auto-refresh); exact times via
    `dateTime()` in detail surfaces.
11. **Forms**: label every input (`htmlFor`/aria-label), 34px controls,
    `--px-border-strong` borders, focus ring token. Dirty tracking with
    Save/Reset; Save disabled unless dirty&&!busy; server validation errors
    surface inline + toast.
12. **Remote operations** (device/printer): always render the command
    lifecycle honestly — pending → delivered → executed, with the target
    device named; offline devices get "queued, runs on reconnect" messaging.

## Accessibility requirements

- Semantic landmarks: `main` per view (aria-label = view title), `nav` with
  aria-labels, tables with captions.
- Keyboard: `/` focuses global search; Tab through nav/rows/controls;
  focus-visible ring on everything interactive (`:focus-visible` rule in
  console.css).
- Reduced motion honored (`prefers-reduced-motion` kills animations).
- Touch targets ≥ 36px (icon actions 28px visual with padding, bottom nav
  52px).
- No emoji as icons; lucide-react only, `aria-hidden` on decorative icons.
