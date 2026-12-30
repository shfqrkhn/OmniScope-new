# OmniScope

Cleanroom implementation of the OmniScope limited briefing and offline-first static publication architecture targeting specification **OS-1.0-rc8** (public schema 3, private/export schema 1).

## Status

- **Alpha (offline fixture + local dual-origin loopback)** — includes:
  - P1 deterministic World/Place/Dispute selector (`src/domain/selection.mjs`).
  - Schema 3 `AuthorityStatement`, `Manifest`, `Bundle`, client state-machine verifier (`src/schema3/`, `src/client/sync-state.mjs`), and browser-portable Web Crypto verifier (`src/schema3/web-verify.mjs`).
  - Offline publisher normalizers & packer (`publisher/pack.mjs`, `publisher/adapters/{eccc-cap,govuk,nws-reserve,tsunami-atom}.mjs`).
  - P3/P4 stateless Public PWA shell + signed offline schema 3 fixture (`src/public/`, `tools/generate-alpha-fixture.mjs`).
  - P5/P6 separate-origin network-denied Private workspace (`src/private/`) with boot-time network API lockdown (`runtime-lockdown.mjs`), local French practice (`practice.mjs`), local Saved Place with verified snapshot import, and Web Crypto PBKDF2-SHA-256 + AES-256-GCM encrypted backup & staged restore (`crypto-backup.mjs`, `src/client/storage.mjs`).
  - Local dual-origin server (`tools/serve-alpha.mjs`).
- **Remaining gaps (not yet done or verified):**
  - No live scheduled collection, public hosting/deployment, or legal/owner sign-off for third-party redistribution.
  - Not yet tested on real Android Chrome or iOS Safari devices (no two-profile device proxy capture or real screen-reader/keyboard run).
  - No P7 human usefulness comparison against existing bookmarks/workflows.

## Requirements

- Zero third-party npm dependencies (`node_modules` is not used).
- Pinned Node runtime: **Node v26.15.1** (see `docs/operations/runtime-pin.md`).

## Running tests & local alpha server

Using the pinned Node v26.15.1 binary:

```powershell
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" --test tests/domain/*.test.mjs tests/schema3/*.test.mjs tests/client/*.test.mjs tests/publisher/*.test.mjs tests/privacy/*.test.mjs tests/private/*.test.mjs tests/e2e/*.test.mjs
```

Run with the committed synthetic fixture (`http://127.0.0.1:4810` Public, `http://127.0.0.1:4811` Private):

```powershell
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" tools/generate-alpha-fixture.mjs
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" tools/serve-alpha.mjs
```

Run a local-only live publisher dry-run (fetches current GOV.UK, NOAA PTWC/NTWC Tsunami, and ECCC MSC CAP into gitignored `.live/`) and serve it locally:

```powershell
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" publisher/run-live.mjs
& "C:\Users\user\scoop\apps\nodejs-lts\current\node.exe" tools/serve-alpha.mjs --live
```
