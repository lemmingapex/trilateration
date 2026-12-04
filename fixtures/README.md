# Test fixtures

Inputs and the results this library gives for them, as JSON, for checking a port of the library
to another language. A port that reproduces these results behaves like the Java library.

The files are generated from real solver output by
[Fixtures.java](../src/fixtures/java/com/lemmingapex/trilateration/Fixtures.java). Do not edit
them by hand. After changing the library, regenerate them with JDK 19 or newer and commit the
result:

```sh
./gradlew generateFixtures
```

CI fails when the committed fixtures differ from freshly generated ones. A diff in these files
therefore shows exactly which results a change affects, and what a port has to follow.

## Files

| File | Contents |
| --- | --- |
| [solver.json](solver.json) | 88 problems with solver settings, and the result or error each gives. |
| [robust-loss.json](robust-loss.json) | The weight and cost of each robust loss at a range of scaled residuals. |
| [quantiles.json](quantiles.json) | Normal, Student-t and F quantiles, and the squared radius of the SVG confidence ellipse. |
| [geodetic.json](geodetic.json) | WGS84 to ECEF conversions, local frames in both directions, and problems solved in latitude and longitude. |
| [invalid.json](invalid.json) | Inputs that must be rejected. |
| [svg.json](svg.json) and [svg/](svg) | Problems and renderer options, and the exact SVG each gives. |

Every file has a `format` number, increased when a change would break existing readers, and a
`description`.

## Conventions

- **Inputs are exact.** Every input number is written as the shortest decimal that parses back to
  the same double, so parsing it gives exactly the value the Java library was given.
- **Results are rounded** to 12 significant digits, far finer than any tolerance below. The Java
  library gives the same results on every platform, so the files do not depend on where they
  were generated.
- Non-finite inputs, which occur only in `invalid.json` and `quantiles.json`, are written as the
  strings `"NaN"`, `"Infinity"` and `"-Infinity"`.
- `null` stands for an absent optional value: no standard deviations, no covariance, no
  alternative point.
- Distances, residuals and standard deviations are in the unit of the input distances;
  covariances in that unit squared.

## solver.json

Each case has:

- `problem`: `positions`, `distances`, and optional `standardDeviations` and `initialGuess`.
- `solver`: every setting, defaults included: `robustLoss` (`{"type": "none"}`, or `"huber"` or
  `"cauchy"` with its tuning constant `k`), `mirrorCheck`, `maxEvaluations`,
  `costRelativeTolerance` and `parameterRelativeTolerance`.
- `expected`: either `{"error": "TrilaterationException"}`, when the optimizer does not converge,
  or the result: `point`, `residuals`, `rms`, `covariance`, `standardDeviation`,
  `confidenceHalfWidths` (keyed by confidence: 0.5, 0.95 and 0.99), `ambiguous`,
  `alternativePoint`, `degenerateGeometry`, `iterations` and `evaluations`.
- `positionUnique`: whether the problem determines the position (see below).
- `trace`: intermediate values, for finding where a port goes wrong: the closed-form
  `linearEstimate`, the numerical `rank` of the anchor geometry, the weighted `centroid`, the
  `flattestDirection` of the anchors, and `runStarts`, the starting point of each optimizer run
  (the first run, then the mirror check).

The cases cover the scenarios of the Java tests and the README figures: exact and noisy
measurements in 1 to 4 dimensions, known and estimated noise, degenerate and nearly degenerate
anchors, mirror images and local minima, robust losses with outliers, evaluation limits and loose
tolerances. Another 24 are seeded random problems in 2D and 3D.

### When the position is not unique

When the anchors span fewer dimensions than the space, for example collinear anchors in 2D, the
mirror image of a solution across the anchors' line or plane fits exactly as well. With two or
more dimensions missing, every rotation about the anchors does. Which of these solutions the
solver returns depends on details such as the sign of a singular vector, so a correct port may
return a different one. These cases have `positionUnique: false`. For them, compare everything
that the symmetry preserves: the residuals, `rms`, `ambiguous`, `degenerateGeometry`, whether a
covariance exists, and the distances from `point` (and `alternativePoint`) to each anchor.
Do not compare coordinates. The `trace` values `linearEstimate` and `flattestDirection` then
depend on the same choice, and `flattestDirection` is defined only up to its sign in every case.

## Comparing results

Two correct implementations of Levenberg-Marquardt stop at slightly different points: a run stops
once the cost no longer improves by more than the tolerance, which in a shallow minimum can be a
visible distance from its bottom. Compare with tolerances, not exact values:

| Values | Suggested tolerance |
| --- | --- |
| `point`, `alternativePoint`, `residuals`, `rms` | `1e-4 × L`, where `L` is the largest of the distances and of the anchors' distances from their centroid (at least 1) |
| `covariance`, `standardDeviation`, `confidenceHalfWidths` | `1e-3`, relative to the largest entry |
| `robust-loss.json`, and the `ecef`, `frames` and `origin` values in `geodetic.json` | `1e-9`, relative to the value or to 1, whichever is larger |
| `point` and `geodetic` of the `solves` in `geodetic.json` | as for solver points: `1e-4 × L` in metres, which is about `1e-9 × L` in degrees |
| `quantiles.json` | `1e-8`, relative: the Java normal and Student-t quantiles are themselves accurate to about `1e-9`, and the F quantiles exact up to rounding |
| `ambiguous`, `degenerateGeometry`, errors, and which values are `null` | exact |

A port that follows the Java library's Levenberg-Marquardt closely can meet much tighter
tolerances. A wrong minimum, a wrong mirror image, or a wrong weighting misses these by orders of
magnitude, so the tolerances still catch real differences.

`iterations` and `evaluations` depend on the optimizer's implementation. Treat them as
information, unless the port follows the Java library's optimizer step by step. The error
messages in `invalid.json` are the Java library's. A port needs to reject the same inputs, not
with the same words.

## invalid.json

Each case names an `operation`, its `input`, and the `error`:

| Operation | Input |
| --- | --- |
| `problem` | `positions`, `distances`, optional `standardDeviations` and `initialGuess`, applied in that order |
| `solverSettings` | one solver setting |
| `robustLoss` | a loss `type` and its `k` |
| `confidenceHalfWidths` | a `problem` and the `confidence` to request for its result |
| `geodeticFrameAt` | an origin `[latitude, longitude, altitude]` |
| `geodeticFrameAround` | the points to centre a frame on |
| `geodeticToLocal` | a `frame` origin and a `point` to convert |
| `svgOptions` | one renderer option |

## svg.json

Each case gives a `problem`, the `solver` settings, the renderer `options` (all of them, defaults
included) and the `file` with the expected SVG. The renderer prints coordinates with two decimals,
so a port whose solution differs in the fourth decimal still produces the same text in all but
rare cases. Compare the text exactly, and compare numbers with a tolerance of 0.01 when it differs.
