// Texts the reader tests run on: the grammar corpus, the dictionary, random particle sequences, and
// guided texts as the fuzz draws them.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { loadDictionary } from "../grammar/dictionary-file.js";
import { start } from "./reader.ts";
import { readUnit } from "./words.ts";
import { wordToken } from "./tokens.ts";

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

// A function giving a random integer below `n`, from a fixed seed (mulberry32).
export function seededRandom(seed) {
    let state = seed;
    return n => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) % n;
    };
}

// Random sequences of particles and a few words, from a fixed seed.
export function randomTexts(count) {
    const words = ("a o on ni nu mi mo ke ka ki ko gi ga ba bai bo bu be bi vi ve vo fi fe fa vei pe pei pa po pi " +
        "si sa se zi za ze di du de da dai te to ta ju jo ja je ji mian bjan duna meon ubob ialis").split(" ").concat(["e mian bjan", "ca", "cai", "ci", "coi", "ce ti a cei", "co [foo bar]", "co mi[x]mi"]);
    const random = seededRandom(1);
    return Array.from({ length: count }, () => Array.from({ length: 1 + random(7) }, () => words[random(words.length)]).join(" "));
}

// The fuzz word list, invalid words included for gibberish.
export const FUZZ_WORDS = ("a o on ni nu mi mo ke ka ki ko gi ga ba bai bo bu be bi vi ve vo fi fe fa vei pe pei pa po pi si sa se " +
    "zi za ze di du de da dai te to ta ju jo ja je ji mian bjan duna meon ubob ialis").split(" ").concat(["e mian bjan", "ca", "cai", "ci", "coi", "ce ti a cei", "co [foo bar]", "co mi[x]mi", "ce bja", "co mi[a]mo", "ra", "ri", "ra", "ri", "kecai", "bdan"]);

// The family of the first unit of a word list entry, as `next()` names it. Invalid words, kept
// in the list for gibberish, have none.
function familyOf(entry) {
    const result = readUnit(entry, 0, true);
    if (result.kind === "error") return "invalid";
    if (result.kind !== "unit") throw new Error(`fuzz word ${JSON.stringify(entry)}: ${result.kind}`);
    const { unit } = result;
    if (unit.kind === "sentence-eraser") return "RA";
    if (unit.kind === "chain-eraser") return "RI";
    if (unit.kind !== "word") throw new Error(`fuzz word ${JSON.stringify(entry)}: ${unit.kind}`);
    return wordToken(unit.word, []).family;
}

// Whether a drawn word is a DI or DU particle.
function isMetadata(entry) {
    const result = readUnit(entry, 0, true);
    return result.kind === "unit" && result.unit.kind === "word" && ["DI", "DU"].includes(wordToken(result.unit.word, []).family);
}

// Whether the words drawn end with PA, SI, ZI or metadata words, then CI: the verb of a resume.
function resumeQuotes(parts) {
    if (wordFamily(parts[parts.length - 1]) !== "CI") return false;
    const before = parts.slice(0, -1).map(wordFamily).reverse().find(f => !["SI", "ZI", "DI", "DU"].includes(f ?? ""));
    return before === "PA";
}

// The family of a drawn word, undefined for syllables, raw text and erasers.
function wordFamily(entry) {
    const result = readUnit(entry, 0, true);
    return result.kind === "unit" && result.unit.kind === "word" ? wordToken(result.unit.word, []).family : undefined;
}

let pools;

// The fuzz words and every particle form, consonant and vowel then an optional vowel or h and
// vowel, by family, so that guided texts use every word of a family.
function wordsByFamily() {
    if (pools !== undefined) return pools;
    const vowels = [..."aeiou"];
    const particles = [..."bcdfgjklmnprstvz"].flatMap(c => vowels.flatMap(v => ["", ...vowels, ...vowels.map(w => `h${w}`)].map(end => c + v + end)));
    // Inside a spelling quote and a foreign quote, `next()` lists `syllable` and `raw text`.
    pools = {
        syllable: ["a", "ui", "ti", "ke", "bja", "spe", "ra"],
        "raw text": ["[foo bar]", "[x]", "mi[x]mi", "[ ra ]", "bar[a ] b ]bar"],
    };
    for (const entry of FUZZ_WORDS) (pools[familyOf(entry)] ??= []).push(entry);
    for (const form of particles) {
        const result = readUnit(form, 0, true);
        if (result.kind !== "unit" || result.unit.kind !== "word" || result.unit.word.family !== "Particle") continue;
        const pool = pools[familyOf(form)] ??= [];
        if (!pool.includes(form)) pool.push(form);
    }
    return pools;
}

// A text where each word is a random word of a family the reader accepts next, except one in ten
// drawn from the word list, so that texts reach deeper than the first misplaced word.
// `onDeadEnd` gets the text read so far where the reader is reading, `next()` lists nothing and
// the text cannot end, metadata aside: the word after it refuses it. A PA verb waiting for the
// word quoted by CI aside too: its verb is read only with that word.
export function guidedText(random, onDeadEnd = () => {}) {
    const byFamily = wordsByFamily();
    const n = 1 + random(12);
    const parts = [];
    let state = start();
    for (let i = 0; i < n; i++) {
        const next = state.next();
        const waits = parts.length > 0 && (isMetadata(parts[parts.length - 1]) || resumeQuotes(parts));
        if (i > 0 && !waits && state.status.kind === "reading" && next.length === 0 && state.end().kind === "error") onDeadEnd(parts.join(" "));
        const families = next.filter(f => f in byFamily);
        const pool = random(10) === 0 || families.length === 0 ? FUZZ_WORDS : byFamily[families[random(families.length)]];
        const word = pool[random(pool.length)];
        state = state.feed(i === 0 ? word : ` ${word}`);
        parts.push(word);
    }
    return parts.join(" ");
}

// Guided texts from a fixed seed.
export function guidedTexts(count) {
    const random = seededRandom(1);
    return Array.from({ length: count }, () => guidedText(random));
}
