# ADR-003: 3D globe, current technology, optimization last

Date: 2026-12-30. Status: accepted direction from the owner, pins proposed.

## Decision

- The public view includes a true 3D globe (MapLibre GL). The card list stays the complete accessible view.
- Use the newest qualified technology per aspect. Qualified: exact pin, licence read at source, release at least 14 days old unless a security fix, no runtime network calls, shipped with the app, removable.
- Order: upgrade, complete the app, then optimize. Performance budgets were not met at adoption and were not claimed; headless gate status is measured per freeze in the receipt (device criteria separate).

## Installed today (qualified under the rule above)

maplibre-gl 6.22.0 (globe); lucide-static 1.93.0 (inline icons); TypeScript 7.0.2 as a checker over JSDoc; Trusted Types (enforced on both origins).

## Proposed, each pending its own trial

IndexedDB with migration; Argon2id for new backups; parser and validation trials.

Kept: plain ES modules, no framework, no bundler, hand-written service worker, no AI, no third-party requests.

## Rejected

CesiumJS (tiled and large), Mapbox GL JS (not open source), a framework rewrite (no task needs it).

## Consequences

- Installed today: `maplibre-gl` 6.22.0 and `lucide-static` 1.93.0 (selected icons inlined at build time, H8). The globe renderer plus map data has its own 900 KiB gzipped target.
- Supersedes the earlier zero-runtime-dependency rule and, for installs, waits for the owner's instruction to build.
- ADR-002 still applies: private persistence stays behind its real-device audit, which has not run.
