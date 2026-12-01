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

// A sentence list where invalid text erased without a starter follows a sentence kept: the PEG
// ends the sentence where the invalid text starts.
function splitsErasure(node) {
    if (Array.isArray(node)) return node.some(splitsErasure);
    if (typeof node !== "object" || node === null) return false;
    if (Array.isArray(node.sentences)) {
        const split = node.sentences.some((s, i) => {
            const before = node.sentences[i - 1];
            return s?.kind === "Erased Invalid" && s.starter === null && before !== undefined && !("eraser" in before);
        });
        if (split) return true;
    }
    return Object.values(node).some(splitsErasure);
}

const RI_METADATA = "Metadata (DI) cannot be attached to RI";
const EMPTY_QUOTE_NOT_CLOSED = /^Ungrammatical text in a quote: \w+ cannot come right after CA:/;
const UNCLOSED_EMPTY_QUOTE = "Unclosed quote (missing cai)";
const ERASED_NEEDS_STARTER = "After erasing a sentence with RA, the following sentence starter cannot be elided";

function compare(text) {
    const peg = pegResult(text);
    const result = read(text);
    if (peg.error !== undefined) {
        // Quotes and parentheticals keep the text they cannot read, where the PEG fails.
        if (result.kind === "tree" && hasGibberish(result.tree)) return;
        // Metadata before RI stays on the erased chain, with a warning.
        if (result.kind === "tree" && result.warnings.some(w => w.message === RI_METADATA)) return;
        // CAI, written or elided, may follow an erased sentence.
        if (result.kind === "tree" && peg.error.startsWith(ERASED_NEEDS_STARTER)) return;
        expect(result.kind, `PEG fails with: ${peg.error}`).toBe("error");
        return;
    }
    // An empty quote is written `ca cai`: the PEG elides CAI after `ca` before any word or at the
    // end of the text; the reader keeps the rest as gibberish, or fails at the end of the text.
    if (result.kind === "tree" && result.warnings.some(w => EMPTY_QUOTE_NOT_CLOSED.test(w.message))) return;
    if (result.kind === "error" && result.message === UNCLOSED_EMPTY_QUOTE) return;
    // RA erases the whole current sentence.
    if (result.kind === "tree" && splitsErasure(peg.tree)) return;
    expect(result.kind === "error" ? result.message : undefined, "no error").toBeUndefined();
    expect(result.tree).toEqual(peg.tree);
    expect(syntaxWarnings(result.warnings)).toEqual(peg.warnings);
}

for (const [name, texts] of [["corpus", corpusTexts()], ["dictionary", dictionaryTexts()], ["random", randomTexts(5000)]]) {
    describe(`trees as the PEG builds them: ${name}`, () => {
        for (const text of new Set(texts)) it(text, () => compare(text));
    });
}
