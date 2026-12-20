// Character-level access to the text being read.
//
// The text may still be streaming in. Every read remembers whether it looked past the end of the
// available text: if it did and the text is not final, more input could change what was read, so
// the caller must wait instead of deciding.

import { isLetter } from "./letters.ts";
import { defined, missing } from "./util.ts";

export type Span = [number, number];

export interface Letter {
    letter: string;
    start: number;
    end: number;
}

const HYPHENS = "‐-";
const DIGITS = "0123456789";

// Thrown by a read at or past the limit set by `within`.
export class PastLimit extends Error {}

export class Source {
    readonly text: string;
    readonly final: boolean;
    private touched = false;
    private limit = Number.POSITIVE_INFINITY;

    constructor(text: string, final: boolean) {
        this.text = text;
        this.final = final;
    }

    // Whether a read looked past the end of a text that can still grow.
    get needsMoreInput(): boolean {
        return this.touched && !this.final;
    }

    char(pos: number): string | undefined {
        if (pos >= this.text.length) {
            this.touched = true;
            return undefined;
        }
        if (pos >= this.limit) throw new PastLimit();
        return this.text[pos];
    }

    // `read`, with every read from `limit` on refused by a PastLimit.
    within<T>(limit: number, read: () => T): T {
        const outer = this.limit;
        this.limit = limit;
        try {
            return read();
        } finally {
            this.limit = outer;
        }
    }

    atEnd(pos: number): boolean {
        return this.char(pos) === undefined;
    }

    // An Eberban letter, in either case. Repeated letters are one letter.
    letter(pos: number): Letter | undefined {
        const letter = this.char(pos)?.toLowerCase();
        if (missing(letter) || !isLetter(letter)) return undefined;
        let end = pos + 1;
        while (this.char(end)?.toLowerCase() === letter) end++;
        return { letter, start: pos, end };
    }

    // Whether the letter at pos is one of `set`.
    letterIn(pos: number, set: string): boolean {
        const l = this.letter(pos);
        return defined(l) && set.includes(l.letter);
    }

    // A hyphen and the line breaks after it, returning the position after them.
    hyphen(pos: number): number | undefined {
        const c = this.char(pos);
        if (missing(c) || !HYPHENS.includes(c)) return undefined;
        let end = pos + 1;
        for (let c = this.char(end); c === "\n" || c === "\r"; c = this.char(end)) end++;
        return end;
    }

    // Skip an optional hyphen.
    skipHyphen(pos: number): number {
        return this.hyphen(pos) ?? pos;
    }

    isDigit(pos: number): boolean {
        const c = this.char(pos);
        return defined(c) && DIGITS.includes(c);
    }

    // Any character that is not a letter, a digit or a hyphen reads as a space.
    isSpaceChar(pos: number): boolean {
        const c = this.char(pos);
        if (missing(c) || DIGITS.includes(c) || HYPHENS.includes(c)) return false;
        return !isLetter(c.toLowerCase());
    }
}
