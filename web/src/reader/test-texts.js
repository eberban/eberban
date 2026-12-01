// Texts the reader tests run on: the grammar corpus, the dictionary, and random particle sequences.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { loadDictionary } from "../grammar/dictionary-file.js";

const here = dirname(fileURLToPath(import.meta.url));
const corpusDir = join(here, "..", "grammar", "corpus");

export function corpusTexts() {
    return readdirSync(corpusDir).filter(f => f.endsWith(".yaml")).flatMap(file => {
        const cases = yaml.load(readFileSync(join(corpusDir, file), "utf8"));
        if (!Array.isArray(cases)) throw new Error(`${file}: expected a list of cases, got ${JSON.stringify(cases)}`);
        return cases.flatMap(c => (typeof c?.text === "string" ? [c.text] : []));
    });
}

export function dictionaryTexts() {
    const texts = [];
    for (const [key, entry] of Object.entries(loadDictionary())) {
        if (key.startsWith("_")) continue;
        texts.push(`a ${key}`);
        const definition = entry?.definition;
        if (typeof definition === "string" && !definition.includes("𝜆")) texts.push(definition.replace(/\s+/g, " ").trim());
    }
    return texts;
}

// Random sequences of particles and a few words, from a fixed seed.
export function randomTexts(count) {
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
