import { finiteVector, frozen, frozenMatrix, requireArray, vectorString } from "./internal/validate.ts";

/**
 * An immutable, validated description of a trilateration problem: the known positions of a set of
 * anchors (beacons, base stations, satellites, ...) and the measured distance from each anchor to
 * the unknown point.
 *
 * Positions may have any dimension `n >= 1`, but every position must have the same dimension. A
 * unique solution generally requires at least `n + 1` anchors that are not contained in a common
 * hyperplane (3 non-collinear anchors in 2D, 4 non-coplanar anchors in 3D). Fewer, or degenerate,
 * anchors are accepted; see {@link TrilaterationResult.degenerateGeometry}.
 *
 * The input arrays are copied, and the problem's own arrays are frozen, so a problem can be shared
 * freely.
 *
 * ```ts
 * const problem = TrilaterationProblem.of(positions, distances)
 *     .withStandardDeviations(sigmas) // optional
 *     .withInitialGuess(guess);       // optional
 * ```
 */
export class TrilaterationProblem {
    /** The anchor positions; `positions[i]` is the coordinate vector of anchor `i`. */
    readonly positions: readonly (readonly number[])[];

    /** The measured distance from each anchor to the unknown point. */
    readonly distances: readonly number[];

    /** One standard deviation per distance, or `null` if none were supplied. */
    readonly standardDeviations: readonly number[] | null;

    /** The optimizer's starting point, or `null` if none was supplied. */
    readonly initialGuess: readonly number[] | null;

    private constructor(positions: readonly (readonly number[])[], distances: readonly number[],
                        standardDeviations: readonly number[] | null, initialGuess: readonly number[] | null) {
        this.positions = positions;
        this.distances = distances;
        this.standardDeviations = standardDeviations;
        this.initialGuess = initialGuess;
        Object.freeze(this);
    }

    /**
     * Creates a problem from anchor positions and measured distances.
     *
     * @param positions positions of the anchors; `positions[i]` is the coordinate vector of anchor
     *     `i`. At least one position is required, and all positions must have the same, non-zero,
     *     dimension and finite coordinates. Typed arrays work too.
     * @param distances measured distance from each anchor to the unknown point; `distances[i]`
     *     belongs to `positions[i]`. Each distance must be finite and non-negative.
     * @throws TypeError if an argument is not an array of numbers
     * @throws RangeError if the arguments are empty, of mismatched size, or contain non-finite or
     *     negative values
     */
    static of(positions: ArrayLike<ArrayLike<number>>, distances: ArrayLike<number>): TrilaterationProblem {
        requireArray(positions, "positions");
        requireArray(distances, "distances");
        if (positions.length === 0) {
            throw new RangeError("At least one position is required.");
        }
        if (positions.length !== distances.length) {
            throw new RangeError(`The number of positions (${positions.length}) does not match the number of distances (${distances.length}).`);
        }
        const dimension = requireArray(positions[0], "positions[0]").length;
        if (dimension === 0) {
            throw new RangeError("Positions must have at least one dimension.");
        }

        const positionsCopy: number[][] = [];
        for (let i = 0; i < positions.length; i++) {
            const position = requireArray(positions[i], `positions[${i}]`);
            if (position.length !== dimension) {
                throw new RangeError(`All positions must have the same dimension: positions[0] has ${dimension} coordinates `
                    + `but positions[${i}] has ${position.length}.`);
            }
            positionsCopy.push(finiteVector(position, `positions[${i}]`));
        }

        const distancesCopy = finiteVector(distances, "distances");
        for (let i = 0; i < distancesCopy.length; i++) {
            if (distancesCopy[i] < 0) {
                throw new RangeError(`distances[${i}] must be non-negative but was ${distancesCopy[i]}.`);
            }
        }

        return new TrilaterationProblem(frozenMatrix(positionsCopy), frozen(distancesCopy), null, null);
    }

    /**
     * Returns a copy of this problem with a standard deviation (measurement uncertainty) for each
     * distance. Measurements are weighted by `1 / sigma^2`, so more certain measurements have more
     * influence on the solution.
     *
     * Supplying standard deviations also tells the solver that the uncertainties are known in
     * absolute terms, so {@link TrilaterationResult.covariance} is reported without rescaling by the
     * observed residuals. For noise that grows with range (common with RSSI-derived distances), use
     * a standard deviation proportional to each distance.
     *
     * @param standardDeviations one strictly positive, finite standard deviation per distance, in the
     *     same unit as the distances
     * @throws RangeError if the length does not match the number of distances, or a value is not
     *     finite and strictly positive
     */
    withStandardDeviations(standardDeviations: ArrayLike<number>): TrilaterationProblem {
        requireArray(standardDeviations, "standardDeviations");
        if (standardDeviations.length !== this.distances.length) {
            throw new RangeError(`The number of standard deviations (${standardDeviations.length}) does not match `
                + `the number of distances (${this.distances.length}).`);
        }
        const copy = finiteVector(standardDeviations, "standardDeviations");
        for (let i = 0; i < copy.length; i++) {
            if (copy[i] <= 0) {
                throw new RangeError(`standardDeviations[${i}] must be strictly positive but was ${copy[i]}.`);
            }
        }
        return new TrilaterationProblem(this.positions, this.distances, frozen(copy), this.initialGuess);
    }

    /**
     * Returns a copy of this problem with an explicit starting point for the optimizer. By default
     * the solver computes a starting point from a closed-form linear estimate, which is usually the
     * better choice; an explicit guess is useful when tracking a moving target, or to select one of
     * two mirror-image solutions when the geometry is degenerate.
     *
     * @param initialGuess a finite point with the same dimension as the positions
     * @throws RangeError if the dimension is wrong or a coordinate is not finite
     */
    withInitialGuess(initialGuess: ArrayLike<number>): TrilaterationProblem {
        requireArray(initialGuess, "initialGuess");
        if (initialGuess.length !== this.dimension) {
            throw new RangeError(`The initial guess has dimension ${initialGuess.length} but the positions have `
                + `dimension ${this.dimension}.`);
        }
        const copy = finiteVector(initialGuess, "initialGuess");
        return new TrilaterationProblem(this.positions, this.distances, this.standardDeviations, frozen(copy));
    }

    /** The dimension `n` of the space (the length of every position). */
    get dimension(): number {
        return this.positions[0].length;
    }

    /** The number of anchors, which equals the number of distance measurements. */
    get measurementCount(): number {
        return this.positions.length;
    }

    toString(): string {
        return "TrilaterationProblem{positions=[" + this.positions.map(vectorString).join(", ") + "]"
            + ", distances=" + vectorString(this.distances)
            + (this.standardDeviations === null ? "" : ", standardDeviations=" + vectorString(this.standardDeviations))
            + (this.initialGuess === null ? "" : ", initialGuess=" + vectorString(this.initialGuess))
            + "}";
    }
}
