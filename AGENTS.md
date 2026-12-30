# AGENTS.md — OmniScope Cleanroom Rules

1. **Cleanroom isolation:** Never copy code, assets, dependencies, or configuration from any other repository (including `ōmnevum`). Never commit private handover archives or raw untrusted live captures into this repository.
2. **Zero runtime dependencies:** Prefer native ES modules, Node built-ins (`node:crypto`, `node:test`), and browser standards. Any future third-party dependency requires a dated provenance, licence, digest, and rollback record.
3. **Contract fidelity (OS-1.0-rc8 + RC8 audit M-1..M-3 polish):**
   - Public envelopes use **schema 3**; private storage and export use **schema 1**.
   - Keep `AuthorityStatement` (pure RFC 8032 Ed25519 over `"OmniScope-Authority-v3\n"` + RFC 8785 JCS UTF-8 JSON omitting `"signature"`, canonical unpadded 86-char base64url `^[A-Za-z0-9_-]{85}[AQgw]$`), `Manifest`, `Bundle`, `Source`, `Coverage`, `Report`, `Assessment`, `Link`, `Decision` strictly closed (reject unknown fields, duplicate keys, control chars except `\n` inside `Report.verbatimAlert?`).
   - Persist `suspendedAtEpochBoundary = (len(epochChain) == 0)` on suspension (RC8 M-1), forbid `Assessment` rows on `issuerState == disputed` tips as well as expired/withdrawn/superseded reports (RC8 M-3).
4. **Test discipline:** Write failing tests first (RED), implement the minimal correct code (GREEN), run negative controls and full suites before claiming completion. Never weaken a failing test to fit an implementation.
5. **No overstating:** Report only what was executed and observed, leading with gaps and unverified areas.
