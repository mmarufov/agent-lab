import tomllib
import unittest

from compact import compact, NOTICE

EXAMPLE = '''version = 1
requires-python = ">=3.11"

[[package]]
name = "demo"
version = "0.9"
dependencies = [
    { name = "first", marker = "python_version < '3.12'" },
]
sdist = { url = "example/demo.tar.gz", size = 100 }
wheels = [
    { url = "example/demo.whl", size = 100 },
]
[package.metadata]
wheels = ["not download records"]

[[package]]
name = "first"
version = "2.0"
wheels = [{ url = "example/first.whl", size = 300 }]
'''


class LockViewTests(unittest.TestCase):
    def test_unmodified_fields_match_original_tables(self):
        out = compact(EXAMPLE)
        self.assertEqual(out.count(NOTICE), 2)
        self.assertNotIn("example/", out)
        original = tomllib.loads(EXAMPLE)
        for package in original["package"]:
            package.pop("sdist", None)
            package.pop("wheels", None)
        self.assertEqual(tomllib.loads(out), original)
        self.assertEqual(compact(out), out)

    def test_same_line_ids_even_across_omissions(self):
        numbered = "".join(f"L{i:04d} {line}" for i, line in enumerate(EXAMPLE.splitlines(True), 1))
        projected = compact(numbered)
        self.assertEqual(projected.count(NOTICE), 2)
        self.assertTrue(projected.endswith('L0019 version = "2.0"\n' + NOTICE))
        for row in projected.splitlines(True):
            if row != NOTICE:
                self.assertIn(row, numbered.splitlines(True))

    def test_fallback(self):
        for data in (EXAMPLE.replace("version = 1", "version = 2"),
                     EXAMPLE.replace('name = "demo"', "broken"),
                     EXAMPLE.replace("sdist =", "sdist="),
                     EXAMPLE.replace("wheels = [\n", "wheels = [\n    # unusual\n"),
                     'L0001 version = 1\nL0005 [[package]]\n',
                     'version = 1\n[[package]]\nname = "test"\nversion = "1"\n',
                     "version = 1\npackage = [42]\n", ""):
            with self.subTest(data=data):
                self.assertEqual(compact(data), data)


if __name__ == "__main__":
    unittest.main()
