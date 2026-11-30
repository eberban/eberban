# Tooling plan

What was agreed with mia in the session of 2026-09-16/17, with the words that agreed it, and the
incremental reader agreed on 2026-11-30. Items 1, 2, 3 and 7 are implemented; the rest is not.

## Constraints

- mia: "i'd like to avoid breaking up stuff outside of the PEG grammar, or replacing it. PEG
  grammar required a lot of work and it is non trivial to make changes to it". The grammar stays
  as is; tools consume the tree it defines. The incremental reader (item 7) is a second parser
  building the same tree, checked against the PEG.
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
   with a stack of frames, no lookahead and no backtracking, and builds the same tree as the
   PEG. Error messages may differ. Decisions with mia, 2026-11-30:
   - Words are read independently of syntax (`a mi vatsla` reads `vatsla`, not `va tsla`).
   - Grammatical quotes (`ca`, `da`) keep text they cannot read as a `Gibberish` node, with a
     warning, until `ra` or a spaced `cai`/`dai`. The one deliberate difference in tree shape.
   - RA erases the whole current sentence of the innermost open text, never past a quote
     boundary; `ra ra` erases one sentence; `ra` with nothing to erase does nothing.
   - An empty `ca` quote elides CAI by the same rules as one with sentences: `ca vi mi` is
     invalid.
   - DI before RI stays on the erased chain node, with a warning.
   - Streaming: `start().feed(text)` returns a new state; the undecided tail stays pending
     (`mi` may become `mia`); `end()` reads as if the text ended there.
   - Wired into the CLI (`--reader`), the visual parser (parser selector, status and timings),
     and the parse corpus. `node src/reader/fuzz.mjs` lists divergences on random texts.
   - Open: digits in gibberish; a completion query (what may come next), usages to define
     first.

## Not agreed, listed for completeness

- Grounding check (definition graph, grounded / axiomatic / ungrounded). mia: "For grounding it is
  very difficult work. I consider it being good enough for now if it seems feasible to implement
  using Eberban constructs." Keep as a report, not a gate.
- Shared semantic core. Place rules live in `web/src/shared/places.js`, used by the visual
  parser and the CLI. The two SI parsers still diverge on validation (`places.js:150` accepts a
  second `h`, `particle-gloss.js:113` rejects it).
