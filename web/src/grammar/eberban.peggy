// EBERBAN GRAMMAR - v0.67.5

// Conventions:
// - E_ prefixed rules match forbidden patterns that should halt parsing and report
//   helpfull err. As the rule should not appear in a valid text, usage of err rules
//   in normal rules should be prefixed by `!`. The error reporting should be done as
//   `&{ return err("message") }`, which queues the error and make the rule match.
//   Queue error are processed in the top rules of the parser, but will be discarded
//   when using the sentence eraser RA (hense why it's more complex than just using peggy's error fn).
// - W_ prefixed rules match patterns that are accepted for convenience but that are not considered
//   correct. They don't halt parsing and instead registers warnings that are all returned alongside
//   the parsing output. As pattern can or cannot appear, usage of warning rules in normal rules
//   should be suffixed with `?`. The pattern must fully parse the accepted mistake for the rest of the
//   parsing to continue.
// - When combining multiple err/warning rules, keep the match "positive", do not use `!` or `?`.
//   Usage of `!` or `?` must be kept at call-site.
//
// Hints:
// - @ operator is called "pluck" operator. When used, only terms prefixed with @ will be returned from the
//   rule, and other terms will be matched but silenced. Only one @ returns the output as-is, while multiple
//   @ return an array.
// - `terms { JS code }` match terms, but override its output by what is returned by the code. Code has access
//   to named terms of the form `name:term`. This cannot be used alongside @ pluck operator in the same scope
//   (`()` scopes or whole rule if no `()` scopes)

// Per-parse initializer
{
	var warnings = [];
    var pending_error = null;
    var gram_quote_nesting = 0;
    // Pending errors saved before speculative attempts, restored when their result is discarded
    // (see Text and ForeignQuoteEscaped).
    var saved_pending_errors = [];
    // Content spans of foreign quotes, as [start, end) offsets.
    var foreign_quote_spans = [];

    // Add warning to the warnings list
    function warn(msg) {
    	warnings.push({
        	message: msg,
            location: location()
        })
    }

    // Add a warning that is dropped when its location is inside a foreign quote.
    function warn_outside_foreign_quotes(msg) {
        warnings.push({
            message: msg,
            location: location(),
            outside_foreign_quotes: true
        })
    }

    // A compound prefix EN or ER followed by i, which is written e there.
    function compoundPrefixI(vowel, size) {
        return `Compound prefix: write "${vowel}${size}e" instead of "${vowel}${size}i"`;
    }

    // Final warnings: those flagged outside foreign quotes are dropped when inside one.
    function final_warnings() {
        return warnings.filter(w => {
            var flagged = w.outside_foreign_quotes;
            delete w.outside_foreign_quotes;
            if(!flagged) return true;
            var offset = w.location.start.offset;
            return !foreign_quote_spans.some(([start, end]) => start <= offset && offset < end);
        })
    }

    // Recursively concatenates arrays of (arrays of ...) strings
    // Use in the morphology part to assemble all the letters into the final word
    function recur_join(input, sep = "") {
    	var out = "";
        var first = true;

        for(const x of input) {
            if(first) {
                first = false;
            } else {
                out += sep;
            }

        	if(Array.isArray(x)) {
            	out += recur_join(x, sep);
            } else if(x != null) {
            	out += x;
            }
        }

        return out
    }


    // An attached compound prefix (written right after the outer prefix) keeps its i vowel;
    // a standalone one is spelled with e.
    function stringify_word(word, attached = false) {
        if(word.family == "Compound") {
            var prefix = attached ? word.prefix : word.prefix.replace(/^i/, "e");
            return stringify_compound(prefix, word.content, word.postfix)
        }

        if(word.family == "FFVariable") {
            if(word.content.startsWith("i")) {
                return `i.${word.content}`;
            }
            return `i${word.content}`;
        }

        if(word.family == "Borrowing") {
            if(word.content.startsWith("u")) {
                return `u.${word.content}`;
            }
            return `u${word.content}`;
        }

        if(word.family == "Root" || word.family == "Particle") {
            return word.word;
        }

        return "<unknown word type>"
    }

    // A first component with an i prefix stays attached when the outer prefix ends with e.
    function stringify_compound(prefix, content, postfix) {
        var [first, ...rest] = content;
        var head = first.family == "Compound" && first.prefix.startsWith("i") && prefix.endsWith("e")
            ? prefix + stringify_word(first, true)
            : `${prefix} ${stringify_word(first)}`;
        return [head, ...rest.map(w => stringify_word(w)), ...(postfix ? [postfix] : [])].join(" ")
    }

    // Source span of the current rule, as [start, end) character offsets
    function span() {
        var l = location();
        return [l.start.offset, l.end.offset]
    }

    // Classify a parsed particle word into its family
    function fam(x, family) {
        return { family, word: x.word, span: x.span }
    }

    // Structural equality ignoring source spans
    function same_structure(a, b) {
        var no_span = (k, v) => k === "span" ? undefined : v;
        return JSON.stringify(a, no_span) === JSON.stringify(b, no_span)
    }

    // Annotate word with extra fields pre/post if they are not empty arrays
    function with_free(word, free_pre, free_post) {
        if(free_pre?.length) {
            word.pre = free_pre
        }

        if(free_post?.length) {
            word.post = free_post
        }

        return word
    }

    // If maybe_word is null, return a default variant which is considered elided.
    function elidible(maybe_word, def) {
        if(maybe_word != null && maybe_word != undefined) {
            return maybe_word
        }

        def.elided = true
        return def
    }

    // Custom error function that stores the error to be handled later. This
    // allows errors to be recoverable in case speaker use sentence eraser RA.
    // On multiple errors the first one is kept to provide usually more precise error messages.
    function err(text) {
        if(pending_error == null) {
            pending_error = {
                message: text,
                location: location()
            };
        }

        return false;
    }

    // Push the pending error onto the save stack, before a speculative attempt.
    function save_pending_error() {
        saved_pending_errors.push(pending_error);
        return true;
    }

    // Pop the matching save; when discard is true, drop errors queued since by restoring it.
    function end_saved_pending_error(discard) {
        var saved = saved_pending_errors.pop();
        if(discard) pending_error = saved;
    }
}

// Actually report pending error if it has not been erased.
MainWithError = @MainWithWarnings &{
    if(pending_error) error(pending_error.message, pending_error.location);
    return true
}
// Add collected warnings to matched text.
MainWithWarnings = main:RootText {
    var kept = final_warnings();
    if(kept.length > 0) main.warnings = kept;
    return main
}

// # Text structure ================================================

// Root level text (not inside quotes) which additionally provides error messages for leading unmatched particles.
RootText = @Text !E_UnmatchedLeadings
E_UnmatchedLeadings = E_UnmatchedFI / E_UnmatchedVEI / E_UnmatchedBE / E_UnmatchedPEI / E_UnmatchedBU / E_UnmatchedDAI / E_UnmatchedResume
E_UnmatchedFI = FI_Free &{ return err("There is no VI scope still open for this FI to attach to")}
E_UnmatchedVEI = VEI_Free &{ return err("There is no VI scope still open for this VEI to attach to")}
E_UnmatchedBE = BE_Free &{ return err("BE can only be used to end an arguments list or a borrowing group")}
E_UnmatchedPEI = PEI_Free &{ return err("There is no PE scope still open for this PEI to attach to")}
E_UnmatchedBU = BU_Free &{ return err("BU can only be used inside still open enumerations started with PE")}
E_UnmatchedDAI = DAI_Free &{ return err("There is no DA scope still open for this DAI to attach to")}
E_UnmatchedResume = PA_Free chain:ChainVerbAndBinds &{ return err(
`Failed to resume binding. Note that while leading SI can differ, anything following a ZI must match`
)}

// Main text rule, which can be nested inside quotes.
// Match language flags, text prefixes and paragraphs.
Text = Spaces? EOF { return {} } // allow empty text
    / &{ return save_pending_error() }
    flags:LanguageFlags paras:Paragraphs? Spaces?
    // Text without paragraphs is valid. The failed attempt at a first sentence may have queued an
    // error (an empty chain); drop it unless it points past the end of this text.
    &{
        end_saved_pending_error(paras == null && pending_error != null
            && pending_error.location.start.offset <= location().start.offset);
        return true
    }
    {
        var res = {};

        if(flags?.length != 0) res.flags = flags;

        return { ...res, paragraphs: paras}
    }
LanguageFlags = DO_Free*

Paragraphs = head:Paragraph tail:(&PO_Free @Paragraph)* { return [head, ...tail] }
Paragraph = starter:PO_Free? head:Sentence tail:(&SentenceStarter @Sentence / !PO_Free !DAI_Free @SentenceErasedInvalid)*
    {
        if(starter != null) return { starter, sentences: [head, ...tail] }
        return { sentences: [head, ...tail] }
    }

// We want grammatical sentences that can be followed by RA to erase them, which means
// SentenceErasedValid must appear first. While we want to erase ungrammatical text with RA, we don't
// want it to trigger inside a grammatical sentence, which can be possible with a foreign quote.
Sentence = SentenceErasedValid / SentenceChoice / SentenceErasedInvalid

// Ensure sentence ends because:
// - a new sentence/paragraph start
// - end of quote is reached (either explicitly with CAI or elided)
// - end of text
// - sentence eraser at the end of a valid sentence.
// This is important to ensure sentences are not split in half, as reaching the invalid part would
// finished to parse a sentence and then fail inside a new one. We want this so that a sentence that
// become invalid can be fully erased with RA.
SentenceChoice = @(SentenceO / SentenceNI / SentenceA) !E_UnmatchedBE &PostSentence
PostSentence = Spaces? (SentenceStarter / PO_Free / CAI_Free / DAI_Free / RA / GrammaticalQuoteTerminatorElider / EOF)
SentenceStarter = A_Free / O_Free / NI_Free

GrammaticalQuoteTerminatorElider = FI_Free / VEI_Free / PEI_Free / BU_Free / PA_Free

SentenceErasedValid =
    s:SentenceChoice eraser:SentenceEraser
    !E_ErasedMustBeFollowedBySentenceStarter
    { s.kind = `Erased ${s.kind}`; s.eraser = eraser; return s }

SentenceErasedInvalid =
    // Inside a grammatical quote, structures that can elide CAI ends the previous sentence and then should
    // not be considered invalid and erased with RA
    !(GrammaticalQuoteTerminatorElider &{return gram_quote_nesting != 0})
    // Check silently that an RA follows before scanning to it. Without RA, the scan
    // would fail at the end of the text, and as the furthest failure it would hide
    // the real error.
    &((!SentenceEraser .)* SentenceEraser)
    starter:SentenceStarter? rest:(!SentenceEraser @.)* eraser:SentenceEraser
    // Erased sentence, discard any error and return the erased "sentence"
    &{ pending_error = null; return true }
    !E_ErasedMustBeFollowedBySentenceStarter
    { return { kind: "Erased Invalid", starter, rest: rest.join("").trim(), eraser }}

E_ErasedMustBeFollowedBySentenceStarter =
    Spaces?
    !(EOF / SentenceStarter / PO_Free)
    &{ return err("After erasing a sentence with RA, the following sentence starter cannot be elided (prefix the sentence with A/O/NI)")}

SentenceO = starter:O_Free !E_NotDefinableO defined:VerbDefinable definition:DefinitionWithArguments
    { return { kind: "O Sentence", starter, defined, definition }}
SentenceA = starter:A_Elidible definition:DefinitionWithArguments { return { kind: "A Sentence", starter, definition}}
SentenceNI = starter:NI_Free !E_NotDefinableNI pred:VerbDefinable { return { kind: "NI Sentence", starter, pred }}

E_NotDefinableO = !VerbDefinable &{ return err("O must be followed by a definable word (root, compound, freeform variable or GI, possibly namespaced)")}
E_NotDefinableNI = !VerbDefinable &{ return err("NI must be followed by a definable word (root, compound, freeform variable or GI, possibly namespaced)")}

// # Chaining ========================================

DefinitionWithArguments = args: ArgumentsList? chain:Chain
    {
        if(args != null) return { args, chain }
        return chain
    }
ArgumentsList = list:(KI_Free / GI_Free / BA_Free)* end:BE_Free { return { list, end }}

Chain = erased:ChainErased* !E_ChainEmpty inner:ChainInner
    {
        if(erased?.length) return {erased, ...inner}
        return inner
    }
ChainErased = chain:ChainInner eraser:ChainEraser { return { chain, eraser }}
// Stacked BI are kept in order (outermost first): single node, or array when several.
ChainNegation = neg:BI_Free chain:Chain {
    var inner = chain.wide_negation;
    var negs = inner == null ? neg : [neg, ...(Array.isArray(inner) ? inner : [inner])];
    return {...chain, wide_negation: negs}
}

E_ChainEmpty = !ChainInner &{ return err("A chain must contain at least one (non erased) verb")}
E_ResumeChainEmpty = !ChainVerbAndBinds &{ return err("PA must be followed by a verb, for which it'll resume bindings to the latest instance up the chains")}

ChainInner = ChainNegation
    / chain:ChainVerbAndBinds next:ChainInner?
    // ECHO-resumptive, allows to resume binds to a verb higher in the chain.
    // Can occur multiple times so that it also works when using ECHO-resumptive
    // inside a previous resume chain.
    resume:(
        resume_start:PA_Free !E_ResumeChainEmpty resume_chain:ChainVerbAndBinds
        // Only match here if the first verb of the resume chain matches this step
        // verb. If that'es not the case, do not match so that this step finish matching
        // and it tries to match again on the immediatly higher step.
        &{
            return same_structure(chain.verb, resume_chain.verb)
        }
        resume_next:ChainInner?
        {
            var res = { start: resume_start, chain: resume_chain };

            if(resume_next != null) res.next = resume_next;

            return res
        }
    )*
    {
        if(next != null) chain.next = next;

        if(resume?.length == 1) chain.resume = resume[0];
        if(resume?.length > 1) chain.resume = resume;

        return chain
    }

ChainVerbAndBinds = select:Select? !E_SelectEmpty verb:ChainVerb exp:ExplicitBindGroup*
    {
        var chain = { }

        if(select != null) chain.select = select;

        chain.verb = verb;

        if(exp?.length == 1) chain.explicit_binds = exp[0];
        else if(exp?.length > 1) chain.explicit_binds = exp;

        return chain;
    }

ExplicitBindGroup = first:ExplicitBindFirst next:ExplicitBindNext* end:VEI_Elidible
    {
        return {
            binds: [first, ...next].map(x => {
                var res = {};

                if(x[0] != null) res.wide_negation = x[0];

                res.start = x[1];
                res.inner = x[2];

                return res
            }),
            end
        }
    }
ExplicitBindFirst = neg:BI_Free? start:VI_Free !E_BindEmptyVI inner:DefinitionWithArguments { return [neg, start, inner] }
ExplicitBindNext = neg:BI_Free? start:FI_Free !E_BindEmptyFI inner:DefinitionWithArguments { return [neg, start, inner] }

// The lookahead skips the Chain rule so that E_ChainEmpty is not queued first; an argument list
// is left to Chain so that its own empty-chain error is reported.
E_BindEmptyVI = !(ArgumentsList / ChainInner) &{ return err("VI must be followed by a chain")}
E_BindEmptyFI = !(ArgumentsList / ChainInner) &{ return err("FI must be followed by a chain")}

ChainVerb = verb:(ChainVerbModified / ChainVerbSelect) post:FreePostfix*
    {
        if(post?.length)
            verb.post = post;
        return verb
    }
ChainVerbModified = modifiers:(ZI_Free Select? !E_SelectEmpty)+ !E_ModifiedEmpty modified:(ChainVerbModified / ChainVerbSelect)
    {
        var res = { ...modified }

        modifiers = modifiers.map(x => {
            var res = { modifier: x[0] };
            if(x[1] != null) res.select = x[1];
            return res
        })

        if(modifiers?.length == 1) res.modifiers = modifiers[0];
        if(modifiers?.length > 1) res.modifiers = modifiers;

        return res;
    }
ChainVerbSelect = VerbDefinableUsage / VerbInlineAssignment / KI_Free / BA_Free / MI_Free
    / VerbQuote / VerbEnum / BorrowingGroup / Number

// SI is only read as a selection when a verb follows it.
Select = @SI_Free &ChainVerb
E_SelectEmpty = !ChainVerb SI_Free !ChainVerb &{ return err("SI must be followed by a verb")}
E_ModifiedEmpty = !ChainVerb &{ return err("ZI must be followed by a verb")}

// # Definable =======================================

VerbInlineAssignment = pre:FreePrefix* start:BO_Free verb:(KI_Free / VerbDefinable)
    { return { kind: "InlineAssignment", pre, start, verb }}
VerbDefinable = !MI_Free @VerbDefinableUsage
VerbDefinableUsage = namespace:VerbDefinableNamespace* verb:VerbDefinablePart
    {
        if(namespace?.length == 1)
            return { namespace: namespace[0], ...verb }
        if(namespace?.length > 1)
            return { namespace: namespace, ...verb }
        return verb
    }
VerbDefinableNamespace = parent:(VerbDefinablePart / MI_Free) sep:PI_Free
    { return { parent, sep }}
VerbDefinablePart = pre:FreePrefix* Spaces? !E_NoVowelBeforeH
    word:(GI_Free / FreeformVariable / Compound / RootWord)
    {
        if(pre?.length)
            return { pre, ...word }
        return word
    }

// # Quotes =============================================

VerbQuote = GrammaticalQuote / SingleWordQuote / ForeignQuote / SpellingQuote

GrammaticalQuote =
    start:CA_Free
    &{ gram_quote_nesting++; return true }
    // hack to decrement quote nesting regardless of parsing success
    text:(
        @Text &{ gram_quote_nesting--; return true}
        / &{ gram_quote_nesting--; return false}
    )
    end:CAI_Elidible

    // Warning if non-final quote terminator CAI is elided and text contains multiple sentences
    (
        !(Spaces? EOF)
        &{
            function isComplex() {
                if (end.elided != true) return false;
                if (text.paragraphs == null) return false;
                if (text.paragraphs.length > 1) return true;

                let non_elided_sentences = text.paragraphs[0].sentences
                    .filter(s => s.eraser == undefined)
                    .length;
                if (non_elided_sentences > 1) return true;

                return false;
            }

            if (isComplex()) {
                warn("Non text-final CAI is discouraged to be elided when quote contains multiple sentences "
                + "as the scope of the scope can easily get confusing.");
            }

            return true;
        }
    )?

    { return { kind: "GrammaticalQuote", start, text, end }}

SingleWordQuote = start:CI_Free Spaces? word:(NativeWord / Compound / Borrowing)
    { return { kind: "SingleWordQuote", start, word }}

ForeignQuote = (ForeignQuoteElided / ForeignQuoteSimple / ForeignQuoteEscaped)
ForeignQuoteElided = start:COI_Free { return { kind: "Foreign Quote", particle: start}}
ForeignQuoteSimple = start:CO_Free
    (!QuoteMarkStart SpaceChar)*
    QuoteMarkStart from:Offset content:(!QuoteMarkEnd @.)* to:Offset !E_UnclosedForeignQuote end:QuoteMarkEnd
    {
        foreign_quote_spans.push([from, to]);
        return { kind: "ForeignQuote", start, content: content.join("")}
    }
ForeignQuoteEscaped = start:CO_Free Spaces? mark_start:NativeForm !E_SpacedQuoteMarkStart QuoteMarkStart from:Offset
    content:(
        !(
            &{ return save_pending_error() }
            (
                QuoteMarkEnd mark_end:NativeWord &{ return mark_start == mark_end.word }
                &{ end_saved_pending_error(true); return true }
                / &{ end_saved_pending_error(true); return false }
            )
        )
        @.
    )*
    to:Offset
    !E_UnclosedForeignQuote
    QuoteMarkEnd mark_end:NativeWord &{ return mark_start == mark_end.word }
    {
        foreign_quote_spans.push([from, to]);
        return { kind: "ForeignQuote", start, delim: mark_start, content: content.join("")}
    }

E_UnclosedForeignQuote = EOF &{ return err("Unclosed foreign quote (missing ])") }
E_SpacedQuoteMarkStart = (!QuoteMarkStart SpaceChar)+ &QuoteMarkStart &{ return err("No space is allowed between the delimiter word and [") }

SpellingQuote = starter:CE_Free !E_SpellingEmpty items:SpellingQuoteItem+ end:CEI_Free { return { kind: "Spelling Quote", starter, items, end } }
E_SpellingEmpty = !SpellingQuoteItem &{ return err("A spelling quote needs at least one unit") }
SpellingQuoteItem = Spaces? !CEI x:(InitialPair / Consonant)? y:Vhowels { return recur_join([x, y]) }

// # Enum =============================================

VerbEnum = start:PE_Free inner:(VerbEnumCompact / VerbEnumFull) end:PEI_Elidible
    {
        var res = {start, ...inner}
        res.end = end
        return res
    }

VerbEnumCompact = sep:BU_Free items:(BI_Free? ChainVerbAndBinds)* !BU_Free
    { return { sep, items: items.map((x) => {
        if(x[0] != null)
            return { wide_negation:x[0], chain: x[1] }
        return { chain: x[1] }
    }) }}
VerbEnumFull = args:ArgumentsList? x:Chain y:(BU_Free Chain)*
    {
        var res = {}

        if(args != null) res.args = args;
        res.items = [
            {sep: null, chain:x},
            ...(y.map((x) => {
                return {sep: x[0], chain: x[1] }
            }))
        ];
        return res
    }

// # Numbers ==========================================

Number "number" = x:NumberFormat
    &{
        if(x.fract == null && x.repeat != null) {
            return err("Repeating digits can only appear in a fractional part (started with JO)");
        }

        // The fractional part may be empty (to joi = -3, to jo ja to = 3.333...), but the
        // number needs at least one digit somewhere, or a magnitude.
        var fract_digits = x.fract != null && x.fract.value.length > 0;
        if(x.int == null && !fract_digits && x.repeat == null && x.magn == null) {
            return err(
                "Cannot specify a number without digits.\n" +
                "Provide an integer part, a fractional part (with JO) or a magnitude (with JE)"
            );
        }

        return true;
    }
    { return { kind: "Number", value: x }}

NumberFormat = !E_NumberEndAlone
    parts:(NumberBase / NumberInt / NumberFractional / NumberRepeat / NumberMagnitude)+ end:JI_Elidible
    !{
        var latest_part_id = 0;

        for(var part of parts) {
            var part_id = 0;

            if(part.base != null) part_id = 1;
            else if(part.int != null) part_id = 2;
            else if(part.fract != null) part_id = 3;
            else if(part.repeat != null) part_id = 4;
            else if(part.magn != null) part_id = 5;

            if(part_id <= latest_part_id)
                return err("Numbers parts must follow order [base JU int JO fract JA repeat JE magn JI] without duplicates");

            latest_part_id = part_id
        }
    }
    {
        var res = {};
        for(var part of parts)
            res = {...res, ...part, end};
        return res
    }
NumberBase = !E_NumberEmptyBase value:TI_Free sep:JU_Free { return { base: { value, sep } } }
NumberInt = value:NumberDigits { return { int: value } }
NumberFractional = sep:JO_Free value:TI_Free* { return { fract: { sep, value } } }
NumberRepeat = !E_NumberEmptyRepeat sep:JA_Free value:NumberDigits { return { repeat: { sep, value }}}
NumberMagnitude = !E_NumberEmptyMagnitude sep:JE_Free value:NumberDigits { return { magn: { sep, value }}}
NumberDigits = TI_Free+

E_NumberEndAlone = JI_Free &{ return err("JI cannot be used alone, must be preceded by at least one number part") }
E_NumberEmptyBase = JU_Free &{ return err("JU must be prefixed by at least one TI") }
E_NumberEmptyRepeat = JA_Free !NumberDigits &{ return err("JA must be followed by at least one TI") }
E_NumberEmptyMagnitude = JE_Free !NumberDigits &{ return err("JE must be followed by at least one TI") }

// # Borrowing groups =================================

BorrowingGroup = x:(Spaces? @Borrowing)+ y:BE_Elidible { return { kind: "BorrowingGroup", group: x, end: y } }

// # Free pre/post ========================================

FreePrefix "free prefix" = FreeMetadata
FreePostfix "free postfix" = FreeInterjection / FreeParenthetical

FreeInterjection = tag:DE_Free select:Select? !E_SelectEmpty verb:(ChainVerbModified / ChainVerbSelect)
    { return { kind: "Interjection", tag, select, verb } }

FreeParenthetical = start:DA_Free !E_EmptyParenthetical content:Text !E_UnclosedParenthetical end:DAI_Free
    { return { kind: "Parenthetical", start, content, end } }
E_EmptyParenthetical = &DAI_Free &{ return err("Parenthetical cannot be empty") }
E_UnclosedParenthetical = !DAI_Free &{ return err("Unclosed parenthetical (missing dai)") }

FreeMetadata = scope:FreeScope? meta:DI_Free {
    if(scope != null)
        return { scope, meta }
    return { meta }
}
FreeScope = DU_Free

// # Particle families with free pre/post ================

A_Free   = pre:FreePrefix* Spaces? w:A     post:FreePostfix* { return with_free(w, pre, post) }
O_Free   = pre:FreePrefix* Spaces? w:O     post:FreePostfix* { return with_free(w, pre, post) }
NI_Free  = pre:FreePrefix* Spaces? w:NI                      { return with_free(w, pre, []) }

BI_Free  = pre:FreePrefix* Spaces? w:BI    post:FreePostfix* { return with_free(w, pre, post) }
BE_Free  =                 Spaces? w:BE                      { return with_free(w, [], []) }
BA_Free  = pre:FreePrefix* Spaces? w:BA                      { return with_free(w, pre, []) }
BO_Free  = pre:FreePrefix* Spaces? w:BO                      { return with_free(w, pre, []) }
BU_Free  = pre:FreePrefix* Spaces? w:BU                      { return with_free(w, pre, []) }

DI_Free  =                 Spaces? w:DI                      { return with_free(w, [], []) }
DE_Free  =                 Spaces? w:DE                      { return with_free(w, [], []) }
DA_Free  =                 Spaces? w:DA                      { return with_free(w, [], []) }
DAI_Free =                 Spaces? w:DAI                     { return with_free(w, [], []) }
DO_Free  =                 Spaces? w:DO                      { return with_free(w, [], []) }
DU_Free  =                 Spaces? w:DU                      { return with_free(w, [], []) }

SI_Free  = pre:FreePrefix* Spaces? w:SI                      { return with_free(w, pre, []) }
ZI_Free  = pre:FreePrefix* Spaces? w:ZI                      { return with_free(w, pre, []) }
FI_Free  = pre:FreePrefix* Spaces? w:FI    post:FreePostfix* { return with_free(w, pre, post) }
VI_Free  = pre:FreePrefix* Spaces? w:VI    post:FreePostfix* { return with_free(w, pre, post) }
VEI_Free =                 Spaces? w:VEI                     { return with_free(w, [], []) }

GI_Free  =                 Spaces? w:GI                      { return with_free(w, [], []) }
KI_Free  =                 Spaces? w:KI                      { return with_free(w, [], []) }
MI_Free  = pre:FreePrefix* Spaces? w:MI                      { return with_free(w, pre, []) }

PI_Free  =                 Spaces? w:PI                      { return with_free(w, [], []) }
PE_Free  = pre:FreePrefix* Spaces? w:PE    post:FreePostfix* { return with_free(w, pre, post) }
PEI_Free =                 Spaces? w:PEI                     { return with_free(w, [], []) }
PA_Free  =                 Spaces? w:PA                      { return with_free(w, [], []) }
PO_Free  = pre:FreePrefix* Spaces? w:PO    post:FreePostfix* { return with_free(w, pre, post) }
PU_Free  =                 Spaces? w:PU                      { return with_free(w, [], []) }

TI_Free  =                 Spaces? w:TI                      { return with_free(w, [], []) }

JI_Free  =                 Spaces? w:JI                      { return with_free(w, [], []) }
JE_Free  =                 Spaces? w:JE                      { return with_free(w, [], []) }
JA_Free  =                 Spaces? w:JA                      { return with_free(w, [], []) }
JO_Free  =                 Spaces? w:JO                      { return with_free(w, [], []) }
JU_Free  =                 Spaces? w:JU                      { return with_free(w, [], []) }

CI_Free  = pre:FreePrefix* Spaces? w:CI                      { return with_free(w, pre, []) }
CE_Free  = pre:FreePrefix* Spaces? w:CE                      { return with_free(w, pre, []) }
CEI_Free = pre:FreePrefix* Spaces? w:CEI                     { return with_free(w, pre, []) }
CA_Free  = pre:FreePrefix* Spaces? w:CA                      { return with_free(w, pre, []) }
CAI_Free = pre:FreePrefix* Spaces? w:CAI                     { return with_free(w, pre, []) }
CO_Free  = pre:FreePrefix* Spaces? w:CO                      { return with_free(w, pre, []) }
COI_Free = pre:FreePrefix* Spaces? w:COI                     { return with_free(w, pre, []) }

A_Elidible   = x:A_Free?   { return elidible(x, { family: "A", word: "a" })}
BE_Elidible  = x:BE_Free?  { return elidible(x, { family: "BE", word: "be" })}
PEI_Elidible = x:PEI_Free? { return elidible(x, { family: "PEI", word: "pei" })}
VEI_Elidible = x:VEI_Free? { return elidible(x, { family: "VEI", word: "vei" })}
JI_Elidible  = x:JI_Free?  { return elidible(x, { family: "JI", word: "jie" })}
CAI_Elidible = x:CAI_Free? { return elidible(x, { family: "CAI", word: "cai" })}

// # Particle families ==============================

ClassifiedParticle = A / O / NI
    / MI
    / PI / PE / PEI / PA / PO / PU
    / BI / BE / BA / BO / BU
    / FI / VI / VEI
    / TI
    / DI / DE / DA / DAI / DO / DU
    / SI / ZI
    / CI / CE / CEI / CA / CAI / CO / COI / CU
    / JI / JE / JA / JO / JU
    / KI / GI

A   = &ParticleWord        &(OH &a ParticleFormNAOX OH &PostWord)    x:ParticleWord { return fam(x, "A") }
O   = &ParticleWord        &(OH &o ParticleFormNAOX OH &PostWord)    x:ParticleWord { return fam(x, "O") }
NI  = &ParticleWord        &(OH &n ParticleFormNAOX OH &PostWord)    x:ParticleWord { return fam(x, "NI") }

MI  = &ParticleWord        &(OH m OH Vhowels OH &PostWord)           x:ParticleWord { return fam(x, "MI") }

PI  = &ParticleWord        &(OH p OH &i Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "PI") }
PE  = &ParticleWord !(PEI) &(OH p OH &e Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "PE") }
PEI = &ParticleWord        &(OH p OH e OH i OH &PostWord)            x:ParticleWord { return fam(x, "PEI") }
PA  = &ParticleWord        &(OH p OH &a Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "PA") }
PO  = &ParticleWord        &(OH p OH &o Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "PO") }
PU  = &ParticleWord        &(OH p OH &u Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "PU") }

BI  = &ParticleWord        &(OH b OH &i Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "BI") }
BE  = &ParticleWord        &(OH b OH &e Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "BE") }
BA  = &ParticleWord        &(OH b OH &a Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "BA") }
BO  = &ParticleWord        &(OH b OH &o Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "BO") }
BU  = &ParticleWord        &(OH b OH &u Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "BU") }

FI  = &ParticleWord        &(OH f OH Vhowels OH &PostWord)           x:ParticleWord { return fam(x, "FI") }
VI  = &ParticleWord !(VEI) &(OH v OH Vhowels OH &PostWord)           x:ParticleWord { return fam(x, "VI") }
VEI = &ParticleWord        &(OH v OH e OH i OH &PostWord)            x:ParticleWord { return fam(x, "VEI") }

TI = W_TIMinusSymbol? @TI_Symbol W_TIMinusSymbol? W_TIMathSymbols? / TI_Word
TI_Word = &ParticleWord    &(OH t OH Vhowels OH &PostWord)           x:ParticleWord { return fam(x, "TI") }
TI_Symbol = x:DigitSymbol                                                           { return { family:"TI", symbol: x, span: span() }}

DI  = &ParticleWord        &(OH d OH &i Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "DI") }
DE  = &ParticleWord        &(OH d OH &e Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "DE") }
DA  = &ParticleWord !(DAI) &(OH d OH &a Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "DA") }
DAI = &ParticleWord        &(OH d OH a OH i OH &PostWord)            x:ParticleWord { return fam(x, "DAI") }
DO  = &ParticleWord        &(OH d OH &o Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "DO") }
DU  = &ParticleWord        &(OH d OH &u Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "DU") }

SI  = &ParticleWord        &(OH s OH Vhowels OH &PostWord)           x:ParticleWord { return fam(x, "SI") }
ZI  = &ParticleWord        &(OH z OH Vhowels OH &PostWord)           x:ParticleWord { return fam(x, "ZI") }

CI  = &ParticleWord        &(OH c OH &i Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "CI") }
CE  = &ParticleWord !(CEI) &(OH c OH &e Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "CE") }
CEI = &ParticleWord        &(OH c OH e OH i OH &PostWord)            x:ParticleWord { return fam(x, "CEI") }
CA  = &ParticleWord !(CAI) &(OH c OH &a Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "CA") }
CAI = &ParticleWord        &(OH c OH a OH i OH &PostWord)            x:ParticleWord { return fam(x, "CAI") }
CO  = &ParticleWord !(COI) &(OH c OH &o Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "CO") }
COI = &ParticleWord        &(OH c OH o OH i OH &PostWord)            x:ParticleWord { return fam(x, "COI") }
CU  = &ParticleWord        &(OH c OH &u Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "CU") }

JI  = &ParticleWord        &(OH j OH &i Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "JI") }
JE  = &ParticleWord        &(OH j OH &e Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "JE") }
JA  = &ParticleWord        &(OH j OH &a Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "JA") }
JO  = &ParticleWord        &(OH j OH &o Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "JO") }
JU  = &ParticleWord        &(OH j OH &u Vhowels OH &PostWord)        x:ParticleWord { return fam(x, "JU") }

KI  = &ParticleWord        &(OH k OH Vhowels OH &PostWord)           x:ParticleWord { return fam(x, "KI") }
GI  = &ParticleWord        &(OH g OH Vhowels OH &PostWord)           x:ParticleWord { return fam(x, "GI") }

W_TIMinusSymbol = &HyphenChar OH { warn(
`Eberban doesn't support minus sign symbol and this is considered an hyphen, which is not allowed here.
Use particle "joi" to make a number negative, or use appropriate verb to perform substraction.`
)}
W_TIMathSymbols = &( " "* [/+*]) { warn(
`Eberban doesn't support math symbols, which are considered spaces.
Uuse appropriate verb to perform mathematical operation.`
)}

// # Compounds ========================================

Compound "compound" = W_HyphenPreWord? !i @CompoundInner
CompoundInner = CompoundN / Compound3 / Compound2
Compound2 = v:(e/i) W_CompoundPrefixPostHyphen?
    list:CompoundWord|2| { return { family: "Compound", prefix: v, content: list, span: span() }}
Compound3 = v:(e/i) W_CompoundHyphenInPrefix? (&(n i) { warn(compoundPrefixI(v, "n")) })? n W_CompoundPrefixPostHyphen?
    list:CompoundWord|3| { return { family: "Compound", prefix: v + "n", content: list, span: span() }}
CompoundN = v:(e/i) W_CompoundHyphenInPrefix? (&(r i) { warn(compoundPrefixI(v, "r")) })? r W_CompoundPrefixPostHyphen?
    list:(!CompoundNEnd @CompoundWord)* end:CompoundNEnd
    &{
        if (list.length == 0)
            return err(`Empty compounds are not allowed`)
        return true
    } {
        if (list.length == 1) {
            warn(`Don't use compounds of size 1, directly use the word "${stringify_word(list[0])}" instead`);
        } else if (list.length == 2) {
            warn(`Use fixed-size compound "${stringify_compound(v, list)}" instead`);
        } else if (list.length == 3) {
            warn(`Use fixed-size compound "${stringify_compound(v + "n", list)}" instead`);
        }

        return { family: "Compound", prefix: v + "r", content: list, postfix: "e", span: [span()[0], end] }
    }
// Returns the offset after the closing e, before the trailing spaces
CompoundNEnd = Spaces W_HyphenPreWord? e W_HyphenPostWord? end:Offset Spaces { return end }
Offset = "" { return location().start.offset }
CompoundWord = !E_SpacedIPrefix Spaces? !E_IncompleteCompound @(CompoundInner / Borrowing / NativeWord)

E_SpacedIPrefix = Spaces i &{ return err(
`The 'i' compound prefix must be attached to the outer prefix (write 'ei', not 'e i'). To write it out fully, use 'e e'.`
)}
E_IncompleteCompound = EOF &{ return err(
`Compound is incomplete. If compound contains a borrowing, be sure to end the borrowing with a space to mark its end`
)}
W_CompoundPrefixPostHyphen = &HyphenChar OH { warn(
`Hyphen is not allowed after the e/EN/ER prefix of a compound, you can use space instead`
)}
W_CompoundHyphenInPrefix = &HyphenChar OH &(n/r) { warn(
`Hyphen is not allowed inside the EN/ER prefix of a compound`
)}

// # Freeform words ==================================

FreeformVariable "freeform variable" =
    W_FreeformVariablePreHyphen? i
    (   Spaces W_FreeformVariablePrefixHyphen?
        / W_FreeformVariablePrefixHyphen? W_IInitialFreeformVariable?
    )
    x:FreeformContent W_HyphenPostWord? FreeformEnd
    { return { family:"FFVariable", prefix: "i", content: recur_join(x), span: span() } }
Borrowing "borrowing" =
    W_BorrowingVariablePreHyphen? u
    (   Spaces W_BorrowingPrefixHyphen?
        / W_BorrowingPrefixHyphen? W_UInitialBorrowing?
    )
    x:FreeformContent W_HyphenPostWord? FreeformEnd
    { return { family:"Borrowing", prefix: "u", content: recur_join(x), span: span() } }
FreeformContent =
    (FreeformConsonants W_HyphenAfterMedialOrTriplet?/ h W_FreeformHyphenAfterH?)?
    Vhowels
    (FreeformConsonants Vhowels)*
    W_HyphenBeforeFinalConsonant? !E_FreeformMultiConsonentsEnding Consonant?
FreeformConsonants = TripletFreeform
    / MedialPair
    / @(Sonorant / m) OH @Consonant
    / OH @(&InitialPair W_HyphenInInitialPair? InitialPair / Consonant) W_FreeformHyphenAfterInitial?
FreeformEnd = &(SentenceEraser / SpaceChar / EOF)

W_FreeformVariablePreHyphen = &HyphenChar OH &i { warn(
`Hyphen is not allowed before the i prefix of a freeform variable`
)}
W_BorrowingVariablePreHyphen = &HyphenChar OH &u { warn(
`Hyphen is not allowed before the u prefix of a borrowing`
)}

W_FreeformVariablePrefixHyphen = &HyphenChar OH { warn(
`Hyphen is not allowed after the i prefix of a freeform variable, you can use space instead`
)}
W_BorrowingPrefixHyphen = &HyphenChar OH { warn(
`Hyphen is not allowed after the u prefix of a borrowing, you can use space instead`
)}

W_IInitialFreeformVariable = OH &i { warn(
`Freeform variables with content starting with i are required to start with a space without hyphen ("i i...")`
)}
W_UInitialBorrowing = OH &u { warn(
`Borrowings with content starting with u are required to start with a space without hyphen ("u u...")`
)}

W_FreeformHyphenAfterH = &HyphenChar OH { warn(
`Hyphen cannot appear after h.
If needed and possible, hyphen at the end of this syllable`
)}
W_FreeformHyphenAfterInitial = &HyphenChar OH &Vowel { warn(
`Hyphen is not allowed after an initial pair or consonant.
If needed and possible, hyphen before the pair or consonant; or after the following vowel`
)}
W_HyphenBeforeFinalConsonant = &HyphenChar OH &Consonant { warn(
`Hyphen is not allowed before final consonant as the syllable ends after it.
If needed, hyphen before this syllable.`
)}
E_FreeformMultiConsonentsEnding = Consonant OH Consonant &{ return err(
`Borrowing/freeform can end with at most 1 consonant`
)}


// # Native words ================================

NativeWord = RootWord / ParticleWord
NativeForm = RootForm / ParticleForm

ParticleWord "particle" = x:ParticleForm &PostWord { return { family:"Particle", word: x, span: span() }}
ParticleForm = W_HyphenPreWord?
	x:(ParticleFormCV / ParticleFormNAOX)
    W_HyphenPostWord?
    { return recur_join(x) }

ParticleFormCV =
    !Sonorant @Consonant W_HyphenAfterInitial?
    @Vhowels
    !MedialPair

ParticleFormNAOX =
	@(n W_HyphenAfterInitial?/ &a / &o)
    @Vhowels
    @SonorantThenVhowels*
    !E_ParticleSonorantPair
    W_HyphenBeforeFinalSonorant? @Sonorant?
    !MedialPair

E_ParticleSonorantPair = x:Sonorant OH y:Sonorant
	&{ return err(`"${x}${y}": two sonorants cannot follow each other in a particle (words starting with n, a or o are always particles, never roots)`) }

RootWord "root" = x:RootForm &PostWord { return { family:"Root", word: x, span: span() }}
RootForm = !Sonorant W_HyphenPreWord? !E_RootStartsWithMedialPair
	x:(RootFormCVX / RootFormCVS / RootFormCCVX)
    W_HyphenPostWord?
    { return recur_join(x) }

E_RootStartsWithMedialPair = &MedialPair x:Consonant OH y:Consonant
	&{ return err(`"${x}${y}" is a medial pair, not a valid root start. Roots start with a single consonant or an initial pair; medial pairs only appear between vowels.`) }

RootFormCVX =
	@Consonant W_HyphenAfterInitial?
    @Vhowels
    @RootMedialOrSonorantThenVowels+
    W_HyphenBeforeFinalSonorant? @Sonorant?
RootFormCVS =
	@Consonant W_HyphenAfterInitial?
    @Vhowels
    W_HyphenBeforeFinalSonorant? @Sonorant
RootFormCCVX =
    W_HyphenInInitialPair? @InitialPair W_HyphenAfterInitial?
    @Vhowels
    @RootMedialOrSonorantThenVowels*
    W_HyphenBeforeFinalSonorant? @Sonorant?

RootMedialOrSonorantThenVowels = RootMedialThenVhowels / SonorantThenVhowels / E_InvalidMedialPair
// An initial pair after a vowel starts the next word; any other pair is invalid.
E_InvalidMedialPair = !Sonorant !Initial x:Consonant OH y:Consonant
	&{ return err(`"${x}${y}" is not a valid pair inside a root: it is neither a medial pair nor an initial pair starting the next word`) }
SonorantThenVhowels = OH @Sonorant !Sonorant W_HyphenAfterMedialSonorant? @Vhowels
RootMedialThenVhowels = W_HyphenBeforeMedialOrTriplet? RootMedialOrTriplet W_HyphenAfterMedialOrTriplet? Vhowels

W_HyphenAfterInitial = &HyphenChar OH { warn(
`Hyphen is not allowed after an initial pair or consonant.
If needed, hyphen after the following vowel if the word is made of multiple syllables`
)}

W_HyphenBeforeMedialOrTriplet = &HyphenChar OH &RootMedialOrTriplet { warn(
`Hyphen is not allowed before a medial pair XY or triplet XYZ.
If needed, try X-Y or X-YZ`
)}
W_HyphenAfterMedialOrTriplet = &HyphenChar OH { warn(
`Hyphen is not allowed after a medial pair XY or triplet XYZ.
If needed, try X-Y or X-YZ`
)}
W_HyphenAfterMedialSonorant = &HyphenChar OH &Vowel { warn(
`Hyphen is not allowed after a medial sonorant.
If needed, hyphen before the sonorant`
)}
W_HyphenBeforeFinalSonorant = &HyphenChar OH &Sonorant { warn(
`Hyphen is not allowed before final sonorant as the syllable ends after it.
If needed, hyphen before this syllable.`
)}

W_HyphenPreWord = &HyphenChar OH { warn("Hyphen is not allowed at the start of a word" ) }
W_HyphenPostWord = &HyphenChar OH &PostWord { warn("Hyphen is not allowed at the end of a word" ) }

PostWord = !Sonorant &Consonant / DigitSymbol / Spaces

// # Vowels and Vhowels ================================

Vhowels = !E_NoVowelBeforeH x:Vowels y:(OH !E_NoVowelAfterH @h W_HyphenAfterH? @Vowels )* { return recur_join([x, ...y]) }
Vowels =
    x:Vowel
    y:(
        OH @Vowel

    )*
    &{
        if(y === [])
            return true;


        if(x === y[0]) {
            return err(`Hyphen cannot be used between 2 instances of the same vowel`)
        }

        for(var i = 1; i < y.length; i++) {
            if(y[i-1] === y[i]) {
                return err(`Hyphen cannot be used between 2 instances of the same vowel`)
            }
        }

        return true
    }
    { return [x, ...y].join("") }
W_HyphenAfterH = &HyphenChar OH { warn("Hyphen should appear before h (where the syllable starts)") }
E_NoVowelBeforeH = h &{ return err("h can only appear between vowels") }
E_NoVowelAfterH = h OH !Vowel &{ return err("h can only appear between vowels") }

// # Triplets ================================

RootMedialOrTriplet = !Sonorant TripletRoot / MedialPair

// A triplet fits one of these shapes:
//   1. Medial+Initial: XY is a medial pair and YZ is an initial pair (e.g. pks, ktc, bgz).
//   2. Onset+Liquid: XY is a medial or initial pair with Y != m, and Z is a liquid r or l
//      (e.g. pkl, ptr, spl, str).
//   3. (freeforms only) X is a sonorant and YZ is an initial pair or a CS medial pair.
TripletRoot     = TripletMedialInitial / TripletOnsetLiquid / TripletInvalid_Root
TripletFreeform = TripletMedialInitial / TripletOnsetLiquid / TripletSonorantX_Freeform / TripletInvalid_Freeform

TripletMedialInitial      = &MedialPair &(Consonant OH InitialVoiced) tri:TripletMatch { return tri.join("") }
TripletOnsetLiquid        = &(MedialPair / InitialVoiced)
                            &(Consonant OH !(m / Sonorant) Consonant OH Liquid) tri:TripletMatch { return tri.join("") }
TripletSonorantX_Freeform = &Sonorant !E_TripletYZ_SonorantX          tri:TripletMatch { return tri.join("") }

TripletInvalid_Root     = &TripletMatch !E_TripletInvalid_Root     tri:TripletMatch { return tri.join("") }
TripletInvalid_Freeform = &TripletMatch !E_TripletInvalid_Freeform tri:TripletMatch { return tri.join("") }

TripletMatch "triplet" = !E_Quadruplet @Consonant OH @Consonant W_HyphenInInitialPairOfTriplet? @Consonant

W_HyphenInInitialPairOfTriplet = &HyphenChar OH &Consonant { warn("In triplet, XY-Z is not allowed. If needed change to X-YZ") }
E_Quadruplet = Consonant|4|
	&{ return err(`Up to 3 consonants (triplet) can appear in a row`) }

E_TripletYZ_SonorantX = Consonant !Initial !MedialCSonorant x:Consonant OH y:Consonant
	&{ return err(`In triplet XYZ where X is a sonorant, YZ must be an initial pair or a consonant-sonorant medial pair, but ${x}${y} isn't`) }

E_TripletInvalid_Root =
	// Y = m: specific rejection
	&(MedialPair / InitialVoiced) x:Consonant OH m OH z:Consonant
		&{ return err(`Triplet XYZ where Y is m is not allowed (m + sonorant is hard to utter), but is ${x}m${z}`) }
	// XY is neither a medial nor an initial pair
	/ !(MedialPair / InitialVoiced) x:Consonant OH y:Consonant
		&{ return err(`In roots, triplet XYZ requires XY to be a medial pair or an initial pair, but ${x}${y} isn't`) }
	// XY is valid but YZ doesn't fit either allowed shape
	/ x:Consonant OH y:Consonant OH z:Consonant
		&{ return err(`Triplet XYZ ${x}${y}${z} doesn't fit any valid shape: either XY is a medial pair with YZ an initial pair, or XY is a medial/initial pair with Z a liquid (r or l)`) }
E_TripletInvalid_Freeform =
	&(MedialPair / InitialVoiced) x:Consonant OH m OH z:Consonant
		&{ return err(`Triplet XYZ where Y is m is not allowed (m + sonorant is hard to utter), but is ${x}m${z}`) }
	/ !(MedialPair / InitialVoiced / Sonorant) x:Consonant OH y:Consonant
		&{ return err(`Triplet XYZ requires XY to be a medial pair, an initial pair, or X to be a sonorant, but ${x}${y} isn't`) }
	/ x:Consonant OH y:Consonant OH z:Consonant
		&{ return err(`Triplet XYZ ${x}${y}${z} doesn't fit any valid shape`) }

// # Medial pair =================================

MedialPair "medial pair" = !Initial !E_InvalidPairs pair:MedialPatterns { return pair.join("") }
MedialPatterns = MedialN / MedialFV / MedialPlosive / MedialCSonorant
MedialN = @Liquid OH @n / @n OH @Liquid
MedialFV = @(f / v) OH @(Plosive / m)
MedialPlosive = @Plosive OH @(f / v / Plosive / m)
MedialCSonorant = @Sibilant OH @Sonorant / @Other OH @Sonorant

// # Initial pair =================================

W_HyphenInInitialPair = &(Consonant HyphenChar &Consonant { warn("Hyphen is not allowed inside an initial pair") })
InitialPair "initial pair" =
	&Initial !E_InvalidPairs
    pair:(@Consonant OH @Consonant) // handle warning separatly for better err messages in triplets
    !Consonant { return pair.join("") }
Initial =
	@(Plosive / f / v) OH @Sibilant
    / @Sibilant OH @Other
// Initial pair shape with matching voicing, checked without queuing an error.
InitialVoiced = !(Voiced OH Unvoiced / Unvoiced OH Voiced) @Initial

E_InvalidPairs = E_DoubledPair / E_PairVoiceness1 / E_PairVoiceness2 / E_SibilantPair
// Repeated letters merge, so the same consonant twice in a row is only seen across a hyphen.
E_DoubledPair = x:Consonant OH y:Consonant
	&{ return x === y ? err(`${x}-${y} is an invalid pair because both consonants are the same`) : false }
E_PairVoiceness1 = x:Voiced OH y:Unvoiced
	&{ return err(`${x}${y} is an invalid pair because consonants don't have the same voiceness`)}
E_PairVoiceness2 = x:Unvoiced OH y:Voiced
	&{ return err(`${x}${y} is an invalid pair because consonants don't have the same voiceness`)}
E_SibilantPair = x:Sibilant OH y:Sibilant
	&{ return err(`${x}${y} is an invalid pair because both consonants are sibilants (csjz)`)}

// # Categories of letters ============================

Other = p / b / t / d / v / f / k / g / m
Plosive = t / d / k / g / p / b
Sibilant = c / s / j / z
Sonorant = n / r / l

Consonant = @(Voiced / Unvoiced / Liquid / Nasal)
Nasal = m / n
Liquid = l / r
Voiced = b / d / g / v / z / j
Unvoiced = p / t / k / f / s / c

Vowel = @(i / e / a / o / u)

// # Erasers ========================================

SentenceEraser = x:(Spaces @RA+)+ Spaces { return recur_join(x, " ") }
ChainEraser = Spaces RI Spaces { return "ri" }
RA "ra" = r a { return "ra" }
RI "ri" = r i { return "ri" }

// # Eberban letters ===================================

i "i" = [iI]+ { return "i" }
e "e" = [eE]+ { return "e" }
a "a" = [aA]+ { return "a" }
o "o" = [oO]+ { return "o" }
u "u" = [uU]+ { return "u" }

h "h" = [hH]+ { return "h" }
n "n" = [nN]+ { return "n" }
r "r" = [rR]+ { return "r" }
l "l" = [lL]+ { return "l" }

m "m" = [mM]+ { return "m" }
p "p" = [pP]+ { return "p" }
b "b" = [bB]+ { return "b" }
f "f" = [fF]+ { return "f" }
v "v" = [vV]+ { return "v" }
t "t" = [tT]+ { return "t" }
d "d" = [dD]+ { return "d" }
s "s" = [sS]+ { return "s" }
z "z" = [zZ]+ { return "z" }
c "c" = [cC]+ { return "c" }
j "j" = [jJ]+ { return "j" }
g "g" = [gG]+ { return "g" }
k "k" = [kK]+ { return "k" }

// # Spaces / Pause ===========================================

Spaces = SpaceChar+ Hesitation? / EOF
SpaceChar = !(DigitSymbol / HyphenChar / EberbanLetter) (W_NonEberbanLetter / .)
EberbanLetter = [abcdefghijklmnoprstuvzABCDEFGHIJKLMNOPRSTUVZ]
W_NonEberbanLetter = x:[qwxy]i { warn_outside_foreign_quotes(`${x} is not an Eberban letter and is read as a space`) }
Hesitation = (n (SpaceChar+ / EOF))+


// # Special characters ====================================

OH = (HyphenChar [\n\r]*)? // Optional Hyphen with linebreak support
HyphenChar = [\u2010\u002D]

QuoteMarkStart = "["
QuoteMarkEnd = "]"

DigitSymbol "digit" = [0-9]

EOF = !.
