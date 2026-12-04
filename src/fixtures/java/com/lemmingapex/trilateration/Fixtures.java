package com.lemmingapex.trilateration;

import static com.lemmingapex.trilateration.Json.exact;
import static com.lemmingapex.trilateration.Json.object;
import static com.lemmingapex.trilateration.Json.rounded;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.stream.Stream;

import org.hipparchus.distribution.continuous.NormalDistribution;
import org.hipparchus.distribution.continuous.TDistribution;

/**
 * Generates language-neutral test fixtures: JSON files of inputs together with the results this
 * library gives for them, for checking ports of the library to other languages. Run with
 * {@code ./gradlew generateFixtures}; {@code fixtures/README.md} describes the files.
 *
 * <p>Every input is fixed or drawn from a seeded generator, so the output is reproducible:
 * rerunning without code changes leaves the files unchanged, and CI checks that they are up to
 * date.
 */
public final class Fixtures {

    /** Version of the file format; increase it when a change would break existing readers. */
    static final int FORMAT = 1;

    /** Coverage probabilities for which each solver case reports confidence half-widths. */
    private static final double[] CONFIDENCES = {0.5, 0.95, 0.99};

    private Fixtures() {
    }

    /**
     * @param args the output directory
     * @throws IOException if a file cannot be written
     */
    public static void main(String[] args) throws IOException {
        if (Runtime.version().feature() < 19) {
            throw new IllegalStateException("Generate the fixtures with JDK 19 or newer: older JDKs print some doubles "
                    + "with more digits than needed, which would change the files.");
        }
        Path out = Path.of(args.length > 0 ? args[0] : "fixtures");
        Path svgDirectory = out.resolve("svg");
        Files.createDirectories(svgDirectory);
        try (Stream<Path> files = Files.list(svgDirectory)) {
            for (Path file : (Iterable<Path>) files::iterator) {
                if (file.getFileName().toString().endsWith(".svg")) {
                    Files.delete(file);
                }
            }
        }

        List<Object> solverCases = new ArrayList<>();
        solverCases.addAll(handPickedSolverCases());
        solverCases.addAll(randomSolverCases());
        write(out.resolve("solver.json"), document(
                "Solver cases: a problem and solver settings, and the result, or the error, they give.",
                "cases", solverCases));
        write(out.resolve("robust-loss.json"), document(
                "The weight psi(u) / u and the cost 2 rho(u) of each robust loss at scaled residuals u.",
                "losses", robustLossCases()));
        write(out.resolve("quantiles.json"), quantiles());
        write(out.resolve("geodetic.json"), geodetic());
        write(out.resolve("invalid.json"), document(
                "Inputs that must be rejected. The messages are the Java library's, for reference only.",
                "cases", invalidCases()));
        write(out.resolve("svg.json"), document(
                "SVG renderings of 2D results. Each SVG file is the exact output for the case.",
                "cases", svgCases(svgDirectory)));
        System.out.println("Wrote " + solverCases.size() + " solver cases and the other fixtures to " + out.toAbsolutePath());
    }

    private static Map<String, Object> document(String description, String key, List<Object> entries) {
        Map<String, Object> document = header(description);
        document.put(key, entries);
        return document;
    }

    private static Map<String, Object> header(String description) {
        Map<String, Object> document = object();
        document.put("format", FORMAT);
        document.put("description", description);
        return document;
    }

    private static void write(Path file, Object document) throws IOException {
        Files.writeString(file, Json.write(document), StandardCharsets.UTF_8);
    }

    // ---------------------------------------------------------------------------------------------
    // Solver cases

    /** A robust loss, described by data so it can be written out. */
    private record Loss(String type, double k) {

        static final Loss NONE = new Loss("none", Double.POSITIVE_INFINITY);
        static final Loss HUBER = new Loss("huber", RobustLoss.HUBER.getTuningConstant());
        static final Loss CAUCHY = new Loss("cauchy", RobustLoss.CAUCHY.getTuningConstant());

        RobustLoss robustLoss() {
            return switch (type) {
                case "huber" -> RobustLoss.huber(k);
                case "cauchy" -> RobustLoss.cauchy(k);
                default -> RobustLoss.NONE;
            };
        }

        Map<String, Object> json() {
            Map<String, Object> json = object();
            json.put("type", type);
            if (!type.equals("none")) {
                json.put("k", new Json.Exact(k));
            }
            return json;
        }
    }

    /** Solver settings, described by data so they can be written out. */
    private record Settings(Loss loss, boolean mirrorCheck, int maxEvaluations,
                            double costRelativeTolerance, double parameterRelativeTolerance) {

        /** The defaults of {@link TrilaterationSolver.Builder}. */
        static final Settings DEFAULT = new Settings(Loss.NONE, true, TrilaterationSolver.DEFAULT_MAX_EVALUATIONS, 1e-10, 1e-10);

        Settings loss(Loss value) {
            return new Settings(value, mirrorCheck, maxEvaluations, costRelativeTolerance, parameterRelativeTolerance);
        }

        Settings mirrorCheck(boolean value) {
            return new Settings(loss, value, maxEvaluations, costRelativeTolerance, parameterRelativeTolerance);
        }

        Settings maxEvaluations(int value) {
            return new Settings(loss, mirrorCheck, value, costRelativeTolerance, parameterRelativeTolerance);
        }

        Settings tolerances(double cost, double parameter) {
            return new Settings(loss, mirrorCheck, maxEvaluations, cost, parameter);
        }

        TrilaterationSolver build() {
            return TrilaterationSolver.builder()
                    .robustLoss(loss.robustLoss())
                    .mirrorCheck(mirrorCheck)
                    .maxEvaluations(maxEvaluations)
                    .costRelativeTolerance(costRelativeTolerance)
                    .parameterRelativeTolerance(parameterRelativeTolerance)
                    .build();
        }

        Map<String, Object> json() {
            Map<String, Object> json = object();
            json.put("robustLoss", loss.json());
            json.put("mirrorCheck", mirrorCheck);
            json.put("maxEvaluations", maxEvaluations);
            json.put("costRelativeTolerance", new Json.Exact(costRelativeTolerance));
            json.put("parameterRelativeTolerance", new Json.Exact(parameterRelativeTolerance));
            return json;
        }
    }

    private static TrilaterationProblem problem(double[][] positions, double[] distances) {
        return TrilaterationProblem.of(positions, distances);
    }

    private static Map<String, Object> solverCase(String name, String description, TrilaterationProblem problem) {
        return solverCase(name, description, problem, Settings.DEFAULT);
    }

    private static Map<String, Object> solverCase(String name, String description, TrilaterationProblem problem,
                                                  Settings settings) {
        Map<String, Object> json = object();
        json.put("name", name);
        json.put("description", description);
        json.put("problem", problemJson(problem));
        json.put("solver", settings.json());

        SolverTrace trace = new SolverTrace();
        TrilaterationResult result = null;
        try {
            result = settings.build().solve(problem, trace);
        } catch (TrilaterationException e) {
            // Recorded as the expected outcome below.
        }
        LinearEstimator.Estimate estimate = LinearEstimator.estimate(problem.positions(), problem.distances(), weights(problem));

        if (result == null) {
            Map<String, Object> error = object();
            error.put("error", "TrilaterationException");
            json.put("expected", error);
        } else {
            json.put("positionUnique", positionUnique(problem, result, estimate));
            json.put("expected", resultJson(result));
        }

        Map<String, Object> traceJson = object();
        traceJson.put("linearEstimate", rounded(estimate.point()));
        traceJson.put("rank", estimate.rank());
        traceJson.put("centroid", rounded(estimate.centroid()));
        traceJson.put("flattestDirection", rounded(estimate.flattestDirection()));
        List<Object> starts = new ArrayList<>();
        for (List<double[]> run : trace.runs) {
            starts.add(rounded(run.get(0)));
        }
        traceJson.put("runStarts", starts);
        json.put("trace", traceJson);
        return json;
    }

    private static Map<String, Object> problemJson(TrilaterationProblem problem) {
        Map<String, Object> json = object();
        json.put("positions", exact(problem.positions()));
        json.put("distances", exact(problem.distances()));
        json.put("standardDeviations", problem.standardDeviations() == null ? null : exact(problem.standardDeviations()));
        json.put("initialGuess", problem.initialGuess() == null ? null : exact(problem.initialGuess()));
        return json;
    }

    private static Map<String, Object> resultJson(TrilaterationResult result) {
        Map<String, Object> json = object();
        json.put("point", rounded(result.getPoint()));
        json.put("residuals", rounded(result.getResiduals()));
        json.put("rms", result.getRms());
        json.put("covariance", result.getCovariance().map(Json::rounded).orElse(null));
        json.put("standardDeviation", result.getStandardDeviation().map(Json::rounded).orElse(null));
        if (result.getCovariance().isPresent()) {
            Map<String, Object> halfWidths = object();
            for (double confidence : CONFIDENCES) {
                halfWidths.put(String.valueOf(confidence), rounded(result.getConfidenceHalfWidths(confidence).orElseThrow()));
            }
            json.put("confidenceHalfWidths", halfWidths);
        } else {
            json.put("confidenceHalfWidths", null);
        }
        json.put("ambiguous", result.isAmbiguous());
        json.put("alternativePoint", result.getAlternativePoint().map(Json::rounded).orElse(null));
        json.put("degenerateGeometry", result.isDegenerateGeometry());
        json.put("iterations", result.getIterations());
        json.put("evaluations", result.getEvaluations());
        return json;
    }

    private static double[] weights(TrilaterationProblem problem) {
        double[] sigmas = problem.standardDeviations();
        double[] weights = new double[problem.getMeasurementCount()];
        for (int i = 0; i < weights.length; i++) {
            weights[i] = sigmas == null ? 1.0 : 1.0 / (sigmas[i] * sigmas[i]);
        }
        return weights;
    }

    /**
     * Whether the problem determines the position, so that a port must find the same point. When
     * the anchors span fewer dimensions than the space, every reflection (and for two or more
     * missing dimensions, every rotation) about their affine hull of a solution is a solution too.
     * Which one the solver returns then depends on implementation details such as the sign of a
     * singular vector, unless the solution lies on the hull, or an initial guess picks a side of a
     * hull that is missing only one dimension.
     */
    private static boolean positionUnique(TrilaterationProblem problem, TrilaterationResult result,
                                          LinearEstimator.Estimate estimate) {
        int n = problem.getDimension();
        if (estimate.rank() == n) {
            return true;
        }
        double length = 0;
        for (int i = 0; i < problem.getMeasurementCount(); i++) {
            length = Math.max(length, TrilaterationFunction.distance(problem.positions()[i], estimate.centroid()));
            length = Math.max(length, problem.distances()[i]);
        }
        if (distanceFromHull(problem.positions(), result.getPoint()) <= 1e-6 * Math.max(length, 1.0)) {
            return true;
        }
        return problem.initialGuess() != null && estimate.rank() == n - 1;
    }

    /** Distance from {@code point} to the affine hull of {@code anchors}, by Gram-Schmidt. */
    private static double distanceFromHull(double[][] anchors, double[] point) {
        int n = point.length;
        List<double[]> basis = new ArrayList<>();
        double scale = 0;
        for (double[] anchor : anchors) {
            scale = Math.max(scale, TrilaterationFunction.distance(anchor, anchors[0]));
        }
        for (double[] anchor : anchors) {
            double[] v = new double[n];
            for (int j = 0; j < n; j++) {
                v[j] = anchor[j] - anchors[0][j];
            }
            removeProjections(v, basis);
            double norm = norm(v);
            if (norm > 1e-9 * scale && norm > 0) {
                for (int j = 0; j < n; j++) {
                    v[j] /= norm;
                }
                basis.add(v);
            }
        }
        double[] offset = new double[n];
        for (int j = 0; j < n; j++) {
            offset[j] = point[j] - anchors[0][j];
        }
        removeProjections(offset, basis);
        return norm(offset);
    }

    private static void removeProjections(double[] v, List<double[]> orthonormalBasis) {
        for (double[] b : orthonormalBasis) {
            double dot = 0;
            for (int j = 0; j < v.length; j++) {
                dot += v[j] * b[j];
            }
            for (int j = 0; j < v.length; j++) {
                v[j] -= dot * b[j];
            }
        }
    }

    private static double norm(double[] v) {
        double sum = 0;
        for (double x : v) {
            sum += x * x;
        }
        return Math.sqrt(sum);
    }

    /** Distances from {@code point} to each position: noise-free measurements. */
    private static double[] exactDistances(double[][] positions, double[] point) {
        double[] distances = new double[positions.length];
        for (int i = 0; i < positions.length; i++) {
            distances[i] = TrilaterationFunction.distance(positions[i], point);
        }
        return distances;
    }

    /** Adds Gaussian noise to each distance, keeping it non-negative. */
    private static double[] noisy(Random random, double[] distances, double sigma) {
        double[] noisy = distances.clone();
        for (int i = 0; i < noisy.length; i++) {
            noisy[i] = Math.max(0, noisy[i] + sigma * random.nextGaussian());
        }
        return noisy;
    }

    /** Distances from {@code truth} to each anchor plus a fixed error, rounded to 0.1, as in the README figures. */
    private static double[] measure(double[][] anchors, double[] truth, double[] errors) {
        double[] distances = new double[anchors.length];
        for (int i = 0; i < anchors.length; i++) {
            distances[i] = Math.round((TrilaterationFunction.distance(anchors[i], truth) + errors[i]) * 10) / 10.0;
        }
        return distances;
    }

    private static double round(double value, int decimals) {
        double scale = Math.pow(10, decimals);
        return Math.round(value * scale) / scale;
    }

    private static double[] randomPoint(Random random, int dimension, double low, double high) {
        double[] point = new double[dimension];
        for (int j = 0; j < dimension; j++) {
            point[j] = low + (high - low) * random.nextDouble();
        }
        return point;
    }

    private static double cost(TrilaterationResult result) {
        double sum = 0;
        for (double r : result.getResiduals()) {
            sum += r * r;
        }
        return sum;
    }

    private static List<Object> handPickedSolverCases() {
        List<Object> cases = new ArrayList<>();
        double sqrt2 = Math.sqrt(2);

        // Known solutions, from TrilaterationSolverTest.
        cases.add(solverCase("1d-exact", "Three anchors on a line in 1D, exact distances.",
                problem(new double[][] {{1}, {2}, {3}}, new double[] {1.1, 0.1, 0.9})));
        cases.add(solverCase("1d-exact-large-coordinates", "The 1D case scaled by 1000.",
                problem(new double[][] {{1000}, {2000}, {3000}}, new double[] {1100, 100, 900})));
        cases.add(solverCase("1d-inexact", "1D with every distance 10 too long.",
                problem(new double[][] {{1000}, {2000}, {3000}}, new double[] {1110, 110, 910})));
        cases.add(solverCase("2d-exact-1", "Three anchors, exact distances.",
                problem(new double[][] {{1, 1}, {3, 1}, {2, 2}}, new double[] {1, 1, 1})));
        cases.add(solverCase("2d-exact-2", "Three anchors, exact distances, solution outside the anchors.",
                problem(new double[][] {{0, 0}, {-1, 0}, {0, -1}}, new double[] {sqrt2, 1, 1})));
        cases.add(solverCase("2d-exact-3", "The previous case mirrored and scaled by 1000.",
                problem(new double[][] {{0, 0}, {1000, 0}, {0, 1000}}, new double[] {sqrt2 * 1000, 1000, 1000})));
        cases.add(solverCase("2d-four-anchors", "Four anchors, distances rounded to 0.01.",
                problem(new double[][] {{1, 1}, {1, 3}, {8, 8}, {2, 2}}, new double[] {5, 5, 6.36, 3.9})));
        cases.add(solverCase("2d-three-anchors-rounded", "Three anchors, distances rounded to 0.01.",
                problem(new double[][] {{5, -6}, {13, -15}, {21, -3}}, new double[] {8.06, 13.97, 23.32})));
        cases.add(solverCase("2d-inexact", "Three anchors, one distance 0.1 short.",
                problem(new double[][] {{1, 1}, {3, 1}, {2, 2}}, new double[] {0.9, 1, 1})));
        cases.add(solverCase("readme-example", "The README's usage example.",
                problem(new double[][] {{5, -6}, {13, -15}, {21, -3}, {12.4, -21.2}}, new double[] {8.06, 13.97, 23.32, 15.31})));
        cases.add(solverCase("2d-zero-distance", "Two anchors, one at distance zero.",
                problem(new double[][] {{1, 1}, {2, 1}}, new double[] {0, 1})));
        cases.add(solverCase("2d-non-intersecting-circles", "Three circles too small to meet.",
                problem(new double[][] {{1, 1}, {3, 1}, {2, 2}}, new double[] {0.5, 0.5, 0.5})));
        cases.add(solverCase("2d-over-intersecting-circles", "Three circles too large to meet in one point.",
                problem(new double[][] {{1, 1}, {3, 1}, {2, 2}}, new double[] {2, 2, 2})));
        cases.add(solverCase("2d-duplicate-anchor", "Two of three anchors at the same position.",
                problem(new double[][] {{1, 1}, {1, 1}, {3, 1}}, new double[] {1, 1, 1})));
        cases.add(solverCase("2d-two-tangent-circles", "Two anchors whose circles touch in one point.",
                problem(new double[][] {{1, 1}, {3, 1}}, new double[] {1, 1})));
        cases.add(solverCase("3d-tangent-spheres", "Three coplanar anchors; the solution lies in their plane.",
                problem(new double[][] {{1, 1, 1}, {3, 1, 1}, {2, 2, 1}}, new double[] {1, 1, 1})));
        cases.add(solverCase("3d-inexact", "Four anchors in 3D with inconsistent distances.",
                problem(new double[][] {{0, 0, 0}, {8.84, 4.57, 12.59}, {0, -8.84, 8.84}, {10.72, -8.96, 8.84}},
                        new double[] {8.84, 8.84, 8.84, 8.84})));
        double[][] cube = {{0, 0, 0}, {10, 0, 0}, {0, 10, 0}, {0, 0, 10}, {10, 10, 10}};
        cases.add(solverCase("3d-exact", "Five anchors in 3D, exact distances: zero residuals.",
                problem(cube, exactDistances(cube, new double[] {3.3, 4.4, 5.5}))));
        double[][] simplex4 = {{0, 0, 0, 0}, {9, 0, 0, 0}, {0, 9, 0, 0}, {0, 0, 9, 0}, {0, 0, 0, 9}};
        cases.add(solverCase("4d-exact", "Five anchors in 4D, exact distances.",
                problem(simplex4, exactDistances(simplex4, new double[] {1, 2, 3, 4}))));
        double offset = 5_000_000;
        double[][] far = {{offset, offset}, {offset + 100, offset}, {offset, offset + 100}};
        cases.add(solverCase("far-from-origin", "Coordinates about 5e6 from the origin, as with UTM: no loss of precision.",
                problem(far, exactDistances(far, new double[] {offset + 30, offset + 40}))));

        // Degenerate geometry.
        double[][] collinear = {{0, 0}, {5, 0}, {10, 0}};
        double[] collinearDistances = exactDistances(collinear, new double[] {3, 4});
        cases.add(solverCase("collinear-exact", "Collinear anchors: (3, 4) and its mirror image (3, -4) fit exactly.",
                problem(collinear, collinearDistances)));
        cases.add(solverCase("collinear-initial-guess-above", "Collinear anchors; the initial guess selects (3, 4).",
                problem(collinear, collinearDistances).withInitialGuess(0, 1)));
        cases.add(solverCase("collinear-initial-guess-below", "Collinear anchors; the initial guess selects (3, -4).",
                problem(collinear, collinearDistances).withInitialGuess(0, -1)));
        double[][] ceiling = {{0, 0, 0}, {10, 0, 0}, {0, 10, 0}, {10, 10, 0}};
        cases.add(solverCase("coplanar-3d-exact", "Coplanar anchors in 3D: z = 7 and z = -7 fit exactly.",
                problem(ceiling, exactDistances(ceiling, new double[] {2, 3, 7}))));
        cases.add(solverCase("identical-anchors", "Three anchors at the same position: any point on the circle fits.",
                problem(new double[][] {{1, 1}, {1, 1}, {1, 1}}, new double[] {1, 1, 1})));
        cases.add(solverCase("single-measurement-3d", "One anchor in 3D: any point on the sphere fits.",
                problem(new double[][] {{2, 3, 4}}, new double[] {5})));
        cases.add(solverCase("fewer-anchors-than-dimensions", "Two anchors in 3D.",
                problem(new double[][] {{0, 0, 0}, {4, 0, 0}}, new double[] {3, 3})));
        cases.add(solverCase("tangent-no-covariance",
                "Known noise, but the solution lies in the anchors' plane, so z is unconstrained: no covariance.",
                problem(new double[][] {{1, 1, 1}, {3, 1, 1}, {2, 2, 1}}, new double[] {1, 1, 1}).withStandardDeviations(0.1, 0.1, 0.1)));
        cases.add(solverCase("well-posed-2d", "Three anchors in general position.",
                problem(new double[][] {{0, 0}, {10, 0}, {0, 10}}, new double[] {5, 7, 8})));

        // Uncertainty.
        double[][] square = {{0, 0}, {100, 0}, {0, 100}, {100, 100}};
        double[] squareDistances = {67.3, 92.0, 49.6, 80.1};
        cases.add(solverCase("known-noise", "Standard deviations given: normal quantiles for the intervals.",
                problem(square, squareDistances).withStandardDeviations(1, 1, 1, 1)));
        cases.add(solverCase("known-noise-varied", "Different standard deviation per measurement.",
                problem(square, squareDistances).withStandardDeviations(0.5, 1, 2, 4)));
        cases.add(solverCase("estimated-noise", "Noise estimated from 2 degrees of freedom: Student-t quantiles.",
                problem(square, squareDistances)));
        double[][] pair = {{0, 0}, {10, 0}};
        double[] pairDistances = exactDistances(pair, new double[] {5, 5});
        cases.add(solverCase("two-anchors-estimated-noise", "No spare measurement to estimate the noise from: no covariance.",
                problem(pair, pairDistances)));
        cases.add(solverCase("two-anchors-known-noise", "The same with standard deviations: a covariance.",
                problem(pair, pairDistances).withStandardDeviations(1, 1)));
        double[][] small = {{0, 0}, {10, 0}, {0, 10}, {10, 10}};
        double[] oneBad = exactDistances(small, new double[] {4, 6});
        oneBad[3] += 5;
        cases.add(solverCase("unreliable-measurement-unweighted", "One distance 5 too long, all trusted equally.",
                problem(small, oneBad)));
        cases.add(solverCase("unreliable-measurement-weighted", "The same, with a large standard deviation for the bad distance.",
                problem(small, oneBad).withStandardDeviations(0.1, 0.1, 0.1, 100)));

        // Mirror check and ambiguity.
        double[] truth = {30, 40};
        double[][] line = {{0, 0}, {50, 0}, {100, 0}};
        double[] lineDistances = exactDistances(line, truth);
        cases.add(solverCase("collinear-mirror-alternative", "Collinear anchors: ambiguous, the mirror image is the alternative.",
                problem(line, lineDistances)));
        cases.add(solverCase("initial-guess-wins-tie", "On a tie, the solution reached from the initial guess is kept.",
                problem(line, lineDistances).withInitialGuess(50, -1)));
        cases.add(solverCase("mirror-check-disabled", "Collinear anchors without the mirror check: not ambiguous.",
                problem(line, lineDistances), Settings.DEFAULT.mirrorCheck(false)));
        cases.add(solverCase("underdetermined-3d-collinear", "Collinear anchors in 3D: a circle of solutions.",
                problem(new double[][] {{0, 0, 0}, {10, 0, 0}, {20, 0, 0}},
                        exactDistances(new double[][] {{0, 0, 0}, {10, 0, 0}, {20, 0, 0}}, new double[] {3, 4, 5}))));
        cases.add(solverCase("underdetermined-3d-two-anchors", "Two anchors in 3D: a circle of solutions.",
                problem(new double[][] {{0, 0, 0}, {10, 0, 0}},
                        exactDistances(new double[][] {{0, 0, 0}, {10, 0, 0}}, new double[] {3, 4, 5}))));
        cases.add(solverCase("underdetermined-3d-one-anchor", "One anchor in 3D: a sphere of solutions.",
                problem(new double[][] {{2, 3, 4}}, exactDistances(new double[][] {{2, 3, 4}}, new double[] {5, 5, 5}))));
        cases.add(solverCase("underdetermined-2d-one-anchor", "One anchor in 2D: a circle of solutions.",
                problem(new double[][] {{1, 1}}, exactDistances(new double[][] {{1, 1}}, new double[] {5, 1}))));
        cases.add(solverCase("same-minimum-not-ambiguous",
                "Inconsistent distances with a shallow minimum: both runs stop slightly apart in the same minimum.",
                problem(new double[][] {{39, 28}, {13, 39}, {16, 40}}, new double[] {8, 11, 8})));
        double[][] nearlyCollinear = {{0, 0}, {50, 0.01}, {100, 0}, {25, -0.01}};
        cases.add(solverCase("nearly-collinear-noisy", "Nearly collinear anchors and noise: ambiguous.",
                problem(nearlyCollinear, noisy(new Random(4), exactDistances(nearlyCollinear, truth), 0.5))));
        cases.add(solverCase("nearly-collinear-exact", "Nearly collinear anchors, exact distances: not ambiguous.",
                problem(nearlyCollinear, exactDistances(nearlyCollinear, truth))));
        cases.add(solverCase("well-spread-noisy", "Well spread anchors and noise: not ambiguous.",
                problem(square, noisy(new Random(5), exactDistances(square, truth), 2.0))));
        TrilaterationProblem localMinimum = findLocalMinimum();
        cases.add(solverCase("local-minimum-with-mirror-check", "A minimal 3D problem whose first run stops in a local minimum; "
                + "the mirror check finds the better solution.", localMinimum));
        cases.add(solverCase("local-minimum-without-mirror-check", "The same without the mirror check: the local minimum.",
                localMinimum, Settings.DEFAULT.mirrorCheck(false)));

        // Robust losses.
        double[][] eight = {{0, 0}, {100, 0}, {0, 100}, {100, 100}, {50, -20}, {-20, 50}, {120, 50}, {50, 120}};
        double[] robustTruth = {35, 60};
        double[] outlier31 = noisy(new Random(31), exactDistances(eight, robustTruth), 0.5);
        outlier31[2] += 20;
        double[] outlier32 = noisy(new Random(32), exactDistances(eight, robustTruth), 0.5);
        outlier32[2] += 20;
        String outlierDescription = "Eight anchors, noise 0.5, the third distance 20 too long";
        cases.add(solverCase("outlier-least-squares", outlierDescription + ": least squares is pulled away.",
                problem(eight, outlier31)));
        cases.add(solverCase("outlier-huber", outlierDescription + ", Huber loss.",
                problem(eight, outlier31), Settings.DEFAULT.loss(Loss.HUBER)));
        cases.add(solverCase("outlier-cauchy", outlierDescription + ", Cauchy loss.",
                problem(eight, outlier31), Settings.DEFAULT.loss(Loss.CAUCHY)));
        cases.add(solverCase("outlier-huber-k2", outlierDescription + ", Huber loss with k = 2.",
                problem(eight, outlier31), Settings.DEFAULT.loss(new Loss("huber", 2))));
        cases.add(solverCase("outlier-cauchy-k1", outlierDescription + ", Cauchy loss with k = 1.",
                problem(eight, outlier31), Settings.DEFAULT.loss(new Loss("cauchy", 1))));
        cases.add(solverCase("outlier-huber-known-noise", outlierDescription + ", Huber loss with standard deviations.",
                problem(eight, outlier32).withStandardDeviations(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5),
                Settings.DEFAULT.loss(Loss.HUBER)));
        cases.add(solverCase("exact-cauchy", "Exact distances with the Cauchy loss stay exact.",
                problem(eight, exactDistances(eight, robustTruth)), Settings.DEFAULT.loss(Loss.CAUCHY)));

        // Configuration.
        TrilaterationProblem farGuess = problem(new double[][] {{0, 0}, {10, 0}, {0, 10}}, new double[] {5, 7, 8});
        cases.add(solverCase("max-evaluations-1", "One evaluation is not enough: the solver fails.",
                farGuess.withInitialGuess(1000, 1000), Settings.DEFAULT.maxEvaluations(1)));
        TrilaterationProblem distantStart = farGuess.withInitialGuess(300, -200);
        Settings noMirror = Settings.DEFAULT.mirrorCheck(false);
        int needed = noMirror.build().solve(distantStart).getEvaluations();
        cases.add(solverCase("max-evaluations-just-enough", "The evaluation limit equals what the run needs.",
                distantStart, noMirror.maxEvaluations(needed)));
        cases.add(solverCase("max-evaluations-one-short", "One evaluation fewer than the run needs: the solver fails.",
                distantStart, noMirror.maxEvaluations(needed - 1)));
        cases.add(solverCase("loose-tolerances", "The README example with tolerances of 1e-6 and at most 100 evaluations.",
                problem(new double[][] {{5, -6}, {13, -15}, {21, -3}, {12.4, -21.2}}, new double[] {8.06, 13.97, 23.32, 15.31}),
                Settings.DEFAULT.maxEvaluations(100).tolerances(1e-6, 1e-6)));

        // The README figures.
        double[][] lead = {{12, 72}, {48, 96}, {86, 70}, {74, 18}, {22, 12}};
        cases.add(solverCase("figure-solution", "The README's lead figure.",
                problem(lead, measure(lead, new double[] {55, 52}, new double[] {1.5, -2.0, 1.0, -1.2, 2.2}))));
        double[][] ambiguous = {{0, 0}, {50, 0.5}, {100, 0}, {25, -0.5}};
        cases.add(solverCase("figure-ambiguous", "The README's ambiguous figure.",
                problem(ambiguous, measure(ambiguous, new double[] {30, 40}, new double[] {0.8, -1.4, 1.1, 0.6}))));
        double[][] six = {{76, 28}, {67, 86}, {5, 94}, {14, 44}, {4, 10}, {42, 57}};
        double[] sixDistances = measure(six, new double[] {42, 37}, new double[] {25.0, 0.2, -0.8, -0.4, -0.1, -0.5});
        cases.add(solverCase("figure-outlier-least-squares", "The README's outlier figure, least squares.",
                problem(six, sixDistances)));
        cases.add(solverCase("figure-outlier-huber", "The README's outlier figure, Huber loss.",
                problem(six, sixDistances), Settings.DEFAULT.loss(Loss.HUBER)));
        return cases;
    }

    /** The first seeded minimal 3D problem in which the mirror check finds a better minimum than the first run. */
    private static TrilaterationProblem findLocalMinimum() {
        TrilaterationSolver withCheck = Settings.DEFAULT.build();
        TrilaterationSolver withoutCheck = Settings.DEFAULT.mirrorCheck(false).build();
        Random random = new Random(2024);
        for (int t = 0; t < 10_000; t++) {
            double[][] positions = new double[4][];
            for (int i = 0; i < positions.length; i++) {
                positions[i] = randomPoint(random, 3, 0, 100);
            }
            double[] distances = noisy(random, exactDistances(positions, randomPoint(random, 3, 0, 100)), 5.0);
            TrilaterationProblem problem = problem(positions, distances);
            try {
                TrilaterationResult checked = withCheck.solve(problem);
                TrilaterationResult unchecked = withoutCheck.solve(problem);
                if (cost(checked) < 0.9 * cost(unchecked)
                        && TrilaterationFunction.distance(checked.getPoint(), unchecked.getPoint()) > 1) {
                    return problem;
                }
            } catch (TrilaterationException e) {
                // Try the next one.
            }
        }
        throw new IllegalStateException("No problem with a local minimum found.");
    }

    /** Seeded random problems in 2D and 3D, some nearly flat, some with known noise, outliers or robust losses. */
    private static List<Object> randomSolverCases() {
        List<Object> cases = new ArrayList<>();
        Random random = new Random(2026);
        double[] noiseLevels = {0.1, 1, 3};
        for (int t = 0; t < 24; t++) {
            int n = t < 14 ? 2 : 3;
            int m = n + 1 + random.nextInt(5);
            boolean flat = t % 6 == 5;
            double[][] anchors = new double[m][n];
            for (int i = 0; i < m; i++) {
                for (int j = 0; j < n; j++) {
                    anchors[i][j] = round(100 * random.nextDouble(), 1);
                }
                if (flat) {
                    anchors[i][n - 1] = round(2 * random.nextDouble(), 2);
                }
            }
            double[] truth = new double[n];
            for (int j = 0; j < n; j++) {
                truth[j] = round(100 * random.nextDouble(), 1);
            }
            double sigma = noiseLevels[random.nextInt(noiseLevels.length)];
            boolean knownNoise = t % 3 == 0;
            double[] sigmas = new double[m];
            double[] distances = new double[m];
            for (int i = 0; i < m; i++) {
                sigmas[i] = knownNoise ? round(sigma * (0.5 + 1.5 * random.nextDouble()), 2) : sigma;
                double d = TrilaterationFunction.distance(anchors[i], truth) + sigmas[i] * random.nextGaussian();
                distances[i] = round(Math.max(0, d), 3);
            }
            Loss loss = t % 4 == 1 ? Loss.HUBER : t % 4 == 3 ? Loss.CAUCHY : Loss.NONE;
            boolean outlier = loss != Loss.NONE && m >= n + 3;
            if (outlier) {
                distances[0] = round(distances[0] + 20, 3);
            }
            TrilaterationProblem problem = problem(anchors, distances);
            if (knownNoise) {
                problem = problem.withStandardDeviations(sigmas);
            }
            String description = String.format(Locale.ROOT, "Seeded random problem: %d anchors in %dD%s, noise %s%s%s, loss %s.",
                    m, n, flat ? " (nearly " + (n == 2 ? "collinear" : "coplanar") + ")" : "", sigma,
                    knownNoise ? " (standard deviations given)" : "", outlier ? ", first distance 20 too long" : "", loss.type());
            cases.add(solverCase(String.format(Locale.ROOT, "random-%dd-%02d", n, t), description, problem, Settings.DEFAULT.loss(loss)));
        }
        return cases;
    }

    // ---------------------------------------------------------------------------------------------
    // Robust losses

    private static List<Object> robustLossCases() {
        double[] us = {-100, -5, -2.385, -1.345, -1, -0.1, 0, 0.1, 0.5, 1, 1.345, 2, 2.385, 5, 100};
        List<Object> losses = new ArrayList<>();
        for (Loss loss : new Loss[] {Loss.NONE, Loss.HUBER, Loss.CAUCHY, new Loss("huber", 0.5), new Loss("cauchy", 1)}) {
            RobustLoss robustLoss = loss.robustLoss();
            List<Object> values = new ArrayList<>();
            for (double u : us) {
                Map<String, Object> value = object();
                value.put("u", new Json.Exact(u));
                value.put("weight", robustLoss.weight(u));
                value.put("cost", robustLoss.cost(u));
                values.add(value);
            }
            Map<String, Object> entry = object();
            entry.put("loss", loss.json());
            entry.put("values", values);
            losses.add(entry);
        }
        return losses;
    }

    // ---------------------------------------------------------------------------------------------
    // Quantiles

    private static Map<String, Object> quantiles() {
        double[] probabilities = {0.6, 0.75, 0.8, 0.84, 0.9, 0.95, 0.975, 0.99, 0.995, 0.9995};
        // Fractional degrees of freedom occur with robust losses, which count down-weighted measurements fractionally.
        double[] degreesOfFreedom = {0.3, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 7.3, 10, 30, 100, 1000};
        double[] confidences = {0.5, 0.68, 0.9, 0.95, 0.99};

        List<Object> normal = new ArrayList<>();
        NormalDistribution standardNormal = new NormalDistribution(0, 1);
        for (double p : probabilities) {
            Map<String, Object> entry = object();
            entry.put("p", new Json.Exact(p));
            entry.put("x", standardNormal.inverseCumulativeProbability(p));
            normal.add(entry);
        }

        List<Object> studentT = new ArrayList<>();
        for (double df : degreesOfFreedom) {
            TDistribution t = new TDistribution(df);
            for (double p : probabilities) {
                Map<String, Object> entry = object();
                entry.put("degreesOfFreedom", new Json.Exact(df));
                entry.put("p", new Json.Exact(p));
                entry.put("x", t.inverseCumulativeProbability(p));
                studentT.add(entry);
            }
        }

        List<Object> f = new ArrayList<>();
        List<Object> ellipse = new ArrayList<>();
        for (double df : degreesOfFreedom) {
            for (double p : confidences) {
                Map<String, Object> entry = object();
                entry.put("numeratorDegreesOfFreedom", 2);
                entry.put("denominatorDegreesOfFreedom", new Json.Exact(df));
                entry.put("p", new Json.Exact(p));
                // The library needs F only with 2 numerator degrees of freedom, for the SVG ellipse.
                entry.put("x", TrilaterationSvg.ellipseQuantile(p, df) / 2);
                f.add(entry);
            }
        }
        double[] ellipseDegreesOfFreedom = {1, 2, 5, 30, Double.POSITIVE_INFINITY};
        for (double df : ellipseDegreesOfFreedom) {
            for (double p : confidences) {
                Map<String, Object> entry = object();
                entry.put("degreesOfFreedom", new Json.Exact(df));
                entry.put("confidence", new Json.Exact(p));
                entry.put("squaredRadius", TrilaterationSvg.ellipseQuantile(p, df));
                ellipse.add(entry);
            }
        }

        Map<String, Object> document = header("Distribution quantiles as the Java library computes them: normal and "
                + "Student's t with Hipparchus, accurate to about 1e-9, and F with 2 numerator degrees of freedom from its "
                + "closed form, exact up to rounding. The confidence half-widths use the normal quantile when standard deviations are "
                + "given and Student's t otherwise, at p = 0.5 + confidence / 2. The SVG confidence ellipse's squared radius "
                + "is the chi-square quantile with 2 degrees of freedom when the noise is known (degreesOfFreedom Infinity), "
                + "otherwise 2 F(2, degreesOfFreedom).");
        document.put("normal", normal);
        document.put("studentT", studentT);
        document.put("f", f);
        document.put("svgEllipse", ellipse);
        return document;
    }

    // ---------------------------------------------------------------------------------------------
    // Geodetic

    private static Map<String, Object> geodetic() {
        Map<String, Object> document = header("WGS84 conversions: geodetic to Earth-centred, Earth-fixed (ECEF) coordinates, "
                + "local east-north-up frames, and problems given in latitude and longitude solved through a frame.");
        Map<String, Object> ellipsoid = object();
        ellipsoid.put("a", new Json.Exact(GeodeticFrame.A));
        ellipsoid.put("b", new Json.Exact(GeodeticFrame.B));
        document.put("ellipsoid", ellipsoid);

        List<Object> ecef = new ArrayList<>();
        double[][] geodeticPoints = {{0, 0, 0}, {0, 90, 100}, {90, 0, 0}, {-90, 0, 0}, {33.3, 44.4, 6000}, {-33.86, 151.21, 30},
            {51.48, -0.0015, 45}, {-77.85, 166.67, -500}, {12.3, 179.99, 100_000}, {40.0149, -105.2697, 1655}};
        for (double[] point : geodeticPoints) {
            Map<String, Object> entry = object();
            entry.put("geodetic", exact(point));
            entry.put("ecef", rounded(GeodeticFrame.ecef(point[0], point[1], point[2])));
            ecef.add(entry);
        }
        document.put("ecef", ecef);

        List<Object> frames = new ArrayList<>();
        frames.add(frame("geographiclib-reference", "The GeographicLib CartConvert documentation example.",
                GeodeticFrame.at(33, 44, 20), "at", exact(new double[] {33, 44, 20}),
                new double[][] {{33.3, 44.4, 6000}, {33.3, 44.4}, {33, 44, 20}},
                new double[][] {{37288.97, 33374.29, 5783.64}, {1000, -2000}}));
        frames.add(frame("east-north-up", "Points due east, north and up of the origin.",
                GeodeticFrame.at(45, 10, 200), "at", exact(new double[] {45, 10, 200}),
                new double[][] {{45, 10, 200}, {45, 10}, {45, 10, 250}, {45, 10.001}, {45.001, 10}},
                new double[][] {{0, 0, 0}, {100, 200}, {100, 200, 30}, {-5000, 2500, -10}}));
        frames.add(frame("origin-at-surface", "A frame made from a latitude and longitude only: altitude 0.",
                GeodeticFrame.at(-33.86, 151.21), "at", exact(new double[] {-33.86, 151.21}),
                new double[][] {{-33.0, 150.0, 1000}, {-34.5, 152.5, -20}, {-33.85, 151.22}},
                new double[][] {{12_000, -8_000, 50}, {0, 0}}));
        frames.add(frame("longitude-wraps-east", "Longitude 190 is normalized to -170.",
                GeodeticFrame.at(0, 190), "at", exact(new double[] {0, 190}),
                new double[][] {{0.1, -169.9}, {0.1, 190.1}}, new double[][] {{1000, 1000}}));
        frames.add(frame("longitude-wraps-west", "Longitude -540 is normalized to 180.",
                GeodeticFrame.at(0, -540), "at", exact(new double[] {0, -540}),
                new double[][] {{0, 179.9}, {0, -179.9}}, new double[][] {{-1000, 0}}));
        frames.add(frame("near-pole", "An origin 0.01 degrees from the North Pole.",
                GeodeticFrame.at(89.99, 45, 35), "at", exact(new double[] {89.99, 45, 35}),
                new double[][] {{89.98, 45, 35}, {89.995, -135, 40}, {89.99, 46}},
                new double[][] {{1000, 1000, 0}, {-2000, 500}}));
        double[][] antimeridian = {{-17.0, 179.9}, {-17.0, -179.9}, {-17.2, 179.9}, {-17.2, -179.9}};
        frames.add(frame("around-antimeridian", "A frame centred on points on both sides of the 180th meridian.",
                GeodeticFrame.around(antimeridian), "around", exact(antimeridian),
                antimeridian, new double[][] {{0, 0}, {10_000, -5_000}}));
        double[][] withAltitude = {{1, 2, 100}, {1.01, 2.01, 300}};
        frames.add(frame("around-3d", "A frame centred on points with altitudes: the origin is at their mean altitude.",
                GeodeticFrame.around(withAltitude), "around", exact(withAltitude),
                withAltitude, new double[][] {{0, 0, 0}, {500, -500, 50}}));
        document.put("frames", frames);

        List<Object> solves = new ArrayList<>();
        double[][] readmeAnchors = {{40.01490, -105.26970}, {40.01520, -105.26890}, {40.01430, -105.26850}, {40.01410, -105.26960}};
        solves.add(geodeticSolve("readme-2d", "The README's latitude and longitude example.",
                readmeAnchors, new double[] {51.1, 62.2, 72.3, 73.5}));
        double[][] field = {{40.00000, -105.00000, 1620}, {40.00200, -105.00010, 1625}, {40.00180, -105.00260, 1631},
            {39.99990, -105.00240, 1612}};
        double[] target = GeodeticFrame.ecef(40.00105, -105.00095, 1621.5);
        double[] fieldDistances = new double[field.length];
        for (int i = 0; i < field.length; i++) {
            // Rounded to 0.1 mm, a realistic precision for a measured distance.
            fieldDistances[i] = round(TrilaterationFunction.distance(GeodeticFrame.ecef(field[i][0], field[i][1], field[i][2]), target), 4);
        }
        solves.add(geodeticSolve("field-3d", "Four anchors at different heights around a field, and a target at "
                + "(40.00105, -105.00095, 1621.5); distances to 0.1 mm.", field, fieldDistances));
        document.put("solves", solves);
        return document;
    }

    private static Map<String, Object> frame(String name, String description, GeodeticFrame frame, String construction,
                                             Object constructionInput, double[][] toLocal, double[][] toGeodetic) {
        Map<String, Object> json = object();
        json.put("name", name);
        json.put("description", description);
        Map<String, Object> create = object();
        create.put(construction, constructionInput);
        json.put("create", create);
        json.put("origin", rounded(new double[] {frame.getLatitude(), frame.getLongitude(), frame.getAltitude()}));
        List<Object> local = new ArrayList<>();
        for (double[] point : toLocal) {
            Map<String, Object> entry = object();
            entry.put("geodetic", exact(point));
            entry.put("local", rounded(frame.toLocal(point)));
            local.add(entry);
        }
        json.put("toLocal", local);
        List<Object> geodetic = new ArrayList<>();
        for (double[] point : toGeodetic) {
            Map<String, Object> entry = object();
            entry.put("local", exact(point));
            entry.put("geodetic", rounded(frame.toGeodetic(point)));
            geodetic.add(entry);
        }
        json.put("toGeodetic", geodetic);
        return json;
    }

    private static Map<String, Object> geodeticSolve(String name, String description, double[][] anchors, double[] distances) {
        GeodeticFrame frame = GeodeticFrame.around(anchors);
        double[][] local = frame.toLocal(anchors);
        TrilaterationResult result = new TrilaterationSolver().solve(local, distances);
        Map<String, Object> json = object();
        json.put("name", name);
        json.put("description", description);
        json.put("anchors", exact(anchors));
        json.put("distances", exact(distances));
        json.put("solver", Settings.DEFAULT.json());
        json.put("origin", rounded(new double[] {frame.getLatitude(), frame.getLongitude(), frame.getAltitude()}));
        json.put("localAnchors", rounded(local));
        json.put("point", rounded(result.getPoint()));
        json.put("standardDeviation", result.getStandardDeviation().map(Json::rounded).orElse(null));
        json.put("geodetic", rounded(frame.toGeodetic(result.getPoint())));
        return json;
    }

    // ---------------------------------------------------------------------------------------------
    // Invalid input

    private static List<Object> invalidCases() {
        double nan = Double.NaN;
        double inf = Double.POSITIVE_INFINITY;
        double[][] positions = {{0, 0}, {10, 0}, {0, 10}};
        double[] distances = {5, 7, 8};
        List<Object> cases = new ArrayList<>();

        invalidProblem(cases, "no positions", new double[0][], new double[0], null, null);
        invalidProblem(cases, "count mismatch", positions, new double[] {1, 2}, null, null);
        invalidProblem(cases, "zero dimension", new double[][] {{}, {}}, new double[] {1, 1}, null, null);
        invalidProblem(cases, "ragged positions", new double[][] {{0, 0}, {1}}, new double[] {1, 1}, null, null);
        invalidProblem(cases, "NaN coordinate", new double[][] {{0, nan}}, new double[] {1}, null, null);
        invalidProblem(cases, "infinite coordinate", new double[][] {{inf, 0}}, new double[] {1}, null, null);
        invalidProblem(cases, "NaN distance", positions, new double[] {nan, 1, 1}, null, null);
        invalidProblem(cases, "infinite distance", positions, new double[] {inf, 1, 1}, null, null);
        invalidProblem(cases, "negative distance", positions, new double[] {-1, 1, 1}, null, null);
        invalidProblem(cases, "standard deviation count", positions, distances, new double[] {1, 1}, null);
        invalidProblem(cases, "zero standard deviation", positions, distances, new double[] {1, 0, 1}, null);
        invalidProblem(cases, "negative standard deviation", positions, distances, new double[] {1, -1, 1}, null);
        invalidProblem(cases, "NaN standard deviation", positions, distances, new double[] {1, nan, 1}, null);
        invalidProblem(cases, "infinite standard deviation", positions, distances, new double[] {1, inf, 1}, null);
        invalidProblem(cases, "initial guess dimension", positions, distances, null, new double[] {1, 2, 3});
        invalidProblem(cases, "NaN initial guess", positions, distances, null, new double[] {nan, 0});

        invalidSetting(cases, "zero maxEvaluations", "maxEvaluations", 0, () -> TrilaterationSolver.builder().maxEvaluations(0));
        invalidSetting(cases, "negative maxEvaluations", "maxEvaluations", -1, () -> TrilaterationSolver.builder().maxEvaluations(-1));
        invalidSetting(cases, "negative costRelativeTolerance", "costRelativeTolerance", new Json.Exact(-1),
                () -> TrilaterationSolver.builder().costRelativeTolerance(-1));
        invalidSetting(cases, "infinite costRelativeTolerance", "costRelativeTolerance", new Json.Exact(inf),
                () -> TrilaterationSolver.builder().costRelativeTolerance(inf));
        invalidSetting(cases, "NaN parameterRelativeTolerance", "parameterRelativeTolerance", new Json.Exact(nan),
                () -> TrilaterationSolver.builder().parameterRelativeTolerance(nan));

        for (Loss loss : new Loss[] {new Loss("huber", 0), new Loss("huber", -1), new Loss("cauchy", inf), new Loss("cauchy", nan)}) {
            cases.add(invalid(loss.type() + " k " + loss.k(), "robustLoss", loss.json(), loss::robustLoss));
        }

        TrilaterationProblem estimated = TrilaterationProblem.of(new double[][] {{0, 0}, {100, 0}, {0, 100}, {100, 100}},
                new double[] {67.3, 92.0, 49.6, 80.1});
        TrilaterationResult result = new TrilaterationSolver().solve(estimated);
        for (double confidence : new double[] {0, 1, -0.5, 1.5, nan}) {
            Map<String, Object> input = object();
            input.put("problem", problemJson(estimated));
            input.put("confidence", new Json.Exact(confidence));
            cases.add(invalid("confidence " + confidence, "confidenceHalfWidths", input,
                    () -> result.getConfidenceHalfWidths(confidence)));
        }

        double[][] badOrigins = {{91, 0, 0}, {-90.5, 0, 0}, {nan, 0, 0}, {0, inf, 0}, {0, 0, nan}};
        for (double[] origin : badOrigins) {
            cases.add(invalid("frame at " + java.util.Arrays.toString(origin), "geodeticFrameAt", exact(origin),
                    () -> GeodeticFrame.at(origin[0], origin[1], origin[2])));
        }
        double[][][] badAround = {
            {},
            {{1, 2}, {1, 2, 3}},
            {{1}},
            {{1, 2, 3, 4}},
            {{0, 0}, {0, 180}},
            {{95, 0}}};
        String[] badAroundNames = {"no points", "mixed lengths", "one value", "four values", "opposite sides of the globe",
            "latitude out of range"};
        for (int i = 0; i < badAround.length; i++) {
            double[][] points = badAround[i];
            cases.add(invalid("frame around: " + badAroundNames[i], "geodeticFrameAround", exact(points),
                    () -> GeodeticFrame.around(points)));
        }
        GeodeticFrame frame = GeodeticFrame.at(45, 10, 200);
        double[][] badPoints = {{45}, {45, 10, 0, 0}, {nan, 10}, {45, 10, inf}};
        for (double[] point : badPoints) {
            Map<String, Object> input = object();
            input.put("frame", exact(new double[] {45, 10, 200}));
            input.put("point", exact(point));
            cases.add(invalid("toLocal " + java.util.Arrays.toString(point), "geodeticToLocal", input, () -> frame.toLocal(point)));
        }

        Map<String, Object> narrow = object();
        narrow.put("width", 100);
        cases.add(invalid("SVG width below 160", "svgOptions", narrow, () -> TrilaterationSvg.builder().width(100)));
        for (double confidence : new double[] {0, 1, nan}) {
            Map<String, Object> input = object();
            input.put("confidence", new Json.Exact(confidence));
            cases.add(invalid("SVG confidence " + confidence, "svgOptions", input, () -> TrilaterationSvg.builder().confidence(confidence)));
        }
        return cases;
    }

    private static void invalidProblem(List<Object> cases, String name, double[][] positions, double[] distances,
                                       double[] standardDeviations, double[] initialGuess) {
        Map<String, Object> input = object();
        input.put("positions", exact(positions));
        input.put("distances", exact(distances));
        input.put("standardDeviations", standardDeviations == null ? null : exact(standardDeviations));
        input.put("initialGuess", initialGuess == null ? null : exact(initialGuess));
        cases.add(invalid(name, "problem", input, () -> {
            TrilaterationProblem problem = TrilaterationProblem.of(positions, distances);
            if (standardDeviations != null) {
                problem = problem.withStandardDeviations(standardDeviations);
            }
            if (initialGuess != null) {
                problem.withInitialGuess(initialGuess);
            }
        }));
    }

    private static void invalidSetting(List<Object> cases, String name, String setting, Object value, Runnable apply) {
        Map<String, Object> input = object();
        input.put(setting, value);
        cases.add(invalid(name, "solverSettings", input, apply));
    }

    private static Map<String, Object> invalid(String name, String operation, Object input, Runnable action) {
        String message;
        try {
            action.run();
            throw new IllegalStateException("The invalid case '" + name + "' was accepted.");
        } catch (IllegalArgumentException e) {
            message = e.getMessage();
        }
        Map<String, Object> json = object();
        json.put("name", name);
        json.put("operation", operation);
        json.put("input", input);
        json.put("error", "IllegalArgumentException");
        json.put("message", message);
        return json;
    }

    // ---------------------------------------------------------------------------------------------
    // SVG

    /** Options of {@link TrilaterationSvg}, described by data so they can be written out. */
    private record SvgOptions(int width, double confidence, boolean showAlternative, boolean wholeCircles,
                              boolean labels, boolean residuals, boolean legend) {

        /** The defaults of {@link TrilaterationSvg.Builder}. */
        static final SvgOptions DEFAULT = new SvgOptions(480, 0.95, true, false, false, true, true);

        TrilaterationSvg build() {
            return TrilaterationSvg.builder().width(width).confidence(confidence).showAlternative(showAlternative)
                    .wholeCircles(wholeCircles).labels(labels).residuals(residuals).legend(legend).build();
        }

        Map<String, Object> json() {
            Map<String, Object> json = object();
            json.put("width", width);
            json.put("confidence", new Json.Exact(confidence));
            json.put("showAlternative", showAlternative);
            json.put("wholeCircles", wholeCircles);
            json.put("labels", labels);
            json.put("residuals", residuals);
            json.put("legend", legend);
            return json;
        }
    }

    private static List<Object> svgCases(Path directory) throws IOException {
        List<Object> cases = new ArrayList<>();
        double[][] square = {{0, 0}, {100, 0}, {0, 100}, {100, 100}};
        TrilaterationProblem basic = problem(square, new double[] {50.5, 72.3, 63.0, 80.6});
        cases.add(svgCase(directory, "basic", "Four anchors, default options.", basic, SvgOptions.DEFAULT));
        cases.add(svgCase(directory, "every-option", "Non-default value for every option.", basic,
                new SvgOptions(640, 0.99, true, true, true, false, false)));
        cases.add(svgCase(directory, "known-noise", "Standard deviations given: a chi-square ellipse.",
                basic.withStandardDeviations(1, 1, 2, 2), SvgOptions.DEFAULT));
        cases.add(svgCase(directory, "no-covariance", "Two anchors without standard deviations: no ellipse.",
                problem(new double[][] {{0, 0}, {10, 0}}, new double[] {6, 7}), SvgOptions.DEFAULT));
        double[][] lead = {{12, 72}, {48, 96}, {86, 70}, {74, 18}, {22, 12}};
        cases.add(svgCase(directory, "figure-solution", "The README's lead figure.",
                problem(lead, measure(lead, new double[] {55, 52}, new double[] {1.5, -2.0, 1.0, -1.2, 2.2})),
                new SvgOptions(560, 0.95, true, false, false, true, true)));
        double[][] ambiguous = {{0, 0}, {50, 0.5}, {100, 0}, {25, -0.5}};
        TrilaterationProblem ambiguousProblem = problem(ambiguous,
                measure(ambiguous, new double[] {30, 40}, new double[] {0.8, -1.4, 1.1, 0.6}));
        cases.add(svgCase(directory, "figure-ambiguous", "The README's ambiguous figure, with labels.",
                ambiguousProblem, new SvgOptions(520, 0.95, true, false, true, true, true)));
        cases.add(svgCase(directory, "alternative-hidden", "The ambiguous figure without its alternative.",
                ambiguousProblem, new SvgOptions(520, 0.95, false, false, false, true, true)));
        return cases;
    }

    private static Map<String, Object> svgCase(Path directory, String name, String description, TrilaterationProblem problem,
                                               SvgOptions options) throws IOException {
        TrilaterationResult result = Settings.DEFAULT.build().solve(problem);
        String file = "svg/" + name + ".svg";
        Files.writeString(directory.resolve(name + ".svg"), options.build().toSvg(problem, result), StandardCharsets.UTF_8);
        Map<String, Object> json = object();
        json.put("name", name);
        json.put("description", description);
        json.put("problem", problemJson(problem));
        json.put("solver", Settings.DEFAULT.json());
        json.put("options", options.json());
        json.put("file", file);
        return json;
    }
}
