// Quotes, all used as verbs:
// - grammatical quote: CA, a nested text, then CAI, which may be elided;
// - single word quote: CI, then one word;
// - foreign quote: CO, then raw content between brackets (see modes.ts); COI alone is elided;
// - spelling quote: CE, syllables, then CEI.

import { Frame, fail, refuse } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { TextFrame } from "./text.ts";
import { elided, isWord, particleNode } from "../tokens.ts";
import type { Node, Token, WordNode, WordToken } from "../tokens.ts";

const ELIDED_CAI_WARNING = "Non text-final CAI is discouraged to be elided when quote contains multiple sentences "
    + "as the scope of the scope can easily get confusing.";

// Particles that end a quoted text when CAI is elided: they continue a construct the quote is in.
const ELIDES_CAI = ["FI", "VEI", "PEI", "BU", "PA", "DAI"];

// The frame reading the quote this token starts, if it starts one.
export function quoteFrame(token: WordToken): Reading | undefined {
    if (isWord(token, "CA")) return new GrammaticalQuoteFrame();
    if (isWord(token, "CI")) return new SingleWordQuoteFrame();
    if (isWord(token, "CO")) return new ForeignQuoteFrame();
    if (isWord(token, "CE")) return new SpellingQuoteFrame();
    return undefined;
}

export function elidedForeignQuote(token: WordToken): Node {
    return { kind: "Foreign Quote", particle: particleNode(token) };
}

export class GrammaticalQuoteFrame extends Frame<GrammaticalQuoteFrame> {
    readonly start?: WordNode;
    readonly text?: Node;
    readonly end?: WordNode;

    accept(token: Token): Step {
        if (this.start === undefined) return isWord(token, "CA") ? this.consumeThenPush(new TextFrame("quote"), { start: particleNode(token) }) : refuse();
        if (this.text === undefined) return fail("quote read without its text", token.span);
        if (this.end !== undefined) return refuse();
        if (isWord(token, "CAI")) return this.consume({ end: particleNode(token) });

        // CAI is elided, with the same rules whether the quoted text is empty or not. A quote at
        // the very end of the text that read nothing is an empty text.
        if (token.kind === "end") return refuse(undefined, isEmptyText(this.text) ? this.with({ text: {} }) : undefined);
        if (token.kind !== "word" || !ELIDES_CAI.includes(token.family)) {
            const name = token.kind === "word" ? token.family : token.kind === "chain-eraser" ? "RI" : token.kind;
            const after = isEmptyText(this.text) ? "start a quoted text" : "follow a sentence";
            return fail(`${name} cannot ${after}; close the quote with CAI before it`, token.span);
        }
        const warnings = hasSeveralSentences(this.text) ? [{ message: ELIDED_CAI_WARNING, span: token.span }] : undefined;
        return refuse(undefined, undefined, warnings);
    }

    childDone(text: Node): Reading {
        return this.with({ text });
    }

    close(): Node {
        return { kind: "GrammaticalQuote", start: this.start, text: this.text, end: this.end ?? elided("CAI", "cai") };
    }
}

function isEmptyText(text: Node): boolean {
    return text.flags === undefined && text.paragraphs === null;
}

// Several paragraphs, or several sentences not erased.
function hasSeveralSentences(text: Node): boolean {
    if (!Array.isArray(text.paragraphs)) return false;
    if (text.paragraphs.length > 1) return true;
    const [paragraph] = text.paragraphs;
    const sentences: unknown[] = Array.isArray(paragraph?.sentences) ? paragraph.sentences : [];
    return sentences.filter(s => typeof s === "object" && s !== null && !("eraser" in s)).length > 1;
}

// The quoted word: a native word, a compound or a borrowing.
const QUOTABLE = ["Particle", "Root", "Compound", "Borrowing"];

export class SingleWordQuoteFrame extends Frame<SingleWordQuoteFrame> {
    readonly start?: WordNode;
    readonly word?: unknown;

    accept(token: Token): Step {
        if (this.start === undefined) return isWord(token, "CI") ? this.consume({ start: particleNode(token), mode: "quoted" }) : refuse();
        if (this.word !== undefined) return refuse();
        if (token.kind !== "word" || !QUOTABLE.includes(token.word.family)) {
            return fail("CI must be followed by a native word, a compound or a borrowing", token.span);
        }
        return this.consume({ word: token.word, mode: "normal" });
    }

    close(): Node {
        if (this.word === undefined) return fail("CI must be followed by a native word, a compound or a borrowing", this.at);
        return { kind: "SingleWordQuote", start: this.start, word: this.word };
    }
}

export class ForeignQuoteFrame extends Frame<ForeignQuoteFrame> {
    readonly start?: WordNode;
    readonly content?: Extract<Token, { kind: "foreign" }>;

    accept(token: Token): Step {
        if (this.start === undefined) {
            return isWord(token, "CO") ? this.consume({ start: particleNode(token), mode: "foreign" }) : refuse();
        }
        if (this.content === undefined && token.kind === "foreign") return this.consume({ content: token, mode: "normal" });
        return refuse();
    }

    close(): Node {
        if (this.content === undefined) return fail("Unclosed foreign quote (missing ])", this.at);
        const { delim, content } = this.content;
        if (delim !== undefined) return { kind: "ForeignQuote", start: this.start, delim, content };
        return { kind: "ForeignQuote", start: this.start, content };
    }
}

export class SpellingQuoteFrame extends Frame<SpellingQuoteFrame> {
    readonly starter?: WordNode;
    readonly items: string[] = [];
    readonly end?: WordNode;

    accept(token: Token): Step {
        if (this.starter === undefined) {
            return isWord(token, "CE") ? this.consume({ starter: particleNode(token), mode: "spelling" }) : refuse();
        }
        if (this.end !== undefined) return refuse();
        if (token.kind === "syllable") return this.consume({ items: [...this.items, token.text] });
        if (isWord(token, "CEI")) {
            if (this.items.length === 0) return fail("A spelling quote needs at least one unit", token.span);
            return this.consume({ end: particleNode(token), mode: "normal" });
        }
        return fail("Unclosed spelling quote (missing cei)", token.span);
    }

    close(): Node {
        if (this.end === undefined) return fail("Unclosed spelling quote (missing cei)", this.at);
        return { kind: "Spelling Quote", starter: this.starter, items: this.items, end: this.end };
    }
}
