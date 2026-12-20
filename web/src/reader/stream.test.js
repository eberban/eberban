// Reading a text in pieces gives the same result as reading it whole, and states never change.

import { describe, it, expect } from "vitest";
import { NEXT_EXAMPLES, read, start } from "./reader.ts";
import { readUnit } from "./words.ts";
import { wordToken } from "./tokens.ts";
import { corpusTexts, dictionaryTexts, randomTexts } from "./test-texts.js";

// The state after each character of the text.
function statesByChar(text) {
    const states = [start()];
    for (const char of text) states.push(states[states.length - 1].feed(char));
    return states;
}

// Fed one character at a time, the text reads as a whole, and so does every prefix. The states
// are all built before any is ended, so a state changed by a later feed would show.
function checkPrefixes(text) {
    const states = statesByChar(text);
    let decided = 0;
    for (const state of states) {
        expect(state.decided, `decided goes back in ${JSON.stringify(state.text)}`).toBeGreaterThanOrEqual(decided);
        decided = state.decided;
        expect(state.end(), JSON.stringify(state.text)).toEqual(read(state.text));
    }
}

describe("streaming: every prefix", () => {
    for (const text of new Set([...corpusTexts(), ...randomTexts(2000)])) it(text, () => checkPrefixes(text));
});

describe("streaming: dictionary", () => {
    for (const text of new Set(dictionaryTexts())) {
        it(text, () => {
            const states = statesByChar(text);
            expect(states[states.length - 1].end()).toEqual(read(text));
        });
    }
});

describe("streaming: pending tail", () => {
    it("waits for the end of a word", () => {
        const state = start().feed("a mi");
        expect(state.pending).toBe(" mi");
        expect(state.feed(" ").pending).toBe(" ");
    });

    it("reports gibberish in the root text", () => {
        const state = start().feed("a mi dai ");
        expect(state.status).toMatchObject({ kind: "gibberish", context: "root" });
        expect(state.end().kind).toBe("error");
        // `ra` waits for the word after it, as `ra ra` is one eraser.
        expect(state.feed("ra ").status.kind).toBe("gibberish");
        expect(state.feed("ra a mi ").status.kind).toBe("reading");
    });

    it("keeps gibberish in a quote", () => {
        const state = start().feed("a mi ca mi kkk mi");
        expect(state.status).toMatchObject({ kind: "gibberish", context: "quote" });
        expect(state.end().kind).toBe("tree");
    });

    it("waits for the end of a word that is not a syllable", () => {
        checkPrefixes("a ce bdan cei");
        expect(start().feed("a ce bda").feed("n cei").end()).toEqual(read("a ce bdan cei"));
    });
});

describe("streaming: next families", () => {
    it("has examples of their own family", () => {
        for (const [family, example] of NEXT_EXAMPLES) {
            const unit = readUnit(example, 0, true);
            if (family === "RI") expect(unit).toMatchObject({ kind: "unit", unit: { kind: "chain-eraser" } });
            else expect(unit.kind === "unit" && unit.unit.kind === "word" && wordToken(unit.unit.word, []).family, example).toBe(family);
        }
    });

    it("lists what can start a text", () => {
        const next = start().next();
        expect(next).toEqual(expect.arrayContaining(["A", "Root", "MI", "PE", "CA"]));
        expect(next).not.toEqual(expect.arrayContaining(["VI"]));
        expect(next).not.toEqual(expect.arrayContaining(["CAI"]));
        expect(next).not.toEqual(expect.arrayContaining(["DAI"]));
        expect(next).not.toEqual(expect.arrayContaining(["RI"]));
    });

    it("lists verbs after PE", () => {
        const next = start().feed("a pe").next();
        expect(next).toEqual(expect.arrayContaining(["Root", "Compound", "MI"]));
        for (const family of ["A", "PEI", "VI"]) expect(next).not.toEqual(expect.arrayContaining([family]));
    });

    it("lists the closer in a quote", () => {
        expect(start().feed("a mi ca mi").next()).toEqual(expect.arrayContaining(["CAI", "Root"]));
    });

    it("lists RI and metadata where they fit", () => {
        expect(start().feed("a mi").next()).toEqual(expect.arrayContaining(["RI", "DI", "DU"]));
        expect(start().feed("a").next()).not.toEqual(expect.arrayContaining(["RI"]));
    });

    it("names what spelling and foreign quotes read", () => {
        // CEI only after a syllable: a spelling quote needs at least one unit.
        expect(start().feed("a mi ce").next()).toEqual(["syllable"]);
        expect(start().feed("a mi ce ti").next()).toEqual(["syllable", "CEI"]);
        expect(start().feed("a mi co").next()).toEqual(["raw text"]);
        expect(start().feed("a mi co [foo").next()).toEqual(["raw text"]);
        expect(start().feed("a mi co [foo]").next()).toEqual(expect.arrayContaining(["A", "VI"]));
    });

    it("lists only what ends gibberish", () => {
        expect(start().feed("a mi dai ").next()).toEqual(["RA"]);
        expect(start().feed("a mi dai").next()).toEqual(["RA"]);
        expect(start().feed("a mi ca mi kkk ").next()).toEqual(["RA", "CAI"]);
    });

    it("lists only what ends gibberish in a spelling or foreign quote", () => {
        expect(start().feed("a mi ce kkk").next()).toEqual(["RA"]);
        expect(start().feed("a mi da ce bdan").next()).toEqual(["RA", "DAI"]);
        expect(start().feed("a co bad").next()).toEqual(["RA"]);
        expect(start().feed("a mi ca co bad").next()).toEqual(["RA", "CAI"]);
    });

    it("lists DI after DU", () => {
        expect(start().feed("a mi du").next()).toEqual(["DI"]);
    });

    // Reading: either a word can follow, or the text may end here.
    it("fails at the word that breaks a rule, not one word later", () => {
        for (const text of ["a pe mian bu pei", "a pe bu bi pei", "a mi ja to jo", "a mi ja", "a mi jo ji", "a mi to jo jo", "a to ju to ju"]) {
            const state = start().feed(`${text} `);
            expect(state.status.kind, text).toBe("gibberish");
        }
        expect(start().feed("a mi ja to").next()).toEqual(["RA"]);
        // Metadata is refused by the word after it, with the error on the metadata; a digit is
        // decided at its last character.
        expect(start().feed("a johu di ").status.kind).toBe("reading");
        expect(read("a mi di 3")).toMatchObject({ kind: "error", message: "TI cannot carry this metadata (DI) here", span: [5, 7] });
        expect(start().feed("a mi di 3 ").status.kind).toBe("gibberish");
        expect(start().feed("a mi 3 ").decided).toBe(6);
        expect(start().feed("a 4").decided).toBe(3);
        expect(start().feed("a mi du ").status.kind).toBe("reading");
        expect(read("a mi du di mo").kind).toBe("tree");
        for (const text of ["a mo du", "a mo du du", "a mo du du di mo", "a mo du ri"]) {
            expect(read(text), text).toMatchObject({ kind: "error", message: "DU must be followed by DI", span: [5, 7] });
        }
        // PA is placed once its verb is read, before the postfixes of the verb.
        expect(start().feed("a mi pa mo de ").status.kind).toBe("gibberish");
        expect(read("a mi pa mo de mi")).toMatchObject({ kind: "error", message: expect.stringMatching(/^Failed to resume binding/), span: [5, 7] });
        expect(read("a mi pa mi de ke mo").kind).toBe("tree");
        // A verb nothing can extend is read at its last word; a definable word may still take PI.
        expect(start().feed("a mi pa ke ").status.kind).toBe("gibberish");
        expect(start().feed("a mi pa ca a mo cai ").status.kind).toBe("gibberish");
        expect(start().feed("a mi pa mo ").next()).toEqual(["PI"]);
    });

    it("refuses texts past its limits with an error, never throwing", () => {
        const error = text => {
            const result = read(text);
            return result.kind === "error" ? result.message : undefined;
        };
        expect(error(`a ${"mian ".repeat(1001)}`)).toMatch("Sentence too deeply nested");
        expect(read(`a ${"mian ".repeat(990)}`).kind).toBe("tree");
        expect(error(`a mian ${"vi mian ".repeat(1001)}`)).toMatch("Sentence too deeply nested");
        // Frames and chain steps count together.
        expect(error(`a ${`${"mian ".repeat(300)}pe `.repeat(4)}mian`)).toMatch("Sentence too deeply nested");
        expect(read(`a mi${" pa mi".repeat(3000)}`).kind).toBe("tree");
        expect(error(`a mi${" mo pa mi".repeat(1001)}`)).toBeUndefined();
        expect(read(`a ${"e mian ".repeat(100)}bjan`).kind).toBe("tree");
        expect(error(`a ${"e mian ".repeat(101)}bjan`)).toMatch("Compound too deeply nested");
        expect(error(`a ${"er mian ".repeat(200)}bjan`)).toMatch("Compound too deeply nested");
        expect(read(`a er ${"mian ".repeat(60)}e`).kind).toBe("tree");
        expect(error(`a u${"ba".repeat(100)} mo`)).toMatch("Word too long");
        expect(read(`a ${"mian".repeat(60)}`).kind).toBe("tree");
        expect(start().feed(`a ${"mian ".repeat(1001)}`).next()).toEqual(["RA"]);
    });

    it("decides a word limit at every split of the text", () => {
        const json = r => JSON.stringify(r.kind === "error" ? { message: r.message, span: r.span } : r.tree);
        for (const text of [`a ${"3".repeat(201)}`, `a ${"mi".repeat(101)} mo`, `a u${"ba".repeat(100)} mo`]) {
            const whole = json(read(text));
            for (let i = 1; i < text.length; i++) expect(json(start().feed(text.slice(0, i)).feed(text.slice(i)).end())).toBe(whole);
        }
    });

    it("places the math symbol warning on the symbol", () => {
        const result = read("a mi 3 + 4");
        expect(result.warnings.filter(w => w.message.includes("math symbols")).map(w => w.span)).toEqual([[7, 8]]);
        expect(start().feed("a mi jo to ja to").next()).toEqual(expect.arrayContaining(["TI", "JE", "JI"]));
    });

    it("keeps the warnings of the delimiter words of a foreign quote", () => {
        expect(read("a co -ki[z]-ki").warnings.map(w => w.span)).toEqual([[5, 6], [11, 12]]);
    });
});
