// Loads the language-neutral fixtures in ../../fixtures, generated from the Java library, and
// compares results with the tolerances that fixtures/README.md suggests.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { RobustLoss, TrilaterationProblem, TrilaterationSolver, type TrilaterationSolverOptions } from "../src/index.ts";

export const FIXTURES = new URL("../../fixtures/", import.meta.url);

/** Reads a fixture file. Non-finite inputs, written as strings, become numbers. */
export function loadFixture<T = any>(name: string): T {
    return JSON.parse(readFileSync(new URL(name, FIXTURES), "utf8"), (_key, value) => {
        if (value === "NaN") {
            return NaN;
        }
        if (value === "Infinity") {
            return Infinity;
        }
        if (value === "-Infinity") {
            return -Infinity;
        }
        return value;
    }) as T;
}

export function readFixtureText(name: string): string {
    return readFileSync(new URL(name, FIXTURES), "utf8");
}

export interface ProblemFixture {
    positions: number[][];
    distances: number[];
    standardDeviations: number[] | null;
    initialGuess: number[] | null;
}

export interface LossFixture {
    type: "none" | "huber" | "cauchy";
    k?: number;
}

export interface SolverFixture {
    robustLoss: LossFixture;
    mirrorCheck: boolean;
    maxEvaluations: number;
    costRelativeTolerance: number;
    parameterRelativeTolerance: number;
}

export function problemOf(fixture: ProblemFixture): TrilaterationProblem {
    let problem = TrilaterationProblem.of(fixture.positions, fixture.distances);
    if (fixture.standardDeviations !== null) {
        problem = problem.withStandardDeviations(fixture.standardDeviations);
    }
    if (fixture.initialGuess !== null) {
        problem = problem.withInitialGuess(fixture.initialGuess);
    }
    return problem;
}

export function lossOf(fixture: LossFixture): RobustLoss {
    switch (fixture.type) {
        case "huber":
            return RobustLoss.huber(fixture.k as number);
        case "cauchy":
            return RobustLoss.cauchy(fixture.k as number);
        default:
            return RobustLoss.NONE;
    }
}

export function solverOf(fixture: SolverFixture): TrilaterationSolver {
    const options: TrilaterationSolverOptions = {
        robustLoss: lossOf(fixture.robustLoss),
        mirrorCheck: fixture.mirrorCheck,
        maxEvaluations: fixture.maxEvaluations,
        costRelativeTolerance: fixture.costRelativeTolerance,
        parameterRelativeTolerance: fixture.parameterRelativeTolerance,
    };
    return new TrilaterationSolver(options);
}

/**
 * The problem's length scale `L`: the largest of the distances and of the anchors' distances from
 * their centroid, at least 1.
 */
export function lengthScale(problem: ProblemFixture): number {
    const n = problem.positions[0].length;
    const centroid = new Array<number>(n).fill(0);
    for (const position of problem.positions) {
        for (let j = 0; j < n; j++) {
            centroid[j] += position[j] / problem.positions.length;
        }
    }
    let length = 1;
    for (let i = 0; i < problem.positions.length; i++) {
        length = Math.max(length, problem.distances[i], Math.hypot(...problem.positions[i].map((x, j) => x - centroid[j])));
    }
    return length;
}

/** Asserts that two numbers differ by at most `tolerance`. */
export function assertClose(actual: number, expected: number, tolerance: number, what: string): void {
    assert.ok(Math.abs(actual - expected) <= tolerance,
        `${what}: expected ${expected} ± ${tolerance}, got ${actual} (difference ${Math.abs(actual - expected)})`);
}

/** Asserts that two vectors have the same length and differ by at most `tolerance` in every element. */
export function assertVectorClose(actual: ArrayLike<number>, expected: ArrayLike<number>, tolerance: number, what: string): void {
    assert.equal(actual.length, expected.length, `${what}: length`);
    for (let i = 0; i < expected.length; i++) {
        assertClose(actual[i], expected[i], tolerance, `${what}[${i}]`);
    }
}

/** Asserts that two numbers agree to `tolerance` relative to the expected value, or to 1 if that is smaller. */
export function assertRelativeClose(actual: number, expected: number, tolerance: number, what: string): void {
    assertClose(actual, expected, tolerance * Math.max(Math.abs(expected), 1), what);
}
