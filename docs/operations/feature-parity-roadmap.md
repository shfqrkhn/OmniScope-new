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

Proposed sequencing (each phase separately owner-approved): Phase 0 inventory + classification table (docs only) → Phase 1 adjacent capabilities (World/Place/Learn-adjacent depth) → Phase 2 Life/Tools (Tools absorbs first; Life capabilities stay link-out unless a packet proves absorb) → Phase 3 Play (+ Money only if a future packet reclassifies with evidence; today every Money row is link-out or reject). Table rows below are ordered by family (World/Place, Life, Money/food, Learn/work, Tools, Play/music, Library, Hub). Phase 0 table approved by the owner 2026-12-31 (see Status below); each Phase 1–3 packet still passes the MPES §12 gates separately.

## Incompatible by design (parity ≠ copying constraints away)

The following Omnevum-adjacent patterns **stay out** unless a future owner-approved MPES revision changes the invariant itself: accounts/cloud sync and hosted personal databases; live tile/feed fetching from the client (publisher-snapshot transport invariant stands); scraping subscriber sessions; embedded credentials; tracking/analytics/ads; cloud AI inference; silent relaxation of the dual-origin privacy architecture. For these jobs parity means the capability exists through OmniScope-shaped means (local-first, static, offline-capable) or as a deliberate link-out — never by weakening constitution rules 1–5.

## Ultra high-tech, hi-fi modern bar

- **Technology:** ADR-003 rule — newest *qualified* technology per layer (exact pin, licence read at source, ≥14-day release age unless security fix, no runtime network calls, shipped with the app, removable). Qualified beats merely new; each adoption passes the roadmap's packet gates.
- **Craft:** premium observable quality — typography, motion (reduced-motion honoured), globe-class visuals where they serve the job, instant offline behaviour, visible state, undo/confirmation discipline (MPES §4). Quality is demonstrated by browser QA, visual-diff baselines, and device evidence, not adjectives.
- **Budgets:** constitution rule 4 targets (bundle, Lighthouse, cache) are reported always and must be met — or owner-accepted changed — before any public release. New capabilities may not regress the public-release perf gate silently; the receipt's `publicReleaseStatus` stays the arbiter.

## Phase 0 classification (2026-12-30, for owner approval)

Dispositions: `absorb` = build inside OmniScope invariants via §12 packet gates (phase noted); `link-out` = capability stays external (manual citation-copy exit only, MPES §6); `reject` = incompatible by design. `absorbed` = already embodied in OmniScope today. Inventory source: rc5 handover MPES §5 register (public Omnevum metadata read 2026-12-30; re-verify at packet entry).

| Capability | Job | Disposition | Reason |
|---|---|---|---|
| DrizzleDiva | Weather world/nearby journey | absorbed (Phase 1, patterns; packet P2 closed 2026-12-31) | ECCC lane exists; forecast/model-time depth extends spine |
| PlanePeeper | Flight layers | reject | Live ADS-B-style sharing/feed incompatible with transport invariant |
| MusingMug | Journal prompts | link-out | Personal diary data; own-app job |
| FlexxFiles | Workout set logging | link-out | Personal fitness log; own-data domain |
| TickleTodo | Tasks/focus | link-out | Personal task data; native tools exist |
| RootRoutine | Gardening/frost calendar | link-out | Locality data service job; no spine fit |
| AgendaAnchor | Meeting facilitation | link-out | Work agenda domain |
| MullMatrix | Decision matrix/evidence | absorbed (Phase 1, packet P3 closed 2026-12-31) | Directly extends Decision records (MPES §6) |
| TripTapir | Travel packing lists | link-out | Episodic personal lists |
| NestNewt | Home maintenance | link-out | Household asset domain |
| FolderFlamingo | Emergency-kit checklist | link-out | Static checklist; reference content only |
| BreatheBear | Paced breathing practice | link-out | Wellness timer; native apps own it |
| SquatSquirrel | Graded running plan | link-out | Fitness coaching domain |
| MemoirMarmot | Story organization | link-out | Family-history personal data |
| StashSensei | Local budgets/scenarios | link-out | Financial personal data; regulation-sensitive |
| BudgetBuffalo | Shared-cost splitting | reject | Multi-party shared ledger needs accounts/sync |
| RefundRhino | Unit-price comparisons | link-out | Shopping utility; no spine fit |
| PantryPanda | Stock/use-by tracking | link-out | Household inventory domain |
| SpoonSpool | Ingredient-driven recipes | link-out | Recipe content/rights external |
| ProjectPopQuiz | Exam-objective quizzes | absorbed (Phase 1, pattern; packet P4 closed 2026-12-31) | Quiz mechanics reuse for French/practice checks |
| RatioRodeo | Worked accounting steps | link-out | Curriculum content domain |
| TrialTrek | Concepts + checks | absorbed (Phase 1, packet P5 closed 2026-12-31) | Learn-adjacent; checks pattern fits practice spine |
| DebtDial | Valuation models | reject | Financial-model liability; professional tool |
| OutlierOutpost | Statistics visualization | link-out | Education viz domain |
| ScrupleScale | Ethics case framework | link-out | Curriculum content |
| PacketPicnic | Systems course | link-out | Curriculum content |
| BargainBout | Negotiation/BATNA aids | link-out | Work-coaching domain |
| BatchBrigade | Operations course | link-out | Curriculum content |
| InfluenceInn | Org-behaviour course | link-out | Curriculum content |
| PivotPassport | Strategy/marketing course | link-out | Curriculum content |
| SpecSpinner | Traceability/procurement | link-out | Professional workflow tool |
| ChangeChisel | Baseline/change drills | link-out | Professional workflow tool |
| AmpAuditor | Energy-audit measures | link-out | Professional calculator domain |
| MendMentor | Trade-study drills | link-out | Professional workflow tool |
| DiagramDuel | Systems labs | link-out | Curriculum labs |
| PlaylistProf | Learning shelf/spaced review | absorbed (Phase 1, pattern; packet P6 closed 2026-12-31) | Review mechanics adjacent to practice scheduling |
| DrillDingo | French recall practice | absorbed | Is OmniScope private practice (R06) |
| PageParrot | Reading practice | absorb (Phase 1) | Private practice variant, no microphone (pilot rule) |
| TrimTuck | Local text conversion | absorb (Phase 2) | Local-only transform fits Tools phase |
| IntelInsight | Provenance inspection | absorbed (Phase 1, packet P1 closed 2026-12-31) | Source/citation inspector extends evidence spine |
| ChartChomp | Readable charts (no uploads) | absorb (Phase 2) | Local-data charts fit invariants |
| PromptPantry | Prompt templates | link-out | Text library; no spine fit |
| SourceSifter | Discovery with disposition | process note (not an absorb) | Publisher-side intake method used as process only; disposition labels reserve `absorb` for §12-gated packets (§35 definition), so this authorizes no capability claim |
| GaugeGoblin | Unit conversion | absorb (Phase 2) | Trivial local computation |
| ChatterChips | AAC board | reject | Platform accessibility surface, OS-owned |
| GrumbleGoose | Complaint-roadmap help | link-out | Government process content |
| FileFalcon | Local transformations | absorb (Phase 2) | Local-only transforms fit invariants |
| GizmoGecko | Gamepad diagnostics | link-out | Device-diagnostics niche |
| BallotBadger | Comparative balloting | link-out | Civic-tool domain |
| DiceDigest | Board-game discovery | link-out | External catalogue content |
| MellowMuffle | Radio stations | reject | Third-party live media streaming |
| RiffReady | Music-practice navigation | link-out | Score content rights external |
| CastCrumbs Atlas | Cast-relationship graphs | reject | External API keys + entertainment metadata |
| TuneTurtle | Ear drills | absorb (Phase 3) | Local WebAudio drills, no external content |
| BuzzerBeaver | Tournament brackets | absorb (Phase 3) | Local rule-based bracket logic |
| PuzzlePlatypus | Offline puzzles | absorb (Phase 3) | Local rule-based puzzles, original rules only |
| DoodleDandy | Drawing canvas | absorb (Phase 3) | Local canvas; accessibility review required |
| ElementalEon | Rule-based puzzle variants | absorb (Phase 3) | Local rules, original implementations only |
| ClueCaboodle | Story/campaign aids | link-out | Creative-writing content domain |
| YarnYeti | Branching/pass-along stories | link-out | Social pass-along needs sharing channel |
| RetroReindeer | Ambient sound controls | link-out | Live audio content external |
| Moved apps (StepSleuth, WidgetWhisperer, BatteryBingo, TowerTinkerer, LevelLore, FixtureFortune, Anatomy Armadillo, MindMoose, GenreGenie, BonjourBureaucrat, FizzFerret, SlySolve, TranscriptTidy, DitherDodo) | Library-bound reference/quiz jobs | link-out (group) | Reference holdings stay on the shelf; pattern-only carve-outs (not content absorbs): TranscriptTidy text-tool pattern may be absorbed Phase 2 with TrimTuck; BonjourBureaucrat French-exam pattern informs practice only |
| Library guides (13), device quizzes (9), tables (4), recipes (2), notes (2) | Reference shelf content | link-out (group) | Content holdings with own rights; pattern-only carve-out: quiz mechanics absorbable Phase 1 (see ProjectPopQuiz), content itself stays external |
| Library bookmarklets (5) + userscripts (2) | Injected page scripts | reject | Script injection into other origins violates private-mode rules |
| Hub extras: Holiday Hopper / Alarm Albatross | Native calendar/alarm | link-out | OS-native handoffs outside the app |
| Hub extras: Legible Llama / Wall Walrus | Device reader / native clock | reject | OS platform surfaces |
| Hub extras: pinning, Today | Hub bookmark navigation shortcuts | absorbed (embodied) | Already embodied as OmniScope tabs/direct jumps/return-to-Now (MPES §4) |
| Hub extras: recents, appearance | Recent-items list / theme appearance | absorb (future packet) | Not embodied today (single saved place, no appearance control); absorb only via §12 packet if proposed |

## Status

Direction recorded 2026-12-30; Phase 0 classification recorded above (2026-12-30). Phase 0 approved by the owner, stated in session 2026-12-31 ("All approved"); Phase 1 packets may now be packetized through the MPES §12 expansion gates (distinct job, five matched comparisons vs existing/no-build, explicit measurable advantage, rights/privacy/cost evidence, maintenance owner, acceptance tests, reversible removal), each packet separately. Existing-product jobs remain with their current owners until a packet explicitly absorbs one (MPES §5). Canonical repo recorded by owner decision 2026-12-31: **OmniScope** (the pre-existing repository; no remote was configured there as of that date). OmniScope-new is retained as the published mirror/Pages host until a reconciliation path is directed; no merge/reconciliation has been performed. Project code is MIT-licensed per owner direction 2026-12-31 (see `LICENSE`); third-party source licences in `source-rights-register.md` are unaffected and remain pending.

## Phase 1 packet P1 — IntelInsight provenance inspector (entry record, 2026-12-31)

- **Job (behavioral):** inspect provenance of evidence records — hashed-evidence chain-of-custody verdicts over Source/Manifest/AuthorityStatement records (valid / expired / epoch-regressed / suspended / manifest-mismatch), presented read-only.
- **Primary source re-verified at packet entry:** owner-owned Omnevum registry metadata for `tools/trimtuck-tools/intelinsight` (title, blurb "Keeps a research case: hashed evidence, a custody log, linked notes and a report", keywords, topic `ai`) in the recovered workspace. The source artifact (`apps/APPS-TOOL-IntelInsight-v*.html`) is not present in the recovery workspace; no code, assets, or copy are taken from it or from any Omnevum file. Cleanroom behavioral reimplementation only.
- **Rights/privacy/cost:** pattern derives from owner-owned product metadata; no third-party code/assets/copy and no live source are incorporated (the source-rights register HOLD for live publisher jobs is unaffected). Inspector operates on local bundle records only — no network, no personal data beyond the records themselves. Cost is local compute and maintenance time only.
- **Distinct job:** authority verification exists on the sync path (`verifyAuthorityStatement` / `verifyAuthorityWebCrypto`) but no user-facing inspector presents per-record provenance verdicts; `provenance`/`inspect` surfaces are absent from `src/`.
- **Five matched comparisons:** (1) existing sync-path authority verification — authenticates the publisher, exposes no per-record inspection surface; (2) no-build manual JSON inspection — chain checks span multiple files by hand; (3) Decision records — record rationale, not custody/chain state; (4) existing Source/Coverage records in the private workspace — data present, no verdict surface; (5) the Omnevum IntelInsight case concept — hashed-evidence/custody-log pattern absorbed behaviorally, no case-file format copied.
- **Measurable advantage:** one structured verdict per record (valid/expired/regressed/suspended/mismatch) from a single inspector call, replacing manual multi-file cross-checks; acceptance fixtures encode the verdict taxonomy.
- **Maintenance owner:** repository owner.
- **Acceptance tests (RED-first in implementation):** valid chain accepted; expired rejected; epoch regression/equivocation rejected via snapshot-chain checkpoint continuity when a checkpoint is presented (regular-mode prior-link covered); suspended-terminal handling per existing validators (state surfaced, suspended+manifest fails with a suspended-specific error); manifest/AuthorityStatement digest and cross-field (generation/epoch/spec) mismatch flagged; inspector is read-only (records unmutated); closed-schema unknown-field rejection inherited from existing validators (authority exact keys; manifest top-level keys on every path, deep Source/Coverage conformance via the bundle stage).
- **Reversible removal:** additive inspector module plus private-workspace surface; removal deletes both with no schema/wire change (public envelopes remain schema 3, private storage/export schema 1).
- **Gate verdict:** COMPLETE (closed 2026-12-31). Core inspector implemented RED-first (`src/schema3/provenance.mjs` + `tests/schema3/provenance-inspector.test.mjs`); private-workspace UI surface implemented RED-first (async WebCrypto twin `src/schema3/provenance-web.mjs` shipped to the private site only, read-only panel in `src/private/`, browser coverage in `tests/browser/provenance-panel.mjs` wired into `test:browser`); convergence trios returned zero-change on the final freeze after dispositioned fix cycles (cross-field/closed-keys/checkpoint/suspension/totality findings and the `PROVENANCE.csv` regeneration, all in-commit). Behavioral parity for the wider IntelInsight product remains NOT_RUN — this packet absorbs only the provenance-inspection job above.

## Phase 1 packet P2 — DrizzleDiva forecast lane (entry record, 2026-12-31)

- **Job (behavioral):** forecast/model-time depth over existing bundle forecast records — place-scoped confirmed forecasts whose validity window contains `now`, ranked like observations, surfaced in briefing selection.
- **Primary source re-verified at packet entry:** owner-owned Omnevum registry metadata for `drizzlediva-weather` (title "DrizzleDiva Weather", blurb "Your weather, what is nearby, your country, the world and the sky above, from free public sources", tagline "Here to the world", topic `home`, license `MIT`) in the recovered workspace. The source artifact (`apps/APPS-APPS-DrizzleDiva-v*.html`) is not present in the recovery workspace; no code, assets, or copy are taken from it or from any Omnevum file. Cleanroom behavioral reimplementation only.
- **Rights/privacy/cost:** registry license is MIT; regardless, only the behavioral pattern is absorbed — no DrizzleDiva code/copy/assets are incorporated and no live source is added (the source-rights register HOLD for live publisher jobs is unaffected). Selection runs locally over bundle records already present; cost is local compute and maintenance time only.
- **Distinct job:** `selectBriefing` validates forecast records (validity windows, expiry bounds) and then drops them — both briefing lanes select confirmed observations only, so a current-window forecast for the selected place is silently absent from every briefing surface.
- **Five matched comparisons:** (1) existing observations-only world/place lanes — same ranking/dispute/expiry discipline, no forecast lane; (2) no-build manual window checks per record — validity-window containment is recomputed by hand per record; (3) Decision records — record rationale/next-check, not forecast validity; (4) wider-area context lane in `projectSnapshot` — observations filed for ancestors, no forecast analogue; (5) the DrizzleDiva one-page-per-place weather concept — place-scoped forecast absorbed behaviorally, no page/copy sourced.
- **Measurable advantage:** current-window confirmed forecasts for the selected place appear deterministically in selection output (ranked, disputed-event-suppressed, window-checked) instead of being validated-then-dropped; acceptance fixtures encode window/rank/dispute semantics.
- **Maintenance owner:** repository owner.
- **Acceptance tests (RED-first in implementation):** current-window (validFrom ≤ now < validTo) confirmed forecast in selected-area scope is selected; future-window forecast excluded; unverified forecast excluded; forecast on a disputed event excluded; out-of-scope forecast excluded; ranking parity with observations (within-event representative by impact/reach/published/report id; cross-event order by impact/reach/published/eventId); scenario records remain excluded; `selectBriefing` shape and the frozen P1 oracle are untouched — the lane is an additive `selectForecasts` export over the shared selection core returning representative report ids (not eventIds) so display cannot diverge from selection.
- **Reversible removal:** revert the `selectForecasts` export, its `projectSnapshot` threading, the public forecast display wiring, and their tests (plus `PROVENANCE.csv` regeneration if shipped hashes then drift); no schema/wire change (forecast records are already schema-3 valid and `selectBriefing` shape is unchanged).
- **Gate verdict:** COMPLETE (closed 2026-12-31). Core slice and follow-up slice (projection threading + public display) implemented RED-first; convergence trios returned zero-change on the final freeze after dispositioned fix cycles (display-representative rep-id threading, boundary/cap/descendant pinning, docs coherence). Pre-existing note: world/place/disputed/context display lanes still resolve representatives via `bestReportByEvent` (max revision/impact) rather than selection representatives — a separately tracked pre-existing item outside this packet's forecast scope. Behavioral parity for the wider DrizzleDiva product (nearby/country/world/sky surfaces beyond the forecast lane) remains NOT_RUN.

## Phase 1 packet P3 — MullMatrix pairwise ranking (entry record, 2026-12-31)

- **Job (behavioral):** rank a Decision's options two at a time — deterministic pairwise schedule plus win-tally ranking (wins descending, input order breaking ties) over session comparisons.
- **Primary source re-verified at packet entry:** owner-owned Omnevum registry metadata for `apps/tickletodo-tasks/mullmatrix` (title "MullMatrix", blurb "Writes up a decision as a briefing: the question, rated options, evidence and a review date. Also ranks a list two at a time and plans seating", keywords, topic `money`; the entry carries no license field). The source artifact (`apps/APPS-WORK-MullMatrix-v*.html`) is not present in the recovery workspace; no code, assets, or copy are taken from it or from any Omnevum file. Cleanroom behavioral reimplementation only.
- **Rights/privacy/cost:** pattern derives from owner-owned product metadata; no third-party code/assets/copy and no live source are incorporated (the source-rights register HOLD for live publisher jobs is unaffected). Ranking is pure local computation over caller-supplied option strings; comparisons are session data unless a later UI slice persists them under existing private rules. Cost is local compute and maintenance time only.
- **Distinct job:** Decision records store options/evidence/review dates and the public display lists options flat under their report card; no pairwise comparison mechanic or deterministic ranking exists anywhere in `src/`.
- **Five matched comparisons:** (1) existing Decision display — flat option list, no ranking; (2) no-build manual pairwise tally — error-prone, no defined tie-break; (3) MPES Decision records — store the question/evidence/review, not a comparison mechanic; (4) existing practice drills (speed/countdown/cursor/typing) — session-mechanic precedent for recall, a different job from preference ranking; (5) the MullMatrix pairwise-ranking concept — absorbed behaviorally (schedule + win tally), no UI, scoring copy, or case format sourced.
- **Measurable advantage:** a deterministic total order from pairwise outcomes with explicit tie-breaks (wins descending, then input order), including defined cycle behaviour (equal wins resolve to input order), replacing ad-hoc tallies; acceptance fixtures encode schedule order, win counting, cycles, and invalid-input rejection.
- **Maintenance owner:** repository owner.
- **Acceptance tests (RED-first in implementation):** schedule is every unordered pair exactly once in input order; singleton schedule empty (empty option list INVALID); ranking orders by wins then input order (cycle → input order); duplicate comparisons accumulate; winner must be one of the pair and both must be known options; self-pairs, unknown options, duplicate/empty option strings, and >12 options are INVALID (12-option cap bounds a session at 66 pairs); inputs unmutated (read-only module).
- **Reversible removal:** delete the ranking module, its private panel/import wiring, shipped-list entries, and tests (plus `PROVENANCE.csv` regeneration if shipped hashes then drift); no schema/wire change (no new persisted fields, `selectBriefing` untouched).
- **Gate verdict:** COMPLETE (closed 2026-12-31). Core slice and private-workspace UI slice implemented RED-first (pairwise panel over session comparisons, shipped private-only); convergence trios returned zero-change on the final freeze after dispositioned fix cycles (display-representative threading is N/A here — ranking is computed, not re-selected; dev-mode serve-map completion, completion-state reset, and docs coherence, all in-commit). Behavioral parity for the wider MullMatrix product (briefing write-up beyond the option list, seating planner) remains NOT_RUN — this packet absorbs only the pairwise-ranking job above.

## Phase 1 packet P4 — ProjectPopQuiz exam-objective quizzes (entry record, 2026-12-31)

- **Job (behavioral):** exam-objective quiz mechanics over caller-supplied questions — bank validation, deterministic seeded option shuffle, and grading/scoring. Question *content* stays external (roadmap Library carve-out); no exam questions are sourced or copied.
- **Primary source re-verified at packet entry:** owner-owned Omnevum registry metadata for `pmquiz` / "ProjectPopQuiz Exams" (blurb "Practice exams for a project management certification, with 1,774 questions", keywords including timed/flashcards, topic `learning`; the entry carries no license field). The source artifact (`apps/APPS-WORK-ProjectPopQuiz-v*.html`) is not present in the recovery workspace; no code, assets, copy, or questions are taken from it or from any Omnevum file. Cleanroom behavioral reimplementation only.
- **Rights/privacy/cost:** mechanics derive from owner-owned product metadata; the underlying PMP-style exam content is third-party material and is expressly not incorporated. No live source is added (the source-rights register HOLD for live publisher jobs is unaffected). Quizzes run locally over caller-supplied items; cost is local compute and maintenance time only.
- **Distinct job:** private practice is reveal-and-self-rate recall over bundled lessons; no objective-question engine (validation, seeded shuffle, grading) exists in `src/`.
- **Five matched comparisons:** (1) existing reveal/self-rate practice — recall without discrete options or objective grading; (2) no-build manual quizzing — hand-shuffled options with ad-hoc scoring, no determinism; (3) Decision records — store rationale/review dates, not question mechanics; (4) existing speed/countdown/cursor/typing drills — session mechanics for recall/ranking, not objective grading; (5) the ProjectPopQuiz timed-exam concept — mechanics absorbed behaviorally (validated bank, seeded shuffle, timed-session shape left to the UI slice), no question content sourced.
- **Measurable advantage:** one validated, deterministically shuffled, objectively graded question set from a single call (seed-reproducible ordering, exact score/results), replacing manual option ordering and self-marking; acceptance fixtures encode validation, shuffle determinism/permutation, and grading semantics.
- **Maintenance owner:** repository owner.
- **Acceptance tests (RED-first in implementation):** valid bank accepted (1–200 questions, 2–6 unique options each, answer among options); duplicate ids/options, blank prompt/option, answer outside options, and >200 questions are INVALID; shuffle is a permutation in deterministic seeded order (same seed → same order, inputs unmutated, invalid seeds INVALID); grading counts correct answers, null choice counts incorrect, out-of-options or length-mismatched choices are INVALID.
- **Reversible removal:** delete the quiz module, its private panel/import wiring, shipped-list entries (build/hygiene/serve/e2e), both test suites and their wiring, and the Codebase mentions (plus `PROVENANCE.csv` regeneration if shipped hashes then drift); no schema/wire change (caller-supplied items only, `selectBriefing`/`projectSnapshot` untouched).
- **Gate verdict:** COMPLETE (closed 2026-12-31). Core slice and private-workspace UI slice implemented RED-first (session quiz panel over caller-supplied banks, shipped private-only; no timed mode in this packet); convergence trios returned zero-change on the final freeze after dispositioned fix cycles (sparse-shuffle totality, fallback-id collision, dev-mode serve completion, docs coherence). Behavioral parity for the wider ProjectPopQuiz product (exam content, timed exams) remains NOT_RUN and its content stays external — this packet absorbs only the quiz-mechanics job above.

## Phase 1 packet P5 — TrialTrek concepts + checks (entry record, 2026-12-31)

- **Job (behavioral):** learn-adjacent concept/check sequencing — a study session over caller-supplied units where each unit presents a concept then requires its objective check answered correctly before advancing (mastery gate), with per-unit attempt tracking.
- **Primary source re-verified at packet entry:** owner-owned Omnevum registry metadata for `trialtrek-accounting-reader` (title "TrialTrek Accounting Reader", blurb "A study reader that explains the accounting basics with examples and quick checks", keywords, topic `learning`; the entry carries no license field). The source artifact (`apps/APPS-EDUC-TrialTrek-v*.html`) is not present in the recovery workspace; no code, assets, copy, or accounting content are taken from it or from any Omnevum file. Cleanroom behavioral reimplementation only; curriculum content itself stays external (cf. RatioRodeo link-out).
- **Rights/privacy/cost:** pattern derives from owner-owned product metadata; no third-party code/assets/copy/content and no live source are incorporated (the source-rights register HOLD for live publisher jobs is unaffected). Sessions are pure local computation over caller-supplied units; cost is local compute and maintenance time only.
- **Distinct job:** private practice is reveal-and-self-rate (`repeat`/`ready`) per lesson with spaced ordering; P4 quizzes grade a flat bank. Neither sequences concept→check units nor gates advancement on an objective check.
- **Five matched comparisons:** (1) existing reveal/self-rate lessons — self-assessment, no objective gate; (2) P4 flat quiz bank — grading without concept sequencing or mastery gating; (3) no-build manual study — reader plus hand-marked checks, no tracked attempts/progression; (4) Decision records — rationale/review storage, not a learning sequence; (5) the TrialTrek reader-plus-quick-checks concept — structure absorbed behaviorally (concept unit, tied check, gate), accounting content not sourced.
- **Measurable advantage:** deterministic mastery-gated progression (wrong check stays on the unit and counts the attempt; correct advances) from one session transition, replacing self-rating with objective evidence per unit; acceptance fixtures encode gating, attempts, completion, and invalid-input rejection.
- **Maintenance owner:** repository owner.
- **Acceptance tests (RED-first in implementation):** valid units accepted (1–100 units, unique non-blank ids and concepts, each check valid under P4 bank rules); duplicate ids, blank concept, or invalid check are INVALID; wrong answer increments that unit's attempts and does not advance; correct answer records completion and advances; final correct answer completes the session; answering a completed session or with an out-of-options choice is INVALID; session transitions are pure (inputs unmutated).
- **Reversible removal:** delete the study-session module, its private panel/import wiring, shipped-list entries (build/hygiene/serve/e2e), both test suites and their wiring, and the Codebase mentions (plus `PROVENANCE.csv` regeneration if shipped hashes then drift); no schema/wire change (caller-supplied units only, practice/quiz/projection untouched in this packet).
- **Gate verdict:** COMPLETE (closed 2026-12-31). Core slice and private-workspace study UI implemented RED-first under MPES §8 packet discipline (session study panel over caller-supplied units, shipped private-only); convergence trios returned zero-change on the final freeze after dispositioned fix cycles (prototype-keyed attempt counting, hand-crafted session rejection, panel prototype-read, fallback-id collision, dev-mode serve completion, docs coherence). Behavioral parity for the wider TrialTrek product (accounting curriculum content) remains NOT_RUN and its content stays external — this packet absorbs only the concepts+checks job above.

## Phase 1 packet P6 — PlaylistProf spaced-review scheduling (entry record, 2026-12-31)

- **Job (behavioral):** spaced-review interval mechanics adjacent to practice scheduling — given an item's current interval/repetitions and a grade (`again`/`hard`/`good`/`easy`), compute the next interval and due instant under a packet-defined ladder (see Rights note: this is not FSRS-5).
- **Primary source re-verified at packet entry:** owner-owned Omnevum registry metadata for `library/watch-and-learn` / "PlaylistProf" (blurb "64 teaching channels offline, plus user-started player, local courses, timestamped notes, WebVTT transcripts, and FSRS-5 review", keywords, topic `learning`; the entry carries no license field). The source artifact (`apps/APPS-GUID-PlaylistProf-v*.html`) is not present in the recovery workspace; no code, assets, copy, channels, courses, notes, or transcripts are taken from it or from any Omnevum file. Cleanroom behavioral reimplementation only; channel/course content stays external.
- **Rights/privacy/cost:** pattern derives from owner-owned product metadata; no third-party code/assets/copy/content and no live source are incorporated (the source-rights register HOLD for live publisher jobs is unaffected). The ladder constants below are this packet's own definitions, not FSRS-5 weights (no FSRS source was consulted or reproduced; FSRS parity is explicitly NOT_RUN). Scheduling is pure local computation over caller-supplied state; cost is local compute and maintenance time only.
- **Distinct job:** private practice stores only last-rating/timestamp per lesson with no interval or due computation anywhere in `src/`; PlaylistProf's review-scheduling mechanics (grade → next interval/due) have no analogue — self-rate `repeat`/`ready` never computes when an item is due again.
- **Five matched comparisons:** (1) existing practice rows (`last` + `repeat`/`ready`) — history without scheduling; (2) no-build manual review diary — intervals tracked by hand, inconsistent; (3) P4 flat quiz grading — scores answers, schedules nothing; (4) P5 concept-check gating — advancement within a session, not spaced recurrence; (5) the PlaylistProf FSRS-5 review concept — scheduling pattern absorbed behaviorally as an original packet ladder, no FSRS weights, channels, transcripts, or notes sourced.
- **Measurable advantage:** deterministic next-interval/due computation per grade (again resets to due-now, hard/good/easy grow by fixed packet multipliers with a 365-day cap) from one pure transition, replacing absent scheduling; acceptance fixtures encode the ladder arithmetic, caps, and due boundaries.
- **Maintenance owner:** repository owner.
- **Acceptance tests (RED-first in implementation):** ladder arithmetic pinned per grade (again → interval 0/reps 0; hard ×1.2, good ×1.5, easy ×2.0 with first-rep floors 1/1/2 days, 365-day cap, reps incremented except again); invalid state/grade/timestamps are INVALID; due instant is last + interval (0 = immediate) and due-at-now counts as due; transitions are pure (inputs unmutated).
- **Reversible removal:** delete the review-schedule module, its private panel/import wiring, shipped-list entries (build/hygiene/serve/e2e), both test suites and their wiring, and the Codebase mentions (plus `PROVENANCE.csv` regeneration if shipped hashes then drift); no schema/wire change (caller-supplied state only, practice schema-1 rows untouched in this packet).
- **Gate verdict:** COMPLETE (closed 2026-12-31). Core slice and private-workspace review UI implemented RED-first under MPES §8 packet discipline (session review panel over caller-supplied items, shipped private-only); convergence trios returned zero-change on the final freeze after dispositioned fix cycles (state/domain bounds and due-overflow guards, reps-overflow closure, click-time grading stamps, dev-mode serve completion, docs coherence). Behavioral parity for the wider PlaylistProf product (channels, courses, notes, transcripts, FSRS-5 fidelity) remains NOT_RUN and its content stays external — this packet absorbs only the spaced-review scheduling job above.
