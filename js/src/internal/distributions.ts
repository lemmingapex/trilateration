/**
 * Quantiles of the normal, Student t and F(2, d) distributions, accurate to about 1e-13 relative.
 * Only what the library needs: confidence half-widths and the SVG confidence ellipse.
 */

/**
 * Quantile of the standard normal distribution, by Wichura's algorithm AS 241 (PPND16), accurate
 * to about 1e-16 relative.
 *
 * @param p a probability strictly between 0 and 1
 */
export function normalQuantile(p: number): number {
    const q = p - 0.5;
    if (Math.abs(q) <= 0.425) {
        const r = 0.180625 - q * q;
        return q * (((((((2509.0809287301226727 * r + 33430.575583588128105) * r + 67265.770927008700853) * r
            + 45921.953931549871457) * r + 13731.693765509461125) * r + 1971.5909503065514427) * r
            + 133.14166789178437745) * r + 3.387132872796366608)
            / (((((((5226.495278852854561 * r + 28729.085735721942674) * r + 39307.89580009271061) * r
            + 21213.794301586595867) * r + 5394.1960214247511077) * r + 687.1870074920579083) * r
            + 42.313330701600911252) * r + 1.0);
    }
    let r = Math.sqrt(-Math.log(q < 0 ? p : 1 - p));
    let value: number;
    if (r <= 5) {
        r -= 1.6;
        value = (((((((7.7454501427834140764e-4 * r + 0.0227238449892691845833) * r + 0.24178072517745061177) * r
            + 1.27045825245236838258) * r + 3.64784832476320460504) * r + 5.7694972214606914055) * r
            + 4.6303378461565452959) * r + 1.42343711074968357734)
            / (((((((1.05075007164441684324e-9 * r + 5.475938084995344946e-4) * r + 0.0151986665636164571966) * r
            + 0.14810397642748007459) * r + 0.68976733498510000455) * r + 1.6763848301838038494) * r
            + 2.05319162663775882187) * r + 1.0);
    } else {
        r -= 5;
        value = (((((((2.01033439929228813265e-7 * r + 2.71155556874348757815e-5) * r + 0.0012426609473880784386) * r
            + 0.026532189526576123093) * r + 0.29656057182850489123) * r + 1.7848265399172913358) * r
            + 5.4637849111641143699) * r + 6.6579046435011037772)
            / (((((((2.04426310338993978564e-15 * r + 1.4215117583164458887e-7) * r + 1.8463183175100546818e-5) * r
            + 7.868691311456132591e-4) * r + 0.0148753612908506148525) * r + 0.13692988092273580531) * r
            + 0.59983220655588793769) * r + 1.0);
    }
    return q < 0 ? -value : value;
}

/**
 * Quantile of Student's t distribution. Infinite degrees of freedom give the normal quantile.
 *
 * @param p a probability strictly between 0 and 1
 * @param degreesOfFreedom positive, possibly fractional, or infinite
 */
export function studentTQuantile(p: number, degreesOfFreedom: number): number {
    if (degreesOfFreedom === Infinity) {
        return normalQuantile(p);
    }
    if (p === 0.5) {
        return 0;
    }
    const sign = p < 0.5 ? -1 : 1;
    if (p >= 0.25 && p <= 0.75) {
        // Near the centre, solve for the central probability P(|T| < t) = |2p - 1|, which is small
        // and exact here (p - 0.5 is exact for p in [0.25, 1]), rather than for a tail near 0.5.
        return sign * tQuantile(Math.abs(2 * (p - 0.5)), degreesOfFreedom, true);
    }
    // In the tails, solve for the tail probability, exact as p or 1 - p.
    return sign * tQuantile(p < 0.5 ? p : 1 - p, degreesOfFreedom, false);
}

/**
 * Quantile of the F distribution with 2 numerator degrees of freedom, which has the closed form
 * `(d / 2) ((1 - p)^(-2 / d) - 1)`.
 *
 * @param p a probability strictly between 0 and 1
 * @param denominatorDegreesOfFreedom positive, possibly fractional
 */
export function f2Quantile(p: number, denominatorDegreesOfFreedom: number): number {
    const d = denominatorDegreesOfFreedom;
    return d / 2 * Math.expm1(-2 / d * Math.log1p(-p));
}

/**
 * The `t > 0` at which Student's t has the given central probability `P(|T| < t)` (when `central`)
 * or upper tail probability `P(T > t)` (otherwise).
 */
function tQuantile(target: number, nu: number, central: boolean): number {
    // Newton's method on G(s) = log F(e^s) - log target, where F is the central probability
    // (increasing in t) or the upper tail (decreasing). The tail decays like a power of t, so G is
    // nearly linear in s = log t even in very heavy tails; a bracket keeps every step safe.
    const logTarget = Math.log(target);
    const logDensityConstant = logGamma((nu + 1) / 2) - logGamma(nu / 2) - 0.5 * Math.log(nu * Math.PI);
    const direction = central ? 1 : -1;
    const logNu = Math.log(nu);
    const evaluate = (s: number): { g: number; slope: number } => {
        // With r = nu / t^2, x = r / (1 + r) and y = 1 / (1 + r): the upper tail is
        // I_x(nu / 2, 1 / 2) / 2 and the central probability I_y(1 / 2, nu / 2). Everything is in
        // logarithms, so that neither r nor the tail underflows for very large t.
        const logR = logNu - 2 * s;
        const r = Math.exp(logR);
        const logOnePlusR = Math.log1p(r);
        const logX = logR - logOnePlusR;
        const logY = -logOnePlusR;
        const logValue = central
            ? logRegularizedBeta(0.5, nu / 2, logY, logX)
            : Math.log(0.5) + logRegularizedBeta(nu / 2, 0.5, logX, logY);
        // log(1 + t^2 / nu) = log((1 + r) / r).
        const logDensity = logDensityConstant - (nu + 1) / 2 * (logOnePlusR - logR);
        // dF/ds = t dF/dt, where dF/dt is 2 pdf(t) for the central probability and -pdf(t) for the
        // tail; the slope of G is that over F.
        const logDerivative = (central ? Math.LN2 : 0) + logDensity + s;
        return { g: logValue - logTarget, slope: direction * Math.exp(logDerivative - logValue) };
    };

    // Bracket the root, starting from the normal quantile. In terms of the increasing function
    // h(s) = direction * G(s), find lo with h(lo) < 0 and hi with h(hi) > 0.
    const maxS = Math.log(Number.MAX_VALUE);
    const z = normalQuantile(central ? 0.5 + target / 2 : 1 - target);
    let s = Math.log(Math.max(z, 1e-300));
    let lo = s;
    let hi = s;
    const h = (at: number): number => direction * evaluate(at).g;
    if (h(s) < 0) {
        for (let step = 1; h(hi) < 0; step *= 2) {
            if (hi === maxS) {
                return Infinity;
            }
            lo = hi;
            hi = Math.min(hi + step, maxS);
        }
    } else {
        for (let step = 1; h(lo) > 0; step *= 2) {
            hi = lo;
            lo -= step;
        }
    }

    let { g, slope } = evaluate(s);
    for (let i = 0; i < 200; i++) {
        const hs = direction * g;
        if (hs < 0) {
            lo = s;
        } else if (hs > 0) {
            hi = s;
        } else {
            break;
        }
        let next = s - g / slope;
        if (!(next > lo && next < hi)) {
            next = 0.5 * (lo + hi);
        }
        const change = Math.abs(next - s);
        s = next;
        if (change <= 1e-15 * Math.max(1, Math.abs(s)) || hi - lo <= 1e-15 * Math.max(1, Math.abs(s))) {
            break;
        }
        ({ g, slope } = evaluate(s));
    }
    return Math.exp(s);
}

/**
 * The logarithm of the regularized incomplete beta function `I_x(a, b)`, given `log x` and
 * `log y`, where `y = 1 - x`, so that neither loses precision to cancellation or underflow.
 * Evaluated with the continued fraction on the side where it converges quickly.
 */
function logRegularizedBeta(a: number, b: number, logX: number, logY: number): number {
    const x = Math.exp(logX);
    const y = Math.exp(logY);
    if (logY === -Infinity) {
        return 0;
    }
    const logFront = a * logX + b * logY - logBeta(a, b);
    if (x < (a + 1) / (a + b + 2)) {
        return logFront + Math.log(betaContinuedFraction(a, b, x) / a);
    }
    return Math.log1p(-Math.exp(logFront) * betaContinuedFraction(b, a, y) / b);
}

/** The continued fraction of the incomplete beta function, by the modified Lentz method. */
function betaContinuedFraction(a: number, b: number, x: number): number {
    const tiny = 1e-300;
    const qab = a + b;
    const qap = a + 1;
    const qam = a - 1;
    let c = 1;
    let d = 1 - qab * x / qap;
    if (Math.abs(d) < tiny) {
        d = tiny;
    }
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= 100000; m++) {
        const m2 = 2 * m;
        let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
        d = 1 + aa * d;
        if (Math.abs(d) < tiny) {
            d = tiny;
        }
        c = 1 + aa / c;
        if (Math.abs(c) < tiny) {
            c = tiny;
        }
        d = 1 / d;
        h *= d * c;
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
        d = 1 + aa * d;
        if (Math.abs(d) < tiny) {
            d = tiny;
        }
        c = 1 + aa / c;
        if (Math.abs(c) < tiny) {
            c = tiny;
        }
        d = 1 / d;
        const delta = d * c;
        h *= delta;
        if (Math.abs(delta - 1) < 1e-16) {
            break;
        }
    }
    return h;
}

function logBeta(a: number, b: number): number {
    return logGamma(a) + logGamma(b) - logGamma(a + b);
}

const LANCZOS_G = 607 / 128;
const LANCZOS = [
    0.99999999999999709182, 57.156235665862923517, -59.597960355475491248, 14.136097974741747174,
    -0.49191381609762019978, 0.33994649984811888699e-4, 0.46523628927048575665e-4, -0.98374475304879564677e-4,
    0.15808870322491248884e-3, -0.21026444172410488319e-3, 0.21743961811521264320e-3, -0.16431810653676389022e-3,
    0.84418223983852743293e-4, -0.26190838401581408670e-4, 0.36899182659531622704e-5,
];

/** The logarithm of the gamma function for `x > 0`, by Godfrey's Lanczos approximation. */
function logGamma(x: number): number {
    if (x < 0.5) {
        // Reflection: Gamma(x) Gamma(1 - x) = pi / sin(pi x).
        return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
    }
    let sum = LANCZOS[0];
    for (let i = LANCZOS.length - 1; i > 0; i--) {
        sum += LANCZOS[i] / (x - 1 + i);
    }
    const t = x - 1 + LANCZOS_G + 0.5;
    return 0.5 * Math.log(2 * Math.PI) + (x - 0.5) * Math.log(t) - t + Math.log(sum);
}
