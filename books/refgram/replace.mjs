// mdbook preprocessor applying the `[[preprocessor.replace.items]]` regex replacements of book.toml
// to every chapter. Regexes use JavaScript syntax, replacements use `$<name>` for named groups.

import { readFileSync } from "node:fs";

if (process.argv[2] === "supports") {
    process.exit(0);
}

function isObject(raw) {
    return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}

function parseItems(raw, label) {
    if (!Array.isArray(raw)) {
        throw new Error(`${label}: expected an array: ${JSON.stringify(raw)}`);
    }
    return raw.map((item, index) => {
        if (!isObject(item) || typeof item.regex !== "string" || typeof item.rep !== "string") {
            throw new Error(`${label}[${index}]: expected { regex, rep } strings: ${JSON.stringify(item)}`);
        }
        return { regex: new RegExp(item.regex, "g"), rep: item.rep };
    });
}

function replaceInSections(sections, items) {
    for (const section of sections) {
        if (!isObject(section) || !isObject(section.Chapter)) {
            continue;
        }
        const chapter = section.Chapter;
        for (const { regex, rep } of items) {
            chapter.content = chapter.content.replace(regex, rep);
        }
        replaceInSections(chapter.sub_items, items);
    }
}

const input = JSON.parse(readFileSync(0, "utf8"));
if (!Array.isArray(input) || input.length !== 2) {
    throw new Error(`stdin: expected [context, book]: ${JSON.stringify(input).slice(0, 200)}`);
}
const [context, book] = input;
const items = parseItems(context?.config?.preprocessor?.replace?.items, "preprocessor.replace.items");
replaceInSections(book.sections, items);
process.stdout.write(JSON.stringify(book));
