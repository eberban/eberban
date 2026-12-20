// Running a stack of frames: offering a token, and closing every frame as if the text ended.

import { Refusal, defined, last, missing } from "./frame.ts";
import type { Reading } from "./frame.ts";
import type { Node, Token } from "../tokens.ts";
import { ReadError } from "../words.ts";
import type { Warning } from "../words.ts";

// Levels of the tree open at once, frames and chain steps: deeper texts are refused rather than
// overflowing the tools reading their tree.
export const MAX_DEPTH = 1000;
const TOO_DEEP = `Sentence too deeply nested (more than ${MAX_DEPTH} open structures and chain steps)`;

// Upper bound on frame steps for one token, against a frame that would never decide: closing
// every open frame takes one step each, plus the steps of the tokens given back.
const MAX_STEPS_PER_TOKEN = 10 * MAX_DEPTH;

export type Fed =
    | { kind: "stack"; stack: Reading[]; warnings: Warning[] }
    // The bottom frame refused a token: its node, the token it refused, and whether a text let
    // a token out by eliding its closer.
    | { kind: "ended"; node: Node; leftover: Token; warnings: Warning[]; elidedCloser: boolean };

// An error found while offering a token, with the frames still open when it was found.
// `elidedCloser`: a text let a token out by eliding its closer before the error, so that elision
// never held. `refused`: the token a text refused, when that is the error.
export class FrameError extends ReadError {
    readonly frames: Reading[];
    readonly elidedCloser: boolean;
    readonly refused?: Token;

    constructor(error: ReadError, frames: Reading[], elidedCloser: boolean) {
        super(error.message, error.span);
        this.frames = frames;
        this.elidedCloser = elidedCloser;
        if (error instanceof Refusal) this.refused = error.token;
    }
}

interface Progress {
    stack: Reading[];
    elidedCloser: boolean;
}

// Offer a token to the frame on top of the stack, and the tokens its steps give back. Errors are
// thrown as FrameError.
export function feed(start: Reading[], token: Token): Fed {
    const progress: Progress = { stack: start, elidedCloser: false };
    try {
        return feedFrom(token, progress);
    } catch (e) {
        if (e instanceof ReadError && !(e instanceof FrameError)) throw new FrameError(e, progress.stack, progress.elidedCloser);
        throw e;
    }
}

function feedFrom(token: Token, progress: Progress): Fed {
    let stack = progress.stack;
    const warnings: Warning[] = [];
    const queue: Token[] = [token];
    for (let steps = 0; ; steps++) {
        if (steps > MAX_STEPS_PER_TOKEN) throw new Error(`no frame decided on ${JSON.stringify(token)}`);
        progress.stack = stack;
        const top = last(stack);
        if (missing(top)) throw new Error("offered a token to an empty stack");

        // A frame that knows its step without a token takes it before the next token.
        let step = top.settle();
        let current: Token | undefined;
        if (missing(step)) {
            current = queue.shift();
            if (missing(current)) return { kind: "stack", stack, warnings };
            step = top.accept(current);
        }
        const below = stack.slice(0, -1);
        if (step.kind === "consume") {
            stack = [...below, step.frame];
        } else if (step.kind === "push") {
            if (missing(current)) throw new Error("a frame pushed a child without a token");
            if (stack.reduce((n, frame) => n + frame.depth(), 0) >= MAX_DEPTH) throw new ReadError(TOO_DEEP, current.span);
            stack = [...below, step.frame, step.child.startingAt(current.span)];
            if (step.consumed !== true) queue.unshift(...(step.replay ?? []), current);
        } else {
            warnings.push(...(step.warnings ?? []));
            if (defined(current) && top.elidesCloserBefore(current)) progress.elidedCloser = true;
            const node = (step.frame ?? top).close();
            const parent = last(below);
            const replay = [...(step.replay ?? []), ...(defined(current) ? [current] : [])];
            if (missing(parent)) {
                const [leftover] = replay;
                if (missing(leftover)) throw new Error("the bottom frame closed with no token left");
                return { kind: "ended", node, leftover, warnings, elidedCloser: progress.elidedCloser };
            }
            stack = [...below.slice(0, -1), parent.childDone(node)];
            queue.unshift(...replay);
        }
    }
}

// Close the frames above `index`, each giving its node to the one below.
export function closeDownTo(start: Reading[], index: number): Reading[] {
    let stack = start;
    while (stack.length - 1 > index) {
        const top = last(stack);
        const parent = stack[stack.length - 2];
        if (missing(top) || missing(parent)) break;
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
    if (missing(bottom)) throw new Error("empty stack");
    return bottom.close();
}
