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

function pegResult(text) {
    try {
        const { warnings: _, ...tree } = parser.parse(text);
        return { tree };
    } catch (e) {
        if (e instanceof Error) return { error: e.message };
        throw e;
    }
}

describe("reasons", () => {
    it.each([
        ["a e-mian bjan", "a hyphen is refused in or right after a compound prefix"],
        ["a e-nil mian", "a hyphen is refused in or right after a compound prefix"],
        ["a enul mian", "enXX always reads the compound prefix en"],
        ["a -nosre", "a root never starts with a sonorant, even after a hyphen"],
        ["mian ki pa cou [ ra ]", "RA inside a foreign quote is raw text"],
        ["mi cae ubob pae ra nu ialis cai", "a terminator is elided only when a structure above takes the word"],
        ["a da dohi dai nt ra a mo", "an erased starter keeps a parenthetical holding no sentence"],
        ["bii fa ra a da dohi dai duhe ri ra", "an erased starter keeps a parenthetical holding no sentence"],
    ])("%s: %s", (text, reason) => {
        expect(decidedDivergence(text, pegResult(text), read(text))).toBe(reason);
    });
});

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
