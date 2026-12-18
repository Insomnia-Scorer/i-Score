// filepath: src/api/liff/carpool-convoy.ts
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import * as schema from "@/db/schema";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import { canManageSystem } from "@/lib/roles";
import {
  resolveCallerTeamAccess,
  type CallerTeamAccess,
  type ResolvedSessionUser,
} from "@/lib/team-access";
import { buildTeamSubqueryTenantWhere } from "@/lib/tenant-scope";
import { parseMatchDayOpsJson } from "@/lib/liff/match-day-ops";
import {
  parseCarpoolRouteConfig,
  resolveActiveDirectionRoute,
  resolveEffectiveDepartureLocation,
} from "@/lib/liff/carpool-route";
import {
  expandGoogleMapsShortUrl,
  extractDirectionsTargetFromUrl,
  extractLatLngFromGoogleMapsUrl,
} from "@/lib/google-maps";
import {
  buildOsrmBearingsParam,
  buildOsrmCoordinatesPath,
  buildStraightFallbackRoute,
  buildValhallaRouteRequestBody,
  classifyRouteAnchorRole,
  deduplicateAdjacentPoints,
  detectHighwayWaypointAnomalies,
  haversineMeters,
  isHighwayFacilityRole,
  isRelaxedRouteCleanerForWaypoints,
  normalizeRouteAnchorsCacheKey,
  parseOsrmRouteResponse,
  parsePointsQueryParam,
  parseRolesQueryParam,
  parseValhallaRouteResponse,
  type RoadRouteGeometryResult,
  type RouteAnchorPoint,
} from "@/lib/liff/carpool-route-geometry";
import type { WorkerEnv } from "@/types/api";
import type {
  ConvoyDirection,
  ConvoyLocationUpdatePayload,
  ConvoySnapshotResponse,
  ConvoyTargetLocationInfo,
  ConvoyVehicleLiveState,
  ConvoyVehicleStatus,
} from "@/types/carpool-convoy";

const liffCarpoolConvoyRouter = new Hono<{ Bindings: WorkerEnv }>();

const {
  organizations,
  organizationMembers,
  teams,
  teamMembers,
  user: userTable,
  events,
  matches,
  venues,
  eventCarpools,
  eventCarpoolRiders,
  eventCarpoolSettings,
  carpoolLiveLocations,
  parentChildRelations,
} = schema;

/** 6時間を超えた古い位置レコードは自動失効扱いとする（自宅・翌日以降の意図せぬ残存を完全遮断） */
const LIVE_LOCATION_TTL_MS = 6 * 60 * 60 * 1000;

const VALID_DIRECTIONS = new Set<ConvoyDirection>(["outbound", "return"]);
const VALID_STATUSES = new Set<ConvoyVehicleStatus>([
  "moving",
  "jam",
  "rest",
  "arrived",
]);

const TEST_CONVOY_EVENT_ID = "convoy-test";
const TEST_CARPOOL_IDS = new Set([
  "test-cp-1",
  "test-cp-2",
  "test-cp-3",
  "test-cp-4",
  "test-cp-5",
]);

function normalizeDirection(raw: string | null | undefined): ConvoyDirection {
  return raw === "return" ? "return" : "outbound";
}

function normalizeStatus(raw: string | null | undefined): ConvoyVehicleStatus {
  if (raw && VALID_STATUSES.has(raw as ConvoyVehicleStatus)) {
    return raw as ConvoyVehicleStatus;
  }
  return "moving";
}

function normalizePersonName(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/[\s\u3000]+/g, "")
    .replace(/（.*?）|\(.*?\)/g, "")
    .trim()
    .toLowerCase();
}

function toJstDateKey(dateObj: Date): string {
  const jst = new Date(dateObj.getTime() + 9 * 3600_000);
  return jst.toISOString().slice(0, 10);
}

function clampFiniteNumber(
  val: unknown,
  min: number,
  max: number
): number | null {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  if (val < min || val > max) return null;
  return val;
}

function resolveEnvGoogleMapsKey(env: WorkerEnv): string | null {
  const fromServer = (env.GOOGLE_MAPS_API_KEY || "").trim();
  if (fromServer) return fromServer;
  const fromPublic = (env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();
  if (fromPublic) return fromPublic;
  return null;
}

function parseMemberSubRoles(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
    }
  } catch {
    // JSON以外のカンマ区切り文字列等へのフォールバック
  }
  return trimmed
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function hasSystemOrLegacyOwnerPrivilege(
  role: string | null | undefined,
  subRolesRaw: string | null | undefined
): boolean {
  const normalizedRole = (role || "").trim().toLowerCase();
  const subRoles = parseMemberSubRoles(subRolesRaw);

  // IT管理者 (admin — lockManageTeamOn 固定) および旧 owner / it_admin トークンのみ判定
  // ※ manager / coach 等のカスタム権限オーバーライド対象ロールは access.canManageTeamId / canManageOpsForTeam で判定する
  if (canManageSystem(normalizedRole, subRoles)) {
    return true;
  }

  const extraAllowed = new Set(["owner", "it_admin"]);
  if (extraAllowed.has(normalizedRole)) return true;
  return subRoles.some((sr) => extraAllowed.has(sr));
}

function isSystemAdminRoleValue(role: string | null | undefined): boolean {
  const r = (role || "").trim().toLowerCase();
  return r === "system_admin" || r === "admin";
}

function isOrgAdminRoleValue(role: string | null | undefined): boolean {
  const r = (role || "").trim().toLowerCase();
  return r === "owner" || r === "admin" || r === "manager" || r === "it_admin";
}

type TeamMemberRow = typeof teamMembers.$inferSelect;

async function resolveMapsKeyAccess(params: {
  db: ReturnType<typeof drizzle>;
  access: CallerTeamAccess;
  teamRow: {
    id: string;
    organizationId: string | null;
    createdBy?: string | null;
  };
  allMembers: TeamMemberRow[];
  expandedIds: string[];
  rawUserName: string;
  sessionUser: ResolvedSessionUser | null | undefined;
}): Promise<{
  allowed: boolean;
  matchedMember: TeamMemberRow | null;
}> {
  const {
    db,
    access,
    teamRow,
    allMembers,
    expandedIds,
    rawUserName,
    sessionUser,
  } = params;

  const candidateIdSet = new Set<string>(expandedIds);
  const targetNormNames = [rawUserName, sessionUser?.name]
    .map((n) => normalizePersonName(n))
    .filter((n) => n.length >= 2);

  // 1. userId 一致メンバーを検索（複数該当時は active レコードを優先）
  const idMatchedMembers = allMembers.filter(
    (m) => Boolean(m.userId && candidateIdSet.has(m.userId))
  );
  const idVerifiedActiveMember =
    idMatchedMembers.find((m) => m.status !== "pending") || null;
  let matchedMember: TeamMemberRow | null =
    idVerifiedActiveMember || idMatchedMembers[0] || null;

  // 2. 氏名一致は userId 未連携メンバーの号車ハイライト表示用にのみ使用（DB自動書込・管理者権限付与は厳禁）
  if (!matchedMember && targetNormNames.length > 0) {
    const nameMatchedUnlinked = allMembers.filter((m) => {
      if (m.userId || m.status === "pending") return false;
      const norm = normalizePersonName(m.name);
      return norm.length >= 2 && targetNormNames.includes(norm);
    });
    if (nameMatchedUnlinked.length === 1) {
      matchedMember = nameMatchedUnlinked[0];
    }
  }

  // Fast-path 判定（teams.role_permissions_json を反映済みの access を権威ソースとして使用）
  if (
    access.isSystemAdmin ||
    isSystemAdminRoleValue(sessionUser?.role) ||
    access.canManageTeamId(teamRow.id) ||
    access.canManageOpsForTeam(teamRow.id)
  ) {
    return { allowed: true, matchedMember };
  }
  if (teamRow.createdBy && candidateIdSet.has(teamRow.createdBy)) {
    return { allowed: true, matchedMember };
  }
  if (
    idMatchedMembers.some(
      (m) =>
        m.status !== "pending" &&
        hasSystemOrLegacyOwnerPrivilege(m.role, m.subRoles)
    )
  ) {
    return { allowed: true, matchedMember };
  }

  // 同一クラブ内の別編成チームで canManageTeamId を保有している場合（role_permissions_json 反映済み）
  if (teamRow.organizationId) {
    const orgTeamIds = access.teamsByOrgId?.get(teamRow.organizationId) || [];
    if (orgTeamIds.some((tid) => access.canManageTeamId(tid))) {
      return { allowed: true, matchedMember };
    }
  }

  // Secondary 判定：D1上の user.role（SYSTEM_ADMIN / admin）、organizationMembers、同一クラブ内創設者を確認
  const [dbUsers, orgMemberRows, siblingTeams] = await Promise.all([
    expandedIds.length > 0
      ? db
          .select({ role: userTable.role })
          .from(userTable)
          .where(inArray(userTable.id, expandedIds))
          .all()
          .catch(() => [] as Array<{ role: string | null }>)
      : Promise.resolve([] as Array<{ role: string | null }>),
    teamRow.organizationId && expandedIds.length > 0
      ? db
          .select({ role: organizationMembers.role })
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, teamRow.organizationId),
              inArray(organizationMembers.userId, expandedIds)
            )
          )
          .all()
          .catch(() => [] as Array<{ role: string }>)
      : Promise.resolve([] as Array<{ role: string }>),
    teamRow.organizationId
      ? db
          .select({ id: teams.id, createdBy: teams.createdBy })
          .from(teams)
          .where(eq(teams.organizationId, teamRow.organizationId))
          .all()
          .catch(() => [] as Array<{ id: string; createdBy: string }>)
      : Promise.resolve([] as Array<{ id: string; createdBy: string }>),
  ]);

  if (dbUsers.some((u) => isSystemAdminRoleValue(u.role))) {
    return { allowed: true, matchedMember };
  }
  if (orgMemberRows.some((om) => isOrgAdminRoleValue(om.role))) {
    return { allowed: true, matchedMember };
  }
  if (
    siblingTeams.some(
      (t) => Boolean(t.createdBy && candidateIdSet.has(t.createdBy))
    )
  ) {
    return { allowed: true, matchedMember };
  }

  return { allowed: false, matchedMember };
}

function buildDemoSnapshot(
  _env: WorkerEnv,
  direction: ConvoyDirection
): ConvoySnapshotResponse {
  const now = Date.now();
  // デモ用：緩やかに進行する1〜3号車（多摩川緑地野球場周辺）
  const phase = ((now / 1000) % 120) / 120; // 0.0 -> 1.0 over 2 min

  const stadium: ConvoyTargetLocationInfo = {
    name: "多摩川緑地野球場 第1駐車場",
    address: "神奈川県川崎市幸区小向仲野町",
    mapUrl: "https://www.google.com/maps/search/?api=1&query=35.5458,139.6895",
    directionsTarget: "35.5458,139.6895",
    latitude: 35.5458,
    longitude: 139.6895,
    parkingInfo: "河川敷第1駐車場（普通車5台まで駐車可）",
  };

  const school: ConvoyTargetLocationInfo = {
    name: "桜本小学校 正門前",
    address: "神奈川県川崎市川崎区桜本",
    mapUrl: "https://www.google.com/maps/search/?api=1&query=35.5182,139.7218",
    directionsTarget: "35.5182,139.7218",
    latitude: 35.5182,
    longitude: 139.7218,
    parkingInfo: null,
  };

  const fromPt = direction === "outbound" ? school : stadium;
  const toPt = direction === "outbound" ? stadium : school;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  const t1 = Math.min(0.92, 0.62 + phase * 0.25);
  const t2 = Math.min(0.82, 0.38 + phase * 0.22);

  const states: Record<string, ConvoyVehicleLiveState> = {
    "demo-cp-1": {
      carpoolId: "demo-cp-1",
      direction,
      isSharing: true,
      status: "moving",
      latitude: lerp(fromPt.latitude || 35.5182, toPt.latitude || 35.5458, t1),
      longitude: lerp(fromPt.longitude || 139.7218, toPt.longitude || 139.6895, t1),
      heading: 315,
      speedKmh: 38,
      accuracyM: 12,
      senderName: "佐藤 ママ",
      updatedAt: now - 3000,
    },
    "demo-cp-2": {
      carpoolId: "demo-cp-2",
      direction,
      isSharing: true,
      status: "jam",
      latitude: lerp(fromPt.latitude || 35.5182, toPt.latitude || 35.5458, t2),
      longitude: lerp(fromPt.longitude || 139.7218, toPt.longitude || 139.6895, t2) + 0.0022,
      heading: 310,
      speedKmh: 11,
      accuracyM: 15,
      senderName: "渡辺 パパ",
      updatedAt: now - 4000,
    },
    "demo-cp-3": {
      carpoolId: "demo-cp-3",
      direction,
      isSharing: false,
      status: "arrived",
      latitude: toPt.latitude,
      longitude: toPt.longitude,
      heading: null,
      speedKmh: 0,
      accuracyM: 10,
      senderName: "山下 監督",
      updatedAt: now - 180_000,
    },
  };

  return {
    success: true,
    isDemo: true,
    eventId: "demo-event-carpool",
    direction,
    serverTime: now,
    googleMapsApiKey: null,
    googleMapsKeySource: "none",
    canConfigureMapsKey: false,
    myAssignedCarpoolId: "demo-cp-1",
    myDisplayName: "鈴木 パパ",
    destination: toPt,
    gatherPoint: fromPt,
    waypoints: [],
    routeMemo: null,
    states,
  };
}

async function resolveTargetLocationFromVenueOrText(
  fallbackName: string,
  matchedVenue: {
    name: string;
    address: string | null;
    mapUrl: string | null;
    parkingInfo: string | null;
  } | null
): Promise<ConvoyTargetLocationInfo> {
  const displayName = (matchedVenue?.name || fallbackName || "目的地").trim();
  const rawMapUrl = matchedVenue?.mapUrl?.trim() || null;

  let expandedUrl: string | null = rawMapUrl;
  if (rawMapUrl) {
    expandedUrl = await expandGoogleMapsShortUrl(rawMapUrl);
  }

  const coords = expandedUrl ? extractLatLngFromGoogleMapsUrl(expandedUrl) : null;
  const targetFromUrl = expandedUrl ? extractDirectionsTargetFromUrl(expandedUrl) : "";
  const directionsTarget =
    targetFromUrl ||
    (coords ? `${coords.lat},${coords.lng}` : "") ||
    matchedVenue?.address?.trim() ||
    displayName;

  return {
    name: displayName,
    address: matchedVenue?.address || null,
    mapUrl: rawMapUrl,
    directionsTarget,
    latitude: coords?.lat ?? null,
    longitude: coords?.lng ?? null,
    parkingInfo: matchedVenue?.parkingInfo || null,
  };
}

/**
 * GET /api/liff/carpool-convoy
 * 遠征・隊列ライブマップの状態スナップショット取得（0書き込みロック・並列クエリ）
 */
liffCarpoolConvoyRouter.get("/", async (c) => {
  const teamId = (c.req.query("teamId") || "").trim();
  const eventIdParam = (c.req.query("eventId") || "").trim();
  const direction = normalizeDirection(c.req.query("direction"));
  const rawUserName = (c.req.query("userName") || "").trim();

  if (!teamId || teamId === "demo-team" || eventIdParam === "demo-event-carpool") {
    return c.json(buildDemoSnapshot(c.env, direction));
  }

  try {
    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId)) {
      return c.json(
        { success: false, error: "このチームのデータへのアクセス権限がありません" },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const now = Date.now();

    const [
      teamRow,
      eventRows,
      allMembers,
      familyRows,
      allVenues,
    ] = await Promise.all([
      db
        .select({
          id: teams.id,
          organizationId: teams.organizationId,
          createdBy: teams.createdBy,
          homeGround: teams.homeGround,
          orgGoogleMapsApiKey: organizations.googleMapsApiKey,
        })
        .from(teams)
        .leftJoin(organizations, eq(teams.organizationId, organizations.id))
        .where(eq(teams.id, teamId))
        .get(),
      eventIdParam && eventIdParam !== TEST_CONVOY_EVENT_ID
        ? db
            .select()
            .from(events)
            .where(and(eq(events.id, eventIdParam), eq(events.teamId, teamId)))
            .all()
        : db
            .select()
            .from(events)
            .where(eq(events.teamId, teamId))
            .orderBy(desc(events.startAt))
            .limit(15)
            .all(),
      db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)).all(),
      db
        .select({
          parentId: parentChildRelations.parentId,
          childId: parentChildRelations.childId,
        })
        .from(parentChildRelations)
        .where(eq(parentChildRelations.teamId, teamId))
        .all()
        .catch(() => [] as Array<{ parentId: string; childId: string }>),
      db
        .select()
        .from(venues)
        .where(
          buildTeamSubqueryTenantWhere(
            { organizationId: venues.organizationId, teamId: venues.teamId },
            teamId
          )
        )
        .all()
        .catch(() => []),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "Team not found" }, 404);
    }

    const targetEvent = eventRows[0] || null;
    const envKey = resolveEnvGoogleMapsKey(c.env);
    const orgKey = (teamRow.orgGoogleMapsApiKey || "").trim() || null;
    const effectiveMapsKey = envKey || orgKey;
    const mapsKeySource: "env" | "org" | "none" = envKey
      ? "env"
      : orgKey
      ? "org"
      : "none";

    // 本人照合 & 管理権限判定（IT管理者・監督・指導者・クラブ共通権限）
    const sessionUser = access.sessionUser;
    const expandedIds = access.candidateUserIds;
    const effectiveUserName = access.primaryUserName || rawUserName;

    const { allowed: canConfigureMapsKey, matchedMember } =
      await resolveMapsKeyAccess({
        db,
        access,
        teamRow,
        allMembers,
        expandedIds,
        rawUserName: effectiveUserName,
        sessionUser,
      });

    const myDisplayName =
      matchedMember?.name?.trim() ||
      effectiveUserName ||
      sessionUser?.name?.trim() ||
      null;

    const isTestConvoy = eventIdParam === TEST_CONVOY_EVENT_ID;

    if (!targetEvent && !isTestConvoy) {
      const emptyRes: ConvoySnapshotResponse = {
        success: true,
        isDemo: false,
        eventId: null,
        direction,
        serverTime: now,
        googleMapsApiKey: effectiveMapsKey,
        googleMapsKeySource: mapsKeySource,
        canConfigureMapsKey,
        myAssignedCarpoolId: null,
        myDisplayName,
        destination: null,
        gatherPoint: null,
        waypoints: [],
        routeMemo: null,
        states: {},
      };
      return c.json(emptyRes);
    }

    // 🧪 配車ジェネレータ未作成時でも実チーム設定・実機GPS・複数スマホ同時テストが可能な5台テスト隊列モード
    if (isTestConvoy) {
      const testLiveRows = await db
        .select()
        .from(carpoolLiveLocations)
        .where(
          and(
            eq(carpoolLiveLocations.teamId, teamId),
            eq(carpoolLiveLocations.eventId, TEST_CONVOY_EVENT_ID),
            eq(carpoolLiveLocations.direction, direction)
          )
        )
        .all();

      const fallbackStadiumVenue =
        allVenues.find((v) => v.category === "stadium") || allVenues[0] || null;
      const fallbackHomeVenue =
        (teamRow.homeGround
          ? allVenues.find(
              (v) =>
                v.name.trim().toLowerCase() ===
                teamRow.homeGround!.trim().toLowerCase()
            ) || null
          : null) || null;

      const [stadiumTarget, gatherTarget] = await Promise.all([
        resolveTargetLocationFromVenueOrText(
          fallbackStadiumVenue?.name ||
            targetEvent?.location ||
            "目的地グラウンド",
          fallbackStadiumVenue
        ),
        resolveTargetLocationFromVenueOrText(
          teamRow.homeGround?.trim() || "集合場所",
          fallbackHomeVenue
        ),
      ]);

      const destination =
        direction === "outbound" ? stadiumTarget : gatherTarget;
      const gatherPoint =
        direction === "outbound" ? gatherTarget : stadiumTarget;

      const states: Record<string, ConvoyVehicleLiveState> = {};
      for (const row of testLiveRows) {
        if (!TEST_CARPOOL_IDS.has(row.carpoolId)) continue;
        if (now - row.updatedAt > LIVE_LOCATION_TTL_MS) continue;

        const status = normalizeStatus(row.status);
        const isSharing = Boolean(row.isSharing) && status !== "arrived";
        const exposeCoords = isSharing || status === "arrived";

        states[row.carpoolId] = {
          carpoolId: row.carpoolId,
          direction,
          isSharing,
          status,
          latitude: exposeCoords ? row.latitude ?? null : null,
          longitude: exposeCoords ? row.longitude ?? null : null,
          heading: isSharing ? row.heading ?? null : null,
          speedKmh: isSharing ? row.speedKmh ?? null : null,
          accuracyM: exposeCoords ? row.accuracyM ?? null : null,
          senderName: row.senderName || null,
          updatedAt: row.updatedAt,
        };
      }

      const testResponse: ConvoySnapshotResponse = {
        success: true,
        isDemo: false,
        eventId: TEST_CONVOY_EVENT_ID,
        direction,
        serverTime: now,
        googleMapsApiKey: effectiveMapsKey,
        googleMapsKeySource: mapsKeySource,
        canConfigureMapsKey,
        myAssignedCarpoolId: "test-cp-1",
        myDisplayName,
        destination,
        gatherPoint,
        waypoints: [],
        routeMemo: null,
        states,
      };
      return c.json(testResponse);
    }

    if (!targetEvent) {
      return c.json({ success: false, error: "Event not found" }, 404);
    }

    const eventDateKey = toJstDateKey(new Date(targetEvent.startAt));

    const [carpoolsList, liveRows, sameDayMatches, settingsRow] =
      await Promise.all([
        db
          .select({
            id: eventCarpools.id,
            driverId: eventCarpools.driverId,
          })
          .from(eventCarpools)
          .where(eq(eventCarpools.eventId, targetEvent.id))
          .all(),
        db
          .select()
          .from(carpoolLiveLocations)
          .where(
            and(
              eq(carpoolLiveLocations.eventId, targetEvent.id),
              eq(carpoolLiveLocations.direction, direction)
            )
          )
          .all(),
        db
          .select({
            id: matches.id,
            venueId: matches.venueId,
            matchDayOps: matches.matchDayOps,
          })
          .from(matches)
          .where(and(eq(matches.teamId, teamId), eq(matches.date, eventDateKey)))
          .all()
          .catch(() => []),
        db
          .select({
            routeConfigJson: eventCarpoolSettings.routeConfigJson,
          })
          .from(eventCarpoolSettings)
          .where(eq(eventCarpoolSettings.eventId, targetEvent.id))
          .get()
          .catch(() => null),
      ]);

    const carpoolIds = carpoolsList.map((cp) => cp.id);
    const riderRows =
      carpoolIds.length > 0
        ? await db
            .select({
              carpoolId: eventCarpoolRiders.carpoolId,
              playerId: eventCarpoolRiders.playerId,
              memberId: eventCarpoolRiders.memberId,
            })
            .from(eventCarpoolRiders)
            .where(inArray(eventCarpoolRiders.carpoolId, carpoolIds))
            .all()
        : [];

    // 自分の乗車号車を自動推定（1: 運転手本人 -> 2: 同乗大人本人 -> 3: 子供が乗車している号車）
    let myAssignedCarpoolId: string | null = null;
    if (matchedMember) {
      const asDriver = carpoolsList.find(
        (cp) => cp.driverId === matchedMember.id
      );
      if (asDriver) {
        myAssignedCarpoolId = asDriver.id;
      } else {
        const asAdultRider = riderRows.find(
          (r) => r.memberId === matchedMember.id
        );
        if (asAdultRider) {
          myAssignedCarpoolId = asAdultRider.carpoolId;
        } else {
          const myChildIds = new Set(
            familyRows
              .filter((f) => f.parentId === matchedMember.id)
              .map((f) => f.childId)
          );
          if (myChildIds.size > 0) {
            const childRider = riderRows.find(
              (r) => Boolean(r.playerId && myChildIds.has(r.playerId))
            );
            if (childRider) {
              myAssignedCarpoolId = childRider.carpoolId;
            }
          }
        }
      }
    }

    // 球場・出発地・経由地の位置解決（ルート設定JSON > 同日試合の venueId/matchDayOps > 球場マスタ名称一致）
    const primaryMatch = sameDayMatches[0] || null;
    const matchOps = primaryMatch
      ? parseMatchDayOpsJson(primaryMatch.matchDayOps)
      : null;

    const findVenueByName = (rawName: string | null | undefined) => {
      const trimmed = (rawName || "").trim();
      if (!trimmed) return null;
      const lower = trimmed.toLowerCase();
      const exactMatch =
        allVenues.find(
          (v) =>
            v.name.trim().toLowerCase() === lower ||
            (v.shortName && v.shortName.trim().toLowerCase() === lower)
        ) || null;
      if (exactMatch) return exactMatch;

      if (isHighwayFacilityRole(classifyRouteAnchorRole(trimmed, "waypoint"))) {
        return null;
      }

      return (
        allVenues.find((v) => {
          const vName = v.name.trim().toLowerCase();
          return (
            vName.length >= 3 &&
            (lower.includes(vName) || vName.includes(lower))
          );
        }) || null
      );
    };

    const stadiumVenue =
      (primaryMatch?.venueId
        ? allVenues.find((v) => v.id === primaryMatch.venueId) || null
        : null) || findVenueByName(targetEvent.location);

    const parsedRoute = parseCarpoolRouteConfig(settingsRow?.routeConfigJson);
    const outboundDeparture = resolveEffectiveDepartureLocation({
      parsedConfig: parsedRoute.config,
      isExplicit: parsedRoute.isExplicit,
      matchOpsGatherPlace: matchOps?.gatherPlace,
      teamHomeGround: teamRow.homeGround,
    });
    const outboundDestinationName = (
      targetEvent.location ||
      stadiumVenue?.name ||
      ""
    ).trim();

    const activeRoute = resolveActiveDirectionRoute({
      direction,
      departureLocation: outboundDeparture,
      destination: outboundDestinationName,
      gatherTime: "",
      routeConfig: parsedRoute.config,
    });

    const resolveVenueForStopName = (
      stopName: string,
      isPrimaryStadiumStop: boolean
    ) => {
      const trimmed = stopName.trim();
      if (!trimmed) return null;
      if (isPrimaryStadiumStop && stadiumVenue) {
        const evLocLower = (targetEvent.location || "").trim().toLowerCase();
        if (
          !evLocLower ||
          trimmed.toLowerCase() === stadiumVenue.name.trim().toLowerCase() ||
          (stadiumVenue.shortName &&
            trimmed.toLowerCase() ===
              stadiumVenue.shortName.trim().toLowerCase()) ||
          trimmed.toLowerCase() === evLocLower
        ) {
          return stadiumVenue;
        }
      }
      return findVenueByName(trimmed);
    };

    const [destination, gatherPoint, resolvedWaypoints] = await Promise.all([
      activeRoute.destinationLabel
        ? resolveTargetLocationFromVenueOrText(
            activeRoute.destinationLabel,
            resolveVenueForStopName(
              activeRoute.destinationLabel,
              direction === "outbound"
            )
          )
        : Promise.resolve(null),
      activeRoute.originLabel
        ? resolveTargetLocationFromVenueOrText(
            activeRoute.originLabel,
            resolveVenueForStopName(
              activeRoute.originLabel,
              direction === "return"
            )
          )
        : Promise.resolve(null),
      Promise.all(
        activeRoute.waypoints.map((wp) =>
          resolveTargetLocationFromVenueOrText(wp.name, findVenueByName(wp.name))
        )
      ),
    ]);

    // 有効な位置状態のみ返却（6時間超は自動失効、共有OFFかつ未到着は座標を完全マスク）
    const validCarpoolIdSet = new Set(carpoolIds);
    const states: Record<string, ConvoyVehicleLiveState> = {};

    for (const row of liveRows) {
      if (!validCarpoolIdSet.has(row.carpoolId)) continue;
      if (now - row.updatedAt > LIVE_LOCATION_TTL_MS) continue;

      const status = normalizeStatus(row.status);
      const isSharing = Boolean(row.isSharing) && status !== "arrived";
      const exposeCoords = isSharing || status === "arrived";

      states[row.carpoolId] = {
        carpoolId: row.carpoolId,
        direction,
        isSharing,
        status,
        latitude: exposeCoords ? row.latitude ?? null : null,
        longitude: exposeCoords ? row.longitude ?? null : null,
        heading: isSharing ? row.heading ?? null : null,
        speedKmh: isSharing ? row.speedKmh ?? null : null,
        accuracyM: exposeCoords ? row.accuracyM ?? null : null,
        senderName: row.senderName || null,
        updatedAt: row.updatedAt,
      };
    }

    const responsePayload: ConvoySnapshotResponse = {
      success: true,
      isDemo: false,
      eventId: targetEvent.id,
      direction,
      serverTime: now,
      googleMapsApiKey: effectiveMapsKey,
      googleMapsKeySource: mapsKeySource,
      canConfigureMapsKey,
      myAssignedCarpoolId,
      myDisplayName,
      destination,
      gatherPoint,
      waypoints: resolvedWaypoints,
      routeMemo: activeRoute.routeMemo || null,
      states,
    };

    return c.json(responsePayload);
  } catch (error) {
    console.error("[GET /api/liff/carpool-convoy] Error:", error);
    return c.json(
      { success: false, error: "隊列マップ情報の取得に失敗しました" },
      500
    );
  }
});

/**
 * PUT /api/liff/carpool-convoy/location
 * 号車の現在地・ワンタップ状況スタンプ・位置共有ON/OFFのリアルタイム更新
 */
liffCarpoolConvoyRouter.put("/location", async (c) => {
  try {
    const body = (await c.req.json()) as Partial<ConvoyLocationUpdatePayload>;
    const teamId = (body.teamId || "").trim();
    const eventId = (body.eventId || "").trim();
    const carpoolId = (body.carpoolId || "").trim();
    const direction: ConvoyDirection =
      body.direction && VALID_DIRECTIONS.has(body.direction)
        ? body.direction
        : "outbound";
    const status = normalizeStatus(body.status);

    if (!teamId || !eventId || !carpoolId) {
      return c.json({ success: false, error: "必須パラメータが不足しています" }, 400);
    }

    if (teamId === "demo-team" || eventId === "demo-event-carpool") {
      const now = Date.now();
      const effectiveSharing = Boolean(body.isSharing) && status !== "arrived";
      const demoState: ConvoyVehicleLiveState = {
        carpoolId,
        direction,
        isSharing: effectiveSharing,
        status,
        latitude:
          body.clearLocation || (!effectiveSharing && status !== "arrived")
            ? null
            : clampFiniteNumber(body.latitude, -90, 90),
        longitude:
          body.clearLocation || (!effectiveSharing && status !== "arrived")
            ? null
            : clampFiniteNumber(body.longitude, -180, 180),
        heading: clampFiniteNumber(body.heading, 0, 360),
        speedKmh: clampFiniteNumber(body.speedKmh, 0, 300),
        accuracyM: clampFiniteNumber(body.accuracyM, 0, 10000),
        senderName: (body.userName || "デモメンバー").trim(),
        updatedAt: now,
      };
      return c.json({ success: true, state: demoState, serverTime: now });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "このチームの位置情報を更新する権限がありません" },
        403
      );
    }

    const isTestConvoy =
      eventId === TEST_CONVOY_EVENT_ID && TEST_CARPOOL_IDS.has(carpoolId);
    if (isTestConvoy && !access.canManagePlayersForTeam(teamId)) {
      return c.json(
        {
          success: false,
          error: "テスト隊列モードの位置送信には指導者・管理者権限が必要です",
        },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const rowId = isTestConvoy
      ? `${teamId}:${carpoolId}:${direction}`
      : `${carpoolId}:${direction}`;

    // イベント＆配車枠が指定チームに属していることを厳密に検証（テスト隊列モード時はチーム実在確認）
    const [carpoolCheck, existingRow] = await Promise.all([
      isTestConvoy
        ? db
            .select({ id: teams.id, driverId: teams.createdBy })
            .from(teams)
            .where(eq(teams.id, teamId))
            .get()
        : db
            .select({
              carpoolId: eventCarpools.id,
              eventTeamId: events.teamId,
              driverId: eventCarpools.driverId,
            })
            .from(eventCarpools)
            .innerJoin(events, eq(eventCarpools.eventId, events.id))
            .where(
              and(
                eq(eventCarpools.id, carpoolId),
                eq(eventCarpools.eventId, eventId),
                eq(events.teamId, teamId)
              )
            )
            .get(),
      db
        .select()
        .from(carpoolLiveLocations)
        .where(eq(carpoolLiveLocations.id, rowId))
        .get(),
    ]);

    if (!carpoolCheck) {
      return c.json({ success: false, error: "対象の配車枠が見つかりません" }, 404);
    }

    // 他メンバーが現在アクティブ発信中（60秒以内）の号車に対する無関係メンバーからの乗っ取り更新を防止
    const realNow = Date.now();
    if (
      !isTestConvoy &&
      existingRow?.isSharing &&
      realNow - existingRow.updatedAt <= 60_000 &&
      existingRow.senderUserId &&
      !access.candidateUserIds.includes(existingRow.senderUserId) &&
      !access.canManagePlayersForTeam(teamId)
    ) {
      const callerMemberId = access.teamRoles.get(teamId)?.memberId || "";
      let isAssignedToCar =
        Boolean(callerMemberId) && carpoolCheck.driverId === callerMemberId;

      if (!isAssignedToCar && callerMemberId) {
        const [riders, familyLinks] = await Promise.all([
          db
            .select({
              memberId: eventCarpoolRiders.memberId,
              playerId: eventCarpoolRiders.playerId,
            })
            .from(eventCarpoolRiders)
            .where(eq(eventCarpoolRiders.carpoolId, carpoolId))
            .all(),
          db
            .select({ childId: parentChildRelations.childId })
            .from(parentChildRelations)
            .where(
              and(
                eq(parentChildRelations.teamId, teamId),
                eq(parentChildRelations.parentId, callerMemberId)
              )
            )
            .all()
            .catch(() => [] as Array<{ childId: string }>),
        ]);
        const childIds = new Set(familyLinks.map((f) => f.childId));
        isAssignedToCar = riders.some(
          (r) =>
            r.memberId === callerMemberId ||
            Boolean(r.playerId && childIds.has(r.playerId))
        );
      }

      if (!isAssignedToCar) {
        return c.json(
          {
            success: false,
            error: "この号車は現在ほかの乗車メンバーが位置共有中です",
          },
          409
        );
      }
    }

    const now = Math.max(realNow, (existingRow?.updatedAt ?? 0) + 1);
    const effectiveSharing = Boolean(body.isSharing) && status !== "arrived";
    const shouldWipeCoords =
      Boolean(body.clearLocation) || (!effectiveSharing && status !== "arrived");

    const incomingLat = clampFiniteNumber(body.latitude, -90, 90);
    const incomingLng = clampFiniteNumber(body.longitude, -180, 180);

    const nextLat = shouldWipeCoords
      ? null
      : incomingLat ?? existingRow?.latitude ?? null;
    const nextLng = shouldWipeCoords
      ? null
      : incomingLng ?? existingRow?.longitude ?? null;
    const nextHeading = shouldWipeCoords
      ? null
      : clampFiniteNumber(body.heading, 0, 360) ?? existingRow?.heading ?? null;
    const nextSpeed = shouldWipeCoords
      ? null
      : clampFiniteNumber(body.speedKmh, 0, 300) ?? existingRow?.speedKmh ?? null;
    const nextAccuracy = shouldWipeCoords
      ? null
      : clampFiniteNumber(body.accuracyM, 0, 10000) ??
        existingRow?.accuracyM ??
        null;

    const senderName =
      (access.primaryUserName || body.userName || "").trim().slice(0, 40) ||
      existingRow?.senderName ||
      null;
    const senderUserId =
      access.primaryUserId.slice(0, 80) || existingRow?.senderUserId || null;

    await Promise.all([
      db
        .insert(carpoolLiveLocations)
        .values({
          id: rowId,
          teamId,
          eventId,
          carpoolId,
          direction,
          isSharing: effectiveSharing,
          status,
          latitude: nextLat,
          longitude: nextLng,
          heading: nextHeading,
          speedKmh: nextSpeed,
          accuracyM: nextAccuracy,
          senderUserId,
          senderName,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: carpoolLiveLocations.id,
          set: {
            isSharing: effectiveSharing,
            status,
            latitude: nextLat,
            longitude: nextLng,
            heading: nextHeading,
            speedKmh: nextSpeed,
            accuracyM: nextAccuracy,
            senderUserId,
            senderName,
            updatedAt: now,
          },
        }),
      // 6時間超の失効済み位置レコードをDB物理削除して座標残存を防止
      db
        .delete(carpoolLiveLocations)
        .where(lt(carpoolLiveLocations.updatedAt, realNow - LIVE_LOCATION_TTL_MS))
        .catch(() => null),
    ]);

    const savedState: ConvoyVehicleLiveState = {
      carpoolId,
      direction,
      isSharing: effectiveSharing,
      status,
      latitude: nextLat,
      longitude: nextLng,
      heading: effectiveSharing ? nextHeading : null,
      speedKmh: effectiveSharing ? nextSpeed : null,
      accuracyM: nextAccuracy,
      senderName,
      updatedAt: now,
    };

    return c.json({
      success: true,
      state: savedState,
      serverTime: now,
    });
  } catch (error) {
    console.error("[PUT /api/liff/carpool-convoy/location] Error:", error);
    return c.json(
      { success: false, error: "位置情報の更新に失敗しました" },
      500
    );
  }
});

/**
 * GET /api/liff/carpool-convoy/maps-key
 * クラブ共通 Google Maps JavaScript API キー設定状態の取得
 */
liffCarpoolConvoyRouter.get("/maps-key", async (c) => {
  try {
    const teamId = (c.req.query("teamId") || "").trim();
    const rawUserName = (c.req.query("userName") || "").trim();
    const envKey = resolveEnvGoogleMapsKey(c.env);

    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        canManageMapsKey: true,
        googleMapsKeySource: "none" as const,
        googleMapsApiKey: null,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId)) {
      return c.json(
        {
          success: false,
          error: "このチームへのアクセス権限がありません",
          isForbidden: true,
        },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const [teamRow, allMembers] = await Promise.all([
      db
        .select({
          id: teams.id,
          organizationId: teams.organizationId,
          createdBy: teams.createdBy,
          orgGoogleMapsApiKey: organizations.googleMapsApiKey,
        })
        .from(teams)
        .leftJoin(organizations, eq(teams.organizationId, organizations.id))
        .where(eq(teams.id, teamId))
        .get(),
      db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)).all(),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "チームが見つかりません" }, 404);
    }

    const { allowed: legacyMapsKeyAllowed } = await resolveMapsKeyAccess({
      db,
      access,
      teamRow: {
        id: teamRow.id,
        organizationId: teamRow.organizationId,
        createdBy: teamRow.createdBy,
      },
      allMembers,
      expandedIds: access.candidateUserIds,
      rawUserName: access.primaryUserName || rawUserName,
      sessionUser: access.sessionUser,
    });
    const canManageMapsKey =
      access.canManageTeamId(teamId) ||
      access.canManageOpsForTeam(teamId) ||
      legacyMapsKeyAllowed;

    const orgKey = (teamRow.orgGoogleMapsApiKey || "").trim() || null;
    const source: "env" | "org" | "none" = envKey
      ? "env"
      : orgKey
      ? "org"
      : "none";

    return c.json({
      success: true,
      isDemo: false,
      canManageMapsKey,
      googleMapsKeySource: source,
      // 環境変数キーは露出させず、クラブ設定キーのみ権限保持者に返却
      googleMapsApiKey:
        canManageMapsKey && source === "org" ? orgKey : null,
    });
  } catch (error) {
    console.error("[GET /api/liff/carpool-convoy/maps-key] Error:", error);
    return c.json(
      { success: false, error: "Google Maps設定の取得に失敗しました" },
      500
    );
  }
});

/**
 * PUT /api/liff/carpool-convoy/maps-key
 * クラブ共通 Google Maps JavaScript API キーの保存・解除（IT管理者・監督・運用規定権限）
 */
liffCarpoolConvoyRouter.put("/maps-key", async (c) => {
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      apiKey?: string;
      userId?: string | null;
      userName?: string | null;
    };
    const teamId = (body.teamId || "").trim();
    const cleanedKey = (body.apiKey || "").trim();
    const rawUserName = (body.userName || "").trim();

    if (!teamId || teamId === "demo-team") {
      return c.json(
        { success: false, error: "デモチームではAPIキーを保存できません" },
        400
      );
    }

    if (cleanedKey && !/^AIza[0-9A-Za-z_-]{25,70}$/.test(cleanedKey)) {
      return c.json(
        {
          success: false,
          error:
            "Google Maps APIキーの形式が正しくありません（「AIza」から始まるキーを入力してください）",
        },
        400
      );
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated) {
      return c.json({ success: false, error: "認証が必要です" }, 401);
    }

    const db = drizzle(c.env.DB);

    const [teamRow, allMembers] = await Promise.all([
      db
        .select({
          id: teams.id,
          organizationId: teams.organizationId,
          createdBy: teams.createdBy,
        })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)).all(),
    ]);

    if (!teamRow || !teamRow.organizationId) {
      return c.json({ success: false, error: "チーム組織が見つかりません" }, 404);
    }

    const { allowed: legacyAllowed } = await resolveMapsKeyAccess({
      db,
      access,
      teamRow,
      allMembers,
      expandedIds: access.candidateUserIds,
      rawUserName: access.primaryUserName || rawUserName,
      sessionUser: access.sessionUser,
    });
    const allowed =
      access.canManageTeamId(teamId) ||
      access.canManageOpsForTeam(teamId) ||
      legacyAllowed;

    if (!allowed) {
      return c.json(
        {
          success: false,
          error: "APIキーの設定には管理者または運用・規定の編集権限が必要です",
        },
        403
      );
    }

    await db
      .update(organizations)
      .set({ googleMapsApiKey: cleanedKey || null })
      .where(eq(organizations.id, teamRow.organizationId));

    const envKey = resolveEnvGoogleMapsKey(c.env);
    return c.json({
      success: true,
      googleMapsApiKey: envKey || cleanedKey || null,
      googleMapsKeySource: envKey ? "env" : cleanedKey ? "org" : "none",
    });
  } catch (error) {
    console.error("[PUT /api/liff/carpool-convoy/maps-key] Error:", error);
    return c.json(
      { success: false, error: "APIキーの保存に失敗しました" },
      500
    );
  }
});

const ROUTE_GEOMETRY_CACHE_ORIGIN =
  "https://route-geometry-cache.iscorecloud.internal";
const ROUTE_GEOMETRY_UPSTREAM_TIMEOUT_MS = 4500;
const ROUTE_GEOMETRY_MAX_SPAN_METERS = 2_500_000;
const ROUTE_GEOMETRY_USER_AGENT =
  "iScoreCloud-CarpoolConvoy/1.0 (+https://iscorecloud.com)";

function getRouteGeometryEdgeCache(): Cache | null {
  try {
    if (typeof caches === "undefined") return null;
    const storage = caches as CacheStorage & { readonly default?: Cache };
    return storage.default ?? null;
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = ROUTE_GEOMETRY_UPSTREAM_TIMEOUT_MS
): Promise<{ ok: boolean; status: number; data: unknown | null }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = (await res.json()) as unknown;
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * GET /api/liff/carpool-convoy/route-geometry
 * 経由地・出発地・目的地を結ぶ道路沿いポリライン（Valhalla優先 + 役割別スナップ + ループ自動修復 ➔ OSRMフォールバック、Edge Cache 24h）を返す
 */
liffCarpoolConvoyRouter.get("/route-geometry", async (c) => {
  try {
    const teamId = (c.req.query("teamId") || "").trim();
    if (!teamId) {
      return c.json({ success: false, error: "teamId が必要です" }, 400);
    }

    if (teamId !== "demo-team") {
      await ensureAllSchemasOnce(c.env.DB);
      const access = await resolveCallerTeamAccess(c);
      if (!access.canAccessTeam(teamId)) {
        return c.json(
          {
            success: false,
            error: "このチームへのアクセス権限がありません",
            isForbidden: true,
          },
          403
        );
      }
    }

    const parsedPoints = parsePointsQueryParam(c.req.query("points"));
    if (!parsedPoints) {
      return c.json(
        { success: false, error: "points パラメータが不正です" },
        400
      );
    }

    const avoidTolls =
      c.req.query("avoidTolls") === "1" ||
      c.req.query("avoidTolls") === "true";

    const parsedRoles = parseRolesQueryParam(
      c.req.query("roles"),
      parsedPoints.length
    );
    const lastParsedIdx = parsedPoints.length - 1;
    const anchors: RouteAnchorPoint[] = parsedPoints.map((pt, idx) => ({
      lat: pt.lat,
      lng: pt.lng,
      role: parsedRoles
        ? parsedRoles[idx]
        : idx === 0 || idx === lastParsedIdx
        ? "endpoint"
        : "via",
    }));

    const deduped = deduplicateAdjacentPoints(anchors, 15);
    if (deduped.length < 2) {
      c.header("Cache-Control", "no-store");
      return c.json({
        success: true,
        cached: false,
        route: {
          path: parsedPoints,
          distanceMeters: 0,
          durationSeconds: 0,
          legs: [],
          source: "straight" as const,
        },
      });
    }

    let totalSpanMeters = 0;
    for (let i = 1; i < deduped.length; i++) {
      totalSpanMeters += haversineMeters(deduped[i - 1], deduped[i]);
    }
    if (totalSpanMeters > ROUTE_GEOMETRY_MAX_SPAN_METERS) {
      c.header("Cache-Control", "no-store");
      return c.json({
        success: true,
        cached: false,
        route: buildStraightFallbackRoute(deduped),
      });
    }

    const routeKey = normalizeRouteAnchorsCacheKey(deduped);
    const edgeCache = getRouteGeometryEdgeCache();
    const cacheReq = edgeCache
      ? new Request(
          `${ROUTE_GEOMETRY_CACHE_ORIGIN}/v3/driving/${
            avoidTolls ? "notoll" : "std"
          }/${encodeURIComponent(routeKey)}`,
          { method: "GET" }
        )
      : null;

    if (edgeCache && cacheReq) {
      try {
        const hit = await edgeCache.match(cacheReq);
        if (hit) {
          const cachedPayload = (await hit.json()) as {
            route?: RoadRouteGeometryResult;
          };
          if (
            cachedPayload?.route &&
            Array.isArray(cachedPayload.route.path) &&
            cachedPayload.route.path.length >= 2 &&
            cachedPayload.route.source !== "straight"
          ) {
            c.header("Cache-Control", "private, max-age=3600");
            return c.json({
              success: true,
              cached: true,
              route: cachedPayload.route,
            });
          }
        }
      } catch {
        // Edge Cache 読み取り失敗時は上流取得へフォールバック
      }
    }

    const intermediateHighwayIndices: number[] = [];
    for (let i = 1; i < deduped.length - 1; i++) {
      if (isHighwayFacilityRole(deduped[i].role)) {
        intermediateHighwayIndices.push(i);
      }
    }

    let resolvedRoute: RoadRouteGeometryResult | null = null;

    // 1. Primary: Japan-tuned OSM Valhalla Routing API (with role-aware snap filter & radius)
    const valhallaHeaders = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": ROUTE_GEOMETRY_USER_AGENT,
    };

    const fetchValhallaRoute = async (
      pts: RouteAnchorPoint[],
      useSnapFilter: boolean,
      timeoutMs: number
    ): Promise<{
      route: Omit<RoadRouteGeometryResult, "source"> | null;
      status: number;
    }> => {
      const res = await fetchJsonWithTimeout(
        "https://valhalla1.openstreetmap.de/route",
        {
          method: "POST",
          headers: valhallaHeaders,
          body: JSON.stringify(
            buildValhallaRouteRequestBody(pts, {
              avoidTolls,
              useSnapFilter,
            })
          ),
        },
        timeoutMs
      );
      return {
        route: res.ok ? parseValhallaRouteResponse(res.data) : null,
        status: res.status,
      };
    };

    const valhallaPass1 = await fetchValhallaRoute(deduped, true, 4000);
    if (valhallaPass1.route) {
      resolvedRoute = { ...valhallaPass1.route, source: "valhalla" };
    } else if (valhallaPass1.status >= 400 && valhallaPass1.status < 500) {
      // 2. Relaxed-snap retry when Pass 1 returned 4xx (e.g., strict filter missed highway/SA link)
      const valhallaPass2 = await fetchValhallaRoute(deduped, false, 3500);
      if (valhallaPass2.route) {
        resolvedRoute = { ...valhallaPass2.route, source: "valhalla" };
      }
    }

    // Highway Snap-Loop Anomaly Repair (Valhalla)
    if (resolvedRoute && intermediateHighwayIndices.length > 0) {
      const valhallaAnomaly = detectHighwayWaypointAnomalies(
        resolvedRoute.path,
        deduped
      );
      if (valhallaAnomaly.hasAnomaly) {
        const omitSet = new Set(
          valhallaAnomaly.flaggedAnchorIndices.length > 0
            ? valhallaAnomaly.flaggedAnchorIndices
            : intermediateHighwayIndices
        );
        const relaxedPoints = deduped.filter((_, idx) => !omitSet.has(idx));
        const omittedAnchors = deduped.filter((_, idx) => omitSet.has(idx));
        if (relaxedPoints.length >= 2 && omittedAnchors.length > 0) {
          const relaxedValhalla = await fetchValhallaRoute(
            relaxedPoints,
            true,
            3500
          );
          if (
            relaxedValhalla.route &&
            isRelaxedRouteCleanerForWaypoints({
              originalRoute: resolvedRoute,
              relaxedRoute: relaxedValhalla.route,
              omittedAnchors,
              allAnchors: deduped,
              originalHadAnomaly: true,
            })
          ) {
            resolvedRoute = { ...relaxedValhalla.route, source: "valhalla" };
          }
        }
      }
    }

    // 3. Secondary fallback: Hardened OSRM (continue_straight=true, alternatives=true, highway bearings)
    if (!resolvedRoute) {
      const osrmHeaders = {
        Accept: "application/json",
        "User-Agent": ROUTE_GEOMETRY_USER_AGENT,
      };
      const fetchOsrmRoute = async (
        pts: RouteAnchorPoint[],
        withBearings: boolean
      ): Promise<Omit<RoadRouteGeometryResult, "source"> | null> => {
        const bearingsParam = withBearings ? buildOsrmBearingsParam(pts) : null;
        const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${buildOsrmCoordinatesPath(
          pts
        )}?overview=full&geometries=polyline&steps=false&alternatives=true&continue_straight=true${
          bearingsParam ? `&bearings=${encodeURIComponent(bearingsParam)}` : ""
        }`;
        const osrmRes = await fetchJsonWithTimeout(
          osrmUrl,
          { method: "GET", headers: osrmHeaders },
          4000
        );
        return osrmRes.ok ? parseOsrmRouteResponse(osrmRes.data) : null;
      };

      const initialBearings = buildOsrmBearingsParam(deduped);
      let osrmRoute = await fetchOsrmRoute(deduped, Boolean(initialBearings));
      if (!osrmRoute && initialBearings) {
        osrmRoute = await fetchOsrmRoute(deduped, false);
      }

      if (osrmRoute && intermediateHighwayIndices.length > 0) {
        const osrmAnomaly = detectHighwayWaypointAnomalies(
          osrmRoute.path,
          deduped
        );
        if (osrmAnomaly.hasAnomaly) {
          const omitSet = new Set(
            osrmAnomaly.flaggedAnchorIndices.length > 0
              ? osrmAnomaly.flaggedAnchorIndices
              : intermediateHighwayIndices
          );
          const relaxedPoints = deduped.filter((_, idx) => !omitSet.has(idx));
          const omittedAnchors = deduped.filter((_, idx) => omitSet.has(idx));
          if (relaxedPoints.length >= 2 && omittedAnchors.length > 0) {
            const relaxedOsrm = await fetchOsrmRoute(relaxedPoints, true);
            if (
              relaxedOsrm &&
              isRelaxedRouteCleanerForWaypoints({
                originalRoute: osrmRoute,
                relaxedRoute: relaxedOsrm,
                omittedAnchors,
                allAnchors: deduped,
                originalHadAnomaly: true,
              })
            ) {
              osrmRoute = relaxedOsrm;
            }
          }
        }
      }

      if (osrmRoute) {
        resolvedRoute = { ...osrmRoute, source: "osrm" };
      }
    }

    if (resolvedRoute) {
      if (edgeCache && cacheReq) {
        const cacheResp = new Response(
          JSON.stringify({ route: resolvedRoute }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "public, max-age=86400",
            },
          }
        );
        const putPromise = edgeCache.put(cacheReq, cacheResp).catch(() => {});
        try {
          c.executionCtx.waitUntil(putPromise);
        } catch {
          // テスト環境等で ExecutionContext が存在しない場合は非同期無視
        }
      }

      c.header("Cache-Control", "private, max-age=3600");
      return c.json({
        success: true,
        cached: false,
        route: resolvedRoute,
      });
    }

    // 上流タイムアウト・障害時は Edge Cache に残さず直線フォールバックを返す
    c.header("Cache-Control", "no-store");
    return c.json({
      success: true,
      cached: false,
      route: buildStraightFallbackRoute(deduped),
    });
  } catch (error) {
    console.error("[GET /api/liff/carpool-convoy/route-geometry] Error:", error);
    return c.json(
      { success: false, error: "道路ルートの取得に失敗しました" },
      500
    );
  }
});

export default liffCarpoolConvoyRouter;

