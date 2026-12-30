# Feature Parity Roadmap — OmniScope ↔ Omnevum

Owner direction (2026-12-30): *"Eventually I need you to reach feature parity with Omnevum, at a minimum, while staying ultra high-tech hi-fi modern."*
Scope decision (owner, 2026-12-30): **full parity, all families**. This file records the direction and the gated method. It authorizes no packet by itself.

## Cleanroom law (non-negotiable)

Parity means **behavioral coverage reimplemented originally** in OmniScope. Never copy Omnevum code, assets, dependencies, configuration, copy, branding, or data (AGENTS.md rule 1; constitution rule 1). The inventory source is the public Omnevum register read 2026-12-30 and recorded in the rc5 handover MPES §5 reference register (not reproduced in the adopted MPES §5, which contains architecture and invariants only) — re-verify identity, licence, and current revision at each packet entry from primary sources; metadata coverage establishes no feature parity by itself.

## Scope

All Omnevum job families are in scope for the end state: World / Place, Life, Money / food, Learn / work, Tools, Play / music, plus Library holdings and hub extras (families per the rc5 handover §5 register summarized above). OmniScope's own mission (MPES §2) remains the center of gravity: briefing, place, decisions, history, and private practice stay the spine every absorbed capability connects to — parity is reached by extending that spine, not by importing foreign applications wholesale.

## Method (per capability, no exceptions)

1. **Inventory** — one row per Omnevum capability: job it does, audience, inputs/outputs, existing OmniScope coverage (full / partial / none).
2. **Classify** — `absorb` (buildable inside OmniScope invariants), `link-out` (capability stays external; the user exits manually outside the app by copying the citation — no in-app anchor, per MPES §6 — never a prefilled handoff from private mode), or `reject` (incompatible by design — see below), each with a stated reason.
3. **§12 gates** (MPES §12) per absorbed capability: distinct job vs the existing Omnevum app (OmniScope must add measurable value: privacy, offline, trust, integration), five matched comparisons vs existing/no-build, explicit measurable advantage, rights + privacy + cost evidence, maintenance owner, acceptance tests, reversible removal. Owner approval before implementation.
4. **Packets** — dependency-ordered P8+ packets in MPES §8 style: red oracle first, minimal green, negative controls, browser/device evidence proportional to risk, provenance + receipt rebinding. No big-bang imports; one capability slice at a time.

Proposed sequencing (each phase separately owner-approved): Phase 0 inventory + classification table (docs only) → Phase 1 adjacent capabilities (World/Place/Learn-adjacent depth) → Phase 2 Life/Tools → Phase 3 Money/Play. Sequencing is a proposal until the owner approves the Phase 0 table.

## Incompatible by design (parity ≠ copying constraints away)

The following Omnevum-adjacent patterns **stay out** unless a future owner-approved MPES revision changes the invariant itself: accounts/cloud sync and hosted personal databases; live tile/feed fetching from the client (publisher-snapshot transport invariant stands); scraping subscriber sessions; embedded credentials; tracking/analytics/ads; cloud AI inference; silent relaxation of the dual-origin privacy architecture. For these jobs parity means the capability exists through OmniScope-shaped means (local-first, static, offline-capable) or as a deliberate link-out — never by weakening constitution rules 1–5.

## Ultra high-tech, hi-fi modern bar

- **Technology:** ADR-003 rule — newest *qualified* technology per layer (exact pin, licence read at source, ≥14-day release age unless security fix, no runtime network calls, shipped with the app, removable). Qualified beats merely new; each adoption passes the roadmap's packet gates.
- **Craft:** premium observable quality — typography, motion (reduced-motion honoured), globe-class visuals where they serve the job, instant offline behaviour, visible state, undo/confirmation discipline (MPES §4). Quality is demonstrated by browser QA, visual-diff baselines, and device evidence, not adjectives.
- **Budgets:** constitution rule 4 targets (bundle, Lighthouse, cache) are reported always and must be met — or owner-accepted changed — before any public release. New capabilities may not regress the public-release perf gate silently; the receipt's `publicReleaseStatus` stays the arbiter.

## Status

Direction recorded 2026-12-30. No parity packet is authorized yet. Next step when the owner calls it: Phase 0 inventory + classification table for approval. Existing-product jobs remain with their current owners until a packet explicitly absorbs one (MPES §5).
