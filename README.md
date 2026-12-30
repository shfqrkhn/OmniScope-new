# OmniScope

Cleanroom implementation of the OmniScope limited briefing and offline-first static publication architecture targeting specification **OS-1.0-rc8** (public schema 3, private/export schema 1).

## Status

- **Alpha / cleanroom foundation** — P1 selector, schema 3 `AuthorityStatement` / `Manifest` / `Bundle` / client state-machine verifier, offline source normalizers (ECCC MSC CAP, GOV.UK, NWS reserve), and P5 browser-isolation feasibility harness.
- **No live scheduled collection, public deployment, or source redistribution clearance exists yet.** All tests run strictly offline against synthetic fixtures and anonymized structural samples.

## Requirements

- Zero runtime npm dependencies (standard ES modules + Node built-ins `node:crypto`, `node:test`, `node:assert/strict`).
- Pinned Node runtime: **Node v26.15.1** (see `docs/operations/runtime-pin.md`).

## Running tests

Using the pinned Node v26.15.1 binary:

```powershell
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" --test tests/domain/*.test.mjs tests/schema3/*.test.mjs tests/publisher/*.test.mjs tests/privacy/*.test.mjs
```
