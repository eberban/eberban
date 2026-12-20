// Enumerations: PE, the items, then PEI, which may be elided.
//
// Two forms, told apart by the word after PE:
// - compact: BU right after PE, then steps (each a verb with its binds, optionally negated by BI);
// - full: an optional argument list and a chain, then more chains each after BU.

import { Frame, fail, refuse, defined, missing } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { ChainFrame } from "./chain.ts";
import { DefinitionFrame } from "./definition.ts";
import { postfixFrame } from "./free.ts";
import { elided, isWord, particleNode, startsVerb, withPost } from "../tokens.ts";
import type { Node, Token, WordNode } from "../tokens.ts";

type Awaiting = "post" | "first" | "item";

const NO_VERB = "A chain must contain at least one (non erased) verb";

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
        if (missing(this.start)) {
            if (!isWord(token, "PE")) return refuse();
            return this.consume({ start: particleNode(token) });
        }
        if (defined(this.end)) return refuse();

        if (missing(this.form)) {
            const postfix = postfixFrame(token);
            if (defined(postfix)) return this.push(postfix, { awaiting: "post" });
            if (isWord(token, "BU")) return this.consume({ form: "compact", sep: particleNode(token) });
            return this.push(new DefinitionFrame(), { form: "full", awaiting: "first" });
        }

        if (isWord(token, "PEI")) {
            if (this.noChain) return fail(NO_VERB, token.span);
            return this.consume({ end: particleNode(token) });
        }

        if (this.form === "compact") {
            if (isWord(token, "BU")) return fail("BU can only appear once, right after PE, in a compact enumeration", token.span);
            if (isWord(token, "BI") && missing(this.negation)) return this.consume({ negation: particleNode(token) });
            if (isWord(token, "SI") || startsVerb(token)) return this.push(new ChainFrame({ single: true }), { awaiting: "item" });
            if (defined(this.negation)) return fail(NO_VERB, token.span);
            return refuse();
        }

        if (isWord(token, "BU")) {
            // The BU before has no chain.
            if (defined(this.sep)) return fail(NO_VERB, token.span);
            return this.consume({ sep: particleNode(token) });
        }
        if (defined(this.sep)) return this.push(new ChainFrame({ single: false }), { awaiting: "item" });
        return refuse();
    }

    childDone(node: Node): Reading {
        switch (this.awaiting) {
            case "post": {
                const start = this.start ?? fail("postfix without PE", this.at);
                return this.with({ start: withPost(start, node), awaiting: undefined });
            }
            case "first":
                return this.with({ args: node.args, items: [{ sep: null, chain: node.chain }], awaiting: undefined });
            case "item": {
                const compact = this.form === "compact";
                // Compact: the BU after PE stays for the next items. Full: each chain has its own BU.
                const sep = compact ? this.sep : undefined;
                return this.with({ items: [...this.items, this.item(node)], negation: undefined, sep, awaiting: undefined });
            }
            default:
                throw new Error("enumeration got a child it did not push");
        }
    }

    private item(chain: Node): Node {
        if (this.form === "full") return { sep: this.sep, chain };
        return defined(this.negation) ? { wide_negation: this.negation, chain } : { chain };
    }

    settle(): Step | undefined {
        return defined(this.end) ? refuse() : undefined;
    }

    elidesOnClose(): boolean {
        return missing(this.end);
    }

    // A PE with nothing after it, a BI with no step, or a BU with no chain.
    private get noChain(): boolean {
        return missing(this.form) || defined(this.negation) || (this.form === "full" && defined(this.sep));
    }

    close(): Node {
        if (this.noChain) return fail(NO_VERB, this.at);
        const end = this.end ?? elided("PEI", "pei");
        if (this.form === "compact") return { start: this.start, sep: this.sep, items: this.items, end };
        if (defined(this.args)) return { start: this.start, args: this.args, items: this.items, end };
        return { start: this.start, items: this.items, end };
    }
}
