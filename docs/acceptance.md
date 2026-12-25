# Acceptance

`generate` empties `acceptance.generatedDir` and, for each `*.feature` in
`acceptance.featuresDir` (sorted), writes:

- `ir/<stem>.json`: the APS IR.
- `<stem><generatedSuffix>`: a Vitest entrypoint that runs the IR at run time
  (`ACCEPTANCE_IR` overrides it, which is how mutation runs without regenerating).
- `metadata/<feature-path-slug>.json`: the APS entrypoint metadata.
- `runtime.ts`, once: bdd-pipeline's runtime (`src/acceptance/runtime.ts`, by
  absolute path) bound to the project's `vitest` and its `acceptance.stepsModule`
  (by relative path). The runtime never imports Vitest itself, so the tests run
  under the project's own Vitest instance.

The project owns only its steps module, which exports:

```ts
export function createWorld(): World;
export const steps: { pattern: RegExp; run: (world: World, ...values: string[]) => void }[];
```

Each step's text must match exactly one `pattern`; a capture that is a
`<placeholder>` is replaced by the example's value. Point the project's Vitest
`acceptance` project at `<generatedDir>/**/*.test.ts`.

`acceptance-mutate` filters equivalent mutations with the project's
`acceptance.equivalenceModule`, which exports:

```ts
export function isEquivalent(feature: Feature, candidata: { scenario: number; example: number; key: string; mutated: string }): boolean;
```

(The legacy name `esEquivalente` is still accepted when `isEquivalent` is not exported.)

With TypeScript, it writes `tmp/mutation-equivalence-entry.ts` (that module bound to
`src/acceptance/mutation-equivalence.ts`) and bundles it with the project's
`npx esbuild` into `tmp/mutation-equivalence.mjs`, which the mutation filter runs.
The IR types (`Feature`, `Scenario`, `Step`, `Example`) are in `src/acceptance/ir.ts`.

How each mutant runs depends on `acceptance.mutationRunner`:

- `process` (the default): the runner worker starts `acceptance.runCommand` on the
  feature's generated test with `ACCEPTANCE_IR` pointing at the mutated IR. Each
  mutant pays the test runner's startup.
- `in-process`: `acceptance-mutate` also writes `tmp/mutation-runtime-entry.ts`
  (the steps module bound to the runtime) and bundles it with `npx esbuild
  --packages=external` into `tmp/mutation-runtime.mjs`. Each runner worker loads
  that bundle once in a thread and runs every mutated IR against the scenarios of
  the feature's generated entrypoint, as the generated test would, without a test
  runner. Handlers must be synchronous, as the runtime already runs them; what they
  print goes to the job's output. A mutant past its timeout ends the thread, and
  the next mutant starts a new one. A surviving mutant ends it too, because it ran
  the whole suite and the steps may retain memory from it; a mutant that finds the
  thread out of memory runs once more on a new one before it counts as an error.

A failure kills a mutant only when the same suite passes without it. The first
time a mutant fails, each runner worker also runs the feature unmutated, once (in
a new thread with `in-process`, and with up to 30 minutes): if that is red or does
not finish, every mutant from there on is an error (`la suite sin mutar falla
…: no hay nada que medir`, with the suite's output), and the feature is not stamped.

With more than one worker, each runner worker works in its own copy of the project (see [`acceptance-mutate`](commands.md#cmd-acceptance-mutate)), with either runner.

## Python

With a `generatedSuffix` that ends in `.py`, `generate` writes a pytest
entrypoint per feature (`test_<n>_<scenario>`, with one `example_<i>` case per
Examples row) and `runtime.py`, a full copy of `src/acceptance/runtime.py`, so
the generated suite runs without bdd-pipeline installed. It needs pytest and
Python 3.8 or later. `acceptance.stepsModule` is a file, or the `__init__.py` of
a package (which may use relative imports); it can import the modules at the
directory pytest runs from. It defines:

```python
def create_world():
    return {}

def set_name(world, name):
    world["name"] = name

steps = [(r"^the name (.+)$", set_name)]  # (pattern, handler) pairs
```

The patterns are strings or compiled regexes, searched in the step's text. A
handler fails by raising, so a plain `assert` works.

`acceptance.equivalenceModule` is a `.py` file run with `python3`:

```python
def is_equivalent(feature, candidate):  # candidate: scenario, example, key, mutated
    return False
```

The file must exist. Keep `mutationRunner` on `process`, and keep directories out
of `acceptance.runCommand`: the runner appends the feature's test file, and
pytest would run the directory as well, with every feature reading the mutated
IR of one. Only pytest's exit 1 (a failed test) kills a mutant; any other failure
is an infrastructure error.
