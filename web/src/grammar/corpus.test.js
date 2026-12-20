// Parse corpus: every YAML file under corpus/ is a list of cases run against the PEG parser and
// the incremental reader. See corpus/README.md for the case format.

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import * as parser from "./eberban.peggy.js";
import { loadDictionary } from "./dictionary-file.js";
import { shapeText } from "../shared/shape.js";
import { parse as readerParse } from "../reader/parse.ts";

const here = dirname(fileURLToPath(import.meta.url));
const corpusDir = join(here, "corpus");
const dictionary = loadDictionary();

function loadCases(file) {
    const raw = yaml.load(readFileSync(join(corpusDir, file), "utf8"));
    if (!Array.isArray(raw)) throw new Error(`${file}: expected a list of cases, got ${JSON.stringify(raw)}`);
    return raw.map((c, i) => {
        if (typeof c !== "object" || c === null || typeof c.text !== "string") {
            throw new Error(`${file}[${i}]: case needs a string "text": ${JSON.stringify(c)}`);
        }
        return c;
    });
}

function errorMessage(parse, text) {
    try {
        parse(text);
    } catch (e) {
        if (e instanceof Error) return e.message;
        throw e;
    }
    return null;
}

// The snapshot is written by the PEG. The reader must build the same tree; its warnings are
// checked by the other fields.
function checkSnapshot(parserName, result, path) {
    if (parserName === "peg") {
        expect(JSON.stringify(result, null, 1)).toMatchFileSnapshot(path);
        return;
    }
    const { warnings: _, ...snapshot } = JSON.parse(readFileSync(path, "utf8"));
    const { warnings: __, ...tree } = result;
    expect(tree).toEqual(snapshot);
}

const PARSERS = [["peg", text => parser.parse(text)], ["reader", readerParse]];

for (const [parserName, parse] of PARSERS) {
    for (const file of readdirSync(corpusDir).filter(f => f.endsWith(".yaml")).sort()) {
        describe(`${parserName}: ${file}`, () => {
            for (const c of loadCases(file)) {
                // A case whose expectation is right per the sources but not yet met by the code or
                // the grammar. Kept visible as todo until the underlying decision is made.
                if (c.todo !== undefined) {
                    it.todo(`${c.text} (${c.todo})`);
                    continue;
                }
                // `reader`: checks replacing the case's own when the reader runs it.
                const checks = parserName === "reader" && c.reader !== undefined ? c.reader : c;
                it(c.text, () => {
                    if (checks.error !== undefined) {
                        const message = errorMessage(parse, c.text);
                        expect(message, "expected a parse error").not.toBeNull();
                        expect(message).toContain(checks.error);
                        return;
                    }
                    const result = parse(c.text);
                    if (checks.shape !== undefined) expect(shapeText(result, dictionary)).toBe(checks.shape);
                    if (checks.warning !== undefined) {
                        const messages = (result.warnings ?? []).map(w => w.message);
                        expect(messages.some(m => m.includes(checks.warning)), `warning containing "${checks.warning}" in ${JSON.stringify(messages)}`).toBe(true);
                    }
                    if (checks.no_warning === true) expect(result.warnings).toBeUndefined();
                    if (checks.snapshot === true) {
                        const name = c.text.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
                        checkSnapshot(parserName, result, join(corpusDir, "__snapshots__", `${file.replace(".yaml", "")}.${name}.json`));
                    }
                });
            }
        });
    }
}
