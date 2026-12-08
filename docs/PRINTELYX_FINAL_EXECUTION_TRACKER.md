# PRINTELYX FINAL EXECUTION TRACKER

Central progress tracker for the platform-revamp execution program.
Every entry: Finding → Root cause → Implementation → Files → Test →
Result → Remaining limitation. Commit refs added per landing.

Verification levels used throughout: **[LV]** local dev server ·
**[CI]** GitHub Actions · **[BR]** browser-verified ·
**[BLK-OWNER]** blocked pending owner input.

---

## Phase 0 — Baseline (complete)

| Task | Result |
|---|---|
| SaaS repo state | `main` @ 28c931c (design-revamp pass) — verified |
| PrintEXE state | `main` @ cf2a267 · **v1.1.0 RELEASED** (5 artifacts incl. win-x64 ZIP + SHA256SUMS) · windows-build + msi-validation green **[CI]** |
| Route map | 57 page routes inventoried (`docs/PRINTELYX_WEBSITE_DESIGN_AUDIT.md` §B) |
| Test baseline | lint 0 errors / 21 pre-existing warnings · tsc clean |

## Phase 1 — P0 website corrections (this session)

### 1.1 Support ticketing system

- **Finding**: No ticket system existed — support was env-gated email/WhatsApp links (hidden when unconfigured) plus "call the shop".
- **Root cause**: P0 gap from the platform audit; support-config existed but no persistence or workflow.
- **Implementation**: `SupportTicket` model (Prisma + idempotent prod SQL `ensure-support-ticket-tables.sql` wired into `vercel-build.sh`); `SupportTicketRepository` (crypto-random `PX-SUP-XXXXXX` ref + 128-bit access token; email alone never reads a ticket); public API `POST/GET /api/v1/support/tickets` (rate-limited 5/10min create, 20/5min lookup; honeypot; generic 404 on mismatch); admin API `GET /api/v1/admin/support/tickets` + `PATCH …/[id]` (withAdminAuth; status lifecycle open→in_progress→waiting_customer→resolved→closed; audit-logged; access token never returned to admins); customer form + status-check panel on `/contact`; admin inbox at `/admin/support` (nav: Operations → Support Tickets).
- **Files**: `prisma/schema.prisma`, `scripts/ensure-support-ticket-tables.sql`, `scripts/vercel-build.sh`, `src/lib/repositories/support.repository.ts`, `src/lib/repositories/index.ts`, `src/app/api/v1/support/tickets/route.ts`, `src/app/api/v1/admin/support/tickets/route.ts`, `src/app/api/v1/admin/support/tickets/[id]/route.ts`, `src/app/contact/page.tsx`, `src/app/contact/ticket-form.tsx`, `src/app/admin/support/page.tsx`, `src/app/admin/layout.tsx`.
- **Tests [BR]**: API — create 201 with ref+token; lookup valid 200; wrong token → generic 404 (no existence disclosure); honeypot → 400; invalid payload → 400. Browser — full form submit → "Ticket received" card with ref + one-time access code. lint 0 errors, tsc clean.
- **Result**: Working end-to-end ticket flow locally.
- **Limitations**: Email notification NOT implemented (no provider configured — honestly disclosed in the UI: "operator will still see your ticket"). Attachments not accepted (secure handling not yet built — deferred deliberately). Production table creation rides the next deploy's build script **[BLK-OWNER: deploy]**.

### 1.2 Wrong links

- **Finding**: "Find a shop" on `/how-it-works` and `/download-app` (nav + footer) pointed to `/` instead of `/find-a-shop`.
- **Root cause**: Homepage-first legacy links.
- **Implementation**: 3 link targets corrected (how-it-works ×1, download-app ×2).
- **Tests [BR]**: both pages load clean; links now target `/find-a-shop`.

### 1.3 File-format consistency

- **Finding**: Client accept lists advertised unsupported formats (`.ppt`, `.xls`, `.tif`, `.tiff` — server `normalize.ts` rejects them) and labels omitted supported `.doc`.
- **Root cause**: Lists drifted from the server truth (`detectKind` + `OFFICE_EXT_TO_ARG`).
- **Implementation**: Canonical list = **PDF, JPG, PNG, WebP, HEIC, DOC, DOCX, PPTX, XLSX** (50MB) — `StepUpload` accept fixed (removed dup `.doc`, `.ppt/.xls/.tif/.tiff`, added `.heif`), dropzone label + walk-in error message now include DOC.
- **Files**: `src/components/studio/steps/StepUpload.tsx`, `src/components/clear/upload-dropzone.tsx`, `src/app/shop/walk-in/page.tsx`.

### 1.4 Delivery-time claims

- **Finding**: Universal "ready in 10–20 minutes" promises on tracking, help, gallery, hero (5 spots).
- **Root cause**: Universal copy standing in for shop-specific estimates; no shop prep-time field exists.
- **Implementation**: Replaced with honest, clearly-estimate language pointing at live tracking ("Ready times vary by shop and workload — this page updates live"). Shop-reported prep-time remains future work (needs schema + shop UI).
- **Files**: `src/app/o/[token]/page.tsx` (4), `src/app/help/page.tsx`, `src/components/clear/gallery.tsx`, `src/components/homepage/hero-visual.tsx`.

### 1.5 Commission-claim qualification

- **Finding**: "0% commission" stated without disclosing that shop subscription plans exist.
- **Implementation**: All 7 claims qualified — "0% commission **on orders** (shop plans may apply; billed to the shop, never added to customer prices)". Help FAQ now explains the customer-vs-shop distinction explicitly.
- **Files**: shop/login, shop/register, shop/payment-verification, shop/shop-profile, help, about.

### 1.6 About page rewrite

- **Finding**: Placeholder 3-row card with unqualified claims.
- **Implementation**: Six honest sections (what it does, how customers use it, how shops participate incl. subscription disclosure, how payments work, how documents are handled, what Printelyx is NOT) — zero invented company facts (no founding date, headcount, testimonials).
- **Test [BR]**: page loads clean, all links live.

## Phase 2+ — Remaining program (not started this session)

Phases 2–10 of the program brief (PrintEXE 7-item navigation consolidation, order-token hardening, UTR matrix, upload audit, headers, retention, SEO, Android release security, E2E) are pending. PrintEXE side stands at v1.1.0 with CI green; its 11-page shell maps to the new 7-item brief by consolidation (Print Jobs→Print Queue detail, Sync Center/Diagnostics→Settings/Overview, Notifications→Activity & Alerts) — that restructure is the first Phase-2 task.

## Owner-input gates (blocking)

1. Support email + WhatsApp values (env `NEXT_PUBLIC_SUPPORT_EMAIL` / `_WHATSAPP`) — controls hidden until set.
2. Production deploy of the ticketing table (vercel-build ensure script).
3. Legal entity/registered details for Terms/Privacy rewrite (Phase 4).
4. Android release keystore custody decision (Phase 7).
