# OmniScope — Master Product and Engineering Specification (MPES)

## 1. Identity and control

- **Spec ID:** OS-1.0-rc8 (schema 3 public wire, schema 1 private/export), consolidated 2026-12-30.
- **Status:** Alpha cleanroom construction accepted (ADR-001, 2026-12-29; constitution amended 2026-12-30). No public release, hosting, or live scheduled publishing is authorized.
- **Lineage:** This MPES adopts the 12-section structure, mission, requirements R01–R15, acceptance shape, and reconstruction contract of the OS-1.0-rc5 handover MPES, carried forward onto the rc8 wire contract that superseded it. The rc5 file (schema-1 wire, pre-implementation hold) is historical provenance, not the operative schema.
- **Inputs bound at adoption:** rc5 handover (saved-copy SHA-256 `FC84ADDF1732B0FEA96D41315EAF71C45FA33E38FDFA8003065A8F61B5650A23`), qq v10.48 instructions (saved-copy SHA-256 `F3A95B68BDC638BBA7F667163CB92A36D34E30D0CE0C0377A8F863FF30FDA1FE`), `docs/constitution.md`, ADR-001/002/003. Stamp outputs with spec ID, release ID, and input manifest digest. Record requirement, reason, migration, tests, and reversibility for every change. Breaks require a new major schema. Corrections never rewrite history.
- **Guardrails:** `docs/constitution.md` rules 1–5 are immutable without explicit owner authorization. Cleanroom: zero inherited code, assets, or configuration from any other repository; never commit private handover packets, signing keys, raw third-party captures, personal identities, or local workstation paths.

### Execution-authority table

| Scope | Authority |
|---|---|
| Granted now | Build and repair the alpha cleanroom implementation on its lane branch; run offline tests and local dry-runs on synthetic/fixture inputs; maintain this MPES, `docs/Codebase.md`, constitution, and ADRs under version control. First packet for new work: the earliest open packet in §8. |
| Needs fresh owner authorization | Public hosting or deployment; live scheduled publishing; third-party redistribution of any source; new runtime dependencies or installs; accounts, terms acceptance, spending; signing-key rotation; enabling private persistence (`PERSIST_PRIVATE`) or backup export; retirement of any component. |
| Forbidden | Uploading personal content; tracking, ads, or analytics; identifiable fixtures; embedded service credentials; scraping subscriber sessions; private cloud AI; automatic sync; runtime network calls conditional on user selection; treating a planning document as publication permission. |

### rc5 → rc8 divergence record (explicit, never silent)

| Area | rc5 (ancestor) | rc8 (operative) | Authority |
|---|---|---|---|
| Public wire schema | Schema 1 manifest/bundle; SHA-256 digest only ("detects corruption, not publisher compromise") | Schema 3: signed `AuthorityStatement` (pure RFC 8032 Ed25519 over `"OmniScope-Authority-v3\n"` + RFC 8785 JCS omitting `signature`, canonical 86-char unpadded base64url), `epoch`/`epochChain` suspension floors, ≤48 h validity, clock-skew guard applied strictly post-signature | ADR-001 decision 2A; constitution rule 3 |
| Manifest | `schema, spec, mode, generation, issued, prior?, priorHash?, bundleBytes, sha256, sources, coverage` | Same fields plus `epoch` (see §6) | ADR-001 2A |
| Report | `status` enum incl. `disputed`; text ≤500 chars | `issuerState` (`active`/`disputed`/`withdrawn`), `timeBasis`, optional `verbatimAlert?` ≤4000 chars, hazards-only, normalized `\n` permitted; `summary` ≤500 carries factual header | ADR-001 3A |
| Assessments | None (confirmation lived in `reason`) | `Assessment` records with `basis`; forbidden on disputed/expired/withdrawn/superseded tips (M-3) | ADR-001; §6 |
| Suspension | Purge-only revocation story; no boundary flag | `suspendedAtEpochBoundary = (len(epochChain) == 0)` persisted on suspension (M-1); epoch-boundary suspension admits same-epoch purge recovery, mid-epoch does not | ADR-001 M-1 |
| Pilot scope | "Limited world briefing", two domains aspirational | Transparent regional pilot: Canadian weather (ECCC MSC CAP, episodic PTWC/NTWC tsunami) + GOV.UK public affairs; labelled research preview until global coverage qualifies | ADR-001 4A |
| Technology | Dependency-free start; no map library prerequisite | Owner direction 2026-12-30: newest qualified technology per aspect; exactly two pinned runtime deps (`maplibre-gl` 6.22.0 globe, `lucide-static` 1.93.0 inlined icons), each with recorded review, ≥14-day release age, no runtime network calls, removal path | ADR-003; constitution rule 1 |
| Private persistence | P6 opt-in persistence after P5 audit | Built, but saving/export switched OFF (`PERSIST_PRIVATE=false`) until the P5 real-device audit passes; earlier-saved records remain readable/erasable | Constitution rule 2; ADR-002 |

Literal rc5 adoption was rejected where it would regress the rows above: shipping schema-1-only verification would remove publisher-compromise protection that ADR-001 deliberately added. Requirements intent (R01–R15) is unchanged; the wire and technology rows are the recorded evolution.

## 2. Mission and experience

Help someone understand consequential world changes and decide whether to act, with time left to live. Ship a blank public product: no personal biography or employer data. Knowledge, agency, play, and rest are equally legitimate; existing owner products keep their independent jobs (this MPES adds no tabs to them).

On opening, the public shell answers what changed, where, when, why it matters, and what is uncertain. One direct jump reaches a place; one reaches private practice. No sign-in, mandatory setup, or tracking. Engagement is not a goal; success is a correct understanding or a completed activity with less effort.

First release is a **limited briefing**: hazards plus one independently sourced non-hazard domain, one local lens where coverage permits, and one small offline practice tool. Never describe a single hazard feed as world news. The v1.0 pilot is transparently regional (Canadian weather + UK public affairs, ADR-001 4A) and labelled a research preview until global hazard coverage is qualified. If a second domain fails rights or quality review, the build stays a research preview. Proposed first local demonstration: Canadian weather. French is the first private activity because it reuses public material without a second live service.

Display "Selected world developments" and visible geographic, language, and domain coverage; show "Limited coverage" when feeds are missing. Two sources describing one event do not satisfy two domains. A delayed national statistic is context, not global breaking news. The independent global ranking, local-only personal choices, manual encrypted transfer, and zero incremental expense are settled requirements.

## 3. Requirements and observable checks

Each check is mandatory for 1.0 unless marked later. Record a failing example before implementation and retain it unchanged through green and refactor (AGENTS.md test discipline: RED → GREEN → negative controls + full suites).

| ID | Required behaviour | Oracle |
|---|---|---|
| R01 | Show up to five eligible world stories and a separate place view. | Two profiles with different places see identical world order; local sets differ. No matching reports means coverage unknown. |
| R02 | Make provenance, recency, reasons, uncertainty, and corrections visible. | A correction replaces its predecessor in Now; history preserves both. Thirty copies with one origin count once after publisher normalization. Conflicting reports remain visibly disputed. |
| R03 | Move world → country → subdivision → municipality → local → hyperlocal where supported. | Skip absent levels without inventing detail. Back restores time, scroll, and place. Explore elsewhere without changing the saved place. |
| R04 | Separate observed, forecast, and hypothetical information. | Show publication, event, valid interval, and retrieval times. Expired forecasts lose current status. Suppress predictions without evidence. Never express association as cause. |
| R05 | Offer optional decision help including wait, do nothing, and inspect original attribution. | Only sourced options, uncertainty, and next check appear. Corrections or expiry withdraw invalid advice. No action is executed. |
| R06 | Offer one direct private French exercise using bundled, reviewed material (twelve-lesson starter set enforced, H9). | Beginner can read a phrase, recall it in writing without saving text, speak privately without microphone, reveal a model answer, self-rate or skip. Resume offline. No score implies official standing. |
| R07 | Private adaptation starts off. | Opt in locally, show and edit learned preferences, undo a suggestion, reset completely. After a long absence show one restart, zero debt. |
| R08 | No personal egress, including derived preferences. | No private field, region, identifier, route, query, prompt, or asset choice changes outbound traffic. A deliberately instrumented leaking fixture must fail. |
| R09 | Cache validated public data; retain local state across ordinary restarts. | After one complete load in airplane mode, read the last dated snapshot and resume practice. Missing data has an explicit empty state. No fake live status. |
| R10 | Allow explicit encrypted local export and restore. | Wrong secret, altered file, incompatible version, quota failure, or cancellation leaves prior data unchanged. Restore a clean profile and compare logical records. Export stays disabled until the P5 audit passes (§1). |
| R11 | Remain operable on small screens and assistive technology. | Complete core journeys at 320 CSS px and 200% text, keyboard, TalkBack, and VoiceOver. No drag-only controls, lost focus, or reliance on colour. Physical-device runs remain `NOT_RUN` until the device checklist executes. |
| R12 | Zero incremental spend, no AI, account, or subscription dependency. | Remove every AI endpoint and key; simulate exhausted quota. Briefing, source inspection, offline tool, and recovery still work. |
| R13 | Preserve local control. | Reject permissions without loss of the core. Erase clears user records, learned state, and drafts after confirmation. Offer separate removal of public cache. Explain external exports remain. |
| R14 | Show what changed over time and how stories relate. | Two snapshots show added, corrected, and withdrawn records. Typed links show supporting evidence. Missing intervals cannot be played as known history. |
| R15 | Fail safely across upgrades and retirement. | Interrupted update reopens the previous valid build or an explicit recovery screen. Old exports remain readable under the supported migration contract. |

## 4. UX, information architecture, and interaction design

Bottom destinations World, Place, Practice with Settings in the header. Default World shows headline, place, age, impact reason, and evidence status in that order. One open detail shows timeline, related items, source citations, and relevant decisions. A compact locator (3D globe) is optional decoration over the complete card list, never required for navigation; the card list remains the complete accessible view and works without the globe. Keep a visible return to Now. Use device locale for display, UTC for ordering; identify the source time zone when showing local deadlines.

Place opens a searchable bundled hierarchy. A local filter may be used in memory; only the separate private control saves an area on this device. Manual choice is always available. GPS is a later opt-in and never assumed. Hyperlocal means an area with real evidence at that precision. Personal activities remain accessible from every scale.

Practice opens immediately via a local shortcut. The first exercise works with no saved history. Count only French offers in this release. Never store a draft response. On first save explain local loss risk and recovery. End with Done or Stop. Suggestions are dismissible and optional. With consent, after two skipped offers for the same activity show one choice to pause it at the next voluntary visit. No unsolicited coaching, streak penalties, or scheduled prompts.

Support loading, usable cache, partial, empty, offline, stale, disputed, denied, invalid import, storage full, update pending, and recovery states. Keep the last usable screen visible during refresh. Announce changes politely. Honour reduced motion, semantic headings and landmarks, visible focus, 44 CSS px controls, and WCAG 2.2 AA. English interface first; French lesson content carries language tags. No claim of complete bilingual UI. Trusted Types is enforced on both origins (public policy admits only service-worker and globe-worker URLs; private allows no policy); browsers without Trusted Types ignore it.

## 5. Architecture and rejected alternatives

One static mobile PWA (public origin) plus a separately packaged, separately originated network-denied private workspace; a separate publisher with no client upload route and no access to private data. Native HTML/CSS/ES modules, semantic lists, service worker for public files, IndexedDB/local storage for local records. A dedicated origin with no unrelated apps, embedded analytics, or third-party scripts. All runtime files ship with the app; the globe loads only shipped files — no tiles, fonts, sprites, or location-dependent requests.

**Transport invariant.** Publisher-side snapshots are the only live-feed route; the client never calls a feed provider. One common public manifest, complete bundles, one common asset set. No request conditional on a selected map rectangle, including HTTP Range, style, glyph, font, terrain, or tile requests. Reject partial responses to whole-bundle reads. A map may use only already-verified local bytes. Integrity checks run before parsing imported files; executable content is rejected. Prior data stays intact on any failure except a verified revocation.

**Cryptographic durability.** Every public snapshot verifies the Ed25519 `AuthorityStatement` (JCS canonical preimage, ≤48 h freshness, clock-skew guard strictly post-signature), `Manifest`, and `Bundle` SHA-256 digests and structural invariants before display. Mutable pointers (`/public/authority.json`, `/public/current.json`) use `Cache-Control: no-store` / `cache: 'no-store'`. Authenticated suspension or epoch advance commits durably before bundle validation and holds display until trusted recovery.

**Residual trust.** A hosted publisher can change delivered code. CSP alone cannot guarantee privacy against a compromised update, navigation, OS backup, or malicious browser. Hosting reveals ordinary connection metadata. If independent isolation cannot be demonstrated on real devices, public mode stays stateless, personal functions stay disabled there, and a separately verified offline installation is qualified instead. That change needs owner review and blocks combined 1.0. Never silently relax privacy. Per ADR-002, if the seamless cross-origin shortcut fails the real-device two-profile capture, fall back to the two-step verified offline reader (import one complete static public bundle locally) rather than relaxing privacy.

**Rejected:** a favourites-folder clone as the product (kept only as the utility control); a live globe duplicating mature products (the shipped globe is local-bytes-only decoration, ADR-003); CesiumJS (tiled, large), Mapbox GL JS (not open source), a framework rewrite (no task needs it); account-backed dashboards, general knowledge graphs, unbounded agents, hosted personal databases (fail scope or privacy); native wrappers (maintenance); calendar/messaging/email integrations by prefilled handoff from private mode. Existing owner products retain their jobs; no migrations, retirements, data transfers, or redesigns are implied by this MPES.

## 6. Exact data schemas, flow, persistence, and interfaces

All records are **closed**: unknown fields, duplicate keys, and control characters are rejected everywhere (sole exception: `\n` inside `Report.verbatimAlert?`). UTF-8 JSON with unique keys. IDs are 1–64 ASCII letters/digits/`-`/`_`. Times are UTC ISO 8601 to whole seconds ending `Z`. Text is plain Unicode, trimmed, ≤500 chars unless stated; rendered as text, never markup. HTTPS links only, exact approved host, no user info, query, fragment, or port. Limits apply before parsing and after decompression.

### Public wire — schema 3

- `AuthorityStatement` (≤64,000 bytes raw and expanded): `schema, spec, keyId, epoch, state (active|suspended), issued, validUntil (≤48 h after issued), epochChainComplete, epochChain[]` (≤256 entries of `{generation, manifestSha256, issued}`), plus `currentGeneration, currentManifestSha256` when active or `suspensionReason` when suspended, and `signature` (pure RFC 8032 Ed25519 over `"OmniScope-Authority-v3\n"` + RFC 8785 JCS UTF-8 JSON omitting `signature`; canonical unpadded 86-char base64url `^[A-Za-z0-9_-]{85}[AQgw]$`). Exact key sets per state; no extra keys.
- `Manifest` (≤64,000 bytes, ≤32 sources): `schema=3, epoch, spec, mode (initial|regular|purge), generation (32 lowercase hex), issued, prior? + priorHash? (together, SHA-256 of immutable prior manifest), bundleBytes (1–512000), sha256 (lowercase 64 hex over exact bundle bytes), sources[], coverage[]`. Unique by generation; generation IDs never reused; a generation can never shadow the pointer.
- `Bundle` (≤512,000 bytes; ≤1000 reports, ≤2000 areas, ≤2000 links, ≤100 lessons, ≤50 decisions): `schema=3, generation, areas[], reports[], assessments[], links[], lessons[], decisions[]`. All referenced items present in the same generation.
- `Source`: `id, label, allowedHosts[], isPrimaryAuthority, reportingGranularity, rightsURL (HTTPS), credit, checked, reviewDue, maxAgeSec (60–604800)`. Suspend at `reviewDue`.
- `Coverage`: `sourceId, areaId, domain (hazards|publicAffairs), checked, state (ok|missing|failed|restricted), completeness (complete|partial|unknown)`, keyed by source+area+domain; a missing row means unknown.
- `Area`: `id, label, level (world|country|subdivision|municipality|local|hyperlocal), parentId?` (required except the single world root; parent strictly coarser).
- `Report`: `id, eventId, revision (1–10000), originId, sourceId, domain, areaIds (nonempty unique), title (≤120), summary, verbatimAlert? (≤4000, hazards-only, `\n` permitted), reason, url, timeBasis (declared|revision), occurred, published, retrieved, expires, kind (observation|forecast|scenario), issuerState (active|disputed|withdrawn), impact (0–3), reach (0–3), validFrom?/validTo? (required for forecast/scenario), supersedesId?` (required after revision 1). `originId` beginning `unknown_` marks an unknown origin (excluded from counts; cannot be confirming authority; reserved prefix forbidden on real origins).
- `Assessment`: `id, reportId, basis (authority|corroborated|disputed|unverified), independentOriginsVerified, evidenceIds, checked, until, rationale`. Forbidden on `issuerState == disputed` tips and on expired, withdrawn, or superseded reports (M-3).
- `Link`: `fromEventId, toEventId` (distinct), `relation (sharesPlace|follows|associated|reportedCause|contradicts)`, `evidenceIds` (nonempty), `explanation`. Reported cause requires explicit attribution.
- `Decision`: `id, eventId, evidenceIds` (nonempty unique exact report revisions), `options` (1–3 sourced plain texts; wait and do-nothing shown separately), `nextCheck, expires`. Suppress at the earlier of `nextCheck`/`expires` or if any evidence is disputed, expired, superseded, or withdrawn; every cited revision must be latest, current, confirmed, and undisputed. No binding or high-stakes directives; no action executed.
- `Lesson`: `id, prompt, model, level (beginner|intermediate|advanced), eventId?, credit`. No remote assets.

### Flow and invariants

Static reads only: at initial load and foreground resume if ≥6 h since last success, read `/public/current.json` and `/public/bundles/{generation}.json` by validated ID — no credentials, referrer, or tracking parameters. Read the immutable prior manifest when referenced, validate against `priorHash`, load its bundle; never follow the chain further. Recheck the pointer before committing; any change, missing prior, digest failure, or unsolicited older pointer aborts the transaction. Rollback publishes corrected content as a new generation with a later `issued`. Exceptional purge (owner-reviewed publisher reset only) overrides chain/prior requirements for revocations and invalidates prior public cache/history on next verified contact before displaying reports. Accept only `200` JSON (identity or gzip) within raw and expanded caps, or a validated unchanged cache on `304`.

Ordering uses `published ≤ retrieved ≤ issued`, `expires` after `published`; observations require `occurred ≤ published`; forecast/scenario intervals increase with expiry no later than `validTo`. At or after the earliest of expiry, source `reviewDue`, or `retrieved + maxAgeSec`, a record leaves current results. Revision keys are `(eventId, originId, revision)`; resolve the latest revision per event+origin across all records **before** status, expiry, scope, or place filters — never resurrect a superseded record. Require self-contained, nonconsecutive-free chains; retire a chain only once every revision is ineligible on time grounds (approved purge excepted). A `contradicts` link is active only while every cited revision is latest, in time, covered, within review, and neither withdrawn nor unverified; any current disputed status or active contradicts link overrides confirmation. Confirmed observations only in the top five; group by event, exclude disputed events, order by impact desc, reach desc, publication desc, event ID ASCII asc. Forecasts, disputed signals, and scenarios appear in separate labelled sections. Impact 0 unknown / 1 limited / 2 substantial / 3 severe; reach 0 unknown / 1 local / 2 national / 3 cross-border.

### Private storage and export — schema 1

- `LocalPreferences`: `schema=1, savedAreaId?, adaptation (default false), paused (default false), lessonId?, skips (0–2, default 0)`. Unknown saved area/lesson becomes unset with a notice.
- `Practice`: `lessonId, last, rating (repeat|ready)` — one latest row per lesson; draft text is never stored. Long absence = 14 days since latest row → one restart offer, no catch-up queue. Skip increments `skips` only with opt-in; Done resets it; disabling adaptation erases derived skips/pause without discarding intentional practice history; undo is session-only.
- Private export payload: `schema=1, spec, exported, preferences, practice[]` — no public cache, device IDs, or credentials. Encrypted backup uses Web Crypto `PBKDF2-SHA-256` (≥600,000 iterations) + `AES-256-GCM`, staged restore with preview, atomic commit or original retained; wrong secret, altered file, incompatible version, quota failure, or cancellation changes nothing. Saving and export stay off until the P5 audit passes.

Private-origin contract: separate origin, `default-src 'none'; connect-src 'none'`, zero links/forms/frames/external URLs, boot-time network-API lockdown, top-level document only (no opener/parent/shared service worker/analytics/new-window/history side effects). Only validated static public material passes inward (the verified snapshot file); nothing containing private state leaves.

## 7. Production pipeline

Each source needs a named publisher, exact endpoint, data and display rights, credited origin, permitted transformations, quota, scope, delay, update interval, error handling, sample, expiry, and removal path — recorded in `docs/operations/source-rights-register.md`. Operational intake status is **HOLD**: all normalizer tests run offline on synthetic/fixture inputs; no live scheduled fetching is enabled until each row moves from `Pending owner sign-off` to `Approved` with dated sign-off and a live cancellation/withdrawal drill.

Fetch once centrally, preserve source times, validate, group, compare with the previous generation, stage immutable content, verify digest, publish pointer last. Preserve original weather-alert wording and meaning or omit with an explicit coverage warning. Do not republish copyrighted articles. No publisher secret exists in a static build. Reject arbitrary input URLs, redirects outside the allowlist, oversized data, and instructions embedded in source material. No training on user data. A partial release labels gaps; failed validation retains the prior version and shows its age.

Reproducible build from reviewed inputs: system fonts, original UI, no remote CDN scripts. Every later dependency and asset is locked by version, digest, licence, security review, and rollback; BOM, provenance (`assets/PROVENANCE.csv`, `assets/DEPENDENCIES.csv`), output sizes, and test results are recorded. No usage-based billing, automatic credit fallback, or runtime subscription. AI may help prepare public material only after evidence review; no automatic release of AI claims. Live dry-run (`publisher/run-live.mjs`) is local-only and writes gitignored `.live/`; sandbox fixture mode (`npm run fixture:alpha`) is the default build input.

## 8. Execution packets (dependency-ordered, test-ready)

Work in order. Each packet records start state, red command and actual failure, minimal green, negative control, regression run, review, checkpoint, and rollback. A missing tool is not a valid failing oracle. Stop for missing authority.

| Packet | Deliverable | Exit or stop | Actual status (2026-12-30) |
|---|---|---|---|
| P0 | Packet inventory, isolated feasibility probes, open-decision review | Study results match; no product change | Done historically (rc5 §11 evidence); fresh cold reconstruction `NOT_RUN` |
| P1 | Pure deterministic world/place selector on synthetic records (R01–R04) | Red then green on frozen oracle, incl. deliberate ranking regression detected and restored | Done (`src/domain/selection.mjs`, `tests/domain/selection.test.mjs`) |
| P2 | Publisher, rights register, fixed-size snapshots, failures (R02, R04, R09, R12, R14) | Two licensed domains, checked syndication, outage replay | Partial: offline normalizers + dry-run built; rights sign-off pending → live HOLD |
| P3 | Accessible world/place/timeline/source flows (R01–R05, R11, R14) | Comparison vs bookmarks on real devices; fixed public fixture before P2 completes | Built (headless-verified); real-device comparison `NOT_RUN` |
| P4 | Install, update, offline cache, rollback (R09, R12, R15) | Interrupt each stage and resume; no mixed releases | Built (SW offline reload, suspension hold, browser QA); physical interruption `NOT_RUN` |
| P5 | Private isolation + disposable in-memory practice (R06–R08, R13) | Two-profile network audit + independent threat review; failure blocks P6 | Built; real-device/proxy audit `BLOCKED` (device checklist) — persistence therefore OFF |
| P6 | Opt-in persistence, learning, export/import/erase (R06–R10, R13, R15) | Clean-device restore + negative tests pass | Built and headless-verified; enablement awaits P5 audit + clean-device restore |
| P7 | Cost, rights, accessibility, usability, operational drills, cold reconstruction | Signed decision record: publish or hold; no implicit deployment | Open: physical-device, screen-reader, rights, and usefulness-trial gates unexecuted |

## 9. Acceptance, quality gates, and definition of done

Required evidence per requirement: failing test, immutable oracle digest, passing result, negative control, environment, independent review, named residual risk. Repair an incorrect oracle only via versioned change + fresh red test. Retain flaky failures as defects. No hidden exemptions.

- **Accuracy.** Every displayed claim traceable; zero invented local effects, unlabelled stale records, or double-counted origins in fixtures. Human review of multi-source coverage/ranking across ≥3 regions before launch: `NOT_RUN`.
- **Utility.** Five matched examples vs a bookmarked workflow (≥4 correct within 30 s, no accuracy loss, lower median time or fewer steps): `NOT_RUN`; P7 human trial gates any public claim.
- **Privacy.** Fresh/saved/erased/offline/failed/updated profiles compared on destinations, bodies, headers (incl. byte ranges), dynamic resources, cache misses, and timing, with URL canaries, blocked-third-party checks, and a positive leak-detector control. Headless Chromium/WebKit evidence exists (`tests/browser/`); physical two-profile proxy capture is `BLOCKED` on devices. Fail closed.
- **Performance & bundle (optimization-phase targets, constitution rule 4).** Uncompressed public shell well under 300 KiB (gzipped JS ≤150 kB excl. globe); globe gzipped ≤900 KiB; Lighthouse Performance ≥90 (LCP ≤2.5 s, CLS ≤0.1, TBT ≤200 ms), Accessibility ≥95, Best Practices ≥95, Timespan INP ≤200 ms. **Measured gaps (report, not pass):** public gzipped JS 33,199 B (in target); globe gzipped 1,254,705 B (**over** the 900 KiB target); Lighthouse public-page score 70 with ~2.8 s total blocking time on 2026-12-30 (**under** the ≥90 target). Budgets report and never veto before the optimization phase; they must be met, or owner-accepted changed, before any public release. No desktop-only substitution for device performance claims.
- **Lint/dead code.** `biome check` = 0 errors; `knip` = 0 unused files/exports/dependencies.
- **Mutation.** Stryker ≥85% on core domain/crypto/sync modules, with known-bad negative controls (release-hygiene control set must pass 5/5).
- **Accessibility.** WCAG 2.2 AA: axe-core 0 violations (Chromium + WebKit), ≥44×44 px targets, 0 horizontal overflow at 320×568 / 390×844 / 412×915 / 768×1024 / 1440×900, 200% text zoom, +40% pseudo-localization. Human screen-reader runs `NOT_RUN`.
- **Resilience.** Empty, malformed, oversized, disputed, stale, correction, withdrawal, disabled-storage, evicted-cache, interrupted-update, and failed-restore cases covered headlessly; prior build + snapshot recovery demonstrated by automated interruption paths. Any unresolved privacy, rights, data-loss, cost, or core-accessibility failure blocks release. All R01–R15 mandatory.

**Definition of done (per packet):** red captured → minimal green → negative control → affected + full suites green on pinned Node → review findings dispositioned → provenance/receipt rebound → checkpoint committed. A packet is done only at that evidence bar; labelled partial otherwise.

## 10. Release and operations

Use separate preview and production origins. Release only after owner authorization (§1). Validate free quotas before every deployment. Initial budget: four public builds/day (124 per 31-day month) plus ≤30 release/retry jobs. Disable upstream work on exhaustion and keep a visible dated snapshot. Monitor public artifacts only; no user analytics. Verify freshness each run; review broken sources weekly, dependencies monthly, rights at renewal or change. Public outage notice if two consecutive cycles fail. Never imply emergency-alert coverage.

For failure: freeze publishing, identify the last good immutable release, restore shell and compatible snapshots together, test on clean and existing installs, communicate limitations. A revoked source is removed, never restored. Private state stays untouched; destructive migrations pause. For a suspected privacy incident: disable the affected feature, warn users through the public release channel, rotate affected publisher credentials only with approval, and requalify.

Retirement requires owner approval, advance notice, last compatible offline reader and tested export, removal of feeds and jobs, revocation of publisher credentials, preserved licence records, and explicit local-erasure instructions. Never remotely erase private content.

## 11. Actual execution and continuity evidence

Evidence is recorded per run with commit + dist-artifact binding (`tools/generate-receipt.mjs`); a run record bound to an older commit reads `STALE`, never `PASS`. At adoption time (HEAD `a4fa69f`, branch `a6-release-gates`):

| Evidence | Actual result and boundary |
|---|---|
| Node suite (pinned v26.15.1) | 128 tests pass, 0 fail — domain selection, schema 3, client sync, publisher, privacy, private, property, tools, public, e2e. Fresh baseline re-run at MPES adoption reproduced 128/128. |
| Release hygiene | PASS; negative controls 5/5; runtime dep count 2; provenance 37 shipped files; public JS gzip 33,199 B; globe gzip 1,254,705 B (budget warning, §9). |
| Typecheck / knip | PASS (`tsc` checkJs, 0 unused). Biome: 0 errors; warnings/infos remain (triage in §9 scope; intentional patterns retained). |
| Release receipt at `a4fa69f` (pre-adoption) | **HOLD** — mutation, Chromium, WebKit, R08, P4, and Lighthouse records were bound to earlier commits (`STALE`). |
| Evidence refresh at adoption HEAD | Node, mutation, browser, and Lighthouse records refreshed on the adoption commit with a clean tree; `tmp/release-receipt-web.json` is the binding artifact (`overallStatus` for alpha evidence, `publicReleaseStatus` for the public-release perf gate — `HOLD` while §9 gaps stand). Records older than 24h, dirty-tree records, variant/engine mismatches, or sub-85% mutation read `STALE`. Lighthouse known gap: score 70, TBT ~2.8 s (§9). |
| Physical devices / screen readers | `NOT_RUN` — Android TalkBack, iOS VoiceOver, NVDA, proxy traffic capture, airplane-mode reload on hardware: all open in `docs/operations/device-and-a11y-checklist.md`. |
| Rights | `docs/operations/source-rights-register.md`: operational HOLD; every row pending owner sign-off (NWS reserve on hold). No live scheduled fetching. |
| Historical P0 (rc3/rc4 archive) | Superseded by the built implementation; retained as provenance only. Internal digests detect corruption, not authenticity. |

Open gates (none waived): (1) distinct utility vs current workflows (P7 trial); (2) rights + current evidence for two domains; (3) actual isolation across public updates on both mobile platforms; (4) maintained encrypted recovery format with golden vectors on a clean device; (5) truly free hosting at measured load; (6) accessibility, recovery, operational, and cold-reconstruction trials. Maintain one evidence/decision log as implementation proceeds; record dated corrections rather than silently changing intent.

## 12. Reconstruction contract

`docs/Codebase.md` is the companion reconstruction contract: exact build/run/test commands, inputs and pins, environment, expected outputs, module map, invariant-to-test index, and recovery steps, sufficient for a cold worker with only this MPES, `docs/Codebase.md`, and the repository to rebuild, test, and recover the product without inaccessible ancestors, private data, or companion files. External links in research notes are references, not mandatory inputs.

**Cold qualification:** a fresh worker using only these documents picks the earliest authorized open packet (§8), writes its failing oracle, builds a minimal verified slice, and recovers from interruption — in a separately authorized trial; until then cold reconstruction is labelled `NOT_RUN` (current status). Interruption drill: recover the red checkpoint with only MPES + Codebase.md + that checkpoint in a fresh approved context, reproduce failure, complete green, reproduce independently; retain logs. Review output without author answers; never award independence for same-session self-review.

**Expansion and removal.** Future map depth, planetary context, wider reporting, full history, predictive exploration, local interests, GPS, QR transfer, on-device AI, news-linked French, workouts, social/board games, actor lookup, flights, radio, travel, hobbies, and professional aids are research lanes, not scope. One feature at a time: distinct job, five matched comparisons vs existing/no-build, explicit measurable advantage, rights/privacy/cost evidence, maintenance owner, acceptance tests, reversible removal; owner approval before implementation. Keep independent shortcuts. No general personal database, work records, automatic sync, or game studio. The single source of normative product scope is §§1–10 of this MPES, with §§11–12 as evidence and continuity; external references never override it. Spec defines intent; code defines observed behavior (`docs/Codebase.md`); resolve divergence explicitly and version the contract.
