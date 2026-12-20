"""Check the deployable filter on raw UTF-8 input at the declared boundary."""
import subprocess
import sys
import unittest
from pathlib import Path


class SizeGate(unittest.TestCase):
    def test_threshold_in_bytes(self):
        base = ('version = 1\n[[package]]\nname = "demo"\nversion = "2"\n'
                'wheels = [{ url = "example/download.whl", size = 101 }]\n# résumé ')
        script = Path(__file__).with_name("edit-policy.py")
        for size in (4999, 5000, 5001):
            raw = base.encode() + b"a" * (size - len(base.encode()) - 1) + b"\n"
            result = subprocess.check_output([sys.executable, "-BS", str(script)], input=raw)
            if size < 5000:
                self.assertEqual(result, raw)
            else:
                self.assertNotIn(b"wheels =", result)
                self.assertIn(b"# [download records omitted]", result)
                self.assertIn(b'name = "demo"\nversion = "2"', result)


if __name__ == "__main__":
    unittest.main()
