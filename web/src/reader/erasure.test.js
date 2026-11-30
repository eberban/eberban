// RA, RI and gibberish, where the reader follows its own rules rather than the PEG grammar:
// - RA erases the sentence being read in the innermost open text, never across a quote or
//   parenthetical boundary;
// - a quote or parenthetical keeps the text it cannot read as gibberish, closed by CAI or DAI
//   after a space; RA in gibberish erases the sentence.

import { describe, it, expect } from "vitest";
import { read } from "./reader.ts";

// The sentences of a text, as "kind" or "kind:rest" for erased and gibberish ones.
function sentences(text) {
    return (text.paragraphs ?? []).flatMap(p => p.sentences).map(s => {
        if (s.kind === "Erased Invalid") return `${s.kind}:${s.rest}`;
        if (s.kind === "Gibberish") return `${s.kind}:${s.content}`;
        return s.kind;
    });
}

function tree(text) {
    const result = read(text);
    if (result.kind === "error") throw new Error(`${text}: ${result.message}`);
    return result.tree;
}

// The text of the first quote or parenthetical.
function nested(text) {
    const find = node => {
        if (typeof node !== "object" || node === null) return undefined;
        if (node.kind === "GrammaticalQuote") return node.text;
        if (node.kind === "Parenthetical") return node.content;
        for (const value of Object.values(node)) {
            const found = find(value);
            if (found !== undefined) return found;
        }
        return undefined;
    };
    return find(tree(text));
}

describe("RA", () => {
    it("keeps a complete sentence, marked erased", () => {
        expect(sentences(tree("a mi ra a mo"))).toEqual(["Erased A Sentence", "A Sentence"]);
    });

    it("replaces an incomplete sentence by its text", () => {
        expect(sentences(tree("a mi vi ra a mo"))).toEqual(["Erased Invalid:mi vi", "A Sentence"]);
    });

    it("erases inside a parenthetical only", () => {
        expect(sentences(nested("a mi da a ke ra a mo dai"))).toEqual(["Erased A Sentence", "A Sentence"]);
    });

    it("does not reach out of an unclosed parenthetical", () => {
        expect(read("a mi da a ke ra a mo").kind).toBe("error");
    });

    it("erases an empty sentence at the start of a quote", () => {
        expect(sentences(nested("a mi ca ra cai"))).toEqual(["Erased Invalid:"]);
    });

    it("needs the next sentence starter written", () => {
        expect(read("a mi ra mo").kind).toBe("error");
    });
});

describe("gibberish", () => {
    it("is erased by RA after a space", () => {
        expect(sentences(tree("a mi bdan ra a mo"))).toEqual(["Erased Invalid:mi bdan", "A Sentence"]);
    });

    // `[` reads as a space, so the erased text ends before it.
    it("reads nothing until RA, not even a foreign quote", () => {
        expect(sentences(tree("a nt co [x ra a mo"))).toEqual(["Erased Invalid:nt co", "A Sentence"]);
    });

    it("is an error at the end of the root text", () => {
        expect(read("a mi bdan").kind).toBe("error");
    });

    it("is kept in a quote closed by CAI, with a warning", () => {
        const result = read("a mi ca ke bdan cai mo");
        if (result.kind === "error") throw new Error(result.message);
        expect(sentences(nested("a mi ca ke bdan cai mo"))).toEqual(["Gibberish:ke bdan"]);
        expect(result.warnings.map(w => w.message).some(m => m.startsWith("Ungrammatical text in a quote"))).toBe(true);
    });

    it("needs a space before CAI", () => {
        expect(sentences(nested("a mi ca bdan kecai mo"))).toEqual(["Gibberish:bdan kecai mo"]);
    });

    it("does not read a digit as a space", () => {
        expect(sentences(nested("a mi ca nt1ra a mo"))).toEqual(["Gibberish:nt1ra a mo"]);
    });

    it("is kept in a parenthetical closed by DAI", () => {
        expect(sentences(nested("a mi da ke bdan dai"))).toEqual(["Gibberish:ke bdan"]);
    });
});
