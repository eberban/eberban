// Reading the content of a foreign quote, after CO. Two forms:
// - `[`, then any characters up to the first `]`;
// - a delimiter word directly followed by `[`, then any characters up to a `]` directly followed by
//   the same word.
// A text ending before the closing `]` is unfinished: the content is not read as words.

import { Source } from "./source.ts";
import type { Span } from "./source.ts";
import { readUnit } from "./words.ts";
import type { Warning } from "./words.ts";
import { defined } from "./util.ts";

export type ForeignResult =
    // `warnings`: those of the delimiter words.
    | { kind: "foreign"; delim?: string; content: string; span: Span; warnings: Warning[] }
    | { kind: "pending" }
    | { kind: "error"; message: string; span: Span }
    | { kind: "unclosed"; message: string; span: Span };

const UNCLOSED = "Unclosed foreign quote (missing ])";
const NO_CONTENT = "CO must be followed by [ or by a delimiter word and [";

export function readForeign(text: string, pos: number, final: boolean): ForeignResult {
    const src = new Source(text, final);
    const open = openingBracket(src, pos);
    if (defined(open)) {
        const close = text.indexOf("]", open + 1);
        if (close === -1) return final ? { kind: "unclosed", message: UNCLOSED, span: [open, text.length] } : { kind: "pending" };
        return { kind: "foreign", content: text.slice(open + 1, close), span: [pos, close + 1], warnings: [] };
    }

    const delimiter = readUnit(text, pos, final);
    if (delimiter.kind !== "unit") return delimiter;
    const unit = delimiter.unit;
    if (unit.kind !== "word" || (unit.word.family !== "Particle" && unit.word.family !== "Root")) {
        return { kind: "error", message: NO_CONTENT, span: delimiter.span };
    }
    const delim = unit.word.word;
    const after = delimiter.span[1];
    if (src.char(after) !== "[") {
        const spaced = openingBracket(src, after);
        if (src.needsMoreInput) return { kind: "pending" };
        if (defined(spaced)) return { kind: "error", message: "No space is allowed between the delimiter word and [", span: [after, spaced] };
        return { kind: "error", message: NO_CONTENT, span: delimiter.span };
    }

    for (let close = text.indexOf("]", after + 1); close !== -1; close = text.indexOf("]", close + 1)) {
        // The delimiter is written right after the `]`: anything else there keeps the `]` in the content.
        if (close + 1 < text.length && src.isSpaceChar(close + 1)) continue;
        const end = readUnit(text, close + 1, final);
        if (end.kind === "pending") return end;
        if (end.kind !== "unit" || end.span[0] !== close + 1 || end.unit.kind !== "word") continue;
        const word = end.unit.word;
        if ((word.family === "Particle" || word.family === "Root") && word.word === delim) {
            const warnings = [...delimiter.warnings, ...end.warnings];
            return { kind: "foreign", delim, content: text.slice(after + 1, close), span: [pos, end.span[1]], warnings };
        }
    }
    return final ? { kind: "unclosed", message: UNCLOSED, span: [after, text.length] } : { kind: "pending" };
}

// The `[` at pos, after spaces only.
function openingBracket(src: Source, pos: number): number | undefined {
    let p = pos;
    while (src.char(p) !== "[" && src.isSpaceChar(p)) p++;
    return src.char(p) === "[" ? p : undefined;
}
