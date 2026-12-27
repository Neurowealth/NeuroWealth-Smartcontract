#!/usr/bin/env python3
"""
Unit tests for check-wasm-deployable.py:
- Valid WASM under ContractMaxSizeBytes passes (exit 0)
- Oversized WASM over ContractMaxSizeBytes fails (exit 1) with section breakdown
- Embedded contractspecv0 docstrings are estimated in the breakdown
- Live Testnet ConfigSettingId::ContractMaxSizeBytes XDR decodes to 131,072
- RPC failures fall back cleanly to configured default limit
- Output report artifact is written when --output is provided
"""

import base64
import importlib.util
import json
import struct
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT_PATH = Path(__file__).parent / "check-wasm-deployable.py"
spec = importlib.util.spec_from_file_location("check_wasm_deployable", SCRIPT_PATH)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def _encode_leb128(val: int) -> bytes:
    out = bytearray()
    while True:
        byte = val & 0x7F
        val >>= 7
        if val:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def _make_section(sec_id: int, payload: bytes) -> bytes:
    return bytes([sec_id]) + _encode_leb128(len(payload)) + payload


def _make_custom_section(name: str, payload: bytes) -> bytes:
    name_bytes = name.encode("utf-8")
    return _make_section(0, _encode_leb128(len(name_bytes)) + name_bytes + payload)


def _make_synthetic_wasm(code_size: int, data_size: int, spec_payload: bytes = b"") -> bytes:
    buf = bytearray(b"\x00asm\x01\x00\x00\x00")
    if code_size > 0:
        buf.extend(_make_section(10, b"\x00" * code_size))
    if data_size > 0:
        buf.extend(_make_section(11, b"\x00" * data_size))
    if spec_payload:
        buf.extend(_make_custom_section("contractspecv0", spec_payload))
    return bytes(buf)


class TestWasmDeployableCheck(unittest.TestCase):
    def test_decode_contract_max_size_bytes_valid(self):
        # LedgerEntryData::ConfigSetting (8), ContractMaxSizeBytes (0), 131072 (0x00020000)
        xdr_b64 = base64.b64encode(struct.pack(">III", 8, 0, 131_072)).decode("ascii")
        self.assertEqual(mod.decode_contract_max_size_bytes(xdr_b64), 131_072)

    def test_decode_contract_max_size_bytes_rejects_wrong_discriminant(self):
        xdr_b64 = base64.b64encode(struct.pack(">III", 8, 5, 132_096)).decode("ascii")
        with self.assertRaises(ValueError):
            mod.decode_contract_max_size_bytes(xdr_b64)

    def test_parse_wasm_sections_counts_code_data_and_spec_docs(self):
        doc_str = b"Rebalances vault funds between yield strategies across Soroban protocols."
        wasm = _make_synthetic_wasm(code_size=500, data_size=120, spec_payload=b"\x00\x00" + doc_str)
        sections = mod.parse_wasm_sections(wasm)
        self.assertEqual(sections["total_bytes"], len(wasm))
        self.assertGreaterEqual(sections["code"], 500)
        self.assertGreaterEqual(sections["data"], 120)
        self.assertGreater(sections["contractspecv0"], len(doc_str))
        self.assertEqual(sections["contractspecv0_estimated_docs"], len(doc_str))

    def test_deployable_wasm_passes(self):
        wasm = _make_synthetic_wasm(code_size=10_000, data_size=1_000)
        with tempfile.TemporaryDirectory() as tmp:
            wasm_path = Path(tmp) / "small.wasm"
            report_path = Path(tmp) / "report.txt"
            wasm_path.write_bytes(wasm)

            rc = mod.main([str(wasm_path), "--max-bytes", "131072", "--output", str(report_path)])
            self.assertEqual(rc, 0)
            report = report_path.read_text(encoding="utf-8")
            self.assertIn("[ OK ] WASM is deployable", report)

    def test_oversized_wasm_fails_with_tx_soroban_invalid_diagnosis(self):
        wasm = _make_synthetic_wasm(code_size=110_000, data_size=12_000, spec_payload=b"A" * 25_000)
        with tempfile.TemporaryDirectory() as tmp:
            wasm_path = Path(tmp) / "oversized.wasm"
            report_path = Path(tmp) / "report.txt"
            wasm_path.write_bytes(wasm)

            rc = mod.main([str(wasm_path), "--max-bytes", "131072", "--output", str(report_path)])
            self.assertEqual(rc, 1)
            report = report_path.read_text(encoding="utf-8")
            self.assertIn("[FAIL] WASM exceeds Soroban ContractMaxSizeBytes", report)
            self.assertIn("TxSorobanInvalid", report)
            self.assertIn("contractspecv0", report)

    def test_fetch_network_max_contract_bytes_live_mock(self):
        xdr_b64 = base64.b64encode(struct.pack(">III", 8, 0, 131_072)).decode("ascii")
        fake_body = json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"entries": [{"xdr": xdr_b64}]}}).encode()

        mock_resp = mock.MagicMock()
        mock_resp.read.return_value = fake_body
        mock_resp.__enter__.return_value = mock_resp

        with mock.patch.object(mod.urllib.request, "urlopen", return_value=mock_resp):
            limit, source = mod.fetch_network_max_contract_bytes("https://soroban-testnet.stellar.org")
            self.assertEqual(limit, 131_072)
            self.assertIn("live RPC", source)

    def test_fetch_network_max_contract_bytes_fallback_on_error(self):
        with mock.patch.object(
            mod.urllib.request,
            "urlopen",
            side_effect=mod.urllib.error.URLError("offline"),
        ):
            limit, source = mod.fetch_network_max_contract_bytes(
                "https://soroban-testnet.stellar.org", fallback_bytes=131_072
            )
            self.assertEqual(limit, 131_072)
            self.assertIn("fallback default", source)


if __name__ == "__main__":
    unittest.main()
