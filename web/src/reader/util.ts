// Small helpers on optional values and lists.

export function defined<T>(value: T | undefined): value is T {
    return value !== undefined;
}

export function missing<T>(value: T | undefined): value is undefined {
    return value === undefined;
}

export function last<T>(items: readonly T[]): T | undefined {
    return items[items.length - 1];
}

// The items with the last one replaced by `item`, or just `item` when there are none.
export function replaceLast<T>(items: readonly T[], item: T): T[] {
    return items.length === 0 ? [item] : [...items.slice(0, -1), item];
}
