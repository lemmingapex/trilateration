import { isArrayLike, requireArray, requireFinite } from "./internal/validate.ts";

/** WGS84 semi-major axis, in metres. */
export const A = 6378137.0;
/** WGS84 flattening. */
const F = 1 / 298.257223563;
/** WGS84 semi-minor axis, in metres. */
export const B = A * (1 - F);
/** First eccentricity squared. */
const E2 = F * (2 - F);
/** Second eccentricity squared. */
const EP2 = E2 / (1 - E2);

// Java's Math.toRadians and Math.toDegrees multiply by these constants; doing the same keeps the
// results identical to the Java library's.
const DEGREES_TO_RADIANS = 0.017453292519943295;
const RADIANS_TO_DEGREES = 57.29577951308232;

/**
 * A local east-north-up (ENU) coordinate frame on the WGS84 ellipsoid, for solving trilateration
 * problems whose anchors are given as latitude, longitude and, optionally, altitude.
 *
 * Latitude and longitude are not Euclidean coordinates, so they cannot be passed to the solver
 * directly. This frame converts them to metres east, north and up of an origin near the anchors,
 * where the solver applies, and converts the solution back:
 *
 * ```ts
 * const anchorsLatLon = [[40.0149, -105.2697], [40.0152, -105.2689], ...];
 * const frame = GeodeticFrame.around(anchorsLatLon);
 *
 * const result = solver.solve(frame.toLocal(anchorsLatLon), distancesInMetres);
 * const latLon = frame.toGeodetic(result.point);
 * const sigmaMetres = result.standardDeviation; // east, north
 * ```
 *
 * **Three dimensions.** Points given as `[latitude, longitude, altitude]` map to
 * `[east, north, up]`. The frame is a rotation and translation of Earth-centred, Earth-fixed (ECEF)
 * coordinates, so straight-line distances are preserved exactly at any scale.
 *
 * **Two dimensions.** Points given as `[latitude, longitude]` are taken at the frame's altitude and
 * map to `[east, north]`, their projection onto the horizontal plane through the origin. This
 * ignores the curvature of the Earth, which changes a straight-line distance by about
 * `d^3 / (8 R^2)`: 3 mm at 10 km and 3 m at 100 km. Use three dimensions when the anchors and the
 * target differ in height by more than the accuracy you need.
 *
 * Angles are in degrees and altitudes in metres above the WGS84 ellipsoid, as reported by GNSS
 * receivers. Heights above mean sea level differ from these by an offset that is nearly constant
 * over a few kilometres, so they work too, as long as all points use the same kind of height. The
 * frame is meant for points within a few hundred kilometres of its origin.
 *
 * Instances are immutable.
 */
export class GeodeticFrame {
    /** The latitude of the origin, in degrees. */
    readonly latitude: number;

    /** The longitude of the origin, in degrees, in [-180, 180]. */
    readonly longitude: number;

    /** The altitude of the origin, in metres above the ellipsoid. */
    readonly altitude: number;

    readonly #origin: number[];
    readonly #sinLat: number;
    readonly #cosLat: number;
    readonly #sinLon: number;
    readonly #cosLon: number;

    private constructor(latitude: number, longitude: number, altitude: number) {
        this.latitude = latitude;
        this.longitude = longitude;
        this.altitude = altitude;
        this.#origin = ecef(latitude, longitude, altitude);
        const phi = latitude * DEGREES_TO_RADIANS;
        const lambda = longitude * DEGREES_TO_RADIANS;
        this.#sinLat = Math.sin(phi);
        this.#cosLat = Math.cos(phi);
        this.#sinLon = Math.sin(lambda);
        this.#cosLon = Math.cos(lambda);
        Object.freeze(this);
    }

    /**
     * Creates a frame with the given origin. In two dimensions, points are taken at the origin's
     * altitude, so set it to the height of the site.
     *
     * @param latitude latitude of the origin, in degrees, from -90 to 90
     * @param longitude longitude of the origin, in degrees
     * @param altitude altitude of the origin, in metres above the ellipsoid (default 0)
     * @throws RangeError if a value is out of range or not finite
     */
    static at(latitude: number, longitude: number, altitude = 0): GeodeticFrame {
        requireGeodetic([latitude, longitude, altitude], "origin");
        return new GeodeticFrame(latitude, normalizeLongitude(longitude), altitude);
    }

    /**
     * Creates a frame centred on a set of points, such as the anchors. The origin lies under the
     * points' centroid, at their mean altitude (0 for two-dimensional points). The centroid is
     * computed in Earth-centred coordinates, so points on both sides of the 180th meridian or around
     * a pole are handled correctly.
     *
     * @param points one or more points, all `[latitude, longitude]` or all
     *     `[latitude, longitude, altitude]`, in degrees and metres
     * @throws TypeError if `points` is not an array of arrays of numbers
     * @throws RangeError if there are no points, the points have mixed or wrong lengths or invalid
     *     values, or they are spread over so much of the globe that no local frame suits them
     */
    static around(points: ArrayLike<ArrayLike<number>>): GeodeticFrame {
        requireArray(points, "points");
        if (points.length === 0) {
            throw new RangeError("At least one point is required.");
        }
        const length = requireArray(points[0], "points[0]").length;
        const sum = [0, 0, 0];
        let altitudeSum = 0;
        for (let i = 0; i < points.length; i++) {
            const point = requireArray(points[i], `points[${i}]`);
            if (point.length !== length) {
                throw new RangeError(`All points must have the same length: points[0] has ${length} values but `
                    + `points[${i}] has ${point.length}.`);
            }
            const values = requireGeodetic(point, `points[${i}]`);
            const h = length === 3 ? values[2] : 0;
            const xyz = ecef(values[0], values[1], h);
            for (let k = 0; k < 3; k++) {
                sum[k] += xyz[k];
            }
            altitudeSum += h;
        }
        const x = sum[0] / points.length;
        const y = sum[1] / points.length;
        const z = sum[2] / points.length;
        if (Math.sqrt(x * x + y * y + z * z) < A / 2) {
            throw new RangeError("The points are spread over too much of the globe for a local frame.");
        }
        const centre = geodetic(x, y, z);
        return new GeodeticFrame(centre[0], centre[1], altitudeSum / points.length);
    }

    /**
     * Converts a point to local coordinates in metres.
     *
     * @param point `[latitude, longitude]` in degrees, or `[latitude, longitude, altitude]` with the
     *     altitude in metres
     * @returns `[east, north]` for a two-dimensional point, `[east, north, up]` for a
     *     three-dimensional one, in metres from the origin
     * @throws RangeError if the point does not have 2 or 3 valid values
     */
    toLocal(point: ArrayLike<number>): number[];

    /**
     * Converts several points to local coordinates, as `toLocal(point)` does for one.
     *
     * @param points points in geodetic coordinates
     * @returns the points in local coordinates, in the same order
     */
    toLocal(points: ArrayLike<ArrayLike<number>>): number[][];

    toLocal(points: ArrayLike<number> | ArrayLike<ArrayLike<number>>): number[] | number[][] {
        if (isPointList(points)) {
            return Array.from(points as ArrayLike<unknown>, (point, i) => this.#toLocal(point, `points[${i}]`));
        }
        return this.#toLocal(points, "point");
    }

    #toLocal(value: unknown, name: string): number[] {
        const point = requireGeodetic(requireArray(value, name), name);
        const xyz = ecef(point[0], point[1], point.length === 3 ? point[2] : this.altitude);
        const dx = xyz[0] - this.#origin[0];
        const dy = xyz[1] - this.#origin[1];
        const dz = xyz[2] - this.#origin[2];
        const sinLat = this.#sinLat;
        const cosLat = this.#cosLat;
        const sinLon = this.#sinLon;
        const cosLon = this.#cosLon;
        const east = -sinLon * dx + cosLon * dy;
        const north = -sinLat * cosLon * dx - sinLat * sinLon * dy + cosLat * dz;
        if (point.length === 2) {
            return [east, north];
        }
        const up = cosLat * cosLon * dx + cosLat * sinLon * dy + sinLat * dz;
        return [east, north, up];
    }

    /**
     * Converts local coordinates back to latitude, longitude and, in three dimensions, altitude.
     * This is the exact inverse of {@link toLocal}: a two-dimensional point is mapped to the position
     * at the frame's altitude that projects onto it.
     *
     * @param local `[east, north]` or `[east, north, up]`, in metres from the origin
     * @returns `[latitude, longitude]` or `[latitude, longitude, altitude]`, in degrees and metres;
     *     longitudes are in [-180, 180]
     * @throws RangeError if the point does not have 2 or 3 finite values
     */
    toGeodetic(local: ArrayLike<number>): number[];

    /**
     * Converts several local points back to geodetic coordinates, as `toGeodetic(local)` does for
     * one.
     *
     * @param locals points in local coordinates
     * @returns the points in geodetic coordinates, in the same order
     */
    toGeodetic(locals: ArrayLike<ArrayLike<number>>): number[][];

    toGeodetic(locals: ArrayLike<number> | ArrayLike<ArrayLike<number>>): number[] | number[][] {
        if (isPointList(locals)) {
            return Array.from(locals as ArrayLike<unknown>, (local, i) => this.#toGeodetic(local, `locals[${i}]`));
        }
        return this.#toGeodetic(locals, "local");
    }

    #toGeodetic(value: unknown, name: string): number[] {
        const local = requireArray(value, name);
        if (local.length !== 2 && local.length !== 3) {
            throw new RangeError(`A local point needs 2 or 3 coordinates but had ${local.length}.`);
        }
        const coordinates = Array.from(local, (x, i) => requireFinite(x, `${name}[${i}]`));
        if (coordinates.length === 3) {
            return this.#fromEnu(coordinates[0], coordinates[1], coordinates[2]);
        }
        // Find the height above the plane at which the point reaches the frame's altitude.
        let up = 0;
        let point = this.#fromEnu(coordinates[0], coordinates[1], up);
        for (let i = 0; i < 20 && Math.abs(point[2] - this.altitude) > 1e-9; i++) {
            up -= point[2] - this.altitude;
            point = this.#fromEnu(coordinates[0], coordinates[1], up);
        }
        return [point[0], point[1]];
    }

    #fromEnu(east: number, north: number, up: number): number[] {
        const origin = this.#origin;
        const x = origin[0] - this.#sinLon * east - this.#sinLat * this.#cosLon * north + this.#cosLat * this.#cosLon * up;
        const y = origin[1] + this.#cosLon * east - this.#sinLat * this.#sinLon * north + this.#cosLat * this.#sinLon * up;
        const z = origin[2] + this.#cosLat * north + this.#sinLat * up;
        return geodetic(x, y, z);
    }

    toString(): string {
        return `GeodeticFrame{latitude=${this.latitude}, longitude=${this.longitude}, altitude=${this.altitude}}`;
    }
}

/**
 * Converts geodetic coordinates to Earth-centred, Earth-fixed coordinates.
 *
 * @param latitude in degrees
 * @param longitude in degrees
 * @param altitude in metres above the ellipsoid
 * @returns `[x, y, z]` in metres
 */
export function ecef(latitude: number, longitude: number, altitude: number): number[] {
    const phi = latitude * DEGREES_TO_RADIANS;
    const lambda = longitude * DEGREES_TO_RADIANS;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const n = A / Math.sqrt(1 - E2 * sinPhi * sinPhi);
    return [
        (n + altitude) * cosPhi * Math.cos(lambda),
        (n + altitude) * cosPhi * Math.sin(lambda),
        (n * (1 - E2) + altitude) * sinPhi,
    ];
}

/**
 * Converts Earth-centred, Earth-fixed coordinates to geodetic coordinates, with Heikkinen's
 * closed-form solution (exact up to rounding for points away from the Earth's centre).
 *
 * @returns `[latitude, longitude, altitude]` in degrees and metres
 */
export function geodetic(x: number, y: number, z: number): number[] {
    const a2 = A * A;
    const b2 = B * B;
    const p2 = x * x + y * y;
    const p = Math.sqrt(p2);
    const z2 = z * z;
    const f = 54 * b2 * z2;
    const g = p2 + (1 - E2) * z2 - E2 * (a2 - b2);
    const c = E2 * E2 * f * p2 / (g * g * g);
    const s = Math.cbrt(1 + c + Math.sqrt(c * c + 2 * c));
    const k = s + 1 + 1 / s;
    const pp = f / (3 * k * k * g * g);
    const q = Math.sqrt(1 + 2 * E2 * E2 * pp);
    const r0 = -pp * E2 * p / (1 + q)
        + Math.sqrt(Math.max(0, a2 / 2 * (1 + 1 / q) - pp * (1 - E2) * z2 / (q * (1 + q)) - pp * p2 / 2));
    const t = p - E2 * r0;
    const u = Math.sqrt(t * t + z2);
    const v = Math.sqrt(t * t + (1 - E2) * z2);
    const z0 = b2 * z / (A * v);
    const height = u * (1 - b2 / (A * v));
    const latitude = Math.atan2(z + EP2 * z0, p) * RADIANS_TO_DEGREES;
    const longitude = Math.atan2(y, x) * RADIANS_TO_DEGREES;
    return [latitude, longitude, height];
}

function normalizeLongitude(longitude: number): number {
    if (longitude >= -180 && longitude <= 180) {
        return longitude;
    }
    const wrapped = ((longitude + 180) % 360 + 360) % 360 - 180;
    return wrapped === -180 ? 180 : wrapped;
}

/** Whether a value is a list of points rather than a single point: empty, or its first element is an array. */
function isPointList(value: unknown): boolean {
    requireArray(value, "points");
    const array = value as ArrayLike<unknown>;
    return array.length === 0 || isArrayLike(array[0]);
}

/** Checks a geodetic point, `[latitude, longitude]` or `[latitude, longitude, altitude]`, and copies it. */
function requireGeodetic(point: ArrayLike<unknown>, name: string): number[] {
    if (point.length !== 2 && point.length !== 3) {
        throw new RangeError(`${name} needs a latitude, a longitude and optionally an altitude, but had ${point.length} values.`);
    }
    const values = Array.from(point, (value, i) => requireFinite(value, `${name}[${i}]`));
    if (values[0] < -90 || values[0] > 90) {
        throw new RangeError(`${name} has latitude ${values[0]}, outside [-90, 90].`);
    }
    return values;
}
