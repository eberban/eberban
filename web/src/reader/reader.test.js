// The reader against the PEG grammar: on every text, both must build the same tree, or both fail.

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import * as parser from "../grammar/eberban.peggy.js";
import { loadDictionary } from "../grammar/dictionary-file.js";
import { read } from "./reader.ts";

const here = dirname(fileURLToPath(import.meta.url));
const corpusDir = join(here, "..", "grammar", "corpus");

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
        texts.push(`a ${key}`);
        const definition = entry?.definition;
        if (typeof definition === "string" && !definition.includes("𝜆")) texts.push(definition.replace(/\s+/g, " ").trim());
    }
    return texts;
}

function compare(text) {
    const peg = pegResult(text);
    const result = read(text);
    if (peg.error !== undefined) {
        // Quotes and parentheticals keep the text they cannot read, where the PEG fails.
        if (result.kind === "tree" && hasGibberish(result.tree)) return;
        expect(result.kind, `PEG fails with: ${peg.error}`).toBe("error");
        return;
    }
    expect(result.kind === "error" ? result.message : undefined, "no error").toBeUndefined();
    expect(result.tree).toEqual(peg.tree);
    expect(syntaxWarnings(result.warnings)).toEqual(peg.warnings);
}

// Random sequences of particles and a few words, from a fixed seed.
function randomTexts(count) {
    const words = ("a o on ni nu mi mo ke ka ki ko gi ga ba bai bo bu be bi vi ve vo fi fe fa vei pe pei pa po pi " +
        "si sa se zi za ze di du de da dai te to ta ju jo ja je ji mian bjan duna meon ubob ialis").split(" ").concat(["e mian bjan", "ca", "cai", "ci", "coi", "ce ti a cei", "co [foo bar]", "co mi[x]mi"]);
    // mulberry32
    let seed = 1;
    const random = n => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) % n;
    };
    return Array.from({ length: count }, () => Array.from({ length: 1 + random(7) }, () => words[random(words.length)]).join(" "));
}

for (const [name, texts] of [["corpus", corpusTexts()], ["dictionary", dictionaryTexts()], ["random", randomTexts(5000)]]) {
    describe(`trees as the PEG builds them: ${name}`, () => {
        for (const text of new Set(texts)) it(text, () => compare(text));
    });
}
