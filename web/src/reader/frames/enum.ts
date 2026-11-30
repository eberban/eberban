// Enumerations: PE, the items, then PEI, which may be elided.
//
// Two forms, told apart by the word after PE:
// - compact: BU right after PE, then steps (each a verb with its binds, optionally negated by BI);
// - full: an optional argument list and a chain, then more chains each after BU.

import { Frame, fail, refuse } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { ChainFrame } from "./chain.ts";
import { DefinitionFrame } from "./definition.ts";
import { postfixFrame } from "./free.ts";
import { elided, isWord, particleNode, startsVerb } from "../tokens.ts";
import type { Node, Token, WordNode } from "../tokens.ts";

type Awaiting = "post" | "first" | "item";

export class EnumFrame extends Frame<EnumFrame> {
    readonly start?: WordNode;
    readonly form?: "compact" | "full";
    // Compact: the BU after PE. Full: the BU before the chain being read.
    readonly sep?: WordNode;
    readonly args?: unknown;
    readonly items: Node[] = [];
    // Compact: BI before the next step.
    readonly negation?: WordNode;
    readonly awaiting?: Awaiting;
    readonly end?: WordNode;

    accept(token: Token): Step {
        if (this.start === undefined) {
            if (!isWord(token, "PE")) return refuse();
            return this.consume({ start: particleNode(token) });
        }
        if (this.end !== undefined) return refuse();

        if (this.form === undefined) {
            const postfix = postfixFrame(token);
            if (postfix !== undefined) return this.push(postfix, { awaiting: "post" });
            if (isWord(token, "BU")) return this.consume({ form: "compact", sep: particleNode(token) });
            return this.push(new DefinitionFrame(), { form: "full", awaiting: "first" });
        }

        if (isWord(token, "PEI")) return this.consume({ end: particleNode(token) });

        if (this.form === "compact") {
            if (isWord(token, "BU")) return fail("BU can only appear once, right after PE, in a compact enumeration", token.span);
            if (isWord(token, "BI") && this.negation === undefined) return this.consume({ negation: particleNode(token) });
            if (isWord(token, "SI") || startsVerb(token)) return this.push(new ChainFrame({ single: true }), { awaiting: "item" });
            if (this.negation !== undefined) return fail("A chain must contain at least one (non erased) verb", token.span);
            return refuse();
        }

        if (isWord(token, "BU")) return this.consume({ sep: particleNode(token) });
        if (this.sep !== undefined) return this.push(new ChainFrame({ single: false }), { awaiting: "item" });
        return refuse();
    }

    childDone(node: Node): Reading {
        switch (this.awaiting) {
            case "post": {
                const start = this.start ?? fail("postfix without PE", this.at);
                const before = Array.isArray(start.post) ? start.post : [];
                return this.with({ start: { ...start, post: [...before, node] }, awaiting: undefined });
            }
            case "first":
                return this.with({ args: node.args, items: [{ sep: null, chain: node.chain }], awaiting: undefined });
            case "item": {
                const item: Node = this.form === "compact"
                    ? (this.negation !== undefined ? { wide_negation: this.negation, chain: node } : { chain: node })
                    : { sep: this.sep, chain: node };
                return this.with({ items: [...this.items, item], negation: undefined, sep: this.form === "compact" ? this.sep : undefined, awaiting: undefined });
            }
            default:
                throw new Error("enumeration got a child it did not push");
        }
    }

    close(): Node {
        const incomplete = this.form === undefined || this.negation !== undefined || (this.form === "full" && this.sep !== undefined);
        if (incomplete) return fail("A chain must contain at least one (non erased) verb", this.at);
        const end = this.end ?? elided("PEI", "pei");
        if (this.form === "compact") return { start: this.start, sep: this.sep, items: this.items, end };
        if (this.args !== undefined) return { start: this.start, args: this.args, items: this.items, end };
        return { start: this.start, items: this.items, end };
    }
}
