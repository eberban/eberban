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
});
