/**
 * Argument checks shared by the public classes. A value of the wrong type is a `TypeError`; a
 * number out of range, or arrays of mismatched lengths, a `RangeError`.
 */

export function isArrayLike(value: unknown): value is ArrayLike<unknown> {
    return typeof value === "object" && value !== null && typeof (value as { length?: unknown }).length === "number";
}

export function describe(value: unknown): string {
    if (value === null) {
        return "null";
    }
    if (Array.isArray(value)) {
        return "an array";
    }
    if (typeof value === "string") {
        return JSON.stringify(value);
    }
    if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
        return String(value);
    }
    return typeof value === "object" ? "an object" : String(value);
}

export function requireArray(value: unknown, name: string): ArrayLike<unknown> {
    if (!isArrayLike(value)) {
        throw new TypeError(`${name} must be an array but was ${describe(value)}.`);
    }
    return value;
}

export function requireNumber(value: unknown, name: string): number {
    if (typeof value !== "number") {
        throw new TypeError(`${name} must be a number but was ${describe(value)}.`);
    }
    return value;
}

export function requireFinite(value: unknown, name: string): number {
    const number = requireNumber(value, name);
    if (!Number.isFinite(number)) {
        throw new RangeError(`${name} must be finite but was ${number}.`);
    }
    return number;
}

export function requireBoolean(value: unknown, name: string): boolean {
    if (typeof value !== "boolean") {
        throw new TypeError(`${name} must be a boolean but was ${describe(value)}.`);
    }
    return value;
}

/** A copy of an array of finite numbers. */
export function finiteVector(value: unknown, name: string): number[] {
    const array = requireArray(value, name);
    const copy = new Array<number>(array.length);
    for (let i = 0; i < array.length; i++) {
        copy[i] = requireFinite(array[i], `${name}[${i}]`);
    }
    return copy;
}

/**
 * The options object of a constructor: `undefined` or a plain object without unknown keys, so
 * that a misspelt option is an error rather than silently ignored.
 */
export function requireOptions(value: unknown, name: string, known: readonly string[]): Record<string, unknown> {
    if (value === undefined) {
        return {};
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new TypeError(`${name} must be an object but was ${describe(value)}.`);
    }
    for (const key of Object.keys(value)) {
        if (!known.includes(key)) {
            throw new TypeError(`Unknown ${name} property "${key}"; expected one of ${known.join(", ")}.`);
        }
    }
    return value as Record<string, unknown>;
}

/** Freezes a vector. */
export function frozen(vector: number[]): readonly number[] {
    return Object.freeze(vector);
}

/** Freezes a matrix and each of its rows. */
export function frozenMatrix(matrix: number[][]): readonly (readonly number[])[] {
    return Object.freeze(matrix.map((row) => Object.freeze(row)));
}

/** Formats a vector for `toString`. */
export function vectorString(vector: ArrayLike<number>): string {
    return "[" + Array.from(vector).join(", ") + "]";
}
