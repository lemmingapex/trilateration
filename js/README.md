# trilateration

Trilateration and multilateration for JavaScript and TypeScript: estimate an unknown position from
the measured distances to anchors at known positions, such as Bluetooth beacons, Wi-Fi access
points, UWB anchors or acoustic transponders. It works in any number of dimensions (1D, 2D, 3D, ...)
and with latitude and longitude, tolerates noisy and inconsistent measurements, can down-weight
outliers, and reports how uncertain the answer is.

![Five anchors on a coordinate grid, each with a blue circle of measured distance. The circles cross near the estimated position, marked in orange with its 95% confidence region.](https://raw.githubusercontent.com/lemmingapex/trilateration/master/docs/images/solution.png)

- **Input:** anchor positions (coordinates, or latitude and longitude), measured distances, and
  optionally the uncertainty of each distance
- **Output:** the maximum likelihood position, its residuals, covariance and confidence intervals,
  and a warning when the anchors cannot tell the position from its mirror image

This is a port of the [Java library](https://github.com/lemmingapex/trilateration) of the same name,
and gives the same results: positions agree to about 1e-12, and SVG images byte for byte. It is an
ES module with TypeScript declarations and no dependencies, and runs wherever ES2022 does: Node,
Deno, Bun and browsers. It is tested on Node 22 and 24.

## Installation

```sh
npm install trilateration
```

## Usage

```ts
import { TrilaterationSolver } from "trilateration";

const positions = [[5, -6], [13, -15], [21, -3], [12.4, -21.2]];
const distances = [8.06, 13.97, 23.32, 15.31];

const result = new TrilaterationSolver().solve(positions, distances);

result.point;                      // [-0.370, -12.228]
result.rms;                        // 0.232, in the unit of the distances
result.standardDeviation;          // [0.194, 0.315]
result.confidenceHalfWidths(0.95); // [0.836, 1.355]: x ± 0.836, y ± 1.355
```

Positions and distances can be arrays or typed arrays such as `Float64Array`. A
`TrilaterationSolver` is immutable, so create one and reuse it.

### Measurement uncertainty

By default every distance is trusted equally. If you know how noisy each measurement is, pass a
standard deviation per distance. Measurements are then weighted by `1 / sigma²`:

```ts
import { TrilaterationProblem } from "trilateration";

const problem = TrilaterationProblem.of(positions, distances)
    .withStandardDeviations([0.5, 0.5, 2.0, 0.5]); // the third anchor is less reliable

const result = solver.solve(problem);
```

For distances derived from signal strength (RSSI), the error usually grows with range. Model that
with standard deviations proportional to each distance, for example `distances.map((d) => 0.1 * d)`.

### Outliers

Least squares lets a single bad measurement pull the answer away, and ranging by radio regularly
produces them: a blocked or reflected signal reads too long. A robust loss limits their influence:

```ts
import { RobustLoss, TrilaterationSolver } from "trilateration";

const solver = new TrilaterationSolver({
    robustLoss: RobustLoss.HUBER, // or RobustLoss.CAUCHY for gross outliers
});
```

Robust fitting needs redundancy (from about `n + 2` anchors in `n` dimensions) and handles a
minority of outliers; the offending measurements show up as large `residuals`.
`RobustLoss.huber(k)` and `RobustLoss.cauchy(k)` take a different tuning constant.

### Reading the result

| Property | Meaning |
| --- | --- |
| `point` | The estimated position. |
| `residuals` | Per measurement, `distance(point, anchor) - measured distance`. |
| `rms` | Root mean square of the residuals: how well the measurements agree. |
| `covariance` | `n x n` covariance of the position, in squared distance units, or `null`. |
| `standardDeviation` | Square root of the covariance diagonal: the uncertainty of each coordinate, or `null`. |
| `confidenceHalfWidths(p)` | Per coordinate, the `±` half-width of a confidence interval with probability `p`, or `null`. |
| `ambiguous`, `alternativePoint` | A different position that fits the measurements about as well (see below). |
| `degenerateGeometry` | The anchors lie exactly on a line (2D) or plane (3D), or there are at most `n` of them. |
| `iterations`, `evaluations` | Optimizer diagnostics, totalled over all optimizer runs. |

The result and its arrays are frozen.

**Covariance and intervals.** If you supplied standard deviations, the covariance comes straight
from them. Otherwise the noise level is estimated from the residuals, which needs more measurements
than dimensions (at least 3 anchors in 2D, 4 in 3D). With few spare measurements that estimate is
itself uncertain, so `confidenceHalfWidths` uses Student-t quantiles: with 2 spare measurements a
95% interval is ±4.30 standard deviations, not ±1.96. When the noise cannot be estimated, or the
geometry leaves a direction unconstrained, these are `null`.

### Ambiguous solutions

A unique position needs at least `n + 1` anchors that do not all lie in a common hyperplane:
3 non-collinear anchors in 2D, 4 non-coplanar anchors in 3D. When the anchors are on, or close to,
a line (2D) or plane (3D), the position and its mirror image across that line or plane fit the
measurements about equally well. The solver then returns the better of the two and reports the
other:

```ts
if (result.ambiguous) {
    const other = result.alternativePoint;
    // decide with outside knowledge, e.g. the previous position
}
```

To steer the choice, give a starting point on the side you expect. On a tie, the solution the
optimizer reaches from your starting point is kept:

```ts
const problem = TrilaterationProblem.of(positions, distances).withInitialGuess(previousPosition);
```

### Latitude and longitude

Latitude and longitude are angles, not distances, so they cannot go to the solver directly.
`GeodeticFrame` converts them to metres east, north and up of an origin near the anchors, on the
WGS84 ellipsoid that GNSS receivers use, and converts the answer back:

```ts
import { GeodeticFrame, TrilaterationSolver } from "trilateration";

const anchors = [
    [40.01490, -105.26970], // latitude, longitude in degrees
    [40.01520, -105.26890],
    [40.01430, -105.26850],
    [40.01410, -105.26960],
];
const distances = [51.1, 62.2, 72.3, 73.5]; // metres

const frame = GeodeticFrame.around(anchors);
const result = new TrilaterationSolver().solve(frame.toLocal(anchors), distances);

frame.toGeodetic(result.point); // [40.014681, -105.269180]
result.standardDeviation;       // [0.40, 0.36] metres east and north
```

Add an altitude in metres, `[latitude, longitude, altitude]`, to solve in 3D. The local frame is an
exact rotation of Earth-centred coordinates, so 3D distances are preserved at any scale. In 2D, the
points are projected onto a flat plane, which changes distances by about 3 mm at 10 km and 3 m at
100 km. Use 3D when the anchors are much higher or lower than the target. `GeodeticFrame.around`
handles anchors on both sides of the 180° meridian. To choose the origin and the height of the 2D
plane yourself, use `GeodeticFrame.at(latitude, longitude, altitude)`. `toLocal` and `toGeodetic`
take one point or a list of points.

### Solver settings

```ts
const solver = new TrilaterationSolver({
    robustLoss: RobustLoss.HUBER,     // default RobustLoss.NONE (least squares)
    mirrorCheck: true,                // default true
    maxEvaluations: 400,              // per optimizer run, default 1000
    costRelativeTolerance: 1e-8,      // default 1e-10
    parameterRelativeTolerance: 1e-8, // default 1e-10
});
```

A typical run needs 5 to 15 model evaluations, and every iteration needs at least one, so
`maxEvaluations` bounds the iterations too. If the optimizer does not converge within the limit,
`solve` throws a `TrilaterationError`.

Invalid input throws when the problem is created: a `TypeError` for a value of the wrong type, such
as a string for a number or an unknown option, and a `RangeError` for a value out of range, such as
mismatched lengths or a negative or non-finite distance.

### Visualizing 2D results

`TrilaterationSvg` draws a two-dimensional result as an SVG image: the distance circles, the
anchors, the estimate with its confidence region, each measurement's residual and, when the result
is ambiguous, the alternative, on a coordinate grid with a legend. It returns a string and needs no
DOM, so it works in Node and workers as well as in browsers. It has its own light and dark colours,
and gives each anchor a tooltip with its distance and residual.

```ts
import { TrilaterationProblem, TrilaterationSolver, TrilaterationSvg } from "trilateration";

const problem = TrilaterationProblem.of(positions, distances);
const result = new TrilaterationSolver().solve(problem);

const svg = TrilaterationSvg.render(problem, result);

// Or with options:
const labelled = new TrilaterationSvg({
    width: 640,         // pixels, default 480
    confidence: 0.99,   // ellipse coverage, default 0.95
    labels: true,       // number the anchors, label the estimate
    wholeCircles: true, // fit every circle; by default large ones are cropped
    residuals: false,   // hide the residual segments (shown by default)
    legend: false,      // hide the legend (shown by default)
}).toSvg(problem, result);
```

## Differences from the Java library

The API follows the Java one, in JavaScript style:

| Java | JavaScript |
| --- | --- |
| `TrilaterationSolver.builder().robustLoss(...).build()` | `new TrilaterationSolver({ robustLoss: ... })` |
| `TrilaterationSvg.builder().width(640).build()` | `new TrilaterationSvg({ width: 640 })` |
| `result.getPoint()`, `result.isAmbiguous()` | `result.point`, `result.ambiguous` |
| `Optional.empty()` | `null` |
| `withStandardDeviations(0.5, 0.5, 2.0)` | `withStandardDeviations([0.5, 0.5, 2.0])` |
| `IllegalArgumentException` | `RangeError`, or `TypeError` for a value of the wrong type |
| `TrilaterationException` | `TrilaterationError` |
| `RobustLoss.HUBER.getTuningConstant()` | `RobustLoss.HUBER.tuningConstant`, and `type` is `"huber"` |

## How it works

Positions are solved with the
[Levenberg-Marquardt algorithm](https://en.wikipedia.org/wiki/Levenberg%E2%80%93Marquardt_algorithm),
started from a linear estimate, and checked against their mirror image when the anchors are nearly
collinear or coplanar. The Java library's
[README](https://github.com/lemmingapex/trilateration#how-it-works) explains the model, the
starting point, the mirror check, the robust losses and the uncertainty, and gives applications
such as tracking a moving target.

## License

[MIT](LICENSE). The Levenberg-Marquardt optimizer and the singular value decomposition are
translated from [Hipparchus](https://hipparchus.org/) and remain under the Apache License 2.0; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
