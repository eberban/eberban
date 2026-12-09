// The word reader against the PEG grammar: on every text the PEG reads, both must cut the same
// words at the same places, and report the same morphology warnings and errors.

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import * as parser from "../grammar/eberban.peggy.js";
import { loadDictionary } from "../grammar/dictionary-file.js";
import { DIGIT_WORDS, readUnit } from "./words.ts";

const here = dirname(fileURLToPath(import.meta.url));
const corpusDir = join(here, "..", "grammar", "corpus");

// Constructs whose content is not read as words.
const RAW_KINDS = new Set(["ForeignQuote", "Foreign Quote", "Spelling Quote", "Erased Invalid"]);
// Warnings about structure rather than words.
const SYNTAX_WARNINGS = ["Non text-final CAI"];
const NATIVE_FAMILIES = new Set(["Root", "Compound", "FFVariable", "Borrowing"]);
// Fields of the word itself, without what the grammar attaches to it.
const WORD_FIELDS = ["family", "word", "symbol", "prefix", "content", "postfix", "span"];

function readAll(text) {
    const words = [];
    const warnings = [];
    for (let pos = 0; ;) {
        const result = readUnit(text, pos, true);
        if (result.kind === "pending") throw new Error(`pending on final text at ${pos}: ${text}`);
        warnings.push(...result.warnings.map(w => `${w.span[0]} ${w.message}`));
        if (result.kind === "error") return { words, warnings, error: result.message };
        if (result.unit.kind === "end") return { words, warnings };
        if (result.unit.kind === "word") words.push(result.unit.word);
        pos = result.span[1];
    }
}

// Words of a PEG tree in text order, with particles under one family as the reader gives them,
// or undefined when the tree holds text that is not read as words.
function pegWords(tree) {
    const words = [];
    let raw = false;
    const walk = node => {
        if (Array.isArray(node)) return node.forEach(walk);
        if (typeof node !== "object" || node === null) return;
        if (RAW_KINDS.has(node.kind)) raw = true;
        if (typeof node.family === "string" && Array.isArray(node.span)) words.push(normalize(node));
        for (const [key, value] of Object.entries(node)) {
            if (key !== "content" || node.family !== "Compound") walk(value);
        }
    };
    walk(tree);
    return raw ? undefined : words.sort((a, b) => a.span[0] - b.span[0]);
}

function normalize(node) {
    const copy = {};
    for (const key of WORD_FIELDS) if (node[key] !== undefined) copy[key] = node[key];
    if (!NATIVE_FAMILIES.has(copy.family) && typeof copy.word === "string") copy.family = "Particle";
    // The reader gives a digit its TI word, the PEG does not.
    if (typeof copy.symbol === "string") copy.word = DIGIT_WORDS[copy.symbol];
    return copy;
}

function pegResult(text) {
    try {
        const tree = parser.parse(text);
        const seen = new Set();
        for (const w of tree.warnings ?? []) {
            if (!SYNTAX_WARNINGS.some(s => w.message.startsWith(s))) seen.add(`${w.location.start.offset} ${w.message}`);
        }
        return { tree, warnings: [...seen] };
    } catch (e) {
        if (e instanceof Error) return { warnings: [], error: e.message };
        throw e;
    }
}

function corpusTexts() {
    return readdirSync(corpusDir).filter(f => f.endsWith(".yaml")).flatMap(file => {
        const cases = yaml.load(readFileSync(join(corpusDir, file), "utf8"));
        if (!Array.isArray(cases)) throw new Error(`${file}: expected a list of cases, got ${JSON.stringify(cases)}`);
        return cases.flatMap(c => (typeof c?.text === "string" ? [c.text] : []));
    });
}

function dictionaryTexts() {
    const texts = [];
    for (const [key, entry] of Object.entries(loadDictionary())) {
        if (key.startsWith("_")) continue;
        texts.push(`a ${key}`, `a ${key} ${key}`);
        const definition = entry?.definition;
        if (typeof definition === "string" && !definition.includes("𝜆")) texts.push(definition.replace(/\s+/g, " ").trim());
    }
    return texts;
}

function clusterTexts() {
    const consonants = "pbtdvfkgmcsjznrl".split("");
    const texts = [];
    for (const x of consonants) for (const y of consonants) {
        texts.push(`a ba${x}${y}a`, `a bja${x}${y}a`, `a ba${x}${y}a mi`, `a ba ${x}${y}a`, `a ba${x}${y}`, `a ba${x}-${y}a`, `a u ba${x}${y}a`);
        for (const z of consonants) texts.push(`a ba${x}${y}${z}a`, `a u ba${x}${y}${z}a`);
    }
    return texts;
}

// Morphology the reader refuses where the PEG reads with a warning (note 07): a hyphen inside or
// right after a compound prefix.
const REFUSED_BY_READER = /^Hyphen is not allowed (inside the EN\/ER prefix|after the e\/EN\/ER prefix) of a compound/;

function compare(text) {
    const peg = pegResult(text);
    const read = readAll(text);
    if (peg.error !== undefined) {
        // A morphology error must be the PEG's error. Letters that form no word get a message of
        // the reader's own, and a syntax error is not the word reader's concern.
        if (read.error !== undefined && !read.error.includes("is not a valid word")) expect(peg.error, "same error").toContain(read.error);
        return;
    }
    const words = pegWords(peg.tree);
    if (words === undefined) return;
    if (read.error !== undefined && REFUSED_BY_READER.test(read.error)) return;
    expect(read.error, "no error").toBeUndefined();
    expect(read.words).toEqual(words);
    // The PEG also keeps warnings from readings it tried and abandoned, so it may report more. The
    // reader places the math symbol warning on the symbol, the PEG right after the digit.
    const placed = warning => warning.includes("math symbols") ? warning.replace(/^\d+ /, "") : warning;
    for (const warning of read.warnings) expect(peg.warnings.map(placed), "PEG warning").toContain(placed(warning));
    expect(read.warnings.length > 0, "warned").toBe(peg.warnings.length > 0);
}

for (const [name, texts] of [["corpus", corpusTexts()], ["dictionary", dictionaryTexts()], ["clusters", clusterTexts()]]) {
    describe(`words as the PEG reads them: ${name}`, () => {
        for (const text of new Set(texts)) it(text, () => compare(text));
    });
}

describe("streaming", () => {
    it("waits while the last word can still grow", () => {
        expect(readUnit("a mi", 2, false).kind).toBe("pending");
        expect(readUnit("a mi ", 2, false).kind).toBe("unit");
        expect(readUnit("a mi", 2, true).kind).toBe("unit");
    });

    it("waits for a hesitation to be decided", () => {
        expect(readUnit("a mi n", 4, false).kind).toBe("pending");
    });
});
