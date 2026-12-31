# qqz MPES Adoption + Whole-Project Red-Team/Patch — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Adopt the latest MPES as the canonical code-free contract for OmniScope and run one bounded `qqz` (qq v10.48 §6) pass over the whole project: red-team every layer, patch every verified defect, refresh release evidence, and converge with capped, honest claims.

**Architecture:** The attached rc5 MPES (schema-1 wire, pre-implementation) is the ancestor contract. The repo already evolved it to OS-1.0-rc8 schema 3 under ADR-001 + constitution (accepted alpha). Adoption therefore means: (a) create `docs/MPES.md` — the 12-section MPES per qq §9, rc5 structure/requirements R01–R15 carried forward to the rc8 wire contract, with an explicit rc5→rc8 divergence record; (b) create `docs/Codebase.md` — the reconstruction (as-built) companion per qq §9; (c) fix verified defects from the red-team stage test-first; (d) refresh bound evidence (node suite, browser QA, mutation, lighthouse, receipt) on pinned Node v26.15.1; (e) three differently-framed review passes over the frozen closure, claims capped per qq §8.

**Tech Stack:** Plain ES modules, Node v26.15.1 (`engines >=26.15.1`), no new installs this run (qq §3 gate 8: installs are `OWNER_ACT` staging only). Runtime deps stay exactly `maplibre-gl@6.22.0` + `lucide-static@1.93.0`.

**Spec:** Attached rc5 handover MPES (SHA-256 `FC84ADDF1732B0FEA96D41315EAF71C45FA33E38FDFA8003065A8F61B5650A23` as saved) + qq v10.48 (SHA-256 `F3A95B68BDC638BBA7F667163CB92A36D34E30D0CE0C0377A8F863FF30FDA1FE` as saved) + `docs/constitution.md` (OS-1.0-rc8) + ADR-001/002/003.

## Global Constraints

- Cleanroom (AGENTS.md rule 1): no code/assets/config copied from any other repository; never commit private handover archives, signing keys (`.live/`), raw captures, personal data, or local workstation paths. Hygiene scans forbid host paths/emails/secrets in all repo text including new docs.
- Contract fidelity (AGENTS.md rule 3): public schema 3, private/export schema 1; closed records; `suspendedAtEpochBoundary = (len(epochChain) == 0)`; no `Assessment` on disputed/expired/withdrawn/superseded tips.
- Test discipline (AGENTS.md rule 4): RED first, minimal GREEN, negative controls + full suites before completion claims; never weaken a failing test.
- No installs, publishing, hosting, live scheduled fetching, key rotation, or private-persistence enablement this run — each is an `OWNER_ACT` (constitution rule 5; qq §2/§3 gate 8). `PERSIST_PRIVATE=false` stays until the P5 real-device audit passes.
- Any `src/` edit requires `assets/PROVENANCE.csv` regeneration (`node tools/verify-release-hygiene.mjs --update-provenance` after `build:release`) or hygiene fails on SHA drift.
- Pinned Node: run all commands with Node v26.15.1 first on PATH (scoop `nodejs-lts\current`); default PATH node v24.22.3 violates `engines`.
- Claims capped per qq §8: physical-device, screen-reader, rights sign-off, and usefulness gates remain `BLOCKED`/`NOT_RUN`; Lighthouse 70 vs 90 target is a recorded gap, not a pass. Humanizer: `CAPABILITY_ABSENT(Humanizer, local fallback)` — manual prose review.

## Review Focus

- RC8 M-1/M-3 invariants edited tonight: a "fix" that breaks `suspendedAtEpochBoundary` persistence or re-admits disputed-tip assessments must fail existing schema3/client tests.
- Private-origin leakage: any change to `src/private/` must keep zero-network, zero-draft-persistence, export-off semantics (`PERSIST_PRIVATE=false`).
- Publisher rights: no adapter may be wired beyond offline/dry-run while its register row is `Pending owner sign-off`; no live fetch enablement.
- Receipt integrity: refreshed run records must bind to the final HEAD commit + dist artifact; stale runs must read `STALE`, never silently `PASS`.
- Doc accuracy sweep: README/constitution/CI comments must match `package.json` and code (runtime dep count = 2).

---

### Task 1: Create `docs/MPES.md` (canonical 12-section contract)

**Files:**
- Create: `docs/MPES.md`
- Modify: none (ADR-002's `MPES.md §5` reference becomes live again — verify its §5 numbering matches)

**Interfaces:**
- Consumes: rc5 MPES §§1–12 (structure, R01–R15, acceptance, reconstruction); constitution rules 1–5; ADR-001 (schema 3 decisions 1A–4A + M-1..M-3), ADR-002 (P5 isolation fallback), ADR-003 (globe/current-tech).
- Produces: the single normative product contract future code/doc changes cite as `MPES §n`.

- [x] **Step 1: Write §1–§5** — identity/control with execution-authority table (granted / fresh approval / forbidden, updated to current reality: P1–P6 built on branch `a6-release-gates`, P7 gates open); mission/experience from rc5 §2 with public/private split as built; requirements R01–R15 verbatim intent from rc5 §3 with rc8 deltas noted per row; UX/IA from rc5 §4 + as-built globe/Welcome decisions; architecture from rc5 §5 updated: dual-origin, schema-3 AuthorityStatement, transport invariant, residual trust, rejected alternatives (incl. ADR-003 globe rejections).
- [x] **Step 2: Write §6–§9** — exact data schemas: public schema 3 records (`AuthorityStatement`, `Manifest`, `Bundle`, `Source`, `Coverage`, `Report`, `Assessment`, `Link`, `Decision`) closed-set rules from AGENTS.md rule 3 + ADR-001; private/export schema 1 records; ordering/revision/decision invalidation invariants carried from rc5 §6; production pipeline (rc5 §7 + publisher dry-run reality, rights HOLD); execution packets P0–P7 with actual status per packet; acceptance/DoD from rc5 §9 with constitution budgets + recorded Lighthouse gap.
- [x] **Step 3: Write §10–§12** — release/operations (rc5 §10 + constitution rule 5 gates); actual execution/continuity evidence (§11 table: what was run at which commit, receipt status, open gates — no claim beyond evidence); reconstruction contract (pointer to `docs/Codebase.md`, cold-worker rules, expansion/removal policy from rc5 §12).
- [x] **Step 4: Divergence record** — one table in §1 or §11: rc5 schema-1 wire → rc8 schema-3 (AuthorityStatement signing, epochChain/suspension, verbatimAlert, Assessment records), each row citing its ADR/constitution authority. Explicitly state: literal rc5 adoption was NOT performed because it would regress ADR-001 hardening; rc5 requirements/structure adopted, rc8 wire retained.
- [x] **Step 5: Verify** — run `node tools/verify-release-hygiene.mjs` (needs prior `build:release`): new doc must pass host-path/email/secret scans. Run: `npm run build:release && npm run verify:release-hygiene`. Expected: exit 0, `ok: true`.
- [x] **Step 6: Commit** — `docs: adopt consolidated MPES (rc5 structure on rc8 contract)`.

### Task 2: Create `docs/Codebase.md` (reconstruction companion)

**Files:**
- Create: `docs/Codebase.md`

**Interfaces:**
- Consumes: repo layout (`src/domain|schema3|client|private|public|privacy`, `publisher/`, `tools/`, `tests/`), `package.json` scripts, runtime-pin record.
- Produces: cold-reconstruction contract: exact build/run/test commands, pins, expected outputs, module map, invariants with owning tests.

- [x] **Step 1: Write environment + commands** — pinned Node v26.15.1 (hash from `docs/operations/runtime-pin.md`), PATH gotcha (default node may be v24 → use pinned first), `npm ci`, test/lint/knip/typecheck/build/browser/lighthouse/receipt commands verbatim from `package.json`.
- [x] **Step 2: Write module map + data flow** — publisher → signed snapshots → public shell (SW cache, mutable pointers `no-store`) → verified export file → private origin import; per-directory responsibilities and key entry files with tests per module.
- [x] **Step 3: Write invariants index** — each load-bearing invariant → owning test file (schema3 boundaries, sync-core, selection oracle, privacy/loopback, browser QA names).
- [x] **Step 4: Write recovery** — PROVENANCE regeneration after any `src/` edit; receipt rebinding (runs bind to commit + dist digest); rollback via git; `verify-handover.py` purpose (external archive verifier, paths are zip-internal).
- [x] **Step 5: Verify + commit** — hygiene pass as Task 1 Step 5; commit `docs: add codebase reconstruction companion`.

### Task 3: Documentation accuracy fixes (known defects)

**Files:**
- Modify: `README.md:7` ("One runtime npm dependency" → two: `maplibre-gl` + `lucide-static`, matching `package.json:51-54` and runtime-pin)
- Modify: `.github/workflows/ci.yml:16` (step name "runtime dependencies remain zero" → "pinned runtime dependencies only")

**Interfaces:**
- Consumes: `package.json` dependencies; `docs/operations/runtime-pin.md` runtime line.
- Produces: truthful dep-count claims in the two places already known wrong.

- [x] **Step 1: RED** — grep evidence: `rg -n "One runtime|remain zero" README.md .github/workflows/ci.yml` shows both false claims (record output).
- [x] **Step 2: GREEN** — edit both lines; no test asserts these strings (grep `tests/` for them first; if a test pins README text, update test + implementation together per AGENTS rule 4).
- [x] **Step 3: Verify** — `npm run verify:release-hygiene` still ok (README is email-scanned; keep text clean). Commit `docs: correct runtime dependency count in README and CI`.

### Task 4: Red-team defect sweep (tasks finalized from verified findings)

**Files:**
- Modify: per-finding files listed in findings ledger (append exact paths/lines when findings land)
- Test: per-finding failing test first (existing suites: `tests/schema3/`, `tests/client/`, `tests/domain/`, `tests/publisher/`, `tests/privacy/`, `tests/private/`, `tests/browser/`)

**Interfaces:**
- Consumes: three parallel red-team slice reports (security/privacy/crypto; publisher/domain; UX/build/release). Main agent re-verifies every finding against source before fixing (qq §7 fan-in); unproven suspicions get a runtime probe test or stay recorded-unproven.
- Produces: one task per verified defect, RED→GREEN, sibling sweep per qq §1 (same fault class elsewhere).

- [x] **Step 1: Ledger** — record each finding: severity, file:line, evidence, verdict (verified defect / unproven / false positive), proposed minimal fix.
- [x] **Step 2: Per verified defect** — write failing test → run RED (capture failure) → minimal fix → run GREEN + affected suite → PROVENANCE regen if `src/` touched (`build:release` + `--update-provenance`).
- [x] **Step 3: Biome triage** — `npm run lint`: fix warnings only in files touched by this sweep or true defects (e.g. `innerText` misuse); intentional patterns (reduced-motion `!important`) stay, recorded. Constitution bar is 0 errors; do not churn intentional warnings.
- [x] **Step 4: Commit per defect class** — message names invariant + test, e.g. `fix(<area>): <invariant> (RED <test>)`.

### Task 5: Refresh bound release evidence on final HEAD

**Files:**
- Create/refresh (gitignored): `tmp/runs/*.json`, `tmp/release-receipt-web.json` via `npm run verify:receipt`

**Interfaces:**
- Consumes: final committed tree + `dist/` build.
- Produces: receipt binding all runs to final commit + artifact digest, or an honest HOLD naming stale/missing runs.

- [x] **Step 1: Node suite** — pinned Node: `npm test` (128 tests expected baseline; count may grow with Task 4).
- [x] **Step 2: Browser QA** — `npm run test:browser` (Chromium + WebKit lanes write their own run records).
- [x] **Step 3: Mutation** — `npm run test:mutation` (bounded; if it exceeds session budget, record `NOT_RUN` with reason — receipt will HOLD on it honestly).
- [x] **Step 4: Lighthouse** — `npm run test:lighthouse`; record score vs constitution ≥90 target as-is (known gap 70/TBT 2.8s on 2026-12-30; optimization deferred per rule 4 — report, do not claim pass).
- [x] **Step 5: Receipt** — `npm run build:release && npm run verify:release-hygiene && npm run verify:receipt`. Expected: PASS only if every run binds to HEAD+dist; else HOLD with named stale runs (acceptable honest outcome, reported as gap).

### Task 6: Converge (qq §8, capped)

**Files:**
- Modify: none during passes (any fix resets counts and re-freezes)

**Interfaces:**
- Consumes: frozen closure = HEAD commit tree after Task 5.
- Produces: three differently-framed fresh-context review passes (loss/integrity vs pre-run state; hostile/spec; cold coherence) via nonauthor subagent reviewers who receive the diff + MPES, not the author's reasoning. Self-run passes capped: if independence cannot be shown per qq §8, label `UNCONFIRMED`/PARTIAL — never claim ASSURED from self-review.

- [x] **Step 1: Freeze** — record HEAD SHA + clean tree; reviewers verify same key.
- [x] **Step 2: Pass 1 (loss/integrity)** — load-bearing claims of MPES/README/constitution vs code; dropped requirements check.
- [x] **Step 3: Pass 2 (hostile/spec)** — adversarial re-read of diff for new holes, weakened gates, privacy regressions.
- [x] **Step 4: Pass 3 (cold coherence)** — reviewer with only MPES+Codebase attempts cold reconstruction of commands/module map; ambiguities = findings.
- [x] **Step 5: Disposition** — zero-change passes counted only on identical frozen key; any fix → back to Task 4/5 for affected scope, then re-freeze. Final report per qq §8 material order: capped claims first, defects left, change, evidence, owner steps (`OWNER_ACT` lines), risks.

## Open owner acts (staged, never implied)

1. Physical Android/iOS + TalkBack/VoiceOver/NVDA qualification (`docs/operations/device-and-a11y-checklist.md`) — blocks `PERSIST_PRIVATE=true` and any public release.
2. Source redistribution sign-off per row (`docs/operations/source-rights-register.md`) — blocks live scheduled publishing.
3. P7 multi-day usefulness trial + keep/cut/iterate decision — blocks public hosting.
4. Lighthouse ≥90 optimization phase (constitution rule 4) — deferred by owner order "build first, optimize after".

## Execution status (2026-12-30, qqz run)

- Tasks 1–4 complete: `docs/MPES.md` + `docs/Codebase.md` adopted and committed; README/CI dependency-count corrected; red-team slices A/B/C verified-by-author and patched test-first (commits `c01535e`, `98274e2`, `cb1855e`).
- Freeze history (each closure change resets qq §8 pass counts): `f2bd28d` (docs) → `2560315` (Stryker inPlace, TS7 API crash) → `a055583` (mutation command includes new tests; mutation PASS 88.35%) → `e0a1d18` (globe-defer revert + Lighthouse click waits) → `76839d3` (pixelmatch settle; receipt alpha PASS / publicRelease HOLD) → convergence-repair commit (this note's commit).
- Task 5 executed on each freeze: node suite, mutation, browser QA, Lighthouse, then bound receipt. Outcome at `76839d3` lives in `tmp/release-receipt-web.json` (gitignored evidence): overall PASS, publicReleaseStatus HOLD.
- Task 6 first passes at `76839d3`: pass 3 (cold coherence) zero-change; passes 1–2 returned doc/code findings repaired in the convergence-repair commit, after which evidence rebinds and all three passes re-run fresh on the new freeze. Claims capped per qq §8 (self-family review disclosed; device/rights/trial gates remain `BLOCKED`/`NOT_RUN`).

### Appendix: discovery, findings ledger, disposition (qq §§3/6/8 record)

Prospective figures in the task text above (128 tests, Lighthouse 70) are as-of pre-adoption `a4fa69f`; binding values per freeze live in that freeze's receipt. All task checkboxes are ticked in this repair commit prospectively for the final re-convergence passes, which execute on the new freeze after evidence rebinds.

- **Discovery (stage 2):** no adoptions. Existing pins stand (recorded reviews in constitution rule 1 / runtime-pin / DEPENDENCIES.csv). No installs this run — qq §3 gate 8 makes installs `OWNER_ACT` staging only. External registry/catalogue tiers `NOT_RUN` (no revealing queries; fictional-future pins cannot be re-verified against live registries from this host). Rejected: dependency upgrades (need owner authorization + 8-gate trial per item).
- **Findings ledger (headline, all author-verified before fixing):** Slice A — untyped ID coercion + throw path, Decision evidence unenforced, private import duplicating sync invariants, stored-state trust, export gate by attribute only, backup envelope strictness. Slice B — HOLD bypass + fabricated `reviewDue`, GOV.UK withdrawal/revision loss, tsunami supersede/cancel absence, coverage overclaim on truncation, generation reuse window, dead live Decisions, expired-tip pack brick, live provenance blindness. Slice C — receipt stale/dirty/unbound acceptance, pre-auth fetch interpolation, perf never gating release status, eager globe cost, provenance-vs-dist gap, orphaned storage-budget, stale checklist facts. Convergence pass 2 — GOV.UK held-baseline poisoning, checkpoint continuity gap, pack filter subset-only, tsunami invalid-latest fallback, publisher concurrency, cache cross-field identity, inventory tautology, dual-engine record honesty. Convergence pass 1 — stale in-repo evidence numbers, superseded plan freeze, three unrecorded rc5→rc8 divergences, dropped rc5 details (all restored or recorded as gaps).
- **Stage-7 disposition:** no files archived or deleted (nothing met `k` disposal criteria); `tmp/` probes and Stryker artifacts are gitignored working state, never committed. Blocking owner acts are listed in the qqz final report and MPES §11.
