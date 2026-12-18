import { describe, expect, it } from "vitest";
import {
  buildOsrmCoordinatesPath,
  buildStraightFallbackRoute,
  buildValhallaRouteRequestBody,
  decodeEncodedPolyline,
  deduplicateAdjacentPoints,
  extractGoogleComputedRoute,
  extractGoogleDirectionsRoute,
  extractLatLngPoint,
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

  describe("simplifyRoutePath (iterative RDP)", () => {
    it("preserves sharp 90-degree corners while compressing collinear straight segments", () => {
      const legEast = Array.from({ length: 800 }, (_, i) => ({
        lat: 35.5,
        lng: 139.6 + i * 0.0001,
      }));
      const corner = { lat: 35.5, lng: 139.6 + 800 * 0.0001 };
      const legNorth = Array.from({ length: 800 }, (_, i) => ({
        lat: 35.5 + (i + 1) * 0.0001,
        lng: 139.6 + 800 * 0.0001,
      }));
      const combined = [...legEast, corner, ...legNorth]; // 1601 points

      const simplified = simplifyRoutePath(combined, 100);
      expect(simplified.length).toBeLessThanOrEqual(100);
      expect(simplified[0]).toEqual(combined[0]);
      expect(simplified[simplified.length - 1]).toEqual(
        combined[combined.length - 1]
      );
      expect(simplified).toContainEqual(corner);

      expect(simplifyRoutePath(combined.slice(0, 10), 200).length).toBe(10);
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

    it("parses valid OSRM route payload and selects shorter non-detour alternative within 12% duration", () => {
      const detourPoly5 = encodeTestPolyline(
        [
          { lat: 35.5182, lng: 139.7218 },
          { lat: 35.56, lng: 139.74 },
          { lat: 35.5458, lng: 139.6895 },
        ],
        5
      );
      const cleanPoly5 = encodeTestPolyline(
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
            // Fast on paper via highway detour, but nearly 2x longer
            geometry: detourPoly5,
            distance: 9200,
            duration: 600,
            legs: [{ distance: 9200, duration: 600 }],
          },
          {
            // Within +12% of fastest duration (<= 672s) and much shorter
            geometry: cleanPoly5,
            distance: 4820.4,
            duration: 640.8,
            legs: [
              { distance: 2100.2, duration: 300.1 },
              { distance: 2720.2, duration: 340.7 },
            ],
          },
        ],
      });
      expect(parsed).not.toBeNull();
      expect(parsed?.distanceMeters).toBe(4820);
      expect(parsed?.durationSeconds).toBe(641);
      expect(parsed?.legs).toEqual([
        { distanceMeters: 2100, durationSeconds: 300 },
        { distanceMeters: 2720, durationSeconds: 341 },
      ]);

      expect(parseOsrmRouteResponse({ code: "NoRoute", routes: [] })).toBeNull();
      expect(parseOsrmRouteResponse(null)).toBeNull();
    });
  });

  describe("Valhalla helpers", () => {
    it("builds Japan-tuned Valhalla request with search_filter and avoidTolls options", () => {
      const stdBody = buildValhallaRouteRequestBody([
        { lat: 35.5182, lng: 139.7218 },
        { lat: 35.5458, lng: 139.6895 },
      ]);
      expect(stdBody.locations).toEqual([
        {
          lat: 35.5182,
          lon: 139.7218,
          type: "break",
          search_filter: {
            max_road_class: "trunk",
            exclude_tunnel: true,
            exclude_ramp: true,
            exclude_closures: true,
          },
        },
        {
          lat: 35.5458,
          lon: 139.6895,
          type: "break",
          search_filter: {
            max_road_class: "trunk",
            exclude_tunnel: true,
            exclude_ramp: true,
            exclude_closures: true,
          },
        },
      ]);
      expect(stdBody.costing).toBe("auto");
      expect(stdBody.costing_options.auto.maneuver_penalty).toBe(18);
      expect(stdBody.costing_options.auto.alley_factor).toBe(8.0);
      expect(stdBody.costing_options.auto.use_tolls).toBe(0.55);

      const noTollBody = buildValhallaRouteRequestBody(
        [
          { lat: 35.5182, lng: 139.7218 },
          { lat: 35.5458, lng: 139.6895 },
        ],
        { avoidTolls: true, useSnapFilter: false }
      );
      expect(noTollBody.locations).toEqual([
        { lat: 35.5182, lon: 139.7218, type: "break" },
        { lat: 35.5458, lon: 139.6895, type: "break" },
      ]);
      expect(noTollBody.costing_options.auto.use_tolls).toBe(0.0);
      expect(noTollBody.costing_options.auto.toll_booth_penalty).toBe(1800);
      expect(noTollBody.costing_options.auto.use_highways).toBe(0.15);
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

  describe("Google Routes & Directions extractors", () => {
    it("extracts LatLng literals and Google Maps LatLng instances safely", () => {
      expect(extractLatLngPoint({ lat: 35.5, lng: 139.7 })).toEqual({
        lat: 35.5,
        lng: 139.7,
      });
      expect(
        extractLatLngPoint({ lat: () => 35.5182, lng: () => 139.7218 })
      ).toEqual({
        lat: 35.5182,
        lng: 139.7218,
      });
      expect(extractLatLngPoint({ lat: 95, lng: 139.7 })).toBeNull();
      expect(extractLatLngPoint(null)).toBeNull();
    });

    it("extracts Google computeRoutes output", () => {
      const computed = extractGoogleComputedRoute({
        path: [
          { lat: () => 35.5182, lng: () => 139.7218 },
          { lat: () => 35.532, lng: () => 139.705 },
          { lat: () => 35.5458, lng: () => 139.6895 },
        ],
        distanceMeters: 4850,
        durationMillis: 720_000,
        legs: [{ distanceMeters: 4850, durationMillis: 720_000 }],
      });

      expect(computed).toEqual({
        path: [
          { lat: 35.5182, lng: 139.7218 },
          { lat: 35.532, lng: 139.705 },
          { lat: 35.5458, lng: 139.6895 },
        ],
        distanceMeters: 4850,
        durationSeconds: 720,
        legs: [{ distanceMeters: 4850, durationSeconds: 720 }],
      });
    });

    it("stitches DirectionsService step paths deduplicating seam vertices and falls back to overview_path", () => {
      const stitched = extractGoogleDirectionsRoute({
        legs: [
          {
            distance: { value: 3200 },
            duration: { value: 480 },
            steps: [
              {
                path: [
                  { lat: () => 35.5182, lng: () => 139.7218 },
                  { lat: () => 35.532, lng: () => 139.705 },
                ],
              },
              {
                path: [
                  { lat: () => 35.532, lng: () => 139.705 },
                  { lat: () => 35.5458, lng: () => 139.6895 },
                ],
              },
            ],
          },
        ],
      });
      expect(stitched).toEqual({
        path: [
          { lat: 35.5182, lng: 139.7218 },
          { lat: 35.532, lng: 139.705 },
          { lat: 35.5458, lng: 139.6895 },
        ],
        distanceMeters: 3200,
        durationSeconds: 480,
        legs: [{ distanceMeters: 3200, durationSeconds: 480 }],
      });

      const overviewFallback = extractGoogleDirectionsRoute({
        legs: [{ distance: { value: 2100 }, duration: { value: 300 }, steps: [] }],
        overview_path: [
          { lat: 35.5182, lng: 139.7218 },
          { lat: 35.5458, lng: 139.6895 },
        ],
      });
      expect(overviewFallback?.path).toEqual([
        { lat: 35.5182, lng: 139.7218 },
        { lat: 35.5458, lng: 139.6895 },
      ]);
      expect(overviewFallback?.distanceMeters).toBe(2100);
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
