// The reader: reads the text one unit at a time and offers each token to the frame on top of the
// stack (see frames/frame.ts for the contract). The stack starts with the root text frame; the
// text ends when that frame refuses the end of the text.
//
// Metadata particles (DU, DI) are not offered on their own: they are held and attached to the
// next token.
//
// RA erases the sentence being read in the innermost open text (the root text, a quote or a
// parenthetical). A sentence that reads to its end is kept, marked erased; any other sentence is
// replaced by its raw text.
//
// When a word fits nowhere, the innermost open text turns to gibberish: the reader skips
// space-separated chunks, looking only for RA, which erases the sentence, or, after a space, the
// CAI or DAI closing the quote or parenthetical, which keeps the gibberish as a node of its text.
// A quote whose text ends in gibberish at the end of the text has its CAI elided.

import { wordToken } from "./tokens.ts";
import type { Metadata, Node, Token, WordNode } from "./tokens.ts";
import { ReadError, readUnit } from "./words.ts";
import type { Warning, Word } from "./words.ts";
import { readForeign } from "./modes.ts";
import { Source } from "./source.ts";
import type { Span } from "./source.ts";
import { last } from "./frames/frame.ts";
import type { Reading } from "./frames/frame.ts";
import { FrameError, closeDownTo, feed } from "./frames/stack.ts";
import { TextFrame } from "./frames/text.ts";

export type ReadResult =
    | { kind: "tree"; tree: Node; warnings: Warning[] }
    | { kind: "error"; message: string; span: Span; warnings: Warning[] };

export function read(text: string): ReadResult {
    return new Reader(text).run();
}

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

// The particle closing gibberish, per kind of text.
const CLOSERS: Record<string, string> = { quote: "cai", parenthetical: "dai" };


interface Gibberish {
    // Index in the stack of the text it belongs to.
    text: number;
    // The error that started it, and where it starts.
    message: string;
    span: Span;
    from: number;
}

class Reader {
    private readonly text: string;
    private stack: Reading[] = [new TextFrame("root")];
    private pos = 0;
    private pre: Metadata[] = [];
    private scope?: WordNode;
    private gibberish?: Gibberish;
    private readonly warnings: Warning[] = [];
    private result?: ReadResult;

    constructor(text: string) {
        this.text = text;
    }

    run(): ReadResult {
        // Each round reads at least one unit or leaves a text, so this bound is never reached.
        const maxRounds = 4 * (this.text.length + 2);
        for (let round = 0; ; round++) {
            if (round > maxRounds) throw new Error(`the reader stopped advancing at ${this.pos} in ${JSON.stringify(this.text)}`);
            if (this.result !== undefined) return this.result;
            if (this.gibberish !== undefined) this.skipGibberish(this.gibberish);
            else this.step();
        }
    }

    // # Normal reading

    private step(): void {
        const before = this.stack;
        // Gibberish starts at the metadata held before the unit, if any.
        const [held] = this.pre;
        const start = held !== undefined ? (held.scope ?? held.meta).span[0] : (this.scope?.span[0] ?? this.pos);
        let read: { token?: Token; from: number };
        try {
            read = this.nextToken();
        } catch (e) {
            if (!(e instanceof ReadError)) throw e;
            return this.enterGibberish(before, e, start);
        }
        if (read.token !== undefined) this.offerOrGibberish(read.token, read.from);
    }

    // The next token, or undefined when the unit was metadata or RA. `from`: where the unit starts.
    private nextToken(): { token?: Token; from: number } {
        const mode = last(this.stack)?.mode ?? "normal";
        const spacesStart = this.pos;
        if (mode === "foreign") {
            const foreign = readForeign(this.text, this.pos, true);
            if (foreign.kind === "pending") throw new Error("a final text cannot be pending");
            if (foreign.kind === "error") throw new ReadError(foreign.message, foreign.span);
            this.pos = foreign.span[1];
            return { token: foreign, from: foreign.span[0] };
        }

        const result = readUnit(this.text, this.pos, true, mode === "spelling" ? "spelling" : "normal");
        if (result.kind === "pending") throw new Error("a final text cannot be pending");
        this.warnings.push(...result.warnings);
        if (result.kind === "error") throw new ReadError(result.message, result.span);
        const from = result.span[0];
        this.pos = result.span[1];

        const unit = result.unit;
        switch (unit.kind) {
            case "sentence-eraser":
                this.erase(unit.text, spacesStart);
                return { from };
            case "chain-eraser":
                return { token: { kind: "chain-eraser", span: result.span }, from };
            case "syllable":
                return { token: { kind: "syllable", text: unit.text, span: result.span }, from };
            case "end":
                if (this.scope !== undefined || this.pre.length > 0) throw new ReadError("Metadata (DI) must be followed by a word", result.span);
                return { token: { kind: "end", span: result.span }, from };
            case "word":
                return { token: this.withMetadata(unit.word, mode === "normal"), from };
        }
    }

    // The token of a word, with the metadata held before it. Metadata particles are held, and
    // give no token, unless they are quoted.
    private withMetadata(unitWord: Word, takesMetadata: boolean): Token | undefined {
        const word = wordToken(unitWord, []);
        if (takesMetadata && word.family === "DU") {
            if (this.scope !== undefined) throw new ReadError("DU must be followed by DI", word.span);
            this.scope = word.node;
            return undefined;
        }
        if (takesMetadata && word.family === "DI") {
            this.pre = [...this.pre, this.scope !== undefined ? { scope: this.scope, meta: word.node } : { meta: word.node }];
            this.scope = undefined;
            return undefined;
        }
        if (this.scope !== undefined) throw new ReadError("DU must be followed by DI", this.scope.span);
        const token = { ...word, pre: this.pre };
        this.pre = [];
        return token;
    }

    // Offer a token to the stack, which changes only when every frame step succeeds.
    private offer(token: Token): void {
        const fed = feed(this.stack, token);
        if (fed.kind === "ended") {
            if (fed.leftover.kind !== "end") throw new ReadError(unmatched(fed.leftover), fed.leftover.span);
            this.warnings.push(...fed.warnings);
            this.result = { kind: "tree", tree: isEmptyText(fed.node) ? {} : fed.node, warnings: this.warnings };
            return;
        }
        this.stack = fed.stack;
        this.warnings.push(...fed.warnings);
    }

    // Offer a token, turning to gibberish when it fits nowhere. The gibberish belongs to the
    // innermost text still open when the token failed: the token may have closed texts before
    // failing. A token left over by the root text fails in the root text.
    private offerOrGibberish(token: Token, from: number, onError: Reading[] = this.stack): void {
        try {
            this.offer(token);
        } catch (e) {
            if (!(e instanceof ReadError)) throw e;
            const open = e instanceof FrameError ? e.frames : onError.slice(0, 1);
            this.enterGibberish(open.some(f => f instanceof TextFrame) ? open : onError, e, from);
        }
    }

    // # RA

    // RA read normally: the sentence being read is erased, kept if it reads to its end.
    private erase(eraser: string, restEnd: number): void {
        this.pre = [];
        this.scope = undefined;
        const index = innermostText(this.stack);
        const text = this.textAt(index);
        let closed: TextFrame | undefined;
        if (this.stack.length - 1 > index) {
            try {
                closed = this.closedDownTo(index);
            } catch (e) {
                if (!(e instanceof ReadError)) throw e;
            }
        }
        const erased = closed !== undefined ? closed.erasedLast(eraser) : text.erasedInvalid(this.raw(text.open?.restStart ?? restEnd, restEnd), eraser);
        this.stack = [...this.stack.slice(0, index), erased];
    }

    // The text at `index` after closing every frame above it, as if the text ended here.
    private closedDownTo(index: number): TextFrame {
        const text = closeDownTo(this.stack, index)[index];
        if (!(text instanceof TextFrame)) throw new Error("the innermost text is not a text frame");
        return text;
    }

    // # Gibberish

    private enterGibberish(stack: Reading[], error: ReadError, from: number): void {
        this.stack = stack;
        this.pre = [];
        this.scope = undefined;
        this.gibberish = { text: innermostText(stack), message: error.message, span: error.span, from };
        this.pos = from;
    }

    private skipGibberish(gibberish: Gibberish): void {
        const src = new Source(this.text, true);
        const closer = CLOSERS[this.textAt(gibberish.text).context];
        for (let p = chunkEnd(src, this.pos); ;) {
            let start = p;
            while (src.isSpaceChar(start)) start++;
            if (src.atEnd(start)) return this.endInGibberish(gibberish, start);

            if (start > p) {
                const unit = readUnit(this.text, p, true);
                if (unit.kind === "unit" && unit.unit.kind === "sentence-eraser") return this.eraseGibberish(gibberish, unit.unit.text, unit.span, p);
                if (unit.kind === "unit" && unit.unit.kind === "word" && unit.unit.word.family === "Particle" && unit.unit.word.word === closer) {
                    return this.closeGibberish(gibberish, wordToken(unit.unit.word, []), unit.span);
                }
            }
            p = chunkEnd(src, start);
        }
    }

    private eraseGibberish(gibberish: Gibberish, eraser: string, span: Span, restEnd: number): void {
        const text = this.textAt(gibberish.text);
        const rest = this.raw(text.open?.restStart ?? gibberish.from, restEnd);
        this.stack = [...this.stack.slice(0, gibberish.text), text.erasedInvalid(rest, eraser)];
        this.gibberish = undefined;
        this.pos = span[1];
    }

    // Keep the gibberish in its quote or parenthetical, then offer the token closing it. If that
    // fails, the text around is in gibberish.
    private closeGibberish(gibberish: Gibberish, token: Token, span: Span): void {
        const text = this.textAt(gibberish.text);
        const content = this.raw(text.open?.start ?? gibberish.from, span[0]);
        const outside = this.stack.slice(0, gibberish.text);
        this.stack = [...outside, text.withGibberish(content, gibberish.message)];
        this.warnings.push({ message: `Ungrammatical text in a ${text.context}: ${gibberish.message}`, span: gibberish.span });
        this.gibberish = undefined;
        this.pos = span[1];
        this.offerOrGibberish(token, span[0], outside);
    }

    private endInGibberish(gibberish: Gibberish, end: number): void {
        if (this.textAt(gibberish.text).context === "root") {
            this.result = { kind: "error", message: gibberish.message, span: gibberish.span, warnings: this.warnings };
            return;
        }
        this.closeGibberish(gibberish, { kind: "end", span: [end, end] }, [end, end]);
    }

    // # Helpers

    private textAt(index: number): TextFrame {
        const text = this.stack[index];
        if (!(text instanceof TextFrame)) throw new Error(`no text frame at ${index}`);
        return text;
    }

    private raw(start: number, end: number): string {
        return this.text.slice(start, Math.max(start, end)).trim();
    }
}

function innermostText(stack: Reading[]): number {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i] instanceof TextFrame) return i;
    throw new Error("no text frame on the stack");
}

// The end of the chunk of non-space characters at pos.
function chunkEnd(src: Source, pos: number): number {
    let end = pos;
    while (!src.atEnd(end) && !src.isSpaceChar(end)) end++;
    return end;
}

function unmatched(token: Token): string {
    if (token.kind === "resume") return UNMATCHED_RESUME;
    if (token.kind === "word") return UNMATCHED[token.family] ?? `Unexpected ${token.family} "${String(token.node.word ?? token.node.symbol ?? "")}"`;
    return `Unexpected ${token.kind}`;
}

function isEmptyText(text: Node): boolean {
    return text.flags === undefined && text.paragraphs === null;
}
