// A definition: an optional argument list, then a chain.
//
// The argument list is KI, GI and BA particles closed by BE. These particles are also verbs, so
// they are held until BE shows they were an argument list, or another word shows they were the
// start of the chain, to which they are then given back.

import { Frame, refuse } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { ChainFrame } from "./chain.ts";
import { readTokens } from "./stack.ts";
import { isWord, particleNode, startsVerb } from "../tokens.ts";
import type { Node, Token, WordToken } from "../tokens.ts";

// Reads `{ args?, chain }`.
export class DefinitionFrame extends Frame<DefinitionFrame> {
    readonly held: WordToken[] = [];
    readonly args?: Node;
    readonly chain?: Node;

    accept(token: Token): Step {
        if (this.chain !== undefined) return refuse();
        if (this.args === undefined) {
            if (isArgument(token)) return this.consume({ held: [...this.held, token] });
            if (isWord(token, "BE")) return this.consume({ args: { list: this.held.map(particleNode), end: particleNode(token) }, held: [] });
        }
        return this.push(new ChainFrame({ single: false }), { held: [] }, this.held);
    }

    childDone(chain: Node): Reading {
        return this.with({ chain });
    }

    close(): Node {
        // Closed before any token showed what the held particles were: they start the chain.
        const chain = this.chain ?? readTokens(new ChainFrame({ single: false }).startingAt(this.at), this.held);
        return this.args !== undefined ? { args: this.args, chain } : { chain };
    }
}

function isArgument(token: Token): token is WordToken & { family: "BA" | "KI" | "GI" } {
    return isWord(token, "BA") || (isWord(token, "KI", "GI") && token.pre.length === 0);
}

// Whether a token can start a definition.
export function startsDefinition(token: Token): boolean {
    return startsVerb(token) || isWord(token, "BI", "SI", "BE");
}

// A definition as sentences and binds write it: the chain alone when there is no argument list.
export function definitionNode(definition: Node): unknown {
    return definition.args !== undefined ? definition : definition.chain;
}
