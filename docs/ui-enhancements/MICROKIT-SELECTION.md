# MicroKit Interaction Selection Matrix — Phase 5

> Reference: https://microkit.co/components (studied 2026-12-01, 59 catalog
> entries). MicroKit is an **inspiration and component reference**, not the
> product design system. Every selected interaction is re-implemented on
> Printelyx SKYLEARn tokens (Sky #3B82F6 accents / Sky Deep #1D4ED8 action
> states, 240ms gentle-spring motion, 16px button radius, 20px card radius,
> Atkinson Hyperlegible). No MicroKit styling (orange/black/neon), no
> wholesale component import — the patterns are adapted, and the shadcn
> registry itself is not added as a dependency.
>
> License note: nothing is copied from MicroKit sources; the implementations
> below are original adaptations of well-known interaction patterns
> (sliding indicators, count-up, progress rings) written against this repo's
> design system, so no upstream license notices are required. If verbatim
> MicroKit source is ever vendored, its MIT notices must be preserved.

## A. Selected — to implement (Phase 6)

| # | MicroKit reference | Printelyx use | Expected benefit | Visual adaptation | A11y / reduced motion | Mobile | Status |
|---|---|---|---|---|---|---|---|
| 1 | Glide Pill Tabs | /find-a-shop List/Map view toggle | Clear active state; feels continuous | Sky pill on --fill track, 240ms transform spring; label colour change | roving tabindex + aria-pressed kept; motion honours prefers-reduced-motion (instant) | Same control, 44px targets | Selected |
| 2 | Sliding Arrow Label | Key journey CTAs: ShopCard "View shop", home hero "Find a print shop" | Affordance that the action navigates forward | Arrow nudges 2px on hover/focus, 240ms ease-out; no colour change (link stays Sky Deep) | Motion disabled under reduced-motion; arrow is aria-hidden | Tap = identical behaviour (nudge is hover-only decor) | Selected |
| 3 | Hover Glide Cards | Shop discovery cards | Selection feedback, premium feel | Existing border+shadow hover gains a -2px translateY lift, 240ms; content never hidden; no layout shift (transform only) | Lift is decor; keyboard focus shows the same shadow/border emphasis | Tap shows the same pressed/selected style (active: scale) | Selected |
| 4 | Count Up Number | Merchant dashboard + admin overview stat values | Live-feeling stats on load | 480ms ease-out count from 0, tabular-nums (no layout shift), Skylearn type scale | aria-live off (numbers are decorative emphasis); reduced-motion → final value instantly; never animates financial totals mid-transaction | Same | Selected (noncritical stats only) |
| 5 | Progress Ring Check | Order tracking timeline step indicators (customer /o/<token> + merchant order view share OrderTimeline) | Status progress legible without colour alone | SVG ring stroke fill 480ms + check morph at completion; Leaf for success steps, Sky for in-flight, Sun reserved (never error) | Ring carries a text label + icon already; stroke animation disabled under reduced-motion; state comes ONLY from backend events | Same component | Selected |
| 6 | Focus Field (adapted) | Shared Clear Input | Calmer, more visible focus | Focus-visible keeps the global 2px Sky Deep ring; adds a subtle --sky-soft background tint while focused (label unchanged) | Pure CSS focus-visible (keyboard-driven); no hover dependency | Native behaviour | Selected |

## B. Already present — verified, no change needed

| MicroKit pattern | Existing implementation | Evidence |
|---|---|---|
| Rolling Number Stepper | `src/components/clear/number-stepper.tsx` — 48px ± buttons, buffered keystroke commits (price never flickers), tabular figures, min/max clamping, disabled bounds | superior to a digit-roll animation (the spec forbids animation interfering with recalculation); unchanged |
| Glide pill (segmented) | `src/components/clear/segmented-control.tsx` — sliding white indicator over a --fill track (200ms), WAI-ARIA radiogroup with roving tabindex | already the glide-pill pattern for print settings |
| Focus rings | global `*:focus-visible` 2px accent ring (globals.css) | the single focus affordance across the app |
| Button loading states | `PrimaryButton` `loading` prop (spinner + disabled) | prevents duplicate submissions (payment CTA requirement) |
| Card hover emphasis | ShopCard hover border+shadow (batch A) | extended with the lift in A3 |

## C. Rejected — with reasons

| MicroKit pattern | Reason for rejection |
|---|---|
| Magnetic / cursor-follow buttons & glow | Cursor-dependent decoration; fails or is meaningless on touch; violates "no glowing neon buttons" and the restraint rule |
| Hold to Delete | Destructive actions must not gain playful/ambiguous gestures — confirmation dialogs stay |
| Neon invert / aurora / layered gradients / shine | MicroKit brand aesthetics; contradict SKYLEARn's flat, soft, professional surfaces |
| Staggered letter text/glow | Decorative; hurts scanability across operational UI |
| Scrub number fields | Explicitly forbidden for pricing inputs — validation precision beats gesture flair |
| Glow Arrow / Subscribe Shine / Whats-new Glow | Glow/shine decor for marketing sites; not a marketplace CTA |
| Hold/long-press anything | Hidden gestures conflict with the touch-target and discoverability rules |
| Preview hover toolbars | Hover-only complexity; mobile gets nothing |
| Confetti / looping animations / autoplay | Forbidden by the motion rules (no unnecessary confetti, no constant loops) |
| Spotlight indicator (hover-follow nav) | Nav must never depend on hover; the merchant/admin sidebars keep static active states (Sky accent), animated only on mount at 240ms |
| Social icon buttons / orbit buttons | Not applicable to this product |
| Secure Purchase Button (copied) | Used as **concept inspiration only**: the payment CTA keeps its existing verified states (loading/disabled/failure with retry guidance; success only after server confirmation). Nothing new is animated around payment truth |

## D. Implementation mapping

| Component (new) | Location | Applied to (Phases 7–9) |
|---|---|---|
| motion tokens + hooks | `src/lib/motion/` | all of the below |
| `SlidingPillTabs` | `src/components/interactions/` | find-a-shop view toggle (consumer) |
| `ArrowCTA` nudge classes | `src/components/interactions/` | ShopCard view-shop link, home hero |
| `CountUp` | `src/components/interactions/` | merchant dashboard stats, admin overview stats |
| `ProgressRing` | `src/components/interactions/` | OrderTimeline step indicators (shared customer + merchant) |
| Card lift / focus tint / upload dropzone polish | CSS in globals.css + StepUpload | discovery cards, shared inputs, upload zone |

Verification per component: unit tests (jsdom-safe logic: count-up timing with
reduced motion, tab keyboard semantics, ring progress math), lint, typecheck,
plus Playwright surface checks via the existing smoke/journey suites
(no regression in behaviour — all controls keep their existing contracts).
