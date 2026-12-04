/**
 * Thrown by {@link TrilaterationSolver.solve} when the optimizer fails to converge, for example
 * because it reached the evaluation limit. Invalid input throws a `TypeError` or `RangeError`
 * instead.
 */
export class TrilaterationError extends Error {
    override readonly name = "TrilaterationError";

    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
    }
}
