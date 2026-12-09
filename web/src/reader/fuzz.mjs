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
import { read } from "./reader.ts";
import { decidedDivergence } from "./divergences.js";
import { FUZZ_WORDS, guidedText, seededRandom } from "./test-texts.js";

const rand = seededRandom(Number(process.argv[2] ?? 1));
const count = Number(process.argv[3] ?? 20000);
const guided = process.argv[4] === "guided";

function randomText() {
    const n = 1 + rand(7);
    return Array.from({ length: n }, () => FUZZ_WORDS[rand(FUZZ_WORDS.length)]).join(" ");
}

// Guided texts where the reader is reading, `next()` lists nothing and the text cannot end: a
// rule broken by an earlier word is found only later.
const deadEnds = [];

const peg = text => {
    try { const { warnings: _, ...tree } = parser.parse(text); return { tree }; }
    catch (e) { return { error: e.message.split("\n")[0] }; }
};
let both = 0;
const kinds = {};
const examples = {};
const decided = {};
for (let i = 0; i < count; i++) {
    const text = guided ? guidedText(rand, readSoFar => deadEnds.push(readSoFar)) : randomText();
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
