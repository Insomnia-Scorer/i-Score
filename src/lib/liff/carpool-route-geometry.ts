// filepath: src/lib/liff/carpool-route-geometry.ts

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface RouteLegSummary {
  distanceMeters: number;
  durationSeconds: number;
}

export type RoadRouteSource =
  | "google_routes"
  | "google_directions"
  | "valhalla"
  | "osrm"
  | "straight";

export interface RoadRouteGeometryResult {
  path: LatLngPoint[];
  distanceMeters: number;
  durationSeconds: number;
  legs: RouteLegSummary[];
  source: RoadRouteSource;
}

export const MIN_ROUTE_POINTS = 2;
export const MAX_ROUTE_POINTS = 10;
export const DEFAULT_MAX_SIMPLIFIED_PATH_POINTS = 900;

function isValidLatLngPoint(pt: LatLngPoint): boolean {
  return (
    Number.isFinite(pt.lat) &&
    Number.isFinite(pt.lng) &&
    pt.lat >= -90 &&
    pt.lat <= 90 &&
    pt.lng >= -180 &&
    pt.lng <= 180
  );
}

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371_000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function parsePointsQueryParam(
  raw: string | null | undefined
): LatLngPoint[] | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const segments = trimmed.split(";");
  if (
    segments.length < MIN_ROUTE_POINTS ||
    segments.length > MAX_ROUTE_POINTS
  ) {
    return null;
  }

  const result: LatLngPoint[] = [];
  for (const seg of segments) {
    const cleanSeg = seg.trim();
    if (!cleanSeg) return null;
    const parts = cleanSeg.split(",");
    if (parts.length !== 2) return null;
    const latStr = parts[0].trim();
    const lngStr = parts[1].trim();
    if (!latStr || !lngStr) return null;

    const lat = Number(latStr);
    const lng = Number(lngStr);
    const pt = { lat, lng };
    if (!isValidLatLngPoint(pt)) {
      return null;
    }
    result.push(pt);
  }

  return result;
}

export function deduplicateAdjacentPoints(
  points: ReadonlyArray<LatLngPoint>,
  minDistanceMeters = 15
): LatLngPoint[] {
  if (points.length === 0) return [];
  const result: LatLngPoint[] = [{ lat: points[0].lat, lng: points[0].lng }];
  for (let i = 1; i < points.length; i++) {
    const curr = points[i];
    const prev = result[result.length - 1];
    if (haversineMeters(prev, curr) >= minDistanceMeters) {
      result.push({ lat: curr.lat, lng: curr.lng });
    }
  }
  return result;
}

export function normalizeRouteWaypointsKey(
  points: ReadonlyArray<LatLngPoint>
): string {
  return points
    .map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`)
    .join(";");
}

export function decodeEncodedPolyline(
  encoded: string,
  precision: 5 | 6 = 5
): LatLngPoint[] {
  if (typeof encoded !== "string" || encoded.length === 0) {
    return [];
  }

  const factor = precision === 6 ? 1e6 : 1e5;
  const points: LatLngPoint[] = [];
  const len = encoded.length;
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let shift = 0;
    let result = 0;
    let b = 0;
    let truncated = false;

    do {
      if (index >= len || shift > 35) {
        truncated = true;
        break;
      }
      b = encoded.charCodeAt(index++) - 63;
      if (b < 0) {
        truncated = true;
        break;
      }
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);

    if (truncated) break;
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    truncated = false;

    do {
      if (index >= len || shift > 35) {
        truncated = true;
        break;
      }
      b = encoded.charCodeAt(index++) - 63;
      if (b < 0) {
        truncated = true;
        break;
      }
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);

    if (truncated) break;
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    const pt = {
      lat: Math.round((lat / factor) * 1e6) / 1e6,
      lng: Math.round((lng / factor) * 1e6) / 1e6,
    };
    if (!isValidLatLngPoint(pt)) {
      return [];
    }
    points.push(pt);
  }

  return points;
}

function perpendicularSegmentDistanceDeg(
  p: LatLngPoint,
  a: LatLngPoint,
  b: LatLngPoint
): number {
  const midLatRad = (((a.lat + b.lat) * 0.5) * Math.PI) / 180;
  const cosLat = Math.max(0.1, Math.cos(midLatRad));
  const ax = a.lng * cosLat;
  const ay = a.lat;
  const bx = b.lng * cosLat;
  const by = b.lat;
  const px = p.lng * cosLat;
  const py = p.lat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)
  );
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function rdpSimplify(
  points: ReadonlyArray<LatLngPoint>,
  epsilon: number
): LatLngPoint[] {
  const n = points.length;
  if (n <= 2) {
    return points.map((p) => ({ lat: p.lat, lng: p.lng }));
  }

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];

  while (stack.length > 0) {
    const pair = stack.pop()!;
    const start = pair[0];
    const end = pair[1];
    if (end - start <= 1) continue;

    let maxDist = 0;
    let maxIdx = -1;
    const a = points[start];
    const b = points[end];

    for (let i = start + 1; i < end; i++) {
      const dist = perpendicularSegmentDistanceDeg(points[i], a, b);
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }

    if (maxDist > epsilon && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: LatLngPoint[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) {
      out.push({ lat: points[i].lat, lng: points[i].lng });
    }
  }
  return out;
}

function decimateUniformKeepingEndpoints(
  points: ReadonlyArray<LatLngPoint>,
  limit: number
): LatLngPoint[] {
  if (points.length <= limit) {
    return points.map((p) => ({ lat: p.lat, lng: p.lng }));
  }
  const out: LatLngPoint[] = [{ lat: points[0].lat, lng: points[0].lng }];
  const step = (points.length - 1) / (limit - 1);
  let lastIdx = 0;

  for (let i = 1; i < limit - 1; i++) {
    const idx = Math.round(i * step);
    if (idx > lastIdx && idx < points.length - 1) {
      out.push({ lat: points[idx].lat, lng: points[idx].lng });
      lastIdx = idx;
    }
  }

  const tail = points[points.length - 1];
  out.push({ lat: tail.lat, lng: tail.lng });
  return out;
}

export function simplifyRoutePath(
  points: ReadonlyArray<LatLngPoint>,
  maxPoints = DEFAULT_MAX_SIMPLIFIED_PATH_POINTS
): LatLngPoint[] {
  if (points.length === 0) return [];
  const limit = Math.max(2, Math.floor(maxPoints));
  if (points.length <= limit) {
    return points.map((p) => ({ lat: p.lat, lng: p.lng }));
  }

  let epsilon = 0.00003; // 約3m相当
  let simplified = rdpSimplify(points, epsilon);

  for (let iter = 0; iter < 12 && simplified.length > limit; iter++) {
    epsilon *= 2;
    simplified = rdpSimplify(points, epsilon);
  }

  if (simplified.length > limit) {
    return decimateUniformKeepingEndpoints(simplified, limit);
  }
  return simplified;
}

/**
 * OSRM API は `lng,lat` 順で座標を受け取る点に注意
 */
export function buildOsrmCoordinatesPath(
  points: ReadonlyArray<LatLngPoint>
): string {
  return points
    .map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
    .join(";");
}

export function parseOsrmRouteResponse(
  payload: unknown
): Omit<RoadRouteGeometryResult, "source"> | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  if (obj.code !== "Ok" || !Array.isArray(obj.routes) || obj.routes.length === 0) {
    return null;
  }

  interface OsrmCandidate {
    decoded: LatLngPoint[];
    distanceMeters: number;
    durationSeconds: number;
    legs: RouteLegSummary[];
  }

  const candidates: OsrmCandidate[] = [];

  for (const route of obj.routes) {
    if (!route || typeof route !== "object") continue;
    const r = route as Record<string, unknown>;
    if (typeof r.geometry !== "string" || !r.geometry) continue;

    const decoded = decodeEncodedPolyline(r.geometry, 5);
    if (decoded.length < 2) continue;

    const legs: RouteLegSummary[] = Array.isArray(r.legs)
      ? r.legs
          .map((leg): RouteLegSummary | null => {
            if (!leg || typeof leg !== "object") return null;
            const l = leg as Record<string, unknown>;
            const d =
              typeof l.distance === "number" && Number.isFinite(l.distance)
                ? Math.max(0, Math.round(l.distance))
                : 0;
            const t =
              typeof l.duration === "number" && Number.isFinite(l.duration)
                ? Math.max(0, Math.round(l.duration))
                : 0;
            return { distanceMeters: d, durationSeconds: t };
          })
          .filter((item): item is RouteLegSummary => Boolean(item))
      : [];

    const legsDistSum = legs.reduce((acc, l) => acc + l.distanceMeters, 0);
    const legsDurSum = legs.reduce((acc, l) => acc + l.durationSeconds, 0);

    const distanceMeters =
      typeof r.distance === "number" && Number.isFinite(r.distance)
        ? Math.max(0, Math.round(r.distance))
        : legsDistSum;
    const durationSeconds =
      typeof r.duration === "number" && Number.isFinite(r.duration)
        ? Math.max(0, Math.round(r.duration))
        : legsDurSum;

    candidates.push({
      decoded,
      distanceMeters,
      durationSeconds,
      legs,
    });
  }

  if (candidates.length === 0) return null;

  const minDuration = Math.min(...candidates.map((c) => c.durationSeconds));
  const durationCeiling =
    minDuration > 0 ? minDuration * 1.12 : Number.POSITIVE_INFINITY;
  const reasonable = candidates.filter(
    (c) => c.durationSeconds <= durationCeiling
  );
  const pool = reasonable.length > 0 ? reasonable : candidates;
  const best = pool.reduce((prev, curr) => {
    if (curr.distanceMeters !== prev.distanceMeters) {
      return curr.distanceMeters < prev.distanceMeters ? curr : prev;
    }
    return curr.durationSeconds < prev.durationSeconds ? curr : prev;
  });

  const path = simplifyRoutePath(best.decoded, DEFAULT_MAX_SIMPLIFIED_PATH_POINTS);
  if (path.length < 2) return null;

  return {
    path,
    distanceMeters: best.distanceMeters,
    durationSeconds: best.durationSeconds,
    legs: best.legs,
  };
}

export interface ValhallaRouteOptions {
  avoidTolls?: boolean;
  useSnapFilter?: boolean;
}

export interface ValhallaLocationEntry {
  lat: number;
  lon: number;
  type: "break";
  search_filter?: {
    max_road_class: "trunk";
    exclude_tunnel: boolean;
    exclude_ramp: boolean;
    exclude_closures: boolean;
  };
}

export interface ValhallaRouteRequestBody {
  locations: ValhallaLocationEntry[];
  costing: "auto";
  costing_options: {
    auto: {
      maneuver_penalty: number;
      alley_factor: number;
      service_penalty: number;
      service_factor: number;
      destination_only_penalty: number;
      exclude_unpaved: boolean;
      use_highways: number;
      use_tolls: number;
      toll_booth_penalty: number;
      shortest: boolean;
    };
  };
  directions_options: { units: "kilometers" };
}

export function buildValhallaRouteRequestBody(
  points: ReadonlyArray<LatLngPoint>,
  options?: ValhallaRouteOptions
): ValhallaRouteRequestBody {
  const avoidTolls = Boolean(options?.avoidTolls);
  const useSnapFilter = options?.useSnapFilter ?? true;

  return {
    locations: points.map((p) => {
      const base: ValhallaLocationEntry = {
        lat: p.lat,
        lon: p.lng,
        type: "break",
      };
      if (useSnapFilter) {
        base.search_filter = {
          max_road_class: "trunk",
          exclude_tunnel: true,
          exclude_ramp: true,
          exclude_closures: true,
        };
      }
      return base;
    }),
    costing: "auto",
    costing_options: {
      auto: {
        maneuver_penalty: 18,
        alley_factor: 8.0,
        service_penalty: 35,
        service_factor: 3.0,
        destination_only_penalty: 300,
        exclude_unpaved: true,
        use_highways: avoidTolls ? 0.15 : 0.85,
        use_tolls: avoidTolls ? 0.0 : 0.55,
        toll_booth_penalty: avoidTolls ? 1800 : 30,
        shortest: false,
      },
    },
    directions_options: { units: "kilometers" },
  };
}

export function parseValhallaRouteResponse(
  payload: unknown
): Omit<RoadRouteGeometryResult, "source"> | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const trip = obj.trip;
  if (!trip || typeof trip !== "object") return null;
  const tripObj = trip as Record<string, unknown>;

  if (!Array.isArray(tripObj.legs) || tripObj.legs.length === 0) {
    return null;
  }

  const combinedPath: LatLngPoint[] = [];
  const legs: RouteLegSummary[] = [];

  for (const rawLeg of tripObj.legs) {
    if (!rawLeg || typeof rawLeg !== "object") return null;
    const legObj = rawLeg as Record<string, unknown>;
    if (typeof legObj.shape !== "string" || !legObj.shape) return null;

    const decodedLeg = decodeEncodedPolyline(legObj.shape, 6);
    if (decodedLeg.length < 2) return null;

    for (let i = 0; i < decodedLeg.length; i++) {
      const pt = decodedLeg[i];
      if (
        combinedPath.length > 0 &&
        i === 0 &&
        haversineMeters(combinedPath[combinedPath.length - 1], pt) < 1
      ) {
        continue;
      }
      combinedPath.push(pt);
    }

    const legSummary =
      legObj.summary && typeof legObj.summary === "object"
        ? (legObj.summary as Record<string, unknown>)
        : null;
    const km =
      legSummary &&
      typeof legSummary.length === "number" &&
      Number.isFinite(legSummary.length)
        ? Math.max(0, legSummary.length)
        : 0;
    const sec =
      legSummary &&
      typeof legSummary.time === "number" &&
      Number.isFinite(legSummary.time)
        ? Math.max(0, Math.round(legSummary.time))
        : 0;

    legs.push({
      distanceMeters: Math.round(km * 1000),
      durationSeconds: sec,
    });
  }

  const path = simplifyRoutePath(
    combinedPath,
    DEFAULT_MAX_SIMPLIFIED_PATH_POINTS
  );
  if (path.length < 2) return null;

  const tripSummary =
    tripObj.summary && typeof tripObj.summary === "object"
      ? (tripObj.summary as Record<string, unknown>)
      : null;
  const legsDistSum = legs.reduce((acc, l) => acc + l.distanceMeters, 0);
  const legsDurSum = legs.reduce((acc, l) => acc + l.durationSeconds, 0);

  const distanceMeters =
    tripSummary &&
    typeof tripSummary.length === "number" &&
    Number.isFinite(tripSummary.length)
      ? Math.max(0, Math.round(tripSummary.length * 1000))
      : legsDistSum;
  const durationSeconds =
    tripSummary &&
    typeof tripSummary.time === "number" &&
    Number.isFinite(tripSummary.time)
      ? Math.max(0, Math.round(tripSummary.time))
      : legsDurSum;

  return {
    path,
    distanceMeters,
    durationSeconds,
    legs,
  };
}

export function extractLatLngPoint(raw: unknown): LatLngPoint | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  let lat: unknown;
  let lng: unknown;

  if (typeof obj.lat === "function" && typeof obj.lng === "function") {
    lat = (obj.lat as () => unknown)();
    lng = (obj.lng as () => unknown)();
  } else {
    lat = obj.lat;
    lng = obj.lng;
  }

  if (typeof lat !== "number" || typeof lng !== "number") return null;
  const pt = { lat, lng };
  return isValidLatLngPoint(pt) ? pt : null;
}

export function extractGoogleComputedRoute(
  rawRoute: unknown
): Omit<RoadRouteGeometryResult, "source"> | null {
  if (!rawRoute || typeof rawRoute !== "object") return null;
  const r = rawRoute as Record<string, unknown>;

  const rawPath: LatLngPoint[] = [];
  if (Array.isArray(r.path)) {
    for (const item of r.path) {
      const pt = extractLatLngPoint(item);
      if (pt) rawPath.push(pt);
    }
  }

  const legs: RouteLegSummary[] = [];
  if (Array.isArray(r.legs)) {
    for (const rawLeg of r.legs) {
      if (!rawLeg || typeof rawLeg !== "object") continue;
      const l = rawLeg as Record<string, unknown>;
      const legDist =
        typeof l.distanceMeters === "number" &&
        Number.isFinite(l.distanceMeters)
          ? Math.max(0, Math.round(l.distanceMeters))
          : 0;
      const legDur =
        typeof l.durationMillis === "number" &&
        Number.isFinite(l.durationMillis)
          ? Math.max(0, Math.round(l.durationMillis / 1000))
          : 0;
      legs.push({ distanceMeters: legDist, durationSeconds: legDur });

      if (rawPath.length < 2 && Array.isArray(l.path)) {
        for (let i = 0; i < l.path.length; i++) {
          const pt = extractLatLngPoint(l.path[i]);
          if (!pt) continue;
          if (
            rawPath.length > 0 &&
            haversineMeters(rawPath[rawPath.length - 1], pt) < 1
          ) {
            continue;
          }
          rawPath.push(pt);
        }
      }
    }
  }

  if (rawPath.length < 2) return null;

  const path = simplifyRoutePath(rawPath, DEFAULT_MAX_SIMPLIFIED_PATH_POINTS);
  if (path.length < 2) return null;

  const legsDistSum = legs.reduce((acc, l) => acc + l.distanceMeters, 0);
  const legsDurSum = legs.reduce((acc, l) => acc + l.durationSeconds, 0);

  const distanceMeters =
    typeof r.distanceMeters === "number" && Number.isFinite(r.distanceMeters)
      ? Math.max(0, Math.round(r.distanceMeters))
      : legsDistSum;
  const durationSeconds =
    typeof r.durationMillis === "number" && Number.isFinite(r.durationMillis)
      ? Math.max(0, Math.round(r.durationMillis / 1000))
      : legsDurSum;

  return {
    path,
    distanceMeters,
    durationSeconds,
    legs,
  };
}

export function extractGoogleDirectionsRoute(
  rawRoute: unknown
): Omit<RoadRouteGeometryResult, "source"> | null {
  if (!rawRoute || typeof rawRoute !== "object") return null;
  const r = rawRoute as Record<string, unknown>;

  const combinedPath: LatLngPoint[] = [];
  const legs: RouteLegSummary[] = [];

  if (Array.isArray(r.legs)) {
    for (const rawLeg of r.legs) {
      if (!rawLeg || typeof rawLeg !== "object") continue;
      const l = rawLeg as Record<string, unknown>;

      const distObj =
        l.distance && typeof l.distance === "object"
          ? (l.distance as Record<string, unknown>)
          : null;
      const durObj =
        l.duration && typeof l.duration === "object"
          ? (l.duration as Record<string, unknown>)
          : null;

      const legDist =
        distObj &&
        typeof distObj.value === "number" &&
        Number.isFinite(distObj.value)
          ? Math.max(0, Math.round(distObj.value))
          : 0;
      const legDur =
        durObj &&
        typeof durObj.value === "number" &&
        Number.isFinite(durObj.value)
          ? Math.max(0, Math.round(durObj.value))
          : 0;
      legs.push({ distanceMeters: legDist, durationSeconds: legDur });

      if (Array.isArray(l.steps)) {
        for (const rawStep of l.steps) {
          if (!rawStep || typeof rawStep !== "object") continue;
          const s = rawStep as Record<string, unknown>;
          const stepArr = Array.isArray(s.path)
            ? s.path
            : Array.isArray(s.lat_lngs)
            ? s.lat_lngs
            : [];
          for (const vertex of stepArr) {
            const pt = extractLatLngPoint(vertex);
            if (!pt) continue;
            if (
              combinedPath.length > 0 &&
              haversineMeters(combinedPath[combinedPath.length - 1], pt) < 1
            ) {
              continue;
            }
            combinedPath.push(pt);
          }
        }
      }
    }
  }

  if (combinedPath.length < 2 && Array.isArray(r.overview_path)) {
    combinedPath.length = 0;
    for (const vertex of r.overview_path) {
      const pt = extractLatLngPoint(vertex);
      if (pt) combinedPath.push(pt);
    }
  }

  if (combinedPath.length < 2) return null;

  const path = simplifyRoutePath(
    combinedPath,
    DEFAULT_MAX_SIMPLIFIED_PATH_POINTS
  );
  if (path.length < 2) return null;

  const distanceMeters = legs.reduce((acc, l) => acc + l.distanceMeters, 0);
  const durationSeconds = legs.reduce((acc, l) => acc + l.durationSeconds, 0);

  return {
    path,
    distanceMeters,
    durationSeconds,
    legs,
  };
}

export function buildStraightFallbackRoute(
  points: ReadonlyArray<LatLngPoint>
): RoadRouteGeometryResult {
  const cleanPoints = points
    .filter(isValidLatLngPoint)
    .map((p) => ({ lat: p.lat, lng: p.lng }));
  if (cleanPoints.length < 2) {
    return {
      path: cleanPoints,
      distanceMeters: 0,
      durationSeconds: 0,
      legs: [],
      source: "straight",
    };
  }

  const legs: RouteLegSummary[] = [];
  let totalDist = 0;
  let totalDur = 0;

  for (let i = 1; i < cleanPoints.length; i++) {
    const straightMeters = haversineMeters(cleanPoints[i - 1], cleanPoints[i]);
    const roadMeters = Math.round(straightMeters * 1.28);
    const durSeconds = Math.round((roadMeters / 1000) * 1.9 * 60);
    legs.push({
      distanceMeters: roadMeters,
      durationSeconds: durSeconds,
    });
    totalDist += roadMeters;
    totalDur += durSeconds;
  }

  return {
    path: cleanPoints,
    distanceMeters: totalDist,
    durationSeconds: totalDur,
    legs,
    source: "straight",
  };
}

export function formatRouteDistanceLabel(distanceMeters: number): string {
  const safeMeters = Number.isFinite(distanceMeters)
    ? Math.max(0, distanceMeters)
    : 0;
  if (safeMeters < 1000) {
    return `約${Math.max(50, Math.round(safeMeters / 50) * 50)}m`;
  }
  return `${(safeMeters / 1000).toFixed(1)}km`;
}

export function formatRouteDurationLabel(durationSeconds: number): string {
  const safeSec = Number.isFinite(durationSeconds)
    ? Math.max(0, durationSeconds)
    : 0;
  const mins = Math.max(1, Math.round(safeSec / 60));
  if (mins < 60) {
    return `約${mins}分`;
  }
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `約${hours}時間` : `約${hours}時間${rem}分`;
}
