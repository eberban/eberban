// EBERBAN READER - v0.68.0
//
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
// A quote whose text ends in gibberish at the end of the text has its CAI elided. A foreign quote
// left open at the end of the text never turns to gibberish: the text is unfinished.
//
// The text can be fed in pieces. A state never changes: feeding returns a new state, which reads
// as far as the text allows deciding. The tail that more input could change (`mi` may become
// `mia`) stays pending until more text comes or the text ends.

import { isEmptyText, isWord, metadataSpan, wordToken } from "./tokens.ts";
import type { Metadata, Node, Token, WordNode } from "./tokens.ts";
import { ReadError, readUnit } from "./words.ts";
import type { Warning, Word } from "./words.ts";
import { readForeign } from "./modes.ts";
import { Source } from "./source.ts";
import type { Span } from "./source.ts";
import { defined, last, missing } from "./util.ts";
import type { Reading, ReadingMode } from "./frames/frame.ts";
import { FrameError, closeDownTo, feed } from "./frames/stack.ts";
import { SentenceFrame, TextFrame } from "./frames/text.ts";
import type { OpenSentence, TextContext } from "./frames/text.ts";

export type ReadResult =
    | { kind: "tree"; tree: Node; warnings: Warning[] }
    | { kind: "error"; message: string; span: Span; warnings: Warning[] };

// `gibberish`: the innermost open text is skipping words that fit nowhere. In the root text, only
// RA can bring the reading back.
export type ReadStatus =
    | { kind: "reading" }
    | { kind: "gibberish"; context: TextContext; message: string; span: Span };

export function read(text: string): ReadResult {
    return start().feed(text).end();
}

export function start(): ReaderState {
    return new ReaderState(new Reader(""));
}

export class ReaderState {
    private readonly reader: Reader;

    constructor(reader: Reader) {
        this.reader = reader;
    }

    feed(chunk: string): ReaderState {
        const reader = this.reader.copy(chunk);
        reader.run("open");
        return new ReaderState(reader);
    }

    // The result if the text ended here.
    end(): ReadResult {
        const result = this.reader.copy("").run("final");
        if (missing(result)) throw new Error("a final reading must give a result");
        return result;
    }

    get text(): string {
        return this.reader.text;
    }

    // Where the text stops being decided.
    get decided(): number {
        return this.reader.decided;
    }

    get pending(): string {
        return this.reader.text.slice(this.reader.decided);
    }

    get status(): ReadStatus {
        return this.reader.status;
    }

    // The families that can start the next word, after a space: those whose example word keeps
    // the text reading. Metadata (DI, DU) is held until the word after it, so it is tried before
    // each family found; after DU, which only DI may follow, before every family. RA, accepted
    // anywhere, is listed only in gibberish, which it always ends; it is not tried, as it waits
    // for the word after it. A spelling quote reads syllables, then CEI, and a foreign quote raw
    // text: no family is tried there.
    next(): string[] {
        // The space decides the pending tail, which may turn to gibberish.
        const spaced = this.feed(" ");
        const keepsReading = (example: string) => spaced.feed(`${example} `).status.kind === "reading";
        const inGibberish = spaced.status.kind === "gibberish";
        if (!inGibberish && spaced.reader.mode === "spelling") return keepsReading("cei") ? ["syllable", "CEI"] : ["syllable"];
        if (!inGibberish && spaced.reader.mode === "foreign") return ["raw text"];
        const found = NEXT_EXAMPLES.filter(([, example]) => keepsReading(example));
        const families = found.map(([family]) => family);
        if (inGibberish) return ["RA", ...families];
        if (found.length === 0) return NEXT_EXAMPLES.some(([, example]) => keepsReading(`di ${example}`)) ? ["DI"] : [];
        if (found.some(([, example]) => keepsReading(`di ${example}`))) families.push("DI", "DU");
        return families;
    }
}

// One example word per family, for `next()`.
export const NEXT_EXAMPLES: readonly (readonly [string, string])[] = [
    ["A", "a"], ["O", "o"], ["NI", "ni"], ["BI", "bi"], ["BA", "ba"], ["BE", "be"], ["BO", "bo"], ["BU", "bu"],
    ["SI", "si"], ["ZI", "zi"], ["FI", "fi"], ["VI", "vi"], ["VEI", "vei"], ["MI", "mi"], ["KI", "ke"], ["GI", "gi"],
    ["PE", "pe"], ["PEI", "pei"], ["PA", "pa"], ["PI", "pi"], ["PO", "po"], ["TI", "to"],
    ["JU", "ju"], ["JO", "jo"], ["JA", "ja"], ["JE", "je"], ["JI", "ji"],
    ["CA", "ca"], ["CAI", "cai"], ["CE", "ce"], ["CEI", "cei"], ["CI", "ci"], ["CO", "co"], ["COI", "coi"],
    ["DA", "da"], ["DAI", "dai"], ["DE", "de"], ["DO", "do"], ["RI", "ri"],
    ["Root", "mian"], ["Compound", "e mian bjan"], ["FFVariable", "ialis"], ["Borrowing", "ubob"],
];

// Whether the text may still grow.
type Ending = "open" | "final";

// Messages for a token left over once the root text has ended.
const UNMATCHED: Record<string, string> = {
    FI: "There is no VI scope still open for this FI to attach to",
    VEI: "There is no VI scope still open for this VEI to attach to",
    BE: "BE can only be used to end an arguments list or a borrowing group",
    PEI: "There is no PE scope still open for this PEI to attach to",
    BU: "BU can only be used inside still open enumerations started with PE",
    DAI: "There is no DA scope still open for this DAI to attach to",
};
const POSTFIX_AFTER_ERASER = "A postfix (DE, DA) cannot follow RA or RI: nothing before the erasure takes it";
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
    // The sentence it erases with RA, read up to the token that failed.
    open?: OpenSentence;
    // Before the first sentence of a paragraph, its PO word, erased with RA.
    paragraph?: ParagraphStart;
}

// The closer of a text around, read as gibberish in a quote or parenthetical inside it.
interface Trapped {
    closer: string;
    span: Span;
    context: TextContext;
    // The span of the word opening the quote or parenthetical.
    opener: Span;
}

// Where a unit starts and where the unit before it ended, newest first. Shared between states,
// never changed.
interface Gap {
    start: number;
    before: number;
    previous?: Gap;
}

class Reader {
    text: string;
    private stack: Reading[] = [new TextFrame("root")];
    private pos = 0;
    private pre: Metadata[] = [];
    private scope?: WordNode;
    // RA or RI was the last unit read, metadata aside: no postfix may follow.
    private afterEraser = false;
    private gibberish?: Gibberish;
    private trapped: readonly Trapped[] = [];
    private gaps?: Gap;
    private warnings: Warning[] = [];
    private result?: ReadResult;
    private ending: Ending = "open";

    constructor(text: string) {
        this.text = text;
    }

    // A copy reading the text followed by `more`.
    copy(more: string): Reader {
        const copy = Object.assign(new Reader(this.text + more), this);
        copy.text = this.text + more;
        copy.warnings = [...this.warnings];
        return copy;
    }

    get decided(): number {
        return this.pos;
    }

    get mode(): ReadingMode {
        return last(this.stack)?.mode ?? "normal";
    }

    get status(): ReadStatus {
        const gibberish = this.gibberish;
        if (missing(gibberish)) return { kind: "reading" };
        const { context } = this.textAt(gibberish.text);
        return { kind: "gibberish", context, message: gibberish.message, span: gibberish.span };
    }

    // Read until the result, or until the rest cannot be decided yet.
    run(ending: Ending): ReadResult | undefined {
        this.ending = ending;
        // Each round reads at least one unit or leaves a text, so this bound is never reached.
        const maxRounds = 4 * (this.text.length + 2);
        for (let round = 0; ; round++) {
            if (round > maxRounds) throw new Error(`the reader stopped advancing at ${this.pos} in ${JSON.stringify(this.text)}`);
            if (defined(this.result)) return this.result;
            const progress = defined(this.gibberish) ? this.skipGibberish(this.gibberish) : this.step();
            if (progress === "pending") return undefined;
        }
    }

    private get final(): boolean {
        return this.ending === "final";
    }

    // # Normal reading

    private step(): "pending" | undefined {
        const before = this.stack;
        // Gibberish starts at the metadata held before the unit, if any.
        const held = this.heldStart();
        const afterEraser = this.afterEraser;
        let read: { token?: Token; from: number } | "pending";
        try {
            read = this.nextToken();
        } catch (e) {
            if (!(e instanceof ReadError)) throw e;
            this.enterGibberish(before, e, held ?? this.pos);
            return;
        }
        if (read === "pending") return read;
        if (missing(read.token)) return;
        // No postfix follows RA or RI, whatever structure is open.
        if (afterEraser && isWord(read.token, "DE", "DA")) {
            this.enterGibberish(before, new ReadError(POSTFIX_AFTER_ERASER, read.token.span), held ?? read.from);
            return;
        }
        this.offerOrGibberish(read.token, held ?? read.from);
    }

    private get holdsMetadata(): boolean {
        return defined(this.scope) || this.pre.length > 0;
    }

    // Where the metadata held starts, if any.
    private heldStart(): number | undefined {
        const [held] = this.pre;
        return defined(held) ? (held.scope ?? held.meta).span[0] : this.scope?.span[0];
    }

    // The next token, or no token when the unit was metadata or RA. `from`: where the unit starts.
    private nextToken(): { token?: Token; from: number } | "pending" {
        const mode = this.mode;
        const spacesStart = this.pos;
        if (mode === "foreign") {
            const foreign = readForeign(this.text, this.pos, this.final);
            if (foreign.kind === "pending") return "pending";
            if (foreign.kind === "unclosed") {
                this.result = { kind: "error", message: foreign.message, span: foreign.span, warnings: this.warnings };
                return { from: foreign.span[0] };
            }
            if (foreign.kind === "error") throw new ReadError(foreign.message, foreign.span);
            const { warnings, ...token } = foreign;
            this.warnings.push(...warnings);
            this.pos = token.span[1];
            this.gaps = { start: token.span[0], before: spacesStart, previous: this.gaps };
            return { token, from: token.span[0] };
        }

        const result = readUnit(this.text, this.pos, this.final, mode === "spelling" ? "spelling" : "normal");
        if (result.kind === "pending") return "pending";
        this.warnings.push(...result.warnings);
        if (result.kind === "error") throw new ReadError(result.message, result.span);
        const from = result.span[0];
        this.pos = result.span[1];
        this.gaps = { start: from, before: spacesStart, previous: this.gaps };

        const unit = result.unit;
        const afterEraser = this.afterEraser;
        this.afterEraser = unit.kind === "sentence-eraser" || unit.kind === "chain-eraser";
        switch (unit.kind) {
            case "sentence-eraser":
                this.erase(unit.text, from);
                return { from };
            case "chain-eraser":
                return { token: this.eraserWithMetadata(result.span), from };
            case "syllable":
                return { token: { kind: "syllable", text: unit.text, span: result.span }, from };
            case "end":
                if (defined(this.scope)) throw new ReadError("DU must be followed by DI", this.scope.span);
                if (this.holdsMetadata) throw new ReadError("Metadata (DI) must be followed by a word", metadataSpan(this.pre) ?? result.span);
                return { token: { kind: "end", span: result.span }, from };
            case "word": {
                const token = this.withMetadata(unit.word, mode === "normal");
                // Metadata is held for the word after it, which still follows the eraser.
                if (missing(token)) this.afterEraser = afterEraser;
                return { token, from };
            }
        }
    }

    // The token of a word, with the metadata held before it. Metadata particles are held, and
    // give no token, unless they are quoted.
    private withMetadata(unitWord: Word, takesMetadata: boolean): Token | undefined {
        const word = wordToken(unitWord, []);
        if (takesMetadata && word.family === "DU") {
            if (defined(this.scope)) throw new ReadError("DU must be followed by DI", this.scope.span);
            this.scope = word.node;
            return undefined;
        }
        if (takesMetadata && word.family === "DI") {
            const meta = defined(this.scope) ? { scope: this.scope, meta: word.node } : { meta: word.node };
            this.pre = [...this.pre, meta];
            this.scope = undefined;
            return undefined;
        }
        if (defined(this.scope)) throw new ReadError("DU must be followed by DI", this.scope.span);
        const token = { ...word, pre: this.pre };
        this.pre = [];
        return token;
    }

    // RI, keeping the metadata held before it, which has nothing to apply to.
    private eraserWithMetadata(span: Span): Token {
        if (defined(this.scope)) throw new ReadError("DU must be followed by DI", this.scope.span);
        for (const { meta } of this.pre) this.warnings.push({ message: "Metadata (DI) cannot be attached to RI", span: meta.span });
        const token: Token = { kind: "chain-eraser", pre: this.pre, span };
        this.pre = [];
        return token;
    }

    // Offer a token to the stack, which changes only when every frame step succeeds.
    private offer(token: Token): void {
        const fed = feed(this.stack, token);
        if (fed.kind === "ended") {
            if (fed.leftover.kind !== "end") {
                const error = new ReadError(unmatched(fed.leftover), fed.leftover.span);
                throw fed.elidedCloser ? new FrameError(error, [], true) : error;
            }
            this.warnings.push(...fed.warnings);
            this.result = { kind: "tree", tree: isEmptyText(fed.node) ? {} : fed.node, warnings: this.warnings };
            return;
        }
        this.stack = fed.stack;
        this.warnings.push(...fed.warnings);
    }

    // Offer a token, turning to gibberish when it fits nowhere. The gibberish belongs to the
    // innermost text still open when the token failed: the token may have closed texts before
    // failing. It starts at the sentence being read before the token, even if the token closed
    // it. A token left over by the root text fails in the root text.
    private offerOrGibberish(token: Token, from: number, onError: Reading[] = this.stack): void {
        try {
            this.offer(token);
        } catch (e) {
            if (!(e instanceof ReadError)) throw e;
            const stack = this.failedIn(e, onError);
            // A token refused by a text around, after leaving a quote by eliding its CAI, stays
            // in the quote: the quote says why it cannot read it.
            const text = stack[innermostText(stack)];
            const leftQuote = e instanceof FrameError && e.elidedCloser && defined(e.refused) && text instanceof TextFrame;
            this.enterGibberish(stack, leftQuote ? new ReadError(text.refusalOf(e.refused), e.span) : e, from);
        }
    }

    // The stack down to the text a failed token belongs to. A quote elides its CAI before a token
    // only when a structure outside takes it: when the token fails after leaving a quote that
    // way, the quote stays open and the token belongs to it.
    private failedIn(error: ReadError, before: Reading[]): Reading[] {
        if (!(error instanceof FrameError)) return before.slice(0, 1);
        if (error.elidedCloser) return before;
        if (!error.frames.some(f => f instanceof TextFrame)) return before;
        const index = innermostText(error.frames);
        const text = error.frames[index];
        const reading = before[index];
        // The token closed the sentence before failing: the gibberish starts at that sentence.
        const closedSentence = text instanceof TextFrame && missing(text.open) && reading instanceof TextFrame && defined(reading.open);
        if (closedSentence) return before.slice(0, index + 1);
        return error.frames;
    }

    // # RA

    // RA read normally: the sentence being read is erased, kept if it reads to its end. Metadata
    // held is erased with it, and the sentence does not read to its end. The first sentence of a
    // paragraph is erased with its PO, even before it started.
    private erase(eraser: string, restEnd: number): void {
        const held = this.heldStart();
        this.pre = [];
        this.scope = undefined;
        const index = innermostText(this.stack);
        const text = this.textAt(index);
        const paragraph = paragraphStart(this.stack, index, held ?? restEnd, "closes");
        let erased: TextFrame;
        if (defined(paragraph)) {
            erased = text.erasedInvalid(this.rest(paragraph.restStart, restEnd), eraser, null, paragraph.starter);
        } else {
            const framesAbove = this.stack.length - 1 > index;
            const sentenceBeforeMetadata = defined(text.open) && defined(held);
            const closed = framesAbove && !sentenceBeforeMetadata ? this.tryClosingDownTo(index) : undefined;
            if (defined(closed) && defined(text.open)) {
                erased = closed.erasedLast(eraser);
            } else {
                // Not read to its end: replaced by its raw text, after its starter and its postfixes.
                const open = openSentence(this.stack, index, held ?? restEnd, "closes");
                erased = text.erasedInvalid(this.rest(open?.restStart ?? held ?? restEnd, restEnd), eraser, open?.starter ?? null);
            }
        }
        this.stack = [...this.stack.slice(0, index), erased];
    }

    // The text at `index` after closing every frame above it, as if the text ended here, or
    // undefined when a frame cannot close.
    private tryClosingDownTo(index: number): TextFrame | undefined {
        try {
            const text = closeDownTo(this.stack, index)[index];
            if (!(text instanceof TextFrame)) throw new Error("the innermost text is not a text frame");
            return text;
        } catch (e) {
            if (!(e instanceof ReadError)) throw e;
            return undefined;
        }
    }

    // # Gibberish

    private enterGibberish(stack: Reading[], error: ReadError, from: number): void {
        const text = innermostText(stack);
        const same = this.stack[text] === stack[text];
        const open = same ? openSentence(this.stack, text, from, "closes-without-elision") : undefined;
        const paragraph = same ? paragraphStart(this.stack, text, from, "closes-without-elision") : undefined;
        this.stack = stack;
        this.pre = [];
        this.scope = undefined;
        this.gibberish = { text, message: this.explained(error.message), span: error.span, from, open, paragraph };
        this.pos = from;
    }

    // Skip chunks up to the one ending the gibberish, starting with the chunk of the unit that
    // failed. When the rest cannot be decided yet, the reading resumes from the end of the last
    // chunk skipped.
    private skipGibberish(gibberish: Gibberish): "pending" | undefined {
        const src = new Source(this.text, this.final);
        const closer = CLOSERS[this.textAt(gibberish.text).context];
        for (let p = this.pos; ;) {
            let start = p;
            while (src.isSpaceChar(start)) start++;
            if (src.atEnd(start)) {
                if (!this.final) return this.pendingAt(p);
                this.endInGibberish(gibberish, start);
                return;
            }

            // Only RA or the closer after a space ends the gibberish.
            const afterSpace = start > 0 && src.isSpaceChar(start - 1);
            if (afterSpace) {
                const read = readUnit(this.text, p, this.final);
                if (read.kind === "pending") return this.pendingAt(p);
                const unit = read.kind === "unit" ? read.unit : undefined;
                if (unit?.kind === "sentence-eraser") {
                    this.eraseGibberish(gibberish, unit.text, read.span, read.span[0]);
                    return;
                }
                const isCloser = unit?.kind === "word" && unit.word.family === "Particle" && unit.word.word === closer;
                if (isCloser) {
                    this.closeGibberish(gibberish, wordToken(unit.word, []), read.span);
                    return;
                }
                if (unit?.kind === "word" && unit.word.family === "Particle") this.noteTrapped(gibberish, unit.word.word, read.span);
            }
            p = chunkEnd(src, start);
        }
    }

    // A word of the gibberish that closes a text around: an error for that text left unclosed
    // names it.
    private noteTrapped(gibberish: Gibberish, word: string, span: Span): void {
        const around = this.stack.slice(0, gibberish.text).some(f => f instanceof TextFrame && CLOSERS[f.context] === word);
        if (!around) return;
        const text = this.textAt(gibberish.text);
        const opener = this.stack[gibberish.text - 1]?.at ?? text.at;
        this.trapped = [...this.trapped, { closer: word, span, context: text.context, opener }];
    }

    // An error for a text left without its closer, naming that closer when it was read as
    // gibberish in a quote or parenthetical inside.
    private explained(message: string): string {
        const found = [...this.trapped].reverse().find(t => message.endsWith(`(missing ${t.closer})`));
        if (missing(found)) return message;
        const [x, y] = found.span;
        const [a, b] = found.opener;
        const needs = CLOSERS[found.context] ?? "";
        return `${message}: the ${found.closer} at [${x},${y}] is read as ungrammatical text in the ${found.context} opened at [${a},${b}], which needs its ${needs} first`;
    }

    private pendingAt(pos: number): "pending" {
        this.pos = pos;
        return "pending";
    }

    private eraseGibberish(gibberish: Gibberish, eraser: string, span: Span, restEnd: number): void {
        const text = this.textAt(gibberish.text);
        const open = gibberish.open ?? text.open;
        const po = text.paragraphStarter;
        const paragraph = gibberish.paragraph ?? (missing(open) && defined(po) ? { starter: po, restStart: gibberish.from } : undefined);
        const erased = defined(paragraph)
            ? text.erasedInvalid(this.rest(paragraph.restStart, restEnd), eraser, null, paragraph.starter)
            : text.erasedInvalid(this.rest(open?.restStart ?? gibberish.from, restEnd), eraser, open?.starter ?? null);
        this.stack = [...this.stack.slice(0, gibberish.text), erased];
        this.gibberish = undefined;
        this.pos = span[1];
        this.afterEraser = true;
    }

    // Keep the gibberish in its quote or parenthetical, then offer the token closing it. If that
    // fails, the text around is in gibberish.
    private closeGibberish(gibberish: Gibberish, token: Token, span: Span): void {
        const text = this.textAt(gibberish.text);
        const content = this.raw(text.open?.start ?? gibberish.from, span[0]);
        const outside = this.stack.slice(0, gibberish.text);
        this.stack = [...outside, text.withGibberish(content, gibberish.message)];
        // A failure found again in the text around, once this one closed, is warned once.
        const message = `Ungrammatical text in a ${text.context}: ${gibberish.message}`;
        const [start, end] = gibberish.span;
        if (!this.warnings.some(w => w.message === message && w.span[0] === start && w.span[1] === end)) {
            this.warnings.push({ message, span: gibberish.span });
        }
        this.gibberish = undefined;
        this.pos = span[1];
        this.afterEraser = false;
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

    // The text erased from `start` to `end`, verbatim: a unit starting at `start` takes the
    // characters read as spaces before it, back to the end of the unit before.
    private rest(start: number, end: number): string {
        let verbatimStart = start;
        for (let gap = this.gaps; defined(gap) && gap.start >= start; gap = gap.previous) {
            if (gap.start === start) verbatimStart = gap.before;
        }
        return this.raw(verbatimStart, end);
    }
}

// What happens to a postfix still open where the sentence stops: RA closes it as if the text
// ended; a word that fails closes it only when that elides no terminator, else it stays open,
// in the rest.
type OpenPostfix = "closes" | "closes-without-elision";

// The sentence being read in the text at `index`, its starter carrying the postfixes read to
// their end. The rest starts after them: at the postfix still open, else at `next`.
function openSentence(stack: Reading[], index: number, next: number, openPostfix: OpenPostfix): OpenSentence | undefined {
    const text = stack[index];
    if (!(text instanceof TextFrame) || missing(text.open)) return undefined;
    const open = text.open;
    const sentence = stack[index + 1];
    const withStarter = open.starter !== null && sentence instanceof SentenceFrame && defined(sentence.starter);
    if (!withStarter) return open;
    const at = (starter: Node, restStart: number): OpenSentence => ({ ...open, starter, restStart });

    // Past the postfixes: the rest starts after them.
    if (defined(sentence.restStart)) return at(sentence.starter, sentence.restStart);
    const child = stack[index + 2];
    if (missing(child)) return at(sentence.starter, next);
    // In a postfix: kept on the starter if it can close, else part of the rest.
    const closes = openPostfix === "closes" || !stack.slice(index + 2).some(frame => frame.elidesOnClose());
    if (sentence.awaiting === "post" && closes) {
        try {
            const closed = closeDownTo(stack, index + 1)[index + 1];
            if (closed instanceof SentenceFrame && defined(closed.starter)) return at(closed.starter, next);
        } catch (e) {
            if (!(e instanceof ReadError)) throw e;
        }
    }
    return at(sentence.starter, child.at[0]);
}

// The PO word of the paragraph whose first sentence has not started in the text at `index`, and
// where the rest erased with it starts. A postfix being read is kept on it as on a sentence
// starter.
interface ParagraphStart {
    starter: WordNode;
    restStart: number;
}

function paragraphStart(stack: Reading[], index: number, next: number, openPostfix: OpenPostfix): ParagraphStart | undefined {
    const text = stack[index];
    if (!(text instanceof TextFrame)) return undefined;
    const starter = text.paragraphStarter;
    if (missing(starter)) return undefined;
    const child = stack[index + 1];
    if (missing(child) || text.awaiting !== "post") return { starter, restStart: next };
    const closes = openPostfix === "closes" || !stack.slice(index + 1).some(frame => frame.elidesOnClose());
    if (closes) {
        try {
            const closed = closeDownTo(stack, index)[index];
            const po = closed instanceof TextFrame ? closed.paragraphStarter : undefined;
            if (defined(po)) return { starter: po, restStart: next };
        } catch (e) {
            if (!(e instanceof ReadError)) throw e;
        }
    }
    return { starter, restStart: child.at[0] };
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
    if (token.kind !== "word") return `Unexpected ${token.kind}`;
    const written = String(token.node.symbol ?? token.node.word ?? "");
    return UNMATCHED[token.family] ?? `Unexpected ${token.family} "${written}"`;
}
