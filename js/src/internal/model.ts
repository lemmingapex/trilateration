import type { ModelValue } from "./levenberg-marquardt.ts";

/**
 * The trilateration model for the least squares optimizer.
 *
 * Residual `i` is the geometric range error `||x - p_i|| - r_i`, so the optimizer minimizes the
 * (weighted) sum of squared distance errors. This is the maximum likelihood estimate when range
 * errors are independent and Gaussian, and it keeps the residuals, RMS and covariance in the same
 * unit as the input distances.
 *
 * The Jacobian row is the unit vector `(x - p_i) / ||x - p_i||`. It is undefined at the anchor
 * itself; a zero row is used there.
 */
export class TrilaterationFunction {
    readonly #positions: readonly (readonly number[])[];
    readonly #distances: readonly number[];

    constructor(positions: readonly (readonly number[])[], distances: readonly number[]) {
        this.#positions = positions;
        this.#distances = distances;
    }

    /** The geometric residual `||point - p_i|| - r_i` for each anchor. */
    residuals(point: readonly number[]): number[] {
        return this.#positions.map((position, i) => distance(point, position) - this.#distances[i]);
    }

    /** The unweighted Jacobian of the residuals at `point`, a new `m x n` array. */
    jacobian(point: readonly number[]): number[][] {
        return this.#positions.map((position) => {
            const row = new Array<number>(point.length).fill(0);
            const range = distance(point, position);
            if (range > 0) {
                for (let j = 0; j < point.length; j++) {
                    row[j] = (point[j] - position[j]) / range;
                }
            }
            return row;
        });
    }

    /** Values and Jacobian, for the optimizer. */
    value(point: readonly number[]): ModelValue {
        return { values: this.residuals(point), jacobian: this.jacobian(point) };
    }
}

/** Euclidean distance between two points of the same dimension. */
export function distance(a: ArrayLike<number>, b: ArrayLike<number>): number {
    let sum = 0;
    for (let j = 0; j < a.length; j++) {
        const d = a[j] - b[j];
        sum += d * d;
    }
    return Math.sqrt(sum);
}
