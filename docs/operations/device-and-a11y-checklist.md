# OmniScope Real-Device, Privacy & Accessibility Qualification Checklist

Status: **Manual gates unexecuted on physical devices.** Desktop Chromium (Playwright) automated checks at `320px` viewport and `200%` text zoom passed, but desktop emulation does **not** prove mobile browser behavior, real proxy traffic equivalence, or screen-reader conformance.

Owner direction (2026-12-31): use user-alternative methods — the automated accessibility checks in §1 (axe-core WCAG 2.2 in the Chromium/WebKit suites, DOM landmark/label assertions, keyboard-focus checks) — in place of scheduling physical screen-reader runs for now. This does not satisfy §2: live NVDA/VoiceOver/TalkBack runs remain **NOT_RUN**, no screen-reader conformance is claimed, and `PERSIST_PRIVATE=true` remains blocked on real-device evidence.

## 1. Automated desktop Chromium checks completed (reference baseline)

- Viewport `320x640` and `200%` text zoom on Public (`http://127.0.0.1:4810`) and Private (`http://127.0.0.1:4811`):
  - Zero horizontal document overflow (`scrollWidth <= innerWidth`).
  - Zero interactive touch targets below `44x44` CSS px (including `<summary>` and checkbox label rows).
  - Zero WCAG AA text contrast failures (`>= 4.5:1` computed ratio on all visible text and controls).
  - Zero heading level skips and zero unlabeled form inputs.
  - Zero text/URL clipping inside `.card` / `.meta` / `.verbatim` at `320px` and `200%` zoom.
  - Service Worker (`omniscope-public-v7-relative-<16-hex-digest>` — digest-stamped cache name per `src/public/sw.js` and `tools/sw-cache.mjs`) registered and cached all shell & verification modules (`21` shell entries; cache digest changes whenever shell assets change).
  - Private workspace blocked `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, and `navigator.sendBeacon` under `default-src 'none'; connect-src 'none'`.
- **Automated accessibility:** `axe-core` (devDependency) runs inside the Chromium + WebKit browser suites (`tests/browser/mcp-browser-qa.mjs`, `tests/browser/ui-modernization.mjs`) with WCAG 2.2 tags and zero violations required. `pa11y` is not used. Live physical screen readers (NVDA / VoiceOver / TalkBack) remain **not run** — see §2.

## 2. Required physical device tests (Android Chrome & iOS Safari)

Run each check on **both** a physical Android Chrome device and a physical iOS Safari device over a local TLS/HTTP proxy (e.g., mitmproxy):

- [ ] **Two-profile outbound traffic check (R08):**
  - Profile A: select Place = `CA_QC` and enable Practice adaptation in memory (saving stays off while `PERSIST_PRIVATE=false`), complete 2 French lessons.
  - Profile B: empty Private workspace.
  - Capture all outbound requests from Public origin on both devices. Confirm identical paths, headers, and zero query strings, cookies, referers, or `Range` requests.
- [ ] **Private workspace zero-network check (P5):**
  - With Private origin loaded on its separate origin, complete French practice and import a verified public snapshot file (session-only). Also export an encrypted backup and stage-restore it ONLY IF the owner has explicitly enabled backup export (`PERSIST_PRIVATE` / export switch): both are currently OFF, so that export/restore sub-step is `NOT_RUN` and must be logged `NOT_RUN` (skipped due to disabled export) rather than marked passed.
  - Confirm **0** outbound network requests from the Private origin in the proxy log.
- [ ] **True airplane-mode offline reload (P4):**
  - Load Public origin once online, enable Airplane Mode, force-close and reopen browser.
  - Confirm dated offline briefing renders cleanly without losing `localEpochFloor` or showing unverified data.
- [ ] **Screen reader & keyboard audit (WCAG 2.2 AA):**
  - **Android TalkBack** and **iOS VoiceOver** (plus Windows NVDA):
    - Navigate by heading (`h1` -> `h2` -> `h3`) and landmark (`header`, `main`, `nav`).
    - Confirm `role="status" aria-live="polite"` announces verification status, tab/practice updates, and restore errors.
    - Confirm French prompt (`lang="fr"`) switches synthesizer pronunciation appropriately.
    - Confirm skip-to-main-content control moves focus into `#main-content`.
  - Test OS system font scaling at `200%` and OS High Contrast / Forced Colors mode.

## 3. P7 Usefulness & release gates (human decision)

- [ ] Owner review and sign-off on third-party redistribution terms in `docs/operations/source-rights-register.md`.
- [ ] 3–5 day personal trial comparing OmniScope's World/Place/Practice flow against existing bookmarks/feeds.
- [ ] Explicit keep / cut / iterate decision before any public hosting or scheduled publication.
