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
  print goes to the job's output. No test runner hook runs there (`afterAll`): what
  a scenario must clean up goes in a `setImmediate` of `createWorld`, which runs
  before the mutant's answer. A mutant past its timeout ends the thread without that
  cleanup, and the next mutant starts a new one. A surviving mutant ends it too, because it ran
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

## Blood

[Blood](https://github.com/anomalyco/blood) support is tested with `blood 0.0.28`.
Blood is pre-alpha, with no backward compatibility before 1.0: a newer release may
need changes here. Nothing checks the version.

With a `generatedSuffix` that ends in `.blood` (the `blood` preset's is
`_acceptance_tests.blood`: Blood finds tests only in `*_tests.blood`), `generate`
writes, per feature, `ir/<stem>.json` and an entrypoint with one `test` per
scenario, `"<n> <scenario>"`, or per Examples row, `"<n> <scenario> [example_<r>]"`
(`n` and `r` from 1), plus `runtime_tests.blood`, a full copy of
`src/acceptance/runtime.blood`, so the generated suite runs without bdd-pipeline
installed. Blood has no imports: the generated files declare namespaces under the
package's name (`<package>.acceptance_generated.runtime` and
`<package>.acceptance_generated.features.<stem>`), and call the steps module by the
`namespace` it declares. `generate` also reads whether its `run` declares `fails`,
since Blood wants a `?` only on a call that can fail: run `generate` again after
changing either. The entrypoints read the IR by its path from the project root, so
run the suite from there (`blood test tests/acceptance`); `ACCEPTANCE_IR` overrides
it. Every `.blood` file belongs to one package: with a `workspace.blood` root,
point the acceptance paths inside a member.

`acceptance.stepsModule` is a test file (`*_tests.blood`, so it stays out of
`blood build` and may use `provide`) that defines:

```blood
namespace calc.acceptance.steps

pub struct World { pub total: u64 }

pub fn create_world() -> World { World { total: 0 } }

pub fn patterns() -> Vec<str> { [r"^sumo (\S+) y (\S+)$", r"^el total es (\S+)$"] }

pub fn run(pattern: str, mut world: World, values: [str]) -> bool fails { std.Malformed, std.Overflow } {
    match pattern {
        r"^sumo (\S+) y (\S+)$" => {
            world.total = calc.sumar(std.num.parse_u64(values[0])?, std.num.parse_u64(values[1])?)
            true
        }
        r"^el total es (\S+)$" => {
            assert world.total == std.num.parse_u64(values[0])?
            true
        }
        _ => false
    }
}
```

Each pattern is a regular expression of the official `regex` package, written
twice: in `patterns()` and as its `match` arm. It is searched in the step's text
before the placeholders are replaced (so `(\S+)`, not `(\d+)`, takes a `<placeholder>`), not anchored (`^` and `$` are yours), and the
step's one matching pattern is passed to `run` with its groups 1 to n as `values`,
as text: the handler converts them. A capture that is a whole `<placeholder>` is the
row's value (`Falta el valor de <x> en el ejemplo` when the row lacks it), and a
group that did not take part is `""`. `run` returns whether it handled the
pattern: a listed pattern its `_` arm answers `false` for fails the step with
`Paso no soportado: "<texto>"`, as a step no pattern matches; two matching patterns
fail with `Paso ambiguo (N handlers): "<texto>"`, and a pattern that is not a
regular expression fails naming it. `run` may declare `needs` (any service of
`std.sys.Host`: files, environment, clock, processes) and `fails` (any error, which
fails the step).

The suite needs the `regex` package as a test dependency, once:
`blood pkg add regex --test` (pinned in `package.lock`). `init` does not add it and
`generate` does not check it: without it the suite does not compile and `blood
test` exits 2 with `regex.… is not bound`. A package that limits `test_caps` must
grant the generated tests `.Env` and `.Fs`.

`acceptance.equivalenceModule` is a `.blood` file (the preset's is
`tests/acceptance/equivalence_tests.blood`, a test file too) that must exist:

```blood
namespace calc.acceptance.equivalence

pub fn is_equivalent(feature: calc.acceptance_generated.runtime.Feature, candidate: calc.acceptance_generated.runtime.Candidate) -> bool {
    false
}
```

The types come from the generated runtime (`Feature`, `Scenario`, `Step`, and
`Candidate` with `scenario`, `example`, `key` and `mutated`), so `generate` must
have run; `acceptance-mutate` runs it first. The filter writes a bridge test,
`<generatedDir>/equivalence_bridge_tests.blood`, runs it with `blood test` and
`BLOOD_NO_VERDICT_CACHE=1` (a cached verdict would skip its answer), and removes
it, whatever the result: the project's own `blood test` never compiles it. A
module that does not compile, or an `is_equivalent` that fails, stops the run with
`el filtro de equivalentes falló`. A `.ts` or `.py` module works as for the other
stacks.

Keep `mutationRunner` on `process` and directories out of
`acceptance.runCommand` (`["blood", "test"]`): the runner appends the feature's
test file. Only `blood test`'s exit 1 (an assert, a trap or an uncaught error)
kills a mutant; exit 2 (does not compile, unknown target, no test matches) and any
other exit are infrastructure errors. A cached verdict never hides a mutant:
`blood test` runs again when `ACCEPTANCE_IR` or the file it names changes.
