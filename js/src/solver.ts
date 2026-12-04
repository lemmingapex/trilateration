import { TrilaterationError } from "./errors.ts";
import { estimate } from "./internal/linear-estimator.ts";
import { LevenbergMarquardtOptimizer, OptimizerError, type Optimum } from "./internal/levenberg-marquardt.ts";
import { distance, TrilaterationFunction } from "./internal/model.ts";
import { svd } from "./internal/svd.ts";
import { requireBoolean, requireNumber, requireOptions } from "./internal/validate.ts";
import { TrilaterationProblem } from "./problem.ts";
import { TrilaterationResult } from "./result.ts";
import { RobustLoss } from "./robust-loss.ts";

/** Settings for a {@link TrilaterationSolver}; every one is optional. */
export interface TrilaterationSolverOptions {
    /**
     * The maximum number of model evaluations of each optimizer run, at least 1 (default
     * {@link TrilaterationSolver.DEFAULT_MAX_EVALUATIONS}). Every iteration evaluates the model at
     * least once, so this also bounds the number of iterations. A run that reaches the limit makes
     * `solve` throw {@link TrilaterationError}, except in the mirror check, where the first
     * solution is kept.
     *
     * A typical run needs 5 to 15 evaluations; a few hundred are rare and occur only with very
     * noisy or inconsistent measurements, or with an initial guess far from the anchors.
     */
    readonly maxEvaluations?: number | undefined;

    /**
     * Convergence is declared when the relative reduction of the cost falls below this value; finite
     * and non-negative (default `1e-10`).
     */
    readonly costRelativeTolerance?: number | undefined;

    /**
     * Convergence is declared when the relative change of the solution falls below this value;
     * finite and non-negative (default `1e-10`).
     */
    readonly parameterRelativeTolerance?: number | undefined;

    /**
     * The loss applied to the scaled residuals (default {@link RobustLoss.NONE}, ordinary least
     * squares). Use {@link RobustLoss.HUBER} or {@link RobustLoss.CAUCHY} when some measurements may
     * be grossly wrong.
     */
    readonly robustLoss?: RobustLoss | undefined;

    /**
     * Whether to run the mirror check (default `true`). The mirror check runs the optimizer a second
     * time from the first solution reflected across the plane in which the anchors are flattest,
     * which avoids local minima and detects {@link TrilaterationResult.ambiguous ambiguous}
     * solutions, at roughly twice the cost. Disable it only when throughput matters more than
     * robustness.
     */
    readonly mirrorCheck?: boolean | undefined;
}

/** @internal The solver's intermediate steps, recorded for tests. */
export interface SolverTrace {
    linearEstimate?: number[];
    centroid?: number[];
    flattestDirection?: number[];
    rank?: number;
    /** The starting point of each optimizer run: the first run, then the mirror check. */
    readonly runStarts: number[][];
}

/**
 * Two solutions are considered equally plausible when their normalized costs (chi-square in units
 * of the noise variance) differ by less than this: a likelihood ratio of about `e^-2`, comparable
 * to a two-sigma test.
 */
const AMBIGUITY_THRESHOLD = 4.0;

/**
 * Condition number of the normal matrix `J^T W J` above which the covariance is unavailable
 * (equivalent to 1e6 for the Jacobian itself).
 */
const MAX_CONDITION_NUMBER = 1e12;

/** Solutions closer than this fraction of the problem's length scale are the same solution. */
const SAME_POINT_TOLERANCE = 1e-6;

/**
 * Two runs that stopped in the same minimum differ by a step that changes the cost by less than
 * this fraction of the cost (see `sameMinimum`). With the default tolerances, runs into the same
 * minimum stay below about 1e-7, and distinct minima are above 1e-2.
 */
const SAME_MINIMUM_TOLERANCE = 1e-4;

/** Residuals smaller than this fraction of the problem's length scale count as an exact fit. */
const EXACT_FIT_TOLERANCE = 1e-9;

/** Maximum number of reweighting rounds for a robust loss. */
const MAX_REWEIGHTING_ROUNDS = 100;

/** Reweighting stops when no robust weight changes by more than this. */
const REWEIGHTING_TOLERANCE = 1e-6;

/** Converts a median absolute deviation into a standard deviation for Gaussian noise. */
const MAD_TO_SIGMA = 1.4826;

const OPTIONS = ["maxEvaluations", "costRelativeTolerance", "parameterRelativeTolerance", "robustLoss", "mirrorCheck"];

/** One optimizer run (with its reweighting rounds) from one starting point. */
interface Fit {
    readonly point: number[];
    readonly residuals: number[];
    readonly robustWeights: number[];
    readonly scale: number;
    readonly iterations: number;
    readonly evaluations: number;
}

/**
 * Solves {@link TrilaterationProblem}s with a Levenberg-Marquardt nonlinear least squares
 * optimizer.
 *
 * The solver minimizes `sum_i w_i (||x - p_i|| - r_i)^2`, where `w_i = 1 / sigma_i^2` when
 * standard deviations are given and `1` otherwise (or a {@link RobustLoss} of the same scaled
 * residuals). It works in three steps:
 *
 * 1. a closed-form linear estimate provides the starting point, unless the problem supplies an
 *    initial guess;
 * 2. Levenberg-Marquardt refines it (repeatedly reweighted when a robust loss is configured);
 * 3. the *mirror check* refines a second start: the first solution reflected across the plane in
 *    which the anchors are flattest. The better of the two is returned, which avoids local minima;
 *    if both explain the measurements about equally well, the result is
 *    {@link TrilaterationResult.ambiguous ambiguous} and the other is reported as an
 *    {@link TrilaterationResult.alternativePoint alternative}.
 *
 * ```ts
 * const result = new TrilaterationSolver().solve(positions, distances);
 * const point = result.point;
 * ```
 *
 * Instances are immutable; a single solver can be shared and reused.
 */
export class TrilaterationSolver {
    /**
     * Default maximum number of model evaluations, per optimizer run. Every iteration evaluates the
     * model at least once, so this also bounds the number of iterations.
     */
    static readonly DEFAULT_MAX_EVALUATIONS = 1000;

    /** The maximum number of model evaluations of each optimizer run. */
    readonly maxEvaluations: number;

    /** The relative cost reduction below which a run has converged. */
    readonly costRelativeTolerance: number;

    /** The relative change of the solution below which a run has converged. */
    readonly parameterRelativeTolerance: number;

    /** The loss applied to the scaled residuals. */
    readonly robustLoss: RobustLoss;

    /** Whether the mirror check runs. */
    readonly mirrorCheck: boolean;

    readonly #optimizer: LevenbergMarquardtOptimizer;
    readonly #sameMinimumTolerance: number;

    /**
     * Creates a solver, with default settings unless `options` overrides them.
     *
     * @throws TypeError if an option has the wrong type or is unknown
     * @throws RangeError if a number is out of range
     */
    constructor(options?: TrilaterationSolverOptions) {
        const settings = requireOptions(options, "options", OPTIONS);
        this.maxEvaluations = settings.maxEvaluations === undefined
            ? TrilaterationSolver.DEFAULT_MAX_EVALUATIONS
            : requireMaxEvaluations(settings.maxEvaluations);
        this.costRelativeTolerance = settings.costRelativeTolerance === undefined
            ? 1e-10
            : requireNonNegative(settings.costRelativeTolerance, "costRelativeTolerance");
        this.parameterRelativeTolerance = settings.parameterRelativeTolerance === undefined
            ? 1e-10
            : requireNonNegative(settings.parameterRelativeTolerance, "parameterRelativeTolerance");
        if (settings.robustLoss !== undefined && !(settings.robustLoss instanceof RobustLoss)) {
            throw new TypeError("robustLoss must be a RobustLoss, such as RobustLoss.HUBER.");
        }
        this.robustLoss = settings.robustLoss ?? RobustLoss.NONE;
        this.mirrorCheck = settings.mirrorCheck === undefined ? true : requireBoolean(settings.mirrorCheck, "mirrorCheck");
        // A looser cost tolerance lets runs stop farther from the minimum, so widen the test with it.
        this.#sameMinimumTolerance = Math.max(SAME_MINIMUM_TOLERANCE, 1e4 * this.costRelativeTolerance);
        this.#optimizer = new LevenbergMarquardtOptimizer(this.costRelativeTolerance, this.parameterRelativeTolerance);
        Object.freeze(this);
    }

    /**
     * Solves a trilateration problem.
     *
     * @throws TrilaterationError if the optimizer fails to converge
     */
    solve(problem: TrilaterationProblem): TrilaterationResult;

    /**
     * Convenience for `solve(TrilaterationProblem.of(positions, distances))`.
     *
     * @param positions positions of the anchors, see {@link TrilaterationProblem.of}
     * @param distances measured distance from each anchor to the unknown point
     * @throws TypeError or RangeError if the input is invalid
     * @throws TrilaterationError if the optimizer fails to converge
     */
    solve(positions: ArrayLike<ArrayLike<number>>, distances: ArrayLike<number>): TrilaterationResult;

    solve(problemOrPositions: TrilaterationProblem | ArrayLike<ArrayLike<number>>, distances?: ArrayLike<number>): TrilaterationResult {
        const problem = problemOrPositions instanceof TrilaterationProblem
            ? problemOrPositions
            : TrilaterationProblem.of(problemOrPositions, distances as ArrayLike<number>);
        return this.solveWithTrace(problem, null);
    }

    /** @internal Solves the problem, recording the solver's steps in `trace` when it is not `null`. */
    solveWithTrace(problem: TrilaterationProblem, trace: SolverTrace | null): TrilaterationResult {
        const positions = problem.positions;
        const distances = problem.distances;
        const sigmas = problem.standardDeviations;
        const knownNoise = sigmas !== null;
        const m = problem.measurementCount;
        const n = problem.dimension;

        const weights = new Array<number>(m);
        for (let i = 0; i < m; i++) {
            weights[i] = sigmas !== null ? 1.0 / (sigmas[i] * sigmas[i]) : 1.0;
        }

        const linear = estimate(positions, distances, weights);
        const length = lengthScale(positions, distances, linear.centroid);
        const model = new TrilaterationFunction(positions, distances);
        const start = problem.initialGuess !== null ? problem.initialGuess.slice() : linear.point;
        if (trace !== null) {
            trace.linearEstimate = linear.point.slice();
            trace.centroid = linear.centroid.slice();
            trace.flattestDirection = linear.flattestDirection.slice();
            trace.rank = linear.rank;
        }

        let best = this.#fit(model, start, weights, knownNoise, length, trace);
        let iterations = best.iterations;
        let evaluations = best.evaluations;
        let alternative: Fit | null = null;

        if (this.mirrorCheck) {
            let mirror: Fit | null = null;
            try {
                mirror = this.#fit(model, reflect(best.point, linear.centroid, linear.flattestDirection),
                    weights, knownNoise, length, trace);
            } catch (e) {
                // The mirror start is only a second opinion; keep the first solution.
                if (!(e instanceof TrilaterationError)) {
                    throw e;
                }
            }
            if (mirror !== null) {
                iterations += mirror.iterations;
                evaluations += mirror.evaluations;
                if (!this.#sameMinimum(model, best, mirror, weights, length)) {
                    const scale = best.scale;
                    const bestCost = this.#cost(best, weights, scale);
                    const mirrorCost = this.#cost(mirror, weights, scale);
                    // Strictly better only: on a tie keep the first solution, which honours an initial guess.
                    if (mirrorCost < bestCost - 1e-9 * Math.abs(bestCost)) {
                        const swap = best;
                        best = mirror;
                        mirror = swap;
                    }
                    if (this.#isAmbiguous(best, mirror, weights, knownNoise, n, length)) {
                        alternative = mirror;
                    }
                }
            }
        }

        const noise = noiseVariance(best, weights, knownNoise, n);
        const covarianceMatrix = Number.isNaN(noise) ? null : covariance(model, best, weights, noise);
        const degreesOfFreedom = knownNoise ? Infinity : effectiveDegreesOfFreedom(best, n);
        return TrilaterationResult.create(best.point, best.residuals, covarianceMatrix, degreesOfFreedom,
            alternative === null ? null : alternative.point, iterations, evaluations, linear.rank < n);
    }

    /** Levenberg-Marquardt from `start`, followed by reweighting rounds for a robust loss. */
    #fit(model: TrilaterationFunction, start: number[], weights: readonly number[], knownNoise: boolean, length: number,
         trace: SolverTrace | null): Fit {
        const m = weights.length;
        const robustWeights = new Array<number>(m).fill(1.0);
        if (trace !== null) {
            trace.runStarts.push(start.slice());
        }

        let optimum = this.#optimize(model, start, weights);
        let iterations = optimum.iterations;
        let evaluations = optimum.evaluations;
        let point = optimum.point;
        let scale = 1.0;

        if (this.robustLoss.type !== "none") {
            for (let round = 0; round < MAX_REWEIGHTING_ROUNDS; round++) {
                const residuals = model.residuals(point);
                scale = knownNoise ? 1.0 : robustScale(residuals, length);
                let change = 0;
                for (let i = 0; i < m; i++) {
                    const updated = this.robustLoss.weight(Math.sqrt(weights[i]) * residuals[i] / scale);
                    change = Math.max(change, Math.abs(updated - robustWeights[i]));
                    robustWeights[i] = updated;
                }
                if (round > 0 && change < REWEIGHTING_TOLERANCE) {
                    break;
                }
                const combined = new Array<number>(m);
                for (let i = 0; i < m; i++) {
                    combined[i] = weights[i] * robustWeights[i];
                }
                optimum = this.#optimize(model, point, combined);
                iterations += optimum.iterations;
                evaluations += optimum.evaluations;
                point = optimum.point;
            }
        }

        return { point, residuals: model.residuals(point), robustWeights, scale, iterations, evaluations };
    }

    #optimize(model: TrilaterationFunction, start: readonly number[], weights: readonly number[]): Optimum {
        try {
            return this.#optimizer.optimize({
                model: (point) => model.value(point),
                start,
                weights,
                maxEvaluations: this.maxEvaluations,
            });
        } catch (e) {
            if (e instanceof OptimizerError) {
                throw new TrilaterationError("Trilateration failed: " + e.message, { cause: e });
            }
            throw e;
        }
    }

    /** `sum_i 2 rho(sqrt(w_i) r_i / scale)`; for least squares, chi-square over scale^2. */
    #cost(fit: Fit, weights: readonly number[], scale: number): number {
        let sum = 0;
        for (let i = 0; i < fit.residuals.length; i++) {
            sum += this.robustLoss.cost(Math.sqrt(weights[i]) * fit.residuals[i] / scale);
        }
        return sum;
    }

    /**
     * Whether two runs ended in the same minimum. A run stops once the cost no longer improves by
     * more than the convergence tolerance, which in a shallow minimum can be well before it reaches
     * the bottom, so two runs into the same minimum can end visibly apart. They count as the same
     * when they are within `SAME_POINT_TOLERANCE` of the length scale, or when the linearized cost
     * change of the step between them, `dx^T J^T W J dx`, is a negligible fraction of the cost: a
     * distance small compared with the solution's uncertainty.
     */
    #sameMinimum(model: TrilaterationFunction, a: Fit, b: Fit, weights: readonly number[], length: number): boolean {
        const p = a.point;
        const q = b.point;
        if (distance(p, q) <= SAME_POINT_TOLERANCE * length) {
            return true;
        }
        const jacobian = model.jacobian(p);
        let change = 0;
        let chiSquare = 0;
        for (let i = 0; i < weights.length; i++) {
            const w = weights[i] * a.robustWeights[i];
            let step = 0;
            for (let j = 0; j < p.length; j++) {
                step += jacobian[i][j] * (q[j] - p[j]);
            }
            change += w * step * step;
            chiSquare += w * a.residuals[i] * a.residuals[i];
        }
        return change < this.#sameMinimumTolerance * chiSquare;
    }

    /**
     * Whether `other` explains the measurements about as well as `best`: both fit exactly, or their
     * costs differ by less than `AMBIGUITY_THRESHOLD` noise variances.
     */
    #isAmbiguous(best: Fit, other: Fit, weights: readonly number[], knownNoise: boolean, n: number, length: number): boolean {
        const exact = EXACT_FIT_TOLERANCE * length;
        if (rms(best.residuals) <= exact) {
            return rms(other.residuals) <= exact;
        }
        const variance = noiseVariance(best, weights, knownNoise, n);
        if (!Number.isNaN(variance) && variance > 0) {
            // Costs in units of the noise variance; for least squares, the chi-square difference.
            const scale = Math.sqrt(variance);
            return this.#cost(other, weights, scale) - this.#cost(best, weights, scale) < AMBIGUITY_THRESHOLD;
        }
        // The noise level cannot be estimated: only an equally good fit is ambiguous.
        const bestCost = this.#cost(best, weights, 1.0);
        return this.#cost(other, weights, 1.0) <= bestCost * (1 + 1e-6);
    }

    toString(): string {
        return `TrilaterationSolver{maxEvaluations=${this.maxEvaluations}, costRelativeTolerance=${this.costRelativeTolerance}, `
            + `parameterRelativeTolerance=${this.parameterRelativeTolerance}, robustLoss=${this.robustLoss}, `
            + `mirrorCheck=${this.mirrorCheck}}`;
    }
}

/**
 * Variance of unit-weight noise: 1 when standard deviations are known, otherwise the weighted
 * residual sum of squares over the (effective) degrees of freedom. NaN when it cannot be estimated.
 */
function noiseVariance(fit: Fit, weights: readonly number[], knownNoise: boolean, n: number): number {
    if (knownNoise) {
        return 1.0;
    }
    const degreesOfFreedom = effectiveDegreesOfFreedom(fit, n);
    if (!(degreesOfFreedom > 0)) {
        return NaN;
    }
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
        sum += fit.robustWeights[i] * weights[i] * fit.residuals[i] * fit.residuals[i];
    }
    return sum / degreesOfFreedom;
}

/** Measurements minus unknowns, counting down-weighted measurements fractionally. */
function effectiveDegreesOfFreedom(fit: Fit, n: number): number {
    let sum = 0;
    for (const w of fit.robustWeights) {
        sum += w;
    }
    return sum - n;
}

/**
 * Covariance `sigma^2 (J^T W J)^-1`. The `n x n` normal matrix is accumulated directly and
 * decomposed once with an SVD, `J^T W J = V S V^T`, which gives both the condition number and the
 * inverse `V S^-1 V^T`. Returns `null` when the matrix is singular or badly conditioned.
 */
function covariance(model: TrilaterationFunction, fit: Fit, weights: readonly number[], noise: number): number[][] | null {
    const jacobian = model.jacobian(fit.point);
    const m = jacobian.length;
    const n = jacobian[0].length;
    const normal = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < m; i++) {
        const w = weights[i] * fit.robustWeights[i];
        for (let a = 0; a < n; a++) {
            for (let b = a; b < n; b++) {
                normal[a][b] += w * jacobian[i][a] * jacobian[i][b];
            }
        }
    }
    for (let a = 0; a < n; a++) {
        for (let b = 0; b < a; b++) {
            normal[a][b] = normal[b][a];
        }
    }

    const { singularValues: s, v } = svd(normal);
    if (!(s[n - 1] > 0) || !(s[0] / s[n - 1] < MAX_CONDITION_NUMBER)) {
        return null;
    }
    const result = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let a = 0; a < n; a++) {
        for (let b = a; b < n; b++) {
            let sum = 0;
            for (let k = 0; k < n; k++) {
                sum += v[a][k] * v[b][k] / s[k];
            }
            result[a][b] = sum * noise;
            result[b][a] = result[a][b];
        }
    }
    return result;
}

/** Robust noise scale from the median absolute residual, floored to avoid dividing by zero. */
function robustScale(residuals: readonly number[], length: number): number {
    const absolute = residuals.map(Math.abs).sort((x, y) => x - y);
    const mid = absolute.length >> 1;
    const median = absolute.length % 2 === 1 ? absolute[mid] : 0.5 * (absolute[mid - 1] + absolute[mid]);
    return Math.max(MAD_TO_SIGMA * median, EXACT_FIT_TOLERANCE * length);
}

/** Reflection of `point` across the hyperplane through `origin` with unit normal `normal`. */
function reflect(point: readonly number[], origin: readonly number[], normal: readonly number[]): number[] {
    let dot = 0;
    for (let j = 0; j < point.length; j++) {
        dot += (point[j] - origin[j]) * normal[j];
    }
    const reflected = point.slice();
    for (let j = 0; j < point.length; j++) {
        reflected[j] -= 2 * dot * normal[j];
    }
    return reflected;
}

/** A length characteristic of the problem, used to make tolerances scale-free. */
function lengthScale(positions: readonly (readonly number[])[], distances: readonly number[], centroid: readonly number[]): number {
    let length = 0;
    for (let i = 0; i < positions.length; i++) {
        length = Math.max(length, distance(positions[i], centroid));
        length = Math.max(length, distances[i]);
    }
    return length > 0 ? length : 1.0;
}

function rms(residuals: readonly number[]): number {
    let sum = 0;
    for (const r of residuals) {
        sum += r * r;
    }
    return Math.sqrt(sum / residuals.length);
}

function requireMaxEvaluations(value: unknown): number {
    const number = requireNumber(value, "maxEvaluations");
    if (!Number.isInteger(number) || number < 1) {
        throw new RangeError(`maxEvaluations must be an integer of at least 1 but was ${number}.`);
    }
    return number;
}

function requireNonNegative(value: unknown, name: string): number {
    const number = requireNumber(value, name);
    if (!(number >= 0) || number === Infinity) {
        throw new RangeError(`${name} must be finite and non-negative but was ${number}.`);
    }
    return number;
}
