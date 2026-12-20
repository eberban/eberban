// Reading of the next unit of text in normal mode: spaces, then one word or one eraser.
//
// Words are native words (roots and particles), compounds, freeform variables, borrowings and
// digits. Reading a word never depends on the grammar around it: the letters alone decide where a
// word ends. The rules mirror the morphology section of eberban.peggy, with the same messages.
//
// Each method reads one rule at a position and returns what it read with the position after it,
// or undefined when the rule does not match there. A forbidden pattern throws a ReadError: it is
// wrong wherever it appears, so no other reading is tried.

import {
    hasInitialShape, hasMedialShape, invalidPair, isConsonant, isConsonantSonorantMedial, isLiquid,
    isSonorant, isVoicedInitial, isVowel,
} from "./letters.ts";
import { PastLimit, Source } from "./source.ts";
import type { Letter, Span } from "./source.ts";
import { defined, missing } from "./util.ts";

export type Word = NativeWord | Compound | Freeform | Digit;

export interface NativeWord {
    family: "Particle" | "Root";
    word: string;
    span: Span;
}

export interface Compound {
    family: "Compound";
    prefix: string;
    content: Word[];
    postfix?: "e";
    span: Span;
}

export interface Freeform {
    family: "FFVariable" | "Borrowing";
    prefix: "i" | "u";
    content: string;
    span: Span;
}

// A digit reads as its TI word; `symbol` keeps how it is written.
export interface Digit {
    family: "TI";
    word: string;
    symbol: string;
    span: Span;
}

export type Unit =
    | { kind: "word"; word: Word }
    // One or more `ra`, each group separated by spaces: "ra ra".
    | { kind: "sentence-eraser"; text: string }
    | { kind: "chain-eraser" }
    // A syllable of a spelling quote.
    | { kind: "syllable"; text: string }
    | { kind: "end" };

export interface Warning {
    message: string;
    span: Span;
}

export class ReadError extends Error {
    readonly span: Span;

    constructor(message: string, span: Span) {
        super(message);
        this.span = span;
    }
}

export type UnitResult =
    // `spaceBefore`: at least one space separates the unit from what precedes it.
    | { kind: "unit"; unit: Unit; span: Span; spaceBefore: boolean; warnings: Warning[] }
    // The text ends before the unit can be decided; wait for more input.
    | { kind: "pending" }
    | { kind: "error"; message: string; span: Span; warnings: Warning[] };

// Read the unit starting at `pos`, skipping the spaces before it. In a spelling quote, units are
// syllables, and CEI closing the quote.
export function readUnit(text: string, pos: number, final: boolean, mode: "normal" | "spelling" = "normal"): UnitResult {
    const source = new Source(text, final);
    const reader = new WordReader(source);
    try {
        const result = mode === "spelling" ? reader.spellingUnit(pos) : reader.unit(pos);
        if (source.needsMoreInput) return { kind: "pending" };
        return { kind: "unit", ...result, warnings: reader.warnings };
    } catch (e) {
        if (source.needsMoreInput) return { kind: "pending" };
        if (!(e instanceof ReadError)) throw e;
        return { kind: "error", message: e.message, span: e.span, warnings: reader.warnings };
    }
}

interface Read<T> {
    value: T;
    end: number;
}

const H_BETWEEN_VOWELS = "h can only appear between vowels";

// Words are read recursively: longer words and deeper compounds are refused. A compound is not
// limited in length, each word in it is.
const MAX_WORD_LENGTH = 200;
const WORD_TOO_LONG = `Word too long (more than ${MAX_WORD_LENGTH} characters)`;
const MAX_COMPOUND_DEPTH = 100;
const COMPOUND_TOO_DEEP = `Compound too deeply nested (more than ${MAX_COMPOUND_DEPTH} levels)`;

const HYPHEN_PRE_WORD = "Hyphen is not allowed at the start of a word";
const HYPHEN_POST_WORD = "Hyphen is not allowed at the end of a word";
const HYPHEN_AFTER_INITIAL = `Hyphen is not allowed after an initial pair or consonant.
If needed, hyphen after the following vowel if the word is made of multiple syllables`;
const HYPHEN_BEFORE_FINAL_SONORANT = `Hyphen is not allowed before final sonorant as the syllable ends after it.
If needed, hyphen before this syllable.`;
const HYPHEN_AFTER_MEDIAL = `Hyphen is not allowed after a medial pair XY or triplet XYZ.
If needed, try X-Y or X-YZ`;

// What differs between freeform variables (prefix i) and borrowings (prefix u).
const FREEFORMS = {
    i: {
        family: "FFVariable",
        preHyphen: "Hyphen is not allowed before the i prefix of a freeform variable",
        prefixHyphen: "Hyphen is not allowed after the i prefix of a freeform variable, you can use space instead",
        samePrefix: `Freeform variables with content starting with i are required to start with a space without hyphen ("i i...")`,
    },
    u: {
        family: "Borrowing",
        preHyphen: "Hyphen is not allowed before the u prefix of a borrowing",
        prefixHyphen: "Hyphen is not allowed after the u prefix of a borrowing, you can use space instead",
        samePrefix: `Borrowings with content starting with u are required to start with a space without hyphen ("u u...")`,
    },
} as const;

class WordReader {
    readonly warnings: Warning[] = [];
    private readonly src: Source;
    private compoundDepth = 0;

    constructor(src: Source) {
        this.src = src;
    }

    // # Units

    unit(pos: number): { unit: Unit; span: Span; spaceBefore: boolean } {
        // A digit is decided at its symbol: a hyphen right after it is warned here, as a minus sign.
        const afterDigit = pos > 0 && this.src.isDigit(pos - 1) ? this.hyphenWarning(pos, MINUS_SIGN) : pos;
        const spaces = this.spaces(afterDigit);
        const start = spaces.end;
        if (this.src.atEnd(start)) return { unit: { kind: "end" }, span: [start, start], spaceBefore: spaces.space };

        // The start of the text counts as a space.
        if (spaces.space || start === 0) {
            const eraser = this.sentenceEraser(start) ?? this.chainEraser(start);
            if (defined(eraser)) return { unit: eraser.value, span: [start, eraser.end], spaceBefore: true };
        }

        const word = this.attempt(() => this.word(start));
        if (missing(word)) return this.fail(`"${this.chunk(start)}" is not a valid word${this.whyInvalid(start)}`, start, this.chunkEnd(start));
        // A digit's node spans its symbol, without a hyphen before it.
        return { unit: { kind: "word", word: word.value }, span: [word.value.span[0], word.end], spaceBefore: spaces.space };
    }

    spellingUnit(pos: number): { unit: Unit; span: Span; spaceBefore: boolean } {
        const spaces = this.spaces(pos);
        const start = spaces.end;
        if (this.src.atEnd(start)) return { unit: { kind: "end" }, span: [start, start], spaceBefore: spaces.space };

        const cei = this.closingCEI(start);
        if (defined(cei)) {
            const word: Word = { family: "Particle", word: "cei", span: [start, cei] };
            return { unit: { kind: "word", word }, span: word.span, spaceBefore: spaces.space };
        }

        const onset = this.attempt(() => this.initialPair(start)) ?? this.consonant(start);
        const onsetValue = missing(onset) ? "" : "value" in onset ? onset.value : onset.letter;
        const vowels = this.vhowels(onset?.end ?? start);
        if (missing(vowels)) return this.fail("Expected a syllable, or CEI to close the spelling quote", start, this.chunkEnd(start));
        return { unit: { kind: "syllable", text: onsetValue + vowels.value }, span: [start, vowels.end], spaceBefore: spaces.space };
    }

    // The particle cei at pos, returning the position after it.
    private closingCEI(pos: number): number | undefined {
        let end = pos;
        for (const expected of "cei") {
            const l = this.src.letter(this.src.skipHyphen(end));
            if (l?.letter !== expected) return undefined;
            end = l.end;
        }
        const after = this.hyphenWarning(end, HYPHEN_POST_WORD, p => this.postWord(p));
        return this.postWord(after) ? after : undefined;
    }

    // Spaces, and the hesitations (a lone n) between them. `space` is false when nothing was read.
    spaces(pos: number): { end: number; space: boolean } {
        let end = this.spaceChars(pos);
        if (end === pos) return { end, space: false };
        for (;;) {
            const n = this.src.letter(end);
            if (n?.letter !== "n" || !(this.src.isSpaceChar(n.end) || this.src.atEnd(n.end))) break;
            end = this.spaceChars(n.end);
        }
        return { end, space: true };
    }

    private spaceChars(pos: number): number {
        let end = pos;
        while (this.src.isSpaceChar(end)) {
            const c = this.src.char(end) ?? "";
            if ("qwxy".includes(c.toLowerCase())) this.warn(`${c} is not an Eberban letter and is read as a space`, end, end + 1);
            if ("/+*".includes(c) && this.afterDigit(end)) this.warn(MATH_SYMBOLS, end, end + 1);
            end++;
        }
        return end;
    }

    // Whether a digit comes before pos, with only plain spaces between.
    private afterDigit(pos: number): boolean {
        let p = pos - 1;
        while (p >= 0 && this.src.char(p) === " ") p--;
        return defined(DIGIT_WORDS[this.src.char(p) ?? ""]);
    }

    // One or more `ra`, written together or separated by spaces, followed by a space.
    private sentenceEraser(pos: number): Read<Unit> | undefined {
        const groups: string[] = [];
        let end = pos;
        for (let p = pos; ;) {
            const group = this.syllables(p, "r", "a");
            if (missing(group) || !this.spaceOrEnd(group.end)) break;
            groups.push(...group.value);
            end = group.end;
            const next = this.peek(() => this.spaces(end));
            if (missing(next) || !next.space) break;
            p = next.end;
        }
        if (groups.length === 0) return undefined;
        return { value: { kind: "sentence-eraser", text: groups.join(" ") }, end };
    }

    private chainEraser(pos: number): Read<Unit> | undefined {
        const ri = this.syllables(pos, "r", "i");
        if (missing(ri) || ri.value.length !== 1 || !this.spaceOrEnd(ri.end)) return undefined;
        return { value: { kind: "chain-eraser" }, end: ri.end };
    }

    // Repeated two-letter syllables, such as "rara".
    private syllables(pos: number, c: string, v: string): Read<string[]> | undefined {
        const value: string[] = [];
        let end = pos;
        for (;;) {
            const first = this.src.letter(end);
            if (first?.letter !== c) break;
            const second = this.src.letter(first.end);
            if (second?.letter !== v) break;
            value.push(c + v);
            end = second.end;
        }
        return value.length === 0 ? undefined : { value, end };
    }

    private spaceOrEnd(pos: number): boolean {
        return this.src.isSpaceChar(pos) || this.src.atEnd(pos);
    }

    // # Words

    // The first letter decides the kind of word: e starts a compound, i a freeform variable, u a
    // borrowing, a, o and n a particle; another consonant starts a root, or a particle when no
    // root reads there.
    private word(pos: number): Read<Word> | undefined {
        const start = this.src.skipHyphen(pos);
        if (this.src.isDigit(start)) return this.digit(pos);
        const first = this.src.letter(start);
        if (missing(first)) return undefined;
        switch (first.letter) {
            case "h":
                return this.fail(H_BETWEEN_VOWELS, first.start, first.end);
            case "e":
                return this.compound(pos);
            case "i":
            case "u": {
                const prefix = first.letter;
                return this.bounded(pos, () => this.freeform(pos, prefix));
            }
            case "a":
            case "o":
            case "n":
                return this.bounded(pos, () => this.particleWord(pos));
            default:
                return this.bounded(pos, () => this.nativeWord(pos));
        }
    }

    private digit(pos: number): Read<Digit> {
        const start = this.hyphenWarning(pos, MINUS_SIGN);
        const symbol = this.src.char(start) ?? "";
        const word = DIGIT_WORDS[symbol] ?? this.fail(`No TI word for digit ${JSON.stringify(symbol)}`, start, start + 1);
        return { value: { family: "TI", word, symbol, span: [start, start + 1] }, end: start + 1 };
    }

    private rootWord(pos: number): Read<NativeWord> | undefined {
        const form = this.rootForm(pos);
        if (missing(form) || !this.postWord(form.end)) return undefined;
        return { value: { family: "Root", word: form.value, span: [pos, form.end] }, end: form.end };
    }

    private particleWord(pos: number): Read<NativeWord> | undefined {
        const start = this.hyphenWarning(pos, HYPHEN_PRE_WORD);
        const form = this.attempt(() => this.particleCV(start)) ?? this.attempt(() => this.particleNAOX(start));
        if (missing(form)) return undefined;
        const end = this.hyphenWarning(form.end, HYPHEN_POST_WORD, p => this.postWord(p));
        if (!this.postWord(end)) return undefined;
        return { value: { family: "Particle", word: form.value, span: [pos, end] }, end };
    }

    private nativeWord(pos: number): Read<NativeWord> | undefined {
        return this.attempt(() => this.rootWord(pos)) ?? this.attempt(() => this.particleWord(pos));
    }

    // What may follow a word: a consonant other than a sonorant (starting the next word), a digit,
    // a space or the end of the text.
    private postWord(pos: number): boolean {
        const l = this.src.letter(pos);
        if (defined(l)) return isConsonant(l.letter) && !isSonorant(l.letter);
        return this.src.isDigit(pos) || this.spaceOrEnd(pos);
    }

    // # Roots

    private rootForm(pos: number): Read<string> | undefined {
        if (this.src.letterIn(pos, "nrl")) return undefined;
        const start = this.hyphenWarning(pos, HYPHEN_PRE_WORD);

        const pair = this.pair(start);
        if (defined(pair) && this.medialPair(start) !== undefined) {
            this.fail(
                `"${pair.x}${pair.y}" is a medial pair, not a valid root start. Roots start with a single consonant or an initial pair; medial pairs only appear between vowels.`,
                start, pair.end,
            );
        }

        const form = this.attempt(() => this.rootCVX(start))
            ?? this.attempt(() => this.rootCVS(start))
            ?? this.attempt(() => this.rootCCVX(start));
        if (missing(form)) return undefined;
        return { value: form.value, end: this.hyphenWarning(form.end, HYPHEN_POST_WORD, p => this.postWord(p)) };
    }

    // Consonant, vowels, at least one more syllable, optional final sonorant.
    private rootCVX(pos: number): Read<string> | undefined {
        const onset = this.consonant(pos);
        if (missing(onset)) return undefined;
        const vowels = this.vhowels(this.hyphenWarning(onset.end, HYPHEN_AFTER_INITIAL));
        if (missing(vowels)) return undefined;
        const body = this.rootBody(vowels.end);
        if (body.value === "") return undefined;
        const final = this.finalSonorant(body.end);
        return { value: onset.letter + vowels.value + body.value + final.value, end: final.end };
    }

    // Consonant, vowels, final sonorant.
    private rootCVS(pos: number): Read<string> | undefined {
        const onset = this.consonant(pos);
        if (missing(onset)) return undefined;
        const vowels = this.vhowels(this.hyphenWarning(onset.end, HYPHEN_AFTER_INITIAL));
        if (missing(vowels)) return undefined;
        const final = this.finalSonorant(vowels.end);
        if (final.value === "") return undefined;
        return { value: onset.letter + vowels.value + final.value, end: final.end };
    }

    // Initial pair, vowels, more syllables, optional final sonorant.
    private rootCCVX(pos: number): Read<string> | undefined {
        this.hyphenInInitialPairWarning(pos);
        const onset = this.initialPair(pos);
        if (missing(onset)) return undefined;
        const vowels = this.vhowels(this.hyphenWarning(onset.end, HYPHEN_AFTER_INITIAL));
        if (missing(vowels)) return undefined;
        const body = this.rootBody(vowels.end);
        const final = this.finalSonorant(body.end);
        return { value: onset.value + vowels.value + body.value + final.value, end: final.end };
    }

    // Syllables after the first one: a medial pair, a triplet or a single sonorant, then vowels.
    private rootBody(pos: number): Read<string> {
        let value = "";
        let end = pos;
        for (;;) {
            const syllable = this.attempt(() => this.rootMedialThenVhowels(end)) ?? this.attempt(() => this.sonorantThenVhowels(end));
            if (missing(syllable)) break;
            value += syllable.value;
            end = syllable.end;
        }
        this.invalidMedialPair(end);
        return { value, end };
    }

    private rootMedialThenVhowels(pos: number): Read<string> | undefined {
        let start = pos;
        const hyphen = this.src.hyphen(pos);
        if (defined(hyphen) && this.peek(() => this.rootMedialOrTriplet(hyphen)) !== undefined) {
            this.warn("Hyphen is not allowed before a medial pair XY or triplet XYZ.\nIf needed, try X-Y or X-YZ", pos, hyphen);
            start = hyphen;
        }
        const cluster = this.rootMedialOrTriplet(start);
        if (missing(cluster)) return undefined;
        const vowels = this.vhowels(this.hyphenWarning(cluster.end, HYPHEN_AFTER_MEDIAL));
        if (missing(vowels)) return undefined;
        return { value: cluster.value + vowels.value, end: vowels.end };
    }

    private rootMedialOrTriplet(pos: number): Read<string> | undefined {
        if (!this.src.letterIn(pos, "nrl")) {
            const triplet = this.attempt(() => this.triplet(pos, "root"));
            if (defined(triplet)) return triplet;
        }
        return this.medialPair(pos);
    }

    // After a vowel in a root, a pair that is neither medial nor an initial pair starting the next
    // word.
    private invalidMedialPair(pos: number): void {
        const pair = this.pair(pos);
        if (missing(pair) || isSonorant(pair.x) || hasInitialShape(pair.x, pair.y)) return;
        this.fail(
            `"${pair.x}${pair.y}" is not a valid pair inside a root: it is neither a medial pair nor an initial pair starting the next word`,
            pos, pair.end,
        );
    }

    private finalSonorant(pos: number): Read<string> {
        const start = this.hyphenWarning(pos, HYPHEN_BEFORE_FINAL_SONORANT, p => this.src.letterIn(p, "nrl"));
        const sonorant = this.sonorant(start);
        if (missing(sonorant)) return { value: "", end: pos };
        return { value: sonorant.letter, end: sonorant.end };
    }

    // A sonorant not followed by another sonorant, then vowels.
    private sonorantThenVhowels(pos: number): Read<string> | undefined {
        const sonorant = this.sonorant(this.src.skipHyphen(pos));
        if (missing(sonorant) || this.src.letterIn(sonorant.end, "nrl")) return undefined;
        const start = this.hyphenWarning(
            sonorant.end, "Hyphen is not allowed after a medial sonorant.\nIf needed, hyphen before the sonorant",
            p => this.vowel(p) !== undefined,
        );
        const vowels = this.vhowels(start);
        if (missing(vowels)) return undefined;
        return { value: sonorant.letter + vowels.value, end: vowels.end };
    }

    // # Particles

    // Consonant then vowels.
    private particleCV(pos: number): Read<string> | undefined {
        const onset = this.consonant(pos);
        if (missing(onset) || isSonorant(onset.letter)) return undefined;
        const vowels = this.vhowels(this.hyphenWarning(onset.end, HYPHEN_AFTER_INITIAL));
        if (missing(vowels) || this.medialPair(vowels.end) !== undefined) return undefined;
        return { value: onset.letter + vowels.value, end: vowels.end };
    }

    // Particle starting with n, a or o: vowels, sonorant syllables, optional final sonorant.
    private particleNAOX(pos: number): Read<string> | undefined {
        const first = this.src.letter(pos);
        let value = "";
        let start = pos;
        if (first?.letter === "n") {
            value = "n";
            start = this.hyphenWarning(first.end, HYPHEN_AFTER_INITIAL);
        } else if (first?.letter !== "a" && first?.letter !== "o") {
            return undefined;
        }
        const vowels = this.vhowels(start);
        if (missing(vowels)) return undefined;
        value += vowels.value;
        let end = vowels.end;
        for (;;) {
            const syllable = this.attempt(() => this.sonorantThenVhowels(end));
            if (missing(syllable)) break;
            value += syllable.value;
            end = syllable.end;
        }

        const s1 = this.sonorant(end);
        const s2 = s1 && this.sonorant(this.src.skipHyphen(s1.end));
        if (defined(s1) && defined(s2)) {
            this.fail(
                `"${s1.letter}${s2.letter}": two sonorants cannot follow each other in a particle (words starting with n, a or o are always particles, never roots)`,
                s1.start, s2.end,
            );
        }

        const final = this.finalSonorant(end);
        if (this.medialPair(final.end) !== undefined) return undefined;
        return { value: value + final.value, end: final.end };
    }

    // # Compounds

    private compound(pos: number): Read<Compound> | undefined {
        const start = this.hyphenWarning(pos, HYPHEN_PRE_WORD);
        if (this.src.letterIn(start, "i")) return undefined;
        return this.compoundInner(start);
    }

    // Prefix e (or i when attached to an outer prefix), followed by n for three words, r for any
    // number of words closed by a standalone e, or nothing for two words.
    private compoundInner(pos: number): Read<Compound> | undefined {
        const vowel = this.src.letter(pos);
        if (vowel?.letter !== "e" && vowel?.letter !== "i") return undefined;
        if (this.compoundDepth >= MAX_COMPOUND_DEPTH) return this.fail(COMPOUND_TOO_DEEP, vowel.start, vowel.end);
        this.compoundDepth++;
        try {
            return this.compoundLevel(pos, vowel);
        } finally {
            this.compoundDepth--;
        }
    }

    private compoundLevel(pos: number, vowel: Letter): Read<Compound> {
        let prefix = vowel.letter;
        let end = vowel.end;
        const hyphen = this.src.hyphen(end);
        const size = this.src.letter(hyphen ?? end);
        if (size?.letter === "n" || size?.letter === "r") {
            if (defined(hyphen)) this.fail("Hyphen is not allowed inside the EN/ER prefix of a compound", end, hyphen);
            if (this.src.letterIn(size.end, "i")) {
                const sized = `${vowel.letter}${size.letter}`;
                this.warn(`Compound prefix: write "${sized}e" instead of "${sized}i"`, size.start, size.end);
            }
            prefix += size.letter;
            end = size.end;
        }
        const afterPrefix = this.src.hyphen(end);
        if (defined(afterPrefix)) this.fail("Hyphen is not allowed after the e/EN/ER prefix of a compound, you can use space instead", end, afterPrefix);

        if (prefix.endsWith("r")) return this.compoundN(pos, prefix, end);

        const content: Word[] = [];
        for (let i = 0; i < (prefix.endsWith("n") ? 3 : 2); i++) {
            const word = this.compoundWord(end);
            content.push(word.value);
            end = word.end;
        }
        return { value: { family: "Compound", prefix, content, span: [pos, end] }, end };
    }

    private compoundN(pos: number, prefix: string, contentStart: number): Read<Compound> {
        const content: Word[] = [];
        let end = contentStart;
        for (;;) {
            const close = this.attempt(() => this.compoundNEnd(end));
            if (defined(close)) {
                end = close;
                break;
            }
            const word = this.compoundWord(end);
            content.push(word.value);
            end = word.end;
        }

        const [first] = content;
        if (missing(first)) return this.fail("Empty compounds are not allowed", pos, end);
        const vowel = prefix.slice(0, 1);
        if (content.length === 1) {
            this.warn(`Don't use compounds of size 1, directly use the word "${stringifyWord(first)}" instead`, pos, end);
        } else if (content.length === 2) {
            this.warn(`Use fixed-size compound "${stringifyCompound(vowel, content)}" instead`, pos, end);
        } else if (content.length === 3) {
            this.warn(`Use fixed-size compound "${stringifyCompound(vowel + "n", content)}" instead`, pos, end);
        }
        return { value: { family: "Compound", prefix, content, postfix: "e", span: [pos, end] }, end };
    }

    // The standalone e closing a compound of any size, returning the position after it.
    private compoundNEnd(pos: number): number | undefined {
        const spaces = this.spaces(pos);
        if (!spaces.space) return undefined;
        const e = this.src.letter(this.hyphenWarning(spaces.end, HYPHEN_PRE_WORD));
        if (e?.letter !== "e") return undefined;
        const end = this.hyphenWarning(e.end, HYPHEN_POST_WORD, p => this.postWord(p));
        return this.spaceOrEnd(end) ? end : undefined;
    }

    private compoundWord(pos: number): Read<Word> {
        const spaces = this.spaces(pos);
        if (spaces.space && this.src.letterIn(spaces.end, "i")) {
            this.fail(
                "The 'i' compound prefix must be attached to the outer prefix (write 'ei', not 'e i'). To write it out fully, use 'e e'.",
                pos, spaces.end,
            );
        }
        if (this.src.atEnd(spaces.end)) {
            this.fail(
                "Compound is incomplete. If compound contains a borrowing, be sure to end the borrowing with a space to mark its end",
                pos, spaces.end,
            );
        }
        const word = this.attempt(() => this.compoundInner(spaces.end))
            ?? this.bounded(spaces.end, () => this.attempt(() => this.freeform(spaces.end, "u")) ?? this.nativeWord(spaces.end));
        if (missing(word)) {
            const message = `"${this.chunk(spaces.end)}" is not a valid word inside a compound${this.whyInvalid(spaces.end)}`;
            return this.fail(message, spaces.end, this.chunkEnd(spaces.end));
        }
        return word;
    }

    // # Freeform variables and borrowings

    // Prefix i or u, optionally a space, then any syllables up to the next space.
    private freeform(pos: number, prefix: "i" | "u"): Read<Freeform> | undefined {
        const kind = FREEFORMS[prefix];
        const start = this.hyphenWarning(pos, kind.preHyphen, p => this.src.letterIn(p, prefix));
        const letter = this.src.letter(start);
        if (letter?.letter !== prefix) return undefined;

        let contentStart: number;
        const spaces = this.spaces(letter.end);
        if (spaces.space) {
            contentStart = this.hyphenWarning(spaces.end, kind.prefixHyphen);
        } else {
            contentStart = this.hyphenWarning(letter.end, kind.prefixHyphen);
            const hyphen = this.src.hyphen(contentStart);
            if (this.src.letterIn(hyphen ?? contentStart, prefix)) {
                this.warn(kind.samePrefix, contentStart, hyphen ?? contentStart);
                contentStart = hyphen ?? contentStart;
            }
        }

        const content = this.freeformContent(contentStart);
        if (missing(content)) return undefined;
        const end = this.hyphenWarning(content.end, HYPHEN_POST_WORD, p => this.postWord(p));
        if (!this.spaceOrEnd(end)) return undefined;
        return { value: { family: kind.family, prefix, content: content.value, span: [pos, end] }, end };
    }

    private freeformContent(pos: number): Read<string> | undefined {
        let value = "";
        let start = pos;
        const lead = this.attempt(() => this.freeformConsonants(pos));
        if (defined(lead)) {
            value = lead.value;
            start = this.hyphenWarning(lead.end, HYPHEN_AFTER_MEDIAL);
        } else {
            const h = this.src.letter(pos);
            if (h?.letter === "h") {
                value = "h";
                start = this.hyphenWarning(h.end, "Hyphen cannot appear after h.\nIf needed and possible, hyphen at the end of this syllable");
            }
        }

        const vowels = this.vhowels(start);
        if (missing(vowels)) return undefined;
        value += vowels.value;
        let end = vowels.end;
        for (;;) {
            const syllable = this.attempt(() => {
                const consonants = this.freeformConsonants(end);
                const vowels = consonants && this.vhowels(consonants.end);
                return consonants && vowels && { value: consonants.value + vowels.value, end: vowels.end };
            });
            if (missing(syllable)) break;
            value += syllable.value;
            end = syllable.end;
        }

        const finalStart = this.hyphenWarning(
            end, "Hyphen is not allowed before final consonant as the syllable ends after it.\nIf needed, hyphen before this syllable.",
            p => this.consonant(p) !== undefined,
        );
        const final = this.consonant(finalStart);
        if (missing(final)) return { value, end };
        if (this.consonant(this.src.skipHyphen(final.end)) !== undefined) {
            this.fail("Borrowing/freeform can end with at most 1 consonant", final.start, this.src.skipHyphen(final.end));
        }
        return { value: value + final.letter, end: final.end };
    }

    // Consonants between two vowels of a freeform: a triplet, a medial pair, a sonorant or m
    // followed by any consonant, an initial pair or a single consonant.
    private freeformConsonants(pos: number): Read<string> | undefined {
        const triplet = this.attempt(() => this.triplet(pos, "freeform"));
        if (defined(triplet)) return triplet;
        const medial = this.medialPair(pos);
        if (defined(medial)) return medial;

        const first = this.src.letter(pos);
        if (defined(first) && "nrlm".includes(first.letter)) {
            const second = this.consonant(this.src.skipHyphen(first.end));
            if (defined(second)) return { value: first.letter + second.letter, end: second.end };
        }

        const start = this.src.skipHyphen(pos);
        let onset: Read<string> | undefined;
        if (this.peek(() => this.initialPair(start)) !== undefined) {
            this.hyphenInInitialPairWarning(start);
            onset = this.initialPair(start);
        } else {
            const consonant = this.consonant(start);
            onset = consonant && { value: consonant.letter, end: consonant.end };
        }
        if (missing(onset)) return undefined;
        const end = this.hyphenWarning(
            onset.end,
            "Hyphen is not allowed after an initial pair or consonant.\nIf needed and possible, hyphen before the pair or consonant; or after the following vowel",
            p => this.vowel(p) !== undefined,
        );
        return { value: onset.value, end };
    }

    // # Vowels

    // Vowels, possibly with h between two of them.
    private vhowels(pos: number): Read<string> | undefined {
        const h = this.src.letter(pos);
        if (h?.letter === "h") this.fail(H_BETWEEN_VOWELS, h.start, h.end);
        const first = this.vowels(pos);
        if (missing(first)) return undefined;
        let value = first.value;
        let end = first.end;
        for (;;) {
            const h = this.src.letter(this.src.skipHyphen(end));
            if (h?.letter !== "h") break;
            if (this.vowel(this.src.skipHyphen(h.end)) === undefined) this.fail(H_BETWEEN_VOWELS, h.start, h.end);
            const more = this.vowels(this.hyphenWarning(h.end, "Hyphen should appear before h (where the syllable starts)"));
            if (missing(more)) break;
            value += "h" + more.value;
            end = more.end;
        }
        return { value, end };
    }

    private vowels(pos: number): Read<string> | undefined {
        const first = this.vowel(pos);
        if (missing(first)) return undefined;
        let value = first.letter;
        let end = first.end;
        for (;;) {
            const next = this.vowel(this.src.skipHyphen(end));
            if (missing(next)) break;
            if (value.endsWith(next.letter)) this.fail("Hyphen cannot be used between 2 instances of the same vowel", pos, next.end);
            value += next.letter;
            end = next.end;
        }
        return { value, end };
    }

    // # Consonant clusters

    // Two consonants, possibly with a hyphen between them.
    private pair(pos: number): { x: string; y: string; end: number } | undefined {
        const x = this.consonant(pos);
        const y = x && this.consonant(this.src.skipHyphen(x.end));
        return x && y && { x: x.letter, y: y.letter, end: y.end };
    }

    private medialPair(pos: number): Read<string> | undefined {
        const pair = this.pair(pos);
        if (missing(pair) || hasInitialShape(pair.x, pair.y)) return undefined;
        const invalid = invalidPair(pair.x, pair.y);
        if (defined(invalid)) this.fail(invalid, pos, pair.end);
        if (!hasMedialShape(pair.x, pair.y)) return undefined;
        return { value: pair.x + pair.y, end: pair.end };
    }

    // An initial pair, not followed by a third consonant.
    private initialPair(pos: number): Read<string> | undefined {
        const pair = this.pair(pos);
        if (missing(pair) || !hasInitialShape(pair.x, pair.y)) return undefined;
        const invalid = invalidPair(pair.x, pair.y);
        if (defined(invalid)) this.fail(invalid, pos, pair.end);
        if (this.consonant(pair.end) !== undefined) return undefined;
        return { value: pair.x + pair.y, end: pair.end };
    }

    private hyphenInInitialPairWarning(pos: number): void {
        const x = this.consonant(pos);
        const hyphen = x && this.src.hyphen(x.end);
        if (defined(hyphen) && this.consonant(hyphen) !== undefined) this.warn("Hyphen is not allowed inside an initial pair", pos, hyphen);
    }

    // Three consonants XYZ. Valid shapes: XY medial and YZ initial; XY medial or initial, Y not
    // m nor a sonorant, and Z a liquid; in freeforms only, X a sonorant and YZ an initial or
    // consonant + sonorant medial pair. Any other triplet is an error.
    private triplet(pos: number, kind: "root" | "freeform"): Read<string> | undefined {
        const x = this.consonant(pos);
        const xEnd = x && this.src.skipHyphen(x.end);
        const y = defined(xEnd) ? this.consonant(xEnd) : undefined;
        if (missing(x) || missing(y)) return undefined;
        const yzHyphen = this.src.hyphen(y.end);
        const z = this.consonant(yzHyphen ?? y.end);
        if (missing(z)) return undefined;

        const fourth = this.consonant(z.end);
        if (x.end === y.start && y.end === z.start && defined(fourth)) {
            this.fail("Up to 3 consonants (triplet) can appear in a row", pos, fourth.end);
        }

        const consume = (): Read<string> => {
            if (defined(yzHyphen)) this.warn("In triplet, XY-Z is not allowed. If needed change to X-YZ", y.end, yzHyphen);
            return { value: x.letter + y.letter + z.letter, end: z.end };
        };

        const xyMedial = this.medialPair(pos) !== undefined;
        if (xyMedial && isVoicedInitial(y.letter, z.letter)) return consume();
        const xyOnset = xyMedial || isVoicedInitial(x.letter, y.letter);
        if (xyOnset && y.letter !== "m" && !isSonorant(y.letter) && isLiquid(z.letter)) return consume();

        if (kind === "freeform" && isSonorant(x.letter)) {
            const yz = [y.letter, z.letter] as const;
            if (x.end === y.start && !hasInitialShape(...yz) && !isConsonantSonorantMedial(...yz)) {
                this.fail(
                    `In triplet XYZ where X is a sonorant, YZ must be an initial pair or a consonant-sonorant medial pair, but ${y.letter}${z.letter} isn't`,
                    pos, z.end,
                );
            }
            return consume();
        }

        if (xyOnset && y.letter === "m") {
            this.fail(`Triplet XYZ where Y is m is not allowed (m + sonorant is hard to utter), but is ${x.letter}m${z.letter}`, pos, z.end);
        }
        if (kind === "root") {
            if (!xyOnset) this.fail(`In roots, triplet XYZ requires XY to be a medial pair or an initial pair, but ${x.letter}${y.letter} isn't`, pos, z.end);
            this.fail(
                `Triplet XYZ ${x.letter}${y.letter}${z.letter} doesn't fit any valid shape: either XY is a medial pair with YZ an initial pair, or XY is a medial/initial pair with Z a liquid (r or l)`,
                pos, z.end,
            );
        }
        if (!xyOnset) {
            this.fail(`Triplet XYZ requires XY to be a medial pair, an initial pair, or X to be a sonorant, but ${x.letter}${y.letter} isn't`, pos, z.end);
        }
        this.fail(`Triplet XYZ ${x.letter}${y.letter}${z.letter} doesn't fit any valid shape`, pos, z.end);
    }

    // # Letters

    private vowel(pos: number): Letter | undefined {
        const l = this.src.letter(pos);
        return defined(l) && isVowel(l.letter) ? l : undefined;
    }

    private consonant(pos: number): Letter | undefined {
        const l = this.src.letter(pos);
        return defined(l) && isConsonant(l.letter) ? l : undefined;
    }

    private sonorant(pos: number): Letter | undefined {
        const l = this.src.letter(pos);
        return defined(l) && isSonorant(l.letter) ? l : undefined;
    }

    // The reason a chunk that is not a word fails, when it is a borrowing with no vowel (`ul`).
    private whyInvalid(pos: number): string {
        const chunk = this.chunk(this.src.skipHyphen(pos)).toLowerCase();
        if (!chunk.startsWith("u") || /[aeiou]/.test(chunk.slice(1))) return "";
        return ": u starts a borrowing, which needs a vowel after u";
    }

    // Text from pos up to the next space, for error messages.
    private chunk(pos: number): string {
        return this.src.text.slice(pos, this.chunkEnd(pos));
    }

    private chunkEnd(pos: number): number {
        let end = pos;
        while (!this.src.atEnd(end) && !this.src.isSpaceChar(end)) end++;
        return Math.max(end, pos + 1);
    }

    // # Plumbing

    private warn(message: string, start: number, end: number): void {
        this.warnings.push({ message, span: [start, end] });
    }

    private fail(message: string, start: number, end: number): never {
        throw new ReadError(message, [start, end]);
    }

    // A hyphen at pos is not allowed: warn and skip it, when `after` holds right after it.
    private hyphenWarning(pos: number, message: string, after?: (pos: number) => boolean): number {
        const end = this.src.hyphen(pos);
        if (missing(end) || (defined(after) && !after(end))) return pos;
        this.warn(message, pos, end);
        return end;
    }

    // Read a word starting at pos, refused when reading it looks past MAX_WORD_LENGTH characters.
    private bounded<T>(pos: number, read: () => T): T {
        const limit = pos + MAX_WORD_LENGTH + 1;
        try {
            return this.src.within(limit, read);
        } catch (e) {
            if (e instanceof PastLimit) return this.fail(WORD_TOO_LONG, pos, limit);
            throw e;
        }
    }

    // Read with a rule that may not match; its warnings are kept only when it does.
    private attempt<T>(read: () => T | undefined): T | undefined {
        const mark = this.warnings.length;
        const result = read();
        if (missing(result)) this.warnings.length = mark;
        return result;
    }

    // Check whether a rule matches without keeping its warnings.
    private peek<T>(read: () => T | undefined): T | undefined {
        const mark = this.warnings.length;
        const result = read();
        this.warnings.length = mark;
        return result;
    }
}

export const DIGIT_WORDS: Readonly<Record<string, string>> = {
    "0": "ti", "1": "te", "2": "ta", "3": "to", "4": "tu", "5": "tie", "6": "tia", "7": "tio", "8": "tiu", "9": "tei",
};

const MINUS_SIGN = `Eberban doesn't support minus sign symbol and this is considered an hyphen, which is not allowed here.
Use particle "joi" to make a number negative, or use appropriate verb to perform substraction.`;
const MATH_SYMBOLS = `Eberban doesn't support math symbols, which are considered spaces.
Uuse appropriate verb to perform mathematical operation.`;

// How a word is written, to suggest replacements in warnings. A compound prefix attached to the
// outer prefix keeps its i vowel; a standalone one is spelled with e.
export function stringifyWord(word: Word, attached = false): string {
    switch (word.family) {
        case "Compound": {
            const prefix = attached ? word.prefix : word.prefix.replace(/^i/, "e");
            return stringifyCompound(prefix, word.content, word.postfix);
        }
        case "FFVariable":
        case "Borrowing":
            return word.content.startsWith(word.prefix) ? `${word.prefix}.${word.content}` : `${word.prefix}${word.content}`;
        case "Root":
        case "Particle":
            return word.word;
        case "TI":
            return word.symbol;
    }
}

// A first component with an i prefix stays attached when the outer prefix ends with e.
export function stringifyCompound(prefix: string, content: Word[], postfix?: string): string {
    const [first, ...rest] = content;
    if (missing(first)) return prefix;
    const head = first.family === "Compound" && first.prefix.startsWith("i") && prefix.endsWith("e")
        ? prefix + stringifyWord(first, true)
        : `${prefix} ${stringifyWord(first)}`;
    return [head, ...rest.map(w => stringifyWord(w)), ...(defined(postfix) ? [postfix] : [])].join(" ");
}
