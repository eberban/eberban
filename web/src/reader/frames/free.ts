// Free postfixes, written after some particles and after verbs:
// - interjection: DE, an optional SI selection, then a verb;
// - parenthetical: DA, a nested text, then DAI.

import { Frame, fail, refuse } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { TextFrame } from "./text.ts";
import { VerbFrame } from "./verb.ts";
import { isWord, particleNode } from "../tokens.ts";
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
        if (this.tag === undefined && isWord(token, "DE")) return this.consume({ tag: particleNode(token) });
        if (this.verb === undefined) return this.push(new VerbFrame({ post: false }));
        return refuse();
    }

    childDone(verb: Node): Reading {
        return this.with({ verb });
    }

    close(): Node {
        if (this.tag === undefined || this.verb === undefined) return fail("DE must be followed by a verb", this.tag?.span ?? [0, 0]);
        return { kind: "Interjection", tag: this.tag, select: this.verb.select ?? null, verb: this.verb.verb };
    }
}

export class ParentheticalFrame extends Frame<ParentheticalFrame> {
    readonly start?: WordNode;
    readonly content?: Node;
    readonly end?: WordNode;

    accept(token: Token): Step {
        if (this.start === undefined) return isWord(token, "DA") ? this.consumeThenPush(new TextFrame("parenthetical"), { start: particleNode(token) }) : refuse();
        if (this.content === undefined) return fail("parenthetical read without its text", token.span);
        if (this.end !== undefined) return refuse();
        if (!isWord(token, "DAI")) return fail("Unclosed parenthetical (missing dai)", token.span);
        if (this.content.flags === undefined && this.content.paragraphs === null) return fail("Parenthetical cannot be empty", token.span);
        return this.consume({ end: particleNode(token) });
    }

    childDone(content: Node): Reading {
        return this.with({ content });
    }

    close(): Node {
        if (this.start === undefined || this.content === undefined || this.end === undefined) {
            return fail("Unclosed parenthetical (missing dai)", this.start?.span ?? [0, 0]);
        }
        return { kind: "Parenthetical", start: this.start, content: this.content, end: this.end };
    }
}
