// Divergences from the PEG grammar decided for the reader. `peg` is `{ tree }` or `{ error }`,
// `result` is the reader's result.

function hasGibberish(node) {
    if (Array.isArray(node)) return node.some(hasGibberish);
    if (typeof node !== "object" || node === null) return false;
    return node.kind === "Gibberish" || Object.values(node).some(hasGibberish);
}

// Whether some text erased as invalid matches `pattern`.
function erasedRest(node, pattern) {
    if (Array.isArray(node)) return node.some(n => erasedRest(n, pattern));
    if (typeof node !== "object" || node === null) return false;
    if (node.kind === "Erased Invalid" && pattern.test(node.rest)) return true;
    return Object.values(node).some(n => erasedRest(n, pattern));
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

// Whether a postfix list holds a postfix whose own last postfix is the next one in the list: a PEG
// bug, where a cached result is mutated.
function postsTwice(node) {
    if (Array.isArray(node)) return node.some(postsTwice);
    if (typeof node !== "object" || node === null) return false;
    if (Array.isArray(node.post)) {
        const twice = node.post.some((p, i) => {
            const inner = p?.verb?.post;
            const next = node.post[i + 1];
            return Array.isArray(inner) && next !== undefined && JSON.stringify(inner.at(-1)) === JSON.stringify(next);
        });
        if (twice) return true;
    }
    return Object.values(node).some(postsTwice);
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
function withoutDigitWords(node) {
    if (Array.isArray(node)) return node.map(withoutDigitWords);
    if (typeof node !== "object" || node === null) return node;
    const entries = Object.entries(node).filter(([key]) => !(key === "word" && "symbol" in node));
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
const UNCLOSED_PARENTHETICAL = "Unclosed parenthetical (missing dai)";
const UNMATCHED_CLOSER = /^There is no \w+ scope still open for this \w+ to attach to/;
const LEADING_RA = /^(ra)+(\s|$)/;
const NUMBER_ORDER = "Numbers parts must follow order";

// The reason the reader differs from the PEG on this text, or undefined when it must not differ.
export function decidedDivergence(text, peg, result) {
    if (result.kind === "tree" && LEADING_RA.test(text)) return "RA at the start of the text erases nothing";
    if (result.kind === "tree" && hasGibberish(result.tree)) return "quotes and parentheticals keep the text they cannot read";
    if (result.kind === "tree" && result.warnings.some(w => EMPTY_QUOTE_NOT_CLOSED.test(w.message))) return "an empty quote is written ca cai";
    if (result.kind === "tree" && erasedRest(result.tree, /\bce\b.*\bra\b/)) return "RA is a syllable in a spelling quote";
    if (result.kind === "error" && result.message.startsWith(NOT_SYLLABLE) && /\bce\b.*\bra\b/.test(text)) return "RA is a syllable in a spelling quote";
    if (result.kind === "tree" && peg.tree !== undefined && erasedRest(peg.tree, /^cai\b/)) return "an empty quote is written ca cai";
    if (result.kind === "tree" && result.warnings.some(w => w.message === RI_METADATA)) return "metadata before RI stays on the erased chain";
    if (peg.error !== undefined) {
        if (result.kind !== "tree") return undefined;
        if (peg.error.startsWith(ERASED_NEEDS_STARTER)) return "CAI, written or elided, may follow an erased sentence";
        if (UNMATCHED_CLOSER.test(peg.error) && /\bra\b/.test(text)) return "RA erases a word that fits nowhere";
        if (peg.error.startsWith(NUMBER_ORDER) && /\bra\b/.test(text)) return "RA erases a number with misordered parts";
        if (peg.error.startsWith(NO_VERB) && negatesBind(result.tree)) return "the PEG reads BI before FI as negating a step";
        if (peg.error.startsWith(UNMATCHED_RESUME) && /[0-9]/.test(text)) return "PA resumes a digit with its TI word";
        if (peg.error.startsWith(UNMATCHED_RESUME) && hasMetadata(result.tree)) return "PA ignores attached metadata";
        if (peg.error.startsWith(UNMATCHED_RESUME) && /\bri\b/.test(text)) return "PA ignores chains erased by RI";
        return undefined;
    }
    if (result.kind === "tree" && postsTwice(peg.tree)) return "the PEG posts an interjection twice";
    if (result.kind === "error" && result.message === UNCLOSED_EMPTY_QUOTE) return "an empty quote is written ca cai";
    // The PEG erased text that opens a quote or parenthetical: RA was read inside it.
    if (result.kind === "error" && erasedRest(peg.tree, /\b(ca|da)\b/)) return "RA never leaves a quote or parenthetical";
    if (result.kind === "tree" && splitsErasure(peg.tree)) return "RA erases the whole current sentence";
    if (result.kind === "error" && result.message === UNCLOSED_SPELLING && /\bra\b/.test(text)) return "RA is a syllable in a spelling quote";
    if (result.kind === "error" && result.message === UNCLOSED_PARENTHETICAL && /\bra\b/.test(text)) return "RA in a parenthetical erases inside it only";
    if (result.kind === "error" && result.message === UNCLOSED_FOREIGN) return "an unclosed foreign quote leaves the text unfinished";
    if (result.kind === "tree" && /[0-9]/.test(text) && sortedJson(withoutDigitWords(result.tree)) === sortedJson(peg.tree)) {
        return "a digit carries its TI word";
    }
    return undefined;
}
