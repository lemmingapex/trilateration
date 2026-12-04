import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    GeodeticFrame, RobustLoss, TrilaterationError, TrilaterationProblem, TrilaterationResult, TrilaterationSolver, TrilaterationSvg,
} from "../src/index.ts";

const positions = [[5, -6], [13, -15], [21, -3], [12.4, -21.2]];
const distances = [8.06, 13.97, 23.32, 15.31];

const round = (values: ArrayLike<number> | null, places = 3): number[] =>
    Array.from(values ?? [], (x) => Number(x.toFixed(places)));

describe("the README example", () => {
    it("gives the documented numbers", () => {
        const result = new TrilaterationSolver().solve(positions, distances);
        assert.deepEqual(round(result.point), [-0.37, -12.228]);
        assert.equal(Number(result.rms.toFixed(3)), 0.232);
        assert.deepEqual(round(result.standardDeviation), [0.194, 0.315]);
        assert.deepEqual(round(result.confidenceHalfWidths(0.95)), [0.836, 1.355]);
    });
});

describe("TrilaterationSolver", () => {
    it("solves a problem and the equivalent arrays alike", () => {
        const solver = new TrilaterationSolver();
        assert.deepEqual(solver.solve(TrilaterationProblem.of(positions, distances)), solver.solve(positions, distances));
    });

    it("accepts typed arrays", () => {
        const typed = new TrilaterationSolver().solve(positions.map((p) => Float64Array.from(p)), Float64Array.from(distances));
        assert.deepEqual(typed.point, new TrilaterationSolver().solve(positions, distances).point);
    });

    it("has the Java library's defaults", () => {
        const solver = new TrilaterationSolver();
        assert.equal(solver.maxEvaluations, TrilaterationSolver.DEFAULT_MAX_EVALUATIONS);
        assert.equal(solver.maxEvaluations, 1000);
        assert.equal(solver.costRelativeTolerance, 1e-10);
        assert.equal(solver.parameterRelativeTolerance, 1e-10);
        assert.equal(solver.robustLoss, RobustLoss.NONE);
        assert.equal(solver.mirrorCheck, true);
        assert.ok(Object.isFrozen(solver));
    });

    it("takes options", () => {
        const solver = new TrilaterationSolver({ maxEvaluations: 50, robustLoss: RobustLoss.CAUCHY, mirrorCheck: false });
        assert.equal(solver.maxEvaluations, 50);
        assert.equal(solver.robustLoss, RobustLoss.CAUCHY);
        assert.equal(solver.mirrorCheck, false);
        assert.equal(new TrilaterationSolver({ maxEvaluations: undefined }).maxEvaluations, 1000);
    });

    it("rejects invalid options", () => {
        assert.throws(() => new TrilaterationSolver({ maxEvaluation: 5 } as never), TypeError);
        assert.throws(() => new TrilaterationSolver({ maxEvaluations: "5" } as never), TypeError);
        assert.throws(() => new TrilaterationSolver({ maxEvaluations: 2.5 }), RangeError);
        assert.throws(() => new TrilaterationSolver({ mirrorCheck: 1 } as never), TypeError);
        assert.throws(() => new TrilaterationSolver({ robustLoss: "huber" } as never), TypeError);
        assert.throws(() => new TrilaterationSolver(5 as never), TypeError);
    });

    it("throws TrilaterationError when the optimizer does not converge", () => {
        assert.throws(() => new TrilaterationSolver({ maxEvaluations: 1 }).solve(positions, distances), TrilaterationError);
        try {
            new TrilaterationSolver({ maxEvaluations: 1 }).solve(positions, distances);
        } catch (e) {
            assert.ok(e instanceof Error);
            assert.equal((e as Error).name, "TrilaterationError");
            assert.match((e as Error).message, /^Trilateration failed: /);
            assert.ok((e as Error).cause instanceof Error);
        }
    });
});

describe("TrilaterationProblem", () => {
    it("copies its input and freezes its arrays", () => {
        const input = positions.map((p) => p.slice());
        const inputDistances = distances.slice();
        const problem = TrilaterationProblem.of(input, inputDistances).withStandardDeviations([1, 1, 2, 1]).withInitialGuess([0, 0]);
        input[0][0] = 99;
        inputDistances[0] = 99;
        assert.deepEqual(problem.positions, positions);
        assert.deepEqual(problem.distances, distances);
        assert.ok(Object.isFrozen(problem));
        assert.ok(Object.isFrozen(problem.positions) && Object.isFrozen(problem.positions[0]));
        assert.ok(Object.isFrozen(problem.distances) && Object.isFrozen(problem.standardDeviations));
        assert.equal(problem.dimension, 2);
        assert.equal(problem.measurementCount, 4);
        assert.deepEqual(problem.initialGuess, [0, 0]);
    });

    it("leaves the original unchanged when adding options", () => {
        const problem = TrilaterationProblem.of(positions, distances);
        problem.withStandardDeviations([1, 1, 1, 1]);
        assert.equal(problem.standardDeviations, null);
        assert.equal(problem.initialGuess, null);
    });

    it("rejects values of the wrong type with TypeError", () => {
        assert.throws(() => TrilaterationProblem.of(null as never, distances), TypeError);
        assert.throws(() => TrilaterationProblem.of(positions, "1,2,3,4" as never), TypeError);
        assert.throws(() => TrilaterationProblem.of([[0, 0], null] as never, [1, 1]), TypeError);
        assert.throws(() => TrilaterationProblem.of([[0, "0"]] as never, [1]), TypeError);
        assert.throws(() => TrilaterationProblem.of(positions, distances).withInitialGuess(undefined as never), TypeError);
    });

    it("describes itself", () => {
        assert.equal(TrilaterationProblem.of([[0, 0], [1, 0]], [1, 2]).withStandardDeviations([0.5, 0.5]).toString(),
            "TrilaterationProblem{positions=[[0, 0], [1, 0]], distances=[1, 2], standardDeviations=[0.5, 0.5]}");
    });
});

describe("TrilaterationResult", () => {
    const result = new TrilaterationSolver().solve(positions, distances);

    it("is frozen", () => {
        assert.ok(result instanceof TrilaterationResult);
        assert.ok(Object.isFrozen(result));
        assert.ok(Object.isFrozen(result.point) && Object.isFrozen(result.residuals));
        assert.ok(Object.isFrozen(result.covariance) && Object.isFrozen(result.covariance?.[0]));
        assert.throws(() => {
            (result.point as number[])[0] = 1;
        }, TypeError);
    });

    it("returns null for unavailable statistics", () => {
        // Two anchors in 2D: the noise cannot be estimated.
        const twoAnchors = new TrilaterationSolver().solve([[0, 0], [10, 0]], [6, 8]);
        assert.equal(twoAnchors.covariance, null);
        assert.equal(twoAnchors.standardDeviation, null);
        assert.equal(twoAnchors.confidenceHalfWidths(0.95), null);
        assert.equal(twoAnchors.ambiguous, true);
        assert.equal(twoAnchors.degenerateGeometry, true);
    });

    it("checks the confidence", () => {
        assert.throws(() => result.confidenceHalfWidths(1), RangeError);
        assert.throws(() => result.confidenceHalfWidths("0.95" as never), TypeError);
    });

    it("describes itself", () => {
        assert.match(result.toString(), /^TrilaterationResult\{point=\[-0\.3695\d*, -12\.2277\d*\], rms=0\.2324\d*, standardDeviation=\[0\.194\d*, 0\.314\d*\], iterations=\d+, evaluations=\d+\}$/);
    });
});

describe("RobustLoss", () => {
    it("has the Java library's constants", () => {
        assert.equal(RobustLoss.NONE.tuningConstant, Infinity);
        assert.equal(RobustLoss.HUBER.tuningConstant, 1.345);
        assert.equal(RobustLoss.CAUCHY.tuningConstant, 2.385);
        assert.equal(RobustLoss.huber(2).type, "huber");
        assert.equal(RobustLoss.CAUCHY.toString(), "RobustLoss.cauchy(2.385)");
        assert.equal(RobustLoss.NONE.toString(), "RobustLoss.NONE");
        assert.ok(Object.isFrozen(RobustLoss.HUBER));
    });

    it("rejects a tuning constant of the wrong type", () => {
        assert.throws(() => RobustLoss.huber("1" as never), TypeError);
    });
});

describe("GeodeticFrame", () => {
    const anchors = [[40.0149, -105.2697], [40.0152, -105.2689], [40.0143, -105.2685], [40.0141, -105.2696]];

    it("converts one point or a list of points", () => {
        const frame = GeodeticFrame.around(anchors);
        const list = frame.toLocal(anchors);
        assert.equal(list.length, 4);
        assert.deepEqual(frame.toLocal(anchors[1]), list[1]);
        assert.deepEqual(frame.toLocal([]), []);
        assert.deepEqual(frame.toGeodetic(list).map((p) => round(p, 9)), anchors);
        assert.deepEqual(round(frame.toGeodetic(list[2]), 9), anchors[2]);
    });

    it("defaults the altitude to zero and wraps the longitude", () => {
        const frame = GeodeticFrame.at(10, 190);
        assert.equal(frame.altitude, 0);
        assert.equal(frame.longitude, -170);
        assert.equal(GeodeticFrame.at(0, -180).longitude, -180);
        assert.equal(GeodeticFrame.at(0, 540).longitude, 180);
        assert.ok(Object.isFrozen(frame));
        assert.equal(frame.toString(), "GeodeticFrame{latitude=10, longitude=-170, altitude=0}");
    });

    it("solves the README's latitude and longitude example", () => {
        const frame = GeodeticFrame.around(anchors);
        const result = new TrilaterationSolver().solve(frame.toLocal(anchors), [51.1, 62.2, 72.3, 73.5]);
        assert.deepEqual(round(frame.toGeodetic(result.point), 7), [40.0146808, -105.2691802]);
    });

    it("rejects points of the wrong type", () => {
        assert.throws(() => GeodeticFrame.at("40" as never, 0), TypeError);
        assert.throws(() => GeodeticFrame.around("40,0" as never), TypeError);
        assert.throws(() => GeodeticFrame.at(40, 0).toGeodetic([1]), RangeError);
    });
});

describe("TrilaterationSvg", () => {
    const problem = TrilaterationProblem.of(positions, distances);
    const result = new TrilaterationSolver().solve(problem);

    it("renders a self-contained SVG document", () => {
        const svg = TrilaterationSvg.render(problem, result);
        assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="480" /);
        assert.match(svg, /<desc>Estimated position \(-0\.3696, -12\.23\) from 4 anchors, RMS residual 0\.2325\.<\/desc>/);
        assert.ok(svg.endsWith("</svg>\n"));
    });

    it("has the Java library's defaults", () => {
        const renderer = new TrilaterationSvg();
        assert.deepEqual({ ...renderer }, {
            width: 480, confidence: 0.95, showAlternative: true, wholeCircles: false, labels: false, residuals: true, legend: true,
        });
    });

    it("rejects problems it cannot draw", () => {
        const threeD = TrilaterationProblem.of([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], [1, 1, 1, 1]);
        assert.throws(() => TrilaterationSvg.render(threeD, new TrilaterationSolver().solve(threeD)), RangeError);
        const other = new TrilaterationSolver().solve([[0, 0], [1, 0], [0, 1]], [1, 1, 1]);
        assert.throws(() => TrilaterationSvg.render(problem, other), RangeError);
        assert.throws(() => TrilaterationSvg.render(problem, {} as never), TypeError);
        assert.throws(() => new TrilaterationSvg({ width: 300.5 }), RangeError);
        assert.throws(() => new TrilaterationSvg({ colour: "red" } as never), TypeError);
    });
});
