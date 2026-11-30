// Reading a text in pieces gives the same result as reading it whole, and states never change.

import { describe, it, expect } from "vitest";
import { read, start } from "./reader.ts";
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
});
