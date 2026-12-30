# OmniScope Project Constitution (OS-1.0-rc8, amended 2026-12-30)

Immutable guardrails read before any code, specification, or release change. No task may weaken these invariants without explicit owner authorization.

1. **Cleanroom & Privacy Ceiling:**
   - Independent cleanroom repository (`OmniScope`) with zero inherited code, assets, or config from `ōmnevum`.
   - Never commit private handover packets, signing keys (`.live/`), raw third-party captures, personal identities, or local workstation paths to Git or built artifacts.
   - Current technology (owner direction 2026-12-30: latest technologies for every aspect). A runtime dependency is allowed when it has a recorded review (exact pin, licence read at source, release at least 14 days old unless a security fix, no runtime network calls, files shipped with the app, removal path) and its trial passes. Installed today: `maplibre-gl` `6.22.0` for the public 3D globe and `lucide-static` `1.93.0` (ISC) for inline icons. Dev-only QA/verification tools belong strictly in `devDependencies`.
   - The globe loads only files shipped with the app (no tiles, fonts, sprites or location-dependent requests). The card list remains the complete accessible view and works without the globe.
2. **Dual-Origin Privacy Architecture (R08 / P5):**
   - **Public origin** serves uniform static briefings only, emits zero user-dependent outbound parameters (no query strings, cookies, referers, or `Range` requests on `/public/*`), and stores zero personal data.
   - **Both origins** enforce Trusted Types: no string reaches an HTML or script sink. The public origin's one policy admits only the service worker and globe worker URLs; the private origin allows no policy. Browsers without Trusted Types ignore this.
   - **Private origin** runs on a separate origin with `default-src 'none'; connect-src 'none'` CSP headers, zero `<a>`/`<form>`/`<iframe>`/external URLs, boot-time network API lockdown, zero draft text persistence, and Web Crypto `PBKDF2-SHA-256` (>= 600,000 iterations) + `AES-256-GCM` staged encrypted backups. Private saving and backup export stay off until the P5 real-device audit passes; records saved earlier stay readable and erasable.
3. **Cryptographic & Offline Durability (OS-1.0-rc8 Schema 3 / P4):**
   - Every public snapshot verifies Ed25519 `AuthorityStatement` (JCS canonical preimage, <= 48h freshness, clock-skew guard strictly post-signature), `Manifest`, and `Bundle` SHA-256 digests and structural invariants before display.
   - Mutable pointers (`/public/authority.json`, `/public/current.json`) MUST use `Cache-Control: no-store` / `cache: 'no-store'` so stale HTTP or Service Worker cache never masks offline state or emergency suspensions.
   - Authenticated suspension or epoch advance commits durably before bundle validation and holds display until trusted recovery.
4. **Quality, Accessibility & Anti-Vibe-Debt Budgets:**
   - **Order (owner direction 2026-12-30):** build the complete app first, optimize after. Size and speed budgets are optimization-phase targets: report them, do not let them veto a technology choice before then, and meet them (or get an owner-accepted change) before any public release. Privacy, accessibility, correctness and security checks block at every stage. `tools/verify-release-hygiene.mjs`, the loopback test and the Lighthouse script report missed targets and do not fail on them.
   - **Lint & dead code:** `biome check` = 0 errors; `knip` = 0 unused files, exports, or dependencies.
   - **Testing & oracle sensitivity:** Red-before-green unit/integration tests + `fast-check` property invariants + `stryker` mutation score >= 85% on core domain/crypto/sync modules + known-bad negative controls.
   - **Accessibility & UX:** WCAG 2.2 AA (`axe-core` = 0 violations across Chromium & WebKit), >= 44x44 CSS px touch targets, 0 horizontal overflow across `320x568`, `390x844`, `412x915`, `768x1024`, `1440x900`, `200%` text zoom, and `+40%` pseudo-localization.
   - **Performance & Bundle:** Uncompressed public shell well under `300 KiB` (gzipped JS <= `150 kB`, excluding the globe). The globe (vendored renderer plus country geometry, same authorization) has its own budget of gzipped <= `900 KiB`. Page targets: Lighthouse Performance >= 90 (`LCP <= 2.5s`, `CLS <= 0.1`, `TBT <= 200ms`), Accessibility >= 95, Best Practices >= 95, Timespan `INP <= 200ms`. Known gap on 2026-12-30 (adoption refresh): the Lighthouse gate scored 68 at the `b8c28f3` binding run (45–69 across adoption-day runs); after the deferred-globe + simplified-geo optimization it scores 90–99 with TBT 0 and LCP ~2.0 s on diagnosis runs at `799f306`-descendant HEAD. Binding values live in each freeze's receipt; the public-release gate is the receipt's `publicReleaseStatus`, never prose.
5. **Compliance & Publication Gate:**
   - Zero noncommercial or SLA-violating tools in build/test pipelines.
   - Explicit owner authorization required for public hosting, live scheduled publishing, third-party redistribution clearance, or signing key rotation.
