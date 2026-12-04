import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ecef } from "../src/geodetic-frame.ts";
import { GeodeticFrame } from "../src/index.ts";
import { assertClose, assertRelativeClose, assertVectorClose, loadFixture, type SolverFixture, solverOf } from "./fixtures.ts";

interface FrameCase {
    name: string;
    description: string;
    create: { at: number[] } | { around: number[][] };
    origin: number[];
    toLocal: { geodetic: number[]; local: number[] }[];
    toGeodetic: { local: number[]; geodetic: number[] }[];
}

interface SolveCase {
    name: string;
    description: string;
    anchors: number[][];
    distances: number[];
    solver: SolverFixture;
    origin: number[];
    localAnchors: number[][];
    point: number[];
    standardDeviation: number[];
    geodetic: number[];
}

const fixture = loadFixture<{ ellipsoid: { a: number; b: number }; ecef: { geodetic: number[]; ecef: number[] }[];
    frames: FrameCase[]; solves: SolveCase[] }>("geodetic.json");

/** Asserts two vectors agree to `1e-9` relative to each value or to 1, whichever is larger. */
function assertConversion(actual: ArrayLike<number>, expected: number[], what: string): void {
    assert.equal(actual.length, expected.length, `${what}: length`);
    expected.forEach((x, i) => assertRelativeClose(actual[i], x, 1e-9, `${what}[${i}]`));
}

function frameOf(create: FrameCase["create"]): GeodeticFrame {
    return "at" in create ? GeodeticFrame.at(create.at[0], create.at[1], create.at[2]) : GeodeticFrame.around(create.around);
}

describe("geodetic.json", () => {
    it("ecef", () => {
        for (const { geodetic, ecef: expected } of fixture.ecef) {
            assertConversion(ecef(geodetic[0], geodetic[1], geodetic[2]), expected, `ecef(${geodetic})`);
        }
    });

    for (const frameCase of fixture.frames) {
        it(`frame ${frameCase.name}: ${frameCase.description}`, () => {
            const frame = frameOf(frameCase.create);
            assertConversion([frame.latitude, frame.longitude, frame.altitude], frameCase.origin, "origin");
            for (const { geodetic, local } of frameCase.toLocal) {
                assertConversion(frame.toLocal(geodetic), local, `toLocal(${geodetic})`);
            }
            for (const { local, geodetic } of frameCase.toGeodetic) {
                assertConversion(frame.toGeodetic(local), geodetic, `toGeodetic(${local})`);
            }
        });
    }

    for (const solve of fixture.solves) {
        it(`solve ${solve.name}: ${solve.description}`, () => {
            const frame = GeodeticFrame.around(solve.anchors);
            assertConversion([frame.latitude, frame.longitude, frame.altitude], solve.origin, "origin");
            const local = frame.toLocal(solve.anchors);
            solve.localAnchors.forEach((anchor, i) => assertConversion(local[i], anchor, `localAnchors[${i}]`));

            const result = solverOf(solve.solver).solve(local, solve.distances);
            const length = Math.max(1, ...solve.distances);
            assertVectorClose(result.point, solve.point, 1e-4 * length, "point");
            assertVectorClose(result.standardDeviation as readonly number[], solve.standardDeviation,
                1e-3 * Math.max(...solve.standardDeviation), "standardDeviation");
            // 1e-4 L in metres is about 1e-9 L in degrees.
            const geodetic = frame.toGeodetic(result.point);
            geodetic.forEach((x, i) => assertClose(x, solve.geodetic[i], i < 2 ? 1e-9 * length : 1e-4 * length, `geodetic[${i}]`));
        });
    }

    it("uses the fixture's ellipsoid", async () => {
        const { A, B } = await import("../src/geodetic-frame.ts");
        assert.equal(A, fixture.ellipsoid.a);
        assertRelativeClose(B, fixture.ellipsoid.b, 1e-15, "b");
    });
});
