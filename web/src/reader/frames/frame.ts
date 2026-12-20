// The contract every frame follows.
//
// A frame reads one construct of the grammar. The reader offers each token to the frame on top
// of the stack, which answers with a step:
// - consume: the token belongs to the frame, which continues in a new state;
// - push: the token starts a construct read by a child frame, which receives it;
// - refuse: the token does not belong to the frame. The frame closes, its result goes to its
//   parent, and the parent is offered the token.
//
// A frame holding tokens it could not interpret yet gives them back with its step (`replay`):
// they are offered again, before the current token, to the child it pushes or to its parent.
//
// Frames never change: each step returns a new frame. Errors are thrown as ReadError.

import { ReadError } from "../words.ts";
import type { Warning } from "../words.ts";
import type { Span } from "../source.ts";
import type { Node, Token } from "../tokens.ts";

// How the reader reads the next unit for the frame on top of the stack: words, a quoted word
// (metadata particles are quoted too, not attached to the next word), the raw content of a
// foreign quote, or the syllables of a spelling quote.
export type ReadingMode = "normal" | "quoted" | "foreign" | "spelling";

// What the reader and the parent frames see of a frame.
export interface Reading {
    // Where the frame starts, set when it is pushed; errors found when closing point there.
    readonly at: Span;
    readonly mode: ReadingMode;
    accept(token: Token): Step;
    // The node read by this frame, when it ends. Throws when something required is missing.
    close(): Node;
    // Whether closing the frame now elides its terminator (PEI, VEI, JI, BE, CAI).
    elidesOnClose(): boolean;
    // Whether refusing the token lets it out of a text by eliding the text's closer, which holds
    // only if a frame below takes the token.
    elidesCloserBefore(token: Token): boolean;
    // The node read by the child frame pushed last.
    childDone(node: Node): Reading;
    startingAt(at: Span): Reading;
    // Levels this frame adds to the tree.
    depth(): number;
    // The step the frame takes before any other token, when it already knows it: a frame that
    // can read nothing more refuses, to close at once rather than at the next token.
    settle(): Step | undefined;
}

export type Step =
    | { kind: "consume"; frame: Reading }
    // `consumed`: the token belongs to this frame, the child starts after it.
    | { kind: "push"; frame: Reading; child: Reading; replay?: Token[]; consumed?: boolean }
    // `frame`: the state to close, when it differs from the refusing frame.
    | { kind: "refuse"; replay?: Token[]; frame?: Reading; warnings?: Warning[] };

// Base of the frames. `Self` is the frame's own class, so that copies keep their type.
export abstract class Frame<Self extends Frame<Self>> implements Reading {
    readonly at: Span = [0, 0];
    readonly mode: ReadingMode = "normal";

    abstract accept(token: Token): Step;

    abstract close(): Node;

    elidesOnClose(): boolean {
        return false;
    }

    elidesCloserBefore(_token: Token): boolean {
        return false;
    }

    childDone(node: Node): Reading {
        throw new Error(`${this.constructor.name} pushes no child, got ${JSON.stringify(node)}`);
    }

    startingAt(at: Span): Self {
        return Object.assign(this.blank(), this, { at });
    }

    depth(): number {
        return 1;
    }

    settle(): Step | undefined {
        return undefined;
    }

    // A copy with some fields changed.
    protected with(changes: Partial<Self>): Self {
        return Object.assign(this.blank(), this, changes);
    }

    protected consume(changes?: Partial<Self>): Step {
        return { kind: "consume", frame: Object.assign(this.blank(), this, changes ?? {}) };
    }

    protected push(child: Reading, changes?: Partial<Self>, replay?: Token[]): Step {
        return { kind: "push", frame: Object.assign(this.blank(), this, changes ?? {}), child, replay };
    }

    // Consume the token, and start a child frame for what follows it.
    protected consumeThenPush(child: Reading, changes?: Partial<Self>): Step {
        return { kind: "push", frame: Object.assign(this.blank(), this, changes ?? {}), child, consumed: true };
    }

    // Offer the token to another state of this frame, which closes in its place if it refuses.
    protected continueAs(frame: Reading, token: Token): Step {
        const step = frame.accept(token);
        return step.kind === "refuse" && step.frame === undefined ? { ...step, frame } : step;
    }

    // An object of this frame's class, with no fields yet.
    private blank(): Self {
        return Object.create(Object.getPrototypeOf(this)) as Self;
    }
}

export const refuse = (replay?: Token[], frame?: Reading, warnings?: Warning[]): Step => ({ kind: "refuse", replay, frame, warnings });

export function fail(message: string, span: Span): never {
    throw new ReadError(message, span);
}

// A token that a quote or parenthetical text cannot read, and that does not close it.
export class Refusal extends ReadError {
    readonly token: Token;

    constructor(message: string, token: Token) {
        super(message, token.span);
        this.token = token;
    }
}

// One item, or several as a list, as the tree writes repeated elements.
export function oneOrMany<T>(items: T[]): T | T[] {
    return items.length === 1 && items[0] !== undefined ? items[0] : items;
}

export { defined, missing, last, replaceLast } from "../util.ts";
