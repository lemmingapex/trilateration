import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { GeodeticFrame, RobustLoss, TrilaterationSolver, TrilaterationSvg } from "../src/index.ts";
import { loadFixture, problemOf, type ProblemFixture } from "./fixtures.ts";

interface InvalidCase {
    name: string;
    operation: string;
    input: any;
    error: string;
    message: string;
}

const fixture = loadFixture<{ cases: InvalidCase[] }>("invalid.json");

/** Performs the operation that the case says must be rejected. */
function attempt(operation: string, input: any): unknown {
    switch (operation) {
        case "problem":
            return problemOf(input as ProblemFixture);
        case "solverSettings":
            return new TrilaterationSolver(input);
        case "robustLoss":
            return input.type === "huber" ? RobustLoss.huber(input.k) : RobustLoss.cauchy(input.k);
        case "confidenceHalfWidths":
            return new TrilaterationSolver().solve(problemOf(input.problem)).confidenceHalfWidths(input.confidence);
        case "geodeticFrameAt":
            return GeodeticFrame.at(input[0], input[1], input[2]);
        case "geodeticFrameAround":
            return GeodeticFrame.around(input);
        case "geodeticToLocal":
            return GeodeticFrame.at(input.frame[0], input.frame[1], input.frame[2]).toLocal(input.point);
        case "svgOptions":
            return new TrilaterationSvg(input);
        default:
            throw new Error(`Unknown operation ${operation}`);
    }
}

describe("invalid.json", () => {
    for (const { name, operation, input, error, message } of fixture.cases) {
        it(`${operation}: ${name}`, () => {
            // Java's IllegalArgumentException is a RangeError here. The messages are the Java
            // library's and need not match word for word.
            assert.equal(error, "IllegalArgumentException");
            assert.throws(() => attempt(operation, input), RangeError, message);
        });
    }
});
