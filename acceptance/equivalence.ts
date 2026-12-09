// Project filter for equivalent mutations (mutator-spec.md, "Equivalent Mutation Filters").
// No filter yet: every surviving mutation is reported. Add a criterion only when a
// scenario's Then steps cannot tell a mutated value from the original.
export function isEquivalent(): boolean {
	return false;
}
