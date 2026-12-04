# SCREEN INVENTORY — PRINTELYX Operator Console (post-revamp)

All screens live in the single-page console at `/` (sandbox exposes one route).
Navigation is client-side view switching; every screen is browser-verified.

| Screen | File | Purpose | Key components |
|---|---|---|---|
| Application shell | `components/console/shell.tsx` | Sidebar (collapsible 232→56px), topbar (global search `/`, sync status, notifications, account menu), mobile topbar + bottom tab bar + More sheet, status-bar footer | NavButtons, SyncStatus, MobileTabBar |
| Overview | `views/overview.tsx` | Today's business metrics (6), recent orders, live queue, devices, printer fleet, recent activity | MetricCard, tables, device list |
| Orders | `views/orders.tsx` | Full order list: status tabs w/ API counts, payment + period filters, search; mobile stacked cards / desktop table | CountTabs, SearchInput, OrderDetailDrawer |
| Order detail (drawer) | `views/order-detail.tsx` | Status summary, pickup-code callout, files, print jobs, activity timeline, lifecycle actions (confirm payment → start printing → ready → collected, cancel) | DetailDrawer, ActivityTimeline, ConfirmDialog |
| Print Queue | `views/queue.tsx` | Tabs: Waiting / Processing / Completed / Failed / Outcome uncertain / All; hold/release/retry/cancel with confirmations; outcome-unknown shows "Verify first" (no blind retry) | JobStatus, IconAction |
| Printers | `views/printers.tsx` | Fleet metrics, Shop→Device→Printer hierarchy table, detail drawer: rename, default routing (B&W/color), enable/disable, refresh-on-device; real DeviceCommand lifecycle notes | PrinterStatus, DeviceGroup |
| Devices | `views/devices.tsx` | Device cards + workload, detail drawer: rename, enable/disable, remote commands (refresh printers, diagnostics) with per-device command history | DeviceStatus, CommandStatus |
| Customers | `views/customers.tsx` | Directory metrics, search, table with real order aggregates, detail drawer | (subagent 10-a) |
| Reports | `views/reports.tsx` | 7/14/30-day range, 4 metric cards, div-based revenue bar chart with ₹ axis, by-status / top customers / payment methods | (subagent 10-a) |
| Pricing | `views/pricing.tsx` | Per-page rate editor (slabs, add/remove rules, active toggles), add-on services, billing behavior; dirty tracking + validation | (subagent 10-b) |
| Shop Settings | `views/settings.tsx` | Profile, payments, availability (accepting orders / open), hours; diff-only PATCH, paused-warning banner | (subagent 10-b) |
| Notifications | `views/notifications.tsx` | All/unread tabs, mark-all-read, per-kind icons, unread highlighting, click-to-read | (subagent 10-c) |
| Diagnostics | `views/diagnostics.tsx` | Device sync status cards, remote command history table, audit trail timeline | (subagent 10-c) |
| Account | `views/account.tsx` | Profile editing, honest sign-in-security note, staff list | (subagent 10-c) |

Server layer: 15 API route files under `src/app/api/console/*`
(bootstrap, orders + [id] + action, printers + [id], devices + [id],
queue, jobs/[id]/action, commands, customers, pricing, notifications,
reports, settings, audit, account) — all backed by Prisma with audit
logging on mutations.
