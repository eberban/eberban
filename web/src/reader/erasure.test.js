// RA, RI and gibberish, where the reader follows its own rules rather than the PEG grammar:
// - RA erases the sentence being read in the innermost open text, never across a quote or
//   parenthetical boundary, whole even when it read to its end before a word that fits nowhere,
//   and also after a number with misordered parts; RA on the first sentence of a paragraph, even
//   before it started, erases its PO and postfixes with it, at the end of the paragraph before;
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

    it("erases nothing at the start of the text", () => {
        expect(sentences(tree("ra a mi"))).toEqual(["Erased Invalid:", "A Sentence"]);
        expect(sentences(tree("rara a mi"))).toEqual(["Erased Invalid:", "A Sentence"]);
    });

    it("needs the next sentence starter written", () => {
        expect(read("a mi ra mo").kind).toBe("error");
    });

    it("erases a complete sentence followed by a word that fits nowhere", () => {
        expect(sentences(tree("a mi cai ra a mo"))).toEqual(["Erased Invalid:mi cai", "A Sentence"]);
        expect(sentences(tree("a ci bo be ra a mo"))).toEqual(["Erased Invalid:ci bo be", "A Sentence"]);
    });

    it("keeps a word that would elide CAI in the quote when nothing outside takes it", () => {
        expect(sentences(nested("a mi ca a ke vei ra a mo"))).toEqual(["Erased Invalid:ke vei", "A Sentence"]);
        expect(sentences(nested("a mi ca a ke dai cai"))).toEqual(["Gibberish:a ke dai"]);
        expect(sentences(nested("a mi ca a pe mian vei cai"))).toEqual(["Gibberish:a pe mian vei"]);
        expect(sentences(nested("a mi ca a ke bu cai"))).toEqual(["Gibberish:a ke bu"]);
        expect(sentences(nested("a mi ca a mi pa mo cai mo"))).toEqual(["Gibberish:a mi pa mo"]);
        expect(sentences(nested("a mi ca a ca a ke dai cai cai"))).toEqual(["A Sentence"]);
        // Taken outside: CAI is elided.
        expect(sentences(nested("a mi da a ke ca a mo dai"))).toEqual(["A Sentence"]);
        expect(sentences(tree("a mi vi ca a ke fi mo"))).toEqual(["A Sentence"]);
    });

    it("leaves open a postfix whose closing would elide a terminator before a word that fails", () => {
        const erased = text => (tree(text).paragraphs ?? []).flatMap(p => p.sentences).find(s => s.kind === "Erased Invalid");
        expect(erased("a de pe mi nt ra a mo")).toMatchObject({ starter: { word: "a" }, rest: "de pe mi nt" });
        expect(erased("o de pe mi nt ra a mo")).toMatchObject({ starter: { word: "o" }, rest: "de pe mi nt" });
        expect(erased("a de pe e mian bjan du je ra a mo")).toMatchObject({ starter: { word: "a" }, rest: "de pe e mian bjan du je" });
        expect(erased("a de pe mi pei nt ra a mo")).toMatchObject({ rest: "nt" });
        expect(erased("a de pe mi pei nt ra a mo").starter.post).toBeDefined();
        // RA right after the postfix closes it.
        expect(erased("a de pe mi ra a mo")).toMatchObject({ rest: "" });
    });

    it("erases a sentence holding a number with misordered parts", () => {
        expect(read("a mi ja to jo jo").kind).toBe("error");
        expect(sentences(tree("a mi ja to jo jo ra a mo"))).toEqual(["Erased Invalid:mi ja to jo jo", "A Sentence"]);
    });

    it("keeps the PA resume read last", () => {
        const [erased] = tree("a mi pa mi ra a ke").paragraphs[0].sentences;
        expect(erased.kind).toBe("Erased A Sentence");
        expect(erased.definition.resume.start.word).toBe("pa");
    });

    it("keeps the postfixes of a sentence starter read to their end", () => {
        const [erased] = tree("o de meon ra a mo").paragraphs[0].sentences;
        expect(erased.starter.post).toHaveLength(1);
        expect(erased.rest).toBe("");
        const [cut] = tree("o de ra a mo").paragraphs[0].sentences;
        expect(cut.starter.post).toBeUndefined();
        expect(cut.rest).toBe("de");
    });

    it("erases the metadata held", () => {
        expect(sentences(tree("a mi du ra a mo"))).toEqual(["Erased Invalid:mi du", "A Sentence"]);
        expect(sentences(tree("di ra a mo"))).toEqual(["Erased Invalid:di", "A Sentence"]);
        expect(sentences(tree("di de ja ra a mo"))).toEqual(["Erased Invalid:di de ja", "A Sentence"]);
    });

    it("erases PO and its postfixes before the first sentence of the paragraph", () => {
        const [paragraph] = tree("po de mi ra a mo").paragraphs;
        expect(paragraph.starter).toBeUndefined();
        expect(sentences({ paragraphs: [paragraph] })).toEqual(["Erased Invalid:", "A Sentence"]);
        expect(paragraph.sentences[0].starter).toBeNull();
        expect(paragraph.sentences[0].paragraph).toMatchObject({ family: "PO", word: "po" });
        expect(paragraph.sentences[0].paragraph.post).toHaveLength(1);
        expect(sentences(tree("po ra a mo"))).toEqual(["Erased Invalid:", "A Sentence"]);
        expect(sentences(tree("poi de ra a mo"))).toEqual(["Erased Invalid:de", "A Sentence"]);
        expect(sentences(tree("po ri ra a mo"))).toEqual(["Erased Invalid:ri", "A Sentence"]);
    });

    it("erases PO and its postfixes left open by an error", () => {
        expect(sentences(tree("po de pe e mian bjan du je ra a mo"))).toEqual(["Erased Invalid:de pe e mian bjan du je", "A Sentence"]);
        expect(sentences(tree("po de ze de co ra a mo"))).toEqual(["Erased Invalid:de ze de co", "A Sentence"]);
        const [erased] = tree("po de pe mi pei nt ra a mo").paragraphs[0].sentences;
        expect(erased).toMatchObject({ rest: "nt", paragraph: { word: "po" } });
        expect(erased.paragraph.post).toHaveLength(1);
    });

    it("erases PO with the first sentence of the paragraph", () => {
        const [read] = tree("po a mi ra a mo").paragraphs;
        expect(read.starter).toBeUndefined();
        expect(sentences({ paragraphs: [read] })).toEqual(["Erased A Sentence", "A Sentence"]);
        expect(read.sentences[0].paragraph).toMatchObject({ word: "po" });
        const [started] = tree("po mi nt ra a mo").paragraphs;
        expect(started.starter).toBeUndefined();
        expect(started.sentences[0]).toMatchObject({ kind: "Erased Invalid", paragraph: { word: "po" }, starter: null, rest: "mi nt" });
    });

    it("leaves the sentence erased with PO in the paragraph before", () => {
        const { paragraphs } = tree("po a mi po de mi ra a mo");
        expect(paragraphs).toHaveLength(1);
        expect(paragraphs[0].starter).toMatchObject({ word: "po" });
        expect(sentences({ paragraphs })).toEqual(["A Sentence", "Erased Invalid:", "A Sentence"]);
        const after = tree("a mo po a mi vi ra a ke").paragraphs;
        expect(after).toHaveLength(1);
        expect(sentences({ paragraphs: after })).toEqual(["A Sentence", "Erased Invalid:mi vi", "A Sentence"]);
    });

    it("keeps PO when a later sentence of the paragraph is erased", () => {
        const { paragraphs } = tree("a mo po a mi a ke ra a mo");
        expect(paragraphs).toHaveLength(2);
        expect(sentences({ paragraphs: [paragraphs[1]] })).toEqual(["A Sentence", "Erased A Sentence", "A Sentence"]);
        expect(paragraphs[1].sentences[1].paragraph).toBeUndefined();
    });

    it("erases PO with the first sentence inside a quote", () => {
        expect(nested("a mi ca po a mo ra cai").paragraphs).toEqual([
            { sentences: [expect.objectContaining({ kind: "Erased A Sentence", paragraph: expect.objectContaining({ word: "po" }) })] },
        ]);
    });

    it("needs the starter after an erased PO, unless PO starts a paragraph", () => {
        expect(read("a mo po ra mi").kind).toBe("error");
        expect(tree("a mo po ra po mi").paragraphs).toHaveLength(2);
    });
});

describe("a postfix after RA or RI", () => {
    const POSTFIX_AFTER_ERASER = "A postfix (DE, DA) cannot follow RA or RI";
    const message = text => {
        const result = read(text);
        return result.kind === "error" ? result.message : undefined;
    };

    it("fails, whatever was written before the erasure", () => {
        expect(message("a bi mian ri de ci ju mo")).toMatch(POSTFIX_AFTER_ERASER);
        expect(message("a mi ri da a mo dai mo")).toMatch(POSTFIX_AFTER_ERASER);
        expect(message("a mo ra de mi a ke")).toMatch(POSTFIX_AFTER_ERASER);
        expect(message("a mo bdan ra de mi a ke")).toMatch(POSTFIX_AFTER_ERASER);
    });

    it("fails after metadata held after the eraser", () => {
        expect(message("a bi mian ri di de mo")).toMatch(POSTFIX_AFTER_ERASER);
    });

    it("is gibberish in a quote, from the postfix", () => {
        expect(sentences(nested("a mi ca a mo ra de mi cai"))).toEqual(["Erased A Sentence", "Gibberish:de mi"]);
    });

    it("leaves a postfix written before the erasure", () => {
        expect(tree("a bi de ci ju mian ri mo").paragraphs[0].sentences[0].definition.wide_negation.post).toHaveLength(1);
    });
});

describe("gibberish", () => {
    it("is erased by RA after a space", () => {
        expect(sentences(tree("a mi bdan ra a mo"))).toEqual(["Erased Invalid:mi bdan", "A Sentence"]);
    });

    it("reads nothing until RA, not even a foreign quote", () => {
        expect(sentences(tree("a nt co [x ra a mo"))).toEqual(["Erased Invalid:nt co [x", "A Sentence"]);
    });

    it("erases the text verbatim, with the characters read as spaces at its ends", () => {
        expect(sentences(tree("a bdan co [foo bar] ra a mo"))).toEqual(["Erased Invalid:bdan co [foo bar]", "A Sentence"]);
        expect(sentences(tree("a mi bdan. ra a mo"))).toEqual(["Erased Invalid:mi bdan.", "A Sentence"]);
        expect(sentences(tree("a n bdan n ra a mo"))).toEqual(["Erased Invalid:n bdan n", "A Sentence"]);
        expect(sentences(tree("a de ci co [bdan] ra a mo"))).toEqual(["Erased Invalid:[bdan]", "A Sentence"]);
        // The `]` closing a foreign quote kept on the starter is not part of the erased text.
        expect(sentences(tree("a de co [x] [bdan ra a mo"))).toEqual(["Erased Invalid:[bdan", "A Sentence"]);
        expect(sentences(tree("po de mi [ ra a mo"))).toEqual(["Erased Invalid:[", "A Sentence"]);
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

    it("is closed by the CAI that fails", () => {
        expect(sentences(nested("a mi ca a mi vi cai mo"))).toEqual(["Gibberish:a mi vi"]);
        expect(sentences(nested("a mi ca a ke be cai mo"))).toEqual(["Gibberish:a ke be"]);
    });

    it("is erased by the RA that follows the word that fails", () => {
        expect(sentences(nested("a mi ca a mi vi ra a mo cai"))).toEqual(["Erased Invalid:mi vi", "A Sentence"]);
    });

    it("starts at the sentence of a valid word that can neither continue a quote nor elide CAI", () => {
        expect(sentences(nested("a mi ca a ke pi cai"))).toEqual(["Gibberish:a ke pi"]);
        expect(sentences(nested("a mi ca a mo a ke pi cai"))).toEqual(["A Sentence", "Gibberish:a ke pi"]);
        expect(sentences(nested("a mi ca vi mi cai"))).toEqual(["Gibberish:vi mi"]);
        expect(sentences(nested("a mi ca ri ba cai"))).toEqual(["Gibberish:ri ba"]);
    });

    it("from a valid word is erased by RA with its whole sentence", () => {
        expect(sentences(nested("a mi ca a ke pi ra a mo cai"))).toEqual(["Erased Invalid:ke pi", "A Sentence"]);
    });

    it("from a valid word gives the same warning as from an invalid word", () => {
        for (const text of ["a mi ca a ke pi cai", "a mi ca a ke nt cai"]) {
            const result = read(text);
            if (result.kind === "error") throw new Error(`${text}: ${result.message}`);
            expect(result.warnings.map(w => w.message).filter(m => m.startsWith("Ungrammatical text in a quote"))).toHaveLength(1);
        }
    });

    it("from a valid word in a parenthetical", () => {
        expect(sentences(nested("a mi da a ke pi dai"))).toEqual(["Gibberish:a ke pi"]);
    });

    it("ends a quote at the end of the text, eliding CAI", () => {
        expect(sentences(nested("a mi ca a ke pi"))).toEqual(["Gibberish:a ke pi"]);
        expect(sentences(nested("a mi ca vi mi"))).toEqual(["Gibberish:vi mi"]);
    });

    it("stays in its quote", () => {
        expect(sentences(tree("a mi ca a ke pi cai a mo"))).toEqual(["A Sentence", "A Sentence"]);
        expect(sentences(nested("a mi ca a mo ca a ke pi cai cai"))).toEqual(["A Sentence"]);
    });

    it("takes a word that would elide CAI after a quote that read nothing", () => {
        expect(sentences(nested("mi vi ca fi mo"))).toEqual(["Gibberish:fi mo"]);
        expect(read("a mi ca").kind).toBe("error");
        expect(read("mi vi ca cai fi mo").kind).toBe("tree");
    });

    it("is not entered after a quote that read an erased sentence or flags", () => {
        expect(sentences(nested("mi vi ca nt ra fi mo"))).toEqual(["Erased Invalid:nt"]);
        expect(sentences(nested("mi vi ca ra fi mo"))).toEqual(["Erased Invalid:"]);
        expect(nested("mi vi ca do fi mo").paragraphs).toBeNull();
    });

    it("names what the word comes after", () => {
        const warning = text => {
            const result = read(text);
            if (result.kind === "error") throw new Error(`${text}: ${result.message}`);
            return result.warnings.map(w => w.message).find(m => m.startsWith("Ungrammatical text"));
        };
        expect(warning("a mi ca vi mi cai")).toBe('Ungrammatical text in a quote: VI cannot come right after CA: a quote starts with a sentence, or is empty as "ca cai"');
        expect(warning("a mi da vi mi dai")).toBe("Ungrammatical text in a parenthetical: VI cannot come right after DA: a parenthetical starts with a sentence");
        expect(warning("a mi ca a ke pi cai")).toBe("Ungrammatical text in a quote: PI cannot continue the sentence or close the quote");
        expect(warning("a mi da a ke pi dai")).toBe("Ungrammatical text in a parenthetical: PI cannot continue the sentence or close the parenthetical");
        expect(warning("a mi ca do pi cai")).toBe("Ungrammatical text in a quote: PI cannot start a sentence or close the quote");
        expect(warning("a mi ca a mi ra pi cai")).toBe("Ungrammatical text in a quote: PI cannot start a sentence or close the quote");
        expect(warning("a mi ca po pi cai")).toBe("Ungrammatical text in a quote: PI cannot start a sentence or close the quote");
        // Refused by a parenthetical around, after leaving the quote: the quote keeps it.
        expect(warning("a mi da a ko ca a ke pa mo cai dai")).toBe("Ungrammatical text in a quote: PA cannot continue the sentence or close the quote");
        expect(warning("a mi da a ko ca a ke pei cai dai")).toBe("Ungrammatical text in a quote: PEI cannot continue the sentence or close the quote");
    });

    it("is not entered on a PA resume, which elides CAI", () => {
        expect(read("a ca a mi pa ca a mi").kind).toBe("tree");
    });

    it("keeps PA and its verb in the quote when no chain around places them", () => {
        const warnings = text => read(text).warnings.map(w => w.message);
        expect(warnings("a mi ca a ke ra pa mo cai")).toEqual([expect.stringMatching(/^Ungrammatical text in a quote: Failed to resume binding/)]);
        expect(read("a mi ca a ke ra pa mi")).toMatchObject({ kind: "tree", warnings: [] });
    });

    it("names a closer of a text around read as gibberish, when that text is left unclosed", () => {
        expect(read("a pe mian da ca a ke pei dai pei")).toMatchObject({
            kind: "error",
            message: "Unclosed parenthetical (missing dai): the dai at [25,28] is read as ungrammatical text in the quote opened at [13,15], which needs its cai first",
        });
    });

    it("warns once for a failure found again in the quote around", () => {
        expect(read("a ca a mi pa ca a mi a ke").warnings).toHaveLength(1);
    });
});
