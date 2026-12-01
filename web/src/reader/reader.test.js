// The reader against the PEG grammar: on every text, both must build the same tree, or both fail, outside the
// divergences decided in divergences.js.

import { describe, it, expect } from "vitest";
import * as parser from "../grammar/eberban.peggy.js";
import { read } from "./reader.ts";
import { decidedDivergence } from "./divergences.js";
import { corpusTexts, dictionaryTexts, randomTexts } from "./test-texts.js";

// Warnings about structure; morphology warnings are compared by words.test.js.
const SYNTAX_WARNINGS = ["Non text-final CAI"];
const syntaxWarnings = warnings => warnings.map(w => w.message).filter(m => SYNTAX_WARNINGS.some(s => m.startsWith(s)));

function pegResult(text) {
    try {
        const { warnings = [], ...tree } = parser.parse(text);
        return { tree, warnings: syntaxWarnings(warnings) };
    } catch (e) {
        if (e instanceof Error) return { error: e.message };
        throw e;
    }
}

function compare(text) {
    const peg = pegResult(text);
    const result = read(text);
    if (decidedDivergence(text, peg, result) !== undefined) return;
    if (peg.error !== undefined) {
        expect(result.kind, `PEG fails with: ${peg.error}`).toBe("error");
        return;
    }
    expect(result.kind === "error" ? result.message : undefined, "no error").toBeUndefined();
    expect(result.tree).toEqual(peg.tree);
    expect(syntaxWarnings(result.warnings)).toEqual(peg.warnings);
}

for (const [name, texts] of [["corpus", corpusTexts()], ["dictionary", dictionaryTexts()], ["random", randomTexts(5000)]]) {
    describe(`trees as the PEG builds them: ${name}`, () => {
        for (const text of new Set(texts)) it(text, () => compare(text));
    });
}
