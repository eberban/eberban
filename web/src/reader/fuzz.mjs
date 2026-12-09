// Random texts read by the PEG and the reader, with their divergences grouped by kind and a few
// examples of each. Divergences decided in divergences.js are only counted.
//
//   node src/reader/fuzz.mjs [seed] [count] [guided]
//
// `guided`: each word is a random word of a family the reader accepts next, except one in ten
// drawn from the word list, so that texts reach deeper than the first misplaced word.
//
// Run from the web/ directory.

import * as parser from "../grammar/eberban.peggy.js";
import { read, start } from "./reader.ts";
import { readUnit } from "./words.ts";
import { wordToken } from "./tokens.ts";
import { decidedDivergence } from "./divergences.js";

const words = ("a o on ni nu mi mo ke ka ki ko gi ga ba bai bo bu be bi vi ve vo fi fe fa vei pe pei pa po pi si sa se " +
    "zi za ze di du de da dai te to ta ju jo ja je ji mian bjan duna meon ubob ialis").split(" ").concat(["e mian bjan", "ca", "cai", "ci", "coi", "ce ti a cei", "co [foo bar]", "co mi[x]mi", "ce bja", "co mi[a]mo", "ra", "ri", "ra", "ri", "kecai", "bdan"]);
let seed = Number(process.argv[2] ?? 1);
const rand = n => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
const count = Number(process.argv[3] ?? 20000);
const guided = process.argv[4] === "guided";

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
// Particle forms, consonant and vowel then an optional vowel or h and vowel, so that guided texts
// use every word of a family.
const VOWELS = [..."aeiou"];
const particles = [..."bcdfgjklmnprstvz"].flatMap(c => VOWELS.flatMap(v => ["", ...VOWELS, ...VOWELS.map(w => `h${w}`)].map(end => c + v + end)));
const byFamily = {};
for (const entry of words) (byFamily[familyOf(entry)] ??= []).push(entry);
for (const form of particles) {
    const result = readUnit(form, 0, true);
    if (result.kind !== "unit" || result.unit.kind !== "word" || result.unit.word.family !== "Particle") continue;
    const pool = byFamily[familyOf(form)] ??= [];
    if (!pool.includes(form)) pool.push(form);
}

function randomText() {
    const n = 1 + rand(7);
    return Array.from({ length: n }, () => words[rand(words.length)]).join(" ");
}

// Guided texts where the reader is reading, `next()` lists nothing and the text cannot end: a
// rule broken by an earlier word is found only later.
const deadEnds = [];

function guidedText() {
    const n = 1 + rand(12);
    const parts = [];
    let state = start();
    for (let i = 0; i < n; i++) {
        const next = state.next();
        if (i > 0 && state.status.kind === "reading" && next.length === 0 && state.end().kind === "error") deadEnds.push(parts.join(" "));
        const families = next.filter(f => f in byFamily);
        const pool = rand(10) === 0 || families.length === 0 ? words : byFamily[families[rand(families.length)]];
        const word = pool[rand(pool.length)];
        state = state.feed(i === 0 ? word : ` ${word}`);
        parts.push(word);
    }
    return parts.join(" ");
}

const peg = text => {
    try { const { warnings: _, ...tree } = parser.parse(text); return { tree }; }
    catch (e) { return { error: e.message.split("\n")[0] }; }
};
let both = 0;
const kinds = {};
const examples = {};
const decided = {};
for (let i = 0; i < count; i++) {
    const text = guided ? guidedText() : randomText();
    const p = peg(text);
    const r = read(text);
    let kind;
    if (p.error !== undefined && r.kind === "error") continue;
    const reason = decidedDivergence(text, p, r);
    if (reason !== undefined) { decided[reason] = (decided[reason] ?? 0) + 1; continue; }
    if (p.error !== undefined) kind = `peg error only: ${p.error}`;
    else if (r.kind === "error") kind = `reader error only: ${r.message}`;
    else if (JSON.stringify(sortKeys(p.tree)) === JSON.stringify(sortKeys(r.tree))) { both++; continue; }
    else kind = "different trees";
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    (examples[kind] ??= []).length < 4 && examples[kind].push(text);
}
function sortKeys(x) {
    if (Array.isArray(x) && x.length === 3 && x[0] == null && x[1] == null) return sortKeys(x[2]);
    if (Array.isArray(x)) return x.map(sortKeys);
    if (typeof x !== "object" || x === null) return x;
    return Object.fromEntries(Object.keys(x).sort().map(k => [k, sortKeys(x[k])]));
}
console.log("both parsed:", both);
for (const [k, v] of Object.entries(decided).sort((a, b) => b[1] - a[1])) console.log(v, "decided:", k);
for (const [k, v] of Object.entries(kinds).sort((a, b) => b[1] - a[1])) console.log(v, k, "\n    ", examples[k].join(" | "));
if (deadEnds.length > 0) console.log(deadEnds.length, "dead ends: reading, nothing next, cannot end", "\n    ", [...new Set(deadEnds)].slice(0, 8).join(" | "));
