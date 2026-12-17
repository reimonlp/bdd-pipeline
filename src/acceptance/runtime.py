"""APS acceptance runtime for pytest, the Python twin of bdd-pipeline's runtime.ts.

`bdd-pipeline generate` copies it next to the entrypoints with STEPS_MODULE set. The
steps module defines `create_world()` and `steps`, a list of (pattern, handler) pairs.
"""

import importlib.util
import json
import os
import re
import sys
from pathlib import Path

import pytest

STEPS_MODULE = ""  # relative to this file; written by `bdd-pipeline generate`

PLACEHOLDER = re.compile(r"<([A-Za-z0-9_]+)>")


def load_steps():
    name = "bdd_steps"
    if name in sys.modules:
        return sys.modules[name]
    path = (Path(__file__).parent / STEPS_MODULE).resolve()
    # The steps import the project's code as a script at its root would.
    if os.getcwd() not in sys.path:
        sys.path.append(os.getcwd())
    package = [str(path.parent)] if path.name == "__init__.py" else None
    spec = importlib.util.spec_from_file_location(name, path, submodule_search_locations=package)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        del sys.modules[name]
        raise
    return module


STEPS = load_steps()


def load_feature(default_ir):
    """The mutation runner points ACCEPTANCE_IR at the mutated IR."""
    return json.loads(Path(os.environ.get("ACCEPTANCE_IR", default_ir)).read_text(encoding="utf-8"))


def scenario(feature, index, name):
    """The pytest test of one scenario, with one case per Examples row."""
    scenarios = feature["scenarios"]
    current = scenarios[index] if index < len(scenarios) else None
    if current is None or current["name"] != name:

        def missing():
            pytest.fail(f'El IR no tiene el escenario {index} "{name}"; regenerar los entrypoints.')

        return missing

    steps = [*(feature.get("background") or []), *current["steps"]]
    examples = current["examples"] or [{}]

    @pytest.mark.parametrize("example", examples, ids=[f"example_{i + 1}" for i in range(len(examples))])
    def run(example):
        world = STEPS.create_world()
        for step in steps:
            run_step(world, step["text"], example)

    return run


def run_step(world, text, example):
    matches = [(match, handler) for pattern, handler in STEPS.steps if (match := re.search(pattern, text))]
    if not matches:
        raise LookupError(f'Paso no soportado: "{text}"')
    if len(matches) > 1:
        raise LookupError(f'Paso ambiguo ({len(matches)} handlers): "{text}"')
    match, handler = matches[0]
    handler(world, *(resolve(capture, example) for capture in match.groups()))


def resolve(capture, example):
    placeholder = PLACEHOLDER.fullmatch(capture) if capture is not None else None
    if placeholder is None:
        return capture
    if placeholder[1] not in example:
        raise LookupError(f"Falta el valor de {capture} en el ejemplo")
    return example[placeholder[1]]
