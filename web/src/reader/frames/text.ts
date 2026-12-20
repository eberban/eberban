// Texts and sentences.
//
// A text is language flags (DO), then paragraphs. A paragraph is an optional PO, then sentences.
// Each sentence starts with A, O or NI; the first sentence of a paragraph may elide its A.
//
// Sentences:
// - A: a definition;
// - O: a definable word, then its definition;
// - NI: a definable word.

import { Frame, Refusal, fail, refuse, last, replaceLast, defined, missing } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { ResumeFrame } from "./chain.ts";
import { DefinitionFrame, definitionNode, startsDefinition } from "./definition.ts";
import { postfixFrame } from "./free.ts";
import { DefinableFrame } from "./verb.ts";
import { elided, isDefinable, isWord, particleNode, tokenStart, withPost } from "../tokens.ts";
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
// A PA resume elides it too, once read with its verb.
export const ELIDES_CAI = ["FI", "VEI", "PEI", "BU", "DAI"];

const ERASED_NEEDS_STARTER = "After erasing a sentence with RA, the following sentence starter cannot be elided (prefix the sentence with A/O/NI)";
const needsDefinable = (family: string) => `${family} must be followed by a definable word (root, compound, freeform variable or GI, possibly namespaced)`;

export class TextFrame extends Frame<TextFrame> {
    readonly context: TextContext;
    readonly flags: WordNode[] = [];
    readonly paragraphs: Paragraph[] = [];
    readonly awaiting?: "sentence" | "post" | "resume";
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
        if (missing(paragraph) && isWord(token, "DO")) return this.consume({ flags: [...this.flags, particleNode(token)] });

        if (isWord(token, "PO")) {
            if (defined(paragraph) && paragraph.sentences.length === 0) return fail("A paragraph must contain at least one sentence", token.span);
            return this.consume({ paragraphs: [...this.paragraphs, { starter: particleNode(token), sentences: [] }], afterErasure: false });
        }
        if (defined(paragraph?.starter) && paragraph.sentences.length === 0) {
            const postfix = postfixFrame(token);
            if (defined(postfix)) return this.push(postfix, { awaiting: "post" });
        }

        const opensParagraph = missing(paragraph) || paragraph.sentences.length === 0;
        const starter = isWord(token, "A", "O", "NI");
        if (starter || (opensParagraph && startsDefinition(token))) {
            const start = tokenStart(token);
            const open = starter
                ? { start, starter: particleNode(token), restStart: token.span[1] }
                : { start, starter: null, restStart: start };
            return this.push(new SentenceFrame(), { awaiting: "sentence", open, afterErasure: false });
        }
        if (this.context === "quote" && !this.empty && isWord(token, "PA")) {
            const start = tokenStart(token);
            return this.push(new ResumeFrame(), { awaiting: "resume", open: { start, starter: null, restStart: start } });
        }
        return this.context === "root" ? refuse() : this.leaving(token);
    }

    // A quote that read something elides its CAI before a word that may continue a construct
    // around it. Checked when the token reaches the text, after the sentence being read closed.
    elidesCloserBefore(token: Token): boolean {
        const elidesCai = isWord(token, ...ELIDES_CAI) || token.kind === "resume";
        return this.context === "quote" && !this.empty && elidesCai;
    }

    private get empty(): boolean {
        return this.flags.length === 0 && this.paragraphs.length === 0;
    }

    // A quote or parenthetical text gives back only the tokens that can close it. Any other token
    // fails inside the text, which keeps it as gibberish. A quoted text that read nothing cannot
    // elide CAI: an empty quote is written `ca cai`.
    private leaving(token: Token): Step {
        if (token.kind === "end" || isWord(token, this.context === "quote" ? "CAI" : "DAI")) return refuse();
        if (this.elidesCloserBefore(token)) return refuse();
        throw new Refusal(this.refusalOf(token), token);
    }

    // Why this quote or parenthetical text cannot read a token that does not close it, with the
    // sentence being read, if any, still open.
    refusalOf(token: Token): string {
        const quote = this.context === "quote";
        const name = tokenName(token);
        if (this.empty && missing(this.open)) {
            const rule = quote ? `CA: a quote starts with a sentence, or is empty as "ca cai"` : "DA: a parenthetical starts with a sentence";
            return `${name} cannot come right after ${rule}`;
        }
        const closing = quote ? "the quote" : "the parenthetical";
        const previous = last(last(this.paragraphs)?.sentences ?? []);
        if (defined(this.open) || (defined(previous) && !("eraser" in previous))) return `${name} cannot continue the sentence or close ${closing}`;
        return `${name} cannot start a sentence or close ${closing}`;
    }

    childDone(node: Node): Reading {
        const paragraph = last(this.paragraphs) ?? { sentences: [] };
        if (this.awaiting === "post") {
            const starter = paragraph.starter ?? fail("postfix without PO", this.at);
            const updated = { ...paragraph, starter: withPost(starter, node) };
            return this.with({ paragraphs: replaceLast(this.paragraphs, updated), awaiting: undefined });
        }
        // The resume read is given back as a token, to the frames below.
        if (this.awaiting === "resume") return this.with({ awaiting: undefined, open: undefined });
        return this.withSentence(node).with({ awaiting: undefined, open: undefined });
    }

    // # Erasing, called by the reader

    // The last sentence, read to its end, erased by RA.
    erasedLast(eraser: string): TextFrame {
        const paragraph = last(this.paragraphs);
        const sentence = last(paragraph?.sentences ?? []);
        if (missing(paragraph) || missing(sentence)) return fail("RA without a sentence to erase", this.at);
        const erased = { ...sentence, kind: `Erased ${String(sentence.kind)}`, eraser };
        const before = { ...paragraph, sentences: paragraph.sentences.slice(0, -1) };
        return this.withErased(replaceLast(this.paragraphs, before), erased, paragraph.starter);
    }

    // A sentence that is not complete or not grammatical, erased by RA. Before the first sentence
    // of a paragraph, `po` is its PO word with the postfixes kept on it.
    erasedInvalid(rest: string, eraser: string, starter: Node | null, po?: WordNode): TextFrame {
        const node = { kind: "Erased Invalid", starter, rest, eraser };
        return this.withErased(this.paragraphs, node, po ?? last(this.paragraphs)?.starter);
    }

    // The PO word of a paragraph whose first sentence has not started, with the postfixes closed
    // on it.
    get paragraphStarter(): WordNode | undefined {
        const paragraph = last(this.paragraphs);
        if (defined(this.open) || paragraph?.sentences.length !== 0) return undefined;
        return paragraph.starter;
    }

    // An erased sentence added to the last paragraph. The first sentence of a paragraph takes its
    // PO word along, `po`, to the end of the paragraph before, or of a first paragraph without PO.
    private withErased(paragraphs: Paragraph[], node: Node, po: WordNode | undefined): TextFrame {
        const paragraph = last(paragraphs) ?? { sentences: [] };
        const reset = { awaiting: undefined, open: undefined, afterErasure: true };
        if (missing(paragraph.starter) || paragraph.sentences.length > 0) {
            const updated = { ...paragraph, sentences: [...paragraph.sentences, node] };
            return this.with({ paragraphs: replaceLast(paragraphs, updated), ...reset });
        }
        const erased = { kind: node.kind, paragraph: po ?? paragraph.starter, ...node };
        const before = paragraphs.slice(0, -1);
        const previous = last(before) ?? { sentences: [] };
        const updated = { ...previous, sentences: [...previous.sentences, erased] };
        return this.with({ paragraphs: before.length > 0 ? replaceLast(before, updated) : [updated], ...reset });
    }

    // Text that is not grammatical, in a quote or a parenthetical, closed by CAI or DAI.
    withGibberish(content: string, error: string): TextFrame {
        return this.withSentence({ kind: "Gibberish", content, error }).with({ awaiting: undefined, open: undefined });
    }

    private withSentence(node: Node): TextFrame {
        const paragraph = last(this.paragraphs) ?? { sentences: [] };
        const updated = { ...paragraph, sentences: [...paragraph.sentences, node] };
        return this.with({ paragraphs: replaceLast(this.paragraphs, updated) });
    }

    close(): Node {
        if (this.paragraphs.some(p => p.sentences.length === 0)) return fail("A chain must contain at least one (non erased) verb", this.at);
        const paragraphs = this.paragraphs.map(p => (defined(p.starter) ? { starter: p.starter, sentences: p.sentences } : { sentences: p.sentences }));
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
        if (missing(this.starter)) {
            if (isWord(token, "A", "O", "NI")) return this.consume({ starter: particleNode(token) });
            return this.continueAs(this.with({ starter: elided("A", "a") }), token);
        }
        if (defined(this.definition)) return refuse();
        const family = this.starter.family;
        const hasDefined = defined(this.defined);

        if (family === "NI" && hasDefined) return refuse();
        if ((family === "A" || family === "O") && !hasDefined && this.starter.elided !== true) {
            const postfix = postfixFrame(token);
            if (defined(postfix)) return this.push(postfix, { awaiting: "post" });
        }
        const restStart = this.restStart ?? tokenStart(token);
        if (family !== "A" && !hasDefined) {
            if (!isDefinable(token)) return fail(needsDefinable(family), token.span);
            return this.push(new DefinableFrame({ miStart: false }), { awaiting: "defined", restStart });
        }
        return this.push(new DefinitionFrame(), { awaiting: "definition", restStart });
    }

    childDone(node: Node): Reading {
        const starter = this.starter ?? fail("sentence without starter", this.at);
        switch (this.awaiting) {
            case "post":
                return this.with({ starter: withPost(starter, node), awaiting: undefined });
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
        if (starter.family !== "A" && missing(this.defined)) return fail(needsDefinable(starter.family), this.at);
        if (starter.family === "NI") return { kind: "NI Sentence", starter, pred: this.defined };
        const definition = definitionNode(this.definition ?? fail("A chain must contain at least one (non erased) verb", this.at));
        if (starter.family === "O") return { kind: "O Sentence", starter, defined: this.defined, definition };
        return { kind: "A Sentence", starter, definition };
    }
}

// The name of a token's family in messages.
function tokenName(token: Token): string {
    switch (token.kind) {
        case "word":
            return token.family;
        case "chain-eraser":
            return "RI";
        case "resume":
            return "PA";
        default:
            return token.kind;
    }
}
