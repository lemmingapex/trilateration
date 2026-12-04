/*
 * Levenberg-Marquardt least squares optimizer, ported from Hipparchus 4.1
 * (org.hipparchus.optim.nonlinear.vector.leastsquares.LevenbergMarquardtOptimizer, with the
 * weighting of LeastSquaresFactory and DenseWeightedEvaluation).
 *
 * Licensed to the Apache Software Foundation (ASF) under one or more contributor license
 * agreements. The ASF licenses this file to You under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance with the License. You may obtain a
 * copy of the License at https://www.apache.org/licenses/LICENSE-2.0. Unless required by
 * applicable law or agreed to in writing, software distributed under the License is distributed on
 * an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *
 * Modified for this library: translated from Java to TypeScript, with the operations in the same
 * order so that results, iterations and evaluations match the Java library.
 *
 * The algorithm is a translation of the MINPACK lmder routine (Argonne National Laboratory,
 * MINPACK project, March 1980: Burton S. Garbow, Kenneth E. Hillstrom, Jorge J. More), with the
 * QR decomposition rewritten following P. Lascaux and R. Theodor, "Analyse numerique matricielle
 * appliquee a l'art de l'ingenieur", Masson 1986.
 *
 * This product includes software developed by the University of Chicago, as Operator of Argonne
 * National Laboratory. Minpack Copyright Notice (1999) University of Chicago. All rights
 * reserved. The full MINPACK notice, with its warranty disclaimer and limitation of liability, is
 * in THIRD_PARTY_NOTICES.md.
 */

/** Values and Jacobian of the model at a point. */
export interface ModelValue {
    readonly values: readonly number[];
    readonly jacobian: readonly (readonly number[])[];
}

export interface LeastSquaresProblem {
    /** Evaluates the model; the optimizer drives the weighted values to zero. */
    readonly model: (point: readonly number[]) => ModelValue;
    readonly start: readonly number[];
    /** Diagonal of the weight matrix. */
    readonly weights: readonly number[];
    readonly maxEvaluations: number;
}

export interface Optimum {
    readonly point: number[];
    readonly iterations: number;
    readonly evaluations: number;
}

/** Thrown when the optimizer cannot continue: too many evaluations, or tolerances too small. */
export class OptimizerError extends Error {
    override readonly name = "OptimizerError";
}

/** Twice the "epsilon machine". */
const TWO_EPS = 2 * 2 ** -53;
/** Hipparchus's Precision.SAFE_MIN: the smallest normal double. */
const SAFE_MIN = 2 ** -1022;

const INITIAL_STEP_BOUND_FACTOR = 100;
const ORTHO_TOLERANCE = 1e-10;
const QR_RANKING_THRESHOLD = SAFE_MIN;

/** One weighted evaluation: residuals `sqrt(W) (0 - f)` and Jacobian `sqrt(W) J`. */
interface Evaluation {
    readonly point: number[];
    readonly residuals: number[];
    readonly jacobian: number[][];
    readonly cost: number;
}

interface InternalData {
    readonly weightedJacobian: number[][];
    readonly permutation: number[];
    readonly rank: number;
    readonly diagR: number[];
    readonly jacNorm: number[];
    readonly beta: number[];
}

export class LevenbergMarquardtOptimizer {
    readonly #costRelativeTolerance: number;
    readonly #parRelativeTolerance: number;

    constructor(costRelativeTolerance: number, parameterRelativeTolerance: number) {
        this.#costRelativeTolerance = costRelativeTolerance;
        this.#parRelativeTolerance = parameterRelativeTolerance;
    }

    optimize(problem: LeastSquaresProblem): Optimum {
        const weightSqrt = problem.weights.map(Math.sqrt);
        const evaluate = (point: readonly number[]): Evaluation => {
            const p = point.slice();
            const value = problem.model(p);
            const residuals = value.values.map((f, i) => weightSqrt[i] * (0 - f));
            const jacobian = value.jacobian.map((row, i) => row.map((x) => weightSqrt[i] * x));
            let chiSquare = 0;
            for (const r of residuals) {
                chiSquare += r * r;
            }
            return { point: p, residuals, jacobian, cost: Math.sqrt(chiSquare) };
        };

        const nR = problem.weights.length; // Number of observed data.
        const nC = problem.start.length; // Number of parameters.
        let iterations = 0;
        let evaluations = 0;
        const countEvaluation = (): void => {
            if (evaluations > problem.maxEvaluations - 1) {
                throw new OptimizerError(`maximal count (${problem.maxEvaluations}) exceeded: evaluations`);
            }
            evaluations++;
        };

        const solvedCols = Math.min(nR, nC);
        // Parameters evolution direction associated with lmPar.
        const lmDir = new Array<number>(nC).fill(0);
        // Levenberg-Marquardt parameter.
        let lmPar = 0;

        let delta = 0;
        let xNorm = 0;
        const diag = new Array<number>(nC).fill(0);
        const oldX = new Array<number>(nC).fill(0);
        let oldRes = new Array<number>(nR).fill(0);
        const qtf = new Array<number>(nR).fill(0);
        const work1 = new Array<number>(nC).fill(0);
        const work2 = new Array<number>(nC).fill(0);
        const work3 = new Array<number>(nC).fill(0);

        // Evaluate the function at the starting point and calculate its norm.
        countEvaluation();
        let current = evaluate(problem.start);
        let currentResiduals = current.residuals.slice();
        let currentCost = current.cost;
        let currentPoint = current.point.slice();

        // Outer loop.
        let firstIteration = true;
        for (;;) {
            iterations++;
            const previous = current;

            // QR decomposition of the jacobian matrix.
            const internalData = qrDecomposition(current.jacobian, solvedCols);
            const weightedJacobian = internalData.weightedJacobian;
            const permutation = internalData.permutation;
            const diagR = internalData.diagR;
            const jacNorm = internalData.jacNorm;

            // Residuals already have weights applied.
            let weightedResidual = currentResiduals;
            for (let i = 0; i < nR; i++) {
                qtf[i] = weightedResidual[i];
            }

            // Compute Qt.res.
            qTy(qtf, internalData);

            // Now Q is no longer needed, so let jacobian contain the R matrix with its diagonal
            // elements.
            for (let k = 0; k < solvedCols; ++k) {
                const pk = permutation[k];
                weightedJacobian[k][pk] = diagR[pk];
            }

            if (firstIteration) {
                // Scale the point according to the norms of the columns of the initial jacobian.
                xNorm = 0;
                for (let k = 0; k < nC; ++k) {
                    let dk = jacNorm[k];
                    if (dk === 0) {
                        dk = 1.0;
                    }
                    const xk = dk * currentPoint[k];
                    xNorm += xk * xk;
                    diag[k] = dk;
                }
                xNorm = Math.sqrt(xNorm);

                // Initialize the step bound delta.
                delta = xNorm === 0 ? INITIAL_STEP_BOUND_FACTOR : INITIAL_STEP_BOUND_FACTOR * xNorm;
            }

            // Check orthogonality between function vector and jacobian columns.
            let maxCosine = 0;
            if (currentCost !== 0) {
                for (let j = 0; j < solvedCols; ++j) {
                    const pj = permutation[j];
                    const s = jacNorm[pj];
                    if (s !== 0) {
                        let sum = 0;
                        for (let i = 0; i <= j; ++i) {
                            sum += weightedJacobian[i][pj] * qtf[i];
                        }
                        maxCosine = Math.max(maxCosine, Math.abs(sum) / (s * currentCost));
                    }
                }
            }
            if (maxCosine <= ORTHO_TOLERANCE) {
                // Convergence has been reached.
                return { point: current.point.slice(), iterations, evaluations };
            }

            // Rescale if necessary.
            for (let j = 0; j < nC; ++j) {
                diag[j] = Math.max(diag[j], jacNorm[j]);
            }

            // Inner loop.
            for (let ratio = 0; ratio < 1.0e-4;) {
                // Save the state.
                for (let j = 0; j < solvedCols; ++j) {
                    const pj = permutation[j];
                    oldX[pj] = currentPoint[pj];
                }
                const previousCost = currentCost;
                let tmpVec = weightedResidual;
                weightedResidual = oldRes;
                oldRes = tmpVec;

                // Determine the Levenberg-Marquardt parameter.
                lmPar = determineLMParameter(qtf, delta, diag, internalData, solvedCols, work1, work2, work3, lmDir, lmPar);

                // Compute the new point and the norm of the evolution direction.
                let lmNorm = 0;
                for (let j = 0; j < solvedCols; ++j) {
                    const pj = permutation[j];
                    lmDir[pj] = -lmDir[pj];
                    currentPoint[pj] = oldX[pj] + lmDir[pj];
                    const s = diag[pj] * lmDir[pj];
                    lmNorm += s * s;
                }
                lmNorm = Math.sqrt(lmNorm);
                // On the first iteration, adjust the initial step bound.
                if (firstIteration) {
                    delta = Math.min(delta, lmNorm);
                }

                // Evaluate the function at x + p and calculate its norm.
                countEvaluation();
                current = evaluate(currentPoint);
                currentResiduals = current.residuals.slice();
                currentCost = current.cost;
                currentPoint = current.point.slice();

                // Compute the scaled actual reduction.
                let actRed = -1.0;
                if (0.1 * currentCost < previousCost) {
                    const r = currentCost / previousCost;
                    actRed = 1.0 - r * r;
                }

                // Compute the scaled predicted reduction and the scaled directional derivative.
                for (let j = 0; j < solvedCols; ++j) {
                    const pj = permutation[j];
                    const dirJ = lmDir[pj];
                    work1[j] = 0;
                    for (let i = 0; i <= j; ++i) {
                        work1[i] += weightedJacobian[i][pj] * dirJ;
                    }
                }
                let coeff1 = 0;
                for (let j = 0; j < solvedCols; ++j) {
                    coeff1 += work1[j] * work1[j];
                }
                const pc2 = previousCost * previousCost;
                coeff1 /= pc2;
                const coeff2 = lmPar * lmNorm * lmNorm / pc2;
                const preRed = coeff1 + 2 * coeff2;
                const dirDer = -(coeff1 + coeff2);

                // Ratio of the actual to the predicted reduction.
                ratio = preRed === 0 ? 0 : actRed / preRed;

                // Update the step bound.
                if (ratio <= 0.25) {
                    let tmp = actRed < 0 ? 0.5 * dirDer / (dirDer + 0.5 * actRed) : 0.5;
                    if (0.1 * currentCost >= previousCost || tmp < 0.1) {
                        tmp = 0.1;
                    }
                    delta = tmp * Math.min(delta, 10.0 * lmNorm);
                    lmPar /= tmp;
                } else if (lmPar === 0 || ratio >= 0.75) {
                    delta = 2 * lmNorm;
                    lmPar *= 0.5;
                }

                // Test for successful iteration.
                if (ratio >= 1.0e-4) {
                    // Successful iteration, update the norm.
                    firstIteration = false;
                    xNorm = 0;
                    for (let k = 0; k < nC; ++k) {
                        const xK = diag[k] * currentPoint[k];
                        xNorm += xK * xK;
                    }
                    xNorm = Math.sqrt(xNorm);
                } else {
                    // Failed iteration, reset the previous values.
                    currentCost = previousCost;
                    for (let j = 0; j < solvedCols; ++j) {
                        const pj = permutation[j];
                        currentPoint[pj] = oldX[pj];
                    }
                    tmpVec = weightedResidual;
                    weightedResidual = oldRes;
                    oldRes = tmpVec;
                    // Reset "current" to previous values.
                    current = previous;
                }

                // Default convergence criteria.
                if ((Math.abs(actRed) <= this.#costRelativeTolerance && preRed <= this.#costRelativeTolerance && ratio <= 2.0)
                    || delta <= this.#parRelativeTolerance * xNorm) {
                    return { point: current.point.slice(), iterations, evaluations };
                }

                // Tests for termination and stringent tolerances.
                if (Math.abs(actRed) <= TWO_EPS && preRed <= TWO_EPS && ratio <= 2.0) {
                    throw new OptimizerError(`cost relative tolerance is too small (${this.#costRelativeTolerance}), `
                        + "no further reduction in the sum of squares is possible");
                } else if (delta <= TWO_EPS * xNorm) {
                    throw new OptimizerError(`parameters relative tolerance is too small (${this.#parRelativeTolerance}), `
                        + "no further improvement in the approximate solution is possible");
                } else if (maxCosine <= TWO_EPS) {
                    throw new OptimizerError(`orthogonality tolerance is too small (${ORTHO_TOLERANCE}), `
                        + "solution is orthogonal to the jacobian");
                }
            }
        }
    }
}

/**
 * Determines the Levenberg-Marquardt parameter. A translation of the MINPACK lmpar routine:
 * finds the parameter for which the scaled step is close to the step bound `delta`, and
 * leaves the step in `lmDir`.
 */
function determineLMParameter(qy: number[], delta: number, diag: number[], internalData: InternalData, solvedCols: number,
                              work1: number[], work2: number[], work3: number[], lmDir: number[], lmParIn: number): number {
    let lmPar = lmParIn;
    const weightedJacobian = internalData.weightedJacobian;
    const permutation = internalData.permutation;
    const rank = internalData.rank;
    const diagR = internalData.diagR;
    const nC = weightedJacobian[0].length;

    // Compute and store in x the gauss-newton direction; if the jacobian is rank-deficient,
    // obtain a least squares solution.
    for (let j = 0; j < rank; ++j) {
        lmDir[permutation[j]] = qy[j];
    }
    for (let j = rank; j < nC; ++j) {
        lmDir[permutation[j]] = 0;
    }
    for (let k = rank - 1; k >= 0; --k) {
        const pk = permutation[k];
        const ypk = lmDir[pk] / diagR[pk];
        for (let i = 0; i < k; ++i) {
            lmDir[permutation[i]] -= ypk * weightedJacobian[i][pk];
        }
        lmDir[pk] = ypk;
    }

    // Evaluate the function at the origin, and test for acceptance of the Gauss-Newton direction.
    let dxNorm = 0;
    for (let j = 0; j < solvedCols; ++j) {
        const pj = permutation[j];
        const s = diag[pj] * lmDir[pj];
        work1[pj] = s;
        dxNorm += s * s;
    }
    dxNorm = Math.sqrt(dxNorm);
    let fp = dxNorm - delta;
    if (fp <= 0.1 * delta) {
        return 0;
    }

    // If the jacobian is not rank deficient, the Newton step provides a lower bound, parl, for the
    // zero of the function; otherwise set this bound to zero.
    let sum2: number;
    let parl = 0;
    if (rank === solvedCols) {
        for (let j = 0; j < solvedCols; ++j) {
            const pj = permutation[j];
            work1[pj] *= diag[pj] / dxNorm;
        }
        sum2 = 0;
        for (let j = 0; j < solvedCols; ++j) {
            const pj = permutation[j];
            let sum = 0;
            for (let i = 0; i < j; ++i) {
                sum += weightedJacobian[i][pj] * work1[permutation[i]];
            }
            const s = (work1[pj] - sum) / diagR[pj];
            work1[pj] = s;
            sum2 += s * s;
        }
        parl = fp / (delta * sum2);
    }

    // Calculate an upper bound, paru, for the zero of the function.
    sum2 = 0;
    for (let j = 0; j < solvedCols; ++j) {
        const pj = permutation[j];
        let sum = 0;
        for (let i = 0; i <= j; ++i) {
            sum += weightedJacobian[i][pj] * qy[i];
        }
        sum /= diag[pj];
        sum2 += sum * sum;
    }
    const gNorm = Math.sqrt(sum2);
    let paru = gNorm / delta;
    if (paru === 0) {
        paru = SAFE_MIN / Math.min(delta, 0.1);
    }

    // If the input par lies outside of the interval (parl, paru), set par to the closer endpoint.
    lmPar = Math.min(paru, Math.max(lmPar, parl));
    if (lmPar === 0) {
        lmPar = gNorm / dxNorm;
    }

    for (let countdown = 10; countdown >= 0; --countdown) {
        // Evaluate the function at the current value of lmPar.
        if (lmPar === 0) {
            lmPar = Math.max(SAFE_MIN, 0.001 * paru);
        }
        const sPar = Math.sqrt(lmPar);
        for (let j = 0; j < solvedCols; ++j) {
            const pj = permutation[j];
            work1[pj] = sPar * diag[pj];
        }
        determineLMDirection(qy, work1, work2, internalData, solvedCols, work3, lmDir);

        dxNorm = 0;
        for (let j = 0; j < solvedCols; ++j) {
            const pj = permutation[j];
            const s = diag[pj] * lmDir[pj];
            work3[pj] = s;
            dxNorm += s * s;
        }
        dxNorm = Math.sqrt(dxNorm);
        const previousFP = fp;
        fp = dxNorm - delta;

        // If the function is small enough, accept the current value of lmPar; also test for the
        // exceptional cases where parl is zero.
        if (Math.abs(fp) <= 0.1 * delta || (parl === 0 && fp <= previousFP && previousFP < 0)) {
            return lmPar;
        }

        // Compute the Newton correction.
        for (let j = 0; j < solvedCols; ++j) {
            const pj = permutation[j];
            work1[pj] = work3[pj] * diag[pj] / dxNorm;
        }
        for (let j = 0; j < solvedCols; ++j) {
            const pj = permutation[j];
            work1[pj] /= work2[j];
            const tmp = work1[pj];
            for (let i = j + 1; i < solvedCols; ++i) {
                work1[permutation[i]] -= weightedJacobian[i][pj] * tmp;
            }
        }
        sum2 = 0;
        for (let j = 0; j < solvedCols; ++j) {
            const s = work1[permutation[j]];
            sum2 += s * s;
        }
        const correction = fp / (delta * sum2);

        // Depending on the sign of the function, update parl or paru.
        if (fp > 0) {
            parl = Math.max(parl, lmPar);
        } else if (fp < 0) {
            paru = Math.min(paru, lmPar);
        }

        // Compute an improved estimate for lmPar.
        lmPar = Math.max(parl, lmPar + correction);
    }

    return lmPar;
}

/**
 * Solves `a x = b, d x = 0` in the least squares sense, where `a` is the jacobian and
 * `d` a diagonal matrix. A translation of the MINPACK qrsolv routine.
 */
function determineLMDirection(qy: number[], diag: number[], lmDiag: number[], internalData: InternalData, solvedCols: number,
                              work: number[], lmDir: number[]): void {
    const permutation = internalData.permutation;
    const weightedJacobian = internalData.weightedJacobian;
    const diagR = internalData.diagR;

    // Copy R and Qty to preserve input and initialize s; in particular, save the diagonal elements
    // of R in lmDir.
    for (let j = 0; j < solvedCols; ++j) {
        const pj = permutation[j];
        for (let i = j + 1; i < solvedCols; ++i) {
            weightedJacobian[i][pj] = weightedJacobian[j][permutation[i]];
        }
        lmDir[j] = diagR[pj];
        work[j] = qy[j];
    }

    // Eliminate the diagonal matrix d using a Givens rotation.
    for (let j = 0; j < solvedCols; ++j) {
        // Prepare the row of d to be eliminated, locating the diagonal element using p from the
        // QR factorization.
        const pj = permutation[j];
        const dpj = diag[pj];
        if (dpj !== 0) {
            lmDiag.fill(0, j + 1);
        }
        lmDiag[j] = dpj;

        // The transformations to eliminate the row of d modify only a single element of Qty beyond
        // the first n, which is initially zero.
        let qtbpj = 0;
        for (let k = j; k < solvedCols; ++k) {
            const pk = permutation[k];

            // Determine a Givens rotation which eliminates the appropriate element in the current
            // row of d.
            if (lmDiag[k] !== 0) {
                let sin: number;
                let cos: number;
                const rkk = weightedJacobian[k][pk];
                if (Math.abs(rkk) < Math.abs(lmDiag[k])) {
                    const cotan = rkk / lmDiag[k];
                    sin = 1.0 / Math.sqrt(1.0 + cotan * cotan);
                    cos = sin * cotan;
                } else {
                    const tan = lmDiag[k] / rkk;
                    cos = 1.0 / Math.sqrt(1.0 + tan * tan);
                    sin = cos * tan;
                }

                // Compute the modified diagonal element of R and the modified element of (Qty, 0).
                weightedJacobian[k][pk] = cos * rkk + sin * lmDiag[k];
                const temp = cos * work[k] + sin * qtbpj;
                qtbpj = -sin * work[k] + cos * qtbpj;
                work[k] = temp;

                // Accumulate the transformation in the row of s.
                for (let i = k + 1; i < solvedCols; ++i) {
                    const rik = weightedJacobian[i][pk];
                    const temp2 = cos * rik + sin * lmDiag[i];
                    lmDiag[i] = -sin * rik + cos * lmDiag[i];
                    weightedJacobian[i][pk] = temp2;
                }
            }
        }

        // Store the diagonal element of s and restore the corresponding diagonal element of R.
        lmDiag[j] = weightedJacobian[j][permutation[j]];
        weightedJacobian[j][permutation[j]] = lmDir[j];
    }

    // Solve the triangular system for z; if the system is singular, obtain a least squares
    // solution.
    let nSing = solvedCols;
    for (let j = 0; j < solvedCols; ++j) {
        if (lmDiag[j] === 0 && nSing === solvedCols) {
            nSing = j;
        }
        if (nSing < solvedCols) {
            work[j] = 0;
        }
    }
    if (nSing > 0) {
        for (let j = nSing - 1; j >= 0; --j) {
            const pj = permutation[j];
            let sum = 0;
            for (let i = j + 1; i < nSing; ++i) {
                sum += weightedJacobian[i][pj] * work[i];
            }
            work[j] = (work[j] - sum) / lmDiag[j];
        }
    }

    // Permute the components of z back to components of lmDir.
    for (let j = 0; j < lmDir.length; ++j) {
        lmDir[permutation[j]] = work[j];
    }
}

/**
 * QR decomposition of the jacobian with column pivoting, by Householder transforms. The code
 * assumes that the weighted jacobian is `-(W^(1/2) J)`, hence the multiplication by -1.
 */
function qrDecomposition(jacobian: readonly (readonly number[])[], solvedCols: number): InternalData {
    const weightedJacobian = jacobian.map((row) => row.map((x) => x * -1));
    const nR = weightedJacobian.length;
    const nC = weightedJacobian[0].length;

    const permutation = new Array<number>(nC);
    const diagR = new Array<number>(nC).fill(0);
    const jacNorm = new Array<number>(nC).fill(0);
    const beta = new Array<number>(nC).fill(0);

    // Initializations.
    for (let k = 0; k < nC; ++k) {
        permutation[k] = k;
        let norm2 = 0;
        for (const row of weightedJacobian) {
            const akk = row[k];
            norm2 += akk * akk;
        }
        jacNorm[k] = Math.sqrt(norm2);
    }

    // Transform the matrix column after column.
    for (let k = 0; k < nC; ++k) {
        // Select the column with the greatest norm on active components.
        let nextColumn = -1;
        let ak2 = -Infinity;
        for (let i = k; i < nC; ++i) {
            let norm2 = 0;
            for (let j = k; j < nR; ++j) {
                const aki = weightedJacobian[j][permutation[i]];
                norm2 += aki * aki;
            }
            if (!Number.isFinite(norm2)) {
                throw new OptimizerError(`unable to perform Q.R decomposition on the ${nR}x${nC} jacobian matrix`);
            }
            if (norm2 > ak2) {
                nextColumn = i;
                ak2 = norm2;
            }
        }
        if (ak2 <= QR_RANKING_THRESHOLD) {
            return { weightedJacobian, permutation, rank: k, diagR, jacNorm, beta };
        }
        const pk = permutation[nextColumn];
        permutation[nextColumn] = permutation[k];
        permutation[k] = pk;

        // Choose alpha such that Hk.u = alpha ek.
        const akk = weightedJacobian[k][pk];
        const alpha = akk > 0 ? -Math.sqrt(ak2) : Math.sqrt(ak2);
        const betak = 1.0 / (ak2 - akk * alpha);
        beta[pk] = betak;

        // Transform the current column.
        diagR[pk] = alpha;
        weightedJacobian[k][pk] -= alpha;

        // Transform the remaining columns.
        for (let dk = nC - 1 - k; dk > 0; --dk) {
            let gamma = 0;
            for (let j = k; j < nR; ++j) {
                gamma += weightedJacobian[j][pk] * weightedJacobian[j][permutation[k + dk]];
            }
            gamma *= betak;
            for (let j = k; j < nR; ++j) {
                weightedJacobian[j][permutation[k + dk]] -= gamma * weightedJacobian[j][pk];
            }
        }
    }

    return { weightedJacobian, permutation, rank: solvedCols, diagR, jacNorm, beta };
}

/** Computes `Q^T y` in place, from the Householder vectors of the QR decomposition. */
function qTy(y: number[], internalData: InternalData): void {
    const weightedJacobian = internalData.weightedJacobian;
    const permutation = internalData.permutation;
    const beta = internalData.beta;
    const nR = weightedJacobian.length;
    const nC = weightedJacobian[0].length;

    for (let k = 0; k < nC; ++k) {
        const pk = permutation[k];
        let gamma = 0;
        for (let i = k; i < nR; ++i) {
            gamma += weightedJacobian[i][pk] * y[i];
        }
        gamma *= beta[pk];
        for (let i = k; i < nR; ++i) {
            y[i] -= gamma * weightedJacobian[i][pk];
        }
    }
}
