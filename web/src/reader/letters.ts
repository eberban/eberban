// Eberban letters, their categories, and the consonant pairs they form (refgram morphonology).
//
// Pairs are checked on two letters regardless of any hyphen between them: the word reader skips
// hyphens and decides separately whether one is allowed there.

import { defined } from "./util.ts";

export const VOWELS = "ieaou";
export const SONORANTS = "nrl";
export const CONSONANTS = "mpbfvtdszcjkgnrl";

// Every letter the reader recognizes; q, w, x and y are read as spaces.
export const LETTERS = "abcdefghijklmnoprstuvz";

const VOICED = "bdgvzj";
const UNVOICED = "ptkfsc";
const PLOSIVES = "tdkgpb";
const SIBILANTS = "csjz";
const LIQUIDS = "lr";
const OTHERS = "pbtdvfkgm";

const is = (set: string) => (x: string | undefined): boolean => defined(x) && x.length === 1 && set.includes(x);

export const isLetter = is(LETTERS);
export const isVowel = is(VOWELS);
export const isSonorant = is(SONORANTS);
export const isConsonant = is(CONSONANTS);
export const isLiquid = is(LIQUIDS);
export const isSibilant = is(SIBILANTS);
const isVoiced = is(VOICED);
const isUnvoiced = is(UNVOICED);
const isPlosive = is(PLOSIVES);
const isOther = is(OTHERS);

// Shape of an initial pair, the only pairs that can start a word: a plosive, f or v followed by a
// sibilant, or a sibilant followed by another consonant that is neither a sibilant nor a sonorant.
export function hasInitialShape(x: string, y: string): boolean {
    return ((isPlosive(x) || x === "f" || x === "v") && isSibilant(y)) || (isSibilant(x) && isOther(y));
}

// Initial pair shape with matching voicing, the second half of a medial + initial triplet.
export function isVoicedInitial(x: string, y: string): boolean {
    return hasInitialShape(x, y) && !mixedVoicing(x, y);
}

function mixedVoicing(x: string, y: string): boolean {
    return (isVoiced(x) && isUnvoiced(y)) || (isUnvoiced(x) && isVoiced(y));
}

// Why a pair is never valid, or undefined when it can be. A doubled consonant is only seen across a
// hyphen, since repeated letters merge.
export function invalidPair(x: string, y: string): string | undefined {
    if (x === y) return `${x}-${y} is an invalid pair because both consonants are the same`;
    if (mixedVoicing(x, y)) return `${x}${y} is an invalid pair because consonants don't have the same voiceness`;
    if (isSibilant(x) && isSibilant(y)) return `${x}${y} is an invalid pair because both consonants are sibilants (csjz)`;
    return undefined;
}

// Shape of a medial pair, the pairs that only appear between vowels. An initial pair shape is
// never a medial pair.
export function hasMedialShape(x: string, y: string): boolean {
    if (hasInitialShape(x, y)) return false;
    const medialN = (isLiquid(x) && y === "n") || (x === "n" && isLiquid(y));
    const medialFV = (x === "f" || x === "v") && (isPlosive(y) || y === "m");
    const medialPlosive = isPlosive(x) && (y === "f" || y === "v" || isPlosive(y) || y === "m");
    const medialCSonorant = (isSibilant(x) || isOther(x)) && isSonorant(y);
    return medialN || medialFV || medialPlosive || medialCSonorant;
}

// Consonant + sonorant medial pair, allowed as YZ of a freeform triplet starting with a sonorant.
export function isConsonantSonorantMedial(x: string, y: string): boolean {
    return !hasInitialShape(x, y) && (isSibilant(x) || isOther(x)) && isSonorant(y);
}
