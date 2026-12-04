import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { TrilaterationSvg, type TrilaterationSvgOptions } from "../src/index.ts";
import { loadFixture, problemOf, type ProblemFixture, readFixtureText, type SolverFixture, solverOf } from "./fixtures.ts";

interface SvgCase {
    name: string;
    description: string;
    problem: ProblemFixture;
    solver: SolverFixture;
    options: Required<TrilaterationSvgOptions>;
    file: string;
}

const fixture = loadFixture<{ cases: SvgCase[] }>("svg.json");

describe("svg.json", () => {
    for (const svgCase of fixture.cases) {
        it(`${svgCase.name}: ${svgCase.description}`, () => {
            const problem = problemOf(svgCase.problem);
            const result = solverOf(svgCase.solver).solve(problem);
            const svg = new TrilaterationSvg(svgCase.options).toSvg(problem, result);
            // The renderer is a line-by-line port and the solution matches the Java library's to
            // about 1e-12, so the text is identical.
            assert.equal(svg, readFixtureText(svgCase.file));
        });
    }

    it("render uses the default options", () => {
        const svgCase = fixture.cases.find((c) => c.name === "basic") as SvgCase;
        const problem = problemOf(svgCase.problem);
        const result = solverOf(svgCase.solver).solve(problem);
        assert.equal(TrilaterationSvg.render(problem, result), new TrilaterationSvg(svgCase.options).toSvg(problem, result));
    });
});
