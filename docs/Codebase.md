# OmniScope — Codebase Reconstruction Contract

Companion to `docs/MPES.md` (spec = intent; this file = as-built behavior). A cold worker with only these two documents and the repository must be able to build, test, and recover the product. No private data, companion files, or prior conversation is required.

## 1. Environment and pins

| Tool | Pin | Record |
|---|---|---|
| Node.js | v26.15.1 (`package.json` engines `>=26.15.1`) | `docs/operations/runtime-pin.md` (SHA-256 `B1ACE379…5500E`) |
| Python | 3.15.0 on PATH | Offline verifier only (`tools/verify-handover.py`) |
| Git | 2.56.1 | `git` worktree + `git ls-files` drive hygiene scans |

- **PATH gotcha:** the default `node` on some workstations is v24.x, which violates `engines`. Put the pinned Node first on PATH before any `npm` command and confirm with `node -v` → `v26.15.1`.
- Install: `npm ci` (exact pins + lockfile). Runtime dependencies are exactly two, both directory-shipped with the app and removable: `maplibre-gl@6.22.0` (globe renderer + worker + CSS) and `lucide-static@1.93.0` (icons inlined at build time by `tools/icons.mjs`; no icon file is ever requested). Everything else is dev-only QA tooling in `devDependencies`. Overrides: `@maplibre/maplibre-gl-style-spec@27.5.0`, `qs@6.16.3`. Dependency age/licence/pin checks: `assets/DEPENDENCIES.csv` + hygiene negative controls.
- No environment variables, secrets, or accounts are needed for build/test. Live dry-run writes gitignored `.live/` (never built into `dist/` unless `--live` is passed deliberately).

## 2. Commands (verbatim from `package.json`)

| Purpose | Command | Expected |
|---|---|---|
| Full Node suite (unit/schema3/client/publisher/privacy/private/property/tools/public/e2e) | `npm test` | 360 pass, 0 fail on this meta-CSP/fixture-safety slice (358 at `bf83f16` and `bdbf677`; 352 at `f739d77`; 347 at `88e67d9`; 337 at `5c63b56`; 335 at `678a909`; binding count per freeze in receipt); writes bound record `tmp/runs/node-suite.json` |
| Lint (Biome) | `npm run lint` | 0 errors (warnings may remain; see MPES §9) |
| Dead code (Knip) | `npm run knip` | 0 unused files/exports/dependencies |
| Typecheck (TS 7 checkJs, no emit) | `npm run typecheck` | exit 0 |
| Mutation gate (Stryker, core modules ≥85%) | `npm run test:mutation` | score ≥85% or honest `NOT_RUN`/`STALE` in receipt |
| Browser QA (Chromium + WebKit) | `npm run test:browser` | axe 0 violations; offline SW reload; R08 equivalence; P4 suspension; practice flow |
| Lighthouse CWV/INP + viewports + pseudo-l10n + chaos | `npm run test:lighthouse` | Recorded vs ≥90 target; Perf ≥90 on diagnosis runs at the goal freeze (MPES §9; binding per-freeze values in receipt) — misses report, never block alpha |
| Build release (`dist/public-site`, `dist/private-site`) | `npm run build:release` | Deterministic dual-origin trees with `_headers`/`vercel.json` (public `index.html` also carries meta CSP and meta `referrer` for GitHub Pages, which ignores `_headers`/`vercel.json`; `frame-ancestors` stays header-only on non-Pages hosts) |
| Release hygiene + provenance + negative controls | `npm run verify:release-hygiene` | `ok: true`, controls 6/6; budget warnings non-blocking |
| Regenerate provenance after any `src/` edit | `node tools/verify-release-hygiene.mjs --update-provenance` | `assets/PROVENANCE.csv` SHAs match shipped sources |
| Reproducible-build check | `npm run verify:reproducible` | Two builds byte-identical |
| Release receipt (binds runs to HEAD + dist) | `npm run verify:receipt` | PASS only if every run record binds to current commit + artifact; else HOLD naming stale runs |
| Synthetic alpha fixture build | `npm run fixture:alpha` | Offline fixture envelopes under `src/public/public/` |
| Local-only live dry-run | `OMNISCOPE_LIVE_DRILL_ACK=local-dry-run-only npm run publish:live-dry-run` | Ack gate required (rights HOLD); writes gitignored `.live/`; pending sources sign a 24h drill `reviewDue`; no keys committed |
| Publisher epoch purge (owner-reviewed reset) | `OMNISCOPE_LIVE_DRILL_ACK=local-dry-run-only OMNISCOPE_PURGE_CONFIRM=purge-epoch-<currentEpoch+1> node publisher/run-live.mjs --purge` | Publishes a sanitized purge baseline at epoch+1 (no prior, len-1 chain, reports empty, coverage missing) and invalidates prior public cache/history on next verified contact; refuses unconfirmed/wrong confirm, corrupt prior manifest, or missing signing key |
| Regenerate globe geo | `npm run generate:globe` | Countries from local world-atlas 110m (50m fallback per-feature when 110m topology fails); provinces/cities from Natural Earth 50m cache in gitignored `tmp/geo/` (two cold-cache fetches, separately SHA-256-pinned; provinces simplified + proper-crossing-free-checked (tier-B touches tolerated), cities rounded points only). Normal builds need neither — committed JSON under `src/public/globe/` is the input |
| Serve built sites locally (ports 4810/4811) | `npm run serve:alpha` / `npm run serve:live` | Public + private origins on loopback |
| SBOM/evidence bundle | `npm run evidence` | CycloneDX SBOM + offline OSV scan under `tmp/evidence/` |

Focused suites: `npm run test:p1` (selection), `test:p2` (schema3+client+publisher), `test:p5` (privacy), `test:p6` (private), `test:e2e`. CI (`.github/workflows/ci.yml`) runs: typecheck → biome (error level) + knip → build → reproducible → `npm test` → mutation → hygiene → Playwright Chromium/WebKit `--with-deps` OS-library install → browser QA → Lighthouse → receipt (build-first so artifact-bound records bind to this run's `dist/`). Pages deploy (`.github/workflows/pages.yml`) runs on push to `main` independently of CI and publishes `dist/public-site` only (never `private-site`, no live publisher run).

## 3. Module map

| Path | Responsibility | Key tests |
|---|---|---|
| `src/domain/selection.mjs` | Pure deterministic World/Place/Disputed selector (P1 oracle) plus additive P2 `selectForecasts` lane (current-window confirmed forecasts returning representative report ids) over the shared `prepareSelection` core; revision resolution before filters; no I/O, time, storage, or randomness | `tests/domain/selection.test.mjs` |
| `src/domain/decision-rank.mjs` | Pure pairwise ranking for Decision options (P3): deterministic pair schedule + win-tally ranking (wins desc, input order ties); shipped to the private site only (`domain/decision-rank.mjs`), backing the private ranking panel | `tests/domain/decision-rank.test.mjs`, `tests/browser/ranking-panel.mjs` |
| `src/domain/exam-quiz.mjs` | Pure exam-objective quiz mechanics (P4): caller-supplied bank validation, mulberry32 seeded option shuffle, objective grading; no question content sourced or stored; shipped to the private site only (`domain/exam-quiz.mjs`), backing the private quiz panel | `tests/domain/exam-quiz.test.mjs`, `tests/browser/quiz-panel.mjs` |
| `src/domain/concept-checks.mjs` | Pure concept+check study sessions (P5): caller-supplied units validated via the P4 bank rules, mastery-gated advancement with per-unit wrong-attempt counts; no curriculum content sourced or stored; shipped to the private site only (`domain/concept-checks.mjs`), backing the private study panel | `tests/domain/concept-checks.test.mjs`, `tests/browser/study-panel.mjs` |
| `src/domain/read-aloud.mjs` | Pure reading-practice segmentation (P7 core): word spans with exact offsets, sentence chunks for spoken utterances, passage-derived word-choice games via the P4 shuffle/bank rules; no text content sourced or stored, no audio capture; shipped to the private site only (`domain/read-aloud.mjs`), backing the private read-aloud panel | `tests/domain/read-aloud.test.mjs`, `tests/browser/read-aloud-panel.mjs` |
| `src/domain/text-convert.mjs` | Pure local text conversion (P8 core): packet-defined operations (upper/lower/title case, accent-folded slug, whitespace collapse, first-occurrence line dedupe) over caller-supplied text with explicit INVALID bounds; no text sourced, stored, or read from files; shipped to the private site only (`domain/text-convert.mjs`), backing the private text-conversion panel | `tests/domain/text-convert.test.mjs`, `tests/browser/text-convert-panel.mjs` |
| `src/domain/chart-series.mjs` | Pure local series charting (P9 core): two-column CSV parse/validation (optional header, unique labels, finite values, 2–500 points), exact summary statistics (first-occurrence min/max ties), and deterministic polyline scaling (even x spacing, inverted y, flat-series midpoint, 2-decimal rounding); no data sourced, stored, or read from files; shipped to the private site only (`domain/chart-series.mjs`), backing the private series-chart panel (inline SVG polyline, no uploads) | `tests/domain/chart-series.test.mjs`, `tests/browser/chart-panel.mjs` |
| `src/domain/unit-convert.mjs` | Pure local unit conversion (P10 core): packet-defined registry (length/mass/volume exact definitional factors to a base unit, affine temperature via celsius), trimmed case-insensitive symbols, same-unit identity, cross-category/unknown/non-finite rejection; no factors sourced from any reference implementation; shipped to the private site only (`domain/unit-convert.mjs`), backing the private unit-conversion panel | `tests/domain/unit-convert.test.mjs`, `tests/browser/unit-panel.mjs` |
| `src/domain/text-codec.mjs` | Pure local codec transforms (P11 core): strict base64 encode/decode (canonical shape + re-encode equality, fatal UTF-8), hex encode/decode, ROT13 over caller-supplied session text with explicit INVALID bounds; no data sourced, stored, or read from files; shipped to the private site only (`domain/text-codec.mjs`), backing the private codec panel | `tests/domain/text-codec.test.mjs`, `tests/browser/codec-panel.mjs` |
| `src/domain/ear-drills.mjs` | Pure ear-training drills (P12 core): packet mulberry32-seeded interval questions (equal-temperament frequencies, cyclic distractors shuffled by the same PRNG stream) and in-options grading; no audio content sourced or stored, no microphone; shipped to the private site only (`domain/ear-drills.mjs`), backing the private ear-drill panel (synthesized output-only tones) | `tests/domain/ear-drills.test.mjs`, `tests/browser/ear-panel.mjs` |
| `src/domain/tournament.mjs` | Pure single-elimination brackets (P13): recursive standard seeding into the next power of two, round-1 bye preset+propagation at build, structurally validated immutable result transitions with champion on the final; no content sourced or stored; shipped to the private site only (`domain/tournament.mjs`), backing the private bracket panel | `tests/domain/tournament.test.mjs`, `tests/browser/bracket-panel.mjs` |
| `src/domain/lights-out.mjs` | Pure Lights Out puzzles (P14 core): seeded solvable-by-construction generation (packet mulberry32 press draws applied to the all-off board, redrawn until non-empty and unsolved), no-wrap press toggling, pure press application and solved detection; no puzzle content sourced or stored; shipped to the private site only (`domain/lights-out.mjs`), backing the private Lights Out panel | `tests/domain/lights-out.test.mjs`, `tests/browser/lights-panel.mjs` |
| `src/domain/drawing.mjs` | Pure drawing-canvas stroke model (P15 core): validated in-bounds strokes over a 1–2048 canvas, exact bounds/path length, strict-greater Ramer–Douglas–Peucker simplification; no artwork sourced or stored; shipped to the private site only (`domain/drawing.mjs`), backing the private drawing panel (local canvas rendering of session strokes) | `tests/domain/drawing.test.mjs`, `tests/browser/drawing-panel.mjs` |
| `src/domain/code-break.mjs` | Pure code-breaking puzzle (P16 core): packet mulberry32-seeded secrets (length 2–6 over 2–10 colors), multiplicity-aware exact/misplaced scoring, structurally revalidated immutable game transitions with won/lost derivation; no puzzle content sourced or stored; shipped to the private site only (`domain/code-break.mjs`), backing the private code-break panel | `tests/domain/code-break.test.mjs`, `tests/browser/codebreak-panel.mjs` |
| `src/domain/review-schedule.mjs` | Pure spaced-review scheduling (P6): packet-defined interval ladder (again resets; hard/good/easy multipliers with first-rep floors, 365-day cap) over caller-supplied state — expressly not FSRS-5; no content sourced or stored; shipped to the private site only (`domain/review-schedule.mjs`), backing the private review panel | `tests/domain/review-schedule.test.mjs`, `tests/browser/review-panel.mjs` |
| `src/schema3/jcs.mjs` | RFC 8785 JCS canonicalization + strict JSON parse (dup-key/control rejection, caps) | `tests/schema3/` |
| `src/schema3/authority.mjs` | Ed25519 keygen/sign/verify for `AuthorityStatement`; freshness + skew guard post-signature | `tests/schema3/` |
| `src/schema3/web-verify.mjs` | Browser Web Crypto verifier (must match Node signer byte-for-byte) | `tests/schema3/` + hygiene crypto control |
| `src/schema3/validate.mjs`, `validate-core.mjs` | Closed schema-3 validation (`MAX_MANIFEST_BYTES` 64000, `MAX_BUNDLE_BYTES` 512000), coverage/time/revision/decision invariants, `projectSnapshot` projection (incl. P2 forecast rep-id threading) | `tests/schema3/schema3.test.mjs`, `schema3-boundaries.test.mjs` |
| `src/schema3/provenance.mjs`, `provenance-web.mjs` | Read-only provenance inspector (P1): Node core + async WebCrypto twin compose authority verification, manifest closed-keys/digest, authority↔manifest cross-field, snapshot-chain (incl. checkpoint continuity/equivocation) and bundle validation into per-stage verdicts; no I/O, no mutation; twin ships to the private site only and backs its provenance panel | `tests/schema3/provenance-inspector.test.mjs`, `tests/browser/provenance-panel.mjs` |
| `src/client/sync-core.mjs`, `sync-state.mjs`, `web-sync.mjs`, `storage.mjs` | Sync/revocation state machine: epoch floors, `suspendedAtEpochBoundary`, prior-chain checks, atomic store replacement | `tests/client/` (refresh-matrix, sync-core-boundaries, c6-resilience-drills) |
| `src/public/` (`app.mjs`, `sw.js`, `index.html`, `styles.css`, `pinned-key.mjs`) | Stateless public PWA shell: verified snapshot display, SW offline cache, `no-store` mutable pointers, card list + optional globe | `tests/public/`, `tests/browser/mcp-browser-qa.mjs`, `globe-view.mjs` |
| `src/public/globe/` | MapLibre globe over shipped local bytes only (geo JSON generated by `tools/generate-globe-geo.mjs`: countries 110m + simplified provinces, proper-crossing-free-checked with tier-B touches tolerated); starts 4.5 s after load with MapLibre CSS injected at start; never required for navigation | `tests/browser/globe-view.mjs`, `tools/` geo tests |
| `src/private/` (`app.mjs`, `practice.mjs`, `crypto-backup.mjs`, `runtime-lockdown.mjs`, `lessons.mjs`, `sle-practice.mjs`) | Separate-origin network-denied workspace: 12-lesson H9 French starter translation set plus separate Private-only SLE-oriented practice track (18 original local items, never in wire `bundle.lessons`), PBKDF2+AES-GCM staged backup/restore, boot lockdown. `PERSIST_PRIVATE=false` - session-only until P5 audit | `tests/private/`, `tests/browser/practice-flow.mjs` |
| `src/privacy/isolation-policy.mjs` | Origin/CSP/network invariants | `tests/privacy/` |
| `publisher/` (`run-live.mjs`, `rubric.mjs`, `pack.mjs`, `adapters/`) | Offline normalizers for ECCC CAP, GOV.UK, PTWC/NTWC (NWS reserve adapter present, not in pilot); deterministic editorial rubric; CAP Decision extractor; local dry-run only | `tests/publisher/` |
| `tools/` | `build-release`, `verify-release-hygiene` (provenance, budgets, 5 negative controls), `verify-reproducible`, `generate-receipt` + `run-record` (commit/dist binding), `run-verified-node-tests`, `run-stryker-verified`, `icons.mjs`, `serve-alpha`, `generate-alpha-fixture`, `build-evidence`, `verify-handover.py` | `tests/tools/` |
| `tests/browser/*.mjs` | Playwright Chromium/WebKit QA: mcp-browser-qa, practice-flow, readable-text, place-context, globe-view, ui-modernization, lighthouse-qa, storage-budget, provenance-panel, ranking-panel, quiz-panel, study-panel, review-panel, read-aloud-panel, text-convert-panel, chart-panel, unit-panel, codec-panel, ear-panel, bracket-panel, lights-panel, drawing-panel, codebreak-panel | (self-running scripts) |
| `assets/` | `PROVENANCE.csv` (100% shipped-file ledger), `DEPENDENCIES.csv` (pin/age/licence record) | hygiene tests |
| `docs/` | `constitution.md` (guardrails), `MPES.md` (contract), `Codebase.md` (this file), `decisions/` ADR-001..003, `operations/` (device checklist, runtime pin, source-rights register) | hygiene text scans |

## 4. Data flow (as built)

1. Publisher normalizes approved feeds offline → rubric scoring → `pack.mjs` emits generation-stamped `Manifest`+`Bundle` → `AuthorityStatement` signed with the pinned key → immutable files under `public/manifests/`, `public/bundles/`, pointers `public/current.json` + `public/authority.json`.
2. Public shell (SW-cached) fetches pointers with `no-store`, verifies signature → manifest → bundle digest → closed-schema validation → projects World/Place/Disputed. Mutable-pointer responses are never SW-cached as current.
3. User exports the verified snapshot file manually → private origin validates bytes + schema locally → in-memory projection → practice. No return channel exists.
4. Private practice/backup stays on-device (session-only while `PERSIST_PRIVATE=false`); encrypted export file is manual-transfer only.

## 5. Invariant → test index (load-bearing subset)

- M-1 `suspendedAtEpochBoundary` persistence + purge-recovery asymmetry → `tests/schema3/schema3-boundaries.test.mjs`, `tests/client/sync-core-boundaries.test.mjs`, `tests/client/refresh-matrix.test.mjs`.
- M-3 disputed-tip `Assessment` rejection → `tests/schema3/schema3.test.mjs`.
- Closed records / dup keys / control chars / `verbatimAlert` hazards-only → `tests/schema3/` + property tests (`tests/property/`, fast-check).
- P1 frozen oracle (base/withdraw/move/dispute/forecast/expiry/duplicateKey + comparator-mutation sensitivity) → `tests/domain/selection.test.mjs` (run via `npm run test:p1`).
- R08 two-profile outbound equivalence + P4 suspension hold + offline reload → `tests/browser/mcp-browser-qa.mjs` (records `r08-privacy`, `p4-suspension`).
- Crypto backup round-trip/atomicity → `tests/private/` + `tests/browser/practice-flow.mjs`.
- Provenance inspection verdicts (digest/cross-field/chain/checkpoint equivocation, suspended surfacing, read-only) → `tests/schema3/provenance-inspector.test.mjs`.
- P3 pairwise ranking (schedule order, win-tally/cycle tie-breaks, cap boundary; private panel wiring) → `tests/domain/decision-rank.test.mjs`, `tests/browser/ranking-panel.mjs`.
- P4 exam-objective quizzes (bank validation bounds, seeded shuffle determinism, grading; private panel wiring) → `tests/domain/exam-quiz.test.mjs`, `tests/browser/quiz-panel.mjs`.
- P5 concept checks (mastery gating, attempt counts, session-shape invariants; private study panel wiring) → `tests/domain/concept-checks.test.mjs`, `tests/browser/study-panel.mjs`.
- P6 spaced-review ladder (grade multipliers/caps, due-instant boundaries, pure transitions; private review panel wiring) → `tests/domain/review-schedule.test.mjs`, `tests/browser/review-panel.mjs`.
- P7 read-aloud segmentation (word spans, sentence chunks, passage-derived word games; private read-aloud panel wiring) → `tests/domain/read-aloud.test.mjs`, `tests/browser/read-aloud-panel.mjs`.
- P8 text conversion (operation semantics/bounds per op; slug accent-folding and empty-slug rejection, title token casing, first-occurrence line dedupe; private panel wiring) → `tests/domain/text-convert.test.mjs`, `tests/browser/text-convert-panel.mjs`.
- P9 series charting (CSV parse bounds/rejections, summary ties/averages, scaling geometry/flat-series/rounding; private chart panel wiring) → `tests/domain/chart-series.test.mjs`, `tests/browser/chart-panel.mjs`.
- P10 unit conversion (exact factor pins per group, affine temperature offsets, identity/case handling, cross-category rejection; private panel wiring) → `tests/domain/unit-convert.test.mjs`, `tests/browser/unit-panel.mjs`.
- P11 codec transforms (canonical base64 shape/re-encode pins, fatal-UTF-8 decodes, odd/bad hex rejection, ROT13 letter-only scope; private panel wiring) → `tests/domain/text-codec.test.mjs`, `tests/browser/codec-panel.mjs`.
- P12 ear drills (seeded generation pins, temperament frequencies, in-options grading, seed/base bounds; private panel wiring) → `tests/domain/ear-drills.test.mjs`, `tests/browser/ear-panel.mjs`.
- P13 tournament brackets (exact seeding/bye pins per field size, advancement+champion flow, structural rejection of hand-crafted states; private panel wiring) → `tests/domain/tournament.test.mjs`, `tests/browser/bracket-panel.mjs`.
- P14 Lights Out (exact seeded boards/solutions per size, edge/corner toggle pins, purity and bounds rejection; private panel wiring) → `tests/domain/lights-out.test.mjs`, `tests/browser/lights-panel.mjs`.
- P15 drawing canvas (stroke bounds/length exact pins, strict-greater simplification boundary, in-bounds and shape rejection; private panel wiring) → `tests/domain/drawing.test.mjs`, `tests/browser/drawing-panel.mjs`.
- P16 code-breaking (exact seeded secrets, multiplicity scoring pins incl. duplicate colors, win/loss transitions, tampered-state and sparse rejection; private panel wiring) → `tests/domain/code-break.test.mjs`, `tests/browser/codebreak-panel.mjs`.
- P2 forecast lane (current-window/dispute/scope/ranking, representative-id threading selection → `projectSnapshot` → public display) → `tests/domain/selection.test.mjs`, `tests/schema3/schema3.test.mjs` (P2 projection), `tests/browser/mcp-browser-qa.mjs` (forecast empty states).
- Provenance completeness + hygiene negative controls (host-path, secret, email, test-hook scanners; Ed25519 positive/negative pair) → `tests/tools/` + `tools/verify-release-hygiene.mjs`.
- Receipt staleness (runs bound to older commits must read `STALE`) → `tools/generate-receipt.mjs` + `tools/run-record.mjs` tests in `tests/tools/`.

## 6. Recovery

- **Source edit drift:** any `src/` change breaks `assets/PROVENANCE.csv` SHAs — rebuild (`npm run build:release`), regenerate provenance (`--update-provenance`), re-run hygiene. Never hand-edit CSV hashes.
- **Stale evidence:** run records bind to (commit, dist digest). After any commit or dist change they read `STALE` by design; refresh by re-running the owning suite, then `npm run verify:receipt`. Never edit `tmp/runs/*.json` by hand.
- **Bad build:** `dist/` is regenerable (`build:release`); two-build byte-identity is checked by `verify:reproducible`. Rollback = prior git commit + rebuild; `.live/` is disposable and gitignored.
- **Handover archives:** `tools/verify-handover.py` verifies an external handover ZIP in memory (exact 10-payload inventory + SHA-256 manifest; paths are zip-internal, not repo files) and optionally extracts to an empty directory. Never commit such archives.
- **Interrupted runs:** re-run the owning command; node/browser suites are idempotent. Unknown-effect rule applies to anything outward-facing — reconcile before retry (no outward effects exist in the default offline flow).
- **Corrupt publisher state / epoch reset:** if `.live/publisher-state.json` or its prior manifest fails hash verification, dry-runs refuse to publish. Recovery is the owner-confirmed purge above (epoch+1 sanitized baseline) — never hand-edit state or manifest hashes; the purge itself refuses corrupt priors, so restore `.live/` from backup or start a fresh `.live/` (new key = new keyId decision, owner act).

## 7. Known gaps (as-built truth, mirrored in MPES §9/§11)

- `PERSIST_PRIVATE=false`: private saving/export off pending real-device P5 audit; session-only semantics are intentional, not a bug.
- Globe gzip in target (<900 KiB since the 110m/simplified rebuild; binding bytes in receipt); Lighthouse Perf ≥90 on diagnosis runs at the goal freeze. Binding values per freeze live in the receipt; perf gate status is the receipt's `publicReleaseStatus`, never prose.
- Receipt binds per freeze (`overallStatus` alpha + `publicReleaseStatus` perf gate) — see `tmp/release-receipt-web.json` (gitignored) for the current binding artifact; prose never overrides it.
- Physical-device, screen-reader, proxy-capture, and usefulness-trial evidence: `NOT_RUN`/`BLOCKED` (device checklist). Headless results never substitute.
