// Numbers and borrowing groups.
//
// A number is a sequence of parts, in this order and each at most once:
// [base JU] [int] [JO fract] [JA repeat] [JE magn], closed by JI, which may be elided.
// Base is one digit before JU; int is digits; the other parts are digits after their particle.
//
// A borrowing group is one or more borrowings, closed by BE, which may be elided.

import { Frame, fail, refuse, last, replaceLast, defined, missing } from "./frame.ts";
import type { Step } from "./frame.ts";
import { MisplacedMetadata, elided, isWord, metadataSpan, particleNode } from "../tokens.ts";
import type { Node, Token, WordNode } from "../tokens.ts";
import type { Span } from "../source.ts";

type PartKind = "base" | "int" | "fract" | "repeat" | "magn";

interface Part {
    kind: PartKind;
    sep?: WordNode;
    value: WordNode[];
}

const PART_ORDER: PartKind[] = ["base", "int", "fract", "repeat", "magn"];
const PART_SEPARATORS: Record<string, PartKind> = { JO: "fract", JA: "repeat", JE: "magn" };
const REPEAT_WITHOUT_FRACT = "Repeating digits can only appear in a fractional part (started with JO)";
const PART_ORDER_ERROR ="Numbers parts must follow order [base JU int JO fract JA repeat JE magn JI] without duplicates";

export class NumberFrame extends Frame<NumberFrame> {
    readonly parts: Part[] = [];
    readonly end?: WordNode;
    readonly span: Span = [0, 0];

    accept(token: Token): Step {
        if (defined(this.end) || token.kind !== "word") return this.refuseAfter(token);
        const current = last(this.parts);
        const span: Span = this.parts.length === 0 ? token.span : this.span;

        if (isWord(token, "TI")) {
            const digit = particleNode(token);
            if (defined(current) && current.kind !== "base") {
                const extended = { ...current, value: [...current.value, digit] };
                return this.consume({ parts: replaceLast(this.parts, extended), span });
            }
            return this.consume({ parts: [...this.parts, { kind: "int", value: [digit] }], span });
        }
        if (isWord(token, "JU")) {
            if (current?.kind !== "int" || current.value.length !== 1) return fail("JU must be prefixed by at least one TI", token.span);
            if (this.parts.some(p => p.kind === "base")) return fail(PART_ORDER_ERROR, token.span);
            const base: Part = { kind: "base", sep: particleNode(token), value: current.value };
            return this.consume({ parts: replaceLast(this.parts, base) });
        }
        const separated = PART_SEPARATORS[token.family];
        if (defined(separated)) {
            this.checkDigits(token.span);
            if (defined(current) && PART_ORDER.indexOf(separated) <= PART_ORDER.indexOf(current.kind)) fail(PART_ORDER_ERROR, token.span);
            if (separated === "repeat" && current?.kind !== "fract") fail(REPEAT_WITHOUT_FRACT, token.span);
            return this.consume({ parts: [...this.parts, { kind: separated, sep: particleNode(token), value: [] }], span });
        }
        if (isWord(token, "JI")) {
            if (missing(current)) return fail("JI cannot be used alone, must be preceded by at least one number part", token.span);
            this.checkDigits(token.span);
            // JI ends the number: what close() would refuse fails here, not at the word after.
            this.checkComplete();
            return this.consume({ end: particleNode(token) });
        }
        return this.refuseAfter(token);
    }

    private refuseAfter(token: Token): Step {
        this.checkDigits(token.span);
        return refuse();
    }

    // Repeat and magnitude need at least one digit.
    private checkDigits(span: Span): void {
        const current = last(this.parts);
        if (current?.value.length !== 0) return;
        if (current.kind === "repeat") fail("JA must be followed by at least one TI", span);
        if (current.kind === "magn") fail("JE must be followed by at least one TI", span);
    }

    settle(): Step | undefined {
        return defined(this.end) ? refuse() : undefined;
    }

    elidesOnClose(): boolean {
        return missing(this.end);
    }

    close(): Node {
        this.checkComplete();
        const end = this.end ?? elided("JI", "jie");
        let value: Node = {};
        for (const part of this.parts) value = { ...value, [part.kind]: partNode(part), end };
        return { kind: "Number", value };
    }

    private checkComplete(): void {
        this.checkDigits(this.span);
        let last = -1;
        for (const part of this.parts) {
            const order = PART_ORDER.indexOf(part.kind);
            if (order <= last) fail(PART_ORDER_ERROR, this.span);
            last = order;
        }

        const part = (kind: PartKind) => this.parts.find(p => p.kind === kind);
        const has = (kind: PartKind) => defined(part(kind));
        if (!has("fract") && has("repeat")) {
            fail(REPEAT_WITHOUT_FRACT, this.span);
        }
        const fractDigits = (part("fract")?.value.length ?? 0) > 0;
        if (!has("int") && !fractDigits && !has("repeat") && !has("magn")) {
            fail("Cannot specify a number without digits.\nProvide an integer part, a fractional part (with JO) or a magnitude (with JE)", this.span);
        }
    }
}

function partNode(part: Part): unknown {
    switch (part.kind) {
        case "int":
            return part.value;
        case "base":
            return { value: part.value[0], sep: part.sep };
        default:
            return { sep: part.sep, value: part.value };
    }
}

export class BorrowingGroupFrame extends Frame<BorrowingGroupFrame> {
    readonly group: WordNode[] = [];
    readonly end?: WordNode;

    accept(token: Token): Step {
        if (defined(this.end)) return refuse();
        if (isWord(token, "Borrowing")) {
            if (token.pre.length > 0) return fail(new MisplacedMetadata(token).message, metadataSpan(token.pre) ?? token.span);
            return this.consume({ group: [...this.group, token.node] });
        }
        if (isWord(token, "BE") && this.group.length > 0) return this.consume({ end: particleNode(token) });
        return refuse();
    }

    settle(): Step | undefined {
        return defined(this.end) ? refuse() : undefined;
    }

    elidesOnClose(): boolean {
        return missing(this.end);
    }

    close(): Node {
        return { kind: "BorrowingGroup", group: this.group, end: this.end ?? elided("BE", "be") };
    }
}
