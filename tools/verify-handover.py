"""Offline integrity verifier and optional verified extractor for OmniScope handover archives.

Requires Python 3.9+. Includes Windows Python 3.9-3.11 FILE_ATTRIBUTE_REPARSE_POINT
fallback for NTFS junction detection (RC8 static audit M-2).
"""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
import os
import re
import stat
import struct
import sys
import zlib

EXPECTED = frozenset({
    "START.md",
    "docs/Changes.md",
    "docs/Codebase.md",
    "docs/MPES.md",
    "docs/Sources.md",
    "study/P1-cases.json",
    "study/P2-cases.csv",
    "study/challenge.py",
    "study/probe.py",
    "study/transport.py",
})

MAX_ARCHIVE_BYTES = 1_000_000
MAX_ENTRY_BYTES = 100_000
DISALLOWED_DOS_ATTRS = 0x045E
WIN_REPARSE_FLAG = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x0400)


class VerificationError(Exception):
    """Raised when any integrity, structure, or policy check fails."""


def require(ok: bool, message: str) -> None:
    if not ok:
        raise VerificationError(message)


def is_reparse_or_link(path: Path) -> bool:
    if path.is_symlink():
        return True
    is_junc = getattr(path, "is_junction", None)
    if is_junc is not None and is_junc():
        return True
    # Windows fallback for Python 3.9-3.11 where Path.is_junction does not exist.
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return False
    attrs = getattr(st, "st_file_attributes", 0)
    return bool(attrs & WIN_REPARSE_FLAG)


def read_capped_bytes(path: Path, max_bytes: int) -> bytes:
    require(not is_reparse_or_link(path), "path is a symlink or junction")
    require(path.is_file(), "path is not a regular file")
    with path.open("rb") as fh:
        data = fh.read(max_bytes + 1)
    require(len(data) <= max_bytes, "file exceeds size cap")
    return data


def check_zip_layout_and_extract_raw(raw: bytes, entries: list) -> dict[str, bytes]:
    require(raw.startswith(b"PK\x03\x04"), "archive has prepended bytes or bad LFH signature")
    ordered = sorted(entries, key=lambda e: e.header_offset)
    cursor = 0
    raw_streams: dict[str, bytes] = {}
    for entry in ordered:
        require(entry.header_offset == cursor, "non-contiguous LFH or unreferenced gap")
        require(cursor + 30 <= len(raw), "truncated LFH")
        sig, _ver, flags, comp, _mt, _md, crc, csize, usize, nlen, xlen = struct.unpack(
            "<IHHHHHIIIHH", raw[cursor:cursor + 30]
        )
        require(sig == 0x04034B50, "invalid LFH signature")
        require(flags == entry.flag_bits and comp == entry.compress_type, "LFH/CD header mismatch")
        require(crc == entry.CRC, "LFH/CD CRC mismatch")
        require(csize == entry.compress_size and usize == entry.file_size, "LFH/CD size mismatch")
        require(xlen == 0, "unexpected LFH extra field")
        name_end = cursor + 30 + nlen
        require(name_end <= len(raw), "truncated LFH filename")
        require(raw[cursor + 30:name_end] == entry.filename.encode("ascii"), "LFH/CD filename mismatch")
        stream_end = name_end + csize
        require(stream_end <= len(raw), "truncated compressed stream")
        raw_streams[entry.filename] = raw[name_end:stream_end]
        cursor = stream_end

    require(len(raw) >= cursor + 22, "truncated central directory or EOCD")
    eocd_pos = len(raw) - 22
    require(raw[eocd_pos:eocd_pos + 4] == b"PK\x05\x06", "trailing bytes or non-empty EOCD comment")
    disk_no, cd_disk, cnt_d, cnt_tot, cd_size, cd_off, cmt_len = struct.unpack(
        "<HHHHIIH", raw[eocd_pos + 4:eocd_pos + 22]
    )
    require(disk_no == 0 and cd_disk == 0, "multi-disk ZIP not allowed")
    require(cmt_len == 0, "non-empty archive comment")
    require(cnt_d == cnt_tot == len(entries), "EOCD entry count mismatch")
    require(cd_off == cursor and cd_off + cd_size == eocd_pos, "CD/EOCD layout mismatch")

    cd_cursor = cd_off
    cd_count = 0
    while cd_cursor < eocd_pos:
        require(cd_cursor + 46 <= eocd_pos, "truncated central directory header")
        (
            cd_sig,
            _vmade,
            _vneed,
            _flags,
            _comp,
            _mt,
            _md,
            _crc,
            _csize,
            _usize,
            nlen,
            xlen,
            clen,
            disk_start,
            _iattr,
            _eattr,
            _lh_off,
        ) = struct.unpack("<IHHHHHHIIIHHHHHII", raw[cd_cursor:cd_cursor + 46])
        require(cd_sig == 0x02014B50, "invalid central directory signature")
        require(disk_start == 0, "per-entry multi-disk ZIP not allowed")
        require(xlen == 0 and clen == 0, "unexpected central directory extra or comment")
        cd_cursor += 46 + nlen
        require(cd_cursor <= eocd_pos, "central directory entry overruns EOCD")
        cd_count += 1
    require(cd_cursor == eocd_pos and cd_count == len(entries), "central directory entry count mismatch")
    return raw_streams


def decompress_entry(entry, compressed: bytes) -> bytes:
    if entry.compress_type == ZIP_STORED:
        require(entry.compress_size == entry.file_size, "STORED compress_size != file_size")
        payload = compressed
    else:
        try:
            decomp = zlib.decompressobj(-zlib.MAX_WBITS)
            payload = decomp.decompress(compressed, MAX_ENTRY_BYTES + 1)
            require(len(payload) <= MAX_ENTRY_BYTES, "decompressed payload exceeds cap")
            tail = decomp.flush(MAX_ENTRY_BYTES + 1 - len(payload))
            payload += tail
            require(decomp.eof, "truncated DEFLATE stream")
            require(not decomp.unconsumed_tail, "decompressed payload exceeds cap")
            require(decomp.unused_data == b"", "trailing slack bytes after DEFLATE stream")
        except zlib.error as exc:
            raise VerificationError(f"corrupt compressed entry: {entry.filename}") from exc
    require(len(payload) <= MAX_ENTRY_BYTES, "decompressed payload exceeds cap")
    require(len(payload) == entry.file_size, "decompressed length differs from header file_size")
    require((zlib.crc32(payload) & 0xFFFFFFFF) == entry.CRC, f"CRC-32 mismatch: {entry.filename}")
    return payload


def parse_sha256sums(data: bytes) -> dict[str, str]:
    try:
        text = data.decode("ascii")
    except UnicodeDecodeError as exc:
        raise VerificationError("SHA256SUMS is not valid ASCII") from exc
    normalized = text.replace("\r\n", "\n")
    require("\r" not in normalized, "bare CR in SHA256SUMS")
    for ch in normalized:
        code = ord(ch)
        require(ch == "\n" or (32 <= code <= 126), "control character in SHA256SUMS")
    lines = normalized.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    require(len(lines) == len(EXPECTED), "manifest line count")
    rows: dict[str, str] = {}
    for line in lines:
        match = re.fullmatch(r"([0-9a-fA-F]{64})  (.+)", line)
        require(match is not None, "invalid SHA256SUMS line format")
        digest_hex, name = match.group(1).lower(), match.group(2)
        require(name in EXPECTED and name not in rows, "manifest names")
        rows[name] = digest_hex
    require(frozenset(rows) == EXPECTED, "manifest inventory")
    return rows


def verify_archive(path: Path, trusted_digest: str) -> dict[str, bytes]:
    require(re.fullmatch(r"[0-9a-fA-F]{64}", trusted_digest) is not None, "invalid trusted digest format")
    raw = read_capped_bytes(path, MAX_ARCHIVE_BYTES)
    require(sha256(raw).hexdigest() == trusted_digest.lower(), "delivery digest mismatch")

    try:
        archive = ZipFile(BytesIO(raw))
    except (BadZipFile, struct.error, ValueError, EOFError) as exc:
        raise VerificationError("invalid ZIP archive") from exc

    with archive:
        require(not archive.comment, "archive comment not allowed")
        entries = archive.infolist()
        expected_all = EXPECTED | {"SHA256SUMS"}
        require(len(entries) == len(expected_all), "exact entry count")
        names = [e.filename for e in entries]
        require(len(set(names)) == len(names) and frozenset(names) == expected_all, "exact inventory")
        require(len({n.lower() for n in names}) == len(names), "case collision in inventory")

        for entry in entries:
            require(entry.orig_filename == entry.filename, "filename mismatch or NUL truncation")
            require(entry.volume == 0, "per-entry multi-disk ZIP not allowed")
            require(not entry.comment and not entry.extra, "entry comment or extra field not allowed")
            require((entry.flag_bits & ~0x800) == 0, "disallowed ZIP flag bits")
            require(entry.compress_type in (ZIP_STORED, ZIP_DEFLATED), "disallowed compression method")
            require(0 <= entry.file_size <= MAX_ENTRY_BYTES, "declared file_size out of bounds")
            require(0 <= entry.compress_size <= MAX_ENTRY_BYTES, "compress_size out of bounds")
            unix_mode = entry.external_attr >> 16
            require(
                unix_mode == 0 or ((unix_mode & 0o170000) == 0o100000 and (unix_mode & 0o7111) == 0),
                "disallowed Unix mode bits",
            )
            dos_attr = entry.external_attr & 0xFFFF
            require((dos_attr & DISALLOWED_DOS_ATTRS) == 0, "disallowed DOS attribute bits")

        raw_streams = check_zip_layout_and_extract_raw(raw, entries)

        in_memory: dict[str, bytes] = {}
        for entry in entries:
            in_memory[entry.filename] = decompress_entry(entry, raw_streams[entry.filename])

    manifest_rows = parse_sha256sums(in_memory["SHA256SUMS"])
    for name, expected_hex in manifest_rows.items():
        require(sha256(in_memory[name]).hexdigest() == expected_hex, f"payload digest mismatch: {name}")
    return in_memory


def extract_verified(in_memory: dict[str, bytes], dest: Path) -> None:
    require(not is_reparse_or_link(dest), "extract destination is a symlink or junction")
    if dest.exists():
        require(dest.is_dir(), "extract destination is not a directory")
        require(not any(dest.iterdir()), "extract destination must be empty")
    else:
        dest.mkdir(parents=True, exist_ok=False)
    root_resolved = dest.resolve()

    for rel, data in sorted(in_memory.items()):
        target = root_resolved / rel
        parent = target.parent
        parent.mkdir(parents=True, exist_ok=True)
        require(parent.resolve().is_relative_to(root_resolved), "path escapes extraction root")
        cur = parent
        while cur != root_resolved:
            require(not is_reparse_or_link(cur), "symlink or junction encountered in extraction path")
            cur = cur.parent
        require(not target.exists() and not is_reparse_or_link(target), "unexpected existing target file")
        target.write_bytes(data)

    actual_files = sorted(
        p.relative_to(root_resolved).as_posix()
        for p in root_resolved.rglob("*")
        if p.is_file() or is_reparse_or_link(p)
    )
    require(actual_files == sorted(in_memory.keys()), "post-extract inventory mismatch")
    for rel in actual_files:
        p = root_resolved / rel
        disk_bytes = read_capped_bytes(p, MAX_ENTRY_BYTES)
        require(sha256(disk_bytes).hexdigest() == sha256(in_memory[rel]).hexdigest(), f"post-extract hash mismatch: {rel}")


def main(argv: list[str]) -> int:
    if len(argv) not in (3, 5) or (len(argv) == 5 and argv[3] != "--extract"):
        print(
            "Usage: python -I verify-handover.py <archive.zip> <64-hex-sha256> [--extract <empty-dir>]",
            file=sys.stderr,
        )
        return 2
    archive_path = Path(argv[1])
    trusted_digest = argv[2]
    try:
        verified = verify_archive(archive_path, trusted_digest)
        if len(argv) == 5:
            extract_verified(verified, Path(argv[4]))
            print("Exact inventory, 10 payload hashes, and post-extract verification matched")
        else:
            print("Exact inventory and 10 payload hashes matched in memory")
        return 0
    except (VerificationError, OSError) as exc:
        print(f"Verification failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
