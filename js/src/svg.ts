import { f2Quantile } from "./internal/distributions.ts";
import { hashCodeHex } from "./internal/java-format.ts";
import { distance } from "./internal/model.ts";
import {
    Bounds, ellipse, label, Layout, type LegendItem, marker, num, point as formatPoint, SvgWriter, value, type Viewport,
} from "./internal/svg-writer.ts";
import { requireBoolean, requireNumber, requireOptions } from "./internal/validate.ts";
import { TrilaterationProblem } from "./problem.ts";
import { TrilaterationResult } from "./result.ts";

/** Settings for a {@link TrilaterationSvg}; every one is optional. */
export interface TrilaterationSvgOptions {
    /** The image width in pixels, an integer of at least 160 (default 480). The height follows from the data. */
    readonly width?: number | undefined;

    /**
     * The probability covered by the confidence ellipse, strictly between 0 and 1 (default 0.95).
     * No ellipse is drawn when the result has no covariance.
     */
    readonly confidence?: number | undefined;

    /** Whether to draw the alternative position of an ambiguous result, as a dashed circle (default `true`). */
    readonly showAlternative?: boolean | undefined;

    /**
     * Whether to fit every distance circle completely in the image (default `false`). By default
     * the image frames the anchors and the solution, and large circles are cropped, which keeps the
     * interesting region large.
     */
    readonly wholeCircles?: boolean | undefined;

    /**
     * Whether to label the anchors with their index (from 1) and the estimated and alternative
     * positions with text (default `false`).
     */
    readonly labels?: boolean | undefined;

    /**
     * Whether to draw each measurement's residual (default `true`): a segment from where the
     * measured distance ends, along the line from the anchor, to the estimate. Its length is the
     * range error.
     */
    readonly residuals?: boolean | undefined;

    /** Whether to draw a legend below the plot (default `true`). */
    readonly legend?: boolean | undefined;
}

const ANCHOR_RADIUS = 5;
const ESTIMATE_RADIUS = 6;
const OPTIONS = ["width", "confidence", "showAlternative", "wholeCircles", "labels", "residuals", "legend"];

/**
 * Draws a two-dimensional {@link TrilaterationResult} as an SVG image: a circle of measured distance
 * around each anchor, the anchors, the estimated position with its confidence ellipse, the residual
 * of each measurement and, when the result is {@link TrilaterationResult.ambiguous ambiguous}, the
 * alternative position, on a grid with coordinates and a legend.
 *
 * ```ts
 * const problem = TrilaterationProblem.of(positions, distances);
 * const result = new TrilaterationSolver().solve(problem);
 * const svg = TrilaterationSvg.render(problem, result);
 * ```
 *
 * The SVG is self-contained, adapts its colours to light and dark mode, and has tooltips with each
 * anchor's position, distance and residual. It needs no DOM, so it works in Node and in workers as
 * well as in browsers. Output is deterministic, and the same as the Java library's for the same
 * result.
 *
 * Instances are immutable.
 */
export class TrilaterationSvg {
    /** The image width in pixels. */
    readonly width: number;
    /** The probability covered by the confidence ellipse. */
    readonly confidence: number;
    /** Whether the alternative position of an ambiguous result is drawn. */
    readonly showAlternative: boolean;
    /** Whether every distance circle fits completely in the image. */
    readonly wholeCircles: boolean;
    /** Whether anchors and positions are labelled. */
    readonly labels: boolean;
    /** Whether residuals are drawn. */
    readonly residuals: boolean;
    /** Whether a legend is drawn. */
    readonly legend: boolean;

    /**
     * Creates a renderer, with default settings unless `options` overrides them.
     *
     * @throws TypeError if an option has the wrong type or is unknown
     * @throws RangeError if a number is out of range
     */
    constructor(options?: TrilaterationSvgOptions) {
        const settings = requireOptions(options, "options", OPTIONS);
        this.width = settings.width === undefined ? 480 : requireWidth(settings.width);
        this.confidence = settings.confidence === undefined ? 0.95 : requireConfidence(settings.confidence);
        this.showAlternative = flag(settings.showAlternative, "showAlternative", true);
        this.wholeCircles = flag(settings.wholeCircles, "wholeCircles", false);
        this.labels = flag(settings.labels, "labels", false);
        this.residuals = flag(settings.residuals, "residuals", true);
        this.legend = flag(settings.legend, "legend", true);
        Object.freeze(this);
    }

    /**
     * Renders a result with default settings: 480 pixels wide, a 95% confidence ellipse, residuals,
     * a legend, and the alternative position when the result is ambiguous.
     *
     * @param problem the solved problem; must be two-dimensional
     * @param result the solver's result for `problem`
     * @returns the SVG document
     * @throws RangeError if the problem is not two-dimensional
     */
    static render(problem: TrilaterationProblem, result: TrilaterationResult): string {
        return new TrilaterationSvg().toSvg(problem, result);
    }

    /**
     * Renders a result.
     *
     * @param problem the solved problem; must be two-dimensional
     * @param result the solver's result for `problem`
     * @returns the SVG document
     * @throws TypeError if an argument is not a problem or result
     * @throws RangeError if the problem is not two-dimensional, or the result does not belong to it
     */
    toSvg(problem: TrilaterationProblem, result: TrilaterationResult): string {
        if (!(problem instanceof TrilaterationProblem)) {
            throw new TypeError("problem must be a TrilaterationProblem.");
        }
        if (!(result instanceof TrilaterationResult)) {
            throw new TypeError("result must be a TrilaterationResult.");
        }
        if (problem.dimension !== 2) {
            throw new RangeError(`Only two-dimensional problems can be drawn, but this one has ${problem.dimension} dimensions.`);
        }
        const positions = problem.positions;
        const distances = problem.distances;
        const residualValues = result.residuals;
        if (residualValues.length !== positions.length) {
            throw new RangeError(`The result has ${residualValues.length} residuals but the problem has `
                + `${positions.length} measurements.`);
        }
        const point = result.point;
        const alternative = this.showAlternative ? result.alternativePoint : null;
        const region = result.covariance === null
            ? null
            : ellipse(result.covariance, ellipseQuantile(this.confidence, result.degreesOfFreedom));

        const bounds = new Bounds().addPoint(point);
        let largest = 0;
        for (let i = 0; i < positions.length; i++) {
            bounds.add(positions[i][0], positions[i][1], this.wholeCircles ? distances[i] : 0);
            largest = Math.max(largest, distances[i]);
        }
        if (alternative !== null) {
            bounds.addPoint(alternative);
        }
        if (region !== null) {
            bounds.add(point[0], point[1], region[0]);
        }

        const percent = formatPercent(this.confidence);
        const items: LegendItem[] = [];
        if (this.legend) {
            items.push({ swatch: "anchor", text: "Anchor" });
            items.push({ swatch: "distance", text: "Measured distance" });
            if (this.residuals) {
                items.push({ swatch: "residual", text: "Residual" });
            }
            items.push({ swatch: "estimate", text: "Estimate" });
            if (region !== null) {
                items.push({ swatch: "region", text: percent + " confidence region" });
            }
            if (alternative !== null) {
                items.push({ swatch: "alternative", text: "Alternative (mirror image)" });
            }
        }

        const description = "Estimated position " + formatPoint(point) + " from " + positions.length
            + " anchors, RMS residual " + value(result.rms)
            + (alternative === null ? "" : "; ambiguous, alternative position " + formatPoint(alternative)) + ".";
        const layout = new Layout(bounds.padded(0.12, largest > 0 ? largest * 0.05 : 1), this.width, 14, items,
            "trilateration-plot-" + hashCodeHex(description));
        const view = layout.view;
        const svg = new SvgWriter(this.width, layout.height, "Trilateration result", description);
        svg.append(layout.open());

        for (let i = 0; i < positions.length; i++) {
            svg.append(`<circle class="circle" cx="${num(view.x(positions[i][0]))}" cy="${num(view.y(positions[i][1]))}" `
                + `r="${num(view.length(distances[i]))}"/>\n`);
        }
        if (region !== null) {
            svg.append(ellipseElement(view, point, region, `<title>${percent} confidence region</title>`));
        }
        if (this.residuals) {
            for (let i = 0; i < positions.length; i++) {
                svg.append(residual(view, positions[i], distances[i], point, i, residualValues[i]));
            }
        }
        for (let i = 0; i < positions.length; i++) {
            svg.append(marker(view, positions[i], ANCHOR_RADIUS, "anchor", `Anchor ${i + 1} at ${formatPoint(positions[i])}, `
                + `distance ${value(distances[i])}, residual ${value(residualValues[i])}`));
            if (this.labels) {
                svg.append(label(view, positions[i], String(i + 1), 8, -8));
            }
        }
        if (alternative !== null) {
            svg.append(marker(view, alternative, ESTIMATE_RADIUS + 1, "alternative", "Alternative position " + formatPoint(alternative)));
            if (this.labels) {
                svg.append(label(view, alternative, "alternative", 10, -10));
            }
        }
        svg.append(marker(view, point, ESTIMATE_RADIUS, "estimate", "Estimated position " + formatPoint(point)));
        if (this.labels) {
            svg.append(label(view, point, "estimate", 10, -10));
        }
        svg.append(layout.close());
        return svg.finish();
    }
}

/**
 * Squared radius of the joint 2D confidence region: the chi-square quantile with 2 degrees of
 * freedom when the noise is known, or `2 F(2, m - n)` when it is estimated from residuals.
 *
 * @internal
 */
export function ellipseQuantile(confidence: number, degreesOfFreedom: number): number {
    if (degreesOfFreedom === Infinity) {
        return -2 * Math.log(1 - confidence);
    }
    return 2 * f2Quantile(confidence, degreesOfFreedom);
}

/**
 * The residual of one measurement as a segment along the line from the anchor through the estimate,
 * from where the measured distance ends to the estimate. Empty if under a pixel.
 */
function residual(view: Viewport, anchor: readonly number[], measured: number, point: readonly number[], index: number,
                  residualValue: number): string {
    const range = distance(anchor, point);
    if (range === 0 || view.length(Math.abs(residualValue)) < 1) {
        return "";
    }
    const end = [anchor[0] + (point[0] - anchor[0]) * measured / range, anchor[1] + (point[1] - anchor[1]) * measured / range];
    return `<line class="residual" x1="${num(view.x(end[0]))}" y1="${num(view.y(end[1]))}" x2="${num(view.x(point[0]))}" `
        + `y2="${num(view.y(point[1]))}"><title>Residual of anchor ${index + 1}: ${value(residualValue)}</title></line>\n`;
}

/** Ellipse element for `[semiAxis1, semiAxis2, angle]` centred on `center`, or "" if invisibly small. */
function ellipseElement(view: Viewport, center: readonly number[], region: readonly number[], content: string): string {
    const rx = view.length(region[0]);
    const ry = view.length(region[1]);
    if (rx < 0.25 && ry < 0.25) {
        return "";
    }
    const cx = view.x(center[0]);
    const cy = view.y(center[1]);
    // Pixel y points down, so a counter-clockwise world angle is a clockwise pixel rotation.
    const degrees = -(region[2] * 57.29577951308232);
    return `<ellipse class="ellipse" cx="${num(cx)}" cy="${num(cy)}" rx="${num(rx)}" ry="${num(ry)}" `
        + `transform="rotate(${num(degrees)} ${num(cx)} ${num(cy)})">${content}</ellipse>\n`;
}

function formatPercent(confidence: number): string {
    const percent = Math.round(confidence * 1000) / 10.0;
    return String(percent) + "%";
}

function requireWidth(value: unknown): number {
    const width = requireNumber(value, "width");
    if (!Number.isInteger(width) || width < 160) {
        throw new RangeError(`width must be an integer of at least 160 pixels but was ${width}.`);
    }
    return width;
}

function requireConfidence(value: unknown): number {
    const confidence = requireNumber(value, "confidence");
    if (!(confidence > 0 && confidence < 1)) {
        throw new RangeError(`confidence must be strictly between 0 and 1 but was ${confidence}.`);
    }
    return confidence;
}

function flag(value: unknown, name: string, fallback: boolean): boolean {
    return value === undefined ? fallback : requireBoolean(value, name);
}
