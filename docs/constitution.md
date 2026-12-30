# OmniScope Project Constitution (OS-1.0-rc8)

Immutable guardrails read before any code, specification, or release change. No task may weaken these invariants without explicit owner authorization.

1. **Cleanroom & Privacy Ceiling:**
   - Independent cleanroom repository (`OmniScope`) with zero inherited code, assets, or config from `ōmnevum`.
   - Never commit private handover packets, signing keys (`.live/`), raw third-party captures, personal identities, or local workstation paths to Git or built artifacts.
   - Zero third-party runtime npm dependencies (`package.json#dependencies` MUST stay empty/absent). Dev-only QA/verification tools belong strictly in `devDependencies`.
2. **Dual-Origin Privacy Architecture (R08 / P5):**
   - **Public origin** serves uniform static briefings only, emits zero user-dependent outbound parameters (no query strings, cookies, referers, or `Range` requests on `/public/*`), and stores zero personal data.
   - **Private origin** runs on a separate origin with `default-src 'none'; connect-src 'none'` CSP headers, zero `<a>`/`<form>`/`<iframe>`/external URLs, boot-time network API lockdown, zero draft text persistence, and Web Crypto `PBKDF2-SHA-256` (>= 600,000 iterations) + `AES-256-GCM` staged encrypted backups.
3. **Cryptographic & Offline Durability (OS-1.0-rc8 Schema 3 / P4):**
   - Every public snapshot verifies Ed25519 `AuthorityStatement` (JCS canonical preimage, <= 48h freshness, clock-skew guard strictly post-signature), `Manifest`, and `Bundle` SHA-256 digests and structural invariants before display.
   - Mutable pointers (`/public/authority.json`, `/public/current.json`) MUST use `Cache-Control: no-store` / `cache: 'no-store'` so stale HTTP or Service Worker cache never masks offline state or emergency suspensions.
   - Authenticated suspension or epoch advance commits durably before bundle validation and holds display until trusted recovery.
4. **Quality, Accessibility & Anti-Vibe-Debt Budgets:**
   - **Lint & dead code:** `biome check` = 0 errors; `knip` = 0 unused files, exports, or dependencies.
   - **Testing & oracle sensitivity:** Red-before-green unit/integration tests + `fast-check` property invariants + `stryker` mutation score >= 85% on core domain/crypto/sync modules + known-bad negative controls.
   - **Accessibility & UX:** WCAG 2.2 AA (`axe-core` = 0 violations across Chromium & WebKit), >= 44x44 CSS px touch targets, 0 horizontal overflow across `320x568`, `390x844`, `412x915`, `768x1024`, `1440x900`, `200%` text zoom, and `+40%` pseudo-localization.
   - **Performance & Bundle:** Uncompressed public shell well under `300 KiB` (gzipped JS <= `150 kB`), Lighthouse Performance >= 90 (`LCP <= 2.5s`, `CLS <= 0.1`, `TBT <= 200ms`), Accessibility >= 95, Best Practices >= 95, Timespan `INP <= 200ms`.
5. **Compliance & Publication Gate:**
   - Zero noncommercial or SLA-violating tools in build/test pipelines.
   - Explicit owner authorization required for public hosting, live scheduled publishing, third-party redistribution clearance, or signing key rotation.
