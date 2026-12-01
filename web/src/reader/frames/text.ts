// Texts and sentences.
//
// A text is language flags (DO), then paragraphs. A paragraph is an optional PO, then sentences.
// Each sentence starts with A, O or NI; the first sentence of a paragraph may elide its A.
//
// Sentences:
// - A: a definition;
// - O: a definable word, then its definition;
// - NI: a definable word.

import { Frame, fail, refuse, last } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { DefinitionFrame, definitionNode, startsDefinition } from "./definition.ts";
import { postfixFrame } from "./free.ts";
import { DefinableFrame } from "./verb.ts";
import { elided, isWord, particleNode, wordStart } from "../tokens.ts";
import type { Node, ParticleLike, Token, WordNode } from "../tokens.ts";

interface Paragraph {
    starter?: WordNode;
    sentences: Node[];
}

export type TextContext = "root" | "parenthetical" | "quote";

// Where the sentence being read starts, to erase it or report it as gibberish. `restStart` is
// after its starter, when written.
export interface OpenSentence {
    start: number;
    starter: Node | null;
    restStart: number;
}

// Particles that end a quoted text when CAI is elided: they continue a construct the quote is in.
// A PA resume elides it too.
export const ELIDES_CAI = ["FI", "VEI", "PEI", "BU", "PA", "DAI"];

const ERASED_NEEDS_STARTER ="After erasing a sentence with RA, the following sentence starter cannot be elided (prefix the sentence with A/O/NI)";

export class TextFrame extends Frame<TextFrame> {
    readonly context: TextContext;
    readonly flags: WordNode[] = [];
    readonly paragraphs: Paragraph[] = [];
    readonly awaiting?: "sentence" | "post";
    readonly open?: OpenSentence;
    // After a sentence erased with RA, the next sentence must have its starter written.
    readonly afterErasure: boolean = false;

    constructor(context: TextContext) {
        super();
        this.context = context;
    }

    accept(token: Token): Step {
        const paragraph = last(this.paragraphs);
        if (this.afterErasure && startsDefinition(token)) return fail(ERASED_NEEDS_STARTER, token.span);
        if (paragraph === undefined && isWord(token, "DO")) return this.consume({ flags: [...this.flags, particleNode(token)] });

        if (isWord(token, "PO")) {
            if (paragraph !== undefined && paragraph.sentences.length === 0) return fail("A paragraph must contain at least one sentence", token.span);
            return this.consume({ paragraphs: [...this.paragraphs, { starter: particleNode(token), sentences: [] }], afterErasure: false });
        }
        if (paragraph?.starter !== undefined && paragraph.sentences.length === 0) {
            const postfix = postfixFrame(token);
            if (postfix !== undefined) return this.push(postfix, { awaiting: "post" });
        }

        const opensParagraph = paragraph === undefined || paragraph.sentences.length === 0;
        if (isWord(token, "A", "O", "NI") || (opensParagraph && startsDefinition(token))) {
            const start = token.kind === "word" ? wordStart(token) : token.span[0];
            const open = isWord(token, "A", "O", "NI")
                ? { start, starter: particleNode(token), restStart: token.span[1] }
                : { start, starter: null, restStart: start };
            return this.push(new SentenceFrame(), { awaiting: "sentence", open, afterErasure: false });
        }
        return this.context === "root" ? refuse() : this.leaving(token);
    }

    // A quote or parenthetical text gives back only the tokens that can close it. Any other token
    // fails inside the text, which keeps it as gibberish. A quoted text that read nothing cannot
    // elide CAI: an empty quote is written `ca cai`.
    private leaving(token: Token): Step {
        if (token.kind === "end" || isWord(token, this.context === "quote" ? "CAI" : "DAI")) return refuse();
        const empty = this.flags.length === 0 && this.paragraphs.length === 0;
        if (this.context === "quote" && !empty && (isWord(token, ...ELIDES_CAI) || token.kind === "resume")) return refuse();
        const name = token.kind === "word" ? token.family :token.kind === "chain-eraser" ? "RI" : token.kind === "resume" ? "PA" : token.kind;
        const closing = this.context === "quote" ? "the quote" : "the parenthetical";
        if (empty) {
            const rule = this.context === "quote" ? `CA: a quote starts with a sentence, or is empty as "ca cai"` : "DA: a parenthetical starts with a sentence";
            return fail(`${name} cannot come right after ${rule}`, token.span);
        }
        const previous = last(last(this.paragraphs)?.sentences ?? []);
        if (previous !== undefined && !("eraser" in previous)) return fail(`${name} cannot continue the sentence or close ${closing}`, token.span);
        return fail(`${name} cannot start a sentence or close ${closing}`, token.span);
    }

    childDone(node: Node): Reading {
        const paragraph = last(this.paragraphs) ?? { sentences: [] };
        const rest = this.paragraphs.slice(0, -1);
        if (this.awaiting === "post") {
            const starter = paragraph.starter ?? fail("postfix without PO", this.at);
            const before = Array.isArray(starter.post) ? starter.post : [];
            return this.with({ paragraphs: [...rest, { ...paragraph, starter: { ...starter, post: [...before, node] } }], awaiting: undefined });
        }
        return this.withSentence(node).with({ awaiting: undefined, open: undefined });
    }

    // # Erasing, called by the reader

    // The last sentence, read to its end, erased by RA.
    erasedLast(eraser: string): TextFrame {
        const paragraph = last(this.paragraphs);
        const sentence = paragraph !== undefined ? last(paragraph.sentences) : undefined;
        if (paragraph === undefined || sentence === undefined) return fail("RA without a sentence to erase", this.at);
        const erased = { ...sentence, kind: `Erased ${String(sentence.kind)}`, eraser };
        const updated = { ...paragraph, sentences: [...paragraph.sentences.slice(0, -1), erased] };
        return this.with({ paragraphs: [...this.paragraphs.slice(0, -1), updated], afterErasure: true });
    }

    // A sentence that is not complete or not grammatical, erased by RA.
    erasedInvalid(rest: string, eraser: string, starter: Node | null = this.open?.starter ?? null): TextFrame {
        const node = { kind: "Erased Invalid", starter, rest, eraser };
        return this.withSentence(node).with({ awaiting: undefined, open: undefined, afterErasure: true });
    }

    // Text that is not grammatical, in a quote or a parenthetical, closed by CAI or DAI.
    withGibberish(content: string, error: string): TextFrame {
        return this.withSentence({ kind: "Gibberish", content, error }).with({ awaiting: undefined, open: undefined });
    }

    private withSentence(node: Node): TextFrame {
        const paragraph = last(this.paragraphs) ?? { sentences: [] };
        const updated = { ...paragraph, sentences: [...paragraph.sentences, node] };
        return this.with({ paragraphs: this.paragraphs.length === 0 ? [updated] : [...this.paragraphs.slice(0, -1), updated] });
    }

    close(): Node {
        if (this.paragraphs.some(p => p.sentences.length === 0)) return fail("A chain must contain at least one (non erased) verb", this.at);
        const paragraphs = this.paragraphs.map(p => (p.starter !== undefined ? { starter: p.starter, sentences: p.sentences } : { sentences: p.sentences }));
        const text: Node = {};
        if (this.flags.length > 0) text.flags = this.flags;
        text.paragraphs = paragraphs.length > 0 ? paragraphs : null;
        return text;
    }
}

export class SentenceFrame extends Frame<SentenceFrame> {
    readonly starter?: ParticleLike;
    readonly defined?: Node;
    readonly definition?: Node;
    readonly awaiting?: "post" | "defined" | "definition";
    // Where the sentence goes on after its starter and the starter's postfixes.
    readonly restStart?: number;

    accept(token: Token): Step {
        if (this.starter === undefined) {
            if (isWord(token, "A", "O", "NI")) return this.consume({ starter: particleNode(token) });
            return this.continueAs(this.with({ starter: elided("A", "a") }), token);
        }
        if (this.definition !== undefined) return refuse();
        const family = this.starter.family;

        if (family === "NI" && this.defined !== undefined) return refuse();
        if ((family === "A" || family === "O") && this.defined === undefined) {
            const postfix = this.starter.elided === true ? undefined : postfixFrame(token);
            if (postfix !== undefined) return this.push(postfix, { awaiting: "post" });
        }
        const restStart = this.restStart ?? (token.kind === "word" ? wordStart(token) : token.span[0]);
        if (family !== "A" && this.defined === undefined) {
            if (token.kind !== "word" || !["Root", "Compound", "FFVariable", "GI"].includes(token.family)) {
                return fail(`${family} must be followed by a definable word (root, compound, freeform variable or GI, possibly namespaced)`, token.span);
            }
            return this.push(new DefinableFrame({ miStart: false }), { awaiting: "defined", restStart });
        }
        return this.push(new DefinitionFrame(), { awaiting: "definition", restStart });
    }

    childDone(node: Node): Reading {
        const starter = this.starter ?? fail("sentence without starter", this.at);
        switch (this.awaiting) {
            case "post": {
                const before = Array.isArray(starter.post) ? starter.post : [];
                return this.with({ starter: { ...starter, post: [...before, node] }, awaiting: undefined });
            }
            case "defined":
                return this.with({ defined: node, awaiting: undefined });
            case "definition":
                return this.with({ definition: node, awaiting: undefined });
            default:
                throw new Error("sentence got a child it did not push");
        }
    }

    close(): Node {
        const starter = this.starter ?? fail("sentence without starter", this.at);
        if (starter.family !== "A" && this.defined === undefined) {
            return fail(`${starter.family} must be followed by a definable word (root, compound, freeform variable or GI, possibly namespaced)`, this.at);
        }
        if (starter.family === "NI") return { kind: "NI Sentence", starter, pred: this.defined };
        const definition = this.definition !== undefined ? definitionNode(this.definition) : fail("A chain must contain at least one (non erased) verb", this.at);
        if (starter.family === "O") return { kind: "O Sentence", starter, defined: this.defined, definition };
        return { kind: "A Sentence", starter, definition };
    }
}
