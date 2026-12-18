import { describe, expect, it } from "vitest";
import {
  buildOsrmCoordinatesPath,
  buildStraightFallbackRoute,
  buildValhallaRouteRequestBody,
  decodeEncodedPolyline,
  deduplicateAdjacentPoints,
  formatRouteDistanceLabel,
  formatRouteDurationLabel,
  MAX_ROUTE_POINTS,
  normalizeRouteWaypointsKey,
  parseOsrmRouteResponse,
  parsePointsQueryParam,
  parseValhallaRouteResponse,
  simplifyRoutePath,
  type LatLngPoint,
} from "../lib/liff/carpool-route-geometry";

function encodeTestPolyline(
  points: ReadonlyArray<LatLngPoint>,
  precision: 5 | 6 = 5
): string {
  const factor = precision === 6 ? 1e6 : 1e5;
  let lastLat = 0;
  let lastLng = 0;
  let output = "";

  const encodeValue = (v: number) => {
    let val = v < 0 ? ~(v << 1) : v << 1;
    while (val >= 0x20) {
      output += String.fromCharCode((0x20 | (val & 0x1f)) + 63);
      val >>= 5;
    }
    output += String.fromCharCode(val + 63);
  };

  for (const pt of points) {
    const latInt = Math.round(pt.lat * factor);
    const lngInt = Math.round(pt.lng * factor);
    encodeValue(latInt - lastLat);
    encodeValue(lngInt - lastLng);
    lastLat = latInt;
    lastLng = lngInt;
  }
  return output;
}

describe("carpool-route-geometry helpers", () => {
  describe("parsePointsQueryParam", () => {
    it("parses 2 to 10 valid coordinate pairs with whitespace trimming", () => {
      const parsed = parsePointsQueryParam(
        " 35.5182 , 139.7218 ; 35.5310,139.7010 ; 35.5458, 139.6895 "
      );
      expect(parsed).toEqual([
        { lat: 35.5182, lng: 139.7218 },
        { lat: 35.531, lng: 139.701 },
        { lat: 35.5458, lng: 139.6895 },
      ]);
    });

    it("rejects empty, fewer than 2, more than MAX_ROUTE_POINTS, malformed, or out-of-range coordinates", () => {
      expect(parsePointsQueryParam(null)).toBeNull();
      expect(parsePointsQueryParam("")).toBeNull();
      expect(parsePointsQueryParam("35.5182,139.7218")).toBeNull();

      const tooMany = Array.from(
        { length: MAX_ROUTE_POINTS + 1 },
        (_, idx) => `${35 + idx * 0.01},139.7`
      ).join(";");
      expect(parsePointsQueryParam(tooMany)).toBeNull();

      expect(parsePointsQueryParam("35.5,abc;35.6,139.7")).toBeNull();
      expect(parsePointsQueryParam("35.5,139.7,10;35.6,139.7")).toBeNull();
      expect(parsePointsQueryParam("91.0,139.7;35.6,139.7")).toBeNull();
      expect(parsePointsQueryParam("35.5,181.0;35.6,139.7")).toBeNull();
      expect(parsePointsQueryParam("NaN,139.7;35.6,139.7")).toBeNull();
    });
  });

  describe("deduplicateAdjacentPoints & normalizeRouteWaypointsKey", () => {
    it("drops consecutive near-duplicate points and normalizes cache key", () => {
      const points = [
        { lat: 35.5182, lng: 139.7218 },
        { lat: 35.51822, lng: 139.72182 }, // ~3m away -> dropped
        { lat: 35.5458, lng: 139.6895 }, // > 3km away -> kept
      ];
      const deduped = deduplicateAdjacentPoints(points, 15);
      expect(deduped).toEqual([
        { lat: 35.5182, lng: 139.7218 },
        { lat: 35.5458, lng: 139.6895 },
      ]);
      expect(normalizeRouteWaypointsKey(deduped)).toBe(
        "35.5182,139.7218;35.5458,139.6895"
      );
    });
  });

  describe("decodeEncodedPolyline", () => {
    it("decodes Google/OSRM polyline5 standard test vector", () => {
      const decoded = decodeEncodedPolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@", 5);
      expect(decoded).toEqual([
        { lat: 38.5, lng: -120.2 },
        { lat: 40.7, lng: -120.95 },
        { lat: 43.252, lng: -126.453 },
      ]);
    });

    it("decodes Valhalla polyline6 points accurately", () => {
      const sample: LatLngPoint[] = [
        { lat: 35.518212, lng: 139.721834 },
        { lat: 35.532105, lng: 139.705421 },
        { lat: 35.545801, lng: 139.689512 },
      ];
      const encoded = encodeTestPolyline(sample, 6);
      const decoded = decodeEncodedPolyline(encoded, 6);
      expect(decoded).toEqual(sample);
    });

    it("handles empty or truncated input safely", () => {
      expect(decodeEncodedPolyline("", 5)).toEqual([]);
      expect(decodeEncodedPolyline("~~~", 5)).toEqual([]);
    });
  });

  describe("simplifyRoutePath", () => {
    it("preserves endpoints and caps vertex count", () => {
      const raw = Array.from({ length: 1200 }, (_, i) => ({
        lat: 35.5 + i * 0.0001,
        lng: 139.6 + i * 0.0001,
      }));
      const simplified = simplifyRoutePath(raw, 200);
      expect(simplified.length).toBeLessThanOrEqual(200);
      expect(simplified[0]).toEqual(raw[0]);
      expect(simplified[simplified.length - 1]).toEqual(raw[raw.length - 1]);

      expect(simplifyRoutePath(raw.slice(0, 10), 200).length).toBe(10);
    });
  });

  describe("OSRM helpers", () => {
    it("formats OSRM path in strict lng,lat order", () => {
      const pathStr = buildOsrmCoordinatesPath([
        { lat: 35.5182, lng: 139.7218 },
        { lat: 35.5458, lng: 139.6895 },
      ]);
      expect(pathStr).toBe("139.721800,35.518200;139.689500,35.545800");
    });

    it("parses valid OSRM route payload and rejects failures", () => {
      const poly5 = encodeTestPolyline(
        [
          { lat: 35.5182, lng: 139.7218 },
          { lat: 35.532, lng: 139.705 },
          { lat: 35.5458, lng: 139.6895 },
        ],
        5
      );
      const parsed = parseOsrmRouteResponse({
        code: "Ok",
        routes: [
          {
            geometry: poly5,
            distance: 4820.4,
            duration: 740.8,
            legs: [
              { distance: 2100.2, duration: 310.1 },
              { distance: 2720.2, duration: 430.7 },
            ],
          },
        ],
      });
      expect(parsed).not.toBeNull();
      expect(parsed?.path.length).toBe(3);
      expect(parsed?.distanceMeters).toBe(4820);
      expect(parsed?.durationSeconds).toBe(741);
      expect(parsed?.legs).toEqual([
        { distanceMeters: 2100, durationSeconds: 310 },
        { distanceMeters: 2720, durationSeconds: 431 },
      ]);

      expect(parseOsrmRouteResponse({ code: "NoRoute", routes: [] })).toBeNull();
      expect(parseOsrmRouteResponse(null)).toBeNull();
    });
  });

  describe("Valhalla helpers", () => {
    it("builds Valhalla request body with break locations", () => {
      const body = buildValhallaRouteRequestBody([
        { lat: 35.5182, lng: 139.7218 },
        { lat: 35.5458, lng: 139.6895 },
      ]);
      expect(body).toEqual({
        locations: [
          { lat: 35.5182, lon: 139.7218, type: "break" },
          { lat: 35.5458, lon: 139.6895, type: "break" },
        ],
        costing: "auto",
        directions_options: { units: "kilometers" },
      });
    });

    it("stitches multi-leg Valhalla polyline6 shapes without duplicate boundary vertices", () => {
      const leg1Shape = encodeTestPolyline(
        [
          { lat: 35.5182, lng: 139.7218 },
          { lat: 35.532, lng: 139.705 },
        ],
        6
      );
      const leg2Shape = encodeTestPolyline(
        [
          { lat: 35.532, lng: 139.705 },
          { lat: 35.5458, lng: 139.6895 },
        ],
        6
      );

      const parsed = parseValhallaRouteResponse({
        trip: {
          summary: { length: 5.4, time: 820 },
          legs: [
            { shape: leg1Shape, summary: { length: 2.5, time: 390 } },
            { shape: leg2Shape, summary: { length: 2.9, time: 430 } },
          ],
        },
      });

      expect(parsed).not.toBeNull();
      expect(parsed?.path).toEqual([
        { lat: 35.5182, lng: 139.7218 },
        { lat: 35.532, lng: 139.705 },
        { lat: 35.5458, lng: 139.6895 },
      ]);
      expect(parsed?.distanceMeters).toBe(5400);
      expect(parsed?.durationSeconds).toBe(820);
      expect(parsed?.legs).toEqual([
        { distanceMeters: 2500, durationSeconds: 390 },
        { distanceMeters: 2900, durationSeconds: 430 },
      ]);

      expect(parseValhallaRouteResponse({})).toBeNull();
    });
  });

  describe("buildStraightFallbackRoute & labels", () => {
    it("computes straight fallback estimation and Japanese distance/duration labels", () => {
      const fallback = buildStraightFallbackRoute([
        { lat: 35.5182, lng: 139.7218 },
        { lat: 35.5458, lng: 139.6895 },
      ]);
      expect(fallback.source).toBe("straight");
      expect(fallback.path.length).toBe(2);
      expect(fallback.legs.length).toBe(1);
      expect(fallback.distanceMeters).toBeGreaterThan(4000);
      expect(fallback.durationSeconds).toBeGreaterThan(300);

      expect(formatRouteDistanceLabel(420)).toBe("約400m");
      expect(formatRouteDistanceLabel(10)).toBe("約50m");
      expect(formatRouteDistanceLabel(14820)).toBe("14.8km");

      expect(formatRouteDurationLabel(25 * 60)).toBe("約25分");
      expect(formatRouteDurationLabel(60 * 60)).toBe("約1時間");
      expect(formatRouteDurationLabel(85 * 60)).toBe("約1時間25分");
    });
  });
});
