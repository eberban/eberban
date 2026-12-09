// Tokens: what the frames read. A token is one word, classified into its family, with the
// metadata particles (DI, scoped by DU) written before it, or the end of the text.

import type { Span } from "./source.ts";
import { ReadError } from "./words.ts";
import type { Word } from "./words.ts";
import { defined, missing } from "./util.ts";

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
    return defined(first) ? (first.scope ?? first.meta).span[0] : token.span[0];
}

// Where a token starts, including the metadata written before a word.
export function tokenStart(token: Token): number {
    return token.kind === "word" ? wordStart(token) : token.span[0];
}

// A text node with no flags and no paragraph.
export function isEmptyText(text: Node): boolean {
    return missing(text.flags) && text.paragraphs === null;
}

// The node with `post` added to its postfixes.
export function withPost<T extends Node>(node: T, post: Node): T {
    const before = Array.isArray(node.post) ? node.post : [];
    return { ...node, post: [...before, post] };
}

// A particle already read with its metadata and postfixes, offered again as a token.
export function particleToken(node: WordNode): WordToken {
    const word: Word = { family: "Particle", word: String(node.word), span: node.span };
    return { kind: "word", family: node.family, word, node, pre: [], span: node.span };
}

// Families whose particle may carry metadata written before it.
const TAKES_PRE = new Set(["A", "O", "NI", "BI", "BA", "BO", "BU", "SI", "ZI", "FI", "VI", "MI", "PE", "PO", "CI", "CE", "CEI", "CA", "CAI", "CO", "COI"]);

// The particle node of a token, with its metadata. Throws when the family takes none.
export function particleNode(token: WordToken): WordNode {
    if (token.pre.length === 0) return token.node;
    if (!TAKES_PRE.has(token.family)) throw new MisplacedMetadata(token);
    return { ...token.node, pre: token.pre };
}

// Refused by the word after it: the error is on the metadata.
export class MisplacedMetadata extends ReadError {
    constructor(token: WordToken) {
        super(`${token.family} cannot carry this metadata (DI) here`, metadataSpan(token.pre) ?? token.span);
    }
}

// From the first metadata particle to the last one.
export function metadataSpan(pre: Metadata[]): Span | undefined {
    const [first] = pre;
    const end = pre[pre.length - 1]?.meta.span[1];
    if (missing(first) || missing(end)) return undefined;
    return [(first.scope ?? first.meta).span[0], end];
}

// Families whose particle may carry interjections and parentheticals written after it.
export const TAKES_POST = new Set(["A", "O", "BI", "FI", "VI", "PE", "PO"]);

// Particles whose family depends on their exact form.
const EXACT_FAMILIES: Record<string, string> = { pei: "PEI", vei: "VEI", dai: "DAI", cei: "CEI", cai: "CAI", coi: "COI" };
// Families named by consonant and first vowel.
const VOWEL_FAMILIES = "pbdcj";
// Families named by consonant alone.
const CONSONANT_FAMILIES: Record<string, string> = { m: "MI", f: "FI", v: "VI", t: "TI", s: "SI", z: "ZI", k: "KI", g: "GI" };

export function particleFamily(word: string): string {
    const exact = EXACT_FAMILIES[word];
    if (defined(exact)) return exact;
    const [consonant = "", vowel = ""] = word;
    if (consonant === "a") return "A";
    if (consonant === "o") return "O";
    if (consonant === "n") return "NI";
    if (VOWEL_FAMILIES.includes(consonant)) return `${consonant}${vowel}`.toUpperCase();
    const family = CONSONANT_FAMILIES[consonant];
    if (missing(family)) throw new Error(`particle with no family: ${JSON.stringify(word)}`);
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

// Words that can be defined: roots, compounds, freeform variables and GI.
const DEFINABLE = ["Root", "Compound", "FFVariable", "GI"] as const;

export function isDefinable(token: Token): token is WordToken & { family: (typeof DEFINABLE)[number] } {
    return isWord(token, ...DEFINABLE);
}
