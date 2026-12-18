// filepath: src/lib/liff/carpool-route.ts

export const MAX_CARPOOL_ROUTE_WAYPOINTS = 8;

export interface CarpoolRouteStop {
  id: string;
  name: string;
  time?: string;
  note?: string;
}

export interface CarpoolRouteConfig {
  departureLocation: string;
  gatherTimeText: string;
  outboundWaypoints: CarpoolRouteStop[];
  routeMemo: string;
  hasReturnRouteOverride: boolean;
  returnDestination: string;
  returnDepartureTimeText: string;
  returnWaypoints: CarpoolRouteStop[];
}

export interface EffectiveDirectionRoute {
  direction: "outbound" | "return";
  originLabel: string;
  destinationLabel: string;
  waypoints: CarpoolRouteStop[];
  timeLabel: string;
  isTimeFallbackToOutbound: boolean;
  routeMemo: string;
  isReturnCustom: boolean;
}

export function createEmptyCarpoolRouteConfig(): CarpoolRouteConfig {
  return {
    departureLocation: "",
    gatherTimeText: "",
    outboundWaypoints: [],
    routeMemo: "",
    hasReturnRouteOverride: false,
    returnDestination: "",
    returnDepartureTimeText: "",
    returnWaypoints: [],
  };
}

function clampCleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, maxLen);
}

function sanitizeWaypoints(
  rawList: unknown,
  idPrefix: string
): CarpoolRouteStop[] {
  if (!Array.isArray(rawList)) return [];
  const result: CarpoolRouteStop[] = [];
  for (let i = 0; i < rawList.length; i++) {
    if (result.length >= MAX_CARPOOL_ROUTE_WAYPOINTS) break;
    const item = rawList[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const name = clampCleanText(obj.name, 80);
    if (!name) continue;
    const rawId = clampCleanText(obj.id, 48);
    const id = rawId || `${idPrefix}_${result.length + 1}`;
    const time = clampCleanText(obj.time, 30);
    const note = clampCleanText(obj.note, 80);
    const stop: CarpoolRouteStop = { id, name };
    if (time) stop.time = time;
    if (note) stop.note = note;
    result.push(stop);
  }
  return result;
}

export function sanitizeCarpoolRouteConfig(raw: unknown): CarpoolRouteConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return createEmptyCarpoolRouteConfig();
  }
  const obj = raw as Record<string, unknown>;
  return {
    departureLocation: clampCleanText(obj.departureLocation, 80),
    gatherTimeText: clampCleanText(obj.gatherTimeText, 40),
    outboundWaypoints: sanitizeWaypoints(obj.outboundWaypoints, "wp"),
    routeMemo: clampCleanText(obj.routeMemo, 300),
    hasReturnRouteOverride: Boolean(obj.hasReturnRouteOverride),
    returnDestination: clampCleanText(obj.returnDestination, 80),
    returnDepartureTimeText: clampCleanText(obj.returnDepartureTimeText, 40),
    returnWaypoints: sanitizeWaypoints(obj.returnWaypoints, "rwp"),
  };
}

export function parseCarpoolRouteConfig(
  rawJson: string | null | undefined
): { config: CarpoolRouteConfig; isExplicit: boolean } {
  if (typeof rawJson !== "string" || !rawJson.trim()) {
    return {
      config: createEmptyCarpoolRouteConfig(),
      isExplicit: false,
    };
  }
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        config: createEmptyCarpoolRouteConfig(),
        isExplicit: false,
      };
    }
    return {
      config: sanitizeCarpoolRouteConfig(parsed),
      isExplicit: true,
    };
  } catch {
    return {
      config: createEmptyCarpoolRouteConfig(),
      isExplicit: false,
    };
  }
}

export function serializeCarpoolRouteConfig(raw: unknown): string {
  return JSON.stringify(sanitizeCarpoolRouteConfig(raw));
}

export function resolveEffectiveDepartureLocation(params: {
  routeConfigJson?: string | null;
  parsedConfig?: CarpoolRouteConfig;
  isExplicit?: boolean;
  matchOpsGatherPlace?: string | null;
  teamHomeGround?: string | null;
}): string {
  const parsed =
    params.parsedConfig !== undefined && params.isExplicit !== undefined
      ? { config: params.parsedConfig, isExplicit: params.isExplicit }
      : parseCarpoolRouteConfig(params.routeConfigJson);

  if (parsed.isExplicit) {
    return parsed.config.departureLocation.trim();
  }

  return (
    (params.matchOpsGatherPlace || "").trim() ||
    (params.teamHomeGround || "").trim() ||
    ""
  );
}

export function resolveActiveDirectionRoute(params: {
  direction: "outbound" | "return";
  departureLocation: string;
  destination: string;
  gatherTime: string;
  routeConfig?: CarpoolRouteConfig | null;
}): EffectiveDirectionRoute {
  const cfg = params.routeConfig ?? createEmptyCarpoolRouteConfig();
  const cleanDeparture = (params.departureLocation || "").trim();
  const cleanDestination = (params.destination || "").trim();
  const outboundTime = (cfg.gatherTimeText || params.gatherTime || "").trim();
  const routeMemo = (cfg.routeMemo || "").trim();

  if (params.direction === "outbound") {
    return {
      direction: "outbound",
      originLabel: cleanDeparture,
      destinationLabel: cleanDestination,
      waypoints: cfg.outboundWaypoints,
      timeLabel: outboundTime,
      isTimeFallbackToOutbound: false,
      routeMemo,
      isReturnCustom: false,
    };
  }

  const hasCustomReturnDest = Boolean(
    cfg.hasReturnRouteOverride && cfg.returnDestination.trim()
  );
  const destinationLabel = hasCustomReturnDest
    ? cfg.returnDestination.trim()
    : cleanDeparture;
  const waypoints = cfg.hasReturnRouteOverride
    ? cfg.returnWaypoints
    : [...cfg.outboundWaypoints].reverse();
  const returnTime = cfg.hasReturnRouteOverride
    ? cfg.returnDepartureTimeText.trim()
    : "";

  return {
    direction: "return",
    originLabel: cleanDestination,
    destinationLabel,
    waypoints,
    timeLabel: returnTime || outboundTime,
    isTimeFallbackToOutbound: !returnTime,
    routeMemo,
    isReturnCustom: Boolean(cfg.hasReturnRouteOverride),
  };
}

export function buildGoogleMapsRouteUrl(params: {
  origin?: string | null;
  destination?: string | null;
  waypoints?: Array<string | null | undefined>;
  fromCurrentLocation?: boolean;
}): string | null {
  const destination = (params.destination || "").trim();
  if (!destination) return null;

  const origin = (params.origin || "").trim();
  const waypoints = Array.isArray(params.waypoints)
    ? params.waypoints
        .map((w) => (typeof w === "string" ? w.trim() : ""))
        .filter(Boolean)
        .slice(0, MAX_CARPOOL_ROUTE_WAYPOINTS)
    : [];

  const search = new URLSearchParams({
    api: "1",
  });
  if (!params.fromCurrentLocation && origin) {
    search.set("origin", origin);
  }
  search.set("destination", destination);
  if (waypoints.length > 0) {
    search.set("waypoints", waypoints.join("|"));
  }
  search.set("travelmode", "driving");

  return `https://www.google.com/maps/dir/?${search.toString()}`;
}

export function formatCarpoolJstDateAndTime(startAt: Date | number | string): {
  dateLabel: string;
  shortDateLabel: string;
  timeHHMM: string;
  defaultGatherTimeLabel: string;
} {
  const rawMs =
    startAt instanceof Date
      ? startAt.getTime()
      : typeof startAt === "number"
      ? startAt
      : new Date(startAt).getTime();
  const ms = Number.isFinite(rawMs) ? rawMs : Date.now();
  const jst = new Date(ms + 9 * 3600_000);
  const yyyy = jst.getUTCFullYear();
  const m = jst.getUTCMonth() + 1;
  const d = jst.getUTCDate();
  const hh = String(jst.getUTCHours()).padStart(2, "0");
  const mm = String(jst.getUTCMinutes()).padStart(2, "0");
  const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
  const wd = weekdays[jst.getUTCDay()] || "";

  return {
    dateLabel: `${yyyy}年${m}月${d}日(${wd})`,
    shortDateLabel: `${m}/${d}(${wd})`,
    timeHHMM: `${hh}:${mm}`,
    defaultGatherTimeLabel: `${hh}:${mm} 集合`,
  };
}
