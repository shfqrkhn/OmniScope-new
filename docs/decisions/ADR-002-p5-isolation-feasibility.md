# ADR-002: P5 Private Isolation Feasibility Check (Static Harness & Browser Gap)

**Date:** 2026-12-29  
**Status:** Preliminary static feasibility check (real Android Chrome & iOS Safari device audit still required before P5/P6 sign-off)

## What Is Proven Offline (Automated Static Harness)

`src/privacy/isolation-policy.mjs` and `tests/privacy/isolation.test.mjs` verify:
1. Strict network-denied response headers (`Content-Security-Policy` with `default-src 'none'; connect-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, `Permissions-Policy` denying geolocation/microphone/camera).
2. Static HTML gate rejecting `<a href="http...">`, `<form>`, `<iframe>`, `<script src="http...">`, `<link rel="prefetch|preload|dns-prefetch">`, and remote `src`/`href` attributes inside the private workspace document (rendering all citations as non-interactive plain text).
3. Two-profile outbound traffic comparator (`compareOutboundTraffic`) with positive leak detector controls confirming that region query canaries, differing request sequences, or HTTP `Range` byte-offset headers fail the privacy check.

## Critical Browser Feasibility Gaps (Cannot Be Claimed Verified Yet)

1. **`navigate-to` CSP directive is not portable:** Major mobile browsers (iOS Safari and Chromium/Android Chrome) do not enforce CSP `navigate-to`. Therefore, the private workspace **must not rely on CSP alone** to stop navigation leaks: it must contain zero external hyperlinks, zero forms, zero `window.open` calls, and zero shared Service Worker registration with the public shell.
2. **Seamless cross-origin shortcut vs two-step offline reader:** Opening a separately originated private workspace via a direct shortcut from the public PWA shell still requires testing on real Android Chrome and iOS Safari (installed PWA and tab modes) to confirm whether OS/browser navigation emits prefetch/referrer/history metadata or breaks standalone PWA window boundaries. Per `MPES.md` §5, if seamless navigation fails real-device two-profile network capture, OmniScope must fall back to the **two-step verified offline reader** (importing a single complete static public bundle locally) rather than relaxing privacy.
3. **Host/browser residual trust:** Even a separately originated static workspace does not protect against a compromised host serving mutated shell JavaScript, OS cloud backups, or a malicious browser; persistent private mode and encrypted export remain disabled until P5 real-device audit and P6 reviewed encryption format pass.
