// Decided divergences: a difference removed from both trees must not hide another one.

import { describe, it, expect } from "vitest";
import * as parser from "../grammar/eberban.peggy.js";
import { read } from "./reader.ts";
import { decidedDivergence } from "./divergences.js";

function results(text) {
    const { warnings: _, ...tree } = parser.parse(text);
    const result = read(text);
    if (result.kind === "error") throw new Error(`${text}: ${result.message}`);
    return { peg: { tree }, result };
}

// The tree with every word `from` replaced by `to`.
function replaced(node, from, to) {
    if (Array.isArray(node)) return node.map(n => replaced(n, from, to));
    if (typeof node !== "object" || node === null) return node;
    const copy = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, replaced(value, from, to)]));
    if (copy.word === from) copy.word = to;
    return copy;
}

describe("removable differences", () => {
    it("are decided together when nothing else differs", () => {
        const text = "a 3 mo a mi bdan n ra a mo";
        const { peg, result } = results(text);
        expect(decidedDivergence(text, peg, result)).toBe("a digit carries its TI word");
    });

    it("do not hide another difference", () => {
        const { peg, result } = results("a 3 mo");
        const changed = { ...result, tree: replaced(result.tree, "mo", "mi") };
        expect(decidedDivergence("a 3 mo", peg, changed)).toBeUndefined();
    });
});
