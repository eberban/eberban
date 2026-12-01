// Structural comparison of tree nodes under a policy naming the fields left out. The text of a
// grammatical quote is opaque: it is compared as quoted, without the fields left out only outside
// quotes.

export interface ComparePolicy {
    // Fields never compared.
    readonly always: readonly string[];
    // Fields not compared, except inside the text of a quote.
    readonly outsideQuotes: readonly string[];
}

// PA resumes a verb by what remains once its source, how its digits are written, its metadata and
// its RI erasures are left out.
export const PA_RESUME: ComparePolicy = {
    always: ["span", "symbol"],
    outsideQuotes: ["pre", "post", "erased"],
};

export function sameTree(a: unknown, b: unknown, policy: ComparePolicy): boolean {
    return JSON.stringify(comparable(a, policy, false)) === JSON.stringify(comparable(b, policy, false));
}

// The node without the fields the policy leaves out, its keys sorted.
function comparable(value: unknown, policy: ComparePolicy, quoted: boolean): unknown {
    if (Array.isArray(value)) return value.map(v => comparable(v, policy, quoted));
    if (typeof value !== "object" || value === null) return value;
    const quote = "kind" in value && value.kind === "GrammaticalQuote";
    const kept = Object.entries(value)
        .filter(([key]) => !policy.always.includes(key) && (quoted || !policy.outsideQuotes.includes(key)))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, child]) => [key, comparable(child, policy, quoted || (quote && key === "text"))]);
    return Object.fromEntries(kept);
}
