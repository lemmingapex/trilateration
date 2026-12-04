/**
 * Number formatting as Java's `String.format(Locale.ROOT, ...)` does it, so that the SVG output
 * matches the Java library's text. Java rounds the shortest decimal representation of a double
 * (the digits `Double.toString` gives) half up, which differs from `Number.prototype.toFixed`:
 * Java formats 1.005 with two decimals as "1.01", JavaScript as "1.00".
 */

interface Decimal {
    /** Significant digits, without leading zeros. */
    readonly digits: string;
    /** Decimal exponent of the first digit: the value is `d.ddd x 10^exponent`. */
    readonly exponent: number;
}

/** The shortest decimal that round-trips to `value`, which must be finite and positive. */
function shortest(value: number): Decimal {
    // Without an argument, toExponential gives as many digits as needed to identify the value.
    const [mantissa, exponent] = value.toExponential().split("e");
    return { digits: mantissa.replace(".", ""), exponent: Number(exponent) };
}

/**
 * Rounds a digit string half up to `count` digits (padding with zeros); returns the digits and
 * whether rounding carried into a new leading digit.
 */
function roundHalfUp(digits: string, count: number): { digits: string; carry: boolean } {
    if (digits.length <= count) {
        return { digits: digits.padEnd(count, "0"), carry: false };
    }
    const kept = digits.slice(0, count).split("");
    if (digits.charCodeAt(count) >= 53 /* '5' */) {
        let i = count - 1;
        while (i >= 0 && kept[i] === "9") {
            kept[i] = "0";
            i--;
        }
        if (i < 0) {
            return { digits: "1" + kept.join(""), carry: true };
        }
        kept[i] = String.fromCharCode(kept[i].charCodeAt(0) + 1);
    }
    return { digits: kept.join(""), carry: false };
}

/** Plain notation for `0.digits x 10^(integerDigits)`, with exactly `decimals` fraction digits. */
function plain(digits: string, integerDigits: number, decimals: number): string {
    let integer: string;
    let fraction: string;
    if (integerDigits > 0) {
        integer = digits.slice(0, integerDigits).padEnd(integerDigits, "0");
        fraction = digits.slice(integerDigits);
    } else {
        integer = "0";
        fraction = "0".repeat(-integerDigits) + digits;
    }
    fraction = fraction.slice(0, decimals).padEnd(decimals, "0");
    return decimals > 0 ? integer + "." + fraction : integer;
}

function sign(value: number): string {
    return value < 0 || Object.is(value, -0) ? "-" : "";
}

/** Java's `%.<decimals>f`. Like Java, keeps the sign of negative values that round to zero. */
export function formatFixed(value: number, decimals: number): string {
    if (!Number.isFinite(value)) {
        return String(value);
    }
    const magnitude = Math.abs(value);
    if (magnitude === 0) {
        return sign(value) + plain("", 1, decimals);
    }
    const { digits, exponent } = shortest(magnitude);
    // Digits before the decimal point, and how many significant digits survive rounding.
    const integerDigits = exponent + 1;
    const count = integerDigits + decimals;
    if (count < 0) {
        return sign(value) + plain("", 1, decimals);
    }
    if (count === 0) {
        // Only the rounding of the first digit decides between 0 and one unit in the last place.
        const up = digits.charCodeAt(0) >= 53;
        return sign(value) + plain(up ? "1" : "", up ? 1 - decimals : 1, decimals);
    }
    const rounded = roundHalfUp(digits, count);
    return sign(value) + plain(rounded.digits, integerDigits + (rounded.carry ? 1 : 0), decimals);
}

/** Java's `%.<precision>g`: `precision` significant digits, scientific outside [1e-4, 10^precision). */
export function formatGeneral(value: number, precision: number): string {
    if (!Number.isFinite(value)) {
        return String(value);
    }
    const magnitude = Math.abs(value);
    if (magnitude === 0) {
        return sign(value) + plain("", 1, precision - 1);
    }
    const decimal = shortest(magnitude);
    const rounded = roundHalfUp(decimal.digits, precision);
    const exponent = decimal.exponent + (rounded.carry ? 1 : 0);
    const digits = rounded.digits.slice(0, precision);
    if (exponent >= -4 && exponent < precision) {
        return sign(value) + plain(digits, exponent + 1, precision - 1 - exponent);
    }
    const mantissa = digits.length > 1 ? digits[0] + "." + digits.slice(1) : digits;
    const exponentText = String(Math.abs(exponent)).padStart(2, "0");
    return sign(value) + mantissa + "e" + (exponent < 0 ? "-" : "+") + exponentText;
}

/** Java's `String.hashCode`, as an unsigned hexadecimal string like `Integer.toHexString`. */
export function hashCodeHex(text: string): string {
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
        hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
    }
    return (hash >>> 0).toString(16);
}
