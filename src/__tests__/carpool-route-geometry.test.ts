import { describe, expect, it } from "vitest";
import {
  buildOsrmBearingsParam,
  buildOsrmCoordinatesPath,
  buildStraightFallbackRoute,
  buildValhallaRouteRequestBody,
  classifyRouteAnchorRole,
  decodeEncodedPolyline,
  deduplicateAdjacentPoints,
  detectHighwayWaypointAnomalies,
  extractGoogleComputedRoute,
  extractGoogleDirectionsRoute,
  extractLatLngPoint,
  formatRouteDistanceLabel,
  formatRouteDurationLabel,
  isRelaxedRouteCleanerForWaypoints,
  MAX_ROUTE_POINTS,
  normalizeRouteAnchorsCacheKey,
  normalizeRouteWaypointsKey,
  parseOsrmRouteResponse,
  parsePointsQueryParam,
  parseRolesQueryParam,
  parseValhallaRouteResponse,
  serializeRolesQueryParam,
  simplifyRoutePath,
  type LatLngPoint,
  type RouteAnchorPoint,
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
          radius: 60,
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
          radius: 60,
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
        { lat: 35.5182, lon: 139.7218, type: "break", radius: 60 },
        { lat: 35.5458, lon: 139.6895, type: "break", radius: 60 },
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

  describe("highway waypoint roles, query serialization, and OSRM bearings", () => {
    it("classifies JCT, IC, SA/PA including full-width variants while avoiding false positives", () => {
      expect(classifyRouteAnchorRole("海老名JCT", "waypoint")).toBe("jct");
      expect(classifyRouteAnchorRole("東京ＪＣＴ", "waypoint")).toBe("jct");
      expect(classifyRouteAnchorRole("美女木ジャンクション", "waypoint")).toBe(
        "jct"
      );
      expect(classifyRouteAnchorRole("川口JCT(東京方面)", "waypoint")).toBe(
        "jct"
      );

      expect(classifyRouteAnchorRole("用賀IC", "waypoint")).toBe("ic");
      expect(classifyRouteAnchorRole("東名川崎ＩＣ", "waypoint")).toBe("ic");
      expect(classifyRouteAnchorRole("川口西インター", "waypoint")).toBe("ic");
      expect(
        classifyRouteAnchorRole("横浜町田インターチェンジ", "waypoint")
      ).toBe("ic");
      expect(classifyRouteAnchorRole("三郷スマートIC", "waypoint")).toBe("ic");
      expect(classifyRouteAnchorRole("蓮田SIC", "waypoint")).toBe("ic");
      expect(classifyRouteAnchorRole("新宿出入口", "waypoint")).toBe("ic");
      expect(classifyRouteAnchorRole("渋谷ランプ", "waypoint")).toBe("ic");
      expect(classifyRouteAnchorRole("用賀料金所", "waypoint")).toBe("ic");

      expect(classifyRouteAnchorRole("海老名SA", "waypoint")).toBe("sa_pa");
      expect(classifyRouteAnchorRole("港北ＰＡ", "waypoint")).toBe("sa_pa");
      expect(
        classifyRouteAnchorRole("刈谷ハイウェイオアシス", "waypoint")
      ).toBe("sa_pa");
      expect(
        classifyRouteAnchorRole("談合坂サービスエリア", "waypoint")
      ).toBe("sa_pa");
      expect(
        classifyRouteAnchorRole("大黒パーキングエリア", "waypoint")
      ).toBe("sa_pa");

      // Negative false-positive checks
      expect(classifyRouteAnchorRole("CLINIC前", "waypoint")).toBe("via");
      expect(classifyRouteAnchorRole("PICNIC広場", "waypoint")).toBe("via");
      expect(classifyRouteAnchorRole("CENTRAL PARK", "waypoint")).toBe("via");
      expect(classifyRouteAnchorRole("OSAWAグラウンド", "waypoint")).toBe("via");
      expect(classifyRouteAnchorRole("USAカフェ", "waypoint")).toBe("via");
      expect(classifyRouteAnchorRole("APAホテル前", "waypoint")).toBe("via");
      expect(classifyRouteAnchorRole("インターネットカフェ", "waypoint")).toBe(
        "via"
      );
      expect(classifyRouteAnchorRole("桜本小学校 正門前", "origin")).toBe(
        "endpoint"
      );
      expect(
        classifyRouteAnchorRole("多摩川緑地野球場 第1駐車場", "destination")
      ).toBe("endpoint");
    });

    it("serializes/parses roles query params, preserves roles on dedup, and generates role-aware cache keys", () => {
      const roles = ["endpoint", "ic", "jct", "endpoint"] as const;
      const serialized = serializeRolesQueryParam(roles);
      expect(serialized).toBe("endpoint,ic,jct,endpoint");
      expect(parseRolesQueryParam(serialized, 4)).toEqual([
        "endpoint",
        "ic",
        "jct",
        "endpoint",
      ]);
      expect(parseRolesQueryParam(serialized, 3)).toBeNull();
      expect(parseRolesQueryParam("endpoint,invalid,endpoint", 3)).toBeNull();
      expect(parseRolesQueryParam("", 0)).toBeNull();

      const anchors: RouteAnchorPoint[] = [
        { lat: 35.5, lng: 139.6, role: "endpoint" },
        { lat: 35.50002, lng: 139.60002, role: "via" }, // dropped
        { lat: 35.55, lng: 139.65, role: "jct" },
        { lat: 35.6, lng: 139.7, role: "endpoint" },
      ];
      const deduped = deduplicateAdjacentPoints(anchors, 15);
      expect(deduped).toEqual([
        { lat: 35.5, lng: 139.6, role: "endpoint" },
        { lat: 35.55, lng: 139.65, role: "jct" },
        { lat: 35.6, lng: 139.7, role: "endpoint" },
      ]);

      expect(normalizeRouteAnchorsCacheKey(deduped)).toBe(
        "35.5000,139.6000;35.5500,139.6500;35.6000,139.7000|endpoint,jct,endpoint"
      );
      expect(
        normalizeRouteAnchorsCacheKey([
          { lat: 35.5, lng: 139.6, role: "endpoint" },
          { lat: 35.55, lng: 139.65, role: "via" },
          { lat: 35.6, lng: 139.7, role: "endpoint" },
        ])
      ).toBe("35.5000,139.6000;35.5500,139.6500;35.6000,139.7000");
    });

    it("builds role-specific Valhalla through/radius/search_filter options for IC/JCT/SA_PA/via", () => {
      const mixedAnchors: RouteAnchorPoint[] = [
        { lat: 35.4, lng: 139.5, role: "endpoint" },
        { lat: 35.45, lng: 139.55, role: "ic" },
        { lat: 35.5, lng: 139.6, role: "jct" },
        { lat: 35.52, lng: 139.65, role: "sa_pa" },
        { lat: 35.54, lng: 139.68, role: "via" },
        { lat: 35.56, lng: 139.7, role: "endpoint" },
      ];

      const body = buildValhallaRouteRequestBody(mixedAnchors);
      expect(body.locations[0]).toEqual({
        lat: 35.4,
        lon: 139.5,
        type: "break",
        radius: 60,
        search_filter: {
          max_road_class: "trunk",
          exclude_tunnel: true,
          exclude_ramp: true,
          exclude_closures: true,
        },
      });
      expect(body.locations[1]).toEqual({
        lat: 35.45,
        lon: 139.55,
        type: "through",
        radius: 350,
        rank_candidates: false,
        search_filter: {
          min_road_class: "secondary",
          exclude_tunnel: false,
          exclude_ramp: false,
          exclude_closures: true,
        },
      });
      expect(body.locations[2]).toEqual({
        lat: 35.5,
        lon: 139.6,
        type: "through",
        radius: 350,
        rank_candidates: false,
        search_filter: {
          min_road_class: "trunk",
          exclude_tunnel: false,
          exclude_ramp: false,
          exclude_closures: true,
        },
      });
      expect(body.locations[3]).toEqual({
        lat: 35.52,
        lon: 139.65,
        type: "through",
        radius: 300,
        rank_candidates: false,
        search_filter: {
          exclude_tunnel: false,
          exclude_ramp: false,
          exclude_closures: true,
        },
      });
      expect(body.locations[4]).toEqual({
        lat: 35.54,
        lon: 139.68,
        type: "through",
        radius: 120,
        rank_candidates: false,
        search_filter: {
          max_road_class: "trunk",
          exclude_tunnel: true,
          exclude_ramp: true,
          exclude_closures: true,
        },
      });
      expect(body.locations[5].type).toBe("break");
      expect(body.locations[5].radius).toBe(60);

      expect(body.costing_options.auto.use_highways).toBe(0.95);
      expect(body.costing_options.auto.use_tolls).toBe(0.9);
      expect(body.costing_options.auto.toll_booth_penalty).toBe(0);

      const noFilterBody = buildValhallaRouteRequestBody(mixedAnchors, {
        useSnapFilter: false,
      });
      expect(noFilterBody.locations[1].search_filter).toBeUndefined();
      expect(noFilterBody.locations[1].type).toBe("through");
      expect(noFilterBody.locations[1].radius).toBe(350);
      expect(noFilterBody.locations[1].rank_candidates).toBe(false);
    });

    it("emits OSRM bearings only on straight-through highway waypoints", () => {
      // Straight northeast through IC, then 90-degree turn southeast at JCT
      const anchors: RouteAnchorPoint[] = [
        { lat: 35.4, lng: 139.4, role: "endpoint" },
        { lat: 35.5, lng: 139.5, role: "ic" },
        { lat: 35.6, lng: 139.6, role: "jct" },
        { lat: 35.5, lng: 139.7, role: "endpoint" },
      ];
      const bearings = buildOsrmBearingsParam(anchors);
      expect(bearings).not.toBeNull();
      const parts = bearings!.split(";");
      expect(parts.length).toBe(4);
      expect(parts[0]).toBe("");
      expect(parts[1]).toMatch(/^\d+,65$/); // straight-through IC
      expect(parts[2]).toBe(""); // 90-degree turning JCT left unconstrained
      expect(parts[3]).toBe("");

      // No straight-through highway waypoint -> null
      expect(
        buildOsrmBearingsParam([
          { lat: 35.4, lng: 139.4, role: "endpoint" },
          { lat: 35.5, lng: 139.5, role: "via" },
          { lat: 35.6, lng: 139.6, role: "endpoint" },
        ])
      ).toBeNull();
      expect(
        buildOsrmBearingsParam([
          { lat: 35.4, lng: 139.4, role: "endpoint" },
          { lat: 35.6, lng: 139.6, role: "jct" },
          { lat: 35.4, lng: 139.8, role: "endpoint" },
        ])
      ).toBeNull();
    });
  });

  describe("highway snap-loop anomaly detection & corridor repair guard", () => {
    it("allows clean 90-degree JCT turn and compact 160m spiral ramps without false positives", () => {
      // Clean 90-degree JCT transition
      const cleanAnchors: RouteAnchorPoint[] = [
        { lat: 35.45, lng: 139.5, role: "endpoint" },
        { lat: 35.5, lng: 139.5, role: "jct" },
        { lat: 35.5, lng: 139.55, role: "endpoint" },
      ];
      const cleanPath: LatLngPoint[] = [
        { lat: 35.45, lng: 139.5 },
        { lat: 35.475, lng: 139.5 },
        { lat: 35.498, lng: 139.5 },
        { lat: 35.5, lng: 139.502 },
        { lat: 35.5, lng: 139.525 },
        { lat: 35.5, lng: 139.55 },
      ];
      expect(detectHighwayWaypointAnomalies(cleanPath, cleanAnchors)).toEqual({
        hasAnomaly: false,
        flaggedAnchorIndices: [],
        hasBacktrackLoop: false,
        hasWaypointHairpin: false,
      });

      // Ohashi JCT style 160m-radius spiral ramp (~1000m loop inside 320m diameter)
      const spiralCenter = { lat: 35.6505, lng: 139.6835 };
      const dLatPerMeter = 1 / 111_320;
      const dLngPerMeter =
        1 / (111_320 * Math.cos((spiralCenter.lat * Math.PI) / 180));
      const rMeters = 160;
      const spiralPoints: LatLngPoint[] = [];
      for (let step = 0; step <= 24; step++) {
        const theta = (step / 24) * 2 * Math.PI;
        spiralPoints.push({
          lat: spiralCenter.lat + Math.sin(theta) * rMeters * dLatPerMeter,
          lng: spiralCenter.lng + Math.cos(theta) * rMeters * dLngPerMeter,
        });
      }
      const spiralRoute: LatLngPoint[] = [
        { lat: 35.63, lng: 139.68 },
        { lat: 35.642, lng: 139.682 },
        ...spiralPoints,
        { lat: 35.652, lng: 139.705 },
      ];
      const spiralAnchors: RouteAnchorPoint[] = [
        { lat: 35.63, lng: 139.68, role: "endpoint" },
        spiralCenter,
        { lat: 35.652, lng: 139.705, role: "endpoint" },
      ].map((p, idx) =>
        idx === 1 ? { ...p, role: "jct" as const } : (p as RouteAnchorPoint)
      );

      expect(
        detectHighwayWaypointAnomalies(spiralRoute, spiralAnchors).hasAnomaly
      ).toBe(false);
    });

    it("detects 3km opposite-carriageway U-turn loop past a JCT and sharp 180-deg hairpin at an IC", () => {
      // Opposite-carriageway lollipop U-turn loop (~3.2km excursion past JCT at 35.50, 139.50)
      const jctAnchor: RouteAnchorPoint = {
        lat: 35.5,
        lng: 139.5,
        role: "jct",
      };
      const anchorsWithLoop: RouteAnchorPoint[] = [
        { lat: 35.46, lng: 139.5, role: "endpoint" },
        jctAnchor,
        { lat: 35.5, lng: 139.55, role: "endpoint" },
      ];
      const lollipopPath: LatLngPoint[] = [
        { lat: 35.46, lng: 139.5 },
        { lat: 35.48, lng: 139.5 },
        { lat: 35.5, lng: 139.5 },
        { lat: 35.515, lng: 139.5 }, // overshoot 1.6km past JCT
        { lat: 35.515, lng: 139.501 }, // U-turn at next IC (~90m offset)
        { lat: 35.5, lng: 139.501 }, // return past JCT opposite lane
        { lat: 35.5, lng: 139.525 },
        { lat: 35.5, lng: 139.55 },
      ];
      const loopReport = detectHighwayWaypointAnomalies(
        lollipopPath,
        anchorsWithLoop
      );
      expect(loopReport.hasAnomaly).toBe(true);
      expect(loopReport.hasBacktrackLoop).toBe(true);
      expect(loopReport.flaggedAnchorIndices).toContain(1);

      // Sharp 180-degree hairpin spike (~400m out and back) right at an IC
      const icAnchor: RouteAnchorPoint = {
        lat: 35.52,
        lng: 139.52,
        role: "ic",
      };
      const hairpinAnchors: RouteAnchorPoint[] = [
        { lat: 35.48, lng: 139.52, role: "endpoint" },
        icAnchor,
        { lat: 35.55, lng: 139.52, role: "endpoint" },
      ];
      const hairpinPath: LatLngPoint[] = [
        { lat: 35.48, lng: 139.52 },
        { lat: 35.505, lng: 139.52 },
        { lat: 35.514, lng: 139.52 },
        { lat: 35.5165, lng: 139.52 }, // neck before spike
        { lat: 35.52, lng: 139.52 }, // spike peak at wrong carriageway (~390m)
        { lat: 35.5165, lng: 139.5205 }, // U-turn back (~45m offset)
        { lat: 35.535, lng: 139.5205 },
        { lat: 35.55, lng: 139.5205 },
      ];
      const hairpinReport = detectHighwayWaypointAnomalies(
        hairpinPath,
        hairpinAnchors
      );
      expect(hairpinReport.hasAnomaly).toBe(true);
      expect(hairpinReport.hasWaypointHairpin).toBe(true);
      expect(hairpinReport.flaggedAnchorIndices).toContain(1);
    });

    it("validates corridor alignment and monotonic order in isRelaxedRouteCleanerForWaypoints", () => {
      const origin: RouteAnchorPoint = {
        lat: 35.46,
        lng: 139.5,
        role: "endpoint",
      };
      const ic1: RouteAnchorPoint = { lat: 35.5, lng: 139.5, role: "ic" };
      const jct2: RouteAnchorPoint = {
        lat: 35.52,
        lng: 139.54,
        role: "jct",
      };
      const dest: RouteAnchorPoint = {
        lat: 35.54,
        lng: 139.58,
        role: "endpoint",
      };
      const allAnchors = [origin, ic1, jct2, dest];

      const loopedOriginal = {
        path: [
          origin,
          ic1,
          { lat: 35.515, lng: 139.5 },
          { lat: 35.515, lng: 139.501 },
          { lat: 35.5, lng: 139.501 },
          jct2,
          dest,
        ],
        distanceMeters: 16_000,
        durationSeconds: 900,
        legs: [],
      };

      const cleanRelaxed = {
        path: [
          origin,
          { lat: 35.5005, lng: 139.5005 }, // within 80m of ic1
          { lat: 35.5205, lng: 139.5405 }, // within 80m of jct2 after ic1
          dest,
        ],
        distanceMeters: 12_500,
        durationSeconds: 650,
        legs: [],
      };

      expect(
        isRelaxedRouteCleanerForWaypoints({
          originalRoute: loopedOriginal,
          relaxedRoute: cleanRelaxed,
          omittedAnchors: [ic1, jct2],
          allAnchors,
          originalHadAnomaly: true,
        })
      ).toBe(true);

      // Drifts > 900m off the chosen JCT corridor -> rejected
      const wrongCorridor = {
        path: [
          origin,
          { lat: 35.5005, lng: 139.5005 },
          { lat: 35.54, lng: 139.5 }, // > 3.5km away from jct2
          dest,
        ],
        distanceMeters: 12_000,
        durationSeconds: 620,
        legs: [],
      };
      expect(
        isRelaxedRouteCleanerForWaypoints({
          originalRoute: loopedOriginal,
          relaxedRoute: wrongCorridor,
          omittedAnchors: [ic1, jct2],
          allAnchors,
          originalHadAnomaly: true,
        })
      ).toBe(false);

      // Passes jct2 BEFORE ic1 (wrong order) -> rejected
      const reversedOrder = {
        path: [
          origin,
          { lat: 35.5205, lng: 139.5405 }, // near jct2 first!
          { lat: 35.5005, lng: 139.5005 }, // near ic1 second!
          dest,
        ],
        distanceMeters: 12_500,
        durationSeconds: 650,
        legs: [],
      };
      expect(
        isRelaxedRouteCleanerForWaypoints({
          originalRoute: loopedOriginal,
          relaxedRoute: reversedOrder,
          omittedAnchors: [ic1, jct2],
          allAnchors,
          originalHadAnomaly: true,
        })
      ).toBe(false);
    });
  });
});
