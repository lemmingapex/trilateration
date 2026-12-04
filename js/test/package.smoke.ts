// Checks the built package as users get it: imported by name through package.json's "exports",
// from dist/, with only the public API. Run with `npm run test:package`, which builds first.

import assert from "node:assert/strict";
import { it } from "node:test";

import * as trilateration from "trilateration";

it("exports the public API from the built package", () => {
    assert.deepEqual(Object.keys(trilateration).sort(), [
        "GeodeticFrame", "RobustLoss", "TrilaterationError", "TrilaterationProblem", "TrilaterationResult",
        "TrilaterationSolver", "TrilaterationSvg",
    ]);
});

it("solves the README example", () => {
    const result = new trilateration.TrilaterationSolver().solve([[5, -6], [13, -15], [21, -3], [12.4, -21.2]],
        [8.06, 13.97, 23.32, 15.31]);
    assert.deepEqual(result.point.map((x) => Number(x.toFixed(3))), [-0.37, -12.228]);
});

it("resolves to dist/", () => {
    assert.match(import.meta.resolve("trilateration"), /\/js\/dist\/index\.js$/);
});
