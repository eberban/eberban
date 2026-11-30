// Running a stack of frames: offering a token, and closing every frame as if the text ended.

import { last } from "./frame.ts";
import type { Reading } from "./frame.ts";
import type { Node, Token } from "../tokens.ts";
import { ReadError } from "../words.ts";
import type { Warning } from "../words.ts";

// Upper bound on frame steps for one token, against a frame that would never decide.
const MAX_STEPS_PER_TOKEN = 10_000;

export type Fed =
    | { kind: "stack"; stack: Reading[]; warnings: Warning[] }
    // The bottom frame refused a token: its node, and the token it refused.
    | { kind: "ended"; node: Node; leftover: Token; warnings: Warning[] };

// An error found while offering a token, with the frames still open when it was found.
export class FrameError extends ReadError {
    readonly frames: Reading[];

    constructor(error: ReadError, frames: Reading[]) {
        super(error.message, error.span);
        this.frames = frames;
    }
}

// Offer a token to the frame on top of the stack, and the tokens its steps give back. Errors are
// thrown as FrameError.
export function feed(start: Reading[], token: Token): Fed {
    let stack = start;
    try {
        return feedFrom(start, token, current => (stack = current));
    } catch (e) {
        if (e instanceof ReadError && !(e instanceof FrameError)) throw new FrameError(e, stack);
        throw e;
    }
}

function feedFrom(start: Reading[], token: Token, track: (stack: Reading[]) => void): Fed {
    let stack = start;
    const warnings: Warning[] = [];
    const queue: Token[] = [token];
    for (let steps = 0; ; steps++) {
        if (steps > MAX_STEPS_PER_TOKEN) throw new Error(`no frame decided on ${JSON.stringify(token)}`);
        const current = queue.shift();
        if (current === undefined) return { kind: "stack", stack, warnings };
        track(stack);
        const top = last(stack);
        if (top === undefined) throw new Error("offered a token to an empty stack");

        const step = top.accept(current);
        const below = stack.slice(0, -1);
        if (step.kind === "consume") {
            stack = [...below, step.frame];
        } else if (step.kind === "push") {
            stack = [...below, step.frame, step.child.startingAt(current.span)];
            if (step.consumed !== true) queue.unshift(...(step.replay ?? []), current);
        } else {
            warnings.push(...(step.warnings ?? []));
            const node = (step.frame ?? top).close();
            const parent = last(below);
            if (parent === undefined) return { kind: "ended", node, leftover: step.replay?.[0] ?? current, warnings };
            stack = [...below.slice(0, -1), parent.childDone(node)];
            queue.unshift(...(step.replay ?? []), current);
        }
    }
}

// Close the frames above `index`, each giving its node to the one below.
export function closeDownTo(start: Reading[], index: number): Reading[] {
    let stack = start;
    while (stack.length - 1 > index) {
        const top = last(stack);
        const parent = stack[stack.length - 2];
        if (top === undefined || parent === undefined) break;
        stack = [...stack.slice(0, -2), parent.childDone(top.close())];
    }
    return stack;
}

// The node a frame reads from these tokens alone, as if the text ended after them.
export function readTokens(frame: Reading, tokens: Token[]): Node {
    let stack: Reading[] = [frame];
    for (const token of tokens) {
        const fed = feed(stack, token);
        if (fed.kind === "ended") throw new Error(`${frame.constructor.name} refused a token it was given back`);
        stack = fed.stack;
    }
    const [bottom] = closeDownTo(stack, 0);
    if (bottom === undefined) throw new Error("empty stack");
    return bottom.close();
}
