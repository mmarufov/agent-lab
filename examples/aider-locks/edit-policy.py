"""Make a read-only reference for Aider when updating dependency pins."""
import sys

from compact import compact

text = sys.stdin.read()
sys.stdout.write(compact(text) if len(text.encode("utf-8")) >= 5000 else text)
