# ADR-001: Schema 3 Architecture & Pilot Domain Scope (OS-1.0-rc8)

**Date:** 2026-12-29  
**Status:** Accepted for alpha cleanroom construction (subject to alpha review changes)

## Decisions Adopted

1. **Decision 1A — Offline availability vs `pending` recovery:** Do not persist `pending` before an ordinary refresh dispatch. Offline opens (≥6h) and unauthenticated transport/validation failures keep the prior permitted snapshot visible as a dated offline view (never current). Persist `pending = true` only upon verifying an authenticated `AuthorityStatement` with `state == suspended` or `epoch > localEpochFloor`, or before destructive store replacement.
2. **Decision 2A — Closed static schema 3 authority & suspension wire boundary:** Serve `AuthorityStatement` at `/public/authority.json` (≤64,000 bytes raw & expanded), signed with pure RFC 8032 Ed25519 over `"OmniScope-Authority-v3\n"` + RFC 8785 JCS UTF-8 JSON omitting `"signature"`, canonical unpadded base64url (`^[A-Za-z0-9_-]{85}[AQgw]$`), ≤48-hour `validUntil`, monotonic `lastAuthorityIssued` + `suspendedAt`/`suspendedEpoch`/`suspendedAtEpochBoundary` floors (incorporating RC8 audit M-1), and a 256-entry `epochChain` sliding window with `epochChainComplete` fullness invariant.
3. **Decision 3A — CAP weather alerts exceeding 500 characters:** Add optional `Report.verbatimAlert?` (≤4,000 plain Unicode chars, normalized `\n` permitted, `domain == hazards` only) paired with a factual metadata header in `Report.summary` (≤500 chars), or approved citation-only mode; omit alerts >4,000 chars with `Coverage.completeness = "partial"` (`Limited coverage`).
4. **Decision 4A — Transparent regional pilot hazard scope:** Scope the v1.0 pilot hazard lane transparently to Canadian weather (`ECCC MSC CAP`, optionally supplemented by episodic `PTWC/NTWC` tsunami notices) paired with `GOV.UK` (and conditionally `Government of Canada`) for public affairs, labelled transparently as a regional pilot / research preview until global hazard coverage is qualified.
5. **RC8 static audit polish folded into alpha:**
   - **M-1:** Persist `suspendedAtEpochBoundary = (len(epochChain) == 0)` on suspension.
   - **M-2:** Add Windows `os.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT` junction fallback in `tools/verify-handover.py`.
   - **M-3:** Explicitly forbid `Assessment` rows on `issuerState == disputed` tips (in addition to expired, withdrawn, or superseded reports) in `Bundle.assessments`.
