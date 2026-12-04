import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { TrilaterationError, type TrilaterationResult } from "../src/index.ts";
import type { SolverTrace } from "../src/solver.ts";
import {
    assertClose, assertVectorClose, lengthScale, loadFixture, problemOf, type ProblemFixture, type SolverFixture, solverOf,
} from "./fixtures.ts";

interface ExpectedResult {
    point: number[];
    residuals: number[];
    rms: number;
    covariance: number[][] | null;
    standardDeviation: number[] | null;
    confidenceHalfWidths: Record<string, number[]> | null;
    ambiguous: boolean;
    alternativePoint: number[] | null;
    degenerateGeometry: boolean;
    iterations: number;
    evaluations: number;
}

interface SolverCase {
    name: string;
    description: string;
    problem: ProblemFixture;
    solver: SolverFixture;
    positionUnique: boolean;
    expected: ExpectedResult | { error: string };
    trace: {
        linearEstimate: number[];
        rank: number;
        centroid: number[];
        flattestDirection: number[];
        runStarts: number[][];
    };
}

const fixture = loadFixture<{ cases: SolverCase[] }>("solver.json");

/** The largest absolute value in a list of numbers, or 0. */
function largest(values: number[]): number {
    return values.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
}

/** Distances from a point to each anchor, which every mirror image of the solution preserves. */
function ranges(point: ArrayLike<number>, positions: number[][]): number[] {
    return positions.map((position) => Math.hypot(...position.map((x, j) => point[j] - x)));
}

function checkResult(result: TrilaterationResult, expected: ExpectedResult, testCase: SolverCase): void {
    const length = lengthScale(testCase.problem);
    const tolerance = 1e-4 * length;
    const positions = testCase.problem.positions;

    assert.equal(result.ambiguous, expected.ambiguous, "ambiguous");
    assert.equal(result.degenerateGeometry, expected.degenerateGeometry, "degenerateGeometry");
    assert.equal(result.alternativePoint === null, expected.alternativePoint === null, "whether there is an alternative point");
    assert.equal(result.covariance === null, expected.covariance === null, "whether there is a covariance");
    assertVectorClose(result.residuals, expected.residuals, tolerance, "residuals");
    assertClose(result.rms, expected.rms, tolerance, "rms");

    if (testCase.positionUnique) {
        assertVectorClose(result.point, expected.point, tolerance, "point");
        if (expected.alternativePoint !== null) {
            assertVectorClose(result.alternativePoint as readonly number[], expected.alternativePoint, tolerance, "alternativePoint");
        }
    } else {
        // Only the distances to the anchors are determined; see "When the position is not unique".
        assertVectorClose(ranges(result.point, positions), ranges(expected.point, positions), tolerance, "ranges of point");
        if (expected.alternativePoint !== null) {
            assertVectorClose(ranges(result.alternativePoint as readonly number[], positions),
                ranges(expected.alternativePoint, positions), tolerance, "ranges of alternativePoint");
        }
    }

    if (expected.covariance !== null && expected.standardDeviation !== null && expected.confidenceHalfWidths !== null) {
        const covariance = result.covariance as readonly (readonly number[])[];
        const covarianceTolerance = 1e-3 * largest(expected.covariance.flat());
        expected.covariance.forEach((row, i) => assertVectorClose(covariance[i], row, covarianceTolerance, `covariance[${i}]`));
        assertVectorClose(result.standardDeviation as readonly number[], expected.standardDeviation,
            1e-3 * largest(expected.standardDeviation), "standardDeviation");
        for (const [confidence, halfWidths] of Object.entries(expected.confidenceHalfWidths)) {
            assertVectorClose(result.confidenceHalfWidths(Number(confidence)) as number[], halfWidths,
                1e-3 * largest(halfWidths), `confidenceHalfWidths(${confidence})`);
        }
    } else {
        assert.equal(result.standardDeviation, null, "standardDeviation");
        assert.equal(result.confidenceHalfWidths(0.95), null, "confidenceHalfWidths");
    }

    // The optimizer is a step-by-step port of the Java library's, so even these match.
    assert.equal(result.iterations, expected.iterations, "iterations");
    assert.equal(result.evaluations, expected.evaluations, "evaluations");
}

/** Asserts that a traced vector matches, allowing for the fixture's rounding to 12 significant digits. */
function assertTraceClose(actual: ArrayLike<number>, expected: number[], tolerance: number, what: string): void {
    assert.equal(actual.length, expected.length, `${what}: length`);
    expected.forEach((x, i) => assertClose(actual[i], x, tolerance + 1e-11 * Math.abs(x), `${what}[${i}]`));
}

function checkTrace(trace: SolverTrace, testCase: SolverCase): void {
    const length = lengthScale(testCase.problem);
    const expected = testCase.trace;
    assert.equal(trace.rank, expected.rank, "trace.rank");
    assertTraceClose(trace.centroid as number[], expected.centroid, 1e-9 * length, "trace.centroid");
    // A direction is defined up to its sign.
    const direction = trace.flattestDirection as number[];
    const sign = direction.reduce((sum, x, j) => sum + x * expected.flattestDirection[j], 0) < 0 ? -1 : 1;
    if (testCase.positionUnique) {
        assertVectorClose(direction.map((x) => sign * x), expected.flattestDirection, 1e-6, "trace.flattestDirection");
        assertTraceClose(trace.linearEstimate as number[], expected.linearEstimate, 1e-6 * length, "trace.linearEstimate");
    }
    assert.equal(trace.runStarts.length, expected.runStarts.length, "number of optimizer runs");
    if (testCase.positionUnique) {
        trace.runStarts.forEach((start, i) => assertTraceClose(start, expected.runStarts[i], 1e-6 * length, `trace.runStarts[${i}]`));
    }
}

describe("solver.json", () => {
    for (const testCase of fixture.cases) {
        it(`${testCase.name}: ${testCase.description}`, () => {
            const problem = problemOf(testCase.problem);
            const solver = solverOf(testCase.solver);
            const trace: SolverTrace = { runStarts: [] };
            const expected = testCase.expected;
            if ("error" in expected) {
                assert.equal(expected.error, "TrilaterationException");
                assert.throws(() => solver.solve(problem), TrilaterationError);
                return;
            }
            checkResult(solver.solveWithTrace(problem, trace), expected, testCase);
            checkTrace(trace, testCase);
            // The public entry points give the same result as the traced one.
            assert.deepEqual(solver.solve(problem).point, solver.solveWithTrace(problem, null).point);
        });
    }
});
