/** The kinds of {@link RobustLoss}. */
export type RobustLossType = "none" | "huber" | "cauchy";

/**
 * A loss function that limits the influence of outlying measurements, such as distances that are
 * too long because the signal was blocked or reflected (non-line-of-sight).
 *
 * Each residual is scaled to `u = (||x - p_i|| - r_i) / (sigma_i * s)`, where `sigma_i` is the
 * measurement's standard deviation (1 if none were given) and `s` is 1 when standard deviations
 * were given, or otherwise a robust estimate of the noise level (1.4826 times the median absolute
 * residual). The tuning constant `k` is therefore in units of standard deviations: residuals within
 * about `k` standard deviations are treated almost as in ordinary least squares, larger ones are
 * progressively down-weighted.
 *
 * Robust fitting is solved by iteratively reweighted least squares. It needs redundant
 * measurements to work: an outlier can only be recognized when the remaining measurements still
 * determine the position, so in `n` dimensions expect it to help from about `n + 2` anchors.
 *
 * ```ts
 * const solver = new TrilaterationSolver({ robustLoss: RobustLoss.HUBER });
 * ```
 */
export class RobustLoss {
    /** Ordinary least squares: every measurement has full influence (the default). */
    static readonly NONE: RobustLoss = new RobustLoss("none", Infinity);

    /**
     * Huber loss with `k = 1.345`: quadratic for small residuals, linear for large ones. Convex, so
     * it never introduces extra local minima. Loses about 5% efficiency when there are no outliers.
     */
    static readonly HUBER: RobustLoss = RobustLoss.huber(1.345);

    /**
     * Cauchy (Lorentzian) loss with `k = 2.385`: the influence of a residual falls to zero as it
     * grows, so gross outliers are almost ignored. Not convex; the solver starts it from the least
     * squares solution. Loses about 5% efficiency when there are no outliers.
     */
    static readonly CAUCHY: RobustLoss = RobustLoss.cauchy(2.385);

    /** Which loss this is. */
    readonly type: RobustLossType;

    /** The tuning constant `k`, or `Infinity` for {@link RobustLoss.NONE}. */
    readonly tuningConstant: number;

    private constructor(type: RobustLossType, tuningConstant: number) {
        this.type = type;
        this.tuningConstant = tuningConstant;
        Object.freeze(this);
    }

    /**
     * Creates a Huber loss with a custom tuning constant.
     *
     * @param k residuals larger than `k` standard deviations are down-weighted; must be finite and
     *     strictly positive
     * @throws RangeError if `k` is not finite and strictly positive
     */
    static huber(k: number): RobustLoss {
        return new RobustLoss("huber", requirePositive(k));
    }

    /**
     * Creates a Cauchy loss with a custom tuning constant.
     *
     * @param k scale, in standard deviations, at which a residual's weight halves; must be finite
     *     and strictly positive
     * @throws RangeError if `k` is not finite and strictly positive
     */
    static cauchy(k: number): RobustLoss {
        return new RobustLoss("cauchy", requirePositive(k));
    }

    /** @internal IRLS weight `psi(u) / u` for the scaled residual `u`. */
    weight(u: number): number {
        const k = this.tuningConstant;
        switch (this.type) {
            case "huber":
                return Math.abs(u) <= k ? 1.0 : k / Math.abs(u);
            case "cauchy":
                return 1.0 / (1.0 + (u / k) * (u / k));
            default:
                return 1.0;
        }
    }

    /** @internal `2 rho(u)`, scaled so that it equals `u^2` for small residuals. */
    cost(u: number): number {
        const k = this.tuningConstant;
        const a = Math.abs(u);
        switch (this.type) {
            case "huber":
                return a <= k ? u * u : 2 * k * a - k * k;
            case "cauchy":
                return k * k * Math.log1p((u / k) * (u / k));
            default:
                return u * u;
        }
    }

    toString(): string {
        return this.type === "none" ? "RobustLoss.NONE" : `RobustLoss.${this.type}(${this.tuningConstant})`;
    }
}

function requirePositive(k: unknown): number {
    if (typeof k !== "number") {
        throw new TypeError(`The tuning constant must be a number but was ${typeof k}.`);
    }
    if (!(k > 0) || k === Infinity) {
        throw new RangeError(`The tuning constant must be finite and strictly positive but was ${k}.`);
    }
    return k;
}
