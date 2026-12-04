# COMPONENT INVENTORY — PRINTELYX Operator Console

## Design system core (`src/components/console/`)

| Component | File | Notes |
|---|---|---|
| Tokens | `console.css` | `--px-*` CSS variables: brand (primary steel blue, violet accent), neutrals, status (ink+soft+border per level), radii, shadows, focus ring, motion |
| StatusPill + 6 status families | `status.tsx` | OrderStatus, PaymentStatus, PrintStatus, JobStatus, DeviceStatus, PrinterStatus, CommandStatus — dot+label, live pulse for active states |
| ConsoleProvider / useConsole / useConsoleFetch | `data.tsx` | Context (view routing, bootstrap data, online state, last-synced), per-URL stale-while-revalidate fetch cache, 20s background bootstrap poll (paused when tab hidden) |
| Shell | `shell.tsx` | Desktop sidebar (collapsible, tooltips in rail mode, badge counts), topbar (global search + `/` shortcut, sync status, bell, account dropdown), mobile bottom tabs + More sheet, sticky status footer |

## Kit primitives (`kit.tsx`)

PageHeader · MetricCard (tone dot on icon, neutral values) · SectionCard ·
EmptyState · ErrorState (retry) · TableSkeleton · CardsSkeleton · SearchInput ·
RelativeTime (auto-refresh 30s) · CountTabs (role=tablist with counts) ·
DetailDrawer (Sheet, eyebrow/title/footer) · ConfirmDialog (AlertDialog,
destructive variant) · useApiAction (fetch+toast+busy) · ActivityTimeline ·
KeyValue · Chip · ColorModeChip (dot+label) · money() (₹ en-IN tabular) ·
formatBytes · relativeTime · dateTime · timeOnly.

## Views

See SCREEN-INVENTORY.md. Composition rules: every view = PageHeader →
(filters/metrics) → SectionCard(s) → table-or-cards with loading/empty/error
states; drawers for details; ConfirmDialog for destructive actions.

## Server components (`/api/console/*`)

15 route files; shared service layer `src/lib/console/service.ts` (DTOs +
mappers + audit/notify helpers) and `http.ts` (ok/fail envelope, slab
validation). Mutations: order state machine (validated transitions, OrderEvent +
AuditLog + Notification), printer patch (rename/enable/default + DeviceCommand),
device patch + allowlisted commands, job actions (retry refused for
outcome_unknown with explanatory 409), pricing full-replace with validation,
settings diff-patch, notifications read, account profile.

## Reused (not duplicated)

shadcn/ui: sheet, alert-dialog, dropdown-menu, tooltip, button, input, select,
switch, skeleton. lucide-react icons. sonner toasts (global Toaster).
No new dependencies were added for the console.
