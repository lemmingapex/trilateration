/**
 * Trilateration: finds the position of a point from its measured distances to anchors at known
 * positions, in any number of dimensions, with an estimate of its uncertainty.
 *
 * ```ts
 * import { TrilaterationSolver } from "trilateration";
 *
 * const positions = [[5, -6], [13, -15], [21, -3], [12.4, -21.2]];
 * const distances = [8.06, 13.97, 23.32, 15.31];
 *
 * const result = new TrilaterationSolver().solve(positions, distances);
 * result.point;             // the estimated position
 * result.standardDeviation; // its uncertainty, per coordinate
 * ```
 *
 * @packageDocumentation
 */

export { TrilaterationError } from "./errors.ts";
export { GeodeticFrame } from "./geodetic-frame.ts";
export { TrilaterationProblem } from "./problem.ts";
export { TrilaterationResult } from "./result.ts";
export { RobustLoss, type RobustLossType } from "./robust-loss.ts";
export { TrilaterationSolver, type TrilaterationSolverOptions } from "./solver.ts";
export { TrilaterationSvg, type TrilaterationSvgOptions } from "./svg.ts";
