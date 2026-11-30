// Verbs.
//
// A verb is: an optional SI selection, ZI modifiers (each with its own optional selection), then
// the verb itself, then interjections and parentheticals. The verb itself is a definable word
// (possibly namespaced with PI), an inline assignment (BO), a particle verb (KI, BA, MI), a
// quote, an enumeration (PE), a borrowing group or a number.

import { Frame, fail, oneOrMany, refuse, last } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { postfixFrame } from "./free.ts";
import { EnumFrame } from "./enum.ts";
import { BorrowingGroupFrame, NumberFrame } from "./number.ts";
import { elidedForeignQuote, quoteFrame } from "./quotes.ts";
import { isWord, particleNode, startsVerb } from "../tokens.ts";
import type { Node, Token, WordNode, WordToken } from "../tokens.ts";

const DEFINABLE = ["Root", "Compound", "FFVariable", "GI"];
const NUMBER_STARTS = ["TI", "JU", "JO", "JA", "JE", "JI"];

// Reads `{ select?, verb }`.
export class VerbFrame extends Frame<VerbFrame> {
    // Whether interjections and parentheticals may follow the verb.
    readonly allowPost: boolean;
    readonly select?: WordNode;
    readonly modifiers: Node[] = [];
    readonly base?: Node;
    readonly post: Node[] = [];

    constructor(options: { post: boolean }) {
        super();
        this.allowPost = options.post;
    }

    accept(token: Token): Step {
        if (this.base !== undefined) {
            const postfix = this.allowPost ? postfixFrame(token) : undefined;
            return postfix !== undefined ? this.push(postfix) : refuse();
        }

        const lastModifier = last(this.modifiers);
        if (isWord(token, "SI")) {
            if (lastModifier === undefined && this.select === undefined) return this.consume({ select: particleNode(token) });
            if (lastModifier !== undefined && lastModifier.select === undefined) {
                return this.consume({ modifiers: [...this.modifiers.slice(0, -1), { ...lastModifier, select: particleNode(token) }] });
            }
            return fail("SI must be followed by a verb", token.span);
        }
        if (isWord(token, "ZI")) return this.consume({ modifiers: [...this.modifiers, { modifier: particleNode(token) }] });
        if (startsVerb(token)) return this.startBase(token);

        const selected = lastModifier !== undefined ? lastModifier.select !== undefined : this.select !== undefined;
        if (selected) return fail("SI must be followed by a verb", token.span);
        return fail("ZI must be followed by a verb", token.span);
    }

    // The verb itself, started by this token.
    private startBase(token: WordToken): Step {
        if (DEFINABLE.includes(token.family) || token.family === "MI") return this.push(new DefinableFrame({ miStart: true }));
        if (isWord(token, "BO")) return this.push(new InlineAssignmentFrame());
        if (isWord(token, "KI", "BA")) return this.consume({ base: particleNode(token) });
        if (isWord(token, "PE")) return this.push(new EnumFrame());
        if (isWord(token, "Borrowing")) return this.push(new BorrowingGroupFrame());
        if (NUMBER_STARTS.includes(token.family)) return this.push(new NumberFrame());
        if (isWord(token, "COI")) return this.consume({ base: elidedForeignQuote(token) });
        const quote = quoteFrame(token);
        if (quote !== undefined) return this.push(quote);
        return fail(`${token.family} cannot start a verb`, token.span);
    }

    childDone(node: Node): Reading {
        if (this.base === undefined) return this.with({ base: node });
        return this.with({ post: [...this.post, node] });
    }

    close(): Node {
        if (this.base === undefined) {
            const span = this.select?.span ?? [0, 0];
            return fail(this.modifiers.length > 0 ? "ZI must be followed by a verb" : "SI must be followed by a verb", span);
        }
        const verb: Node = { ...this.base };
        if (this.modifiers.length > 0) verb.modifiers = oneOrMany(this.modifiers);
        if (this.post.length > 0) verb.post = this.post;
        return this.select !== undefined ? { select: this.select, verb } : { verb };
    }
}

// A definable word (root, compound, freeform variable or GI), possibly in namespaces: each
// namespace is a definable word or MI followed by PI.
export class DefinableFrame extends Frame<DefinableFrame> {
    // Whether the first word may be MI. When MI is not followed by PI, it is the MI verb.
    readonly miStart: boolean;
    readonly namespace: Node[] = [];
    readonly last?: { node: Node; mi: boolean };
    readonly afterPI: boolean = false;

    constructor(options: { miStart: boolean }) {
        super();
        this.miStart = options.miStart;
    }

    accept(token: Token): Step {
        if (this.last === undefined || this.afterPI) {
            if (token.kind === "word" && DEFINABLE.includes(token.family)) {
                const node = token.pre.length > 0 ? { pre: token.pre, ...token.node } : token.node;
                return this.consume({ last: { node, mi: false }, afterPI: false });
            }
            if (isWord(token, "MI") && (this.afterPI || this.miStart)) {
                return this.consume({ last: { node: particleNode(token), mi: true }, afterPI: false });
            }
            return fail("Expected a definable word (root, compound, freeform variable or GI)", token.span);
        }
        if (isWord(token, "PI")) {
            return this.consume({ namespace: [...this.namespace, { parent: this.last.node, sep: particleNode(token) }], afterPI: true });
        }
        return refuse();
    }

    close(): Node {
        if (this.last === undefined || this.afterPI) return fail("PI must be followed by a definable word", this.at);
        if (this.last.mi) {
            if (this.namespace.length === 0 && this.miStart) return this.last.node;
            return fail("A namespaced word must end with a definable word (root, compound, freeform variable or GI)", spanOf(this.last.node));
        }
        if (this.namespace.length === 0) return this.last.node;
        return { namespace: oneOrMany(this.namespace), ...this.last.node };
    }
}

// BO, then KI or a definable word to assign.
export class InlineAssignmentFrame extends Frame<InlineAssignmentFrame> {
    readonly start?: WordToken;
    readonly verb?: Node;

    accept(token: Token): Step {
        if (this.start === undefined && isWord(token, "BO")) return this.consume({ start: token });
        if (this.start === undefined || this.verb !== undefined) return refuse();
        if (isWord(token, "KI")) return this.consume({ verb: particleNode(token) });
        if (token.kind === "word" && DEFINABLE.includes(token.family)) return this.push(new DefinableFrame({ miStart: false }));
        return fail("BO must be followed by KI or a definable word", token.span);
    }

    childDone(verb: Node): Reading {
        return this.with({ verb });
    }

    close(): Node {
        if (this.start === undefined || this.verb === undefined) return fail("BO must be followed by KI or a definable word", this.start?.span ?? [0, 0]);
        return { kind: "InlineAssignment", pre: this.start.pre, start: this.start.node, verb: this.verb };
    }
}

function spanOf(node: Node): [number, number] {
    const span = node.span;
    return Array.isArray(span) && typeof span[0] === "number" && typeof span[1] === "number" ? [span[0], span[1]] : [0, 0];
}
