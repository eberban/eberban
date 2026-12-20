// Free postfixes, written after some particles and after verbs:
// - interjection: DE, an optional SI selection, then a verb;
// - parenthetical: DA, a nested text, then DAI.

import { Frame, fail, refuse, defined, missing } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { TextFrame } from "./text.ts";
import { VerbFrame } from "./verb.ts";
import { isEmptyText, isWord, particleNode } from "../tokens.ts";
import type { Node, Token, WordNode } from "../tokens.ts";

// The frame reading the postfix this token starts, if it starts one.
export function postfixFrame(token: Token): Reading | undefined {
    if (isWord(token, "DE")) return new InterjectionFrame();
    if (isWord(token, "DA")) return new ParentheticalFrame();
    return undefined;
}

export class InterjectionFrame extends Frame<InterjectionFrame> {
    readonly tag?: WordNode;
    readonly verb?: Node;

    accept(token: Token): Step {
        if (missing(this.tag) && isWord(token, "DE")) return this.consume({ tag: particleNode(token) });
        if (missing(this.verb)) return this.push(new VerbFrame({ post: false }));
        return refuse();
    }

    childDone(verb: Node): Reading {
        return this.with({ verb });
    }

    settle(): Step | undefined {
        return defined(this.verb) ? refuse() : undefined;
    }

    close(): Node {
        if (missing(this.tag) || missing(this.verb)) return fail("DE must be followed by a verb", this.tag?.span ?? [0, 0]);
        return { kind: "Interjection", tag: this.tag, select: this.verb.select ?? null, verb: this.verb.verb };
    }
}

export class ParentheticalFrame extends Frame<ParentheticalFrame> {
    readonly start?: WordNode;
    readonly content?: Node;
    readonly end?: WordNode;

    accept(token: Token): Step {
        if (missing(this.start)) {
            if (!isWord(token, "DA")) return refuse();
            return this.consumeThenPush(new TextFrame("parenthetical"), { start: particleNode(token) });
        }
        if (missing(this.content)) return fail("parenthetical read without its text", token.span);
        if (defined(this.end)) return refuse();
        if (!isWord(token, "DAI")) return fail("Unclosed parenthetical (missing dai)", token.span);
        if (isEmptyText(this.content)) return fail("Parenthetical cannot be empty", token.span);
        return this.consume({ end: particleNode(token) });
    }

    childDone(content: Node): Reading {
        return this.with({ content });
    }

    settle(): Step | undefined {
        return defined(this.end) ? refuse() : undefined;
    }

    close(): Node {
        if (missing(this.start) || missing(this.content) || missing(this.end)) {
            return fail("Unclosed parenthetical (missing dai)", this.start?.span ?? [0, 0]);
        }
        return { kind: "Parenthetical", start: this.start, content: this.content, end: this.end };
    }
}
