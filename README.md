# OmniScope

Cleanroom implementation of the OmniScope limited briefing and offline-first static publication architecture targeting specification **OS-1.0-rc8** (public schema 3, private/export schema 1).

## Status (MCP — `0.2.0-mcp.0`)

- **Zero runtime npm dependencies** (`dependencies` is empty; `src/` and `publisher/` use only standard browser Web Crypto APIs and Node built-ins). Dev-only `devDependencies` (`playwright`, `axe-core`) power the automated multi-engine QA suite.
- **Included & verified:**
  - P1 deterministic World / Place / Dispute selector ([src/domain/selection.mjs](src/domain/selection.mjs)).
  - Full Schema 3 `AuthorityStatement`, `Manifest`, `Bundle`, client sync/revocation state machine, and browser-portable Web Crypto `Ed25519` + `SHA-256` verifier ([src/schema3/](src/schema3/), [src/client/](src/client/)).
  - Offline normalizers + deterministic editorial scoring rubric + CAP `Decision` option extractor + local-only live publisher dry-run for ECCC MSC CAP, GOV.UK, and NOAA PTWC/NTWC Tsunami ([publisher/](publisher/)).
  - P3/P4 stateless Public PWA shell with Service Worker offline reload, refresh button, accessible domain/impact/scope badges, and signed verified snapshot export ([src/public/](src/public/)).
  - P5/P6 separate-origin network-denied Private workspace with strict CSP headers, boot-time network API lockdown, 12 curated starter French lessons across 3 levels, practice history, local Saved Place with verified snapshot import, and Web Crypto `PBKDF2-SHA-256` (600,000 iterations) + `AES-256-GCM` encrypted backup & staged restore ([src/private/](src/private/)).
  - Static dual-origin release builder generating `dist/public-site/` and `dist/private-site/` with `_headers` and `vercel.json` edge configs ([tools/build-release.mjs](tools/build-release.mjs)) and CI workflow ([.github/workflows/ci.yml](.github/workflows/ci.yml)).
  - Automated multi-engine headless QA ([tests/browser/mcp-browser-qa.mjs](tests/browser/mcp-browser-qa.mjs)) covering **Chromium** and **WebKit (iOS Safari engine)**, **axe-core WCAG 2.2 AA** (0 violations), true offline SW reload, strict CSP inline-script block, R08 two-profile outbound traffic equivalence, Public -> Private snapshot download/upload handoff + tamper rejection, P6 encrypted backup/restore, and P4 authenticated suspension hold.
- **Remaining non-automated gates (outside automated harness):**
  - Physical Android / iOS handset testing with real TalkBack / VoiceOver / NVDA screen readers.
  - Owner/legal redistribution sign-off ([docs/operations/source-rights-register.md](docs/operations/source-rights-register.md)) and live public hosting/scheduling.
  - Human P7 multi-day usefulness comparison against existing workflows.

## Requirements

- Pinned Node runtime: **Node v26.15.1** (see [docs/operations/runtime-pin.md](docs/operations/runtime-pin.md)).

## Commands

```powershell
# 1. Unit, schema 3, client sync, publisher, privacy & loopback tests (zero deps required)
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" --test tests/domain/*.test.mjs tests/schema3/*.test.mjs tests/client/*.test.mjs tests/publisher/*.test.mjs tests/privacy/*.test.mjs tests/private/*.test.mjs tests/e2e/*.test.mjs

# 2. Multi-engine Chromium + WebKit + axe-core + offline + privacy + suspension browser QA
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" tests/browser/mcp-browser-qa.mjs

# 3. Local-only live dry-run (writes gitignored .live/) & dual-origin loopback server (4810/4811)
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" publisher/run-live.mjs
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" tools/serve-alpha.mjs --live

# 4. Build static dual-origin release directories under dist/public-site and dist/private-site
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" tools/build-release.mjs
```
