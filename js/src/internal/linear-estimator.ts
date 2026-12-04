import { svd } from "./svd.ts";

/**
 * Closed-form estimate used as the optimizer's starting point.
 *
 * Squaring the range equations `||x - p_i||^2 = r_i^2` and subtracting their weighted mean
 * eliminates the quadratic term `||x||^2`, leaving the linear system
 *
 *     2 (p_i - c) . y = ||p_i - c||^2 - mean(||p_j - c||^2) - r_i^2 + mean(r_j^2),   y = x - c
 *
 * where `c` is the weighted centroid of the anchors and the means are weighted the same way. Using
 * the mean as the reference avoids favouring any single (possibly noisy) anchor, and cancels the
 * constant bias that noise adds to every `r_i^2`. Each row is scaled by `sqrt(w_i)` (with
 * `w_i = 1 / sigma_i^2`), so trusted measurements dominate. The system is solved in the least
 * squares, minimum norm sense with an SVD, which also reveals the rank of the anchor geometry and
 * its flattest direction.
 *
 * When the anchors span fewer than `n` dimensions (for example, collinear anchors in 2D) the linear
 * system only determines the component of `x` inside the anchors' affine hull. The remaining
 * offset `h` perpendicular to the hull follows from Pythagoras, `h^2 = r_i^2 - ||y - (p_i - c)||^2`,
 * averaged over all anchors. The point is offset by `h` along a null-space direction, which selects
 * one of the mirror-image solutions instead of leaving the optimizer stuck on a saddle point inside
 * the hull.
 */

/** Singular values below this fraction of the largest one are treated as zero. */
export const RANK_TOLERANCE = 1e-9;

export interface Estimate {
    /** The estimated point. */
    readonly point: number[];
    /** Numerical rank of the anchor geometry, between 0 and n. */
    readonly rank: number;
    /** Weighted centroid of the anchors. */
    readonly centroid: number[];
    /**
     * Unit vector along which the anchors are least spread out; when rank < n, the null direction
     * along which the point was offset.
     */
    readonly flattestDirection: number[];
}

/**
 * @param positions anchor positions
 * @param distances measured distances
 * @param weights strictly positive weight per measurement, `1 / sigma^2`
 */
export function estimate(positions: readonly (readonly number[])[], distances: readonly number[],
                         weights: readonly number[]): Estimate {
    const m = positions.length;
    const n = positions[0].length;

    let weightSum = 0;
    const centroid = new Array<number>(n).fill(0);
    for (let i = 0; i < m; i++) {
        weightSum += weights[i];
        for (let j = 0; j < n; j++) {
            centroid[j] += weights[i] * positions[i][j];
        }
    }
    for (let j = 0; j < n; j++) {
        centroid[j] /= weightSum;
    }

    const q: number[][] = [];
    const q2 = new Array<number>(m).fill(0);
    const r2 = new Array<number>(m).fill(0);
    let meanQ2 = 0;
    let meanR2 = 0;
    for (let i = 0; i < m; i++) {
        q.push(new Array<number>(n).fill(0));
        for (let j = 0; j < n; j++) {
            q[i][j] = positions[i][j] - centroid[j];
            q2[i] += q[i][j] * q[i][j];
        }
        r2[i] = distances[i] * distances[i];
        meanQ2 += weights[i] * q2[i];
        meanR2 += weights[i] * r2[i];
    }
    meanQ2 /= weightSum;
    meanR2 /= weightSum;

    // Pad with zero rows so the SVD always yields a full n x n V (zero rows change nothing).
    const rows = Math.max(m, n);
    const a = Array.from({ length: rows }, () => new Array<number>(n).fill(0));
    const b = new Array<number>(rows).fill(0);
    for (let i = 0; i < m; i++) {
        const rowScale = Math.sqrt(weights[i]);
        for (let j = 0; j < n; j++) {
            a[i][j] = rowScale * 2 * q[i][j];
        }
        b[i] = rowScale * (q2[i] - meanQ2 - r2[i] + meanR2);
    }

    const { singularValues: s, u, v } = svd(a);

    let rank = 0;
    const tolerance = s[0] * RANK_TOLERANCE;
    for (const singularValue of s) {
        if (singularValue > tolerance && singularValue > 0) {
            rank++;
        }
    }

    // y = V * S^+ * U^T * b, restricted to the numerical rank.
    const y = new Array<number>(n).fill(0);
    for (let k = 0; k < rank; k++) {
        let coefficient = 0;
        for (let i = 0; i < rows; i++) {
            coefficient += u[i][k] * b[i];
        }
        coefficient /= s[k];
        for (let j = 0; j < n; j++) {
            y[j] += coefficient * v[j][k];
        }
    }

    if (rank < n) {
        let h2 = 0;
        for (let i = 0; i < m; i++) {
            let d2 = 0;
            for (let j = 0; j < n; j++) {
                const d = y[j] - q[i][j];
                d2 += d * d;
            }
            h2 += weights[i] * (r2[i] - d2);
        }
        const h = Math.sqrt(Math.max(0, h2 / weightSum));
        for (let j = 0; j < n; j++) {
            y[j] += h * v[j][rank];
        }
    }

    const point = new Array<number>(n);
    for (let j = 0; j < n; j++) {
        point[j] = centroid[j] + y[j];
    }
    // With rank < n, the null direction the point was offset along: reflecting across its normal
    // plane then yields the mirror solution even when more than one direction is unconstrained.
    const column = Math.min(rank, n - 1);
    return { point, rank, centroid, flattestDirection: v.map((row) => row[column]) };
}
