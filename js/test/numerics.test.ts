import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { f2Quantile, normalQuantile, studentTQuantile } from "../src/internal/distributions.ts";
import { formatFixed, formatGeneral, hashCodeHex } from "../src/internal/java-format.ts";
import { ellipseQuantile } from "../src/svg.ts";
import { assertRelativeClose, loadFixture, lossOf, type LossFixture } from "./fixtures.ts";

describe("robust-loss.json", () => {
    const fixture = loadFixture<{ losses: { loss: LossFixture; values: { u: number; weight: number; cost: number }[] }[] }>(
        "robust-loss.json");
    for (const { loss, values } of fixture.losses) {
        it(`${loss.type}${loss.k === undefined ? "" : ` k=${loss.k}`}`, () => {
            const robustLoss = lossOf(loss);
            assert.equal(robustLoss.type, loss.type);
            if (loss.k !== undefined) {
                assert.equal(robustLoss.tuningConstant, loss.k);
            }
            for (const { u, weight, cost } of values) {
                assertRelativeClose(robustLoss.weight(u), weight, 1e-9, `weight(${u})`);
                assertRelativeClose(robustLoss.cost(u), cost, 1e-9, `cost(${u})`);
            }
        });
    }
});

describe("quantiles.json", () => {
    const fixture = loadFixture("quantiles.json");
    // Relative to the value itself: the quantiles span many orders of magnitude.
    const close = (actual: number, expected: number, what: string): void => {
        assert.ok(Math.abs(actual - expected) <= 1e-8 * Math.abs(expected), `${what}: expected ${expected}, got ${actual}`);
    };

    it("normal", () => {
        for (const { p, x } of fixture.normal) {
            close(normalQuantile(p), x, `normal(${p})`);
        }
    });

    it("Student t", () => {
        for (const { degreesOfFreedom, p, x } of fixture.studentT) {
            close(studentTQuantile(p, degreesOfFreedom), x, `t(${p}, ${degreesOfFreedom})`);
        }
    });

    it("F with 2 numerator degrees of freedom", () => {
        for (const { numeratorDegreesOfFreedom, denominatorDegreesOfFreedom, p, x } of fixture.f) {
            assert.equal(numeratorDegreesOfFreedom, 2);
            close(f2Quantile(p, denominatorDegreesOfFreedom), x, `F(${p}, 2, ${denominatorDegreesOfFreedom})`);
        }
    });

    it("SVG confidence ellipse", () => {
        for (const { degreesOfFreedom, confidence, squaredRadius } of fixture.svgEllipse) {
            close(ellipseQuantile(confidence, degreesOfFreedom), squaredRadius, `ellipse(${confidence}, ${degreesOfFreedom})`);
        }
    });

    it("are symmetric and exact where closed forms exist", () => {
        for (const p of [0.5000001, 0.6, 0.975, 0.999999, 1 - 1e-12]) {
            // 1 - p is exact for p in [0.5, 1].
            assert.equal(normalQuantile(1 - p), -normalQuantile(p));
        }
        for (const p of [1e-12, 0.01, 0.3, 0.4999, 0.6, 0.975, 0.999999]) {
            // Cauchy (1 degree of freedom) and 2 degrees of freedom.
            const cauchy = p < 0.25 ? -1 / Math.tan(Math.PI * p) : p > 0.75 ? 1 / Math.tan(Math.PI * (1 - p)) : Math.tan(Math.PI * (p - 0.5));
            assertRelativeClose(studentTQuantile(p, 1), cauchy, 1e-12, `t(${p}, 1)`);
            assertRelativeClose(studentTQuantile(p, 2), (2 * p - 1) / Math.sqrt(2 * p * (1 - p)), 1e-12, `t(${p}, 2)`);
        }
        assert.equal(studentTQuantile(0.5, 3), 0);
        assert.equal(studentTQuantile(0.975, Infinity), normalQuantile(0.975));
    });

    it("handle heavy tails", () => {
        // With 0.05 degrees of freedom the 99.95% quantile is about 1.1e59.
        const x = studentTQuantile(0.9995, 0.05);
        assert.ok(x > 1e58 && x < 1e60, String(x));
        // And slightly less extreme probabilities give slightly smaller quantiles.
        assert.ok(studentTQuantile(0.999, 0.05) < x);
        assert.equal(studentTQuantile(1 - 1e-16, 0.001), Infinity);
    });
});

describe("Java number formatting", () => {
    // Expected values from Java's String.format(Locale.ROOT, ...) on JDK 27.
    const cases: [number, string, string, string, string][] = [
        // value, %.2f, %.4g, %.0f, %.1f
        [1.005, "1.01", "1.005", "1", "1.0"],
        [0.125, "0.13", "0.1250", "0", "0.1"],
        [2.675, "2.68", "2.675", "3", "2.7"],
        [0.005, "0.01", "0.005000", "0", "0.0"],
        [-0.001, "-0.00", "-0.001000", "-0", "-0.0"],
        [-0, "-0.00", "-0.000", "-0", "-0.0"],
        [0, "0.00", "0.000", "0", "0.0"],
        [9.995, "10.00", "9.995", "10", "10.0"],
        [99.995, "100.00", "100.0", "100", "100.0"],
        [1e-5, "0.00", "1.000e-05", "0", "0.0"],
        [123456, "123456.00", "1.235e+05", "123456", "123456.0"],
        [0.00012345, "0.00", "0.0001235", "0", "0.0"],
        [1234.5, "1234.50", "1235", "1235", "1234.5"],
        [12345.5, "12345.50", "1.235e+04", "12346", "12345.5"],
        [1.23456789e10, "12345678900.00", "1.235e+10", "12345678900", "12345678900.0"],
        [-2.5e-7, "-0.00", "-2.500e-07", "-0", "-0.0"],
        [0.00099995, "0.00", "0.001000", "0", "0.0"],
        [9999.5, "9999.50", "1.000e+04", "10000", "9999.5"],
        [99999.5, "99999.50", "1.000e+05", "100000", "99999.5"],
        [1e-4, "0.00", "0.0001000", "0", "0.0"],
        [0.000099995, "0.00", "0.0001000", "0", "0.0"],
    ];
    for (const [value, f2, g4, f0, f1] of cases) {
        it(String(value), () => {
            assert.equal(formatFixed(value, 2), f2, "%.2f");
            assert.equal(formatGeneral(value, 4), g4, "%.4g");
            assert.equal(formatFixed(value, 0), f0, "%.0f");
            assert.equal(formatFixed(value, 1), f1, "%.1f");
        });
    }

    it("String.hashCode", () => {
        // Java: "".hashCode() == 0, "hello".hashCode() == 99162322, "Estimated position".hashCode() == 810956973,
        // and Integer.toHexString shows negative hash codes as unsigned.
        assert.equal(hashCodeHex(""), "0");
        assert.equal(hashCodeHex("hello"), (99162322).toString(16));
        assert.equal(hashCodeHex("Estimated position"), (810956973).toString(16));
    });
});
