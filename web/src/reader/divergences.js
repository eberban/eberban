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

const NO_VERB = "A chain must contain at least one (non erased) verb";
const RI_METADATA = "Metadata (DI) cannot be attached to RI";
const EMPTY_QUOTE_NOT_CLOSED = /^Ungrammatical text in a quote: \w+ cannot come right after CA:/;
const UNCLOSED_EMPTY_QUOTE = "Unclosed quote (missing cai)";
const ERASED_NEEDS_STARTER = "After erasing a sentence with RA, the following sentence starter cannot be elided";
const UNCLOSED_SPELLING = "Unclosed spelling quote (missing cei)";
const NOT_SYLLABLE = "Expected a syllable, or CEI to close the spelling quote";
const UNCLOSED_PARENTHETICAL = "Unclosed parenthetical (missing dai)";
const UNMATCHED_CLOSER = /^There is no \w+ scope still open for this \w+ to attach to/;
const LEADING_RA = /^(ra)+(\s|$)/;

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
        if (peg.error.startsWith(NO_VERB) && negatesBind(result.tree)) return "the PEG reads BI before FI as negating a step";
        return undefined;
    }
    if (result.kind === "tree" && postsTwice(peg.tree)) return "the PEG posts an interjection twice";
    if (result.kind === "error" && result.message === UNCLOSED_EMPTY_QUOTE) return "an empty quote is written ca cai";
    // The PEG erased text that opens a quote or parenthetical: RA was read inside it.
    if (result.kind === "error" && erasedRest(peg.tree, /\b(ca|da)\b/)) return "RA never leaves a quote or parenthetical";
    if (result.kind === "tree" && splitsErasure(peg.tree)) return "RA erases the whole current sentence";
    if (result.kind === "error" && result.message === UNCLOSED_SPELLING && /\bra\b/.test(text)) return "RA is a syllable in a spelling quote";
    if (result.kind === "error" && result.message === UNCLOSED_PARENTHETICAL && /\bra\b/.test(text)) return "RA in a parenthetical erases inside it only";
    return undefined;
}
