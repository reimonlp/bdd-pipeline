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

It writes `tmp/mutation-equivalence-entry.ts` (that module bound to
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
  the next mutant starts a new one.
