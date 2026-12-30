# Pinned Runtime Record — OmniScope

| Tool | Version | Path | SHA-256 | Notes |
|---|---|---|---|---|
| Node.js | `v26.15.1` | Pinned local Node v26.15.1 binary (`<PINNED_NODE_BIN>`) | `B1ACE379282A421FDD144E7B4B6870BEC23DABA268F8919E3405B307D7C5500E` | Verified against official OpenJS checksum and Authenticode signature; includes December 2026 JSON parse security fix. |
| Python | `3.15.0` | System PATH `python` | — | Used for offline verification tooling (`tools/verify-handover.py`). |
| Git | `2.56.1` | System PATH `git` | — | Cleanroom repository VCS. |

The runtime npm dependencies are `maplibre-gl` 6.22.0, for the public globe, and `lucide-static` 1.93.0 (ISC, released 2026-12-16), whose selected icons are inlined into the pages at build time by `tools/icons.mjs` (no icon file is ever requested). QA tools reside in `devDependencies`.
