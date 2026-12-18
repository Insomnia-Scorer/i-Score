// filepath: src/components/liff/CarpoolConvoyLiveMap.tsx
"use client";

import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  useMemo,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { LiffSelect } from "@/components/liff/LiffSelect";
import { useLiffPermissions } from "@/components/liff/LiffProvider";
import { invalidateLiffApiCache } from "@/lib/liff/api-cache";
import { openExternalUrlInDefaultBrowser } from "@/lib/liff/external-link";
import {
  buildGoogleMapsRouteUrl,
  type CarpoolRouteStop,
} from "@/lib/liff/carpool-route";
import {
  buildStraightFallbackRoute,
  classifyRouteAnchorRole,
  detectHighwayWaypointAnomalies,
  extractGoogleComputedRoute,
  extractGoogleDirectionsRoute,
  formatRouteDistanceLabel,
  formatRouteDurationLabel,
  haversineMeters,
  isHighwayFacilityRole,
  isRelaxedRouteCleanerForWaypoints,
  minDistancePointToPathMeters,
  normalizeRouteAnchorsCacheKey,
  serializeRolesQueryParam,
  type RoadRouteGeometryResult,
  type RouteAnchorPoint,
  type RouteAnchorRole,
} from "@/lib/liff/carpool-route-geometry";
import {
  Car,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ExternalLink,
  KeyRound,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Pencil,
  Radio,
  RefreshCw,
  Route,
  ShieldCheck,
  X,
} from "lucide-react";
import type {
  ConvoyDirection,
  ConvoySnapshotResponse,
  ConvoyVehicleLiveState,
  ConvoyVehicleStatus,
} from "@/types/carpool-convoy";

export interface ConvoyCarItem {
  carpoolId: string;
  carNumber: number;
  driverName: string;
  carModel: string;
  plate: string;
  capacity: number;
  passengers: { name: string; type: "player" | "adult" }[];
  isCargo?: boolean;
}

interface CarpoolConvoyLiveMapProps {
  teamId: string;
  eventId: string;
  direction: ConvoyDirection;
  destinationText: string;
  gatherLocationText: string;
  waypoints?: CarpoolRouteStop[];
  routeMemo?: string | null;
  routeRevision?: number;
  canEditRoute?: boolean;
  onOpenRouteEditor?: () => void;
  cars: ConvoyCarItem[];
  userId?: string | null;
  userName?: string | null;
}

// ==========================================
// 軽量 Google Maps JavaScript API 型定義（外部パッケージ不要・any完全排除）
// ==========================================
interface GoogleLatLngLiteral {
  lat: number;
  lng: number;
}

interface GoogleLatLngObj {
  lat(): number;
  lng(): number;
}

interface GoogleLatLngBoundsInstance {
  extend(point: GoogleLatLngLiteral): void;
  isEmpty(): boolean;
}

interface GoogleMapInstance {
  setCenter(latlng: GoogleLatLngLiteral): void;
  panTo(latlng: GoogleLatLngLiteral): void;
  setZoom(zoom: number): void;
  setMapTypeId(mapTypeId: "roadmap" | "hybrid"): void;
  fitBounds(bounds: GoogleLatLngBoundsInstance, padding?: number): void;
  addListener(eventName: string, handler: () => void): { remove(): void };
}

interface GoogleMarkerIconSpec {
  url: string;
  scaledSize: unknown;
  anchor: unknown;
}

interface GoogleMarkerInstance {
  setPosition(latlng: GoogleLatLngLiteral): void;
  setIcon(icon: GoogleMarkerIconSpec): void;
  setZIndex(zIndex: number): void;
  setMap(map: GoogleMapInstance | null): void;
  addListener(eventName: string, handler: () => void): { remove(): void };
}

interface GooglePolylineIconSequence {
  icon: {
    path: unknown;
    scale?: number;
    strokeColor?: string;
    strokeOpacity?: number;
    strokeWeight?: number;
    fillColor?: string;
    fillOpacity?: number;
  };
  offset?: string;
  repeat?: string;
}

interface GooglePolylineOptions {
  path?: GoogleLatLngLiteral[];
  map?: GoogleMapInstance | null;
  strokeColor?: string;
  strokeOpacity?: number;
  strokeWeight?: number;
  geodesic?: boolean;
  zIndex?: number;
  icons?: GooglePolylineIconSequence[] | null;
}

interface GooglePolylineInstance {
  setPath(path: GoogleLatLngLiteral[]): void;
  setOptions?(opts: GooglePolylineOptions): void;
  setMap(map: GoogleMapInstance | null): void;
}

interface GoogleTrafficLayerInstance {
  setMap(map: GoogleMapInstance | null): void;
}

interface GoogleGeocoderResultItem {
  geometry?: {
    location?: GoogleLatLngObj;
  };
}

interface GoogleMapsNamespace {
  Map: new (
    el: HTMLElement,
    opts: {
      center: GoogleLatLngLiteral;
      zoom: number;
      mapTypeId: "roadmap" | "hybrid";
      disableDefaultUI: boolean;
      zoomControl: boolean;
      clickableIcons: boolean;
      gestureHandling: "greedy" | "cooperative";
    }
  ) => GoogleMapInstance;
  Marker: new (opts: {
    position: GoogleLatLngLiteral;
    map: GoogleMapInstance;
    icon: GoogleMarkerIconSpec;
    zIndex?: number;
    title?: string;
  }) => GoogleMarkerInstance;
  Polyline: new (opts: GooglePolylineOptions) => GooglePolylineInstance;
  TrafficLayer: new () => GoogleTrafficLayerInstance;
  LatLngBounds: new () => GoogleLatLngBoundsInstance;
  Size: new (width: number, height: number) => unknown;
  Point: new (x: number, y: number) => unknown;
  SymbolPath?: {
    FORWARD_CLOSED_ARROW: unknown;
    CIRCLE: unknown;
  };
  event?: {
    trigger(instance: unknown, eventName: string): void;
  };
  importLibrary?: (name: string) => Promise<Record<string, unknown>>;
  DirectionsService?: new () => {
    route(
      request: Record<string, unknown>,
      callback: (response: unknown, status: string) => void
    ): void;
  };
  Geocoder: new () => {
    geocode(
      request: {
        address: string;
        region?: string;
        bounds?: { south: number; west: number; north: number; east: number };
      },
      callback: (
        results: GoogleGeocoderResultItem[] | null,
        status: string
      ) => void
    ): void;
  };
}

interface WindowWithGoogleMaps extends Window {
  google?: {
    maps?: GoogleMapsNamespace;
  };
  gm_authFailure?: () => void;
}

// ==========================================
// Google Maps JS スクリプト単一ローダー
// ==========================================
let loadedScriptKey: string | null = null;
let googleMapsLoadPromise: Promise<GoogleMapsNamespace> | null = null;
const authFailureListeners = new Set<() => void>();

function loadGoogleMapsApi(apiKey: string): Promise<GoogleMapsNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("SSR"));
  }
  const win = window as WindowWithGoogleMaps;

  win.gm_authFailure = () => {
    authFailureListeners.forEach((fn) => fn());
  };

  if (win.google?.maps && loadedScriptKey === apiKey) {
    return Promise.resolve(win.google.maps);
  }

  if (googleMapsLoadPromise && loadedScriptKey === apiKey) {
    return googleMapsLoadPromise;
  }

  // 別キーに更新された場合は旧スクリプトタグを除去して再読込可能にする
  const existingScript = document.getElementById("iscore-google-maps-js");
  if (existingScript && loadedScriptKey && loadedScriptKey !== apiKey) {
    existingScript.remove();
    delete win.google;
    googleMapsLoadPromise = null;
  }

  loadedScriptKey = apiKey;
  googleMapsLoadPromise = new Promise<GoogleMapsNamespace>((resolve, reject) => {
    if (win.google?.maps) {
      resolve(win.google.maps);
      return;
    }

    const script = document.createElement("script");
    script.id = "iscore-google-maps-js";
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      apiKey
    )}&language=ja&region=JP&v=weekly`;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (win.google?.maps) {
        resolve(win.google.maps);
      } else {
        googleMapsLoadPromise = null;
        reject(new Error("Google Maps SDK initialized without maps object"));
      }
    };
    script.onerror = () => {
      googleMapsLoadPromise = null;
      reject(new Error("Failed to load Google Maps script"));
    };
    document.head.appendChild(script);
  });

  return googleMapsLoadPromise;
}

// ==========================================
// 距離計算・マーカーSVG生成ヘルパー
// ==========================================
const STALE_THRESHOLD_MS = 90_000; // 90秒以上更新がない場合は「最終通過地点」表示
const GEOCODE_CACHE_PREFIX = "iscore_convoy_geo_v2:";
const ROAD_ROUTE_CACHE_PREFIX = "iscore_convoy_road_route_v3:";
const AVOID_TOLLS_STORAGE_KEY = "iscore_convoy_avoid_tolls_v1";
const GOOGLE_ROUTES_DENIED_PREFIX = "iscore_gmaps_routes_denied_v1:";
const GOOGLE_DIRECTIONS_DENIED_PREFIX = "iscore_gmaps_directions_denied_v1:";
const ROAD_ROUTE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function getApiKeyFingerprint(key: string): string {
  let hash = 5381;
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) + hash + key.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16);
}

function isGoogleApiPermissionError(errOrStatus: unknown): boolean {
  if (!errOrStatus) return false;
  const text =
    typeof errOrStatus === "string"
      ? errOrStatus
      : errOrStatus instanceof Error
      ? `${errOrStatus.name} ${errOrStatus.message}`
      : JSON.stringify(errOrStatus);
  const upper = text.toUpperCase();
  return (
    upper.includes("PERMISSION_DENIED") ||
    upper.includes("REQUEST_DENIED") ||
    upper.includes("FORBIDDEN") ||
    upper.includes("403") ||
    upper.includes("NOT_ACTIVATED") ||
    upper.includes("SERVICE_BLOCKED") ||
    upper.includes("API_KEY_") ||
    upper.includes("HAS NOT BEEN USED") ||
    upper.includes("NOT ENABLED")
  );
}

function buildGeocoderBiasBounds(
  anchor: GoogleLatLngLiteral | null
): { south: number; west: number; north: number; east: number } | null {
  if (!anchor) return null;
  return {
    south: Math.max(-85, anchor.lat - 0.45),
    west: Math.max(-180, anchor.lng - 0.45),
    north: Math.min(85, anchor.lat + 0.45),
    east: Math.min(180, anchor.lng + 0.45),
  };
}

function buildGeocoderCorridorBounds(
  origin: GoogleLatLngLiteral | null,
  dest: GoogleLatLngLiteral | null
): { south: number; west: number; north: number; east: number } | null {
  if (origin && dest) {
    return {
      south: Math.max(-85, Math.min(origin.lat, dest.lat) - 0.35),
      west: Math.max(-180, Math.min(origin.lng, dest.lng) - 0.35),
      north: Math.min(85, Math.max(origin.lat, dest.lat) + 0.35),
      east: Math.min(180, Math.max(origin.lng, dest.lng) + 0.35),
    };
  }
  return buildGeocoderBiasBounds(origin || dest);
}

function selectBestGeocodeResult(
  results: GoogleGeocoderResultItem[],
  origin: GoogleLatLngLiteral | null,
  dest: GoogleLatLngLiteral | null
): GoogleLatLngLiteral | null {
  if (!results || results.length === 0) return null;
  const candidates = results
    .map((item) => {
      const loc = item.geometry?.location;
      if (!loc) return null;
      return { lat: loc.lat(), lng: loc.lng() };
    })
    .filter((pt): pt is GoogleLatLngLiteral => Boolean(pt));

  if (candidates.length === 0) return null;
  if (candidates.length === 1 || (!origin && !dest)) {
    return candidates[0];
  }

  const scorePoint = (pt: GoogleLatLngLiteral): number => {
    if (origin && dest) {
      return haversineMeters(origin, pt) + haversineMeters(pt, dest);
    }
    const anchor = (origin || dest)!;
    return haversineMeters(anchor, pt);
  };

  const firstScore = scorePoint(candidates[0]);
  let bestPt = candidates[0];
  let bestScore = firstScore;

  for (let i = 1; i < candidates.length; i++) {
    const score = scorePoint(candidates[i]);
    if (score < bestScore) {
      bestScore = score;
      bestPt = candidates[i];
    }
  }

  if (bestScore < firstScore * 0.5 && firstScore - bestScore > 25_000) {
    return bestPt;
  }
  return candidates[0];
}

function haversineDistanceKm(
  a: GoogleLatLngLiteral,
  b: GoogleLatLngLiteral
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function estimateRoadKmAndEta(
  from: GoogleLatLngLiteral,
  to: GoogleLatLngLiteral,
  status: ConvoyVehicleStatus
): { roadKm: number; etaMin: number } {
  const straightKm = haversineDistanceKm(from, to);
  const roadKm = Math.max(0.1, straightKm * 1.28);
  const minPerKm = status === "jam" ? 2.8 : status === "rest" ? 2.5 : 1.9;
  const etaMin = Math.max(1, Math.round(roadKm * minPerKm));
  return { roadKm, etaMin };
}

function formatUpdatedAgo(updatedAt: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - updatedAt) / 1000));
  if (diffSec < 8) return "たった今";
  if (diffSec < 60) return `${diffSec}秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}分前`;
  const diffHour = Math.floor(diffMin / 60);
  return `${diffHour}時間前`;
}

interface StatusVisualTheme {
  pinFill: string;
  badgeBgClass: string;
  badgeTextClass: string;
  shortLabel: string;
}

function getStatusVisual(
  status: ConvoyVehicleStatus,
  isStale: boolean,
  staleAgoLabel: string
): StatusVisualTheme {
  if (isStale && status !== "arrived") {
    return {
      pinFill: "#64748b",
      badgeBgClass: "bg-slate-200 dark:bg-slate-700",
      badgeTextClass: "text-slate-800 dark:text-slate-100",
      shortLabel: `📡 ${staleAgoLabel}`,
    };
  }
  switch (status) {
    case "arrived":
      return {
        pinFill: "#059669",
        badgeBgClass: "bg-emerald-500/15 border border-emerald-500/30",
        badgeTextClass: "text-emerald-700 dark:text-emerald-300",
        shortLabel: "🏁 到着済",
      };
    case "jam":
      return {
        pinFill: "#d97706",
        badgeBgClass: "bg-amber-500/15 border border-amber-500/30",
        badgeTextClass: "text-amber-700 dark:text-amber-300",
        shortLabel: "🐢 渋滞中",
      };
    case "rest":
      return {
        pinFill: "#7c3aed",
        badgeBgClass: "bg-violet-500/15 border border-violet-500/30",
        badgeTextClass: "text-violet-700 dark:text-violet-300",
        shortLabel: "🏪 休憩中",
      };
    default:
      return {
        pinFill: "#2563eb",
        badgeBgClass: "bg-blue-500/15 border border-blue-500/30",
        badgeTextClass: "text-blue-700 dark:text-blue-300",
        shortLabel: "🚗 順調",
      };
  }
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildVehicleMarkerSvgDataUrl(opts: {
  carNumber: number;
  label: string;
  fill: string;
  isSelected: boolean;
  isMine: boolean;
}): string {
  const pillW = 104;
  const svgW = 116;
  const svgH = 72;
  const cx = svgW / 2;
  const cy = 44;
  const tipY = 69;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}">
    <rect x="${(svgW - pillW) / 2}" y="2" width="${pillW}" height="22" rx="6" fill="#ffffff" stroke="${opts.fill}" stroke-width="2"/>
    <text x="${cx}" y="17" text-anchor="middle" font-family="sans-serif" font-size="11.5" font-weight="900" fill="#0f172a">${escapeXml(
      opts.label
    )}</text>
    <polygon points="${cx - 7.5},${cy + 8} ${cx + 7.5},${cy + 8} ${cx},${tipY + 1}" fill="#ffffff"/>
    <polygon points="${cx - 5.5},${cy + 8} ${cx + 5.5},${cy + 8} ${cx},${tipY - 1}" fill="${opts.fill}"/>
    ${
      opts.isSelected
        ? `<circle cx="${cx}" cy="${cy}" r="18" fill="none" stroke="#0f172a" stroke-width="3"/>`
        : ""
    }
    ${
      opts.isMine
        ? `<circle cx="${cx}" cy="${cy}" r="15.5" fill="none" stroke="#14b8a6" stroke-width="3"/>`
        : ""
    }
    <circle cx="${cx}" cy="${cy}" r="13" fill="${opts.fill}" stroke="#ffffff" stroke-width="2.5"/>
    <text x="${cx}" y="${cy + 4.5}" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="900" fill="#ffffff">${
      opts.carNumber
    }</text>
  </svg>`;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function buildDestinationMarkerSvgDataUrl(title: string): string {
  const clipped = title.length > 12 ? `${title.slice(0, 12)}…` : title;
  const svgW = 156;
  const svgH = 74;
  const cx = svgW / 2;
  const cy = 44;
  const tipY = 70;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}">
    <rect x="4" y="2" width="${svgW - 8}" height="22" rx="6" fill="#0f172a"/>
    <text x="${cx}" y="17" text-anchor="middle" font-family="sans-serif" font-size="11.5" font-weight="900" fill="#ffffff">${escapeXml(
      clipped
    )}</text>
    <polygon points="${cx - 8},${cy + 9} ${cx + 8},${cy + 9} ${cx},${tipY + 1}" fill="#ffffff"/>
    <polygon points="${cx - 6},${cy + 9} ${cx + 6},${cy + 9} ${cx},${tipY - 1}" fill="#dc2626"/>
    <circle cx="${cx}" cy="${cy}" r="14" fill="#dc2626" stroke="#ffffff" stroke-width="3"/>
    <text x="${cx}" y="${cy + 5}" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="900" fill="#ffffff">🏁</text>
  </svg>`;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function buildOriginMarkerSvgDataUrl(title: string): string {
  const clipped = title.length > 12 ? `${title.slice(0, 12)}…` : title;
  const svgW = 156;
  const svgH = 74;
  const cx = svgW / 2;
  const cy = 44;
  const tipY = 70;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}">
    <rect x="4" y="2" width="${svgW - 8}" height="22" rx="6" fill="#0f172a"/>
    <text x="${cx}" y="17" text-anchor="middle" font-family="sans-serif" font-size="11.5" font-weight="900" fill="#ffffff">${escapeXml(
      clipped
    )}</text>
    <polygon points="${cx - 8},${cy + 9} ${cx + 8},${cy + 9} ${cx},${tipY + 1}" fill="#ffffff"/>
    <polygon points="${cx - 6},${cy + 9} ${cx + 6},${cy + 9} ${cx},${tipY - 1}" fill="#0d9488"/>
    <circle cx="${cx}" cy="${cy}" r="14" fill="#0d9488" stroke="#ffffff" stroke-width="3"/>
    <text x="${cx}" y="${cy + 3.5}" text-anchor="middle" font-family="sans-serif" font-size="9.5" font-weight="900" fill="#ffffff">出発</text>
  </svg>`;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function buildWaypointMarkerSvgDataUrl(index: number, title: string): string {
  const clipped = title.length > 12 ? `${title.slice(0, 12)}…` : title;
  const svgW = 148;
  const svgH = 68;
  const cx = svgW / 2;
  const cy = 41;
  const tipY = 64;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}">
    <rect x="4" y="2" width="${svgW - 8}" height="20" rx="5" fill="#fffbeb" stroke="#d97706" stroke-width="2"/>
    <text x="${cx}" y="16" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="900" fill="#0f172a">${escapeXml(
      clipped
    )}</text>
    <polygon points="${cx - 7},${cy + 7} ${cx + 7},${cy + 7} ${cx},${tipY + 1}" fill="#ffffff"/>
    <polygon points="${cx - 5},${cy + 7} ${cx + 5},${cy + 7} ${cx},${tipY - 1}" fill="#d97706"/>
    <circle cx="${cx}" cy="${cy}" r="11.5" fill="#d97706" stroke="#ffffff" stroke-width="2.5"/>
    <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="sans-serif" font-size="11.5" font-weight="900" fill="#ffffff">${
      index + 1
    }</text>
  </svg>`;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

const STAMP_OPTIONS: Array<{
  status: ConvoyVehicleStatus;
  buttonLabel: string;
}> = [
  { status: "moving", buttonLabel: "🚗 順調" },
  { status: "jam", buttonLabel: "🐢 渋滞中" },
  { status: "rest", buttonLabel: "🏪 休憩" },
  { status: "arrived", buttonLabel: "🏁 到着！" },
];

export function CarpoolConvoyLiveMap({
  teamId,
  eventId,
  direction,
  destinationText,
  gatherLocationText,
  waypoints,
  routeMemo,
  routeRevision = 0,
  canEditRoute = false,
  onOpenRouteEditor,
  cars,
  userId,
  userName,
}: CarpoolConvoyLiveMapProps) {
  const {
    canManageTeam,
    canManageOps,
    canManagePlayers,
    canEditCarpool,
    canMutate,
    isDemoMode,
  } = useLiffPermissions();
  const effectiveIsDemo = isDemoMode || teamId === "demo-team";
  const canShareConvoyLocation =
    eventId === "convoy-test"
      ? canEditCarpool || canManagePlayers || canManageTeam || effectiveIsDemo
      : canMutate || effectiveIsDemo;

  const [isExpanded, setIsExpanded] = useState(true);
  const [snapshot, setSnapshot] = useState<ConvoySnapshotResponse | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const canManageMapsKey =
    Boolean(snapshot?.canConfigureMapsKey) &&
    (canManageTeam || canManageOps || effectiveIsDemo);

  // 自分が発信する号車ID（"" = 現地待機・発信しない）
  const [myCarpoolId, setMyCarpoolId] = useState<string>("");
  const hasInitializedMyCarRef = useRef(false);

  // 地図上で選択中の号車番号
  const [selectedCarNumber, setSelectedCarNumber] = useState<number>(1);

  // 自分の端末からのGPS発信状態（初期は必ずOFFで自宅プライバシー保護）
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [myDraftStatus, setMyDraftStatus] = useState<ConvoyVehicleStatus>("moving");
  const myDraftStatusRef = useRef<ConvoyVehicleStatus>("moving");
  const [isWakeLockActive, setIsWakeLockActive] = useState(false);
  const [gpsErrorMsg, setGpsErrorMsg] = useState<string | null>(null);

  // Google Maps ＆ 全画面 ＆ 道路ルート制御ステート
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mapType, setMapType] = useState<"roadmap" | "hybrid">("roadmap");
  const [showTraffic, setShowTraffic] = useState(true);
  const [resolvedDestCoords, setResolvedDestCoords] =
    useState<GoogleLatLngLiteral | null>(null);
  const [resolvedOriginCoords, setResolvedOriginCoords] =
    useState<GoogleLatLngLiteral | null>(null);
  const [resolvedWaypointCoords, setResolvedWaypointCoords] = useState<
    Array<GoogleLatLngLiteral | null>
  >([]);
  const [roadRoute, setRoadRoute] = useState<RoadRouteGeometryResult | null>(
    null
  );
  const [isLoadingRoadRoute, setIsLoadingRoadRoute] = useState(false);
  const [roadRouteRetryTick, setRoadRouteRetryTick] = useState(0);
  const [avoidTolls, setAvoidTolls] = useState(false);
  const [googleSdkReady, setGoogleSdkReady] = useState(false);
  const [googleMapAuthFailed, setGoogleMapAuthFailed] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem(AVOID_TOLLS_STORAGE_KEY) === "1") {
        setAvoidTolls(true);
      }
    } catch {
      // ignore storage error
    }
  }, []);

  // APIキー設定モーダル（IT管理者・監督・指導者向け）
  const [isKeyModalOpen, setIsKeyModalOpen] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [isSavingKey, setIsSavingKey] = useState(false);

  const effectiveUserId = useMemo(() => {
    if (userId) return userId;
    if (typeof window === "undefined") return "";
    return (
      localStorage.getItem("iscore_user_id") ||
      localStorage.getItem("iscore_userId") ||
      ""
    );
  }, [userId]);

  const effectiveUserName = useMemo(() => {
    if (userName) return userName;
    if (typeof window === "undefined") return "";
    return localStorage.getItem("iscore_user_name") || "";
  }, [userName]);

  // Google Maps インスタンス参照（全画面切替時も同一DOMを再マウントし再課金を防止）
  const inlineMapSlotRef = useRef<HTMLDivElement | null>(null);
  const fullscreenMapSlotRef = useRef<HTMLDivElement | null>(null);
  const fullscreenDialogRef = useRef<HTMLDivElement | null>(null);
  const mapHostElRef = useRef<HTMLDivElement | null>(null);
  const gmapsNsRef = useRef<GoogleMapsNamespace | null>(null);
  const mapInstanceRef = useRef<GoogleMapInstance | null>(null);
  const trafficLayerRef = useRef<GoogleTrafficLayerInstance | null>(null);
  const destMarkerRef = useRef<GoogleMarkerInstance | null>(null);
  const originMarkerRef = useRef<GoogleMarkerInstance | null>(null);
  const waypointMarkersRef = useRef<GoogleMarkerInstance[]>([]);
  const routeCasingPolylineRef = useRef<GooglePolylineInstance | null>(null);
  const routePolylineRef = useRef<GooglePolylineInstance | null>(null);
  const vehicleMarkersRef = useRef<Map<string, GoogleMarkerInstance>>(new Map());
  const userHasInteractedMapRef = useRef(false);
  const hasAutoFittedRef = useRef(false);
  const lastAutoFitSignatureRef = useRef<string>("");
  const fitAllPinsOnMapRef = useRef<() => void>(() => {});

  // GPS watchPosition & WakeLock 参照
  const watchIdRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const lastCoordsRef = useRef<{
    lat: number;
    lng: number;
    heading: number | null;
    speedKmh: number | null;
    accuracyM: number | null;
  } | null>(null);
  const lastSentAtRef = useRef<number>(0);
  const isPollingInFlightRef = useRef(false);
  const pendingRefetchRef = useRef(false);

  // イベント・チーム切替時に自動割当・フィットフラグをリセット
  useEffect(() => {
    hasInitializedMyCarRef.current = false;
    hasAutoFittedRef.current = false;
    lastAutoFitSignatureRef.current = "";
    userHasInteractedMapRef.current = false;
  }, [teamId, eventId, direction]);

  // ==========================================
  // 1. サーバーからの隊列スナップショット取得（稼働号車あり: 5秒 / 待機中: 15秒 省電力ポーリング）
  // ==========================================
  const carsRef = useRef(cars);
  carsRef.current = cars;

  const fetchSnapshot = useCallback(async () => {
    if (!eventId) return;
    if (isPollingInFlightRef.current) {
      pendingRefetchRef.current = true;
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    isPollingInFlightRef.current = true;
    try {
      const qs = new URLSearchParams({
        teamId: teamId || "demo-team",
        eventId,
        direction,
      });
      if (effectiveUserId) qs.set("userId", effectiveUserId);
      if (effectiveUserName) qs.set("userName", effectiveUserName);

      const res = await fetch(`/api/liff/carpool-convoy?${qs.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as ConvoySnapshotResponse;
      if (!data.success) return;

      setSnapshot(data);

      const latestCars = carsRef.current;
      if (!hasInitializedMyCarRef.current) {
        hasInitializedMyCarRef.current = true;
        if (
          data.myAssignedCarpoolId &&
          latestCars.some((c) => c.carpoolId === data.myAssignedCarpoolId)
        ) {
          setMyCarpoolId(data.myAssignedCarpoolId);
          const matchedCar = latestCars.find(
            (c) => c.carpoolId === data.myAssignedCarpoolId
          );
          if (matchedCar) {
            setSelectedCarNumber(matchedCar.carNumber);
          }
        } else if (latestCars[0]) {
          setMyCarpoolId(latestCars[0].carpoolId);
        }
      }
    } catch {
      // ネットワーク瞬断時は次回ポーリングで自動復帰
    } finally {
      isPollingInFlightRef.current = false;
      setIsInitialLoading(false);
      if (pendingRefetchRef.current) {
        pendingRefetchRef.current = false;
        void fetchSnapshot();
      }
    }
  }, [teamId, eventId, direction, effectiveUserId, effectiveUserName]);

  useEffect(() => {
    void fetchSnapshot();
  }, [fetchSnapshot]);

  useEffect(() => {
    if (routeRevision > 0) {
      hasAutoFittedRef.current = false;
      lastAutoFitSignatureRef.current = "";
      userHasInteractedMapRef.current = false;
      void fetchSnapshot();
    }
  }, [routeRevision, fetchSnapshot]);

  const hasActiveSharingVehicle = useMemo(() => {
    if (isBroadcasting) return true;
    const stateMap = snapshot?.states;
    if (!stateMap) return false;
    return Object.values(stateMap).some((st) => Boolean(st?.isSharing));
  }, [isBroadcasting, snapshot?.states]);

  useEffect(() => {
    if (!isExpanded) return;
    // 誰かが位置共有中なら5秒間隔でリアルタイム追従、全車未発信の待機中は15秒に緩和して無線電力を節約
    const pollIntervalMs = hasActiveSharingVehicle ? 5000 : 15_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchSnapshot();
      }
    }, pollIntervalMs);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchSnapshot();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isExpanded, hasActiveSharingVehicle, fetchSnapshot]);

  // 自分の選択号車の既存ステータスを同期
  useEffect(() => {
    if (!myCarpoolId || !snapshot?.states[myCarpoolId]) return;
    const st = snapshot.states[myCarpoolId];
    if (!isBroadcasting) {
      setMyDraftStatus(st.status);
      myDraftStatusRef.current = st.status;
    }
  }, [myCarpoolId, snapshot, isBroadcasting]);

  // ==========================================
  // 2. Wake Lock（画面スリープ防止）管理
  // ==========================================
  const acquireWakeLock = useCallback(async () => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator) || !navigator.wakeLock) {
      return;
    }
    try {
      if (wakeLockRef.current && !wakeLockRef.current.released) return;
      wakeLockRef.current = await navigator.wakeLock.request("screen");
      setIsWakeLockActive(true);
    } catch {
      setIsWakeLockActive(false);
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      if (wakeLockRef.current) {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
    } catch {
      // ignore
    } finally {
      setIsWakeLockActive(false);
    }
  }, []);

  useEffect(() => {
    if (!isBroadcasting) return;
    const onVisible = () => {
      if (document.visibilityState === "visible" && isBroadcasting) {
        void acquireWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [isBroadcasting, acquireWakeLock]);

  // アンマウント時のクリーンアップ
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== "undefined") {
        navigator.geolocation?.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      void releaseWakeLock();
    };
  }, [releaseWakeLock]);

  // ==========================================
  // 3. 位置情報・ステータス送信処理
  // ==========================================
  const pushLiveUpdate = useCallback(
    async (opts: {
      carpoolId: string;
      isSharing: boolean;
      status: ConvoyVehicleStatus;
      coords?: {
        lat: number;
        lng: number;
        heading: number | null;
        speedKmh: number | null;
        accuracyM: number | null;
      } | null;
      clearLocation?: boolean;
      targetTeamId?: string;
      targetEventId?: string;
      targetDirection?: "outbound" | "return";
    }) => {
      const effectiveTargetEventId = opts.targetEventId ?? eventId;
      const effectiveTargetTeamId = opts.targetTeamId ?? (teamId || "demo-team");
      const effectiveTargetDirection = opts.targetDirection ?? direction;
      if (!opts.carpoolId || !effectiveTargetEventId) return;
      const senderLabel =
        snapshot?.myDisplayName || effectiveUserName || "乗車メンバー";

      try {
        const res = await fetch("/api/liff/carpool-convoy/location", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: effectiveTargetTeamId,
            eventId: effectiveTargetEventId,
            carpoolId: opts.carpoolId,
            direction: effectiveTargetDirection,
            isSharing: opts.isSharing,
            status: opts.status,
            latitude: opts.coords?.lat ?? null,
            longitude: opts.coords?.lng ?? null,
            heading: opts.coords?.heading ?? null,
            speedKmh: opts.coords?.speedKmh ?? null,
            accuracyM: opts.coords?.accuracyM ?? null,
            clearLocation: opts.clearLocation ?? false,
            userId: effectiveUserId || null,
            userName: senderLabel,
          }),
          keepalive: true,
        });
        if (!res.ok) {
          if (res.status === 401 || res.status === 403 || res.status === 409) {
            const errJson = (await res.json().catch(() => ({}))) as { error?: string };
            if (watchIdRef.current !== null && typeof navigator !== "undefined") {
              navigator.geolocation?.clearWatch(watchIdRef.current);
              watchIdRef.current = null;
            }
            setIsBroadcasting(false);
            toast.error(errJson.error || "位置共有の権限がないため停止しました");
          }
          return;
        }
        const json = (await res.json()) as {
          success: boolean;
          state?: ConvoyVehicleLiveState;
          serverTime?: number;
        };
        if (
          json.success &&
          json.state &&
          effectiveTargetTeamId === (teamId || "demo-team") &&
          effectiveTargetEventId === eventId
        ) {
          setSnapshot((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              serverTime: json.serverTime ?? Date.now(),
              states: {
                ...prev.states,
                [opts.carpoolId]: json.state as ConvoyVehicleLiveState,
              },
            };
          });
        }
      } catch {
        // 次回のwatchPosition更新時に自動再送
      }
    },
    [teamId, eventId, direction, snapshot?.myDisplayName, effectiveUserId, effectiveUserName]
  );

  const stopBroadcasting = useCallback(
    async (opts?: {
      wipePin?: boolean;
      finalStatus?: ConvoyVehicleStatus;
      targetScope?: {
        teamId: string;
        eventId: string;
        carpoolId: string;
        direction: "outbound" | "return";
      };
    }) => {
      if (watchIdRef.current !== null && typeof navigator !== "undefined") {
        navigator.geolocation?.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      await releaseWakeLock();
      setIsBroadcasting(false);

      const targetCarpoolId = opts?.targetScope?.carpoolId ?? myCarpoolId;
      if (targetCarpoolId && canShareConvoyLocation) {
        const nextStatus = opts?.finalStatus ?? myDraftStatus;
        await pushLiveUpdate({
          carpoolId: targetCarpoolId,
          isSharing: false,
          status: nextStatus,
          coords: opts?.wipePin ? null : lastCoordsRef.current,
          clearLocation: Boolean(opts?.wipePin),
          targetTeamId: opts?.targetScope?.teamId,
          targetEventId: opts?.targetScope?.eventId,
          targetDirection: opts?.targetScope?.direction,
        });
      }
    },
    [myCarpoolId, canShareConvoyLocation, myDraftStatus, pushLiveUpdate, releaseWakeLock]
  );

  const isBroadcastingRef = useRef(isBroadcasting);
  isBroadcastingRef.current = isBroadcasting;
  const activeScopeSnapshotRef = useRef({
    teamId: teamId || "demo-team",
    eventId,
    carpoolId: myCarpoolId,
    direction,
  });
  activeScopeSnapshotRef.current = {
    teamId: teamId || "demo-team",
    eventId,
    carpoolId: myCarpoolId,
    direction,
  };
  const prevConvoyScopeRef = useRef(`${teamId || "demo-team"}:${eventId}`);
  const prevScopeDetailsRef = useRef(activeScopeSnapshotRef.current);

  // チームまたはイベント切替時にGPS watchPosition・WakeLock・APIキー設定モーダルを確実に停止・クローズ
  useEffect(() => {
    const nextScopeKey = `${teamId || "demo-team"}:${eventId}`;
    if (prevConvoyScopeRef.current === nextScopeKey) {
      prevScopeDetailsRef.current = activeScopeSnapshotRef.current;
      return;
    }
    const prevDetails = prevScopeDetailsRef.current;
    prevConvoyScopeRef.current = nextScopeKey;
    prevScopeDetailsRef.current = activeScopeSnapshotRef.current;

    setIsKeyModalOpen(false);
    setGpsErrorMsg(null);
    setSnapshot(null);
    setMyCarpoolId("");

    if (watchIdRef.current !== null || isBroadcastingRef.current || wakeLockRef.current) {
      void stopBroadcasting({
        wipePin: true,
        targetScope: prevDetails,
      });
    }
  }, [teamId, eventId, stopBroadcasting]);

  const startBroadcasting = useCallback(
    async (initialStatus?: ConvoyVehicleStatus) => {
      if (!canShareConvoyLocation) {
        toast.error("閲覧専用メンバーのため位置情報の発信はできません");
        return;
      }
      if (!myCarpoolId) {
        toast.error("発信する号車を選択してください");
        return;
      }
      const activeStatus: ConvoyVehicleStatus =
        initialStatus && initialStatus !== "arrived"
          ? initialStatus
          : myDraftStatus === "arrived"
          ? "moving"
          : myDraftStatus;

      setMyDraftStatus(activeStatus);
      myDraftStatusRef.current = activeStatus;
      setGpsErrorMsg(null);

      // デモチームの場合はGPS権限がなくても体験可能にする（対応端末では実測GPSも反映）
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        if (snapshot?.isDemo) {
          setIsBroadcasting(true);
          await pushLiveUpdate({
            carpoolId: myCarpoolId,
            isSharing: true,
            status: activeStatus,
            coords: {
              lat: 35.5345,
              lng: 139.7025,
              heading: 315,
              speedKmh: 36,
              accuracyM: 12,
            },
          });
          toast.success("位置共有を開始しました（デモモード）");
          return;
        }
        setGpsErrorMsg("お使いの端末ブラウザでは位置情報がサポートされていません");
        return;
      }

      setIsBroadcasting(true);
      lastSentAtRef.current = 0;
      void acquireWakeLock();

      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }

      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          setGpsErrorMsg(null);
          const coords = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            heading:
              typeof pos.coords.heading === "number" &&
              Number.isFinite(pos.coords.heading)
                ? pos.coords.heading
                : null,
            speedKmh:
              typeof pos.coords.speed === "number" &&
              Number.isFinite(pos.coords.speed) &&
              pos.coords.speed >= 0
                ? Math.round(pos.coords.speed * 3.6)
                : null,
            accuracyM:
              typeof pos.coords.accuracy === "number" &&
              Number.isFinite(pos.coords.accuracy)
                ? Math.round(pos.coords.accuracy)
                : null,
          };
          lastCoordsRef.current = coords;

          const now = Date.now();
          if (now - lastSentAtRef.current >= 4800) {
            lastSentAtRef.current = now;
            void pushLiveUpdate({
              carpoolId: myCarpoolId,
              isSharing: true,
              status: myDraftStatusRef.current,
              coords,
            });
          }
        },
        (err) => {
          if (snapshot?.isDemo) {
            // デモ閲覧時に位置情報拒否されてもそのまま動作体験可能
            void pushLiveUpdate({
              carpoolId: myCarpoolId,
              isSharing: true,
              status: myDraftStatusRef.current,
              coords: {
                lat: 35.5345,
                lng: 139.7025,
                heading: 315,
                speedKmh: 35,
                accuracyM: 15,
              },
            });
            return;
          }
          if (err.code === err.PERMISSION_DENIED) {
            setGpsErrorMsg(
              "位置情報の許可がOFFになっています。スマホまたはLINEの位置情報設定を許可してください。"
            );
            void stopBroadcasting({ wipePin: true });
          } else {
            setGpsErrorMsg("GPS測位中です（屋外・窓際で精度が向上します）");
          }
        },
        {
          enableHighAccuracy: true,
          maximumAge: 4000,
          timeout: 15000,
        }
      );

      const carObj = cars.find((c) => c.carpoolId === myCarpoolId);
      toast.success(
        `${carObj ? `${carObj.carNumber}号車` : "選択号車"}の位置共有をONにしました`
      );
    },
    [
      myCarpoolId,
      myDraftStatus,
      snapshot?.isDemo,
      acquireWakeLock,
      pushLiveUpdate,
      stopBroadcasting,
      cars,
    ]
  );

  const handleToggleSharing = useCallback(() => {
    if (isBroadcasting) {
      void stopBroadcasting({ wipePin: true });
      toast.info("位置共有をOFFにしました（地図から現在地ピンを消去）");
    } else {
      void startBroadcasting();
    }
  }, [isBroadcasting, stopBroadcasting, startBroadcasting]);

  const handleSelectStamp = useCallback(
    async (nextStatus: ConvoyVehicleStatus) => {
      if (!canShareConvoyLocation) {
        toast.error("閲覧専用メンバーのため状況スタンプの発信はできません");
        return;
      }
      if (!myCarpoolId) {
        toast.error("発信する号車を選択してください");
        return;
      }
      setMyDraftStatus(nextStatus);
      myDraftStatusRef.current = nextStatus;
      const carObj = cars.find((c) => c.carpoolId === myCarpoolId);
      const carLabel = carObj ? `${carObj.carNumber}号車` : "号車";

      if (nextStatus === "arrived") {
        const fallbackCoords =
          lastCoordsRef.current ||
          (resolvedDestCoords
            ? {
                lat: resolvedDestCoords.lat,
                lng: resolvedDestCoords.lng,
                heading: null,
                speedKmh: 0,
                accuracyM: null,
              }
            : null);
        if (watchIdRef.current !== null && typeof navigator !== "undefined") {
          navigator.geolocation?.clearWatch(watchIdRef.current);
          watchIdRef.current = null;
        }
        await releaseWakeLock();
        setIsBroadcasting(false);
        await pushLiveUpdate({
          carpoolId: myCarpoolId,
          isSharing: false,
          status: "arrived",
          coords: fallbackCoords,
        });
        toast.success(
          `${carLabel}「🏁 到着！」を記録しました（GPS自動送信を完了）`
        );
        return;
      }

      lastSentAtRef.current = Date.now();
      if (!isBroadcasting) {
        // まだ共有ONでない場合はステータス更新と同時に共有を開始
        await startBroadcasting(nextStatus);
      } else {
        await pushLiveUpdate({
          carpoolId: myCarpoolId,
          isSharing: true,
          status: nextStatus,
          coords: lastCoordsRef.current,
        });
        const label =
          STAMP_OPTIONS.find((s) => s.status === nextStatus)?.buttonLabel ||
          nextStatus;
        toast.success(`${carLabel}の状況を「${label}」に更新しました`);
      }
    },
    [
      myCarpoolId,
      cars,
      resolvedDestCoords,
      releaseWakeLock,
      pushLiveUpdate,
      isBroadcasting,
      startBroadcasting,
    ]
  );

  // ==========================================
  // 4. Google Maps SDK 初期化 & 目的地座標解決
  // ==========================================
  const effectiveApiKey = useMemo(() => {
    const serverKey = snapshot?.googleMapsApiKey?.trim();
    if (serverKey) return serverKey;
    const envKey = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();
    return envKey || null;
  }, [snapshot?.googleMapsApiKey]);

  const ignoredGeoQueries = useMemo(
    () => new Set(["出発地未設定", "目的地未設定", "集合場所", "解散場所"]),
    []
  );

  const destQuery = useMemo(
    () =>
      (
        (!effectiveIsDemo
          ? snapshot?.destination?.directionsTarget ||
            snapshot?.destination?.address ||
            snapshot?.destination?.name
          : "") ||
        (direction === "outbound" ? destinationText : gatherLocationText) ||
        snapshot?.destination?.directionsTarget ||
        snapshot?.destination?.address ||
        snapshot?.destination?.name ||
        ""
      ).trim(),
    [
      effectiveIsDemo,
      snapshot?.destination,
      destinationText,
      gatherLocationText,
      direction,
    ]
  );

  const originQuery = useMemo(
    () =>
      (
        (!effectiveIsDemo
          ? snapshot?.gatherPoint?.directionsTarget ||
            snapshot?.gatherPoint?.address ||
            snapshot?.gatherPoint?.name
          : "") ||
        (direction === "outbound" ? gatherLocationText : destinationText) ||
        snapshot?.gatherPoint?.directionsTarget ||
        snapshot?.gatherPoint?.address ||
        snapshot?.gatherPoint?.name ||
        ""
      ).trim(),
    [
      effectiveIsDemo,
      snapshot?.gatherPoint,
      gatherLocationText,
      destinationText,
      direction,
    ]
  );

  const effectiveWaypoints = useMemo(() => {
    const snapByName = new Map(
      (snapshot?.waypoints || []).map((w) => [w.name.trim(), w])
    );
    if (waypoints !== undefined) {
      return waypoints
        .map((w) => {
          const cleanName = (w.name || "").trim();
          if (!cleanName) return null;
          const snap = snapByName.get(cleanName);
          return {
            name: cleanName,
            query: (snap?.directionsTarget || snap?.address || cleanName).trim(),
            lat: typeof snap?.latitude === "number" ? snap.latitude : null,
            lng: typeof snap?.longitude === "number" ? snap.longitude : null,
          };
        })
        .filter(
          (
            item
          ): item is {
            name: string;
            query: string;
            lat: number | null;
            lng: number | null;
          } => Boolean(item)
        );
    }
    return (snapshot?.waypoints || [])
      .map((w) => ({
        name: (w.name || "").trim(),
        query: (w.directionsTarget || w.address || w.name || "").trim(),
        lat: typeof w.latitude === "number" ? w.latitude : null,
        lng: typeof w.longitude === "number" ? w.longitude : null,
      }))
      .filter((w) => Boolean(w.name));
  }, [waypoints, snapshot?.waypoints]);

  const effectiveWaypointsKey = useMemo(
    () =>
      effectiveWaypoints
        .map((w) => `${w.name}:${w.query}:${w.lat ?? ""},${w.lng ?? ""}`)
        .join("|"),
    [effectiveWaypoints]
  );

  // サーバー側緯度経度の反映 ＆ 文字列変更時の古い座標クリア
  useEffect(() => {
    const canUseSnapshotDestCoords = Boolean(
      destQuery &&
        (!effectiveIsDemo ||
          (snapshot?.destination?.name || "").trim() === destQuery)
    );
    const lat = canUseSnapshotDestCoords
      ? snapshot?.destination?.latitude
      : null;
    const lng = canUseSnapshotDestCoords
      ? snapshot?.destination?.longitude
      : null;
    if (typeof lat === "number" && typeof lng === "number") {
      setResolvedDestCoords({ lat, lng });
    } else {
      setResolvedDestCoords(null);
    }
  }, [
    effectiveIsDemo,
    snapshot?.destination?.latitude,
    snapshot?.destination?.longitude,
    snapshot?.destination?.name,
    destQuery,
    direction,
  ]);

  useEffect(() => {
    const canUseSnapshotOriginCoords = Boolean(
      originQuery &&
        (!effectiveIsDemo ||
          (snapshot?.gatherPoint?.name || "").trim() === originQuery)
    );
    const lat = canUseSnapshotOriginCoords
      ? snapshot?.gatherPoint?.latitude
      : null;
    const lng = canUseSnapshotOriginCoords
      ? snapshot?.gatherPoint?.longitude
      : null;
    if (typeof lat === "number" && typeof lng === "number") {
      setResolvedOriginCoords({ lat, lng });
    } else {
      setResolvedOriginCoords(null);
    }
  }, [
    effectiveIsDemo,
    snapshot?.gatherPoint?.latitude,
    snapshot?.gatherPoint?.longitude,
    snapshot?.gatherPoint?.name,
    originQuery,
    direction,
  ]);

  // Google Maps JS API ロード
  useEffect(() => {
    if (!effectiveApiKey || !isExpanded) {
      setGoogleSdkReady(false);
      return;
    }

    setGoogleMapAuthFailed(false);
    const onAuthFail = () => {
      setGoogleMapAuthFailed(true);
      setGoogleSdkReady(false);
    };
    authFailureListeners.add(onAuthFail);

    let cancelled = false;
    loadGoogleMapsApi(effectiveApiKey)
      .then((ns) => {
        if (cancelled) return;
        gmapsNsRef.current = ns;
        setGoogleSdkReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setGoogleMapAuthFailed(true);
          setGoogleSdkReady(false);
        }
      });

    return () => {
      cancelled = true;
      authFailureListeners.delete(onAuthFail);
    };
  }, [effectiveApiKey, isExpanded]);

  const resolvedOriginCoordsRef = useRef<GoogleLatLngLiteral | null>(
    resolvedOriginCoords
  );
  resolvedOriginCoordsRef.current = resolvedOriginCoords;
  const resolvedDestCoordsRef = useRef<GoogleLatLngLiteral | null>(
    resolvedDestCoords
  );
  resolvedDestCoordsRef.current = resolvedDestCoords;
  const lastHandledRetryTickRef = useRef<number>(0);

  // 目的地座標を Google Maps Geocoder で解決（localStorageキャッシュ＋近傍boundsバイアス）
  useEffect(() => {
    if (
      !googleSdkReady ||
      !gmapsNsRef.current ||
      resolvedDestCoords !== null ||
      !destQuery ||
      ignoredGeoQueries.has(destQuery)
    ) {
      return;
    }

    const cacheKey = `${GEOCODE_CACHE_PREFIX}${destQuery}`;
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as GoogleLatLngLiteral;
        if (
          typeof parsed?.lat === "number" &&
          typeof parsed?.lng === "number"
        ) {
          setResolvedDestCoords(parsed);
          return;
        }
      }
    } catch {
      // ignore storage error
    }

    let cancelled = false;
    const geocoder = new gmapsNsRef.current.Geocoder();
    const biasBounds = buildGeocoderBiasBounds(resolvedOriginCoordsRef.current);
    geocoder.geocode(
      {
        address: destQuery,
        region: "JP",
        ...(biasBounds ? { bounds: biasBounds } : {}),
      },
      (results, status) => {
        if (cancelled) return;
        if (status === "OK" && results && results[0]?.geometry?.location) {
          const loc = results[0].geometry.location;
          const coords = { lat: loc.lat(), lng: loc.lng() };
          setResolvedDestCoords(coords);
          try {
            localStorage.setItem(cacheKey, JSON.stringify(coords));
          } catch {
            // ignore
          }
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [googleSdkReady, resolvedDestCoords, destQuery, ignoredGeoQueries]);

  // 出発地座標を Google Maps Geocoder で解決（localStorageキャッシュ＋近傍boundsバイアス）
  useEffect(() => {
    if (
      !googleSdkReady ||
      !gmapsNsRef.current ||
      resolvedOriginCoords !== null ||
      !originQuery ||
      ignoredGeoQueries.has(originQuery)
    ) {
      return;
    }

    const cacheKey = `${GEOCODE_CACHE_PREFIX}${originQuery}`;
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as GoogleLatLngLiteral;
        if (
          typeof parsed?.lat === "number" &&
          typeof parsed?.lng === "number"
        ) {
          setResolvedOriginCoords(parsed);
          return;
        }
      }
    } catch {
      // ignore storage error
    }

    let cancelled = false;
    const geocoder = new gmapsNsRef.current.Geocoder();
    const biasBounds = buildGeocoderBiasBounds(resolvedDestCoordsRef.current);
    geocoder.geocode(
      {
        address: originQuery,
        region: "JP",
        ...(biasBounds ? { bounds: biasBounds } : {}),
      },
      (results, status) => {
        if (cancelled) return;
        if (status === "OK" && results && results[0]?.geometry?.location) {
          const loc = results[0].geometry.location;
          const coords = { lat: loc.lat(), lng: loc.lng() };
          setResolvedOriginCoords(coords);
          try {
            localStorage.setItem(cacheKey, JSON.stringify(coords));
          } catch {
            // ignore
          }
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [googleSdkReady, resolvedOriginCoords, originQuery, ignoredGeoQueries]);

  const originCoordKey = resolvedOriginCoords
    ? `${resolvedOriginCoords.lat.toFixed(4)},${resolvedOriginCoords.lng.toFixed(
        4
      )}`
    : "";
  const destCoordKey = resolvedDestCoords
    ? `${resolvedDestCoords.lat.toFixed(4)},${resolvedDestCoords.lng.toFixed(4)}`
    : "";

  // 経由地座標を Google Maps Geocoder で解決（出発・目的地回廊boundsバイアス＋最適候補選定）
  useEffect(() => {
    const initialCoords: Array<GoogleLatLngLiteral | null> =
      effectiveWaypoints.map((w) => {
        if (typeof w.lat === "number" && typeof w.lng === "number") {
          return { lat: w.lat, lng: w.lng };
        }
        if (w.query && !ignoredGeoQueries.has(w.query)) {
          try {
            const cached = localStorage.getItem(
              `${GEOCODE_CACHE_PREFIX}${w.query}`
            );
            if (cached) {
              const parsed = JSON.parse(cached) as GoogleLatLngLiteral;
              if (
                typeof parsed?.lat === "number" &&
                typeof parsed?.lng === "number"
              ) {
                return parsed;
              }
            }
          } catch {
            // ignore
          }
        }
        return null;
      });

    setResolvedWaypointCoords(initialCoords);

    if (!googleSdkReady || !gmapsNsRef.current) {
      return;
    }

    const needsGeocode = effectiveWaypoints.some(
      (wp, idx) =>
        initialCoords[idx] === null &&
        Boolean(wp.query) &&
        !ignoredGeoQueries.has(wp.query)
    );
    if (!needsGeocode) {
      return;
    }

    const hasPendingEndpointGeo =
      (Boolean(originQuery && !ignoredGeoQueries.has(originQuery)) &&
        !resolvedOriginCoordsRef.current) ||
      (Boolean(destQuery && !ignoredGeoQueries.has(destQuery)) &&
        !resolvedDestCoordsRef.current);

    let cancelled = false;
    const timerId = window.setTimeout(
      () => {
        if (cancelled || !gmapsNsRef.current) return;
        const geocoder = new gmapsNsRef.current.Geocoder();
        const wpBiasBounds = buildGeocoderCorridorBounds(
          resolvedOriginCoordsRef.current,
          resolvedDestCoordsRef.current
        );

        effectiveWaypoints.forEach((wp, idx) => {
          if (initialCoords[idx] !== null) return;
          if (!wp.query || ignoredGeoQueries.has(wp.query)) return;

          geocoder.geocode(
            {
              address: wp.query,
              region: "JP",
              ...(wpBiasBounds ? { bounds: wpBiasBounds } : {}),
            },
            (results, status) => {
              if (cancelled) return;
              if (status === "OK" && results && results.length > 0) {
                const coords = selectBestGeocodeResult(
                  results,
                  resolvedOriginCoordsRef.current,
                  resolvedDestCoordsRef.current
                );
                if (!coords) return;
                try {
                  localStorage.setItem(
                    `${GEOCODE_CACHE_PREFIX}${wp.query}`,
                    JSON.stringify(coords)
                  );
                } catch {
                  // ignore
                }
                setResolvedWaypointCoords((prev) => {
                  if (prev.length !== effectiveWaypoints.length) return prev;
                  const next = [...prev];
                  next[idx] = coords;
                  return next;
                });
              }
            }
          );
        });
      },
      hasPendingEndpointGeo ? 350 : 0
    );

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    googleSdkReady,
    effectiveWaypointsKey,
    ignoredGeoQueries,
    originCoordKey,
    destCoordKey,
    originQuery,
    destQuery,
  ]);

  const useRealGoogleMap = Boolean(effectiveApiKey && !googleMapAuthFailed);

  // ==========================================
  // 4.5 道路沿いルート形状（Google Routes/Directions ➔ Valhalla/OSRM ➔ 直線フォールバック）
  // ==========================================
  const nowRefMs = snapshot?.serverTime || Date.now();
  const activeTargetLabel = (
    (effectiveIsDemo
      ? direction === "outbound"
        ? destinationText
        : gatherLocationText
      : snapshot?.destination?.name ||
        (direction === "outbound" ? destinationText : gatherLocationText)) || ""
  ).trim();
  const activeOriginLabel = (
    (effectiveIsDemo
      ? direction === "outbound"
        ? gatherLocationText
        : destinationText
      : snapshot?.gatherPoint?.name ||
        (direction === "outbound" ? gatherLocationText : destinationText)) || ""
  ).trim();

  const routeAnchorPoints = useMemo(() => {
    const stops: Array<{
      id: string;
      kind: "origin" | "waypoint" | "destination";
      role: RouteAnchorRole;
      label: string;
      stepLabel: string;
      coords: GoogleLatLngLiteral | null;
    }> = [];

    if (activeOriginLabel) {
      stops.push({
        id: "origin",
        kind: "origin",
        role: classifyRouteAnchorRole(activeOriginLabel, "origin"),
        label: activeOriginLabel,
        stepLabel: direction === "outbound" ? "出発" : "現地発",
        coords: resolvedOriginCoords,
      });
    }

    effectiveWaypoints.forEach((wp, idx) => {
      stops.push({
        id: `wp-${idx}`,
        kind: "waypoint",
        role: classifyRouteAnchorRole(wp.name, "waypoint"),
        label: wp.name,
        stepLabel: `経由${idx + 1}`,
        coords: resolvedWaypointCoords[idx] ?? null,
      });
    });

    if (activeTargetLabel) {
      stops.push({
        id: "destination",
        kind: "destination",
        role: classifyRouteAnchorRole(activeTargetLabel, "destination"),
        label: activeTargetLabel,
        stepLabel: direction === "outbound" ? "目的地" : "解散",
        coords: resolvedDestCoords,
      });
    }

    return stops;
  }, [
    activeOriginLabel,
    activeTargetLabel,
    direction,
    effectiveWaypoints,
    resolvedOriginCoords,
    resolvedWaypointCoords,
    resolvedDestCoords,
  ]);

  const resolvedAnchors = useMemo<RouteAnchorPoint[]>(
    () =>
      routeAnchorPoints
        .filter(
          (stop): stop is typeof stop & { coords: GoogleLatLngLiteral } =>
            Boolean(stop.coords)
        )
        .map((stop) => ({
          lat: stop.coords.lat,
          lng: stop.coords.lng,
          role: stop.role,
        })),
    [routeAnchorPoints]
  );

  const resolvedAnchorCoords = useMemo<GoogleLatLngLiteral[]>(
    () => resolvedAnchors.map((a) => ({ lat: a.lat, lng: a.lng })),
    [resolvedAnchors]
  );

  const resolvedAnchorsRef = useRef(resolvedAnchors);
  resolvedAnchorsRef.current = resolvedAnchors;

  const resolvedAnchorKey = useMemo(
    () => normalizeRouteAnchorsCacheKey(resolvedAnchors),
    [resolvedAnchors]
  );

  const hasHighwayWaypoints = useMemo(
    () =>
      routeAnchorPoints.some(
        (stop) => stop.kind === "waypoint" && isHighwayFacilityRole(stop.role)
      ),
    [routeAnchorPoints]
  );

  useEffect(() => {
    const anchorPoints = resolvedAnchorsRef.current;
    const isManualRetry =
      roadRouteRetryTick !== lastHandledRetryTickRef.current;
    lastHandledRetryTickRef.current = roadRouteRetryTick;

    if (anchorPoints.length < 2 || !resolvedAnchorKey) {
      setRoadRoute(null);
      setIsLoadingRoadRoute(false);
      return;
    }

    const cacheKey = `${ROAD_ROUTE_CACHE_PREFIX}${
      avoidTolls ? "notoll" : "std"
    }:${resolvedAnchorKey}`;
    const apiKeyFp = effectiveApiKey
      ? getApiKeyFingerprint(effectiveApiKey)
      : "";

    if (isManualRetry) {
      try {
        localStorage.removeItem(cacheKey);
      } catch {
        // ignore
      }
      if (apiKeyFp) {
        try {
          sessionStorage.removeItem(`${GOOGLE_ROUTES_DENIED_PREFIX}${apiKeyFp}`);
          sessionStorage.removeItem(
            `${GOOGLE_DIRECTIONS_DENIED_PREFIX}${apiKeyFp}`
          );
        } catch {
          // ignore
        }
      }
    }

    const readSessionDenied = (flagKey: string): boolean => {
      try {
        return sessionStorage.getItem(flagKey) === "1";
      } catch {
        return false;
      }
    };
    const writeSessionDenied = (flagKey: string) => {
      try {
        sessionStorage.setItem(flagKey, "1");
      } catch {
        // ignore
      }
    };

    const canTryGoogle = Boolean(
      useRealGoogleMap && googleSdkReady && gmapsNsRef.current && apiKeyFp
    );
    const routesDenied = canTryGoogle
      ? readSessionDenied(`${GOOGLE_ROUTES_DENIED_PREFIX}${apiKeyFp}`)
      : true;
    const directionsDenied = canTryGoogle
      ? readSessionDenied(`${GOOGLE_DIRECTIONS_DENIED_PREFIX}${apiKeyFp}`)
      : true;
    const shouldTryGoogle = canTryGoogle && (!routesDenied || !directionsDenied);

    let cachedOsmFallback: RoadRouteGeometryResult | null = null;
    if (!isManualRetry) {
      try {
        const rawCached = localStorage.getItem(cacheKey);
        if (rawCached) {
          const parsed = JSON.parse(rawCached) as {
            savedAt?: number;
            route?: RoadRouteGeometryResult;
          };
          if (
            parsed?.route &&
            parsed.route.source !== "straight" &&
            Array.isArray(parsed.route.path) &&
            parsed.route.path.length >= 2 &&
            typeof parsed.savedAt === "number" &&
            Date.now() - parsed.savedAt < ROAD_ROUTE_CACHE_TTL_MS
          ) {
            const isCachedGoogle =
              parsed.route.source === "google_routes" ||
              parsed.route.source === "google_directions";
            if (isCachedGoogle || !shouldTryGoogle) {
              setRoadRoute(parsed.route);
              setIsLoadingRoadRoute(false);
              return;
            }
            cachedOsmFallback = parsed.route;
          }
        }
      } catch {
        // ignore storage error
      }
    }

    let cancelled = false;
    const abortController = new AbortController();
    setRoadRoute(cachedOsmFallback);
    setIsLoadingRoadRoute(true);

    const saveToCache = (routeToSave: RoadRouteGeometryResult) => {
      if (routeToSave.source === "straight") return;
      try {
        localStorage.setItem(
          cacheKey,
          JSON.stringify({
            savedAt: Date.now(),
            route: routeToSave,
          })
        );
      } catch {
        // ignore storage quota error
      }
    };

    const fetchServerRoadRoute = async (
      anchorsToFetch: RouteAnchorPoint[]
    ): Promise<RoadRouteGeometryResult | null> => {
      if (anchorsToFetch.length < 2) return null;
      const pointsParam = anchorsToFetch
        .map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`)
        .join(";");
      const rolesParam = serializeRolesQueryParam(
        anchorsToFetch.map(
          (p, i) =>
            p.role ??
            (i === 0 || i === anchorsToFetch.length - 1 ? "endpoint" : "via")
        )
      );
      const qs = new URLSearchParams({
        teamId: teamId || "demo-team",
        points: pointsParam,
        roles: rolesParam,
        avoidTolls: avoidTolls ? "1" : "0",
      });
      try {
        const res = await fetch(
          `/api/liff/carpool-convoy/route-geometry?${qs.toString()}`,
          {
            signal: abortController.signal,
            cache: "no-store",
          }
        );
        if (!res.ok) return null;
        const data = (await res.json()) as {
          success?: boolean;
          route?: RoadRouteGeometryResult;
        };
        if (
          data?.success &&
          data.route &&
          Array.isArray(data.route.path) &&
          data.route.path.length >= 2
        ) {
          return data.route;
        }
      } catch {
        // abort または上流障害
      }
      return null;
    };

    type GoogleSingleRunResult = {
      route: Omit<RoadRouteGeometryResult, "source"> | null;
      denied: boolean;
    };

    const resolveGoogleWithHighwayRepair = async (
      anchorsToRoute: RouteAnchorPoint[],
      runFn: (pts: RouteAnchorPoint[]) => Promise<GoogleSingleRunResult>,
      sourceName: "google_routes" | "google_directions"
    ): Promise<{
      result: RoadRouteGeometryResult | null;
      denied: boolean;
    }> => {
      const primaryRes = await runFn(anchorsToRoute);
      if (cancelled) return { result: null, denied: primaryRes.denied };
      if (primaryRes.denied) return { result: null, denied: true };

      const hwIndices: number[] = [];
      for (let i = 1; i < anchorsToRoute.length - 1; i++) {
        if (isHighwayFacilityRole(anchorsToRoute[i].role)) {
          hwIndices.push(i);
        }
      }

      const primary = primaryRes.route;
      if (!primary) {
        if (hwIndices.length === 0) {
          return { result: null, denied: false };
        }
        const hwSet = new Set(hwIndices);
        const nonHwAnchors = anchorsToRoute.filter((_, i) => !hwSet.has(i));
        const omittedHwAnchors = anchorsToRoute.filter((_, i) => hwSet.has(i));
        if (nonHwAnchors.length < 2) {
          return { result: null, denied: false };
        }
        const relaxedRes = await runFn(nonHwAnchors);
        if (cancelled || relaxedRes.denied || !relaxedRes.route) {
          return { result: null, denied: relaxedRes.denied };
        }
        let prevIdx = -1;
        for (const anchor of omittedHwAnchors) {
          const threshold =
            anchor.role === "jct" ? 900 : anchor.role === "ic" ? 800 : 550;
          const { distanceMeters, closestIndex } = minDistancePointToPathMeters(
            anchor,
            relaxedRes.route.path
          );
          if (distanceMeters > threshold || closestIndex < prevIdx) {
            return { result: null, denied: false };
          }
          prevIdx = closestIndex;
        }
        if (
          detectHighwayWaypointAnomalies(relaxedRes.route.path, anchorsToRoute)
            .hasAnomaly
        ) {
          return { result: null, denied: false };
        }
        return {
          result: { ...relaxedRes.route, source: sourceName },
          denied: false,
        };
      }

      if (hwIndices.length > 0) {
        const anomaly = detectHighwayWaypointAnomalies(
          primary.path,
          anchorsToRoute
        );
        let anchorChordMeters = 0;
        for (let i = 1; i < anchorsToRoute.length; i++) {
          anchorChordMeters += haversineMeters(
            anchorsToRoute[i - 1],
            anchorsToRoute[i]
          );
        }
        const hasSuspiciousDetour =
          primary.distanceMeters > anchorChordMeters * 1.48 &&
          primary.distanceMeters - anchorChordMeters > 2500;

        if (anomaly.hasAnomaly || hasSuspiciousDetour) {
          const omitIndices =
            anomaly.flaggedAnchorIndices.length > 0
              ? anomaly.flaggedAnchorIndices
              : hwIndices;
          const omitSet = new Set(omitIndices);
          const relaxedAnchors = anchorsToRoute.filter(
            (_, idx) => !omitSet.has(idx)
          );
          const omittedAnchors = anchorsToRoute.filter((_, idx) =>
            omitSet.has(idx)
          );

          if (relaxedAnchors.length >= 2 && omittedAnchors.length > 0) {
            const relaxedRes = await runFn(relaxedAnchors);
            if (cancelled) return { result: null, denied: false };
            if (
              !relaxedRes.denied &&
              relaxedRes.route &&
              isRelaxedRouteCleanerForWaypoints({
                originalRoute: primary,
                relaxedRoute: relaxedRes.route,
                omittedAnchors,
                allAnchors: anchorsToRoute,
                originalHadAnomaly: anomaly.hasAnomaly,
              })
            ) {
              return {
                result: { ...relaxedRes.route, source: sourceName },
                denied: false,
              };
            }
          }

          if (anomaly.hasAnomaly) {
            const valhallaRoute = await fetchServerRoadRoute(anchorsToRoute);
            if (cancelled) return { result: null, denied: false };
            if (
              valhallaRoute &&
              valhallaRoute.source !== "straight" &&
              !detectHighwayWaypointAnomalies(
                valhallaRoute.path,
                anchorsToRoute
              ).hasAnomaly &&
              valhallaRoute.distanceMeters < primary.distanceMeters
            ) {
              return { result: valhallaRoute, denied: false };
            }
          }
        }
      }

      return {
        result: { ...primary, source: sourceName },
        denied: false,
      };
    };

    const timerId = window.setTimeout(async () => {
      try {
        // Tier 1a: Google Maps JS Routes API (via: true で通過点扱い・ループ自動修復)
        if (
          canTryGoogle &&
          !routesDenied &&
          gmapsNsRef.current?.importLibrary
        ) {
          try {
            const routesLib = await gmapsNsRef.current.importLibrary("routes");
            if (cancelled) return;
            const RouteClass = routesLib?.Route as
              | {
                  computeRoutes?: (
                    req: Record<string, unknown>
                  ) => Promise<{ routes?: unknown[] }>;
                }
              | undefined;
            if (RouteClass?.computeRoutes) {
              const runComputeRoutes = async (
                anchorsToRoute: RouteAnchorPoint[]
              ): Promise<GoogleSingleRunResult> => {
                try {
                  const intermediates = anchorsToRoute
                    .slice(1, -1)
                    .map((pt) => ({
                      location: { lat: pt.lat, lng: pt.lng },
                      via: true,
                    }));
                  const computeRes = await RouteClass.computeRoutes!({
                    origin: {
                      lat: anchorsToRoute[0].lat,
                      lng: anchorsToRoute[0].lng,
                    },
                    destination: {
                      lat: anchorsToRoute[anchorsToRoute.length - 1].lat,
                      lng: anchorsToRoute[anchorsToRoute.length - 1].lng,
                    },
                    ...(intermediates.length > 0 ? { intermediates } : {}),
                    travelMode: "DRIVING",
                    routingPreference: "TRAFFIC_UNAWARE",
                    routeModifiers: { avoidTolls },
                    region: "JP",
                    fields: ["path", "distanceMeters", "durationMillis", "legs"],
                  });
                  return {
                    route: extractGoogleComputedRoute(computeRes?.routes?.[0]),
                    denied: false,
                  };
                } catch (err) {
                  return {
                    route: null,
                    denied: isGoogleApiPermissionError(err),
                  };
                }
              };

              const routesOut = await resolveGoogleWithHighwayRepair(
                anchorPoints,
                runComputeRoutes,
                "google_routes"
              );
              if (cancelled) return;
              if (routesOut.denied) {
                writeSessionDenied(`${GOOGLE_ROUTES_DENIED_PREFIX}${apiKeyFp}`);
              }
              if (routesOut.result) {
                setRoadRoute(routesOut.result);
                saveToCache(routesOut.result);
                return;
              }
            }
          } catch (err) {
            if (isGoogleApiPermissionError(err)) {
              writeSessionDenied(`${GOOGLE_ROUTES_DENIED_PREFIX}${apiKeyFp}`);
            }
          }
        }

        // Tier 1b: Google Maps JS Legacy DirectionsService (stopover: false で通過点扱い・ループ自動修復)
        if (
          canTryGoogle &&
          !directionsDenied &&
          gmapsNsRef.current?.DirectionsService
        ) {
          const runDirections = (
            anchorsToRoute: RouteAnchorPoint[]
          ): Promise<GoogleSingleRunResult> =>
            new Promise((resolve) => {
              try {
                const svc = new gmapsNsRef.current!.DirectionsService!();
                const waypointsReq = anchorsToRoute
                  .slice(1, -1)
                  .map((pt) => ({
                    location: { lat: pt.lat, lng: pt.lng },
                    stopover: false,
                  }));
                svc.route(
                  {
                    origin: {
                      lat: anchorsToRoute[0].lat,
                      lng: anchorsToRoute[0].lng,
                    },
                    destination: {
                      lat: anchorsToRoute[anchorsToRoute.length - 1].lat,
                      lng: anchorsToRoute[anchorsToRoute.length - 1].lng,
                    },
                    ...(waypointsReq.length > 0
                      ? { waypoints: waypointsReq }
                      : {}),
                    travelMode: "DRIVING",
                    avoidTolls,
                    region: "JP",
                    provideRouteAlternatives: false,
                  },
                  (res, status) => {
                    if (status === "OK" && res && typeof res === "object") {
                      const routesArr = (res as { routes?: unknown[] }).routes;
                      resolve({
                        route: extractGoogleDirectionsRoute(routesArr?.[0]),
                        denied: false,
                      });
                    } else {
                      resolve({
                        route: null,
                        denied: status === "REQUEST_DENIED",
                      });
                    }
                  }
                );
              } catch {
                resolve({ route: null, denied: false });
              }
            });

          const directionsOut = await resolveGoogleWithHighwayRepair(
            anchorPoints,
            runDirections,
            "google_directions"
          );
          if (cancelled) return;
          if (directionsOut.denied) {
            writeSessionDenied(`${GOOGLE_DIRECTIONS_DENIED_PREFIX}${apiKeyFp}`);
          }
          if (directionsOut.result) {
            setRoadRoute(directionsOut.result);
            saveToCache(directionsOut.result);
            return;
          }
        }

        if (cachedOsmFallback) {
          setRoadRoute(cachedOsmFallback);
          return;
        }

        // Tier 2: サーバー経由 役割別スナップ調整済み Valhalla ➔ OSRM フォールバック
        const serverRoute = await fetchServerRoadRoute(anchorPoints);
        if (cancelled) return;

        if (serverRoute) {
          setRoadRoute(serverRoute);
          saveToCache(serverRoute);
        } else {
          setRoadRoute(buildStraightFallbackRoute(anchorPoints));
        }
      } catch {
        if (!cancelled) {
          setRoadRoute(
            cachedOsmFallback ?? buildStraightFallbackRoute(anchorPoints)
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingRoadRoute(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      abortController.abort();
    };
  }, [
    teamId,
    resolvedAnchorKey,
    avoidTolls,
    useRealGoogleMap,
    googleSdkReady,
    effectiveApiKey,
    roadRouteRetryTick,
  ]);

  // Google Map インスタンス生成（永続ホスト要素を使用し全画面切替時の再課金をゼロ化）
  useEffect(() => {
    if (
      !googleSdkReady ||
      !useRealGoogleMap ||
      !isExpanded ||
      !gmapsNsRef.current
    ) {
      return;
    }

    const targetSlot = isFullscreen
      ? fullscreenMapSlotRef.current
      : inlineMapSlotRef.current;
    if (!targetSlot) return;

    if (!mapInstanceRef.current) {
      const gmaps = gmapsNsRef.current;
      const hostEl = mapHostElRef.current || document.createElement("div");
      hostEl.className = "w-full h-full";
      mapHostElRef.current = hostEl;
      if (hostEl.parentElement !== targetSlot) {
        targetSlot.appendChild(hostEl);
      }

      const initialCenter = resolvedDestCoords ||
        resolvedOriginCoords || {
          lat: 35.5458,
          lng: 139.6895,
        };
      const map = new gmaps.Map(hostEl, {
        center: initialCenter,
        zoom: 13,
        mapTypeId: mapType,
        disableDefaultUI: true,
        zoomControl: true,
        clickableIcons: false,
        gestureHandling: "greedy",
      });
      map.addListener("dragstart", () => {
        userHasInteractedMapRef.current = true;
      });
      mapInstanceRef.current = map;

      const traffic = new gmaps.TrafficLayer();
      traffic.setMap(showTraffic ? map : null);
      trafficLayerRef.current = traffic;
    }
  }, [
    googleSdkReady,
    useRealGoogleMap,
    isExpanded,
    isFullscreen,
    resolvedDestCoords,
    resolvedOriginCoords,
    mapType,
    showTraffic,
  ]);

  // 全画面／インライン切替時に単一の Google Map DOM ノードをスムーズに移設＆リサイズ通知
  useLayoutEffect(() => {
    const host = mapHostElRef.current;
    const map = mapInstanceRef.current;
    if (!host || !map || !isExpanded || !googleSdkReady || !useRealGoogleMap) {
      return;
    }

    const targetSlot = isFullscreen
      ? fullscreenMapSlotRef.current
      : inlineMapSlotRef.current;
    if (targetSlot && host.parentElement !== targetSlot) {
      targetSlot.appendChild(host);
    }

    const rafId = window.requestAnimationFrame(() => {
      if (mapInstanceRef.current) {
        gmapsNsRef.current?.event?.trigger?.(
          mapInstanceRef.current,
          "resize"
        );
        if (!userHasInteractedMapRef.current) {
          fitAllPinsOnMapRef.current();
        }
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isFullscreen, isExpanded, googleSdkReady, useRealGoogleMap]);

  useEffect(() => {
    if (!isExpanded) {
      setIsFullscreen(false);
    }
  }, [isExpanded]);

  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isKeyModalOpen) return;
      const dialogs = document.querySelectorAll(
        '[role="dialog"], [aria-modal="true"]'
      );
      const topDialog = dialogs[dialogs.length - 1];
      if (
        fullscreenDialogRef.current &&
        topDialog === fullscreenDialogRef.current
      ) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen, isKeyModalOpen]);

  // 折りたたみ時・エラー時・画面離脱（アンマウント）時にマーカー・Polyline・TrafficLayer参照を確実解放
  useEffect(() => {
    const cleanupMapLayerRefs = () => {
      destMarkerRef.current?.setMap(null);
      destMarkerRef.current = null;
      originMarkerRef.current?.setMap(null);
      originMarkerRef.current = null;
      waypointMarkersRef.current.forEach((m) => m.setMap(null));
      waypointMarkersRef.current = [];
      routeCasingPolylineRef.current?.setMap(null);
      routeCasingPolylineRef.current = null;
      routePolylineRef.current?.setMap(null);
      routePolylineRef.current = null;
      vehicleMarkersRef.current.forEach((m) => m.setMap(null));
      vehicleMarkersRef.current.clear();
      trafficLayerRef.current?.setMap(null);
      trafficLayerRef.current = null;
      mapInstanceRef.current = null;
      if (mapHostElRef.current) {
        mapHostElRef.current.remove();
        mapHostElRef.current = null;
      }
    };

    if (!isExpanded || !useRealGoogleMap) {
      cleanupMapLayerRefs();
    }
    return () => {
      cleanupMapLayerRefs();
    };
  }, [isExpanded, useRealGoogleMap]);

  // マップ種別 & 渋滞レイヤー切替反映
  useEffect(() => {
    if (mapInstanceRef.current) {
      mapInstanceRef.current.setMapTypeId(mapType);
    }
  }, [mapType]);

  useEffect(() => {
    if (trafficLayerRef.current && mapInstanceRef.current) {
      trafficLayerRef.current.setMap(showTraffic ? mapInstanceRef.current : null);
    }
  }, [showTraffic]);

  // ==========================================
  // 5. 各号車の表示データ合成 & マーカー同期
  // ==========================================
  const enrichedCars = useMemo(() => {
    return cars.map((car) => {
      const live = snapshot?.states[car.carpoolId] || null;
      const isStale = Boolean(
        live &&
          live.isSharing &&
          live.status !== "arrived" &&
          nowRefMs - live.updatedAt >= STALE_THRESHOLD_MS
      );
      const agoLabel = live ? formatUpdatedAgo(live.updatedAt, nowRefMs) : "未発信";
      const hasCoords = Boolean(
        live &&
          typeof live.latitude === "number" &&
          typeof live.longitude === "number"
      );

      let distanceInfo: { roadKm: number; etaMin: number } | null = null;
      if (
        hasCoords &&
        live &&
        live.status !== "arrived" &&
        resolvedDestCoords &&
        typeof live.latitude === "number" &&
        typeof live.longitude === "number"
      ) {
        distanceInfo = estimateRoadKmAndEta(
          { lat: live.latitude, lng: live.longitude },
          resolvedDestCoords,
          live.status
        );
      }

      const visual = live
        ? getStatusVisual(live.status, isStale, agoLabel)
        : {
            pinFill: "#94a3b8",
            badgeBgClass: "bg-muted border border-border",
            badgeTextClass: "text-muted-foreground",
            shortLabel: "待機中",
          };

      return {
        car,
        live,
        isStale,
        agoLabel,
        hasCoords,
        distanceInfo,
        visual,
      };
    });
  }, [cars, snapshot?.states, nowRefMs, resolvedDestCoords]);

  const fitAllPinsOnMap = useCallback(() => {
    const map = mapInstanceRef.current;
    const gmaps = gmapsNsRef.current;
    if (!map || !gmaps) return;

    const bounds = new gmaps.LatLngBounds();
    let pointCount = 0;

    if (resolvedOriginCoords) {
      bounds.extend(resolvedOriginCoords);
      pointCount += 1;
    }

    for (const wpPt of resolvedWaypointCoords) {
      if (wpPt) {
        bounds.extend(wpPt);
        pointCount += 1;
      }
    }

    if (resolvedDestCoords) {
      bounds.extend(resolvedDestCoords);
      pointCount += 1;
    }

    if (roadRoute?.path && roadRoute.path.length >= 2) {
      const maxSamples = 40;
      const step = Math.max(
        1,
        Math.floor(roadRoute.path.length / maxSamples)
      );
      for (let i = 0; i < roadRoute.path.length; i += step) {
        bounds.extend(roadRoute.path[i]);
        pointCount += 1;
      }
      bounds.extend(roadRoute.path[roadRoute.path.length - 1]);
    }

    for (const item of enrichedCars) {
      if (
        item.hasCoords &&
        item.live &&
        typeof item.live.latitude === "number" &&
        typeof item.live.longitude === "number"
      ) {
        bounds.extend({ lat: item.live.latitude, lng: item.live.longitude });
        pointCount += 1;
      }
    }

    if (pointCount >= 2 && !bounds.isEmpty()) {
      map.fitBounds(bounds, isFullscreen ? 64 : 44);
    } else if (resolvedDestCoords || resolvedOriginCoords) {
      map.setCenter((resolvedDestCoords || resolvedOriginCoords)!);
      map.setZoom(14);
    }
  }, [
    resolvedDestCoords,
    resolvedOriginCoords,
    resolvedWaypointCoords,
    roadRoute?.path,
    enrichedCars,
    isFullscreen,
  ]);

  fitAllPinsOnMapRef.current = fitAllPinsOnMap;

  const focusPointOnMap = useCallback(
    (coords: GoogleLatLngLiteral | null, zoom = 15) => {
      if (!coords || !mapInstanceRef.current) return;
      userHasInteractedMapRef.current = true;
      mapInstanceRef.current.panTo(coords);
      mapInstanceRef.current.setZoom(zoom);
    },
    []
  );

  // Google Maps マーカー・ルートライン差分更新（マップ再読込ゼロ）
  useEffect(() => {
    const map = mapInstanceRef.current;
    const gmaps = gmapsNsRef.current;
    if (!map || !gmaps || !googleSdkReady || !useRealGoogleMap) return;

    // 出発地マーカー更新
    if (resolvedOriginCoords) {
      const originTitle = activeOriginLabel || "出発地";
      const originIcon: GoogleMarkerIconSpec = {
        url: buildOriginMarkerSvgDataUrl(originTitle),
        scaledSize: new gmaps.Size(156, 74),
        anchor: new gmaps.Point(78, 70),
      };
      if (!originMarkerRef.current) {
        originMarkerRef.current = new gmaps.Marker({
          position: resolvedOriginCoords,
          map,
          icon: originIcon,
          zIndex: 45,
          title: originTitle,
        });
      } else {
        originMarkerRef.current.setPosition(resolvedOriginCoords);
        originMarkerRef.current.setIcon(originIcon);
      }
    } else if (originMarkerRef.current) {
      originMarkerRef.current.setMap(null);
      originMarkerRef.current = null;
    }

    // 経由地マーカー更新
    waypointMarkersRef.current.forEach((mk) => mk.setMap(null));
    waypointMarkersRef.current = [];
    effectiveWaypoints.forEach((wp, idx) => {
      const coords = resolvedWaypointCoords[idx];
      if (!coords) return;
      const wpIcon: GoogleMarkerIconSpec = {
        url: buildWaypointMarkerSvgDataUrl(idx, wp.name),
        scaledSize: new gmaps.Size(148, 68),
        anchor: new gmaps.Point(74, 64),
      };
      const mk = new gmaps.Marker({
        position: coords,
        map,
        icon: wpIcon,
        zIndex: 48,
        title: `経由${idx + 1}: ${wp.name}`,
      });
      waypointMarkersRef.current.push(mk);
    });

    // 🏁 目的地マーカー更新
    if (resolvedDestCoords) {
      const destTitle = activeTargetLabel || "目的地";
      const destIcon: GoogleMarkerIconSpec = {
        url: buildDestinationMarkerSvgDataUrl(destTitle),
        scaledSize: new gmaps.Size(156, 74),
        anchor: new gmaps.Point(78, 70),
      };
      if (!destMarkerRef.current) {
        destMarkerRef.current = new gmaps.Marker({
          position: resolvedDestCoords,
          map,
          icon: destIcon,
          zIndex: 50,
          title: destTitle,
        });
      } else {
        destMarkerRef.current.setPosition(resolvedDestCoords);
        destMarkerRef.current.setIcon(destIcon);
      }
    } else if (destMarkerRef.current) {
      destMarkerRef.current.setMap(null);
      destMarkerRef.current = null;
    }

    // 道路沿いルート案内ライン（外縁ケーシング＋内線＋進行方向矢印）更新
    const hasRoadPolyline = Boolean(
      roadRoute && roadRoute.path.length >= 2 && roadRoute.source !== "straight"
    );

    if (hasRoadPolyline && roadRoute) {
      const casingColor = direction === "outbound" ? "#1e3a8a" : "#78350f";
      const innerColor = direction === "outbound" ? "#1A73E8" : "#f59e0b";
      const arrowIcons: GooglePolylineIconSequence[] | null = gmaps.SymbolPath
        ?.FORWARD_CLOSED_ARROW
        ? [
            {
              icon: {
                path: gmaps.SymbolPath.FORWARD_CLOSED_ARROW,
                scale: 2.2,
                strokeColor: "#ffffff",
                strokeOpacity: 1,
                strokeWeight: 1,
                fillColor: "#ffffff",
                fillOpacity: 1,
              },
              offset: "48px",
              repeat: "96px",
            },
          ]
        : null;

      if (!routeCasingPolylineRef.current) {
        routeCasingPolylineRef.current = new gmaps.Polyline({
          path: roadRoute.path,
          map,
          strokeColor: casingColor,
          strokeOpacity: 0.92,
          strokeWeight: 9,
          geodesic: false,
          zIndex: 20,
        });
      } else {
        routeCasingPolylineRef.current.setPath(roadRoute.path);
        routeCasingPolylineRef.current.setOptions?.({
          strokeColor: casingColor,
          strokeOpacity: 0.92,
          strokeWeight: 9,
          geodesic: false,
          zIndex: 20,
          icons: null,
        });
      }

      if (!routePolylineRef.current) {
        routePolylineRef.current = new gmaps.Polyline({
          path: roadRoute.path,
          map,
          strokeColor: innerColor,
          strokeOpacity: 1,
          strokeWeight: 5,
          geodesic: false,
          zIndex: 21,
          icons: arrowIcons,
        });
      } else {
        routePolylineRef.current.setPath(roadRoute.path);
        routePolylineRef.current.setOptions?.({
          strokeColor: innerColor,
          strokeOpacity: 1,
          strokeWeight: 5,
          geodesic: false,
          zIndex: 21,
          icons: arrowIcons,
        });
      }
    } else if (resolvedAnchorCoords.length >= 2) {
      if (routeCasingPolylineRef.current) {
        routeCasingPolylineRef.current.setMap(null);
        routeCasingPolylineRef.current = null;
      }

      const dashColor = direction === "outbound" ? "#1A73E8" : "#d97706";
      const dashedIcons: GooglePolylineIconSequence[] = [
        {
          icon: {
            path: "M 0,-1 0,1",
            strokeColor: dashColor,
            strokeOpacity: 0.85,
            strokeWeight: 3.5,
            scale: 3.5,
          },
          offset: "0",
          repeat: "16px",
        },
      ];

      if (!routePolylineRef.current) {
        routePolylineRef.current = new gmaps.Polyline({
          path: resolvedAnchorCoords,
          map,
          strokeColor: dashColor,
          strokeOpacity: 0,
          strokeWeight: 3.5,
          geodesic: true,
          zIndex: 20,
          icons: dashedIcons,
        });
      } else {
        routePolylineRef.current.setPath(resolvedAnchorCoords);
        routePolylineRef.current.setOptions?.({
          strokeColor: dashColor,
          strokeOpacity: 0,
          strokeWeight: 3.5,
          geodesic: true,
          zIndex: 20,
          icons: dashedIcons,
        });
      }
    } else {
      if (routeCasingPolylineRef.current) {
        routeCasingPolylineRef.current.setMap(null);
        routeCasingPolylineRef.current = null;
      }
      if (routePolylineRef.current) {
        routePolylineRef.current.setMap(null);
        routePolylineRef.current = null;
      }
    }

    // ①〜N号車マーカー更新
    const activeIds = new Set<string>();
    enrichedCars.forEach((item, idx) => {
      if (
        !item.hasCoords ||
        !item.live ||
        typeof item.live.latitude !== "number" ||
        typeof item.live.longitude !== "number"
      ) {
        return;
      }
      activeIds.add(item.car.carpoolId);

      // 到着済みの車が目的地と完全同座標のとき重ならないよう微小オフセット
      const offsetLng =
        item.live.status === "arrived" ? (idx - 1) * 0.00035 : 0;
      const offsetLat = item.live.status === "arrived" ? -0.00035 : 0;
      const position = {
        lat: item.live.latitude + offsetLat,
        lng: item.live.longitude + offsetLng,
      };

      const isSelected = item.car.carNumber === selectedCarNumber;
      const isMine = item.car.carpoolId === myCarpoolId;
      const iconSpec: GoogleMarkerIconSpec = {
        url: buildVehicleMarkerSvgDataUrl({
          carNumber: item.car.carNumber,
          label: item.visual.shortLabel,
          fill: item.visual.pinFill,
          isSelected,
          isMine,
        }),
        scaledSize: new gmaps.Size(116, 72),
        anchor: new gmaps.Point(58, 69),
      };
      const zIdx = isSelected ? 200 : isMine ? 150 : 100 - item.car.carNumber;

      const existing = vehicleMarkersRef.current.get(item.car.carpoolId);
      if (!existing) {
        const marker = new gmaps.Marker({
          position,
          map,
          icon: iconSpec,
          zIndex: zIdx,
          title: `${item.car.carNumber}号車 (${item.car.driverName})`,
        });
        marker.addListener("click", () => {
          setSelectedCarNumber(item.car.carNumber);
        });
        vehicleMarkersRef.current.set(item.car.carpoolId, marker);
      } else {
        existing.setPosition(position);
        existing.setIcon(iconSpec);
        existing.setZIndex(zIdx);
      }
    });

    // 共有OFF等で座標が消えたマーカーを除去
    Array.from(vehicleMarkersRef.current.entries()).forEach(([cpId, mk]) => {
      if (!activeIds.has(cpId)) {
        mk.setMap(null);
        vehicleMarkersRef.current.delete(cpId);
      }
    });

    // 未操作時はルート解決完了・停止地点更新に合わせて全体が収まるよう自動ズーム
    const fitSignature = `${resolvedAnchorKey}|${
      roadRoute?.source || "none"
    }|${activeIds.size > 0 ? "cars" : "nocars"}`;
    if (
      !userHasInteractedMapRef.current &&
      (resolvedDestCoords || resolvedOriginCoords || activeIds.size > 0) &&
      (!hasAutoFittedRef.current ||
        lastAutoFitSignatureRef.current !== fitSignature)
    ) {
      hasAutoFittedRef.current = true;
      lastAutoFitSignatureRef.current = fitSignature;
      fitAllPinsOnMap();
    }
  }, [
    enrichedCars,
    resolvedDestCoords,
    resolvedOriginCoords,
    resolvedWaypointCoords,
    resolvedAnchorCoords,
    resolvedAnchorKey,
    roadRoute,
    effectiveWaypoints,
    activeTargetLabel,
    activeOriginLabel,
    direction,
    selectedCarNumber,
    myCarpoolId,
    googleSdkReady,
    useRealGoogleMap,
    fitAllPinsOnMap,
  ]);

  const handleSelectCarAndFocus = useCallback(
    (carNumber: number) => {
      setSelectedCarNumber(carNumber);
      const found = enrichedCars.find((c) => c.car.carNumber === carNumber);
      if (
        found?.hasCoords &&
        found.live &&
        typeof found.live.latitude === "number" &&
        typeof found.live.longitude === "number" &&
        mapInstanceRef.current
      ) {
        userHasInteractedMapRef.current = true;
        mapInstanceRef.current.panTo({
          lat: found.live.latitude,
          lng: found.live.longitude,
        });
      }
    },
    [enrichedCars]
  );

  // ==========================================
  // 6. Googleマップ音声ナビ起動 & APIキー保存
  // ==========================================
  const handleOpenExternalNavigation = useCallback(() => {
    const target = (
      (!effectiveIsDemo ? snapshot?.destination?.directionsTarget : "") ||
      activeTargetLabel
    ).trim();
    if (!target) return;
    const navUrl = buildGoogleMapsRouteUrl({
      destination: target,
      waypoints: effectiveWaypoints.map((wp) => wp.query || wp.name),
      fromCurrentLocation: true,
    });
    if (navUrl) {
      openExternalUrlInDefaultBrowser(navUrl);
    }
  }, [
    effectiveIsDemo,
    snapshot?.destination?.directionsTarget,
    activeTargetLabel,
    effectiveWaypoints,
  ]);

  const handleSaveApiKey = useCallback(async () => {
    setIsSavingKey(true);
    try {
      const res = await fetch("/api/liff/carpool-convoy/maps-key", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId,
          apiKey: apiKeyInput.trim(),
          userId: effectiveUserId || null,
          userName: effectiveUserName || null,
        }),
      });
      const data = (await res.json()) as {
        success: boolean;
        googleMapsApiKey?: string | null;
        googleMapsKeySource?: "env" | "org" | "none";
        error?: string;
      };
      if (!res.ok || !data.success) {
        toast.error(data.error || "APIキーの保存に失敗しました");
        return;
      }

      invalidateLiffApiCache("/api/liff/carpool-convoy");
      invalidateLiffApiCache("/api/liff/admin/dashboard");

      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              googleMapsApiKey: data.googleMapsApiKey ?? null,
              googleMapsKeySource: data.googleMapsKeySource ?? "none",
            }
          : prev
      );
      try {
        const keysToReset = [effectiveApiKey, apiKeyInput.trim()].filter(
          (k): k is string => Boolean(k)
        );
        for (const k of keysToReset) {
          const fp = getApiKeyFingerprint(k);
          sessionStorage.removeItem(`${GOOGLE_ROUTES_DENIED_PREFIX}${fp}`);
          sessionStorage.removeItem(`${GOOGLE_DIRECTIONS_DENIED_PREFIX}${fp}`);
        }
      } catch {
        // ignore sessionStorage error
      }
      setIsKeyModalOpen(false);
      hasAutoFittedRef.current = false;
      lastAutoFitSignatureRef.current = "";
      setRoadRouteRetryTick((n) => n + 1);
      toast.success(
        apiKeyInput.trim()
          ? "Google Maps APIキーを保存しました！地図を切り替えます"
          : "APIキー設定を解除しました"
      );
    } catch {
      toast.error("通信エラーが発生しました");
    } finally {
      setIsSavingKey(false);
    }
  }, [
    teamId,
    apiKeyInput,
    effectiveApiKey,
    effectiveUserId,
    effectiveUserName,
  ]);

  const handleToggleAvoidTolls = useCallback(() => {
    setAvoidTolls((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AVOID_TOLLS_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage error
      }
      userHasInteractedMapRef.current = false;
      return next;
    });
  }, []);

  // サマリー集計
  const sharingCount = enrichedCars.filter(
    (c) => c.live?.isSharing && c.live.status !== "arrived"
  ).length;
  const arrivedCount = enrichedCars.filter(
    (c) => c.live?.status === "arrived"
  ).length;

  const selectedItem =
    enrichedCars.find((c) => c.car.carNumber === selectedCarNumber) ||
    enrichedCars[0] ||
    null;

  const hasRouteSummary = Boolean(roadRoute && roadRoute.distanceMeters > 0);
  const isGoogleRouteSource =
    roadRoute?.source === "google_routes" ||
    roadRoute?.source === "google_directions";
  const isOsmRouteSource =
    roadRoute?.source === "valhalla" || roadRoute?.source === "osrm";
  const routeDistanceLabel =
    roadRoute && roadRoute.distanceMeters > 0
      ? formatRouteDistanceLabel(roadRoute.distanceMeters)
      : "";
  const routeDurationLabel =
    roadRoute && roadRoute.durationSeconds > 0
      ? formatRouteDurationLabel(roadRoute.durationSeconds)
      : "";

  const renderRouteSourceBadge = () => (
    <span
      className={`px-2 py-0.5 rounded text-[11px] font-black inline-flex items-center gap-1 shrink-0 ${
        isLoadingRoadRoute
          ? "bg-muted text-muted-foreground border border-border"
          : isGoogleRouteSource
          ? "bg-[#eff6ff] text-[#1A73E8] border border-[#bfdbfe]"
          : isOsmRouteSource
          ? "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-border"
          : "bg-muted text-muted-foreground border border-border"
      }`}
    >
      <Route className="w-3 h-3" />
      <span>
        {isLoadingRoadRoute
          ? "道路計算中"
          : isGoogleRouteSource
          ? "Google道路ルート"
          : isOsmRouteSource
          ? "道路ルート（OSM）"
          : "直線目安"}
      </span>
    </span>
  );

  const renderTollToggleAndRetry = (compact: boolean) => (
    <div className="flex items-center gap-1.5 shrink-0">
      <div className="inline-flex rounded-lg border border-border bg-muted/60 overflow-hidden">
        <button
          type="button"
          onClick={() => {
            if (avoidTolls) handleToggleAvoidTolls();
          }}
          className={`px-2 py-0.5 text-[11px] cursor-pointer transition-colors ${
            !avoidTolls
              ? "bg-[#0f172a] text-white font-black"
              : "text-muted-foreground hover:text-foreground font-bold"
          }`}
        >
          標準
        </button>
        <button
          type="button"
          onClick={() => {
            if (!avoidTolls) handleToggleAvoidTolls();
          }}
          className={`px-2 py-0.5 text-[11px] cursor-pointer transition-colors ${
            avoidTolls
              ? "bg-teal-600 text-white font-black"
              : "text-muted-foreground hover:text-foreground font-bold"
          }`}
        >
          一般道優先
        </button>
      </div>

      {!isLoadingRoadRoute && resolvedAnchorCoords.length >= 2 && (
        <button
          type="button"
          onClick={() => setRoadRouteRetryTick((n) => n + 1)}
          title="ルートを再取得"
          className={`px-2 py-0.5 rounded-lg border border-border bg-card hover:bg-muted text-[#1A73E8] text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
            compact ? "" : ""
          }`}
        >
          <RefreshCw className="w-3 h-3" />
          <span>再取得</span>
        </button>
      )}
    </div>
  );

  const renderStatusStampGrid = () => (
    <div className="grid grid-cols-4 gap-1.5">
      {STAMP_OPTIONS.map((st) => {
        const currentLiveStatus = snapshot?.states[myCarpoolId]?.status;
        const isActive =
          (isBroadcasting || currentLiveStatus === "arrived") &&
          (currentLiveStatus || myDraftStatus) === st.status;
        return (
          <button
            key={st.status}
            type="button"
            onClick={() => void handleSelectStamp(st.status)}
            className={`h-9 px-1.5 rounded-xl border text-xs font-black transition-all active:scale-95 cursor-pointer ${
              isActive
                ? "bg-[#0f172a] text-white border-[#0f172a] shadow-2xs"
                : "bg-card text-foreground border-border hover:bg-muted"
            }`}
          >
            {st.buttonLabel}
          </button>
        );
      })}
    </div>
  );

  const renderMapToolbar = (compactFullscreen: boolean) => (
    <div className="px-3 py-2 bg-muted/60 flex flex-wrap items-center justify-between gap-2">
      {useRealGoogleMap ? (
        <>
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="inline-flex rounded-xl border border-border bg-card shadow-2xs overflow-hidden">
              <button
                type="button"
                onClick={() => setMapType("roadmap")}
                className={`px-2.5 py-1.5 text-xs cursor-pointer ${
                  mapType === "roadmap"
                    ? "bg-[#0f172a] text-white font-black"
                    : "bg-card text-foreground font-bold hover:bg-muted"
                }`}
              >
                地図
              </button>
              <button
                type="button"
                onClick={() => setMapType("hybrid")}
                className={`px-2.5 py-1.5 text-xs cursor-pointer ${
                  mapType === "hybrid"
                    ? "bg-[#0f172a] text-white font-black"
                    : "bg-card text-foreground font-bold hover:bg-muted"
                }`}
              >
                航空写真
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowTraffic((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl border text-xs shadow-2xs cursor-pointer ${
                showTraffic
                  ? "border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300 font-black"
                  : "border-border bg-card text-muted-foreground font-bold hover:bg-muted"
              }`}
            >
              🚦 渋滞 {showTraffic ? "ON" : "OFF"}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                userHasInteractedMapRef.current = false;
                fitAllPinsOnMap();
              }}
              className="px-2.5 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-black shadow-2xs flex items-center gap-1 cursor-pointer"
            >
              <Crosshair className="w-3.5 h-3.5 text-[#1A73E8]" />
              <span>全体</span>
            </button>

            {!compactFullscreen && (
              <button
                type="button"
                onClick={() => setIsFullscreen(true)}
                className="px-2.5 py-1.5 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-black shadow-2xs flex items-center gap-1 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5 text-teal-400" />
                <span>全画面</span>
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <span className="px-2.5 py-1 rounded-xl bg-[#0f172a] text-white text-[11px] font-black shadow-2xs">
            {googleMapAuthFailed
              ? "⚠️ APIキー制限を確認してください（レーダー表示中）"
              : "📡 隊列レーダー表示中"}
          </span>
          <div className="flex items-center gap-1.5 flex-wrap">
            {canManageMapsKey && (
              <button
                type="button"
                onClick={() => {
                  setApiKeyInput(snapshot?.googleMapsApiKey || "");
                  setIsKeyModalOpen(true);
                }}
                className="px-2.5 py-1.5 rounded-xl bg-[#1A73E8] hover:bg-[#1557B0] text-white text-[11px] font-black shadow-2xs flex items-center gap-1 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Googleマップを有効化</span>
              </button>
            )}
            {!compactFullscreen && (
              <button
                type="button"
                onClick={() => setIsFullscreen(true)}
                className="px-2.5 py-1.5 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-black shadow-2xs flex items-center gap-1 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5 text-teal-400" />
                <span>全画面</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );

  const renderRoadStatusFloatingBadge = () => {
    if (!useRealGoogleMap) return null;
    if (isLoadingRoadRoute) {
      return (
        <div className="absolute top-2.5 left-2.5 pointer-events-none px-2.5 py-1 rounded-xl border border-[#cbd5e1] bg-white text-[#0f172a] text-[11px] font-black shadow-xs flex items-center gap-1.5">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1A73E8]" />
          <span>道路ルート計算中...</span>
        </div>
      );
    }
    if (roadRoute?.source === "straight" && resolvedAnchorCoords.length >= 2) {
      return (
        <div className="absolute top-2.5 left-2.5 flex items-center gap-1 px-2.5 py-1 rounded-xl border border-[#cbd5e1] bg-white text-[#0f172a] text-[11px] font-black shadow-xs">
          <span>📏 直線表示</span>
          <button
            type="button"
            onClick={() => setRoadRouteRetryTick((n) => n + 1)}
            className="ml-1 px-1.5 py-0.5 rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] text-[#1A73E8] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>再取得</span>
          </button>
        </div>
      );
    }
    return null;
  };

  const renderStopChipsBar = () => {
    if (routeAnchorPoints.length === 0) return null;
    return (
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {routeAnchorPoints.map((stop, idx) => {
          const canFocusStop = Boolean(useRealGoogleMap && stop.coords);
          const badgeClass =
            stop.kind === "origin"
              ? "bg-teal-600 text-white"
              : stop.kind === "waypoint"
              ? "bg-amber-500 text-slate-950"
              : "bg-rose-600 text-white";
          return (
            <React.Fragment key={stop.id}>
              {idx > 0 && (
                <span className="text-[11px] font-black text-muted-foreground shrink-0">
                  ➔
                </span>
              )}
              <button
                type="button"
                disabled={!canFocusStop}
                onClick={() => {
                  if (stop.coords) {
                    focusPointOnMap(stop.coords, 15);
                  }
                }}
                title={
                  canFocusStop
                    ? `「${stop.label}」に地図をフォーカス`
                    : stop.label
                }
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-xl border border-border bg-muted/50 text-[11px] font-bold text-foreground shrink-0 transition-colors ${
                  canFocusStop
                    ? "hover:bg-muted cursor-pointer active:scale-95"
                    : "cursor-default"
                }`}
              >
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-black leading-none ${badgeClass}`}
                >
                  {stop.stepLabel}
                </span>
                <span className="max-w-[140px] truncate">{stop.label}</span>
              </button>
            </React.Fragment>
          );
        })}
      </div>
    );
  };

  const renderRadarSvg = () => (
    <svg
      viewBox="0 0 520 300"
      className="w-full h-full block"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x="0" y="0" width="520" height="300" fill="#e8ecef" />
      <polygon points="365,0 520,0 520,165 395,145" fill="#d1fae5" />
      <path
        d="M 350,0 C 372,85 405,155 520,210 L 520,175 C 425,130 398,75 378,0 Z"
        fill="#bae6fd"
      />
      <g stroke="#ffffff" strokeWidth="5" fill="none">
        <path d="M 0,72 L 385,72" />
        <path d="M 120,0 L 120,300" />
        <path d="M 255,0 L 255,300" />
        <path d="M 0,242 L 450,242" />
      </g>

      {/* ルートガイドライン */}
      <path
        d="M 52,248 C 130,235 175,180 255,158 C 330,138 375,105 450,62"
        stroke="#cbd5e1"
        strokeWidth="12"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M 52,248 C 130,235 175,180 255,158 C 330,138 375,105 450,62"
        stroke="#fde68a"
        strokeWidth="8"
        strokeLinecap="round"
        fill="none"
      />

      {/* 出発地 */}
      <g transform="translate(52, 248)">
        <circle
          cx="0"
          cy="0"
          r="8"
          fill="#0d9488"
          stroke="#ffffff"
          strokeWidth="2.5"
        />
        <rect
          x="-44"
          y="11"
          width="126"
          height="20"
          rx="5"
          fill="#ffffff"
          stroke="#0d9488"
          strokeWidth="1.5"
        />
        <text
          x="19"
          y="25"
          textAnchor="middle"
          fontSize="10.5"
          fontWeight="800"
          fill="#0f172a"
        >
          {activeOriginLabel
            ? activeOriginLabel.length > 10
              ? `${activeOriginLabel.slice(0, 10)}…`
              : activeOriginLabel
            : "出発地未設定"}
        </text>
      </g>

      {/* 経由地ピン */}
      {effectiveWaypoints.map((wp, idx) => {
        const t = (idx + 1) / (effectiveWaypoints.length + 1);
        const cubicPt = (
          p0: [number, number],
          p1: [number, number],
          p2: [number, number],
          p3: [number, number],
          s: number
        ) => {
          const o = 1 - s;
          return {
            x: Math.round(
              o * o * o * p0[0] +
                3 * o * o * s * p1[0] +
                3 * o * s * s * p2[0] +
                s * s * s * p3[0]
            ),
            y: Math.round(
              o * o * o * p0[1] +
                3 * o * o * s * p1[1] +
                3 * o * s * s * p2[1] +
                s * s * s * p3[1]
            ),
          };
        };
        const pt =
          t <= 0.5
            ? cubicPt(
                [52, 248],
                [130, 235],
                [175, 180],
                [255, 158],
                t * 2
              )
            : cubicPt(
                [255, 158],
                [330, 138],
                [375, 105],
                [450, 62],
                (t - 0.5) * 2
              );
        const clippedWp =
          wp.name.length > 8 ? `${wp.name.slice(0, 8)}…` : wp.name;
        return (
          <g
            key={`radar-wp-${idx}-${wp.name}`}
            transform={`translate(${pt.x}, ${pt.y})`}
          >
            <circle
              cx="0"
              cy="0"
              r="9"
              fill="#d97706"
              stroke="#ffffff"
              strokeWidth="2"
            />
            <text
              x="0"
              y="3.5"
              textAnchor="middle"
              fontSize="10"
              fontWeight="900"
              fill="#ffffff"
            >
              {idx + 1}
            </text>
            <rect
              x="-44"
              y="12"
              width="88"
              height="17"
              rx="4"
              fill="#fffbeb"
              stroke="#d97706"
              strokeWidth="1.5"
            />
            <text
              x="0"
              y="23.5"
              textAnchor="middle"
              fontSize="9.5"
              fontWeight="800"
              fill="#0f172a"
            >
              {clippedWp}
            </text>
          </g>
        );
      })}

      {/* 🏁 目的地 */}
      <g transform="translate(450, 62)">
        <circle
          cx="0"
          cy="0"
          r="14"
          fill="#dc2626"
          stroke="#ffffff"
          strokeWidth="3"
        />
        <text
          x="0"
          y="5"
          textAnchor="middle"
          fontSize="13"
          fontWeight="900"
          fill="#ffffff"
        >
          🏁
        </text>
        <rect
          x="-98"
          y="-34"
          width="142"
          height="20"
          rx="5"
          fill="#0f172a"
        />
        <text
          x="-27"
          y="-20"
          textAnchor="middle"
          fontSize="11"
          fontWeight="900"
          fill="#ffffff"
        >
          {activeTargetLabel
            ? activeTargetLabel.length > 10
              ? `${activeTargetLabel.slice(0, 10)}…`
              : activeTargetLabel
            : "目的地未設定"}
        </text>
      </g>

      {/* レーダー上の各号車ピン */}
      {enrichedCars.map((item, idx) => {
        if (
          !item.live ||
          (!item.live.isSharing && item.live.status !== "arrived")
        ) {
          return null;
        }
        const progress =
          item.live.status === "arrived"
            ? 0.94
            : item.distanceInfo
            ? Math.max(
                0.14,
                Math.min(0.88, 1 - item.distanceInfo.roadKm / 18)
              )
            : Math.min(0.84, 0.25 + idx * 0.18);

        const x = Math.round(52 + (450 - 52) * progress);
        const y = Math.round(
          248 +
            (62 - 248) * progress -
            Math.sin(progress * Math.PI) * 22 +
            (idx % 2 === 0 ? -6 : 8)
        );
        const isSelected = item.car.carNumber === selectedCarNumber;
        const isMine = item.car.carpoolId === myCarpoolId;

        return (
          <g
            key={item.car.carpoolId}
            transform={`translate(${x}, ${y})`}
            className="cursor-pointer"
            onClick={() => setSelectedCarNumber(item.car.carNumber)}
          >
            {isSelected && (
              <circle
                cx="0"
                cy="0"
                r="20"
                fill="none"
                stroke="#0f172a"
                strokeWidth="3"
              />
            )}
            {isMine && (
              <circle
                cx="0"
                cy="0"
                r="16.5"
                fill="none"
                stroke="#14b8a6"
                strokeWidth="3"
              />
            )}
            <circle
              cx="0"
              cy="0"
              r="13"
              fill={item.visual.pinFill}
              stroke="#ffffff"
              strokeWidth="2.5"
            />
            <text
              x="0"
              y="4.5"
              textAnchor="middle"
              fontSize="12"
              fontWeight="900"
              fill="#ffffff"
            >
              {item.car.carNumber}
            </text>
            <g transform="translate(0, -25)">
              <rect
                x="-42"
                y="-10"
                width="84"
                height="19"
                rx="5"
                fill="#ffffff"
                stroke={item.visual.pinFill}
                strokeWidth="2"
              />
              <text
                x="0"
                y="3"
                textAnchor="middle"
                fontSize="11"
                fontWeight="900"
                fill="#0f172a"
              >
                {item.visual.shortLabel}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );

  return (
    <>
      <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
        {/* A-3 上帯ダークキャップ（タップで折りたたみ／展開） */}
        <div className="px-4 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
          >
            <span className="px-2 py-0.5 rounded bg-teal-500 text-slate-950 text-[11px] font-black shrink-0">
              🗺️ 隊列マップ
            </span>
            <span className="text-xs font-black text-white truncate tabular-nums">
              {sharingCount > 0 || arrivedCount > 0
                ? `${cars.length}台中 ${sharingCount}台移動中・${arrivedCount}台到着`
                : `${cars.length}台の現在地・状況共有`}
            </span>
            {isBroadcasting && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-black shrink-0">
                発信中
              </span>
            )}
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {canEditRoute && onOpenRouteEditor && eventId !== "convoy-test" && (
              <button
                type="button"
                onClick={onOpenRouteEditor}
                className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700 text-[11px] font-black flex items-center gap-1 cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
                <span>ルート編集</span>
              </button>
            )}

            {isExpanded && (
              <button
                type="button"
                onClick={() => setIsFullscreen(true)}
                title="全画面で大きく見る"
                className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 text-[11px] font-black flex items-center gap-1 cursor-pointer"
              >
                <Maximize2 className="w-3 h-3 text-teal-400" />
                <span className="hidden sm:inline">全画面</span>
              </button>
            )}

            {canManageMapsKey &&
              snapshot?.googleMapsKeySource !== "env" && (
                <button
                  type="button"
                  onClick={() => {
                    setApiKeyInput(snapshot?.googleMapsApiKey || "");
                    setIsKeyModalOpen(true);
                  }}
                  title="Google Maps APIキー設定"
                  className="h-7 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-teal-400" />
                  <span className="hidden sm:inline">キー設定</span>
                </button>
              )}

            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-[11px] font-black flex items-center gap-1 cursor-pointer"
            >
              <span>{isExpanded ? "閉じる" : "地図を開く"}</span>
              {isExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {isExpanded && (
          <div className="divide-y divide-border">
            {/* ==================== 0. マップ操作ツールバー（地図上に被せない外枠配置） ==================== */}
            {renderMapToolbar(false)}

            {/* ==================== 1. 大画面マップ表示領域（420px / sm 500px・地図上オーバーレイなし） ==================== */}
            <div className="relative h-[420px] sm:h-[500px] w-full bg-[#e8ecef] select-none">
              {useRealGoogleMap ? (
                <>
                  <div ref={inlineMapSlotRef} className="w-full h-full" />
                  {!googleSdkReady && (
                    <div className="absolute inset-0 bg-muted flex flex-col items-center justify-center gap-2 text-muted-foreground">
                      <Loader2 className="w-6 h-6 animate-spin text-primary" />
                      <span className="text-xs font-bold">
                        Google マップを読み込み中...
                      </span>
                    </div>
                  )}
                  {renderRoadStatusFloatingBadge()}
                </>
              ) : (
                <div className="w-full h-full relative bg-[#eef2f6]">
                  {renderRadarSvg()}
                </div>
              )}
            </div>

            {/* ==================== 1.3 道路ルート距離・所要時間 ＆ 各地点フォーカス帯 ==================== */}
            {(routeAnchorPoints.length > 0 || hasRouteSummary) && (
              <div className="px-3.5 py-2.5 bg-card space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-black shrink-0 ${
                        direction === "outbound"
                          ? "bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30"
                          : "bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30"
                      }`}
                    >
                      {direction === "outbound" ? "往路ルート" : "復路ルート"}
                    </span>

                    {renderRouteSourceBadge()}

                    {hasRouteSummary && (
                      <span className="text-xs font-black text-foreground tabular-nums">
                        {routeDistanceLabel} ・ {routeDurationLabel}
                      </span>
                    )}
                  </div>

                  {renderTollToggleAndRetry(false)}
                </div>

                {avoidTolls && hasHighwayWaypoints && (
                  <div className="px-2.5 py-1.5 rounded-xl bg-amber-500/12 border border-amber-500/35 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-amber-900 dark:text-amber-200 leading-snug">
                      ⚠️「一般道優先」ONのため高速JCT・IC付近で迂回することがあります
                    </span>
                    <button
                      type="button"
                      onClick={handleToggleAvoidTolls}
                      className="px-2 py-0.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-black cursor-pointer shrink-0"
                    >
                      標準に戻す
                    </button>
                  </div>
                )}

                {useRealGoogleMap &&
                  canManageMapsKey &&
                  snapshot?.googleMapsKeySource !== "env" &&
                  isOsmRouteSource &&
                  !isLoadingRoadRoute && (
                    <div className="px-2.5 py-1.5 rounded-xl bg-[#eff6ff] border border-[#bfdbfe] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-slate-700 leading-snug">
                        💡 Google Cloud で「Routes API」を有効化すると Googleマップと同等の高精度ルートになります
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setApiKeyInput(snapshot?.googleMapsApiKey || "");
                          setIsKeyModalOpen(true);
                        }}
                        className="px-2 py-0.5 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] text-white font-black shrink-0 cursor-pointer"
                      >
                        設定手順
                      </button>
                    </div>
                  )}

                {renderStopChipsBar()}
              </div>
            )}

            {/* ==================== 1.5 選択中の号車サマリー帯（地図の外に分離配置） ==================== */}
            {selectedItem && !isInitialLoading && (
              <div className="px-3.5 py-2.5 bg-muted/30">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-6 h-6 rounded-lg text-white text-xs font-black flex items-center justify-center shrink-0 tabular-nums"
                      style={{ backgroundColor: selectedItem.visual.pinFill }}
                    >
                      {selectedItem.car.carNumber}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-black text-foreground truncate">
                          {selectedItem.car.driverName}
                          {selectedItem.car.isCargo ? " 📦" : ""}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10.5px] font-black shrink-0 ${selectedItem.visual.badgeBgClass} ${selectedItem.visual.badgeTextClass}`}
                        >
                          {selectedItem.visual.shortLabel}
                        </span>
                      </div>
                      <div className="text-[11px] font-bold text-muted-foreground truncate">
                        {selectedItem.live?.status === "arrived"
                          ? `${activeTargetLabel || "目的地"}に到着済`
                          : selectedItem.distanceInfo
                          ? `目的地まで残り約 ${selectedItem.distanceInfo.roadKm.toFixed(
                              1
                            )}km（目安${selectedItem.distanceInfo.etaMin}分）`
                          : selectedItem.live?.isSharing
                          ? "現在地を共有中"
                          : "位置共有はまだ開始されていません"}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-bold text-muted-foreground shrink-0 tabular-nums">
                    {selectedItem.live
                      ? `更新: ${selectedItem.agoLabel}`
                      : "未発信"}
                  </span>
                </div>
              </div>
            )}

            {/* ==================== 2. 自分の号車：位置発信スイッチ ＆ ワンタップ状況スタンプ ==================== */}
            <div className="p-3.5 bg-muted/40 space-y-3">
              {canShareConvoyLocation ? (
                <>
                  {/* 発信号車セレクター ＋ 位置共有ON/OFFスイッチ */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-xs font-black text-foreground shrink-0">
                        自分の号車:
                      </span>
                      <LiffSelect
                        value={myCarpoolId}
                        disabled={isBroadcasting}
                        onChange={(nextId) => {
                          setMyCarpoolId(nextId);
                          const c = cars.find((item) => item.carpoolId === nextId);
                          if (c) setSelectedCarNumber(c.carNumber);
                        }}
                        options={[
                          ...cars.map((car) => ({
                            value: car.carpoolId,
                            label: `${car.carNumber}号車: ${car.driverName}`,
                            badge: car.isCargo ? "道具車" : undefined,
                            badgeTone: "amber" as const,
                            sublabel: car.carModel
                              ? `${car.carModel}（乗車 ${car.passengers.length}/${car.capacity}名）`
                              : `乗車 ${car.passengers.length}/${car.capacity}名`,
                          })),
                          {
                            value: "",
                            label: "現地待機・乗車なし（閲覧のみ）",
                            sublabel:
                              "現在地の発信は行わず、隊列マップの閲覧のみ行います",
                          },
                        ]}
                        title="自分の号車を選択"
                        subtitle="運転手・同乗者のどちらからでも号車の位置を共有できます"
                        ariaLabel="自分の号車を選択"
                        accent="teal"
                        size="sm"
                        searchable={false}
                        className="min-w-0 flex-1 h-9"
                      />
                    </div>

                    {myCarpoolId && (
                      <button
                        type="button"
                        onClick={handleToggleSharing}
                        className={`h-9 px-3.5 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer shrink-0 ${
                          isBroadcasting
                            ? "bg-teal-600 hover:bg-teal-700 text-white"
                            : "bg-[#0f172a] hover:bg-slate-800 text-white"
                        }`}
                      >
                        <Radio className="w-3.5 h-3.5" />
                        <span>{isBroadcasting ? "位置共有 ON" : "位置共有を開始"}</span>
                      </button>
                    )}
                  </div>

                  {/* 補足ステータス案内（同乗者発信・スリープ防止・プライバシー保護） */}
                  {myCarpoolId ? (
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-bold text-muted-foreground">
                      <span>
                        💡 運転手だけでなく
                        <strong className="text-foreground">助手席・同乗者のスマホ</strong>
                        からも発信できます
                      </span>
                      {isBroadcasting ? (
                        <span className="text-teal-600 dark:text-teal-400 font-black">
                          {isWakeLockActive
                            ? "● 画面スリープ防止中"
                            : "● 5秒おきに現在地を送信中"}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                          OFF時は位置送信されません
                        </span>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs font-bold text-muted-foreground">
                      自分の位置は送信せず、向かってくる各号車の状況と残り距離をリアルタイム確認できます。
                    </p>
                  )}

                  {/* 安全運転・道路交通法遵守の注意表示（ソリッド表示） */}
                  <div className="px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/12 text-[11px] font-black text-amber-900 dark:text-amber-200 leading-snug">
                    ⚠️ 運転中のスマホ操作・画面注視は厳禁です。共有操作や確認は必ず停車中または同乗者が行ってください。
                  </div>

                  {gpsErrorMsg && (
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs font-bold">
                      {gpsErrorMsg}
                    </div>
                  )}

                  {/* ワンタップ状況スタンプ（4種） */}
                  {myCarpoolId && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-black text-muted-foreground">
                          ワンタップ状況スタンプ（文字入力不要）
                        </span>
                      </div>
                      {renderStatusStampGrid()}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs font-bold text-muted-foreground">
                  閲覧専用モードのため、現在地・状況スタンプの発信は行えません（各号車の位置と残り距離はリアルタイム確認できます）。
                </p>
              )}

              {(routeMemo || (!effectiveIsDemo && snapshot?.routeMemo)) && (
                <div className="px-3 py-2 rounded-xl border border-border bg-card text-[11px] font-bold text-foreground">
                  <span className="font-black text-teal-700 dark:text-teal-300 mr-1.5">
                    🗺️ ルートメモ:
                  </span>
                  <span>
                    {(routeMemo || (!effectiveIsDemo ? snapshot?.routeMemo : "") || "").trim()}
                  </span>
                </div>
              )}

              {/* Googleマップ音声カーナビ起動ボタン（公式ブランドカラー #1A73E8 単色ソリッド） */}
              <button
                type="button"
                disabled={!activeTargetLabel}
                onClick={handleOpenExternalNavigation}
                className="w-full h-10 px-4 rounded-xl bg-[#1A73E8] hover:bg-[#1557B0] text-white text-xs font-black flex items-center justify-center gap-2 shadow-2xs active:scale-98 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Navigation className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {activeTargetLabel
                    ? `Googleマップで「${activeTargetLabel}」へ音声ナビ起動${
                        effectiveWaypoints.length > 0
                          ? `（経由${effectiveWaypoints.length}件）`
                          : ""
                      }`
                    : "目的地を設定すると音声ナビを起動できます"}
                </span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>

            {/* ==================== 3. 1号車〜N号車 隊列ステータス一覧 ==================== */}
            <div className="p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black text-foreground flex items-center gap-1.5">
                  <Car className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                  <span>各号車の現在状況（タップで地図フォーカス）</span>
                </h4>
                <span className="text-[11px] font-bold text-muted-foreground">
                  5秒自動更新
                </span>
              </div>

              <div className="space-y-1.5">
                {enrichedCars.map((item) => {
                  const isSelected = item.car.carNumber === selectedCarNumber;
                  const isMine = item.car.carpoolId === myCarpoolId;
                  return (
                    <button
                      key={item.car.carpoolId}
                      type="button"
                      onClick={() => handleSelectCarAndFocus(item.car.carNumber)}
                      className={`w-full text-left rounded-xl border p-2.5 transition-colors cursor-pointer ${
                        isSelected
                          ? "border-2 border-primary bg-primary/[0.04]"
                          : "border-border bg-card hover:bg-muted/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-6 h-6 rounded-lg text-white text-xs font-black flex items-center justify-center shrink-0 tabular-nums"
                            style={{ backgroundColor: item.visual.pinFill }}
                          >
                            {item.car.carNumber}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-black text-foreground truncate">
                                {item.car.driverName}
                              </span>
                              {item.car.isCargo && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black">
                                  📦 道具車
                                </span>
                              )}
                              {isMine && (
                                <span className="px-1.5 py-0.5 rounded bg-teal-500 text-slate-950 text-[10px] font-black">
                                  選択中
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-bold text-muted-foreground truncate">
                              {item.live?.senderName
                                ? `発信: ${item.live.senderName}（${item.agoLabel}）`
                                : `${item.car.carModel} ・ 未発信`}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[11px] font-black ${item.visual.badgeBgClass} ${item.visual.badgeTextClass}`}
                          >
                            {item.visual.shortLabel}
                          </span>
                          {item.distanceInfo && (
                            <div className="text-[11px] font-black text-foreground tabular-nums mt-0.5">
                              あと {item.distanceInfo.roadKm.toFixed(1)}km
                            </div>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {snapshot?.destination?.parkingInfo &&
                direction === "outbound" && (
                  <div className="mt-2 p-2.5 rounded-xl bg-muted border border-border flex items-start gap-2 text-xs">
                    <MapPin className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-black text-foreground block">
                        現地駐車ルール（球場マスタ自動連携）
                      </span>
                      <span className="text-muted-foreground font-bold text-[11px]">
                        {snapshot.destination.parkingInfo}
                      </span>
                    </div>
                  </div>
                )}
            </div>
          </div>
        )}
      </section>

      {/* ==================== 全画面隊列マップモーダル（Portal + z-[9990]・同一Map再課金なし） ==================== */}
      {isExpanded &&
        isFullscreen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={fullscreenDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="隊列マップ全画面表示"
            className="fixed inset-0 z-[9990] h-dvh w-screen flex flex-col bg-card text-foreground overflow-hidden"
          >
            {/* 上帯 A-3 ダークキャップ */}
            <div className="px-3.5 pb-2.5 pt-[max(env(safe-area-inset-top),10px)] bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded bg-teal-500 text-slate-950 text-[11px] font-black shrink-0">
                  🗺️ 隊列マップ
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-black shrink-0 ${
                    direction === "outbound"
                      ? "bg-slate-800 text-teal-300 border border-slate-700"
                      : "bg-slate-800 text-amber-300 border border-slate-700"
                  }`}
                >
                  {direction === "outbound" ? "行き便" : "帰り便"}
                </span>
                {isBroadcasting && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-black shrink-0">
                    発信中
                  </span>
                )}
                <span className="text-xs font-black text-white truncate tabular-nums">
                  {hasRouteSummary
                    ? `${routeDistanceLabel} ・ ${routeDurationLabel}`
                    : activeTargetLabel || "全画面ビュー"}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {canEditRoute && onOpenRouteEditor && eventId !== "convoy-test" && (
                  <button
                    type="button"
                    onClick={onOpenRouteEditor}
                    className="h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700 text-[11px] font-black flex items-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>ルート編集</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsFullscreen(false)}
                  className="h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 text-xs font-black flex items-center gap-1 cursor-pointer"
                >
                  <Minimize2 className="w-3.5 h-3.5 text-teal-400" />
                  <span>縮小</span>
                </button>
              </div>
            </div>

            {/* ツールバー ＋ 経由地点フォーカス帯 */}
            <div className="border-b border-border bg-muted/40 shrink-0">
              {renderMapToolbar(true)}
              {(routeAnchorPoints.length > 0 || hasRouteSummary) && (
                <div className="px-3 pb-2 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      {renderRouteSourceBadge()}
                      {hasRouteSummary && (
                        <span className="font-black text-foreground tabular-nums">
                          {routeDistanceLabel} ・ {routeDurationLabel}
                        </span>
                      )}
                    </div>
                    {renderTollToggleAndRetry(true)}
                  </div>
                  {routeAnchorPoints.length > 0 && renderStopChipsBar()}
                </div>
              )}
            </div>

            {/* 全画面マップ本体（モバイルの地図パン・ピンチズームを許可） */}
            <div
              data-allow-touch-move="true"
              className="flex-1 min-h-0 relative w-full bg-[#e8ecef] select-none"
            >
              {useRealGoogleMap ? (
                <>
                  <div ref={fullscreenMapSlotRef} className="w-full h-full" />
                  {!googleSdkReady && (
                    <div className="absolute inset-0 bg-muted flex flex-col items-center justify-center gap-2 text-muted-foreground">
                      <Loader2 className="w-6 h-6 animate-spin text-primary" />
                      <span className="text-xs font-bold">
                        Google マップを読み込み中...
                      </span>
                    </div>
                  )}
                  {renderRoadStatusFloatingBadge()}
                </>
              ) : (
                <div className="w-full h-full relative bg-[#eef2f6]">
                  {renderRadarSvg()}
                </div>
              )}
            </div>

            {/* 下部コンパクトフッター：号車フォーカス切替 ＋ 共有トグル ＋ 状況スタンプ ＋ 選択号車 ＋ 音声ナビ */}
            <div className="px-3 pt-2 pb-[max(env(safe-area-inset-bottom),12px)] border-t border-border bg-card space-y-1.5 shrink-0">
              {(enrichedCars.length > 0 || (canShareConvoyLocation && myCarpoolId)) && (
                <div className="flex items-center justify-between gap-2">
                  {enrichedCars.length > 0 ? (
                    <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 px-0.5 min-w-0 flex-1">
                      {enrichedCars.map((item) => {
                        const isSelected = item.car.carNumber === selectedCarNumber;
                        const isMyCar = item.car.carpoolId === myCarpoolId;
                        return (
                          <button
                            key={`fs-car-${item.car.carpoolId}`}
                            type="button"
                            onClick={() => handleSelectCarAndFocus(item.car.carNumber)}
                            className={`px-2.5 py-1 rounded-xl border text-[11px] font-black flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-[#0f172a] text-white border-[#0f172a]"
                                : "bg-muted/60 text-foreground border-border hover:bg-muted"
                            } ${isMyCar ? "ring-1 ring-teal-500" : ""}`}
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: item.visual.pinFill }}
                            />
                            <span className="tabular-nums">
                              {item.car.carNumber}号車
                            </span>
                            {item.car.isCargo && <span>📦</span>}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex-1" />
                  )}

                  {canShareConvoyLocation && myCarpoolId && (
                    <button
                      type="button"
                      onClick={handleToggleSharing}
                      className={`h-7 px-2.5 rounded-xl text-[11px] font-black flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                        isBroadcasting
                          ? "bg-teal-600 hover:bg-teal-700 text-white"
                          : "bg-[#0f172a] hover:bg-slate-800 text-white"
                      }`}
                    >
                      <Radio className="w-3 h-3 shrink-0" />
                      <span>{isBroadcasting ? "共有 ON" : "発信開始"}</span>
                    </button>
                  )}
                </div>
              )}

              {canShareConvoyLocation &&
                (myCarpoolId ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[10.5px] font-black text-muted-foreground">
                      <span className="truncate">
                        {(() => {
                          const myCar = cars.find(
                            (c) => c.carpoolId === myCarpoolId
                          );
                          return myCar
                            ? `${myCar.carNumber}号車 状況スタンプ`
                            : "ワンタップ状況スタンプ";
                        })()}
                      </span>
                      {!isBroadcasting && cars.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setMyCarpoolId("")}
                          className="text-[10.5px] font-black text-[#1A73E8] hover:underline shrink-0 cursor-pointer"
                        >
                          号車変更
                        </button>
                      )}
                    </div>
                    {renderStatusStampGrid()}
                  </div>
                ) : (
                  cars.length > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-black text-muted-foreground shrink-0">
                        自分の号車
                      </span>
                      <LiffSelect
                        value={myCarpoolId}
                        disabled={isBroadcasting}
                        onChange={(nextId) => {
                          setMyCarpoolId(nextId);
                          const c = cars.find((item) => item.carpoolId === nextId);
                          if (c) setSelectedCarNumber(c.carNumber);
                        }}
                        options={[
                          ...cars.map((car) => ({
                            value: car.carpoolId,
                            label: `${car.carNumber}号車: ${car.driverName}`,
                            badge: car.isCargo ? "道具車" : undefined,
                            badgeTone: "amber" as const,
                            sublabel: car.carModel
                              ? `${car.carModel}（乗車 ${car.passengers.length}/${car.capacity}名）`
                              : `乗車 ${car.passengers.length}/${car.capacity}名`,
                          })),
                          {
                            value: "",
                            label: "現地待機・乗車なし（閲覧のみ）",
                            sublabel:
                              "現在地の発信は行わず、隊列マップの閲覧のみ行います",
                          },
                        ]}
                        title="自分の号車を選択"
                        subtitle="運転手・同乗者のどちらからでも号車の位置を共有できます"
                        ariaLabel="自分の号車を選択"
                        accent="teal"
                        size="sm"
                        searchable={false}
                        className="min-w-0 flex-1 h-8"
                      />
                    </div>
                  )
                ))}

              {canShareConvoyLocation && gpsErrorMsg && (
                <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-[11px] font-bold leading-snug">
                  {gpsErrorMsg}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                {selectedItem ? (
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-5 h-5 rounded-md text-white text-[11px] font-black flex items-center justify-center shrink-0 tabular-nums"
                        style={{ backgroundColor: selectedItem.visual.pinFill }}
                      >
                        {selectedItem.car.carNumber}
                      </span>
                      <span className="text-xs font-black text-foreground truncate">
                        {selectedItem.car.driverName}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-black shrink-0 ${selectedItem.visual.badgeBgClass} ${selectedItem.visual.badgeTextClass}`}
                      >
                        {selectedItem.visual.shortLabel}
                      </span>
                    </div>
                    <div className="text-[11px] font-bold text-muted-foreground truncate mt-0.5">
                      {selectedItem.live?.status === "arrived"
                        ? `${activeTargetLabel || "目的地"}に到着済`
                        : selectedItem.distanceInfo
                        ? `残り約 ${selectedItem.distanceInfo.roadKm.toFixed(
                            1
                          )}km（目安${selectedItem.distanceInfo.etaMin}分）`
                        : selectedItem.live?.isSharing
                        ? `共有中（${selectedItem.agoLabel}）`
                        : "位置共有未開始"}
                    </div>
                  </div>
                ) : (
                  <div className="text-xs font-bold text-muted-foreground">
                    {activeTargetLabel || "目的地未設定"}
                  </div>
                )}

                <button
                  type="button"
                  disabled={!activeTargetLabel}
                  onClick={handleOpenExternalNavigation}
                  className="h-9 px-3.5 rounded-xl bg-[#1A73E8] hover:bg-[#1557B0] text-white text-xs font-black flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Navigation className="w-3.5 h-3.5 shrink-0" />
                  <span>音声ナビ</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ==================== 管理者向け：Google Maps APIキー設定モーダル（Portal + z-[10020]） ==================== */}
      {isKeyModalOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[10020] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setIsKeyModalOpen(false)}
          >
            <div
              className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-teal-400" />
                  <h3 className="text-sm font-black text-white">
                    Google Maps APIキー設定
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsKeyModalOpen(false)}
                  className="w-7 h-7 rounded-lg bg-slate-800 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3 overflow-y-auto text-xs">
                <p className="font-bold text-muted-foreground leading-relaxed">
                  Google Cloud Console で発行した{" "}
                  <strong className="text-foreground">
                    Maps JavaScript API
                  </strong>{" "}
                  のキー（<code className="px-1 rounded bg-muted">AIza...</code>
                  ）を登録すると、チーム全員の隊列マップがリアルタイム渋滞情報・航空写真対応の本物のGoogleマップに切り替わります。
                </p>

                <div className="p-3 rounded-xl bg-muted border border-border space-y-1.5 text-[11px] font-bold text-muted-foreground">
                  <div className="text-foreground font-black">
                    🔒 無料枠（月10,000回）で安全に使う推奨設定
                  </div>
                  <div>
                    1. Google Cloud で「Maps JavaScript API」「Geocoding API」を有効化（推奨：高精度ルート表示に「Routes API」も有効化）
                  </div>
                  <div>
                    2. アプリケーションの制限（HTTPリファラ）に{" "}
                    <code className="px-1 rounded bg-card text-foreground">
                      https://iscorecloud.com/*
                    </code>{" "}
                    を設定
                  </div>
                  <div>
                    3. クォータ上限を1日300回（月9,000回）に設定すれば課金リスクを完全にゼロにできます
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-black text-foreground">
                    Maps JavaScript API キー
                  </label>
                  <input
                    type="text"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="AIzaSy..."
                    className="w-full h-10 px-3 rounded-xl border border-border bg-background text-foreground text-xs font-mono font-bold"
                  />
                </div>
              </div>

              <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-muted/40 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsKeyModalOpen(false)}
                  className="h-10 px-4 rounded-xl border border-border bg-card text-foreground text-xs font-black cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={isSavingKey}
                  onClick={() => void handleSaveApiKey()}
                  className="h-10 px-4 rounded-xl bg-[#1A73E8] hover:bg-[#1557B0] text-white text-xs font-black flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {isSavingKey && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>保存する</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
