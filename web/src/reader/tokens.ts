// Tokens: what the frames read. A token is one word, classified into its family, with the
// metadata particles (DI, scoped by DU) written before it, or the end of the text.

import type { Span } from "./source.ts";
import { ReadError } from "./words.ts";
import type { Word } from "./words.ts";

// A node of the output tree, shaped as the PEG grammar shapes it.
export type Node = { [key: string]: unknown };

// A word in the tree: a classified particle `{ family, word, span }`, or a root, compound, freeform
// variable, borrowing or digit as the word reader gives it.
export type WordNode = Node & { family: string; span: Span };

export interface Metadata extends Node {
    scope?: WordNode;
    meta: WordNode;
}

export type Token =
    // `word`: the word as written, for quotes; `node`: the word classified, for the tree.
    | { kind: "word"; family: string; word: Word; node: WordNode; pre: Metadata[]; span: Span }
    | { kind: "end"; span: Span }
    // A PA resume whose verb has been read, looking for the chain step it resumes.
    | { kind: "resume"; start: WordNode; select?: unknown; verb: unknown; span: Span }
    // The content of a foreign quote, with its delimiter word when it has one.
    | { kind: "foreign"; delim?: string; content: string; span: Span }
    // A syllable of a spelling quote.
    | { kind: "syllable"; text: string; span: Span }
    // RI, erasing the chain being read, with the metadata written before it.
    | { kind: "chain-eraser"; pre: Metadata[]; span: Span };

export type WordToken = Extract<Token, { kind: "word" }>;

export function wordToken(word: Word, pre: Metadata[]): WordToken {
    const node: WordNode = word.family === "Particle"
        ? { family: particleFamily(word.word), word: word.word, span: word.span }
        : { ...word };
    return { kind: "word", family: node.family, word, node, pre, span: word.span };
}

// Where a word token starts, including the metadata written before it.
export function wordStart(token: WordToken): number {
    const [first] = token.pre;
    return first !== undefined ? (first.scope ?? first.meta).span[0] : token.span[0];
}

// A particle already read with its metadata and postfixes, offered again as a token.
export function particleToken(node: WordNode): WordToken {
    const word: Word = { family: "Particle", word: String(node.word), span: node.span };
    return { kind: "word", family: node.family, word, node, pre: [], span: node.span };
}

// Families whose particle may carry metadata written before it. NI reads it and drops it.
const TAKES_PRE = new Set(["A", "O", "NI", "BI", "BA", "BO", "BU", "SI", "ZI", "FI", "VE", "MI", "PE", "PO", "CI", "CE", "CEI", "CA", "CAI", "CO", "COI"]);

// The particle node of a token, with its metadata. Throws when the family takes none.
export function particleNode(token: WordToken): WordNode {
    if (token.pre.length === 0 || token.family === "NI") return token.node;
    if (!TAKES_PRE.has(token.family)) throw new MisplacedMetadata(token);
    return { ...token.node, pre: token.pre };
}

export class MisplacedMetadata extends ReadError {
    constructor(token: WordToken) {
        super(`Metadata (DI) cannot be attached to ${token.family}`, token.span);
    }
}

// Families whose particle may carry interjections and parentheticals written after it.
export const TAKES_POST = new Set(["A", "O", "BI", "FI", "VE", "PE", "PO"]);

// Particles whose family depends on their exact form.
const EXACT_FAMILIES: Record<string, string> = { pei: "PEI", vei: "VEI", dai: "DAI", cei: "CEI", cai: "CAI", coi: "COI" };
// Families named by consonant and first vowel.
const VOWEL_FAMILIES = "pbdcj";
// Families named by consonant alone. The VI family is named VE in the tree.
const CONSONANT_FAMILIES: Record<string, string> = { m: "MI", f: "FI", v: "VE", t: "TI", s: "SI", z: "ZI", k: "KI", g: "GI" };

export function particleFamily(word: string): string {
    const exact = EXACT_FAMILIES[word];
    if (exact !== undefined) return exact;
    const [consonant = "", vowel = ""] = word;
    if (consonant === "a") return "A";
    if (consonant === "o") return "O";
    if (consonant === "n") return "NI";
    if (VOWEL_FAMILIES.includes(consonant)) return `${consonant}${vowel}`.toUpperCase();
    const family = CONSONANT_FAMILIES[consonant];
    if (family === undefined) throw new Error(`particle with no family: ${JSON.stringify(word)}`);
    return family;
}

// An elided particle, as the tree shows it.
export function elided(family: string, word: string): ParticleLike {
    return { family, word, elided: true };
}

// A particle as written or elided.
export type ParticleLike = Node & { family: string };

// The family is part of the narrowed type, so that a false result does not rule out other words.
export function isWord<F extends string>(token: Token, ...families: F[]): token is WordToken & { family: F } {
    return token.kind === "word" && (families as string[]).includes(token.family);
}

// Families that start a verb: words that can be defined, particle verbs, quotes, enumerations,
// borrowings and numbers, and ZI modifying a verb.
const VERB_STARTS = [
    "Root", "Compound", "FFVariable", "GI", "MI", "BO", "KI", "BA",
    "CA", "CI", "CO", "COI", "CE", "PE", "Borrowing", "TI", "JU", "JO", "JA", "JE", "JI", "ZI",
] as const;

export function startsVerb(token: Token): token is WordToken & { family: (typeof VERB_STARTS)[number] } {
    return isWord(token, ...VERB_STARTS);
}
