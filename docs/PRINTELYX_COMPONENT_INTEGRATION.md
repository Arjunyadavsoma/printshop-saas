# PRINTELYX COMPONENT INTEGRATION

Decision record for the five candidate repositories, per the integration
rules (inspect source → verify license → check compatibility → check for
existing equivalents → adapt → test). All five were **shallow-cloned and
read directly** (licenses quoted from the checked-out files, not from
memory or READMEs).

## Summary

**No code from the five repositories is adopted in this pass.** Every
candidate failed a gate that the integration rules define — most commonly
the *real-backend* gate ("never present simulated AI as functional") or the
*existing-equivalent* gate. The decisions below are final for this pass and
revisitable only when their blocking condition changes (e.g. a genuine AI
backend ships, or a need emerges that an existing component cannot cover).

## Decision matrix

| Repo | License (verified) | What it offers | Printelyx equivalent today | Decision | Blocking reason |
|---|---|---|---|---|---|
| `vercel/ai-elements` | Apache-2.0 (LICENSE, © 2023 Vercel) | Message, Conversation, PromptInput, CodeBlock, Reasoning, Tool, Sources, Attachments, JSXPreview (React/Next, Vercel-AI-SDK-shaped streaming contracts) | **None — no AI backend exists** | **REJECTED** | Printelyx has no LLM/chat backend; no `/api/ai/*` surface; adopting the components would require fabricating responses or shipping dead UI. Revisit only when a real AI feature is specced and its backend exists. |
| `assistant-ui/tool-ui` | MIT (LICENSE.md) | Structured tool-result UIs: approvals, interactive forms, tables, charts, media cards | **None — no tool-calling backend** | **REJECTED** | Same real-backend gate. Tool components must render genuine tool results; a printing platform with no agent backend would only ever show mocks. |
| `ibelick/prompt-kit` | MIT (LICENCE.md) | Chat primitives: PromptInput, Message, ChatContainer, ResponseStream, scroll behavior | **None — no conversational backend** | **REJECTED** | Streaming/cancellation/retry semantics require a live model endpoint. Anything built now would be a non-functional shell; the brief forbids fake typing/fabricated responses. |
| `nolly-studio/cult-ui` | MIT (LICENSE.md) | Kanban board (`registry/default/ui/kanban-board.tsx`), carousels, motion components | **Kanban already exists natively** — `/shop/orders` ships a working kanban + table dual view (built against the real order-status machine, previous pass) | **REJECTED** | Existing-equivalent gate: replacing working order-board code with a registry dependency adds bundle weight and a second dialect for zero user gain. Motion pieces rejected under the "use motion sparingly" rule — current Framer usage already covers transitions. |
| `tejas0111/ai-chat-widget` | MIT (LICENSE, © 2026 Tejasvi Sharma) | Floating support widget launcher + panel (plain HTML/CSS/JS, `src/assets/js/script.js` is 121 lines of DOM toggling; **ships no AI of any kind** — it is a static demo shell) | `/help` (help center with real articles) + `/contact` (real contact workflow) | **REJECTED** | The upstream widget has no backend and demonstrates canned behavior; bolting it on would violate the no-fake-AI rule. The *pattern* (floating launcher, isolated styles, mobile-safe positioning, Esc-to-close) is recorded below for a future genuine implementation wired to a staffed support channel. |

## Pattern bank (adopted ideas, not code)

Kept on file for when their blocking condition clears — each must still pass
a real-backend review before any code lands:

1. **Floating support launcher** (from ai-chat-widget): launcher button,
   panel, keyboard accessibility, isolated CSS, mobile-safe inset. Blocks on:
   a real support channel (staff presence or ticket backend). Until then
   `/help` + `/contact` remain the support surface.
2. **Streaming chat surfaces** (from prompt-kit / ai-elements): only when a
   Printelyx AI feature is specced, backend-first, with auth + rate limits +
   cancellation. The z-ai-web-dev-sdk path exists in the sandbox for
   prototypes but **production Printelyx runs on Vercel with no AI
   provider** — that is a product decision, not a UI one.
3. **Kanban polish** (from cult-ui): our native board already covers
   drag-free status lanes; revisit only if operators request drag-reorder
   AND the backend gains a position-write endpoint.

## What this pass actually improved instead

Removing the five candidates concentrated the work where users feel it:
- Eliminated the generic-template patterns on the consumer surface
  (decorative hero, repeated CTAs, identical card rows) — see the design
  audit §C.
- Unified the three portal identities through existing tokens
  (`--sky-deep` / `--shop-steel`+`--shop-accent` / admin steel+violet)
  with zero new dependencies.
- Tightened tables, forms, empty/error/loading states across portals using
  the existing `clear` + shadcn/ui libraries.

No new packages were added to `package.json` in this pass — bundle size and
dependency surface are unchanged.

---

## Addendum — component-level research (second pass, verified from source)

A deeper research pass re-read all five repositories (shallow clones at HEAD)
and produced **per-component** verdicts for the moment a real AI backend
ships. This does not change the decision above — no code is adopted while
no AI backend exists — it refines the "what exactly to copy when the
condition clears" plan. All component names below were verified in the
repos' source trees (not from marketing copy).

### Repository state notes

| Repo | Verified at | Maintenance signal |
|---|---|---|
| `vercel/ai-elements` | `6a8870c` (2026-12-07) | ⚠️ README announces deprecation (end of Nov 2026) — the project migrates into shadcn/ui as "AI Elements". Copy-paste code remains usable; prefer the shadcn-hosted registry when it lands. |
| `assistant-ui/tool-ui` | `49a8702` (2026-08-31) | Active. 27 components, each with a colocated Zod schema + `safeParse*()` helper. |
| `ibelick/prompt-kit` | `5a94966` (2026-09-28) | Active. 21 components; **zero AI-SDK coupling** — it defines its own `ToolPart` type locally. Best architectural match for a z-ai-backend app. |
| `nolly-studio/cult-ui` | `d71b142` (2026-10-28) | Very active (155 components). General motion library, not AI-specific; some components pull non-Radix deps (`@base-ui/react`, WebGL shaders, `cobe`). |
| `tejas0111/ai-chat-widget` | `197b85a` (2026-01-21) | Dormant single-author demo; 6.8 KB vanilla JS with canned replies. Reference only. |

### Per-component adoption plan (when the backend gate clears)

**Consumer document-prep assistant** (files → prep plan → checkout):
prompt-kit `ChatContainer`+`ScrollButton`, `Message`(+parts), `PromptInput`,
`FileUpload`, `PromptSuggestion`, `ResponseStream`+`useTextStream` (ADOPT —
zero-dep or single-dep pieces that match the client-fetch pattern); tool-ui
`OrderSummary` (ADOPT — its Zod schema is a 1:1 fit for a print order:
items + qty + tax/shipping/discount/total), `ApprovalCard`/`OptionList`/
`QuestionFlow` (ADAPT — rewire the assistant-ui receipt callbacks to our
API), `ImageGallery` (ADAPT — proof-page preview strips).

**Shopkeeper troubleshooting assistant**: prompt-kit `Steps`, `Tool`,
`ThinkingBar`, `Reasoning`, `Markdown`, `SystemMessage` (ADOPT); tool-ui
`ProgressTracker`, `Plan`, `Terminal` (ADOPT — device-log output; dep
`ansi-to-react`), `Chart` (pin recharts 2.15.4 to match shadcn chart).

**Admin diagnostics summaries**: tool-ui `StatsDisplay`+`Sparkline`,
`DataTable` (ADOPT — zod-only deps), ai-elements `TestResults` (ADAPT —
restyle from test-suite schema to printer/device diagnostics) and
`SchemaDisplay` (ADOPT — structured AI output inspection).

**Queue/portal motion** (no AI backend needed, but fails the
existing-equivalent gate today): cult-ui `sortable-list` (motion-only dep)
for print-queue drag-reorder IF the backend gains a position-write
endpoint; `dynamic-island` for order-status pills; `rolling-number` for
live counters; `onboarding` for first-run flows.

### Dependency-conflict action items (for the future spike PR)

1. All four shadcn-based libraries import from `motion` v12 (the rebranded
   framer-motion). Printelyx has framer-motion installed — on paste, sed
   `motion/react` → `framer-motion` (same API, same author) OR add `motion`
   and standardize. Recommendation: keep `framer-motion`, rewrite imports.
2. ai-elements files import types only from `ai` v6 (`UIMessage`,
   `ToolUIPart`) — after copying, delete those imports and use local types
   (prompt-kit's `Tool` already does exactly this).
3. tool-ui targets **zod 4**; align the app's zod before copying schemas.
4. Avoid-dep list unless a specific component justifies it:
   `@base-ui/react`, `@paper-design/shaders-react`, `cobe`, `@hugeicons/*`,
   `@pierre/diffs`, `@xyflow/react`, `@rive-app/*`, `media-chrome`.

### Explicit REJECTS confirmed by the second pass

- ai-elements voice set (Rive WebGL), workflow canvas set (`@xyflow/react`
  ≈150 KB), dev-tool set (IDE aesthetics), `ModelSelector` (backend model
  is fixed).
- tool-ui `GeoMap`/`WeatherWidget`/social-post mockups (`InstagramPost`,
  `LinkedInPost`, `XPost`), `LinkPreview`, `MessageDraft`.
- prompt-kit `JSXPreview` — executes model-generated JSX via
  `react-jsx-parser`; XSS-shaped risk, no print use case.
- cult-ui `globe`, `prompt-composer` (WebGL shaders + base-ui for what
  prompt-kit covers), `floating-panel`/`side-panel`/`expandable` (shadcn
  Sheet/Drawer already cover), illustration/marketing decoration families.
- ai-chat-widget `dist/ai.js` — vanilla-JS canned-response demo; embedding
  it would be the opposite of the z-ai-backend pattern. Rebuild the
  floating-support pattern in-app (Sheet + framer-motion + prompt-kit)
  when a staffed support channel exists.
