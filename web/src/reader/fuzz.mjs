// Random texts read by the PEG and the reader, with their divergences grouped by kind and a few
// examples of each. Divergences decided in divergences.js are only counted.
//
//   node src/reader/fuzz.mjs [seed] [count]
//
// Run from the web/ directory.

import * as parser from "../grammar/eberban.peggy.js";
import { read } from "./reader.ts";
import { decidedDivergence } from "./divergences.js";

const words = ("a o on ni nu mi mo ke ka ki ko gi ga ba bai bo bu be bi vi ve vo fi fe fa vei pe pei pa po pi si sa se " +
    "zi za ze di du de da dai te to ta ju jo ja je ji mian bjan duna meon ubob ialis").split(" ").concat(["e mian bjan", "ca", "cai", "ci", "coi", "ce ti a cei", "co [foo bar]", "co mi[x]mi", "ce bja", "co mi[a]mo", "ra", "ri", "ra", "ri", "kecai", "bdan"]);
let seed = Number(process.argv[2] ?? 1);
const rand = n => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
const count = Number(process.argv[3] ?? 20000);

const peg = text => {
    try { const { warnings: _, ...tree } = parser.parse(text); return { tree }; }
    catch (e) { return { error: e.message.split("\n")[0] }; }
};
let both = 0;
const kinds = {};
const examples = {};
const decided = {};
for (let i = 0; i < count; i++) {
    const n = 1 + rand(7);
    const text = Array.from({ length: n }, () => words[rand(words.length)]).join(" ");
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
