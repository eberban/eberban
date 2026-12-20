// Chains.
//
// A chain is a sequence of steps. Each step is a verb followed by its explicit bind groups; the
// next step is nested in the previous one. BI before a step negates the rest of the chain.
//
// A bind group is VI and its definition, then FI and their definitions, closed by VEI, which may
// be elided. BI before VI or FI negates that bind.
//
// PA followed by a verb resumes the nearest open step with the same verb, searching outward:
// first this chain, then the chains around it. The steps after the resumed one are closed and
// the chain continues from the resume. A chain that has no such step gives the resume to the
// frame around it.
//
// Steps are kept in reading order and nested into the tree when the chain closes.

import { Frame, fail, oneOrMany, refuse, last, replaceLast, defined, missing } from "./frame.ts";
import type { Reading, Step } from "./frame.ts";
import { DefinitionFrame, definitionNode, startsDefinition } from "./definition.ts";
import { postfixFrame } from "./free.ts";
import { VerbFrame } from "./verb.ts";
import { elided, isWord, particleNode, particleToken, startsVerb, withPost } from "../tokens.ts";
import type { Metadata, Node, Token, WordNode, WordToken } from "../tokens.ts";
import { PA_RESUME, sameTree } from "../compare.ts";

const PA_NEEDS_VERB = "PA must be followed by a verb, for which it'll resume bindings to the latest instance up the chains";

type Phase =
    | "step" // expecting a step: at the start, or after BI
    | "verb" // reading the verb of a step
    | "afterStep" // after a step and its bind groups
    | "negated" // after BI following a step or a bind: negates the next bind or the next step
    | "bindStart" // after VI or FI, before its definition
    | "bindInner" // reading the definition of a bind
    | "afterBind" // after a bind, inside its group
    | "resumeStart" // after PA, before its verb
    | "resumeVerb" // reading the verb after PA, without its postfixes
    | "resumePost" // after a resume placed on this chain, before the postfixes of its verb
    | "post"; // reading an interjection or parenthetical after BI, VI, FI or a resumed verb

type PostTarget = "negation" | "bind" | "resume";

interface Entry {
    negations: WordNode[];
    // For a resume: the index of the step it resumes, and its PA.
    resumes?: number;
    start?: WordNode;
    select?: unknown;
    verb: unknown;
    groups: Group[];
    // Chains erased by RI before this step, when it starts a chain.
    erased?: Node[];
}

interface Group {
    binds: Bind[];
    end?: WordNode;
}

interface Bind {
    negation?: WordNode;
    start: WordNode;
    inner?: unknown;
}

type Resume = Extract<Token, { kind: "resume" }>;

// Reads a chain, or with `single`, one step and its binds.
export class ChainFrame extends Frame<ChainFrame> {
    readonly single: boolean;
    readonly entries: Entry[] = [];
    // Steps that a resume can still reach: the current step and the steps it is nested in.
    readonly open: number[] = [];
    readonly negations: WordNode[] = [];
    // Chains erased by RI, for the step that starts the chain again.
    readonly erased: Node[] = [];
    readonly phase: Phase = "step";
    // Before a postfix: the phase to return to, and what it is attached to.
    readonly postOf?: { phase: Phase; target: PostTarget };
    // While negated: whether the BI followed a step or a bind.
    readonly negatedAfter: "afterStep" | "afterBind" = "afterStep";
    // Before the verb of a resume: its PA.
    readonly resumeStart?: WordNode;
    // A resume read by this chain, to place before reading on.
    readonly resume?: Resume;

    constructor(options: { single: boolean }) {
        super();
        this.single = options.single;
    }

    // A resume read by this chain is placed on it, or given to the frames below, at once.
    settle(): Step | undefined {
        if (missing(this.resume)) return undefined;
        const placed = this.placed(this.resume);
        if (missing(placed)) return refuse([this.resume], this.with({ resume: undefined }));
        return { kind: "consume", frame: placed };
    }

    accept(token: Token): Step {
        if (token.kind === "resume") {
            const placed = this.placed(token);
            return defined(placed) ? { kind: "consume", frame: placed } : refuse();
        }

        switch (this.phase) {
            case "step":
                return this.acceptStep(token);
            case "afterStep":
                return this.acceptAfterStep(token);
            case "negated":
                return this.acceptNegated(token);
            case "afterBind":
                return this.acceptAfterBind(token);
            case "bindStart":
                return this.acceptBindStart(token);
            case "resumeStart":
                if (!this.startsStep(token)) return fail(PA_NEEDS_VERB, token.span);
                // The resume is placed once its verb is read: its postfixes do not change the step
                // it resumes, and are read after it is placed.
                return this.push(new VerbFrame({ post: false }), { phase: "resumeVerb" });
            case "resumePost": {
                const postfix = postfixFrame(token);
                if (defined(postfix)) return this.pushPostfix(postfix, "resumePost", "resume");
                return this.continueAs(this.with({ phase: "afterStep" }), token);
            }
            default:
                throw new Error(`chain offered a token while reading a child (${this.phase})`);
        }
    }

    // A step, possibly negated by BI.
    private acceptStep(token: Token): Step {
        if (isWord(token, "BI") && !this.single) return this.consume({ negations: [...this.negations, particleNode(token)] });
        const postfix = this.negations.length > 0 ? postfixFrame(token) : undefined;
        if (defined(postfix)) return this.pushPostfix(postfix, "step", "negation");
        if (this.startsStep(token)) return this.pushVerb();
        return refuse();
    }

    private acceptAfterStep(token: Token): Step {
        if (isWord(token, "VI")) return this.consume({ entries: this.withGroup(token), phase: "bindStart" });
        if (isWord(token, "BI")) return this.consume({ negations: [particleNode(token)], phase: "negated", negatedAfter: "afterStep" });
        if (this.single) return refuse();
        if (isWord(token, "PA")) return this.consume({ resumeStart: particleNode(token), phase: "resumeStart" });
        if (token.kind === "chain-eraser") return { kind: "consume", frame: this.erasedChain(token.pre) };
        if (this.startsStep(token)) return this.pushVerb();
        return refuse();
    }

    // After BI that follows a step or a bind: it negates a bind if VI or FI follows, else the next
    // step. When neither follows, the BI is given back to the frame around.
    private acceptNegated(token: Token): Step {
        const after = this.negatedAfter;
        const [negation, ...more] = this.negations;
        if (isWord(token, "BI")) return this.consume({ negations: [...this.negations, particleNode(token)] });
        const postfix = postfixFrame(token);
        if (defined(postfix)) return this.pushPostfix(postfix, "negated", "negation");
        // Only a single BI negates a bind.
        if (defined(negation) && more.length === 0) {
            if (isWord(token, "VI")) return this.consume({ entries: this.withGroup(token, negation), negations: [], phase: "bindStart" });
            if (isWord(token, "FI") && after === "afterBind") {
                return this.consume({ entries: this.withBind(token, negation), negations: [], phase: "bindStart" });
            }
        }
        if (this.startsStep(token) && !this.single) return this.pushVerb();
        // Given back already read, with their metadata and postfixes.
        return refuse(this.negations.map(particleToken), this.with({ negations: [], phase: after }));
    }

    private acceptAfterBind(token: Token): Step {
        if (isWord(token, "FI")) return this.consume({ entries: this.withBind(token), phase: "bindStart" });
        if (isWord(token, "BI")) return this.consume({ negations: [particleNode(token)], phase: "negated", negatedAfter: "afterBind" });
        if (isWord(token, "VEI")) return this.consume({ entries: this.withGroupEnd(particleNode(token)), phase: "afterStep" });
        return this.continueAs(this.with({ phase: "afterStep" }), token);
    }

    private acceptBindStart(token: Token): Step {
        const postfix = postfixFrame(token);
        if (defined(postfix)) return this.pushPostfix(postfix, "bindStart", "bind");
        if (startsDefinition(token)) return this.push(new DefinitionFrame(), { phase: "bindInner" });
        return fail(this.bindNeedsChain(), token.span);
    }

    private startsStep(token: Token): boolean {
        return isWord(token, "SI") || startsVerb(token);
    }

    private pushVerb(): Step {
        return this.push(new VerbFrame({ post: true }), { phase: "verb" });
    }

    // The tree nests one level per open step: a resume is placed beside the others on its step.
    depth(): number {
        return 1 + this.open.length;
    }

    // A postfix on the BI or the bind particle just read, returning to `phase` after it.
    private pushPostfix(postfix: Reading, phase: Phase, target: PostTarget): Step {
        return this.push(postfix, { postOf: { phase, target }, phase: "post" });
    }

    private bindNeedsChain(): string {
        const start = this.lastBind()?.start.family === "FI" ? "FI" : "VI";
        return `${start} must be followed by a chain`;
    }

    childDone(node: Node): Reading {
        switch (this.phase) {
            case "verb": {
                const entry: Entry = { negations: this.negations, select: node.select, verb: node.verb, groups: [] };
                if (this.erased.length > 0) entry.erased = this.erased;
                const open = [...this.open, this.entries.length];
                return this.with({ entries: [...this.entries, entry], open, negations: [], erased: [], phase: "afterStep" });
            }
            case "resumeVerb": {
                const start = this.resumeStart ?? fail("PA without its particle", this.at);
                return this.with({ resume: resumeOf(start, node), resumeStart: undefined, phase: "afterStep" });
            }
            case "bindInner":
                return this.with({ entries: this.withBindInner(definitionNode(node)), phase: "afterBind" });
            case "post": {
                const { phase, target } = this.postOf ?? fail("postfix without its particle", this.at);
                if (target === "negation") {
                    const negation = last(this.negations) ?? fail("postfix without its BI", this.at);
                    return this.with({ negations: replaceLast(this.negations, withPost(negation, node)), phase });
                }
                if (target === "resume") {
                    const entry = last(this.entries) ?? fail("postfix without its resume", this.at);
                    return this.with({ entries: replaceLast(this.entries, { ...entry, verb: verbWithPost(entry.verb, node) }), phase });
                }
                return this.with({ entries: this.withBindStartPost(node), phase });
            }
            default:
                throw new Error(`chain got a child while in phase ${this.phase}`);
        }
    }

    // The chain with a resume placed on its nearest step with the same verb, if there is one.
    private placed(resume: Resume): ChainFrame | undefined {
        for (let i = this.open.length - 1; i >= 0; i--) {
            const index = this.open[i];
            const step = defined(index) ? this.entries[index] : undefined;
            if (missing(step) || !sameTree(step.verb, resume.verb, PA_RESUME)) continue;
            const entry: Entry = { negations: [], resumes: index, start: resume.start, select: resume.select, verb: resume.verb, groups: [] };
            // The steps after the resumed one are closed: a later resume cannot reach them.
            const open = this.open.slice(0, i + 1);
            return this.with({ entries: [...this.entries, entry], open, resume: undefined, negations: [], phase: "resumePost" });
        }
        return undefined;
    }

    // RI: the chain read since its start is erased. The chain starts at the first step, or at the
    // last open step negated by BI, which starts a chain of its own.
    private erasedChain(pre: Metadata[]): ChainFrame {
        const start = [...this.open].reverse().find(k => (this.entries[k]?.negations.length ?? 0) > 0) ?? 0;
        const first = this.entries[start] ?? fail("RI without a chain to erase", this.at);
        const chain = this.build(start, this.entries.length, "bare");
        const erased: Node = pre.length > 0 ? { chain, eraser: "ri", pre } : { chain, eraser: "ri" };
        return this.with({
            entries: this.entries.slice(0, start),
            open: this.open.filter(k => k < start),
            negations: first.negations,
            erased: [...(first.erased ?? []), erased],
            phase: "step",
        });
    }

    // The bind group of the last step is still open: groups before it ended at a word read after
    // them.
    elidesOnClose(): boolean {
        const group = last(last(this.entries)?.groups ?? []);
        return defined(group) && missing(group.end);
    }

    close(): Node {
        if (defined(this.resume)) {
            const placed = this.placed(this.resume) ?? fail("PA resumes no step of this chain", this.at);
            return placed.close();
        }
        if (this.phase === "bindStart") return fail(this.bindNeedsChain(), this.at);
        if (this.phase === "resumeStart") return fail(PA_NEEDS_VERB, this.at);
        if (this.entries.length === 0 || this.negations.length > 0) return fail("A chain must contain at least one (non erased) verb", this.at);
        const first = this.entries[0];
        if (this.single && defined(first)) return stepNode(first);
        return this.build(0, this.entries.length);
    }

    // The tree of the step at `index`, from the entries before `end`. A `bare` step leaves out
    // the erased chains and the negation of the chain it starts.
    private build(index: number, end: number, form: "full" | "bare" = "full"): Node {
        const entry = this.entries[index] ?? fail("missing chain step", this.at);
        const node = stepNode(entry);

        const nextEnd = this.resumeOutside(index, index + 1, end);
        if (index + 1 < nextEnd && !this.isResume(index + 1)) node.next = this.build(index + 1, nextEnd);

        const resumes: Node[] = [];
        for (let r = nextEnd; r < end && this.entries[r]?.resumes === index;) {
            const resumeEnd = this.resumeOutside(index, r + 1, end);
            const entry = this.entries[r] ?? fail("missing resume", this.at);
            const resume: Node = { start: entry.start, chain: stepNode(entry) };
            if (r + 1 < resumeEnd && !this.isResume(r + 1)) resume.next = this.build(r + 1, resumeEnd);
            resumes.push(resume);
            r = resumeEnd;
        }
        if (resumes.length > 0) node.resume = oneOrMany(resumes);

        if (form === "bare") return node;
        const chain = defined(entry.erased) ? { erased: entry.erased, ...node } : node;
        if (entry.negations.length === 0) return chain;
        return { ...chain, wide_negation: oneOrMany(entry.negations) };
    }

    // The first entry from `from` that resumes the step at `index` or one before it.
    private resumeOutside(index: number, from: number, end: number): number {
        for (let r = from; r < end; r++) {
            const resumes = this.entries[r]?.resumes;
            if (defined(resumes) && resumes <= index) return r;
        }
        return end;
    }

    private isResume(index: number): boolean {
        return defined(this.entries[index]?.resumes);
    }

    // # Bind groups, always on the last entry

    private withLast(change: (entry: Entry) => Entry): Entry[] {
        const entry = last(this.entries) ?? fail("bind without a verb", this.at);
        return replaceLast(this.entries, change(entry));
    }

    private withGroup(token: WordToken, negation?: WordNode): Entry[] {
        return this.withLast(e => ({ ...e, groups: [...e.groups, { binds: [bind(token, negation)] }] }));
    }

    private withGroupChange(change: (group: Group) => Group): Entry[] {
        return this.withLast(e => {
            const group = last(e.groups) ?? fail("bind outside a group", this.at);
            return { ...e, groups: replaceLast(e.groups, change(group)) };
        });
    }

    private withBind(token: WordToken, negation?: WordNode): Entry[] {
        return this.withGroupChange(g => ({ ...g, binds: [...g.binds, bind(token, negation)] }));
    }

    private withGroupEnd(end: WordNode): Entry[] {
        return this.withGroupChange(g => ({ ...g, end }));
    }

    private withLastBind(change: (bind: Bind) => Bind): Entry[] {
        return this.withGroupChange(g => {
            const bind = last(g.binds) ?? fail("empty bind group", this.at);
            return { ...g, binds: replaceLast(g.binds, change(bind)) };
        });
    }

    private withBindInner(inner: unknown): Entry[] {
        return this.withLastBind(b => ({ ...b, inner }));
    }

    private withBindStartPost(post: Node): Entry[] {
        return this.withLastBind(b => ({ ...b, start: withPost(b.start, post) }));
    }

    private lastBind(): Bind | undefined {
        const group = last(last(this.entries)?.groups ?? []);
        return last(group?.binds ?? []);
    }
}

// PA and its verb, read in a quote where no chain takes them: the resume is given to the frames
// below, and leaves the quote only if a chain around it places the resume.
export class ResumeFrame extends Frame<ResumeFrame> {
    readonly start?: WordNode;
    readonly resume?: Resume;
    readonly given: boolean = false;

    settle(): Step | undefined {
        return defined(this.resume) ? refuse([this.resume], this.with({ resume: undefined, given: true })) : undefined;
    }

    accept(token: Token): Step {
        if (missing(this.start)) return isWord(token, "PA") ? this.consume({ start: particleNode(token) }) : refuse();
        if (this.given) return refuse();
        if (!isWord(token, "SI") && !startsVerb(token)) return fail(PA_NEEDS_VERB, token.span);
        return this.push(new VerbFrame({ post: false }));
    }

    childDone(node: Node): Reading {
        const start = this.start ?? fail("PA without its particle", this.at);
        return this.with({ resume: resumeOf(start, node) });
    }

    close(): Node {
        if (this.given) return {};
        if (defined(this.resume)) return fail("PA resumes no step of a chain", this.resume.span);
        return fail(PA_NEEDS_VERB, this.start?.span ?? this.at);
    }
}

function resumeOf(start: WordNode, verb: Node): Resume {
    return { kind: "resume", start, select: verb.select, verb: verb.verb, span: start.span };
}

function bind(token: WordToken, negation?: WordNode): Bind {
    return defined(negation) ? { negation, start: particleNode(token) } : { start: particleNode(token) };
}

function stepNode(entry: Entry): Node {
    const node: Node = {};
    if (defined(entry.select)) node.select = entry.select;
    node.verb = entry.verb;
    const groups = entry.groups.map(g => ({ binds: g.binds.map(bindNode), end: g.end ?? elided("VEI", "vei") }));
    if (groups.length > 0) node.explicit_binds = oneOrMany(groups);
    return node;
}

// A verb as VerbFrame builds it, with one more postfix.
function verbWithPost(verb: unknown, post: Node): Node {
    if (typeof verb !== "object" || verb === null || Array.isArray(verb)) throw new Error(`resumed verb is not a node: ${JSON.stringify(verb)}`);
    return withPost({ ...verb }, post);
}

function bindNode(bind: Bind): Node {
    const node = { start: bind.start, inner: bind.inner };
    return defined(bind.negation) ? { wide_negation: bind.negation, ...node } : node;
}
