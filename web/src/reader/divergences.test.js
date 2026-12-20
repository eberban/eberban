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

    it("check what they remove", () => {
        const digit = results("a mi 3 mo");
        expect(decidedDivergence("a mi 3 mo", digit.peg, { ...digit.result, tree: replaced(digit.result.tree, "to", "XX") })).toBeUndefined();
        const erased = results("a mi nt ra a mo");
        const longer = { ...erased.result, tree: withRest(erased.result.tree, "mi nt", "mi nt n n") };
        expect(decidedDivergence("a mi nt ra a mo", erased.peg, longer)).toBeUndefined();
    });
});

describe("structural reasons", () => {
    it.each(["po a mi ra a mo a ke", "a co mi[a]mo [ ra ] mi[x]mi ci ra a ke", "a nt co [x ra a mo a ke"])("do not hide a difference in a later sentence: %s", text => {
        const { peg, result } = results(text);
        expect(decidedDivergence(text, peg, result)).toBeDefined();
        const changed = { ...result, tree: replaced(result.tree, "ke", "keXX") };
        expect(decidedDivergence(text, peg, changed)).toBeUndefined();
    });
});

// The tree with the erased text `from` replaced by `to`.
function withRest(node, from, to) {
    if (Array.isArray(node)) return node.map(n => withRest(n, from, to));
    if (typeof node !== "object" || node === null) return node;
    const copy = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, withRest(value, from, to)]));
    if (copy.rest === from) copy.rest = to;
    return copy;
}
