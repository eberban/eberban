import { describe, it, expect } from "vitest";
import { PA_RESUME, sameTree } from "./compare.ts";

const word = (w, extra = {}) => ({ family: "Root", word: w, span: [0, w.length], ...extra });
const quote = text => ({ kind: "GrammaticalQuote", start: word("ca"), text, end: word("cai") });
const di = [{ meta: word("di") }];

describe("sameTree", () => {
    it("ignores key order and the fields always left out", () => {
        expect(sameTree({ a: 1, span: [0, 1], b: 2 }, { b: 2, a: 1, span: [5, 6] }, PA_RESUME)).toBe(true);
    });

    it("leaves out fields outside quotes only", () => {
        expect(sameTree(word("duna", { pre: di }), word("duna"), PA_RESUME)).toBe(true);
        expect(sameTree(quote(word("duna", { pre: di })), quote(word("duna")), PA_RESUME)).toBe(false);
    });

    it("leaves out fields on the quote itself", () => {
        expect(sameTree({ ...quote(word("duna")), pre: di }, quote(word("duna")), PA_RESUME)).toBe(true);
    });

    it("leaves out fields on the particles of a quote", () => {
        const withMeta = { ...quote(word("duna")), start: word("ca", { pre: di }), end: word("cai", { post: [word("gali")] }) };
        expect(sameTree(withMeta, quote(word("duna")), PA_RESUME)).toBe(true);
    });

    it("keeps a nested quote opaque", () => {
        const nested = inner => quote({ verb: quote(inner) });
        expect(sameTree(nested(word("duna", { pre: di })), nested(word("duna")), PA_RESUME)).toBe(false);
        expect(sameTree(nested(word("duna", { span: [9, 13] })), nested(word("duna")), PA_RESUME)).toBe(true);
    });

    it("compares every field under an exact policy", () => {
        const exact = { always: [], outsideQuotes: [] };
        expect(sameTree(word("duna"), word("duna", { span: [5, 9] }), exact)).toBe(false);
        expect(sameTree({ a: 1, b: 2 }, { b: 2, a: 1 }, exact)).toBe(true);
    });

    it("equates a digit with its word only when the policy leaves out symbol", () => {
        const three = { family: "TI", word: "to", symbol: "3", span: [0, 1] };
        const to = { family: "TI", word: "to", span: [0, 2] };
        expect(sameTree(three, to, { always: ["span"], outsideQuotes: [] })).toBe(false);
        expect(sameTree(three, to, PA_RESUME)).toBe(true);
    });
});
