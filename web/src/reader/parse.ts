// The reader behind the PEG parser's interface: the tree, with its warnings when there are any,
// or a thrown error.

import { read } from "./reader.ts";
import { ReadError } from "./words.ts";
import type { Node } from "./tokens.ts";

export function parse(text: string): Node {
    const result = read(text);
    if (result.kind === "error") throw new ReadError(result.message, result.span);
    return result.warnings.length > 0 ? { ...result.tree, warnings: result.warnings } : result.tree;
}
