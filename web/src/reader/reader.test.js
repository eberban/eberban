// The reader against the PEG grammar: on every text, both must build the same tree, or both fail.

import { describe, it, expect } from "vitest";
import * as parser from "../grammar/eberban.peggy.js";
import { read } from "./reader.ts";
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

function hasGibberish(node) {
    if (Array.isArray(node)) return node.some(hasGibberish);
    if (typeof node !== "object" || node === null) return false;
    return node.kind === "Gibberish" || Object.values(node).some(hasGibberish);
}

const RI_METADATA = "Metadata (DI) cannot be attached to RI";
const EMPTY_QUOTE_NOT_CLOSED = "cannot start a quoted text; close the quote with CAI before it";

function compare(text) {
    const peg = pegResult(text);
    const result = read(text);
    if (peg.error !== undefined) {
        // Quotes and parentheticals keep the text they cannot read, where the PEG fails.
        if (result.kind === "tree" && hasGibberish(result.tree)) return;
        // Metadata before RI stays on the erased chain, with a warning.
        if (result.kind === "tree" && result.warnings.some(w => w.message === RI_METADATA)) return;
        expect(result.kind, `PEG fails with: ${peg.error}`).toBe("error");
        return;
    }
    // An empty quote elides CAI only before the same words as a quote with sentences.
    if (result.kind === "error" && result.message.includes(EMPTY_QUOTE_NOT_CLOSED)) return;
    expect(result.kind === "error" ? result.message : undefined, "no error").toBeUndefined();
    expect(result.tree).toEqual(peg.tree);
    expect(syntaxWarnings(result.warnings)).toEqual(peg.warnings);
}

for (const [name, texts] of [["corpus", corpusTexts()], ["dictionary", dictionaryTexts()], ["random", randomTexts(5000)]]) {
    describe(`trees as the PEG builds them: ${name}`, () => {
        for (const text of new Set(texts)) it(text, () => compare(text));
    });
}
