# Tooling plan

What was agreed with mia in the session of 2026-09-16/17, with the words that agreed it, and the
incremental reader agreed on 2026-11-30. Items 1, 2, 3 and 7 are implemented; the rest is not.

## Constraints

- mia: "i'd like to avoid breaking up stuff outside of the PEG grammar, or replacing it. PEG
  grammar required a lot of work and it is non trivial to make changes to it". The grammar stays
  as is; tools consume the tree it defines. The incremental reader (item 7) is a second parser
  building the same tree, checked against the PEG. mia, 2026-12-01, paraphrased: once the reader
  is finished, the PEG is removed entirely; until then, PEG bugs are not fixed.
- mia, on `.ai/`: "i prefered to use that to not be opinionated on which AI to use". No
  vendor-specific directories in the repository.
- New tooling in TypeScript inside `web/` so it imports the parser directly (assumption stated to
  mia, not contested).

## Agreed items, in order

1. **Parse corpus and CLI** (implemented). mia: "why not, but Eberban grammar is not very
   complex. at least it would easily catch regression if we ever update the PEG grammar."
   - `web/src/grammar/corpus/*.yaml`, one file per grammar area, format and shape notation in
     the corpus `README.md`. Cases carry `shape` (one-line structure), `error` (message
     substring), `warning`, `snapshot`, or `todo` for expectations pending a decision. Cases run
     on the PEG and on the reader; a `reader` block replaces the checks where the reader
     deliberately differs.
   - `web/src/grammar/corpus-properties.test.js`: every dictionary root and compound parses as
     itself, concatenated roots re-segment.
   - CLI in `web/`: `npm run cli -- parse "<text>"` prints the shape line and glosses,
     `npm run cli -- word <w>` reports class, transitivity, segmentation.
   - Expectations are written from the refgram, never bent to the parser. A mismatch is a
     finding for mia or a code fix after mia decides.
2. **Lowering** (implemented). mia: "that would be incredible".
   - One walker over the parse tree implementing [02-semantics.md](02-semantics.md), with a
     formula printer in the refgram notation as its backend. TypeScript under
     `web/src/semantics/` (`tree.ts`, `ir.ts`, `places.ts`, `lower.ts`, `print.ts`), described
     in its `README.md`. The intermediate form of `ir.ts` is the contract for any later backend.
   - Printer cases `formulas/*.yaml` (`text`, `formula` as exact printer output, Unicode
     `∧ ¬ ∃ ≡`), run by `formulas.test.js`. Expectations are written from the refgram, never bent
     to the code. CLI `npm run cli -- formula "<text>"`.
   - Supported and unsupported constructs: the "Coverage" section of the module `README.md`.
     Unsupported constructs produce an explicit node in the output, never a guess. Anaphora
     follows [02-semantics.md](02-semantics.md); projection is not implemented.
   - `an Q` lowers to `context Q_1(c,c')`; choosing `c'` is left to whoever evaluates the
     program. mia: "non deterministic is what matches the most the idea".
3. **Dictionary lint** (implemented). mia: "why not". `web/src/shared/dict-lint.js`, run by
   `npm run cli -- lint` and by `web/src/grammar/dictionary-lint.test.js`, which fails on any
   finding (no allowlist). Rules: every key parses as its `family` (particles through the
   grammar rule of the same name), `family` codes exist in `_family`, signature syntax (first
   mention typed, places a prefix of EAOU, a predicate-only first place may be written as A,
   generic predicate type `p(...)` on first mention), root transitivity versus signature, CCV
   and final `-i` iff predicate A place, gloss colon convention, compound components and
   `see_also` targets exist, `{...}` references and examples parse, Eberban `definition` fields
   parse and define their key. A `definition_draft` field is ignored by the lint. No stats
   command: "there is already counts displayed on the dictionary page".
4. **Evaluator** (planned, design and goals to be decided). mia, 2026-09-16: "we'll really need
   to have tools to interpret those sentences and write tests to ensure they are correct";
   2026-09-19: "the evaluation part [...] would require the lang to be more mature". It would
   consume the intermediate form of item 2. Nothing about its shape (test format, world model,
   handling of `an`, recursion, dictionary definitions) is settled.
5. **Base layer in Eberban** with fixtures, following [05-layering-and-modules.md](05-layering-and-modules.md).
   Then tenses as the first human-vocabulary exercise, measured on the ergonomics test set of
   [04-time-layer.md](04-time-layer.md) once mia has amended it.
6. **Vocabulary tooling.** mia: "why not". `propose-root` (generator + collision check + prefix
   family and vowel-scale patterns + nearest existing forms), `dict add` writing the entry and
   its id. Design guidelines: [09-vocabulary-design.md](09-vocabulary-design.md).
7. **Incremental reader** (implemented). TypeScript under `web/src/reader/`: reads word by word
   with a stack of frames, no lookahead and no backtracking. mia, paraphrased: the reader aims
   to be a much simpler parser that fixes the problems caused by the PEG's complexity. It builds
   the same tree as the PEG except where a decision below says otherwise; the parse corpus and
   the fuzz compare both to catch regressions, and where they diverge, the decisions here are
   the reference, not the PEG. Error messages may differ (more precise is welcome). Decisions
   with mia, 2026-11-30 and 2026-12-01, each with why it departs from the PEG:
   - The parsers read families only: every member of a family parses the same, and the meaning of
     individual members comes at a later stage. So the refgram's single-member families (DA, PI,
     PO, BU) and its JI after a non-integer are semantic rules, not grammar. mia (2026-12-08,
     translated): the parser only cares about families; meaning is given to individual members
     at a later step.
   - Words are read independently of syntax (`a mi vatsla` reads `vatsla`). Why: the PEG's
     segmentation depends on the syntax around a word, and read `va tsla` there.
   - RA erases the whole current sentence of the innermost open text, never past a quote or
     parenthetical boundary; `ra ra` erases one sentence; `ra` with nothing to erase does
     nothing. This holds even when the sentence read to its end before the junk (`a mi cai ra`
     erases `mi cai`). Why: the PEG ends a sentence wherever the next word may follow a finished
     sentence (`cai`, `vei`, `fi`...), and RA then erases only the junk after it. mia: that split
     was problematic; the PEG needs the rule to avoid misparsing some passages, the reader, with
     no backtracking, does not.
   - No postfix (DE, DA) follows RA or RI, metadata between them or not: nothing written before
     the erasure takes it (`a bi mian ri de ci ju mo` fails, where a BI before the erased chain
     could otherwise take it). Checked once, on the word after the eraser, for every structure.
     mia (2026-12-09, translated): not accepting a postfix after RI/RA is the right behavior,
     and it must be a general rule.
   - The `rest` of an erased sentence is the text as written, trimmed of blanks only: characters
     read as spaces (`[`, `]`, `.`...) and hesitations (`n`) at its ends stay (`a bdan co [foo
     bar] ra` keeps `bdan co [foo bar]`). The PEG drops them at the end. mia (2026-12-08,
     translated): the rest must hold the text verbatim, the hesitations too.
   - Grammatical quotes (`ca`, `da`) keep the text they cannot read as a `Gibberish` node, with
     a warning, from the start of the current sentence until `ra` or a spaced `cai`/`dai`; the
     text around reads on. Any word that can neither continue the quoted text nor close the
     quote turns to gibberish, valid word or not: `ca a ke pi cai` and `ca a ke nt cai` both give
     `~{a ke ...}`. Why the same for both: they are the same kind of error, words that do not
     form a valid text. In the root text, gibberish without `ra` is an error. The PEG fails on
     the whole text instead. Why a warning: the reader's result has no error local to a part of
     the text, and an error in a quote must not leak out of it; a quote may cite invalid text,
     or text its author believes valid. The warning says why the quote cannot read the word, also
     when the word left the quote by eliding CAI and failed in a text around (`a mi da a ko ca a
     ke pei cai dai`: `PEI cannot continue the sentence or close the quote`), and a failure found
     again in the quote around is warned once. A text left without its closer because that
     closer was read as gibberish in a quote or parenthetical inside it names that closer in its
     error (`a pe mian da ca a ke pei dai pei`: `Unclosed parenthetical (missing dai): the dai at
     [25,28] is read as ungrammatical text in the quote opened at [13,15], which needs its cai
     first`). mia (2026-12-20): the DAI cannot be elided, so the PEI stays in the quote as
     gibberish up to the end; the error names the DAI read there.
   - The only empty quote is `ca cai`: CAI is elided (at the end of the text, or before a
     FI/VEI/PEI/BU/DAI, or a PA with its verb, that an open structure outside the quote takes) only once the quote
     read something, whatever it is: a sentence, an
     erased sentence, gibberish, or language flags. After a bare `ca`, any word is gibberish in
     the quote (`ca vi mi`, `ca fi mo`), and `ca` at the end of the text is an unclosed quote.
     The PEG elides CAI right after `ca`, before any word, and reads `vi mi` outside an empty
     quote. Why: an elidable CAI exists to simplify using quotes inside other structures;
     shortening `ca cai` for an empty quote brings nothing and is not intuitive.
   - DI before RI stays on the erased chain node, with a warning. The PEG moves it onto the
     word after RI. Why: it is written before the eraser, so RI erases it with the chain;
     moved onto the next word, it would escape the erasure.
   - A foreign quote still open at the end of the text (`co [` or `co x[` with no closer) makes
     the text unfinished: an error for the whole text, never gibberish, even inside a quote. Its
     raw content is not read as words, so a `ra` in it erases nothing. The PEG turns the text
     from `co` to erased invalid text at such a `ra`. mia, paraphrased (2026-12-01): a closer
     missing well after the start must not retroactively invalidate the `co`. The same holds in
     a closed foreign quote: when the sentence fails later and RA erases it, the PEG erases only
     up to a `ra` inside the quote, the reader erases the whole sentence (`a co mi[a]mo [ ra ]
     mi[x]mi ci ra`). mia (2026-12-09): yes, a `ra` inside a closed foreign quote stays raw text.
   - A digit is strictly equivalent to its TI word (`3` is `to`), as if that word had been
     written, delimited on both sides; the digit node carries `word` next to `symbol`, which
     keeps the written form for display. PA resumes `3` with `to` and the reverse. Not inside
     foreign quotes: their content is raw text. The PEG gives digits no `word`, so its PA
     compares `3` and `to` as different verbs. mia, paraphrased (2026-12-01): reading a digit is
     the same as reading its TI word, well delimited.
   - PA ignores the metadata attached to the verbs it compares (DI, DU, DE, DA) and the chains
     erased by RI in them, except inside the text of a `ca` quote: a quote is opaque, compared
     as quoted. The PEG compares them. mia (2026-12-01): the PA comparison must ignore attached
     metadata; PA compares only what remains after erasure. A PA inside a quote reads as
     anywhere else. PA is placed once its verb is read, before the postfixes of the verb, which
     go on the resume after it is placed: `a mi pa mo de mi` fails at `de`. A verb is read once
     nothing can extend it: at a particle verb (`a mi pa ke` fails at `ke`), at the closer
     written of its quote, enumeration or number, but after a definable word only at the next
     word, which may be PI (`pa mo pi mian`), and after CI only at the quoted word, even when no
     step can match. PA and its verb leave
     a quote together: CAI is elided before them only when a chain around places the resume,
     else they stay in the quote as gibberish (`a mi ca a ke ra pa mo cai`). mia (2026-12-20,
     translated): even with postfixes, the verb is known missing before them; the whole `pa mo`
     closes `ca`, else it is not known how far up to go.
   - A number whose parts break the order JU JO JA JE JI (`ja to jo jo`) is an error of the
     sentence, which turns to gibberish: RA erases it like any sentence that fails. The PEG
     fails on the whole text, RA after it or not. mia (2026-12-08, translated): RA must be able
     to recover from that error. The same holds for every error of a sentence (JE without TI, a
     PA that resumes nothing...): RA erases the sentence, where the PEG fails on the whole text.
   - A word that fails is never read back to close what was open before it: an elidable
     terminator (PEI, CAI...) counts as elided only when a word read after it cannot continue,
     or when RA or the end of the text comes, never just before a word that fails. A CAI that
     closed a quote stays its closer, and a PA that resumes nothing fails its sentence. The PEG
     backtracks on such a failure: it elides the terminator before it (`po de pe e mian bjan du
     je ra` keeps the interjection), reopens the quote, or fails on the whole text. mia
     (2026-12-08, translated): nothing makes the text leave the PE, no reason to consider a PEI
     elided; it matches the other decisions and the general idea of no backtracking.
   - An elidable terminator is elided before a word only when an open structure above takes
     that word, never from the word's family alone. A word that fails stays in the text that was
     open before it: in a quote, `ca a ke dai cai` gives `~{a ke dai}` with a warning, and the
     written CAI closes the quote. Before a word that fails, a postfix on a sentence starter
     whose closing would elide a terminator (`a de pe mi nt`) stays open and goes to the rest;
     it closes that way only at RA or at the end of the text. A postfix that closes without
     eliding anything (`a de ci co [bdan]`, `a da dohi dai nt`) stays on the starter; the PEG
     moves a parenthetical holding no sentence to the rest. The PEG elides CAI from the family alone and fails on the whole text
     (`There is no DA scope still open`). mia (2026-12-09, translated): elision exists because
     there is an open structure above to attach to; eliding from the family alone, without
     checking that the word continues a structure above, is a big mistake.
   - A PO-family word belongs to the first sentence of its paragraph: RA erasing that sentence,
     read to its end or not, started or not (`po mi nt ra`, `po a mi ra`, `po ri ra`, `po ra`),
     erases the PO word and its postfixes with it. The erased sentence keeps its usual node,
     with a `paragraph` field holding the PO word and the postfixes kept on it (as on an erased
     A or O starter: a postfix left open goes to the rest), and goes at the end of the
     paragraph before (the first paragraph at the start of the text). What follows continues
     that paragraph, and its sentence writes its A/O/NI unless a new PO-family word starts a
     paragraph. The PO word still closed the sentence before. RA on a later sentence of the
     paragraph erases only that sentence. The same holds inside quotes and parentheticals. The
     PEG keeps the paragraph and erases only the sentence, or only what follows the closed
     postfixes. mia (2026-12-09, translated): PO attaches to the next sentence, and RA on the
     first sentence also erases the PO; so after an erasure, PO must be said again.
   - A digit is not a CO delimiter (`a co 3[x]3` fails, `a co to[x]to` reads).
     mia (2026-12-09, translated): I prefer not to allow them here, even if it could be
     defended.
   - Streaming: `start().feed(text)` returns a new state; the undecided tail stays pending
     (`mi` may become `mia`); `end()` reads as if the text ended there. `next()` lists the
     families that can start the next word, by trying one example word per family; metadata
     (DI, DU) is listed when it fits before one of the families found, and DI alone after DU.
     RA, accepted anywhere, is listed only in gibberish, where only what ends it is listed (RA,
     and the closer of a quote or parenthetical). In a spelling quote it gives `syllable`, and
     `CEI` once a syllable was read; in a foreign quote `raw text`.
   - A word fails where it breaks a rule, not at a later word: while the reader is reading,
     either some word can follow or the text may end there. So PEI after a BU with no item,
     a number part out of order (a second JU included), JA without JO, and an incomplete number
     at JI fail at that word. mia (2026-12-20, translated): J- parts have a strict order. The one
     exception is metadata: DI and DU are held until the word they attach to, and
     that word refuses them when it cannot carry them, with the error on the metadata
     (`MI cannot carry this metadata (DI) here`); nothing is tried at the DI. A DU not followed
     by DI fails on that DU (`DU must be followed by DI`). mia (2026-12-09,
     translated): detect the problem at the next word, but give the error with a span on the DI
     before. A digit is decided at its last character: the warning for a `/`, `+` or `*` after
     it is given when that symbol is read, on the symbol, and the warning for a hyphen after it
     when the next word is read.
   - Limits, each an error on the word that passes it: 1000 levels of the tree open at once, each
     open frame and each open step of a chain counting one (a PA resume goes back to the level of
     the step it resumes, so `a mi pa mi pa mi…` stays flat); a word longer than 200 characters
     (`333…` and `mimimi…` are short words; in a compound each word counts alone); 100 levels of
     nested compounds. mia (2026-12-09, translated): beyond that the sentences are not possible; a
     clean error for a too deeply nested sentence is enough. mia (2026-12-20): one limit for
     frames and chain steps; 100 levels of compounds is already a lot.
   - In a foreign quote with a delimiter, the delimiter closing it is the word right after a `]`,
     with no space between them; a `]` followed by anything else is content. The delimiter words
     keep their warnings (`a co -ki[z]-ki` warns both hyphens).
   - A hyphen after a digit (warned as a minus sign), or after the CEI closing a spelling quote,
     ends the word with a warning, as after any other word. The PEG reads them the same way.
   - Compounds: `e`, `en` and `er` are prefixes, `enXX` always reads `en` then `XX`, `e niXX`
     reads `e` then the particle `ni`. Inside a compound, `u` starts a borrowing (which may end
     with a sonorant), a freeform variable (`i`) is not allowed, and a hyphen right after the
     prefix is refused. So `a enul mian` reads `en`, then `ul`, which is no word: u starts a
     borrowing, which needs a vowel after u (the error says so). An `en` or `er` prefix followed
     by `i` warns to write `ene` (`ere`) instead of `eni` (`eri`), in both parsers. The PEG reads `nul`, `nil`, `nihu` as particles and
     accepts a hyphen before a sonorant (`a -noun`, `a e-nil mian`): PEG bugs from its hyphen
     handling. mia (2026-12-09, translated): "enul" is "en + ul"; i- freeform variables are not
     allowed in compounds; the hyphen is not valid there; the PEG is wrong, because of the
     hyphen handling code that caused many problems.
   - Wired into the CLI (`--reader`), the visual parser (parser selector, status, next
     families and timings), and the parse corpus. `node src/reader/fuzz.mjs` lists divergences
     on random texts; with `guided`, each word is a random word of a family `next()` lists,
     except one in ten from all words. The divergence checks recognize particles by family,
     never by a single word of it. The decided differences that can be removed from a tree (the
     TI word of a digit, the spaces and hesitations at the ends of an erased text, the PEG's
     postfix posted twice) are removed from both trees before they are compared, so that they
     hide no other difference; the other decided differences are checked on the trees left.
   - Intended as is, not PEG artifacts to simplify away (mia, 2026-12-01):
     - The tree shape, elided particle nodes included. mia, paraphrased: the tree was designed by
       hand to be readable, much better than the PEG's raw output, and other tools consume it;
       nodes showing elided particles are wanted.
     - After a sentence erased by RA, the next sentence writes its A/O/NI. mia, paraphrased: this
       is required for speakers, otherwise it is not clear that a new sentence starts.
     - The grammar features the reader handles with held or given back tokens: KI/GI/BA held
       until BE, BI given back when it negates neither a step nor a bind, PA resuming up the
       chains. mia, paraphrased: the grammar itself does not change without a good reason, and
       these features are all intended.
   - Open: digits in gibberish; a completion query (the shortest addition that finishes the
     text), usages to define first.

## Not agreed, listed for completeness

- Grounding check (definition graph, grounded / axiomatic / ungrounded). mia: "For grounding it is
  very difficult work. I consider it being good enough for now if it seems feasible to implement
  using Eberban constructs." Keep as a report, not a gate.
- Shared semantic core. Place rules live in `web/src/shared/places.js`, used by the visual
  parser and the CLI. The two SI parsers still diverge on validation (`places.js:150` accepts a
  second `h`, `particle-gloss.js:113` rejects it).
