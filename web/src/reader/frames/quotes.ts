// Quotes, all used as verbs:
// - grammatical quote: CA, a nested text, then CAI, which may be elided;
// - single word quote: CI, then one word;
// - foreign quote: CO, then raw content between brackets (see modes.ts); COI alone is elided;
// - spelling quote: CE, syllables, then CEI.

import { Frame, fail, refuse, defined, missing } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { TextFrame } from "./text.ts";
import { elided, isEmptyText, isWord, particleNode } from "../tokens.ts";
import type { Node, Token, WordNode, WordToken } from "../tokens.ts";

const ELIDED_CAI_WARNING = "Non text-final CAI is discouraged to be elided when quote contains multiple sentences "
    + "as the scope of the scope can easily get confusing.";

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
        if (missing(this.start)) {
            if (!isWord(token, "CA")) return refuse();
            return this.consumeThenPush(new TextFrame("quote"), { start: particleNode(token) });
        }
        if (missing(this.text)) return fail("quote read without its text", token.span);
        if (defined(this.end)) return refuse();
        if (isWord(token, "CAI")) return this.consume({ end: particleNode(token) });

        // CAI is elided: the quoted text gives back only the end of the text and, when it read
        // something, the tokens in ELIDES_CAI. An empty quote is written `ca cai`.
        if (token.kind === "end") {
            if (isEmptyText(this.text)) return fail("Unclosed quote (missing cai)", this.start.span);
            return refuse();
        }
        if (!hasSeveralSentences(this.text)) return refuse();
        return refuse(undefined, undefined, [{ message: ELIDED_CAI_WARNING, span: token.span }]);
    }

    childDone(text: Node): Reading {
        return this.with({ text });
    }

    settle(): Step | undefined {
        return defined(this.end) ? refuse() : undefined;
    }

    elidesOnClose(): boolean {
        return missing(this.end);
    }

    close(): Node {
        return { kind: "GrammaticalQuote", start: this.start, text: this.text, end: this.end ?? elided("CAI", "cai") };
    }
}

// Several paragraphs, or several sentences not erased.
function hasSeveralSentences(text: Node): boolean {
    if (!Array.isArray(text.paragraphs)) return false;
    if (text.paragraphs.length > 1) return true;
    const [paragraph] = text.paragraphs;
    const sentences: unknown[] = Array.isArray(paragraph?.sentences) ? paragraph.sentences : [];
    const kept = sentences.filter(s => typeof s === "object" && s !== null && !("eraser" in s));
    return kept.length > 1;
}

// The quoted word: a native word, a compound or a borrowing.
const QUOTABLE = ["Particle", "Root", "Compound", "Borrowing"];

export class SingleWordQuoteFrame extends Frame<SingleWordQuoteFrame> {
    readonly start?: WordNode;
    readonly word?: unknown;

    accept(token: Token): Step {
        if (missing(this.start)) {
            if (!isWord(token, "CI")) return refuse();
            return this.consume({ start: particleNode(token), mode: "quoted" });
        }
        if (defined(this.word)) return refuse();
        const quotable = token.kind === "word" && QUOTABLE.includes(token.word.family);
        if (!quotable) return fail("CI must be followed by a native word, a compound or a borrowing", token.span);
        return this.consume({ word: token.word, mode: "normal" });
    }

    settle(): Step | undefined {
        return defined(this.word) ? refuse() : undefined;
    }

    close(): Node {
        if (missing(this.word)) return fail("CI must be followed by a native word, a compound or a borrowing", this.at);
        return { kind: "SingleWordQuote", start: this.start, word: this.word };
    }
}

export class ForeignQuoteFrame extends Frame<ForeignQuoteFrame> {
    readonly start?: WordNode;
    readonly content?: Extract<Token, { kind: "foreign" }>;

    accept(token: Token): Step {
        if (missing(this.start)) {
            if (!isWord(token, "CO")) return refuse();
            return this.consume({ start: particleNode(token), mode: "foreign" });
        }
        if (missing(this.content) && token.kind === "foreign") return this.consume({ content: token, mode: "normal" });
        return refuse();
    }

    settle(): Step | undefined {
        return defined(this.content) ? refuse() : undefined;
    }

    close(): Node {
        if (missing(this.content)) return fail("Unclosed foreign quote (missing ])", this.at);
        const { delim, content } = this.content;
        if (defined(delim)) return { kind: "ForeignQuote", start: this.start, delim, content };
        return { kind: "ForeignQuote", start: this.start, content };
    }
}

export class SpellingQuoteFrame extends Frame<SpellingQuoteFrame> {
    readonly starter?: WordNode;
    readonly items: string[] = [];
    readonly end?: WordNode;

    accept(token: Token): Step {
        if (missing(this.starter)) {
            if (!isWord(token, "CE")) return refuse();
            return this.consume({ starter: particleNode(token), mode: "spelling" });
        }
        if (defined(this.end)) return refuse();
        if (token.kind === "syllable") return this.consume({ items: [...this.items, token.text] });
        if (isWord(token, "CEI")) {
            if (this.items.length === 0) return fail("A spelling quote needs at least one unit", token.span);
            return this.consume({ end: particleNode(token), mode: "normal" });
        }
        return fail("Unclosed spelling quote (missing cei)", token.span);
    }

    settle(): Step | undefined {
        return defined(this.end) ? refuse() : undefined;
    }

    close(): Node {
        if (missing(this.end)) return fail("Unclosed spelling quote (missing cei)", this.at);
        return { kind: "Spelling Quote", starter: this.starter, items: this.items, end: this.end };
    }
}
