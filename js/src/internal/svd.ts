/*
 * Singular value decomposition, ported from Hipparchus 4.1
 * (org.hipparchus.linear.SingularValueDecomposition), which derives from JAMA.
 *
 * Licensed to the Apache Software Foundation (ASF) under one or more contributor license
 * agreements. The ASF licenses this file to You under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance with the License. You may obtain a
 * copy of the License at https://www.apache.org/licenses/LICENSE-2.0. Unless required by
 * applicable law or agreed to in writing, software distributed under the License is distributed on
 * an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *
 * Modified for this library: translated from Java to TypeScript, with the operations in the same
 * order so that results match the Java library. See THIRD_PARTY_NOTICES.md.
 */

/** The decomposition `A = U S V^T`, with singular values in decreasing order. */
export interface Svd {
    readonly singularValues: number[];
    /** `m x p` for an `m x n` matrix, where `p = min(m, n)`. */
    readonly u: number[][];
    /** `n x p`. */
    readonly v: number[][];
}

const EPS = 2 ** -52;
const TINY = 2 ** -966;

/** Decomposes a matrix given as rows. The input is not modified. */
export function svd(matrix: readonly (readonly number[])[]): Svd {
    const rows = matrix.length;
    const columns = matrix[0].length;
    // "m" is always the largest dimension.
    const transposed = rows < columns;
    const a: number[][] = transposed
        ? Array.from({ length: columns }, (_, i) => Array.from({ length: rows }, (_, j) => matrix[j][i]))
        : matrix.map((row) => row.slice());
    const m = transposed ? columns : rows;
    const n = transposed ? rows : columns;

    const s = new Array<number>(n).fill(0);
    const u = zeros(m, n);
    const v = zeros(n, n);
    const e = new Array<number>(n).fill(0);
    const work = new Array<number>(m).fill(0);

    // Reduce A to bidiagonal form, storing the diagonal elements in s and the super-diagonal
    // elements in e.
    const nct = Math.min(m - 1, n);
    const nrt = Math.max(0, n - 2);
    for (let k = 0; k < Math.max(nct, nrt); k++) {
        if (k < nct) {
            // Compute the transformation for the k-th column and place the k-th diagonal in s[k].
            s[k] = 0;
            for (let i = k; i < m; i++) {
                s[k] = hypot(s[k], a[i][k]);
            }
            if (s[k] !== 0) {
                if (a[k][k] < 0) {
                    s[k] = -s[k];
                }
                for (let i = k; i < m; i++) {
                    a[i][k] /= s[k];
                }
                a[k][k] += 1;
            }
            s[k] = -s[k];
        }
        for (let j = k + 1; j < n; j++) {
            if (k < nct && s[k] !== 0) {
                // Apply the transformation.
                let t = 0;
                for (let i = k; i < m; i++) {
                    t += a[i][k] * a[i][j];
                }
                t = -t / a[k][k];
                for (let i = k; i < m; i++) {
                    a[i][j] += t * a[i][k];
                }
            }
            // Place the k-th row of A into e for the subsequent calculation of the row
            // transformation.
            e[j] = a[k][j];
        }
        if (k < nct) {
            // Place the transformation in U for subsequent back multiplication.
            for (let i = k; i < m; i++) {
                u[i][k] = a[i][k];
            }
        }
        if (k < nrt) {
            // Compute the k-th row transformation and place the k-th super-diagonal in e[k].
            e[k] = 0;
            for (let i = k + 1; i < n; i++) {
                e[k] = hypot(e[k], e[i]);
            }
            if (e[k] !== 0) {
                if (e[k + 1] < 0) {
                    e[k] = -e[k];
                }
                for (let i = k + 1; i < n; i++) {
                    e[i] /= e[k];
                }
                e[k + 1] += 1;
            }
            e[k] = -e[k];
            if (k + 1 < m && e[k] !== 0) {
                // Apply the transformation.
                for (let i = k + 1; i < m; i++) {
                    work[i] = 0;
                }
                for (let j = k + 1; j < n; j++) {
                    for (let i = k + 1; i < m; i++) {
                        work[i] += e[j] * a[i][j];
                    }
                }
                for (let j = k + 1; j < n; j++) {
                    const t = -e[j] / e[k + 1];
                    for (let i = k + 1; i < m; i++) {
                        a[i][j] += t * work[i];
                    }
                }
            }
            // Place the transformation in V for subsequent back multiplication.
            for (let i = k + 1; i < n; i++) {
                v[i][k] = e[i];
            }
        }
    }

    // Set up the final bidiagonal matrix of order p.
    let p = n;
    if (nct < n) {
        s[nct] = a[nct][nct];
    }
    if (m < p) {
        s[p - 1] = 0;
    }
    if (nrt + 1 < p) {
        e[nrt] = a[nrt][p - 1];
    }
    e[p - 1] = 0;

    // Generate U.
    for (let j = nct; j < n; j++) {
        for (let i = 0; i < m; i++) {
            u[i][j] = 0;
        }
        u[j][j] = 1;
    }
    for (let k = nct - 1; k >= 0; k--) {
        if (s[k] !== 0) {
            for (let j = k + 1; j < n; j++) {
                let t = 0;
                for (let i = k; i < m; i++) {
                    t += u[i][k] * u[i][j];
                }
                t = -t / u[k][k];
                for (let i = k; i < m; i++) {
                    u[i][j] += t * u[i][k];
                }
            }
            for (let i = k; i < m; i++) {
                u[i][k] = -u[i][k];
            }
            u[k][k] = 1 + u[k][k];
            for (let i = 0; i < k - 1; i++) {
                u[i][k] = 0;
            }
        } else {
            for (let i = 0; i < m; i++) {
                u[i][k] = 0;
            }
            u[k][k] = 1;
        }
    }

    // Generate V.
    for (let k = n - 1; k >= 0; k--) {
        if (k < nrt && e[k] !== 0) {
            for (let j = k + 1; j < n; j++) {
                let t = 0;
                for (let i = k + 1; i < n; i++) {
                    t += v[i][k] * v[i][j];
                }
                t = -t / v[k + 1][k];
                for (let i = k + 1; i < n; i++) {
                    v[i][j] += t * v[i][k];
                }
            }
        }
        for (let i = 0; i < n; i++) {
            v[i][k] = 0;
        }
        v[k][k] = 1;
    }

    // Main iteration loop for the singular values.
    const pp = p - 1;
    while (p > 0) {
        let k: number;
        let kase: number;
        // Inspect for negligible elements in the s and e arrays. On completion kase and k are:
        // kase = 1 if s(p) and e[k-1] are negligible and k < p,
        // kase = 2 if s(k) is negligible and k < p,
        // kase = 3 if e[k-1] is negligible, k < p, and s(k), ..., s(p) are not negligible (qr step),
        // kase = 4 if e(p-1) is negligible (convergence).
        for (k = p - 2; k >= 0; k--) {
            const threshold = TINY + EPS * (Math.abs(s[k]) + Math.abs(s[k + 1]));
            // Written this way to break out of the loop when NaN occurs.
            if (!(Math.abs(e[k]) > threshold)) {
                e[k] = 0;
                break;
            }
        }
        if (k === p - 2) {
            kase = 4;
        } else {
            let ks: number;
            for (ks = p - 1; ks >= k; ks--) {
                if (ks === k) {
                    break;
                }
                const t = (ks !== p ? Math.abs(e[ks]) : 0) + (ks !== k + 1 ? Math.abs(e[ks - 1]) : 0);
                if (Math.abs(s[ks]) <= TINY + EPS * t) {
                    s[ks] = 0;
                    break;
                }
            }
            if (ks === k) {
                kase = 3;
            } else if (ks === p - 1) {
                kase = 1;
            } else {
                kase = 2;
                k = ks;
            }
        }
        k++;

        switch (kase) {
            case 1: {
                // Deflate negligible s(p).
                let f = e[p - 2];
                e[p - 2] = 0;
                for (let j = p - 2; j >= k; j--) {
                    let t = hypot(s[j], f);
                    const cs = s[j] / t;
                    const sn = f / t;
                    s[j] = t;
                    if (j !== k) {
                        f = -sn * e[j - 1];
                        e[j - 1] = cs * e[j - 1];
                    }
                    for (let i = 0; i < n; i++) {
                        t = cs * v[i][j] + sn * v[i][p - 1];
                        v[i][p - 1] = -sn * v[i][j] + cs * v[i][p - 1];
                        v[i][j] = t;
                    }
                }
                break;
            }
            case 2: {
                // Split at negligible s(k).
                let f = e[k - 1];
                e[k - 1] = 0;
                for (let j = k; j < p; j++) {
                    let t = hypot(s[j], f);
                    const cs = s[j] / t;
                    const sn = f / t;
                    s[j] = t;
                    f = -sn * e[j];
                    e[j] = cs * e[j];
                    for (let i = 0; i < m; i++) {
                        t = cs * u[i][j] + sn * u[i][k - 1];
                        u[i][k - 1] = -sn * u[i][j] + cs * u[i][k - 1];
                        u[i][j] = t;
                    }
                }
                break;
            }
            case 3: {
                // Perform one qr step. Calculate the shift.
                const maxPm1Pm2 = Math.max(Math.abs(s[p - 1]), Math.abs(s[p - 2]));
                const scale = Math.max(Math.max(Math.max(maxPm1Pm2, Math.abs(e[p - 2])), Math.abs(s[k])), Math.abs(e[k]));
                const sp = s[p - 1] / scale;
                const spm1 = s[p - 2] / scale;
                const epm1 = e[p - 2] / scale;
                const sk = s[k] / scale;
                const ek = e[k] / scale;
                const b = ((spm1 + sp) * (spm1 - sp) + epm1 * epm1) / 2.0;
                const c = (sp * epm1) * (sp * epm1);
                let shift = 0;
                if (b !== 0 || c !== 0) {
                    shift = Math.sqrt(b * b + c);
                    if (b < 0) {
                        shift = -shift;
                    }
                    shift = c / (b + shift);
                }
                let f = (sk + sp) * (sk - sp) + shift;
                let g = sk * ek;
                // Chase zeros.
                for (let j = k; j < p - 1; j++) {
                    let t = hypot(f, g);
                    let cs = f / t;
                    let sn = g / t;
                    if (j !== k) {
                        e[j - 1] = t;
                    }
                    f = cs * s[j] + sn * e[j];
                    e[j] = cs * e[j] - sn * s[j];
                    g = sn * s[j + 1];
                    s[j + 1] = cs * s[j + 1];
                    for (let i = 0; i < n; i++) {
                        t = cs * v[i][j] + sn * v[i][j + 1];
                        v[i][j + 1] = -sn * v[i][j] + cs * v[i][j + 1];
                        v[i][j] = t;
                    }
                    t = hypot(f, g);
                    cs = f / t;
                    sn = g / t;
                    s[j] = t;
                    f = cs * e[j] + sn * s[j + 1];
                    s[j + 1] = -sn * e[j] + cs * s[j + 1];
                    g = sn * e[j + 1];
                    e[j + 1] = cs * e[j + 1];
                    if (j < m - 1) {
                        for (let i = 0; i < m; i++) {
                            t = cs * u[i][j] + sn * u[i][j + 1];
                            u[i][j + 1] = -sn * u[i][j] + cs * u[i][j + 1];
                            u[i][j] = t;
                        }
                    }
                }
                e[p - 2] = f;
                break;
            }
            default: {
                // Convergence. Make the singular values positive.
                if (s[k] <= 0) {
                    s[k] = s[k] < 0 ? -s[k] : 0;
                    for (let i = 0; i <= pp; i++) {
                        v[i][k] = -v[i][k];
                    }
                }
                // Order the singular values.
                while (k < pp) {
                    if (s[k] >= s[k + 1]) {
                        break;
                    }
                    let t = s[k];
                    s[k] = s[k + 1];
                    s[k + 1] = t;
                    if (k < n - 1) {
                        for (let i = 0; i < n; i++) {
                            t = v[i][k + 1];
                            v[i][k + 1] = v[i][k];
                            v[i][k] = t;
                        }
                    }
                    if (k < m - 1) {
                        for (let i = 0; i < m; i++) {
                            t = u[i][k + 1];
                            u[i][k + 1] = u[i][k];
                            u[i][k] = t;
                        }
                    }
                    k++;
                }
                p--;
                break;
            }
        }
    }

    return transposed ? { singularValues: s, u: v, v: u } : { singularValues: s, u, v };
}

function zeros(rows: number, columns: number): number[][] {
    return Array.from({ length: rows }, () => new Array<number>(columns).fill(0));
}

const exponentView = new DataView(new ArrayBuffer(8));

/** The unbiased binary exponent of `d`, as `Math.getExponent` in Java. */
function exponent(d: number): number {
    exponentView.setFloat64(0, d);
    return ((exponentView.getUint16(0) >>> 4) & 0x7ff) - 1023;
}

/**
 * `sqrt(x^2 + y^2)` without intermediate overflow or underflow, as Hipparchus's
 * `FastMath.hypot` computes it. `Math.hypot` may differ in the last bit.
 */
export function hypot(x: number, y: number): number {
    if (x === Infinity || x === -Infinity || y === Infinity || y === -Infinity) {
        return Infinity;
    }
    if (Number.isNaN(x) || Number.isNaN(y)) {
        return NaN;
    }
    const expX = exponent(x);
    const expY = exponent(y);
    if (expX > expY + 27) {
        // y is negligible with respect to x.
        return Math.abs(x);
    }
    if (expY > expX + 27) {
        // x is negligible with respect to y.
        return Math.abs(y);
    }
    // An intermediate scale avoids both overflow and underflow; scaling by a power of two is exact.
    const middleExp = Math.trunc((expX + expY) / 2);
    const scaledX = x * 2 ** -middleExp;
    const scaledY = y * 2 ** -middleExp;
    return Math.sqrt(scaledX * scaledX + scaledY * scaledY) * 2 ** middleExp;
}
