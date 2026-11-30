// The reader: reads the text one unit at a time and offers each token to the frame on top of the
// stack (see frames/frame.ts for the contract).
//
// Metadata particles (DU, DI) are not offered on their own: they are held and attached to the
// next token. The stack starts with the root text frame; the text ends when that frame refuses
// the end of the text.

import { MisplacedMetadata, wordToken } from "./tokens.ts";
import type { Metadata, Node, Token, WordNode } from "./tokens.ts";
import { ReadError, readUnit } from "./words.ts";
import { readForeign } from "./modes.ts";
import type { Warning } from "./words.ts";
import type { Span } from "./source.ts";
import { last } from "./frames/frame.ts";
import type { Reading } from "./frames/frame.ts";
import { TextFrame } from "./frames/text.ts";

export type ReadResult =
    | { kind: "tree"; tree: Node; warnings: Warning[] }
    | { kind: "error"; message: string; span: Span; warnings: Warning[] };

// Messages for a token left over once the root text has ended.
const UNMATCHED: Record<string, string> = {
    FI: "There is no VI scope still open for this FI to attach to",
    VEI: "There is no VI scope still open for this VEI to attach to",
    BE: "BE can only be used to end an arguments list or a borrowing group",
    PEI: "There is no PE scope still open for this PEI to attach to",
    BU: "BU can only be used inside still open enumerations started with PE",
    DAI: "There is no DA scope still open for this DAI to attach to",
};
const UNMATCHED_RESUME = "Failed to resume binding. Note that while leading SI can differ, anything following a ZI must match";

// Upper bound on frame steps for one token, against a frame that would never decide.
const MAX_STEPS_PER_TOKEN = 10_000;

export function read(text: string): ReadResult {
    const warnings: Warning[] = [];
    let stack: Reading[] = [new TextFrame("root")];
    let pre: Metadata[] = [];
    let scope: WordNode | undefined;

    try {
        for (let pos = 0; ;) {
            const mode = last(stack)?.mode ?? "normal";
            let token: Token;

            if (mode === "foreign") {
                const foreign = readForeign(text, pos, true);
                if (foreign.kind === "pending") throw new Error("a final text cannot be pending");
                if (foreign.kind === "error") return { kind: "error", message: foreign.message, span: foreign.span, warnings };
                pos = foreign.span[1];
                token = foreign;
            } else {
                const result = readUnit(text, pos, true, mode === "spelling" ? "spelling" : "normal");
                if (result.kind === "pending") throw new Error("a final text cannot be pending");
                warnings.push(...result.warnings);
                if (result.kind === "error") return { kind: "error", message: result.message, span: result.span, warnings };
                pos = result.span[1];

                const unit = result.unit;
                if (unit.kind === "sentence-eraser" || unit.kind === "chain-eraser") {
                    return { kind: "error", message: "Erasers are not read yet", span: result.span, warnings };
                }
                if (unit.kind === "syllable") {
                    token = { kind: "syllable", text: unit.text, span: result.span };
                } else if (unit.kind === "end") {
                    if (scope !== undefined || pre.length > 0) return { kind: "error", message: "Metadata (DI) must be followed by a word", span: result.span, warnings };
                    token = { kind: "end", span: result.span };
                } else {
                    const word = wordToken(unit.word, []);
                    if (mode === "normal" && word.family === "DU") {
                        if (scope !== undefined) return { kind: "error", message: "DU must be followed by DI", span: word.span, warnings };
                        scope = word.node;
                        continue;
                    }
                    if (mode === "normal" && word.family === "DI") {
                        pre = [...pre, scope !== undefined ? { scope, meta: word.node } : { meta: word.node }];
                        scope = undefined;
                        continue;
                    }
                    if (scope !== undefined) return { kind: "error", message: "DU must be followed by DI", span: scope.span, warnings };
                    token = { ...word, pre };
                    pre = [];
                }
            }

            const offered = offer(stack, token, warnings);
            if (offered.kind === "stack") {
                stack = offered.stack;
                continue;
            }
            const leftover = offered.leftover;
            if (leftover.kind !== "end") return { kind: "error", message: unmatched(leftover), span: leftover.span, warnings };
            const tree = isEmptyText(offered.root) ? {} : offered.root;
            return { kind: "tree", tree, warnings };
        }
    } catch (e) {
        if (e instanceof ReadError || e instanceof MisplacedMetadata) return { kind: "error", message: e.message, span: e.span, warnings };
        throw e;
    }
}

// Offer a token to the stack. When the root text refuses a token, the text has ended: returns its
// node and the token it refused.
function offer(start: Reading[], token: Token, warnings: Warning[]): { kind: "stack"; stack: Reading[] } | { kind: "ended"; root: Node; leftover: Token } {
    let stack = start;
    const queue: Token[] = [token];
    for (let steps = 0; ; steps++) {
        if (steps > MAX_STEPS_PER_TOKEN) throw new Error(`no frame decided on ${JSON.stringify(token)}`);
        const current = queue.shift();
        if (current === undefined) return { kind: "stack", stack };
        const top = last(stack);
        if (top === undefined) throw new Error("offered a token to an empty stack");

        const step = top.accept(current);
        const below = stack.slice(0, -1);
        switch (step.kind) {
            case "consume":
                stack = [...below, step.frame];
                break;
            case "push":
                stack = [...below, step.frame, step.child.startingAt(current.span)];
                queue.unshift(...(step.replay ?? []), current);
                break;
            case "refuse": {
                warnings.push(...(step.warnings ?? []));
                const node = (step.frame ?? top).close();
                const parent = last(below);
                if (parent === undefined) return { kind: "ended", root: node, leftover: step.replay?.[0] ?? current };
                stack = [...below.slice(0, -1), parent.childDone(node)];
                queue.unshift(...(step.replay ?? []), current);
                break;
            }
        }
    }
}

function unmatched(token: Token): string {
    if (token.kind === "resume") return UNMATCHED_RESUME;
    if (token.kind === "word") return UNMATCHED[token.family] ?? `Unexpected ${token.family} "${String(token.node.word ?? token.node.symbol ?? "")}"`;
    return "Unexpected end of text";
}

function isEmptyText(text: Node): boolean {
    return text.flags === undefined && text.paragraphs === null;
}
