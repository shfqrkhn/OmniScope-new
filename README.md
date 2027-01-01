# OmniScope

Cleanroom implementation of the OmniScope limited briefing and offline-first static publication architecture targeting specification **OS-1.0-rc8** (public schema 3, private/export schema 1).

## Status (MCP — `0.2.0-mcp.0`)

- **Two runtime npm dependencies:** `maplibre-gl` 6.22.0 for the public globe and `lucide-static` 1.93.0 for build-time inlined icons (`docs/constitution.md` rule 1, `docs/operations/runtime-pin.md`). Everything else in `src/` and `publisher/` uses browser and Node built-ins. QA tools are `devDependencies`.
- **Included & verified:**
  - P1 deterministic World / Place / Dispute selector ([src/domain/selection.mjs](src/domain/selection.mjs)).
  - Full Schema 3 `AuthorityStatement`, `Manifest`, `Bundle`, client sync/revocation state machine, and browser-portable Web Crypto `Ed25519` + `SHA-256` verifier ([src/schema3/](src/schema3/), [src/client/](src/client/)).
  - Offline normalizers + deterministic editorial scoring rubric + CAP `Decision` option extractor + local-only live publisher dry-run for ECCC MSC CAP, GOV.UK, and NOAA PTWC/NTWC Tsunami ([publisher/](publisher/)).
  - P3/P4 stateless Public PWA shell with Service Worker offline reload, refresh button, accessible domain/impact/scope badges, and signed verified snapshot export ([src/public/](src/public/)). **Deployed public shell:** https://shfqrkhn.github.io/OmniScope-new/ — GitHub Pages serves the bundled **synthetic fixture snapshot only** (simulated `2030` dates and warnings, **not live data, do not rely on for safety**); Trusted Types and `connect-src 'self'` are enforced there via `<meta http-equiv="Content-Security-Policy">` (`frame-ancestors` header-only protection is not available from GitHub Pages). `.github/workflows/pages.yml` publishes `dist/public-site` on push to `main` independently of `ci.yml`.
  - P5/P6 separate-origin network-denied Private workspace with strict CSP headers, boot-time network API lockdown, 12 curated starter French lessons across 3 levels plus a separate 18-item non-official SLE practice track (`src/private/sle-practice.mjs`, independent linguistic review `NOT_RUN`), session-only R07 learned edit/remove/reset and consent-gated French offer-pause controls, practice history, local Saved Place with verified snapshot import, and Web Crypto `PBKDF2-SHA-256` (600,000 iterations) + `AES-256-GCM` encrypted backup & staged restore ([src/private/](src/private/)). **Saving and backup export are currently switched off** until the privacy audit on a real phone passes: changes last for the page session, records saved earlier are read and can be erased.
  - Static dual-origin release builder generating `dist/public-site/` and `dist/private-site/` with `_headers` and `vercel.json` edge configs ([tools/build-release.mjs](tools/build-release.mjs)) and CI workflow ([.github/workflows/ci.yml](.github/workflows/ci.yml)).
  - Automated multi-engine headless QA ([tests/browser/mcp-browser-qa.mjs](tests/browser/mcp-browser-qa.mjs)) covering **Chromium** and **WebKit (iOS Safari engine)**, **axe-core WCAG 2.2 AA** (0 violations), true offline SW reload, strict CSP inline-script block, R08 two-profile outbound traffic equivalence, Public -> Private snapshot download/upload handoff + tamper rejection, P6 encrypted backup/restore, and P4 authenticated suspension hold.
- **Remaining non-automated gates (outside automated harness):**
  - Physical Android / iOS handset testing with real TalkBack / VoiceOver / NVDA screen readers (live screen-reader runs remain `NOT_RUN`; owner direction 2026-12-31 uses automated axe/DOM/keyboard checks in their place for now — see [docs/operations/device-and-a11y-checklist.md](docs/operations/device-and-a11y-checklist.md)).
  - Owner/legal redistribution sign-off ([docs/operations/source-rights-register.md](docs/operations/source-rights-register.md)) and live scheduled publishing or any hosting beyond the owner-authorized GitHub Pages public shell above.
  - Human P7 multi-day usefulness comparison against existing workflows.

## Requirements

- Pinned Node runtime: **Node v26.15.1** (see [docs/operations/runtime-pin.md](docs/operations/runtime-pin.md)).

## Commands

Using pinned Node `v26.15.1` on your `PATH`:

```bash
# 1. Unit, schema 3, client sync, property, publisher, privacy & loopback tests (Node test suite)
npm test

# 2. Anti-vibe-debt gate (Biome + Knip)
npm run lint && npm run knip

# 3. Core mutation gate (>=85% Stryker across domain, crypto & sync cores)
npm run test:mutation

# 4. Build static dual-origin release directories under dist/public-site and dist/private-site
npm run build:release && npm run verify:release-hygiene

# 5. Multi-engine Chromium + WebKit + axe-core + offline + privacy + suspension browser QA (serves dist/)
npm run test:browser

# 6. Lighthouse CWV + real startFlow Timespan INP + 5-viewport + pseudo-l10n + pixelmatch + chaos QA (serves dist/)
npm run test:lighthouse

# 7. Local-only live dry-run (requires OMNISCOPE_LIVE_DRILL_ACK=local-dry-run-only; writes gitignored .live/; owner-confirmed epoch purge adds OMNISCOPE_PURGE_CONFIRM=purge-epoch-<N+1> with --purge) & dual-origin loopback server (4810/4811)
npm run publish:live-dry-run && npm run serve:live
```
