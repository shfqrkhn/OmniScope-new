"""RC8 M-2 fallback on simulated legacy paths, plus normal filesystem probes."""
import runpy
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

check = runpy.run_path(str(Path(__file__).resolve().parents[1] / "tools" / "verify-handover.py"))["is_reparse_or_link"]


class ReparseTests(unittest.TestCase):
    def test_legacy(self):
        path = SimpleNamespace(is_symlink=lambda: False)
        for flags, expected in [(0x10, False), (0x410, True), (0x400, True)]:
            with self.subTest(flags=flags), patch("os.lstat", return_value=SimpleNamespace(st_file_attributes=flags)):
                self.assertIs(check(path), expected)

    def test_short_circuit(self):
        for link, junction in [(True, False), (False, True)]:
            path = SimpleNamespace(is_symlink=lambda: link, is_junction=lambda: junction)
            with patch("os.lstat", side_effect=AssertionError):
                self.assertTrue(check(path))

    def test_regular_and_missing(self):
        self.assertFalse(check(Path(__file__)))
        self.assertFalse(check(Path(__file__).with_suffix(".missing")))


if __name__ == "__main__":
    unittest.main()
