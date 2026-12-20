// Divergences from the PEG grammar decided for the reader. `peg` is `{ tree }` or `{ error }`,
// `result` is the reader's result.

import * as parser from "../grammar/eberban.peggy.js";
import { read } from "./reader.ts";
import { DIGIT_WORDS, readUnit } from "./words.ts";
import { wordToken } from "./tokens.ts";
import { ELIDES_CAI } from "./frames/text.ts";
import { LETTERS } from "./letters.ts";

// The PEG elides CAI before these words, and before PA alone, without its verb.
const PEG_ELIDES_CAI = [...ELIDES_CAI, "PA"];

// The units of a text read alone, each with its family: a word's family, RA, RI, or "invalid"
// for a unit that cannot be read.
function units(text) {
    const found = [];
    for (let pos = 0; pos < text.length;) {
        const result = readUnit(text, pos, true);
        if (result.kind === "pending") break;
        if (result.kind === "error") {
            found.push({ family: "invalid", span: result.span, spaceBefore: true });
            pos = Math.max(result.span[1], pos + 1);
            continue;
        }
        if (result.unit.kind === "end") break;
        found.push({ family: unitFamily(result.unit), span: result.span, spaceBefore: result.spaceBefore });
        pos = Math.max(result.span[1], pos + 1);
    }
    return found;
}

function unitFamily(unit) {
    switch (unit.kind) {
        case "word":
            return wordToken(unit.word, []).family;
        case "sentence-eraser":
            return "RA";
        case "chain-eraser":
            return "RI";
        default:
            return unit.kind;
    }
}

const hasFamily = (text, ...families) => units(text).some(u => families.includes(u.family));
const startsWithFamily = (text, family) => units(text)[0]?.family === family;

// Whether a word of family `then` follows a word of family `first`.
function hasFamilyAfter(text, first, then) {
    const found = units(text);
    const index = found.findIndex(u => u.family === first);
    return index >= 0 && found.slice(index + 1).some(u => u.family === then);
}

// Whether a RA is written between a CE and the CEI after it.
function raInSpelling(text) {
    let spelling = false;
    for (const { family } of units(text)) {
        if (family === "CE") spelling = true;
        else if (family === "CEI") spelling = false;
        else if (spelling && family === "RA") return true;
    }
    return false;
}

// Whether a word of family `first` is directly followed by a word of one of `then`.
function hasFamilyPair(text, first, then) {
    const found = units(text);
    return found.some((u, i) => u.family === first && then.includes(found[i + 1]?.family));
}

// The ends of the words of one of `families` written after a space: closers of gibberish.
const spacedEnds = (text, ...families) => units(text).filter(u => u.spaceBefore && families.includes(u.family)).map(u => u.span[1]);

function hasGibberish(node) {
    if (Array.isArray(node)) return node.some(hasGibberish);
    if (typeof node !== "object" || node === null) return false;
    return node.kind === "Gibberish" || Object.values(node).some(hasGibberish);
}

// Whether some text erased as invalid passes `test`.
function erasedRest(node, test) {
    if (Array.isArray(node)) return node.some(n => erasedRest(n, test));
    if (typeof node !== "object" || node === null) return false;
    if (node.kind === "Erased Invalid" && test(node.rest)) return true;
    return Object.values(node).some(n => erasedRest(n, test));
}

// Whether the text of some quote starts with text erased as invalid that passes `test`.
function quoteStartsErased(node, test) {
    if (Array.isArray(node)) return node.some(n => quoteStartsErased(n, test));
    if (typeof node !== "object" || node === null) return false;
    const first = node.kind === "GrammaticalQuote" ? node.text?.paragraphs?.[0]?.sentences?.[0] : undefined;
    if (first?.kind === "Erased Invalid" && test(first.rest)) return true;
    return Object.values(node).some(n => quoteStartsErased(n, test));
}

// Whether some text erased as invalid outside every quote passes `test`.
function erasedRestOutsideQuotes(node, test) {
    if (Array.isArray(node)) return node.some(n => erasedRestOutsideQuotes(n, test));
    if (typeof node !== "object" || node === null || node.kind === "GrammaticalQuote") return false;
    if (node.kind === "Erased Invalid" && test(node.rest)) return true;
    return Object.values(node).some(n => erasedRestOutsideQuotes(n, test));
}

// The nodes of text erased as invalid, in text order.
function erasedNodes(node, found = []) {
    if (Array.isArray(node)) {
        for (const n of node) erasedNodes(n, found);
        return found;
    }
    if (typeof node !== "object" || node === null) return found;
    if (node.kind === "Erased Invalid") found.push(node);
    for (const value of Object.values(node)) erasedNodes(value, found);
    return found;
}

// Whether some text erased as invalid fails, read alone, with an error starting with `message`.
function erasesFailure(tree, message) {
    return erasedNodes(tree).some(node => {
        const result = read(`a ${node.rest}`);
        return result.kind === "error" && result.message.startsWith(message);
    });
}

// Whether the PEG kept erased text inside a quote that the reader closed: some text the reader
// erased holds a quote that reads, alone, up to a spaced CAI.
function reopensQuote(pegTree, tree) {
    if (!quotesErasure(pegTree)) return false;
    return erasedNodes(tree).some(node => spacedEnds(node.rest, "CAI").some(end => read(`a ${node.rest.slice(0, end)}`).kind === "tree"));
}

// Whether the PEG, reading the text before some CAI, elided a CAI where the reader keeps the
// quote open: that CAI then closes nothing for the PEG.
function closesElidedQuote(text) {
    return units(text).some(u => {
        if (u.family !== "CAI") return false;
        const before = text.slice(0, u.span[0]);
        const result = read(before);
        return result.kind === "tree" && decidedDivergence(before, pegResult(before), result) === ELIDED_ONLY_ABOVE;
    });
}

function pegResult(text) {
    try {
        const { warnings: _, ...tree } = parser.parse(text);
        return { tree };
    } catch (e) {
        if (e instanceof Error) return { error: e.message };
        throw e;
    }
}

function quotesErasure(node) {
    if (Array.isArray(node)) return node.some(quotesErasure);
    if (typeof node !== "object" || node === null) return false;
    if (node.kind === "GrammaticalQuote" && erasedNodes(node.text).length > 0) return true;
    return Object.values(node).some(quotesErasure);
}

// Whether some text erased as invalid holds a quote or parenthetical that kept gibberish up to
// its spaced closer.
function erasesQuotedGibberish(tree) {
    return erasedNodes(tree).some(node => spacedEnds(node.rest, "CAI", "DAI").some(end => {
        const result = read(`a ${node.rest.slice(0, end)}`);
        return result.kind === "tree" && hasGibberish(result.tree);
    }));
}

// Whether the reader's RA erased postfixes of a starter that the PEG kept by ending them before
// the word that failed: an erased text of the PEG is a shorter end of the reader's, which starts
// with them.
function erasesUnclosedPostfixes(pegTree, tree) {
    const pegErased = erasedNodes(pegTree);
    return erasedNodes(tree).some((node, i) => {
        const peg = pegErased[i];
        if (peg === undefined || peg.rest === node.rest || !node.rest.endsWith(peg.rest)) return false;
        return Array.isArray(peg.starter?.post) && ["DE", "DA"].includes(units(node.rest)[0]?.family);
    });
}

// Whether the reader kept on an erased starter a parenthetical holding no sentence, which the PEG
// moved to the erased text: an erased text of the reader is a shorter end of the PEG's, which
// starts with its DA.
function keepsEmptyParenthetical(pegTree, tree) {
    const pegErased = erasedNodes(pegTree);
    return erasedNodes(tree).some((node, i) => {
        const peg = pegErased[i];
        if (peg === undefined || peg.rest === node.rest || !peg.rest.endsWith(node.rest)) return false;
        const post = node.starter?.post ?? [];
        return units(peg.rest)[0]?.family === "DA" && post.some(p => p.kind === "Parenthetical" && p.content?.paragraphs === null);
    });
}

// The chains erased by RI, and whether a BI negates the rest of a chain.
function riErasures(node) {
    if (Array.isArray(node)) return node.reduce((n, item) => n + riErasures(item), 0);
    if (typeof node !== "object" || node === null) return 0;
    const own = Array.isArray(node.erased) ? node.erased.length : 0;
    return own + Object.values(node).reduce((n, value) => n + riErasures(value), 0);
}

function hasWideNegation(node) {
    if (Array.isArray(node)) return node.some(hasWideNegation);
    if (typeof node !== "object" || node === null) return false;
    return node.wide_negation !== undefined || Object.values(node).some(hasWideNegation);
}

// The characters read as spaces and the hesitations (n alone) at the start and at the end of a text.
const WORD_CHARS = `${LETTERS}0-9‐-`;
const SPACE_ENDS = new RegExp(`^(?:[^${WORD_CHARS}]+|n+(?![${WORD_CHARS}]))+|(?:[^${WORD_CHARS}]+|(?<![${WORD_CHARS}])n+)+$`, "gi");

// The tree with the characters read as spaces and the hesitations trimmed from each erased text.
function withTrimmedRests(node) {
    if (Array.isArray(node)) return node.map(withTrimmedRests);
    if (typeof node !== "object" || node === null) return node;
    const entries = Object.entries(node).map(([key, value]) => [key, withTrimmedRests(value)]);
    const trimmed = Object.fromEntries(entries);
    if (node.kind === "Erased Invalid") trimmed.rest = node.rest.replace(SPACE_ENDS, "");
    return trimmed;
}

// Whether the reader's RA erased a PO and its postfixes with the first sentence of a paragraph.
function erasesParagraphStart(node) {
    if (Array.isArray(node)) return node.some(erasesParagraphStart);
    if (typeof node !== "object" || node === null) return false;
    return node.paragraph !== undefined || Object.values(node).some(erasesParagraphStart);
}

// Whether the PEG elided the CAI of an empty quote.
function elidesEmptyQuote(node) {
    if (Array.isArray(node)) return node.some(elidesEmptyQuote);
    if (typeof node !== "object" || node === null) return false;
    if (node.kind === "GrammaticalQuote" && node.end?.elided === true && isEmptyQuoteText(node.text)) return true;
    return Object.values(node).some(elidesEmptyQuote);
}

function isEmptyQuoteText(text) {
    return typeof text === "object" && text !== null && text.paragraphs === null && text.flags == null;
}

// A sentence list where invalid text erased without a starter follows a sentence kept: the PEG
// ends the sentence where the invalid text starts.
function splitsErasure(node) {
    if (Array.isArray(node)) return node.some(splitsErasure);
    if (typeof node !== "object" || node === null) return false;
    if (Array.isArray(node.sentences)) {
        const split = node.sentences.some((s, i) => {
            const before = node.sentences[i - 1];
            return s?.kind === "Erased Invalid" && s.starter === null && before !== undefined && !("eraser" in before);
        });
        if (split) return true;
    }
    return Object.values(node).some(splitsErasure);
}

// The tree without the postfixes posted twice: a postfix whose own last postfix is the next one in
// the list, a PEG bug where a cached result is mutated, loses that last postfix.
function withoutDoublePosts(node) {
    if (Array.isArray(node)) return node.map(withoutDoublePosts);
    if (typeof node !== "object" || node === null) return node;
    const copy = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, withoutDoublePosts(value)]));
    if (!Array.isArray(copy.post)) return copy;
    copy.post = copy.post.map((p, i) => {
        const inner = p?.verb?.post;
        const next = copy.post[i + 1];
        if (!Array.isArray(inner) || next === undefined || JSON.stringify(inner.at(-1)) !== JSON.stringify(next)) return p;
        const { post: _, ...verb } = p.verb;
        const kept = inner.slice(0, -1);
        return { ...p, verb: kept.length > 0 ? { ...verb, post: kept } : verb };
    });
    return copy;
}

// Whether a FI bind is negated by BI: the PEG takes the BI into the chain inside the bind before,
// expects a verb after it, and fails.
function negatesBind(node) {
    if (Array.isArray(node)) return node.some(negatesBind);
    if (typeof node !== "object" || node === null) return false;
    if (node.wide_negation !== undefined && node.start?.family === "FI") return true;
    return Object.values(node).some(negatesBind);
}

// Whether some node carries metadata (DI, DU before it, DE, DA after it).
function hasMetadata(node) {
    if (Array.isArray(node)) return node.some(hasMetadata);
    if (typeof node !== "object" || node === null) return false;
    if (Array.isArray(node.pre) || Array.isArray(node.post)) return true;
    return Object.values(node).some(hasMetadata);
}

// The tree with the TI word of each digit removed, as the PEG builds it.
// The tree without the TI word of each digit, kept when it is not the word of the digit's symbol.
function withoutDigitWords(node) {
    if (Array.isArray(node)) return node.map(withoutDigitWords);
    if (typeof node !== "object" || node === null) return node;
    const entries = Object.entries(node).filter(([key, value]) => !(key === "word" && "symbol" in node && value === DIGIT_WORDS[node.symbol]));
    return Object.fromEntries(entries.map(([key, value]) => [key, withoutDigitWords(value)]));
}

function sortedJson(node) {
    return JSON.stringify(node, (_, value) =>
        typeof value === "object" && value !== null && !Array.isArray(value)
            ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]))
            : value);
}

const UNMATCHED_RESUME = "Failed to resume binding";
const NO_VERB = "A chain must contain at least one (non erased) verb";
const RI_METADATA = "Metadata (DI) cannot be attached to RI";
const EMPTY_QUOTE_NOT_CLOSED = /^Ungrammatical text in a quote: \w+ cannot come right after CA:/;
const UNCLOSED_EMPTY_QUOTE = "Unclosed quote (missing cai)";
const ERASED_NEEDS_STARTER = "After erasing a sentence with RA, the following sentence starter cannot be elided";
const UNCLOSED_SPELLING = "Unclosed spelling quote (missing cei)";
const NOT_SYLLABLE = "Expected a syllable, or CEI to close the spelling quote";
const UNCLOSED_FOREIGN = "Unclosed foreign quote (missing ])";
const COMPOUND_PREFIX_HYPHEN = /^Hyphen is not allowed (inside the EN\/ER prefix|after the e\/EN\/ER prefix) of a compound/;const UNCLOSED_PARENTHETICAL = "Unclosed parenthetical (missing dai)";
const UNMATCHED_CLOSER = /^There is no \w+ scope still open for this \w+ to attach to/;
const NUMBER_ORDER = "Numbers parts must follow order";
const END_OF_INPUT = "Expected end of input";
const ELIDED_ONLY_ABOVE = "a terminator is elided only when a structure above takes the word";

// Decided differences that can be removed from the trees: each turns the PEG's tree and the
// reader's into the same form.
const REMOVABLE = [
    { reason: "a digit carries its TI word", peg: tree => tree, reader: withoutDigitWords },
    { reason: "an erased text keeps the characters read as spaces and the hesitations at its ends", peg: withTrimmedRests, reader: withTrimmedRests },
    { reason: "the PEG posts an interjection twice", peg: withoutDoublePosts, reader: tree => tree },
];

// The reason the reader differs from the PEG on this text, or undefined when it must not differ.
// When both build a tree, the removable differences are removed from both first: the trees left
// must be the same, or differ by a structural reason.
export function decidedDivergence(text, peg, result) {
    if (peg.tree === undefined || result.kind !== "tree") return structuralDivergence(text, peg, result);
    if (sortedJson(peg.tree) === sortedJson(result.tree)) return undefined;
    // The rests are trimmed below: the reader's must be the text as written.
    if (!restsAsWritten(text, result.tree)) return undefined;
    let pegTree = peg.tree;
    let tree = result.tree;
    const removed = [];
    for (const { reason, peg: fromPeg, reader: fromReader } of REMOVABLE) {
        const cleanPeg = fromPeg(pegTree);
        const clean = fromReader(tree);
        if (sortedJson(cleanPeg) !== sortedJson(pegTree) || sortedJson(clean) !== sortedJson(tree)) removed.push(reason);
        pegTree = cleanPeg;
        tree = clean;
    }
    if (removed.length > 0 && sortedJson(pegTree) === sortedJson(tree)) return removed[0];
    const reason = structuralDivergence(text, { ...peg, tree: pegTree }, { ...result, tree });
    // A structural reason does not cover the sentences after the last one it can concern, in
    // both trees: a reason may move some of them into a quote.
    if (reason === undefined) return undefined;
    const pegEnd = plainEnd(pegTree);
    const end = plainEnd(tree);
    const length = Math.min(pegEnd.length, end.length);
    return sortedJson(pegEnd.slice(pegEnd.length - length)) === sortedJson(end.slice(end.length - length)) ? reason : undefined;
}

// Whether each text the reader erased as invalid is written as is in the text, followed by
// characters read as spaces and its RA.
function restsAsWritten(text, tree) {
    const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return erasedNodes(tree).every(node => new RegExp(`${escape(node.rest)}[^${WORD_CHARS}]*${escape(String(node.eraser))}`, "i").test(text));
}

// Kinds of node a decided structural difference can concern.
const CONCERNED_KINDS = ["GrammaticalQuote", "Parenthetical", "Gibberish", "ForeignQuote", "Foreign Quote"];

// Whether a decided structural difference can concern this sentence: erased, or holding a quote, a
// parenthetical, gibberish or a chain erased by RI.
function concerned(node) {
    if (Array.isArray(node)) return node.some(concerned);
    if (typeof node !== "object" || node === null) return false;
    if ("eraser" in node || "erased" in node || CONCERNED_KINDS.includes(node.kind)) return true;
    return Object.values(node).some(concerned);
}

// The sentences after the last one a decided structural difference can concern.
function plainEnd(tree) {
    const sentences = (tree.paragraphs ?? []).flatMap(p => p.sentences ?? []);
    let start = sentences.length;
    while (start > 0 && !concerned(sentences[start - 1])) start--;
    return sentences.slice(start);
}

// The reason the reader differs from the PEG by a difference that cannot be removed from the trees.
function structuralDivergence(text, peg, result) {
    if (result.kind === "tree" && startsWithFamily(text, "RA")) return "RA at the start of the text erases nothing";
    if (result.kind === "tree" && hasGibberish(result.tree)) return "quotes and parentheticals keep the text they cannot read";
    if (result.kind === "tree" && result.warnings.some(w => EMPTY_QUOTE_NOT_CLOSED.test(w.message))) return "an empty quote is written ca cai";
    if (result.kind === "tree" && erasedRest(result.tree, rest => hasFamilyAfter(rest, "CE", "RA"))) return "RA is a syllable in a spelling quote";
    if (result.kind === "error" && result.message.startsWith(NOT_SYLLABLE) && hasFamilyAfter(text, "CE", "RA")) return "RA is a syllable in a spelling quote";
    // The PEG read the CAI of `ca cai` as the first text of the quote, erased with it.
    if (result.kind === "tree" && peg.tree !== undefined && quoteStartsErased(peg.tree, rest => startsWithFamily(rest, "CAI"))) return "an empty quote is written ca cai";
    if (result.kind === "tree" && result.warnings.some(w => w.message === RI_METADATA)) return "metadata before RI stays on the erased chain";
    if (peg.error !== undefined) {
        if (result.kind !== "tree") return undefined;
        if (peg.error.startsWith(ERASED_NEEDS_STARTER)) return "CAI, written or elided, may follow an erased sentence";
        if (UNMATCHED_CLOSER.test(peg.error) && hasFamily(text, "RA")) return "RA erases a word that fits nowhere";
        if (raInSpelling(text)) return "RA is a syllable in a spelling quote";
        if (peg.error.startsWith(NUMBER_ORDER) && hasFamily(text, "RA")) return "RA erases a number with misordered parts";
        if (peg.error.startsWith(NO_VERB) && negatesBind(result.tree)) return "the PEG reads BI before FI as negating a step";
        // The PEG keeps the paragraph of the PO erased, without a sentence.
        if (peg.error.startsWith(NO_VERB) && erasesParagraphStart(result.tree)) return "RA on the first sentence of a paragraph erases its PO";
        if (peg.error.startsWith(UNMATCHED_RESUME) && /[0-9]/.test(text)) return "PA resumes a digit with its TI word";
        if (peg.error.startsWith(UNMATCHED_RESUME) && hasMetadata(result.tree)) return "PA ignores attached metadata";
        if (peg.error.startsWith(UNMATCHED_RESUME) && hasFamily(text, "RI")) return "PA ignores chains erased by RI";
        if (peg.error.startsWith(UNMATCHED_RESUME) && erasesFailure(result.tree, UNMATCHED_RESUME)) return "RA erases a PA that resumes nothing";
        if (erasesFailure(result.tree, peg.error)) return "RA recovers from an error of the sentence it erases";
        // The PEG elided CAI right after CA, then failed on the word after the empty quote.
        if (hasFamilyPair(text, "CA", PEG_ELIDES_CAI)) return "an empty quote is written ca cai";
        if (peg.error.startsWith(END_OF_INPUT) && closesElidedQuote(text)) return ELIDED_ONLY_ABOVE;
        return undefined;
    }
    if (result.kind === "tree" && hasWideNegation(peg.tree) && riErasures(peg.tree) < riErasures(result.tree)) return "the PEG drops a chain erased by RI before BI";
    if (result.kind === "error" && result.message === UNCLOSED_EMPTY_QUOTE) return "an empty quote is written ca cai";
    // The PEG erased text that opens a quote or parenthetical: RA was read inside it.
    if (result.kind === "error" && erasedRest(peg.tree, rest => hasFamily(rest, "CA", "DA"))) return "RA never leaves a quote or parenthetical";
    // The PEG elided CAI before a word from its family alone, then erased that word outside the
    // quote; the reader keeps it in the quote, as no structure outside takes it.
    if (result.kind === "tree" && hasFamily(text, "CA") && erasedRestOutsideQuotes(peg.tree, rest => PEG_ELIDES_CAI.includes(units(rest)[0]?.family))) {
        return ELIDED_ONLY_ABOVE;
    }
    // The PEG, failing on the sentence, erased up to a RA inside a foreign quote that was closed
    // after it: the text it erased opens a foreign quote, before or after its `[`. The reader
    // reads the sentence on, to its end or to an error of its own.
    if (peg.tree !== undefined && erasedRest(peg.tree, rest => {
        if (units(rest).at(-1)?.family === "CO") return true;
        const alone = read(`a ${rest}`);
        return alone.kind === "error" && alone.message === UNCLOSED_FOREIGN;
    })) return "RA inside a foreign quote is raw text";
    if (result.kind === "tree" && reopensQuote(peg.tree, result.tree)) return "a CAI that closed a quote stays its closer";
    if (result.kind === "tree" && splitsErasure(peg.tree)) return "RA erases the whole current sentence";
    if (result.kind === "tree" && erasesFailure(result.tree, NUMBER_ORDER)) return "RA erases a number with misordered parts";
    if (result.kind === "tree" && erasesQuotedGibberish(result.tree)) return "quotes and parentheticals keep the text they cannot read";
    if (result.kind === "tree" && erasesParagraphStart(result.tree)) return "RA on the first sentence of a paragraph erases its PO";
    if (result.kind === "tree" && erasesUnclosedPostfixes(peg.tree, result.tree)) return "RA erases postfixes no word closed";
    if (result.kind === "tree" && keepsEmptyParenthetical(peg.tree, result.tree)) return "an erased starter keeps a parenthetical holding no sentence";
    if (elidesEmptyQuote(peg.tree)) return "an empty quote is written ca cai";
    if (result.kind === "error" && result.message === UNCLOSED_SPELLING && hasFamily(text, "RA")) return "RA is a syllable in a spelling quote";
    if (result.kind === "error" && result.message === UNCLOSED_PARENTHETICAL && hasFamily(text, "RA")) return "RA in a parenthetical erases inside it only";
    if (result.kind === "error" && result.message === UNCLOSED_FOREIGN) return "an unclosed foreign quote leaves the text unfinished";
    // The PEG's hyphen handling: it reads words the morphology refuses.
    if (result.kind === "error" && COMPOUND_PREFIX_HYPHEN.test(result.message)) return "a hyphen is refused in or right after a compound prefix";
    if (result.kind === "error" && /is not a valid word inside a compound/.test(result.message) && /(^|[^a-z])en[a-z]/i.test(text)) {
        return "enXX always reads the compound prefix en";
    }
    if (result.kind === "error" && /-[nlr]/i.test(text)) return "a root never starts with a sonorant, even after a hyphen";
    return undefined;
}
