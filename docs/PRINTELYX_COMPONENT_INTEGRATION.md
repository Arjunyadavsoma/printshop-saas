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
