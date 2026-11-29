# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The print-shop owner ("shopkeeper") running a local print business in India: the person at the counter who takes orders, runs the printers, and collects payment. They work from a desktop or laptop at the shop for most of the day, with a phone (and sometimes a tablet) for monitoring away from the desk. [primary user user-pinned as shopkeeper-only scope; work situation inferred from repository evidence]

This design context covers the shopkeeper only. The product also serves consumers (who upload documents and pay by UPI) and platform admins, but both are explicitly out of scope here. [user-pinned]

## Product Purpose

Printelyx is a local print marketplace: customers upload documents to a nearby shop, configure printing, and pay by UPI; the shopkeeper turns those orders into printed, collected, paid orders. For the shopkeeper, success means every order is visible and actionable within seconds of arriving, payment state is never in doubt, and production status is always current — without phone calls, WhatsApp threads, or screenshot-based payment reconciliation.

## Positioning

Printelyx replaces ad-hoc order intake with one accountable console: a realtime order feed (Socket.IO, one room per shop), an audited payment-event ledger (signed webhook events, one row per provider event, tenant-isolated), a five-step order status flow, and automatic printing through paired companions (PrintEXE on Windows, an Android app). A neighboring product could copy a dashboard; it could not copy the verified payment audit trail plus the paired-device print pipeline.

## Operating Context

- The shopkeeper keeps the console open all day, often on a second monitor; realtime events (order:new, order:ready, order.paid, order:cancelled) arrive without refresh.
- Orders move through a fixed status flow: awaiting_payment → paid → printing → ready → collected, with cancelled/refunded as terminal side-states. [confirmed in code]
- Money is shown in INR everywhere; stored as integer paise, formatted with formatINRFromPaise.
- Printers are driven by paired device companions (PrintEXE on Windows, Android app) that claim jobs from a durable queue and report results back, or printed from the browser.
- The shop's timezone is Asia/Kolkata unless the shop says otherwise. [inferred from code]
- UI language is English. [inferred from code]

## Capabilities and Constraints

- Shopkeeper routes live under /shop/*: dashboard (Today), orders (with date/payment/sort filters), print jobs, payments, customers, services, devices, printers, reports, staff, billing, settings, plus login/register/password-reset. [confirmed in code]
- Realtime shop feed: JWT-authenticated socket, one room per shop, events order:new / order:ready / order.paid / order:cancelled. [confirmed in code]
- Payment events: tenant-isolated, paginated, searchable ledger (GET /api/v1/shops/me/payment-events). [confirmed in code]
- Multi-tenant isolation: every query is scoped by shopId from the shopkeeper JWT. [repo rule]
- No mock data in production paths: dashboards show only backend-supported metrics; an empty shop shows real zeros. [repo rule]
- Money is integer paise; no floats. [repo rule]
- Shell contract: every /shop/* route renders inside one shared shell; the shell mounts the page exactly once (single-mount), switching chrome by breakpoint with CSS visibility only. [confirmed in code]

## Brand Commitments

- Premium enterprise SaaS character: a mature, calm, structured business platform — not a startup landing page. [user-pinned]
- Steel-blue brand identity with blue-violet interactive accents, implemented as the --shop-* token set in src/app/globals.css (canonical spec: docs/PRINTELYX-SHOPKEEPER-VISUAL-IDENTITY.md). [user-pinned]
- Desktop-first shopkeeper workflows; mobile and tablet remain fully usable, with no functionality removed on small screens. [user-pinned]
- One console: consistent typography, spacing, colors, and components across every shopkeeper screen. [user-pinned]
- Inter is the UI typeface. [existing implementation]

## Evidence on Hand

- Live production app: https://printelyx.cc.cd, served from this repository (github.com/Arjunyadavsoma/printshop-saas). [verified earlier in this project]
- Implemented shopkeeper surfaces: src/app/shop/** with the shared shell at src/components/clear/shop-shell.tsx; status pills, payment badges, order timeline, payment-event audit table.
- Real APIs behind every screen: /api/v1/shops/me/** including orders, agents, analytics, payment-events.
- No customer testimonials, case studies, or benchmark numbers exist; future surfaces must not fabricate them. [repo rule]

## Product Principles

1. Operational clarity first: a shopkeeper must scan, decide, and act in seconds. Density is welcome; confusion is not.
2. Truth over decoration: only real data. Statuses, counts, and money are never visual guesswork.
3. One console: every shopkeeper route shares the same shell, tokens, and interaction language.
4. Speed is the feature: realtime updates, keyboard-friendly controls, minimal clicks from alert to action.
5. Desktop-first, every screen: designed at 1280px and up; smaller screens adapt without losing function.

## Accessibility & Inclusion

- WCAG 2.1 AA is the working baseline. [inferred standard]
- White on steel #334E68 clears 8:1; inactive sidebar labels (white at 72% over steel) clear 4.5:1; white on accent #5B4BC4 clears 6:1. [computed from token values]
- Status is conveyed by labeled pills, never color alone; navigation marks the active item with aria-current. [confirmed in code]
- Visible keyboard focus on every interactive element; touch targets stay comfortable on mobile. [repo rule plus standard]
