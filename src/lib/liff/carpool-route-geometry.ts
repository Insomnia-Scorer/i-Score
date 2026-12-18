// filepath: src/lib/liff/carpool-route-geometry.ts

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface RouteLegSummary {
  distanceMeters: number;
  durationSeconds: number;
}

export type RoadRouteSource = "osrm" | "valhalla" | "straight";

export interface RoadRouteGeometryResult {
  path: LatLngPoint[];
  distanceMeters: number;
  durationSeconds: number;
  legs: RouteLegSummary[];
  source: RoadRouteSource;
}

export const MIN_ROUTE_POINTS = 2;
export const MAX_ROUTE_POINTS = 10;
export const DEFAULT_MAX_SIMPLIFIED_PATH_POINTS = 600;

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

export function simplifyRoutePath(
  points: ReadonlyArray<LatLngPoint>,
  maxPoints = DEFAULT_MAX_SIMPLIFIED_PATH_POINTS
): LatLngPoint[] {
  if (points.length === 0) return [];
  const limit = Math.max(2, Math.floor(maxPoints));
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

  const route = obj.routes[0];
  if (!route || typeof route !== "object") return null;
  const r = route as Record<string, unknown>;
  if (typeof r.geometry !== "string" || !r.geometry) return null;

  const decoded = decodeEncodedPolyline(r.geometry, 5);
  if (decoded.length < 2) return null;
  const path = simplifyRoutePath(decoded, DEFAULT_MAX_SIMPLIFIED_PATH_POINTS);
  if (path.length < 2) return null;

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

  return {
    path,
    distanceMeters,
    durationSeconds,
    legs,
  };
}

export function buildValhallaRouteRequestBody(
  points: ReadonlyArray<LatLngPoint>
): {
  locations: Array<{ lat: number; lon: number; type: "break" }>;
  costing: "auto";
  directions_options: { units: "kilometers" };
} {
  return {
    locations: points.map((p) => ({
      lat: p.lat,
      lon: p.lng,
      type: "break" as const,
    })),
    costing: "auto",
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
