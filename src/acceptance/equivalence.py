"""Equivalence filter of a Python project, the twin of mutation-equivalence.ts.

Reads {feature, candidates} on stdin and writes on stdout the indexes of the candidates
for which the project's `is_equivalent(feature, candidate)` is true. argv[1]: its module.
"""

import contextlib
import importlib.util
import json
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True
path = Path(sys.argv[1])
sys.path[:0] = [str(path.parent), os.getcwd()]
spec = importlib.util.spec_from_file_location("bdd_equivalence", path)
module = importlib.util.module_from_spec(spec)
data = json.load(sys.stdin)
with contextlib.redirect_stdout(sys.stderr):
    spec.loader.exec_module(module)
    if not hasattr(module, "is_equivalent"):
        sys.exit(f"bdd-pipeline: {path} no define is_equivalent(feature, candidate)")
    found = [i for i, candidate in enumerate(data["candidates"]) if module.is_equivalent(data["feature"], candidate)]
json.dump(found, sys.stdout)
