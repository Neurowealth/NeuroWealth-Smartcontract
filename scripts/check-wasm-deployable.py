#!/usr/bin/env python3
"""
check-wasm-deployable.py — Pre-flight Soroban WASM deployability size gate.

Verifies that a compiled contract WASM fits within the Stellar/Soroban network
`ConfigSettingId::ContractMaxSizeBytes` limit before `stellar contract deploy`
submits a transaction that would otherwise fail with an opaque `TxSorobanInvalid`.

Usage:
  python3 scripts/check-wasm-deployable.py <WASM_PATH> \
    [--rpc-url https://soroban-testnet.stellar.org] \
    [--max-bytes 131072] \
    [--output scripts/e2e-artifacts/wasm_size_check.txt]

Exit Codes:
  0 — WASM size is within the network ContractMaxSizeBytes limit
  1 — WASM exceeds the limit or could not be parsed
"""

import argparse
import base64
import json
import re
import struct
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple

# Default Stellar/Soroban ContractMaxSizeBytes (128 KiB) when RPC is unavailable.
DEFAULT_CONTRACT_MAX_SIZE_BYTES = 131_072

# XDR LedgerKey::ConfigSetting(ConfigSettingId::ContractMaxSizeBytes)
# LedgerKeyType::ConfigSetting = 8, ConfigSettingId::ContractMaxSizeBytes = 0
CONTRACT_MAX_SIZE_LEDGER_KEY_B64 = base64.b64encode(struct.pack(">II", 8, 0)).decode("ascii")

WASM_MAGIC = b"\x00asm"

SECTION_NAMES = {
    0: "custom",
    1: "type",
    2: "import",
    3: "function",
    4: "table",
    5: "memory",
    6: "global",
    7: "export",
    8: "start",
    9: "element",
    10: "code",
    11: "data",
    12: "datacount",
}


def _read_leb128_u32(buf: bytes, pos: int) -> Tuple[int, int]:
    val = 0
    shift = 0
    while True:
        if pos >= len(buf):
            raise ValueError("Unexpected EOF while decoding LEB128 integer")
        byte = buf[pos]
        pos += 1
        val |= (byte & 0x7F) << shift
        if not (byte & 0x80):
            return val, pos
        shift += 7
        if shift > 35:
            raise ValueError("LEB128 integer overflow")


def parse_wasm_sections(wasm_bytes: bytes) -> Dict[str, int]:
    """Parse WASM binary sections and return a breakdown of byte sizes."""
    if len(wasm_bytes) < 8 or wasm_bytes[:4] != WASM_MAGIC:
        raise ValueError("Not a valid WASM binary (missing \\0asm magic header)")

    breakdown: Dict[str, int] = {
        "total_bytes": len(wasm_bytes),
        "code": 0,
        "data": 0,
        "export": 0,
        "contractspecv0": 0,
        "contractspecv0_estimated_docs": 0,
        "other": 8,  # 8-byte WASM header
    }

    pos = 8
    while pos < len(wasm_bytes):
        sec_start = pos
        sec_id = wasm_bytes[pos]
        pos += 1
        size, pos = _read_leb128_u32(wasm_bytes, pos)
        sec_end = pos + size
        if sec_end > len(wasm_bytes):
            raise ValueError(f"Truncated WASM section id={sec_id} (declared {size} bytes)")

        payload = wasm_bytes[pos:sec_end]
        full_section_size = sec_end - sec_start

        if sec_id == 0:
            name_len, name_pos = _read_leb128_u32(payload, 0)
            cname = payload[name_pos : name_pos + name_len].decode("utf-8", errors="replace")
            if cname == "contractspecv0":
                breakdown["contractspecv0"] += full_section_size
                spec_payload = payload[name_pos + name_len :]
                # Embedded /// Rust docstrings appear as long printable ASCII runs in XDR.
                doc_runs = re.findall(rb"[\x20-\x7e\n]{25,}", spec_payload)
                breakdown["contractspecv0_estimated_docs"] += sum(len(r) for r in doc_runs)
            else:
                breakdown["other"] += full_section_size
        elif sec_id == 10:
            breakdown["code"] += full_section_size
        elif sec_id == 11:
            breakdown["data"] += full_section_size
        elif sec_id == 7:
            breakdown["export"] += full_section_size
        else:
            breakdown["other"] += full_section_size

        pos = sec_end

    return breakdown


def decode_contract_max_size_bytes(entry_xdr_b64: str) -> int:
    """
    Decode ConfigSettingEntry::ContractMaxSizeBytes from LedgerEntryData base64 XDR.

    Layout (big-endian u32s):
      offset 0: LedgerEntryData discriminant == 8 (ConfigSetting)
      offset 4: ConfigSettingEntry discriminant == 0 (ContractMaxSizeBytes)
      offset 8: contractMaxSizeBytes (u32)
    """
    raw = base64.b64decode(entry_xdr_b64)
    if len(raw) < 12:
        raise ValueError(f"ConfigSetting XDR too short ({len(raw)} bytes)")
    ledger_type, setting_id, max_size = struct.unpack(">III", raw[:12])
    if ledger_type != 8 or setting_id != 0:
        raise ValueError(
            f"Unexpected ConfigSetting discriminants: ledger_type={ledger_type}, setting_id={setting_id}"
        )
    return max_size


def fetch_network_max_contract_bytes(
    rpc_url: str,
    fallback_bytes: int = DEFAULT_CONTRACT_MAX_SIZE_BYTES,
    timeout_secs: int = 10,
) -> Tuple[int, str]:
    """
    Query Soroban RPC for live ConfigSettingId::ContractMaxSizeBytes.
    Returns (max_bytes, source_description).
    """
    payload = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "getLedgerEntries",
            "params": {"keys": [CONTRACT_MAX_SIZE_LEDGER_KEY_B64]},
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        rpc_url,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "User-Agent": "neurowealth-wasm-size-check/1.0",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout_secs) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        entries = body.get("result", {}).get("entries") or []
        if entries and "xdr" in entries[0]:
            live_limit = decode_contract_max_size_bytes(entries[0]["xdr"])
            return live_limit, f"live RPC ({rpc_url})"
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError, json.JSONDecodeError) as exc:
        return fallback_bytes, f"fallback default ({exc})"

    return fallback_bytes, "fallback default (empty RPC response)"


def check_wasm_deployable(
    wasm_path: Path,
    max_bytes: int,
    limit_source: str,
) -> Tuple[bool, List[str], Dict[str, int]]:
    """Check whether `wasm_path` fits within `max_bytes` and format a report."""
    wasm_bytes = wasm_path.read_bytes()
    sections = parse_wasm_sections(wasm_bytes)
    total = sections["total_bytes"]
    delta = total - max_bytes
    ok = total <= max_bytes

    lines = [
        "======================================================================",
        "NeuroWealth Vault — Soroban WASM Deployability Size Gate",
        "======================================================================",
        f"WASM Path:     {wasm_path}",
        f"WASM Size:     {total:,} bytes",
        f"Network Limit: {max_bytes:,} bytes ({limit_source})",
        f"Delta:         {delta:+,} bytes",
        "----------------------------------------------------------------------",
        "Section Breakdown:",
        f"  code:                       {sections['code']:>10,} bytes",
        f"  data:                       {sections['data']:>10,} bytes",
        f"  export:                     {sections['export']:>10,} bytes",
        f"  contractspecv0:             {sections['contractspecv0']:>10,} bytes"
        f" (~{sections['contractspecv0_estimated_docs']:,} bytes docstrings)",
        f"  other (headers/types/meta): {sections['other']:>10,} bytes",
        "----------------------------------------------------------------------",
    ]

    if ok:
        lines.append(
            f"[ OK ] WASM is deployable ({total:,} <= {max_bytes:,} bytes; "
            f"{max_bytes - total:,} bytes headroom)."
        )
    else:
        lines.extend(
            [
                f"[FAIL] WASM exceeds Soroban ContractMaxSizeBytes by {delta:,} bytes "
                f"({total:,} > {max_bytes:,}).",
                "       Uploading/deploying this binary will fail on-chain with TxSorobanInvalid.",
                "       Remediation:",
                "         1. Optimize with `wasm-opt -Oz --strip-target-features`.",
                "         2. Strip embedded docstrings from `contractspecv0` or reduce contract size",
                "            (see docs/WASM_SIZE.md) until total size <= ContractMaxSizeBytes.",
            ]
        )

    return ok, lines, sections


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify Soroban contract WASM size against ContractMaxSizeBytes."
    )
    parser.add_argument("wasm_path", type=Path, help="Path to compiled contract .wasm file")
    parser.add_argument(
        "--rpc-url",
        default="",
        help="Optional Soroban RPC URL to query live ContractMaxSizeBytes",
    )
    parser.add_argument(
        "--max-bytes",
        type=int,
        default=DEFAULT_CONTRACT_MAX_SIZE_BYTES,
        help=f"Fallback/override max WASM size in bytes (default: {DEFAULT_CONTRACT_MAX_SIZE_BYTES})",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Optional path to write the size check report",
    )
    args = parser.parse_args(argv)

    if not args.wasm_path.is_file():
        print(f"[FAIL] WASM file not found: {args.wasm_path}", file=sys.stderr)
        return 1

    if args.rpc_url:
        max_bytes, limit_source = fetch_network_max_contract_bytes(
            args.rpc_url, fallback_bytes=args.max_bytes
        )
    else:
        max_bytes, limit_source = args.max_bytes, "configured limit"

    try:
        ok, report_lines, _ = check_wasm_deployable(args.wasm_path, max_bytes, limit_source)
    except ValueError as exc:
        print(f"[FAIL] Could not parse WASM '{args.wasm_path}': {exc}", file=sys.stderr)
        return 1

    report_text = "\n".join(report_lines) + "\n"
    print(report_text, end="")

    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(report_text, encoding="utf-8")

    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
