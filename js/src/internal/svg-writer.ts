import { formatFixed, formatGeneral } from "./java-format.ts";

/**
 * Minimal SVG building blocks for {@link TrilaterationSvg}: a card-style plot layout with
 * gridlines, ticks and a legend, a world-to-pixel viewport, number formatting, and a stylesheet
 * with light and dark colours. Output is deterministic and matches the Java library's.
 *
 * Colours have fixed roles: blue for measured distances, orange for estimates and their confidence
 * region, aqua for optimizer paths; text uses neutral ink. The three hues pass
 * colour-vision-deficiency and contrast checks on both surfaces as a set.
 */

export const FONT = "system-ui,-apple-system,'Segoe UI',sans-serif";

/** Colours as CSS custom properties, with separately chosen values for dark mode. */
export const STYLE = ""
    + "svg{--surface:#fcfcfb;--ink:#0b0b0b;--ink2:#52514e;--muted:#898781;--grid:#e1e0d9;--ring:rgba(11,11,11,.10);"
    + "--distance:#2a78d6;--estimate:#eb6834;--path:#1baf7a}"
    + "@media (prefers-color-scheme:dark){svg{--surface:#1a1a19;--ink:#f0efec;--ink2:#c3c2b7;--muted:#898781;"
    + "--grid:#2c2c2a;--ring:rgba(255,255,255,.10);--distance:#3987e5;--estimate:#d95926;--path:#199e70}}"
    + ".card{fill:var(--surface);stroke:var(--ring)}"
    + ".grid{stroke:var(--grid);stroke-width:1}"
    + ".tick{font:11px " + FONT + ";fill:var(--muted);font-variant-numeric:tabular-nums}"
    + ".circle{fill:var(--distance);fill-opacity:.05;stroke:var(--distance);stroke-width:1.5}"
    + ".outlier{stroke-dasharray:6 4}"
    + ".open{fill:none}"
    + ".anchor{fill:var(--ink);stroke:var(--surface);stroke-width:2}"
    + ".estimate{fill:var(--estimate);stroke:var(--surface);stroke-width:2}"
    + ".ellipse{fill:var(--estimate);fill-opacity:.14;stroke:var(--estimate);stroke-width:2}"
    + ".alternative{fill:var(--surface);fill-opacity:.6;stroke:var(--estimate);stroke-width:2;stroke-dasharray:3 2.5}"
    + ".residual{stroke:var(--ink2);stroke-width:2;stroke-linecap:round}"
    + ".path{fill:none;stroke:var(--path);stroke-width:2;stroke-linecap:round}"
    + ".start{fill:var(--surface);stroke:var(--path);stroke-width:2}"
    + ".step{fill:var(--path);stroke:var(--surface);stroke-width:2}"
    + ".axis{stroke:var(--muted);stroke-width:1.5;stroke-dasharray:6 5}"
    + ".truth{fill:none;stroke:var(--ink);stroke-width:2;stroke-linecap:round}"
    + ".route{fill:none;stroke:var(--muted);stroke-width:1.5;stroke-dasharray:5 4}"
    + ".fix{fill:none;stroke:var(--ink2);stroke-width:1.5}"
    + ".track{fill:none;stroke:var(--estimate);stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round}"
    + ".hit{fill:transparent}"
    + ".caption{font:600 15px " + FONT + ";fill:var(--ink)}"
    + ".label,.legend{font:12px " + FONT + ";fill:var(--ink2)}";

export class SvgWriter {
    #out: string;

    constructor(width: number, height: number, title: string, description: string) {
        this.#out = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">\n`
            + `<title>${escape(title)}</title>\n`
            + `<desc>${escape(description)}</desc>\n`
            + `<style>${STYLE}</style>\n`;
    }

    append(svg: string): this {
        this.#out += svg;
        return this;
    }

    finish(): string {
        return this.#out + "</svg>\n";
    }
}

/** Formats a pixel coordinate with two decimals, without negative zero. */
export function num(value: number): string {
    const s = formatFixed(value, 2);
    return s === "-0.00" ? "0.00" : s;
}

/** Formats a data value for titles and descriptions. */
export function value(x: number): string {
    return formatGeneral(x + 0.0, 4); // + 0.0 turns -0 into 0
}

export function point(p: ArrayLike<number>): string {
    return "(" + value(p[0]) + ", " + value(p[1]) + ")";
}

export function escape(text: string): string {
    return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
}

/** A dot at a world point, with a larger invisible hit target and a tooltip. */
export function marker(view: Viewport, at: ArrayLike<number>, radius: number, cssClass: string, tooltip: string): string {
    const x = num(view.x(at[0]));
    const y = num(view.y(at[1]));
    return `<g><title>${escape(tooltip)}</title><circle class="hit" cx="${x}" cy="${y}" r="${num(Math.max(10, radius + 5))}"/>`
        + `<circle class="${cssClass}" cx="${x}" cy="${y}" r="${num(radius)}"/></g>\n`;
}

/** A text label offset by (`dx`, `dy`) pixels from a world point. */
export function label(view: Viewport, at: ArrayLike<number>, text: string, dx: number, dy: number): string {
    return `<text class="label" x="${num(view.x(at[0]) + dx)}" y="${num(view.y(at[1]) + dy)}">${escape(text)}</text>\n`;
}

/** Maps world coordinates (y up) to pixels (y down) with equal scale on both axes. */
export class Viewport {
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly scale: number;
    readonly left: number;
    readonly top: number;

    /**
     * @param bounds `[minX, maxX, minY, maxY]` of the region to show; widened so the shorter side is
     *     at least half the longer one
     * @param left pixel x of the plot area's left edge
     * @param top pixel y of the plot area's top edge
     * @param plotWidth plot area width in pixels
     */
    constructor(bounds: readonly number[], left: number, top: number, plotWidth: number) {
        const spanX = bounds[1] - bounds[0];
        const spanY = bounds[3] - bounds[2];
        const span = Math.max(Math.max(spanX, spanY), 1e-12);
        const padX = Math.max(0, span / 2 - spanX) / 2;
        const padY = Math.max(0, span / 2 - spanY) / 2;
        this.minX = bounds[0] - padX;
        this.maxX = bounds[1] + padX;
        this.minY = bounds[2] - padY;
        this.maxY = bounds[3] + padY;
        this.left = left;
        this.top = top;
        this.scale = plotWidth / (this.maxX - this.minX);
    }

    plotWidth(): number {
        return (this.maxX - this.minX) * this.scale;
    }

    plotHeight(): number {
        return (this.maxY - this.minY) * this.scale;
    }

    x(worldX: number): number {
        return this.left + (worldX - this.minX) * this.scale;
    }

    y(worldY: number): number {
        return this.top + (this.maxY - worldY) * this.scale;
    }

    length(worldLength: number): number {
        return worldLength * this.scale;
    }
}

/** Growable `[minX, maxX, minY, maxY]` bounding box. */
export class Bounds {
    readonly #box = [Infinity, -Infinity, Infinity, -Infinity];

    add(x: number, y: number, radius: number): this {
        this.#box[0] = Math.min(this.#box[0], x - radius);
        this.#box[1] = Math.max(this.#box[1], x + radius);
        this.#box[2] = Math.min(this.#box[2], y - radius);
        this.#box[3] = Math.max(this.#box[3], y + radius);
        return this;
    }

    addPoint(p: ArrayLike<number>): this {
        return this.add(p[0], p[1], 0);
    }

    /** The box grown by `fraction` of its larger side on every side (at least `minimum`). */
    padded(fraction: number, minimum: number): number[] {
        const box = this.#box;
        const span = Math.max(box[1] - box[0], box[3] - box[2]);
        const pad = Math.max(span * fraction, minimum);
        return [box[0] - pad, box[1] + pad, box[2] - pad, box[3] + pad];
    }
}

/** Kinds of legend entry; each draws its own swatch. */
export type Swatch = "anchor" | "distance" | "estimate" | "region" | "alternative" | "residual";

/** One legend entry. */
export interface LegendItem {
    readonly swatch: Swatch;
    readonly text: string;
}

/** The gridlines of one axis: their positions in world coordinates and their tick labels. */
interface Ticks {
    readonly at: number[];
    readonly labels: string[];
}

const OUTER = 14;
const TICK_GAP = 6;
const TICK_HEIGHT = 16;
const LEGEND_ROW = 20;
const SWATCH = 18;

/**
 * A card with a plot area, gridlines and tick labels on the left and bottom, and a legend that
 * flows below. The plot area is clipped, so large circles never cover the ticks or legend.
 */
export class Layout {
    readonly width: number;
    readonly height: number;
    readonly view: Viewport;
    readonly #clipId: string;
    readonly #legend: readonly LegendItem[];
    readonly #legendTop: number;
    readonly #xTicks: Ticks;
    readonly #yTicks: Ticks;

    /**
     * @param bounds world region to show
     * @param width image width in pixels
     * @param top pixels above the plot area (room for a caption)
     * @param legend legend entries, in order
     * @param clipId document-unique id for the plot clip path
     */
    constructor(bounds: readonly number[], width: number, top: number, legend: readonly LegendItem[], clipId: string) {
        this.width = width;
        this.#legend = legend;
        this.#clipId = clipId;

        // Two passes: tick labels decide the left inset, which changes the scale slightly.
        const trial = new Viewport(bounds, 48, top, width - 48 - OUTER);
        let labelWidth = 0;
        for (const tickLabel of niceTicks(trial, trial.minY, trial.maxY).labels) {
            labelWidth = Math.max(labelWidth, textWidth(tickLabel, 6.6));
        }
        const left = OUTER + labelWidth + TICK_GAP;
        this.view = new Viewport(bounds, left, top, width - left - OUTER);
        this.#xTicks = niceTicks(this.view, this.view.minX, this.view.maxX);
        this.#yTicks = niceTicks(this.view, this.view.minY, this.view.maxY);
        this.#legendTop = top + this.view.plotHeight() + TICK_GAP + TICK_HEIGHT + 6;
        const rows = legendRows(legend, left, width - OUTER).length;
        this.height = Math.ceil(this.#legendTop + rows * LEGEND_ROW + (rows > 0 ? 6 : 0) + OUTER - 6);
    }

    /** Card, gridlines, ticks and the opening of the clipped plot group. */
    open(): string {
        return this.#frame() + `<g clip-path="url(#${this.#clipId})">\n`;
    }

    /** Card, gridlines and ticks. */
    #frame(): string {
        const view = this.view;
        const left = view.left;
        const top = view.top;
        const right = left + view.plotWidth();
        const bottom = top + view.plotHeight();
        let s = `<defs><clipPath id="${this.#clipId}"><rect x="${num(left)}" y="${num(top)}" width="${num(right - left)}" `
            + `height="${num(bottom - top)}"/></clipPath></defs>\n`;
        s += `<rect class="card" x="0.5" y="0.5" width="${this.width - 1}" height="${this.height - 1}" rx="10"/>\n<g class="grid">`;
        for (const t of this.#xTicks.at) {
            const x = num(view.x(t));
            s += `<line x1="${x}" y1="${num(top)}" x2="${x}" y2="${num(bottom)}"/>`;
        }
        for (const t of this.#yTicks.at) {
            const y = num(view.y(t));
            s += `<line x1="${num(left)}" y1="${y}" x2="${num(right)}" y2="${y}"/>`;
        }
        s += "</g>\n<g class=\"tick\">";
        for (let i = 0; i < this.#xTicks.at.length; i++) {
            s += `<text x="${num(view.x(this.#xTicks.at[i]))}" y="${num(bottom + TICK_GAP + 11)}" text-anchor="middle">`
                + `${escape(this.#xTicks.labels[i])}</text>`;
        }
        for (let i = 0; i < this.#yTicks.at.length; i++) {
            s += `<text x="${num(left - TICK_GAP)}" y="${num(view.y(this.#yTicks.at[i]) + 4)}" text-anchor="end">`
                + `${escape(this.#yTicks.labels[i])}</text>`;
        }
        return s + "</g>\n";
    }

    /** Closes the plot group and draws the legend. */
    close(): string {
        let s = "</g>\n";
        if (this.#legend.length === 0) {
            return s;
        }
        s += "<g class=\"legend-items\">";
        const rows = legendRows(this.#legend, this.view.left, this.width - OUTER);
        let index = 0;
        for (let r = 0; r < rows.length; r++) {
            const cy = this.#legendTop + r * LEGEND_ROW + LEGEND_ROW / 2;
            for (const x of rows[r]) {
                const item = this.#legend[index++];
                s += swatch(item.swatch, x + SWATCH / 2, cy);
                s += `<text class="legend" x="${num(x + SWATCH + 6)}" y="${num(cy + 4)}">${escape(item.text)}</text>`;
            }
        }
        return s + "</g>\n";
    }
}

/** Flows legend entries into rows; each row lists the x of its entries. */
function legendRows(legend: readonly LegendItem[], left: number, right: number): number[][] {
    const rows: number[][] = [];
    let row: number[] = [];
    let x = left;
    for (const item of legend) {
        const w = SWATCH + 6 + textWidth(item.text, 6.9);
        if (row.length > 0 && x + w > right) {
            rows.push(row);
            row = [];
            x = left;
        }
        row.push(x);
        x += w + 18;
    }
    if (row.length > 0) {
        rows.push(row);
    }
    return rows;
}

function swatch(kind: Swatch, cx: number, cy: number): string {
    const x = num(cx);
    const y = num(cy);
    switch (kind) {
        case "anchor":
            return `<circle class="anchor" cx="${x}" cy="${y}" r="5"/>`;
        case "distance":
            return `<circle class="circle" cx="${x}" cy="${y}" r="7"/>`;
        case "estimate":
            return `<circle class="estimate" cx="${x}" cy="${y}" r="6"/>`;
        case "alternative":
            return `<circle class="alternative" cx="${x}" cy="${y}" r="6"/>`;
        case "region":
            return `<ellipse class="ellipse" cx="${x}" cy="${y}" rx="8.5" ry="6"/>`;
        case "residual":
            return `<line class="residual" x1="${num(cx - 7)}" y1="${y}" x2="${num(cx + 7)}" y2="${y}"/>`;
    }
}

/** Evenly spaced round numbers, with the same step on both axes so grid cells are square. */
function niceTicks(view: Viewport, min: number, max: number): Ticks {
    const step = niceStep(view);
    const places = decimals(step);
    const first = Math.ceil(min / step);
    const last = Math.floor(max / step);
    const at: number[] = [];
    for (let i = 0; i < Math.max(0, last - first + 1); i++) {
        at.push((first + i) * step);
    }
    return { at, labels: at.map((t) => formatFixed(t + 0.0, places)) };
}

function niceStep(view: Viewport): number {
    const span = Math.max(view.maxX - view.minX, view.maxY - view.minY);
    const raw = span / 6;
    const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
    const normalized = raw / magnitude;
    const nice = normalized < 1.5 ? 1 : normalized < 3.5 ? 2 : normalized < 7.5 ? 5 : 10;
    return nice * magnitude;
}

function decimals(step: number): number {
    return Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
}

/** A conservative width estimate for system sans text. */
function textWidth(text: string, perCharacter: number): number {
    return text.length * perCharacter;
}

/**
 * Error ellipse of a 2x2 covariance: semi-axes and the rotation of the first axis.
 *
 * @param covariance 2x2 covariance matrix
 * @param quantile squared Mahalanobis radius of the region
 * @returns `[semiAxis1, semiAxis2, angleRadians]`
 */
export function ellipse(covariance: readonly (readonly number[])[], quantile: number): number[] {
    const a = covariance[0][0];
    const b = covariance[0][1];
    const c = covariance[1][1];
    const mean = (a + c) / 2;
    const radius = Math.sqrt((a - c) * (a - c) / 4 + b * b);
    const major = Math.max(0, mean + radius);
    const minor = Math.max(0, mean - radius);
    const angle = 0.5 * Math.atan2(2 * b, a - c);
    return [Math.sqrt(quantile * major), Math.sqrt(quantile * minor), angle];
}
