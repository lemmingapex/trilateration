import { normalQuantile, studentTQuantile } from "./internal/distributions.ts";
import { frozen, frozenMatrix, vectorString } from "./internal/validate.ts";

/**
 * The solution of a {@link TrilaterationProblem}, together with diagnostics and an estimate of its
 * uncertainty. Instances and their arrays are frozen.
 */
export class TrilaterationResult {
    /** The estimated position, with the same dimension as the anchors. */
    readonly point: readonly number[];

    /**
     * The range error of each measurement at the solution, `distance(point, positions[i]) -
     * distances[i]`, in the unit of the input distances. A positive residual means the solution is
     * farther from that anchor than measured. With a {@link RobustLoss}, a residual that is large
     * compared with the others identifies an outlier.
     */
    readonly residuals: readonly number[];

    /**
     * The root mean square of the (unweighted) residuals, in the unit of the input distances; zero
     * when every distance is matched exactly.
     */
    readonly rms: number;

    /**
     * The `n x n` covariance matrix of the estimated position, in squared distance units, or `null`
     * if it cannot be estimated: the geometry does not constrain every direction, or noise has to
     * be estimated from `n` or fewer measurements.
     *
     * If the problem has {@link TrilaterationProblem.withStandardDeviations standard deviations},
     * the covariance follows directly from them. Otherwise the noise variance is estimated from the
     * residuals as `chi^2 / (m - n)`, which requires more measurements (`m`) than dimensions (`n`).
     * That estimate is unbiased but itself uncertain when `m - n` is small; use
     * {@link confidenceHalfWidths} for intervals that account for it.
     *
     * The covariance is a linearized approximation, accurate when the noise is small compared with
     * the distances between anchors. It describes the uncertainty around {@link point} only; if the
     * result is {@link ambiguous}, the position may instead be the {@link alternativePoint}.
     */
    readonly covariance: readonly (readonly number[])[] | null;

    /**
     * The standard deviation of each coordinate of the estimated position (the square root of the
     * covariance diagonal), in the unit of the input distances, or `null` when {@link covariance}
     * is `null`.
     */
    readonly standardDeviation: readonly number[] | null;

    /**
     * Whether a distinctly different position explains the measurements about as well as
     * {@link point}. This happens when the anchors are (nearly) collinear in 2D or coplanar in 3D:
     * the measurements then barely distinguish the solution from its mirror image across the
     * anchors. Collect more anchors off that line or plane, or use outside knowledge (for example,
     * an {@link TrilaterationProblem.withInitialGuess initial guess} from a previous position) to
     * decide between the two.
     *
     * Requires the solver's mirror check, which is enabled by default.
     */
    readonly ambiguous: boolean;

    /**
     * The other candidate position when the result is {@link ambiguous}: a solution whose fit is
     * statistically indistinguishable from {@link point} (its chi-square is larger by less than 4,
     * or both fit the measurements exactly), or `null` if the solution is unambiguous.
     */
    readonly alternativePoint: readonly number[] | null;

    /** The total number of optimizer iterations, over all optimizer runs. */
    readonly iterations: number;

    /** The total number of times the model was evaluated, over all optimizer runs. */
    readonly evaluations: number;

    /**
     * Whether the anchors span fewer dimensions than the space: all anchors exactly collinear in 2D,
     * coplanar in 3D, or at most `n` anchors in `n` dimensions.
     *
     * The measurements then cannot distinguish the solution from its mirror image across the
     * anchors' affine hull, unless the solution lies on the hull. In the first case the result is
     * also {@link ambiguous}, which additionally covers nearly degenerate geometry and is usually the
     * more useful check.
     */
    readonly degenerateGeometry: boolean;

    /** @internal Degrees of freedom of the noise estimate, or `Infinity` when the noise is known. */
    readonly degreesOfFreedom: number;

    private constructor(point: number[], residuals: number[], covariance: number[][] | null, degreesOfFreedom: number,
                        alternativePoint: number[] | null, iterations: number, evaluations: number,
                        degenerateGeometry: boolean) {
        this.point = frozen(point);
        this.residuals = frozen(residuals);
        let sum = 0;
        for (const r of residuals) {
            sum += r * r;
        }
        this.rms = Math.sqrt(sum / residuals.length);
        this.covariance = covariance === null ? null : frozenMatrix(covariance);
        this.standardDeviation = covariance === null
            ? null
            : frozen(covariance.map((row, i) => Math.sqrt(Math.max(0, row[i]))));
        this.ambiguous = alternativePoint !== null;
        this.alternativePoint = alternativePoint === null ? null : frozen(alternativePoint);
        this.iterations = iterations;
        this.evaluations = evaluations;
        this.degenerateGeometry = degenerateGeometry;
        this.degreesOfFreedom = degreesOfFreedom;
        Object.freeze(this);
    }

    /** @internal */
    static create(point: number[], residuals: number[], covariance: number[][] | null, degreesOfFreedom: number,
                  alternativePoint: number[] | null, iterations: number, evaluations: number,
                  degenerateGeometry: boolean): TrilaterationResult {
        return new TrilaterationResult(point, residuals, covariance, degreesOfFreedom, alternativePoint, iterations,
            evaluations, degenerateGeometry);
    }

    /**
     * Returns the half-width of a confidence interval for each coordinate: `point[j] ±
     * halfWidth[j]` contains the true coordinate with the given probability.
     *
     * When standard deviations were supplied, the half-width is a normal quantile times the standard
     * deviation. When the noise level is estimated from the residuals, a Student-t quantile with
     * `m - n` degrees of freedom is used instead, which widens the interval to account for the
     * uncertainty of that estimate: with 2 degrees of freedom a 95% interval is `± 4.30` standard
     * deviations rather than `± 1.96`.
     *
     * @param confidence the coverage probability, strictly between 0 and 1, for example `0.95`
     * @returns the per-coordinate half-widths, or `null` when {@link covariance} is `null`
     * @throws RangeError if `confidence` is not strictly between 0 and 1
     */
    confidenceHalfWidths(confidence: number): number[] | null {
        if (typeof confidence !== "number") {
            throw new TypeError(`confidence must be a number but was ${typeof confidence}.`);
        }
        if (!(confidence > 0 && confidence < 1)) {
            throw new RangeError(`confidence must be strictly between 0 and 1 but was ${confidence}.`);
        }
        if (this.standardDeviation === null) {
            return null;
        }
        const p = 0.5 + confidence / 2;
        const quantile = this.degreesOfFreedom === Infinity ? normalQuantile(p) : studentTQuantile(p, this.degreesOfFreedom);
        return this.standardDeviation.map((sigma) => quantile * sigma);
    }

    toString(): string {
        return "TrilaterationResult{point=" + vectorString(this.point)
            + ", rms=" + this.rms
            + ", standardDeviation=" + (this.standardDeviation === null ? "unavailable" : vectorString(this.standardDeviation))
            + (this.alternativePoint === null ? "" : ", alternativePoint=" + vectorString(this.alternativePoint))
            + ", iterations=" + this.iterations
            + ", evaluations=" + this.evaluations
            + (this.degenerateGeometry ? ", degenerateGeometry=true" : "")
            + "}";
    }
}
