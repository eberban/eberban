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
import { elided, isWord, particleNode } from "../tokens.ts";
import type { Node, ParticleLike, Token, WordNode } from "../tokens.ts";

interface Paragraph {
    starter?: WordNode;
    sentences: Node[];
}

export type TextContext = "root" | "parenthetical" | "quote";

export class TextFrame extends Frame<TextFrame> {
    readonly context: TextContext;
    readonly flags: WordNode[] = [];
    readonly paragraphs: Paragraph[] = [];
    readonly awaiting?: "sentence" | "post";

    constructor(context: TextContext) {
        super();
        this.context = context;
    }

    accept(token: Token): Step {
        const paragraph = last(this.paragraphs);
        if (paragraph === undefined && isWord(token, "DO")) return this.consume({ flags: [...this.flags, particleNode(token)] });

        if (isWord(token, "PO")) return this.consume({ paragraphs: [...this.paragraphs, { starter: particleNode(token), sentences: [] }] });
        if (paragraph?.starter !== undefined && paragraph.sentences.length === 0) {
            const postfix = postfixFrame(token);
            if (postfix !== undefined) return this.push(postfix, { awaiting: "post" });
        }

        const opensParagraph = paragraph === undefined || paragraph.sentences.length === 0;
        if (isWord(token, "A", "O", "NI") || (opensParagraph && startsDefinition(token))) {
            return this.push(new SentenceFrame(), { awaiting: "sentence" });
        }
        return refuse();
    }

    childDone(node: Node): Reading {
        const paragraph = last(this.paragraphs) ?? { sentences: [] };
        const rest = this.paragraphs.slice(0, -1);
        if (this.awaiting === "post") {
            const starter = paragraph.starter ?? fail("postfix without PO", this.at);
            const before = Array.isArray(starter.post) ? starter.post : [];
            return this.with({ paragraphs: [...rest, { ...paragraph, starter: { ...starter, post: [...before, node] } }], awaiting: undefined });
        }
        const updated = { ...paragraph, sentences: [...paragraph.sentences, node] };
        return this.with({ paragraphs: this.paragraphs.length === 0 ? [updated] : [...rest, updated], awaiting: undefined });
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
        if (family !== "A" && this.defined === undefined) {
            if (token.kind !== "word" || !["Root", "Compound", "FFVariable", "GI"].includes(token.family)) {
                return fail(`${family} must be followed by a definable word (root, compound, freeform variable or GI, possibly namespaced)`, token.span);
            }
            return this.push(new DefinableFrame({ miStart: false }), { awaiting: "defined" });
        }
        return this.push(new DefinitionFrame(), { awaiting: "definition" });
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
        if (starter.family === "NI") return { kind: "NI Sentence", starter, pred: this.defined };
        const definition = this.definition !== undefined ? definitionNode(this.definition) : fail("A chain must contain at least one (non erased) verb", this.at);
        if (starter.family === "O") return { kind: "O Sentence", starter, defined: this.defined, definition };
        return { kind: "A Sentence", starter, definition };
    }
}
