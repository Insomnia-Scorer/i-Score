// filepath: src/api/liff/carpool-simple.ts
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import {
  inferEquipmentSetCategoryFromName,
  parseEquipmentSetsJson,
  sanitizeEquipmentSetsForSave,
  type EquipmentSetCategory,
  type EquipmentSetItem,
  type PreviousCarpoolEquipmentEntry,
} from "@/lib/liff/equipment-sets-schema";
import {
  isCustomCarpoolEquipmentId,
  normalizeCustomEquipmentKey,
  parseCustomCarpoolEquipmentsJson,
  sanitizeCustomCarpoolEquipmentsForSave,
  serializeCustomCarpoolEquipments,
  updateCustomCarpoolEquipmentStatus,
  type CarpoolEquipmentStatus,
  type CustomCarpoolEquipmentInput,
  type CustomCarpoolEquipmentItem,
} from "@/lib/liff/carpool-custom-equipments";
import {
  comparePlayersByConditionAndUniform,
  getTodayJstDateKey,
  resolveEffectivePlayerConditionOnDate,
} from "@/lib/liff/player-condition";
import {
  createEmptyCarpoolRouteConfig,
  parseCarpoolRouteConfig,
  sanitizeCarpoolRouteConfig,
  serializeCarpoolRouteConfig,
  type CarpoolRouteConfig,
} from "@/lib/liff/carpool-route";
import { parseMatchDayOpsJson } from "@/lib/liff/match-day-ops";
import { buildParentToChildrenMap } from "@/lib/liff/group-attendance";
import { loadTeamPlayerConditionPeriodsMap } from "@/lib/player-roster-cleanup";
import { resolveCallerTeamAccess } from "@/lib/team-access";
import { buildTeamSubqueryTenantWhere } from "@/lib/tenant-scope";
import type { WorkerEnv } from "@/types/api";

const liffCarpoolSimpleRouter = new Hono<{ Bindings: WorkerEnv }>();

const {
  teams,
  teamMembers,
  players,
  parentChildRelations,
  events,
  matches,
  attendances,
  venues,
  memberCars,
  eventCarpools,
  eventCarpoolRiders,
  eventCarpoolSettings,
  teamEquipments,
  eventEquipments,
} = schema;

export interface SimpleCarpoolEventOption {
  id: string;
  title: string;
  dateKey: string;
  dateLabel: string;
  timeLabel: string;
  location: string;
  notes: string;
  carCount: number;
}

export interface SimpleCarpoolDriverCandidate {
  memberId: string;
  name: string;
  roleLabel: string;
  hasCarOffer: boolean;
  offeredCarId: string | null;
  attendanceStatus: string | null;
  cars: Array<{
    carId: string;
    name: string;
    color: string | null;
    numberPlate: string | null;
    capacity: number;
    isCargo: boolean;
    isBus?: boolean;
  }>;
}

export interface SimpleCarpoolSharedCarItem {
  carId: string;
  name: string;
  color: string | null;
  numberPlate: string | null;
  capacity: number;
  isCargo: boolean;
  isBus: boolean;
}

export interface SimpleCarpoolPlayerCandidate {
  playerId: string;
  name: string;
  uniformNumber: string;
  attendanceStatus: string | null;
  isAttending: boolean;
}

export interface SimpleCarpoolEquipmentOption {
  id: string;
  name: string;
  description: string | null;
  isHeavy: boolean;
  quantity: number;
  defaultCarId?: string | null;
  defaultMemberId?: string | null;
}

export interface SimpleCarpoolPreviousEquipmentSnapshot {
  eventId: string;
  eventTitle: string;
  dateLabel: string;
  cars: PreviousCarpoolEquipmentEntry[];
}

export interface SimpleCarpoolExistingCar {
  id: string;
  driverMemberId: string;
  driverName: string;
  carId: string | null;
  carName: string;
  plate: string;
  capacity: number;
  isCargo: boolean;
  isBus?: boolean;
  riders: Array<{
    type: "player" | "adult";
    id: string;
    name: string;
  }>;
  hasReturnDiff?: boolean;
  returnRiders?: Array<{
    type: "player" | "adult";
    id: string;
    name: string;
  }>;
  equipmentIds?: string[];
  customEquipments?: CustomCarpoolEquipmentItem[];
}

export interface SimpleCarpoolVenueOption {
  id: string;
  name: string;
}

export interface SimpleCarpoolContextResponse {
  success: boolean;
  isDemo: boolean;
  selectedEventId: string | null;
  events: SimpleCarpoolEventOption[];
  drivers: SimpleCarpoolDriverCandidate[];
  sharedCars?: SimpleCarpoolSharedCarItem[];
  players: SimpleCarpoolPlayerCandidate[];
  teamEquipments?: SimpleCarpoolEquipmentOption[];
  equipmentSets?: EquipmentSetItem[];
  previousEquipmentSnapshot?: SimpleCarpoolPreviousEquipmentSnapshot | null;
  venues: SimpleCarpoolVenueOption[];
  homeGround: string;
  routeConfig: CarpoolRouteConfig;
  hasSavedRouteConfig: boolean;
  suggestedDepartureLocation: string;
  existingCars: SimpleCarpoolExistingCar[];
}

export interface SimpleCarpoolSavePayload {
  teamId: string;
  eventId: string; // 既存 events.id または "__new__"
  newEvent?: {
    title: string;
    date: string; // YYYY-MM-DD
    gatherTime: string; // HH:MM
    destination: string;
    notes?: string;
  };
  eventPatch?: {
    destination?: string;
    notes?: string;
  };
  routeConfig?: Partial<CarpoolRouteConfig>;
  cars: Array<{
    id?: string;
    driverMemberId: string; // tm_... または "__custom__"
    customDriverName?: string;
    carId?: string | null;
    customCarName?: string;
    plate?: string;
    capacity: number;
    isCargo: boolean;
    isBus?: boolean;
    riders: Array<{
      type: "player" | "adult";
      id: string;
    }>;
    hasReturnDiff?: boolean;
    returnRiders?: Array<{
      type: "player" | "adult";
      id: string;
    }> | null;
    equipmentIds?: string[];
    customEquipments?: CustomCarpoolEquipmentInput[];
  }>;
}

function toJstDateParts(d: Date): {
  dateKey: string;
  dateLabel: string;
  timeLabel: string;
} {
  const jst = new Date(d.getTime() + 9 * 3600_000);
  const yyyy = jst.getUTCFullYear();
  const mm = String(jst.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(jst.getUTCDate()).padStart(2, "0");
  const hh = String(jst.getUTCHours()).padStart(2, "0");
  const min = String(jst.getUTCMinutes()).padStart(2, "0");
  const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
  const wd = weekdays[jst.getUTCDay()] || "";
  return {
    dateKey: `${yyyy}-${mm}-${dd}`,
    dateLabel: `${Number(mm)}/${Number(dd)}(${wd})`,
    timeLabel: `${hh}:${min}`,
  };
}

function parseJstDateTimeToDate(dateStr: string, timeStr: string): Date {
  const mDate = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const mTime = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/);
  const nowJst = new Date(Date.now() + 9 * 3600_000);
  const year = mDate ? Number(mDate[1]) : nowJst.getUTCFullYear();
  const month = mDate ? Number(mDate[2]) - 1 : nowJst.getUTCMonth();
  const day = mDate ? Number(mDate[3]) : nowJst.getUTCDate();
  const hour = mTime ? Math.min(23, Math.max(0, Number(mTime[1]))) : 8;
  const minute = mTime ? Math.min(59, Math.max(0, Number(mTime[2]))) : 0;

  const utcMs = Date.UTC(year, month, day, hour, minute, 0) - 9 * 3600_000;
  return new Date(utcMs);
}

function normalizeNameKey(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(/[\s\u3000]+/g, "").trim().toLowerCase();
}

function parseStoredReturnRiders(
  rawJson: string | null | undefined,
  playerMap: ReadonlyMap<string, string>,
  memberMap: ReadonlyMap<string, string>
): {
  hasReturnDiff: boolean;
  returnRiders: Array<{ type: "player" | "adult"; id: string; name: string }>;
} {
  if (!rawJson || !rawJson.trim()) {
    return { hasReturnDiff: false, returnRiders: [] };
  }
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) {
      return { hasReturnDiff: false, returnRiders: [] };
    }
    const list: Array<{ type: "player" | "adult"; id: string; name: string }> =
      [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const id = typeof obj.id === "string" ? obj.id.trim() : "";
      if (!id) continue;
      if (obj.type === "player" && playerMap.has(id)) {
        list.push({
          type: "player",
          id,
          name: playerMap.get(id) || "選手",
        });
      } else if (obj.type === "adult" && memberMap.has(id)) {
        list.push({
          type: "adult",
          id,
          name: memberMap.get(id) || "保護者",
        });
      }
    }
    return { hasReturnDiff: true, returnRiders: list };
  } catch {
    return { hasReturnDiff: false, returnRiders: [] };
  }
}

const ATTENDING_STATUS_SET = new Set([
  "present",
  "late",
  "partial",
  "duty",
  "help",
  "setup",
  "game",
]);

function buildDemoContext(): SimpleCarpoolContextResponse {
  return {
    success: true,
    isDemo: true,
    selectedEventId: "demo-event-carpool",
    homeGround: "桜本小学校 正門前",
    hasSavedRouteConfig: true,
    suggestedDepartureLocation: "桜本小学校 正門前",
    routeConfig: {
      ...createEmptyCarpoolRouteConfig(),
      departureLocation: "桜本小学校 正門前",
      gatherTimeText: "07:45 集合 / 08:00 出発",
    },
    events: [
      {
        id: "demo-event-carpool",
        title: "練習試合 遠征",
        dateKey: "2026-08-30",
        dateLabel: "8/30(日)",
        timeLabel: "07:45",
        location: "多摩川緑地野球場 第1駐車場",
        notes: "道具車はボールケース・テントを積載",
        carCount: 3,
      },
    ],
    drivers: [
      {
        memberId: "demo-m-1",
        name: "鈴木 パパ",
        roleLabel: "保護者",
        hasCarOffer: true,
        offeredCarId: "demo-car-1",
        attendanceStatus: "present",
        cars: [
          {
            carId: "demo-car-1",
            name: "セレナ",
            color: "白",
            numberPlate: "・12-34",
            capacity: 6,
            isCargo: false,
          },
        ],
      },
      {
        memberId: "demo-m-2",
        name: "田中 パパ",
        roleLabel: "コーチ",
        hasCarOffer: true,
        offeredCarId: "demo-car-2",
        attendanceStatus: "present",
        cars: [
          {
            carId: "demo-car-2",
            name: "アルファード",
            color: "黒",
            numberPlate: "・・88",
            capacity: 5,
            isCargo: false,
          },
        ],
      },
      {
        memberId: "demo-m-3",
        name: "山下 監督",
        roleLabel: "指導者",
        hasCarOffer: true,
        offeredCarId: "demo-car-3",
        attendanceStatus: "present",
        cars: [
          {
            carId: "demo-car-3",
            name: "ハイエース",
            color: "銀",
            numberPlate: "・56-78",
            capacity: 3,
            isCargo: true,
          },
        ],
      },
      {
        memberId: "demo-m-4",
        name: "佐藤 ママ",
        roleLabel: "保護者",
        hasCarOffer: false,
        offeredCarId: null,
        attendanceStatus: "present",
        cars: [],
      },
    ],
    sharedCars: [
      {
        carId: "demo-bus-1",
        name: "チーム マイクロバス 1号",
        color: "ホワイト×ネイビー",
        numberPlate: "・・29",
        capacity: 24,
        isCargo: false,
        isBus: true,
      },
      {
        carId: "demo-car-cargo-shared",
        name: "チーム道具車（ハイエース）",
        color: "シルバー",
        numberPlate: "・・55",
        capacity: 2,
        isCargo: true,
        isBus: false,
      },
    ],
    players: [
      { playerId: "demo-p-1", name: "鈴木 翔太", uniformNumber: "1", attendanceStatus: "present", isAttending: true },
      { playerId: "demo-p-2", name: "佐藤 蓮", uniformNumber: "2", attendanceStatus: "present", isAttending: true },
      { playerId: "demo-p-3", name: "高橋 陸", uniformNumber: "6", attendanceStatus: "present", isAttending: true },
      { playerId: "demo-p-4", name: "田中 颯太", uniformNumber: "10", attendanceStatus: "present", isAttending: true },
      { playerId: "demo-p-5", name: "伊藤 悠斗", uniformNumber: "8", attendanceStatus: "present", isAttending: true },
    ],
    teamEquipments: [
      {
        id: "demo-eq-1",
        name: "キャッチャー防具一式",
        description: "ヘルメット・レガース含む",
        isHeavy: true,
        quantity: 2,
        defaultCarId: "demo-car-3",
        defaultMemberId: "demo-m-3",
      },
      {
        id: "demo-eq-2",
        name: "ボールケース・バットケース",
        description: "試合球・練習球",
        isHeavy: true,
        quantity: 1,
        defaultCarId: "demo-car-3",
        defaultMemberId: null,
      },
      {
        id: "demo-eq-3",
        name: "ベンチ用タープテント",
        description: "熱中症対策用",
        isHeavy: true,
        quantity: 1,
        defaultCarId: null,
        defaultMemberId: null,
      },
      {
        id: "demo-eq-4",
        name: "救急バッグ・アイシング",
        description: "コールドスプレー確認",
        isHeavy: false,
        quantity: 1,
        defaultCarId: null,
        defaultMemberId: "demo-m-1",
      },
      {
        id: "demo-eq-5",
        name: "BSOインジケーター・携帯得点盤",
        description: "OP戦・練習試合用",
        isHeavy: false,
        quantity: 1,
        defaultCarId: null,
        defaultMemberId: null,
      },
    ],
    equipmentSets: [
      {
        id: "demo-set-official",
        name: "公式戦セット",
        category: "official",
        description: "大会・トーナメント戦用の道具一式",
        equipmentIds: ["demo-eq-1", "demo-eq-2", "demo-eq-4"],
      },
      {
        id: "demo-set-op",
        name: "OP戦セット",
        category: "practice_match",
        description: "練習試合・交流戦用の道具＋得点盤セット",
        equipmentIds: ["demo-eq-1", "demo-eq-2", "demo-eq-4", "demo-eq-5"],
      },
      {
        id: "demo-set-summer",
        name: "遠征・夏場セット",
        category: "expedition",
        description: "タープテント・アイシングセット",
        equipmentIds: ["demo-eq-3", "demo-eq-4"],
      },
    ],
    previousEquipmentSnapshot: {
      eventId: "demo-prev-ev",
      eventTitle: "先週のOP戦 遠征",
      dateLabel: "8/23(日)",
      cars: [
        {
          carId: "demo-car-3",
          driverMemberId: "demo-m-3",
          isCargo: true,
          equipmentIds: ["demo-eq-1", "demo-eq-2", "demo-eq-3"],
        },
        {
          carId: "demo-car-1",
          driverMemberId: "demo-m-1",
          isCargo: false,
          equipmentIds: ["demo-eq-4", "demo-eq-5"],
        },
      ],
    },
    venues: [
      { id: "demo-v-1", name: "〇〇市民球場 第1駐車場" },
    ],
    existingCars: [
      {
        id: "demo-cp-1",
        driverMemberId: "demo-m-1",
        driverName: "鈴木 パパ",
        carId: "demo-car-1",
        carName: "セレナ",
        plate: "・12-34",
        capacity: 6,
        isCargo: false,
        riders: [
          { type: "player", id: "demo-p-1", name: "鈴木 翔太" },
          { type: "player", id: "demo-p-2", name: "佐藤 蓮" },
          { type: "adult", id: "demo-m-4", name: "佐藤 ママ" },
        ],
        hasReturnDiff: false,
        returnRiders: [],
        equipmentIds: ["demo-eq-4"],
        customEquipments: [
          {
            id: "custom_eq_demo_1",
            name: "氷・クーラーボックス",
            quantity: 1,
            status: "pending",
          },
        ],
      },
      {
        id: "demo-cp-3",
        driverMemberId: "demo-m-3",
        driverName: "山下 監督",
        carId: "demo-car-3",
        carName: "ハイエース",
        plate: "・56-78",
        capacity: 3,
        isCargo: true,
        riders: [
          { type: "player", id: "demo-p-4", name: "田中 颯太" },
        ],
        hasReturnDiff: false,
        returnRiders: [],
        equipmentIds: ["demo-eq-1", "demo-eq-2", "demo-eq-3"],
        customEquipments: [],
      },
    ],
  };
}

/**
 * GET /api/liff/carpool-simple/context
 * 簡易配車エディタ用の予定・車出し候補・参加選手・道具マスタ・既存配車データ一括取得
 */
liffCarpoolSimpleRouter.get("/context", async (c) => {
  const teamId = (c.req.query("teamId") || "").trim();
  const requestedEventId = (c.req.query("eventId") || "").trim();

  if (!teamId || teamId === "demo-team") {
    return c.json(buildDemoContext());
  }

  try {
    await ensureAllSchemasOnce(c.env.DB);
    const db = drizzle(c.env.DB);

    const [
      teamRow,
      teamEvents,
      allMembers,
      allPlayers,
      allCars,
      allEquipments,
      allVenues,
      allRelations,
      periodsByPlayerId,
    ] = await Promise.all([
      db
        .select({
          id: teams.id,
          homeGround: teams.homeGround,
          equipmentSetsJson: teams.equipmentSetsJson,
        })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select()
        .from(events)
        .where(eq(events.teamId, teamId))
        .orderBy(desc(events.startAt))
        .limit(40)
        .all(),
      db
        .select()
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId))
        .all(),
      db.select().from(players).where(eq(players.teamId, teamId)).all(),
      db
        .select()
        .from(memberCars)
        .where(eq(memberCars.teamId, teamId))
        .all(),
      db
        .select()
        .from(teamEquipments)
        .where(eq(teamEquipments.teamId, teamId))
        .all()
        .catch(() => []),
      db
        .select({ id: venues.id, name: venues.name })
        .from(venues)
        .where(
          buildTeamSubqueryTenantWhere(
            { organizationId: venues.organizationId, teamId: venues.teamId },
            teamId
          )
        )
        .all()
        .catch(() => []),
      db
        .select({
          parentId: parentChildRelations.parentId,
          childId: parentChildRelations.childId,
        })
        .from(parentChildRelations)
        .where(eq(parentChildRelations.teamId, teamId))
        .all()
        .catch(() => []),
      loadTeamPlayerConditionPeriodsMap(c.env.DB, teamId),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "チームが見つかりません" }, 404);
    }

    const eventIds = teamEvents.map((ev) => ev.id);
    const carCountRows =
      eventIds.length > 0
        ? await db
            .select({
              eventId: eventCarpools.eventId,
              count: sql<number>`count(*)`,
            })
            .from(eventCarpools)
            .where(inArray(eventCarpools.eventId, eventIds))
            .groupBy(eventCarpools.eventId)
            .all()
        : [];

    const countByEventId = new Map<string, number>();
    for (const r of carCountRows) {
      countByEventId.set(r.eventId, Number(r.count) || 0);
    }

    // 当日0:00(JST)以降の予定を近い順に先頭へ、過去予定を新しい順に後ろへ並べる
    const jstNow = new Date(Date.now() + 9 * 3600_000);
    const jstTodayStartMs =
      Date.UTC(
        jstNow.getUTCFullYear(),
        jstNow.getUTCMonth(),
        jstNow.getUTCDate()
      ) -
      9 * 3600_000;

    const upcomingAsc = teamEvents
      .filter((ev) => new Date(ev.startAt).getTime() >= jstTodayStartMs)
      .sort(
        (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()
      );
    const pastDesc = teamEvents
      .filter((ev) => new Date(ev.startAt).getTime() < jstTodayStartMs)
      .sort(
        (a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime()
      );
    const orderedEvents = [...upcomingAsc, ...pastDesc].slice(0, 25);

    const eventOptions: SimpleCarpoolEventOption[] = orderedEvents.map((ev) => {
      const parts = toJstDateParts(new Date(ev.startAt));
      return {
        id: ev.id,
        title: ev.title,
        dateKey: parts.dateKey,
        dateLabel: parts.dateLabel,
        timeLabel: parts.timeLabel,
        location: ev.location || "",
        notes: ev.description || "",
        carCount: countByEventId.get(ev.id) || 0,
      };
    });

    let selectedEvent: (typeof orderedEvents)[number] | null = null;
    if (requestedEventId && requestedEventId !== "convoy-test") {
      selectedEvent =
        orderedEvents.find((e) => e.id === requestedEventId) ||
        teamEvents.find((e) => e.id === requestedEventId) ||
        null;
    }
    if (!selectedEvent) {
      selectedEvent =
        upcomingAsc.find((e) => (countByEventId.get(e.id) || 0) > 0) ||
        upcomingAsc[0] ||
        pastDesc.find((e) => (countByEventId.get(e.id) || 0) > 0) ||
        orderedEvents[0] ||
        null;
    }

    const targetEventDateKey = selectedEvent
      ? toJstDateParts(new Date(selectedEvent.startAt)).dateKey
      : getTodayJstDateKey();
    const todayKey = getTodayJstDateKey();

    const [
      eventAttendanceRows,
      existingCarpoolRows,
      eventEquipmentRows,
      selectedSettingsRow,
      sameDayMatches,
    ] = selectedEvent
      ? await Promise.all([
          db
            .select()
            .from(attendances)
            .where(eq(attendances.eventId, selectedEvent.id))
            .all(),
          db
            .select({
              id: eventCarpools.id,
              driverId: eventCarpools.driverId,
              driverName: teamMembers.name,
              carId: eventCarpools.carId,
              carName: memberCars.name,
              numberPlate: memberCars.numberPlate,
              capacity: eventCarpools.capacity,
              carType: eventCarpools.carType,
              returnRidersJson: eventCarpools.returnRidersJson,
              customEquipmentsJson: eventCarpools.customEquipmentsJson,
            })
            .from(eventCarpools)
            .leftJoin(teamMembers, eq(eventCarpools.driverId, teamMembers.id))
            .leftJoin(memberCars, eq(eventCarpools.carId, memberCars.id))
            .where(eq(eventCarpools.eventId, selectedEvent.id))
            .all(),
          db
            .select()
            .from(eventEquipments)
            .where(eq(eventEquipments.eventId, selectedEvent.id))
            .all()
            .catch(() => []),
          db
            .select({
              routeConfigJson: eventCarpoolSettings.routeConfigJson,
            })
            .from(eventCarpoolSettings)
            .where(eq(eventCarpoolSettings.eventId, selectedEvent.id))
            .get()
            .catch(() => null),
          db
            .select({
              matchDayOps: matches.matchDayOps,
            })
            .from(matches)
            .where(
              and(
                eq(matches.teamId, teamId),
                eq(matches.date, targetEventDateKey)
              )
            )
            .all()
            .catch(() => []),
        ])
      : [[], [], [], null, []];

    const parsedRoute = parseCarpoolRouteConfig(
      selectedSettingsRow?.routeConfigJson
    );
    let matchOpsGatherPlace = "";
    for (const sm of sameDayMatches) {
      const ops = parseMatchDayOpsJson(sm.matchDayOps);
      const gp = ops?.gatherPlace?.trim();
      if (gp) {
        matchOpsGatherPlace = gp;
        break;
      }
    }
    const suggestedDepartureLocation = (
      matchOpsGatherPlace ||
      teamRow.homeGround ||
      ""
    ).trim();

    const cpIds = existingCarpoolRows.map((cp) => cp.id);
    const existingRiderRows =
      cpIds.length > 0
        ? await db
            .select({
              carpoolId: eventCarpoolRiders.carpoolId,
              playerId: eventCarpoolRiders.playerId,
              playerName: players.name,
              memberId: eventCarpoolRiders.memberId,
              memberName: teamMembers.name,
            })
            .from(eventCarpoolRiders)
            .leftJoin(players, eq(eventCarpoolRiders.playerId, players.id))
            .leftJoin(teamMembers, eq(eventCarpoolRiders.memberId, teamMembers.id))
            .where(inArray(eventCarpoolRiders.carpoolId, cpIds))
            .all()
        : [];

    // 大人メンバー（保護者・指導者）と車両・車出し回答のマッピング
    const memberAttendanceById = new Map<
      string,
      { status: string; hasCar: boolean; carId: string | null }
    >();
    const playerAttendanceById = new Map<string, string>();
    for (const att of eventAttendanceRows) {
      if (att.memberId) {
        memberAttendanceById.set(att.memberId, {
          status: att.status || "pending",
          hasCar: Boolean(att.hasCar),
          carId: att.carId || null,
        });
      }
      if (att.playerId) {
        playerAttendanceById.set(att.playerId, att.status || "pending");
      }
    }

    const carsByOwnerId = new Map<
      string,
      SimpleCarpoolDriverCandidate["cars"]
    >();
    const sharedCars: SimpleCarpoolSharedCarItem[] = [];
    for (const car of allCars) {
      const isBus = car.carType === "bus";
      const isCargo = car.carType === "cargo";
      const carItem = {
        carId: car.id,
        name: car.name,
        color: car.color || null,
        numberPlate: car.numberPlate || null,
        capacity:
          car.capacity !== null && car.capacity !== undefined
            ? Math.max(0, Number(car.capacity))
            : isBus
            ? 20
            : 4,
        isCargo,
        isBus,
      };
      if (isBus || (!car.ownerId && !car.ownerId2)) {
        sharedCars.push(carItem);
      }
      for (const ownerId of [car.ownerId, car.ownerId2]) {
        if (!ownerId) continue;
        const list = carsByOwnerId.get(ownerId) || [];
        list.push(carItem);
        carsByOwnerId.set(ownerId, list);
      }
    }

    const onLeavePlayerIdsOnEvent = new Set<string>();
    const playersWithResolvedCondition = allPlayers
      .filter((p) => p.isActive !== false)
      .map((p) => {
        const eff = resolveEffectivePlayerConditionOnDate({
          conditionPeriods: periodsByPlayerId.get(p.id) || [],
          fallbackStatus: p.conditionStatus,
          dateKey: targetEventDateKey,
          todayKey,
        });
        if (eff.status === "on_leave") {
          onLeavePlayerIdsOnEvent.add(p.id);
        }
        return {
          ...p,
          resolvedConditionStatus: eff.status,
        };
      });

    const parentToChildIdsMap = buildParentToChildrenMap({
      players: allPlayers.map((p) => ({
        id: p.id,
        name: p.name,
        userId: p.userId,
        isActive: p.isActive,
        conditionStatus: p.conditionStatus,
        conditionPeriods: periodsByPlayerId.get(p.id) || [],
      })),
      teamMembers: allMembers,
      relations: allRelations,
    });
    const existingDriverIds = new Set(
      existingCarpoolRows
        .map((cp) => cp.driverId)
        .filter((id): id is string => Boolean(id))
    );

    const adultMembers = allMembers.filter((m) => {
      if (m.memberType === "player" || m.status === "rejected") return false;
      if (!m.name || !m.name.trim()) return false;
      const isStaff =
        m.memberType === "staff" ||
        m.role === "manager" ||
        m.role === "coach" ||
        m.role === "owner";
      if (isStaff || existingDriverIds.has(m.id)) return true;
      const att = memberAttendanceById.get(m.id);
      if (att?.hasCar) return true;
      const linkedKids = parentToChildIdsMap.get(m.id) || [];
      if (
        linkedKids.length > 0 &&
        linkedKids.every((cid) => onLeavePlayerIdsOnEvent.has(cid))
      ) {
        return false;
      }
      return true;
    });

    const drivers: SimpleCarpoolDriverCandidate[] = adultMembers
      .map((m) => {
        const att = memberAttendanceById.get(m.id);
        const ownedCars = carsByOwnerId.get(m.id) || [];
        const isStaff =
          m.memberType === "staff" ||
          m.role === "manager" ||
          m.role === "coach" ||
          m.role === "owner";
        return {
          memberId: m.id,
          name: (m.name || "").trim(),
          roleLabel: isStaff ? "指導者" : "保護者",
          hasCarOffer: Boolean(att?.hasCar),
          offeredCarId: att?.carId || null,
          attendanceStatus: att?.status || null,
          cars: ownedCars,
        };
      })
      .sort((a, b) => {
        if (a.hasCarOffer !== b.hasCarOffer) {
          return a.hasCarOffer ? -1 : 1;
        }
        const aHasCar = a.cars.length > 0;
        const bHasCar = b.cars.length > 0;
        if (aHasCar !== bHasCar) {
          return aHasCar ? -1 : 1;
        }
        return a.name.localeCompare(b.name, "ja");
      });

    // 対象イベント日時点で休部中(on_leave)の選手のみを除外して一覧を構築
    const activePlayers = playersWithResolvedCondition
      .filter((p) => p.resolvedConditionStatus !== "on_leave")
      .sort((a, b) =>
        comparePlayersByConditionAndUniform(
          {
            conditionStatus: a.resolvedConditionStatus,
            uniformNumber: a.uniformNumber,
            name: a.name,
          },
          {
            conditionStatus: b.resolvedConditionStatus,
            uniformNumber: b.uniformNumber,
            name: b.name,
          }
        )
      );

    const playerCandidates: SimpleCarpoolPlayerCandidate[] = activePlayers.map(
      (p) => {
        const st = playerAttendanceById.get(p.id) || null;
        return {
          playerId: p.id,
          name: p.name,
          uniformNumber: p.uniformNumber || "",
          attendanceStatus: st,
          isAttending: st ? ATTENDING_STATUS_SET.has(st) : false,
        };
      }
    );

    const playerNameById = new Map(allPlayers.map((p) => [p.id, p.name]));
    const memberNameById = new Map(
      allMembers.map((m) => [m.id, (m.name || "保護者").trim()])
    );

    const ridersMap = new Map<string, SimpleCarpoolExistingCar["riders"]>();
    for (const r of existingRiderRows) {
      const list = ridersMap.get(r.carpoolId) || [];
      if (r.playerId && r.playerName) {
        list.push({ type: "player", id: r.playerId, name: r.playerName });
      } else if (r.memberId && r.memberName) {
        list.push({ type: "adult", id: r.memberId, name: r.memberName });
      }
      ridersMap.set(r.carpoolId, list);
    }

    const eqIdsByCarpoolId = new Map<string, string[]>();
    for (const eqRow of eventEquipmentRows) {
      if (!eqRow.carpoolId || !eqRow.equipmentId) continue;
      const list = eqIdsByCarpoolId.get(eqRow.carpoolId) || [];
      if (!list.includes(eqRow.equipmentId)) {
        list.push(eqRow.equipmentId);
      }
      eqIdsByCarpoolId.set(eqRow.carpoolId, list);
    }

    const validCarIdsSet = new Set(allCars.map((cRow) => cRow.id));
    const validAdultMemberIdsSet = new Set(allMembers.map((m) => m.id));
    const validEquipmentIdsSet = new Set(allEquipments.map((e) => e.id));

    const formattedTeamEquipments: SimpleCarpoolEquipmentOption[] =
      allEquipments
        .map((eqItem) => ({
          id: eqItem.id,
          name: eqItem.name,
          description: eqItem.description || null,
          isHeavy: Boolean(eqItem.isHeavy),
          quantity: Math.max(1, Number(eqItem.quantity) || 1),
          defaultCarId:
            eqItem.defaultCarId && validCarIdsSet.has(eqItem.defaultCarId)
              ? eqItem.defaultCarId
              : null,
          defaultMemberId:
            eqItem.defaultMemberId &&
            validAdultMemberIdsSet.has(eqItem.defaultMemberId)
              ? eqItem.defaultMemberId
              : null,
        }))
        .sort((a, b) => {
          if (a.isHeavy !== b.isHeavy) return a.isHeavy ? -1 : 1;
          return a.name.localeCompare(b.name, "ja");
        });

    const equipmentSets = parseEquipmentSetsJson(
      teamRow.equipmentSetsJson,
      validEquipmentIdsSet
    );

    // 直近の別予定で道具割当がある配車スナップショットを1往復で取得（「前回の配車から道具を引継」用）
    let previousEquipmentSnapshot: SimpleCarpoolPreviousEquipmentSnapshot | null =
      null;
    const candidatePrevEvents = teamEvents
      .filter((ev) => ev.id !== selectedEvent?.id)
      .slice(0, 15);
    if (candidatePrevEvents.length > 0) {
      const candidatePrevEventIds = candidatePrevEvents.map((ev) => ev.id);
      const [prevEqRows, prevCarpoolRows] = await Promise.all([
        validEquipmentIdsSet.size > 0
          ? db
              .select({
                eventId: eventEquipments.eventId,
                equipmentId: eventEquipments.equipmentId,
                carpoolId: eventEquipments.carpoolId,
              })
              .from(eventEquipments)
              .where(inArray(eventEquipments.eventId, candidatePrevEventIds))
              .all()
              .catch(() => [])
          : Promise.resolve([]),
        db
          .select({
            id: eventCarpools.id,
            eventId: eventCarpools.eventId,
            carId: eventCarpools.carId,
            driverId: eventCarpools.driverId,
            carType: eventCarpools.carType,
            customEquipmentsJson: eventCarpools.customEquipmentsJson,
          })
          .from(eventCarpools)
          .where(inArray(eventCarpools.eventId, candidatePrevEventIds))
          .all()
          .catch(() => []),
      ]);

      const eqByEventAndCarpool = new Map<string, Map<string, string[]>>();
      for (const row of prevEqRows) {
        if (
          !row.carpoolId ||
          !row.equipmentId ||
          !validEquipmentIdsSet.has(row.equipmentId)
        ) {
          continue;
        }
        let cpMap = eqByEventAndCarpool.get(row.eventId);
        if (!cpMap) {
          cpMap = new Map<string, string[]>();
          eqByEventAndCarpool.set(row.eventId, cpMap);
        }
        const list = cpMap.get(row.carpoolId) || [];
        if (!list.includes(row.equipmentId)) {
          list.push(row.equipmentId);
        }
        cpMap.set(row.carpoolId, list);
      }

      const prevCarpoolsByEventId = new Map<string, typeof prevCarpoolRows>();
      const eventIdsWithCustomEq = new Set<string>();
      for (const pcp of prevCarpoolRows) {
        const list = prevCarpoolsByEventId.get(pcp.eventId) || [];
        list.push(pcp);
        prevCarpoolsByEventId.set(pcp.eventId, list);
        if (parseCustomCarpoolEquipmentsJson(pcp.customEquipmentsJson).length > 0) {
          eventIdsWithCustomEq.add(pcp.eventId);
        }
      }

      // 対象予定日以前の直近予定を優先、なければ最新の登録済み予定を採用
      const targetStartMs = selectedEvent
        ? new Date(selectedEvent.startAt).getTime()
        : Date.now();
      const sortedPrevCandidates = [...candidatePrevEvents].sort((a, b) => {
        const aBefore = new Date(a.startAt).getTime() <= targetStartMs ? 1 : 0;
        const bBefore = new Date(b.startAt).getTime() <= targetStartMs ? 1 : 0;
        if (aBefore !== bBefore) return bBefore - aBefore;
        return new Date(b.startAt).getTime() - new Date(a.startAt).getTime();
      });

      const matchedPrevEv = sortedPrevCandidates.find(
        (ev) => eqByEventAndCarpool.has(ev.id) || eventIdsWithCustomEq.has(ev.id)
      );
      if (matchedPrevEv) {
        const cpMap = eqByEventAndCarpool.get(matchedPrevEv.id);
        const prevCarpools = prevCarpoolsByEventId.get(matchedPrevEv.id) || [];

        const snapCars: PreviousCarpoolEquipmentEntry[] = [];
        for (const pcp of prevCarpools) {
          const assignedIds = cpMap?.get(pcp.id) || [];
          const customItems = parseCustomCarpoolEquipmentsJson(
            pcp.customEquipmentsJson
          );
          if (assignedIds.length === 0 && customItems.length === 0) continue;
          snapCars.push({
            carId: pcp.carId || null,
            driverMemberId: pcp.driverId || null,
            isCargo: pcp.carType === "cargo",
            equipmentIds: assignedIds,
            ...(customItems.length > 0
              ? {
                  customEquipments: customItems.map((item) => ({
                    name: item.name,
                    quantity: item.quantity,
                  })),
                }
              : {}),
          });
        }

        if (snapCars.length > 0) {
          const prevParts = toJstDateParts(new Date(matchedPrevEv.startAt));
          previousEquipmentSnapshot = {
            eventId: matchedPrevEv.id,
            eventTitle: matchedPrevEv.title,
            dateLabel: prevParts.dateLabel,
            cars: snapCars,
          };
        }
      }
    }

    const existingCars: SimpleCarpoolExistingCar[] = existingCarpoolRows.map(
      (cp) => {
        const parsedReturn = parseStoredReturnRiders(
          cp.returnRidersJson,
          playerNameById,
          memberNameById
        );
        return {
          id: cp.id,
          driverMemberId: cp.driverId,
          driverName: cp.driverName || "ドライバー",
          carId: cp.carId || null,
          carName: cp.carName || "",
          plate: cp.numberPlate || "",
          capacity:
            cp.capacity !== null && cp.capacity !== undefined
              ? Math.max(0, Number(cp.capacity))
              : 4,
          isCargo: cp.carType === "cargo",
          isBus: cp.carType === "bus",
          riders: ridersMap.get(cp.id) || [],
          hasReturnDiff: parsedReturn.hasReturnDiff,
          returnRiders: parsedReturn.returnRiders,
          equipmentIds: eqIdsByCarpoolId.get(cp.id) || [],
          customEquipments: parseCustomCarpoolEquipmentsJson(
            cp.customEquipmentsJson
          ),
        };
      }
    );

    const resPayload: SimpleCarpoolContextResponse = {
      success: true,
      isDemo: false,
      selectedEventId: selectedEvent?.id || null,
      events: eventOptions,
      drivers,
      sharedCars,
      players: playerCandidates,
      teamEquipments: formattedTeamEquipments,
      equipmentSets,
      previousEquipmentSnapshot,
      venues: allVenues,
      homeGround: teamRow.homeGround || "",
      routeConfig: parsedRoute.config,
      hasSavedRouteConfig: parsedRoute.isExplicit,
      suggestedDepartureLocation,
      existingCars,
    };

    return c.json(resPayload);
  } catch (error) {
    console.error("[GET /api/liff/carpool-simple/context] Error:", error);
    return c.json(
      { success: false, error: "配車編集データの読み込みに失敗しました" },
      500
    );
  }
});

/**
 * POST /api/liff/carpool-simple/save
 * 簡易配車の保存（新規予定作成・道具積載割当・帰り便乗車差分・既存号車ID維持によるライブ位置保護）
 */
liffCarpoolSimpleRouter.post("/save", async (c) => {
  try {
    const body = (await c.req.json()) as Partial<SimpleCarpoolSavePayload>;
    const teamId = (body.teamId || "").trim();
    const rawEventId = (body.eventId || "").trim();
    const rawCars = Array.isArray(body.cars) ? body.cars : [];

    if (!teamId) {
      return c.json({ success: false, error: "チームIDが必要です" }, 400);
    }

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        eventId: "demo-event-carpool",
        savedCount: rawCars.length,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canEditCarpoolForTeam(teamId) && !access.canManageTeamId(teamId))
    ) {
      return c.json(
        { success: false, error: "配車編成を保存する権限がありません" },
        403
      );
    }

    const db = drizzle(c.env.DB);

    const teamRow = await db
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();
    if (!teamRow) {
      return c.json({ success: false, error: "チームが見つかりません" }, 404);
    }

    // 1. 対象イベントの解決（既存イベント更新 または 新規イベント即時作成）
    let targetEventId = rawEventId;
    if (rawEventId === "__new__" || !rawEventId) {
      const newEv = body.newEvent;
      const title = (newEv?.title || "遠征・試合").trim();
      const dateStr = (newEv?.date || "").trim();
      const timeStr = (newEv?.gatherTime || "08:00").trim();
      const destination = (newEv?.destination || "").trim();
      const notes = (newEv?.notes || "").trim();

      targetEventId = `ev_${crypto.randomUUID().replace(/-/g, "")}`;
      const startAtDate = parseJstDateTimeToDate(dateStr, timeStr);

      await db.insert(events).values({
        id: targetEventId,
        teamId,
        title,
        startAt: startAtDate,
        eventType: "match",
        location: destination || null,
        description: notes || null,
        status: "scheduled",
      });
    } else {
      const evCheck = await db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.id, rawEventId), eq(events.teamId, teamId)))
        .get();
      if (!evCheck) {
        return c.json(
          { success: false, error: "指定された予定が見つかりません" },
          404
        );
      }

      if (body.eventPatch) {
        const updateFields: { location?: string | null; description?: string | null } =
          {};
        if (typeof body.eventPatch.destination === "string") {
          updateFields.location = body.eventPatch.destination.trim() || null;
        }
        if (typeof body.eventPatch.notes === "string") {
          updateFields.description = body.eventPatch.notes.trim() || null;
        }
        if (Object.keys(updateFields).length > 0) {
          await db
            .update(events)
            .set(updateFields)
            .where(eq(events.id, targetEventId));
        }
      }
    }

    // 2. マスタ情報の並列取得
    const [
      existingMembers,
      existingCarsMaster,
      existingPlayers,
      existingTeamEqRows,
      existingEventEqRows,
      currentCarpools,
      existingSettings,
    ] = await Promise.all([
      db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)).all(),
      db.select().from(memberCars).where(eq(memberCars.teamId, teamId)).all(),
      db
        .select({ id: players.id })
        .from(players)
        .where(eq(players.teamId, teamId))
        .all(),
      db
        .select({ id: teamEquipments.id })
        .from(teamEquipments)
        .where(eq(teamEquipments.teamId, teamId))
        .all()
        .catch(() => []),
      db
        .select()
        .from(eventEquipments)
        .where(eq(eventEquipments.eventId, targetEventId))
        .all()
        .catch(() => []),
      db
        .select({
          id: eventCarpools.id,
          customEquipmentsJson: eventCarpools.customEquipmentsJson,
        })
        .from(eventCarpools)
        .where(eq(eventCarpools.eventId, targetEventId))
        .all(),
      db
        .select({ id: eventCarpoolSettings.id })
        .from(eventCarpoolSettings)
        .where(eq(eventCarpoolSettings.eventId, targetEventId))
        .get(),
    ]);

    const hasIncomingRoute =
      body.routeConfig !== undefined && body.routeConfig !== null;
    const serializedRouteConfig = hasIncomingRoute
      ? serializeCarpoolRouteConfig(body.routeConfig)
      : null;

    if (!existingSettings) {
      await db.insert(eventCarpoolSettings).values({
        id: `ecs_${crypto.randomUUID().replace(/-/g, "")}`,
        eventId: targetEventId,
        distanceKm: 0,
        gasolinePrice: 170,
        splitMethod: "by_team",
        noParentChild: false,
        routeConfigJson: serializedRouteConfig,
      });
    } else if (hasIncomingRoute) {
      await db
        .update(eventCarpoolSettings)
        .set({ routeConfigJson: serializedRouteConfig })
        .where(eq(eventCarpoolSettings.id, existingSettings.id));
    }

    const validMemberById = new Map(existingMembers.map((m) => [m.id, m]));
    const memberByNormName = new Map(
      existingMembers.map((m) => [normalizeNameKey(m.name), m])
    );
    const validCarById = new Map(existingCarsMaster.map((mc) => [mc.id, mc]));
    const validPlayerIdSet = new Set(existingPlayers.map((p) => p.id));
    const validEquipmentIdSet = new Set(existingTeamEqRows.map((eqItem) => eqItem.id));
    const currentCarpoolIdSet = new Set(currentCarpools.map((cp) => cp.id));

    const existingCustomStatusById = new Map<string, CarpoolEquipmentStatus>();
    const existingCustomStatusByCarpoolIdAndNameKey = new Map<
      string,
      Map<string, CarpoolEquipmentStatus>
    >();
    const existingCustomStatusByNameKey = new Map<string, CarpoolEquipmentStatus>();
    for (const cpRow of currentCarpools) {
      const parsedCustom = parseCustomCarpoolEquipmentsJson(
        cpRow.customEquipmentsJson
      );
      const nameMap = new Map<string, CarpoolEquipmentStatus>();
      for (const item of parsedCustom) {
        existingCustomStatusById.set(item.id, item.status);
        const nameKey = normalizeCustomEquipmentKey(item.name);
        nameMap.set(nameKey, item.status);
        if (!existingCustomStatusByNameKey.has(nameKey)) {
          existingCustomStatusByNameKey.set(nameKey, item.status);
        }
      }
      existingCustomStatusByCarpoolIdAndNameKey.set(cpRow.id, nameMap);
    }

    // 3. 排他制御（同一運転手の重複登録防止・同一乗客の複数号車重複防止）
    const usedDriverIds = new Set<string>();
    const usedPlayerRiderIds = new Set<string>();
    const usedAdultRiderIds = new Set<string>();
    const usedReturnPlayerIds = new Set<string>();
    const usedReturnAdultIds = new Set<string>();
    const usedEquipmentIds = new Set<string>();

    const resolvedCarsToSave: Array<{
      carpoolId: string;
      isUpdate: boolean;
      driverId: string;
      carId: string | null;
      capacity: number;
      carType: "normal" | "cargo" | "bus";
      riders: Array<{ playerId: string | null; memberId: string | null }>;
      returnRidersJson: string | null;
      equipmentIds: string[];
      customEquipmentsJson: string | null;
    }> = [];

    for (const rawCar of rawCars) {
      let resolvedDriverId = (rawCar.driverMemberId || "").trim();

      if (
        resolvedDriverId === "__custom__" ||
        !validMemberById.has(resolvedDriverId)
      ) {
        const customName = (rawCar.customDriverName || "").trim();
        if (!customName) continue;
        const norm = normalizeNameKey(customName);
        const existingMatch = memberByNormName.get(norm);
        if (existingMatch) {
          resolvedDriverId = existingMatch.id;
        } else {
          const newMemberId = `tm_${crypto.randomUUID().replace(/-/g, "")}`;
          await db.insert(teamMembers).values({
            id: newMemberId,
            teamId,
            name: customName,
            role: "parent",
            memberType: "parent",
            status: "active",
          });
          const createdObj: (typeof existingMembers)[number] = {
            id: newMemberId,
            teamId,
            userId: null,
            name: customName,
            nameKana: null,
            memberType: "parent",
            phone: null,
            email: null,
            avatarUrl: null,
            role: "parent",
            subRoles: null,
            isOrgWide: false,
            orgMemberKey: null,
            isAttendanceTarget: true,
            attendanceGroup: null,
            status: "active",
            joinedAt: new Date(),
          };
          validMemberById.set(newMemberId, createdObj);
          memberByNormName.set(norm, createdObj);
          resolvedDriverId = newMemberId;
        }
      }

      if (usedDriverIds.has(resolvedDriverId)) {
        continue;
      }
      usedDriverIds.add(resolvedDriverId);

      const matchedMasterCar =
        rawCar.carId && validCarById.has(rawCar.carId)
          ? validCarById.get(rawCar.carId)
          : undefined;
      const carType: "normal" | "cargo" | "bus" =
        rawCar.isBus || matchedMasterCar?.carType === "bus"
          ? "bus"
          : rawCar.isCargo || matchedMasterCar?.carType === "cargo"
          ? "cargo"
          : "normal";
      const minCap = carType === "cargo" ? 0 : 1;
      const parsedRawCap =
        rawCar.capacity !== undefined && rawCar.capacity !== null
          ? Number(rawCar.capacity)
          : NaN;
      const capacity = Math.min(
        60,
        Math.max(
          minCap,
          Number.isFinite(parsedRawCap)
            ? Math.trunc(parsedRawCap)
            : carType === "bus"
            ? 20
            : 4
        )
      );

      // 車両マスタの解決または手入力車両の自動登録
      let resolvedCarId: string | null =
        rawCar.carId && validCarById.has(rawCar.carId) ? rawCar.carId : null;
      const customCarName = (rawCar.customCarName || "").trim();
      const customPlate = (rawCar.plate || "").trim();

      if (!resolvedCarId && customCarName) {
        const newCarId = `car_${crypto.randomUUID().replace(/-/g, "")}`;
        await db.insert(memberCars).values({
          id: newCarId,
          teamId,
          ownerId: carType === "bus" ? null : resolvedDriverId,
          name: customCarName,
          numberPlate: customPlate || null,
          capacity,
          carType,
        });
        resolvedCarId = newCarId;
      } else if (resolvedCarId) {
        const existingCar = validCarById.get(resolvedCarId);
        if (
          existingCar &&
          customPlate &&
          customPlate !== (existingCar.numberPlate || "")
        ) {
          await db
            .update(memberCars)
            .set({ numberPlate: customPlate })
            .where(eq(memberCars.id, resolvedCarId));
        }
      }

      const requestedId = (rawCar.id || "").trim();
      const isExistingForEvent = Boolean(
        requestedId && currentCarpoolIdSet.has(requestedId)
      );
      const carpoolId = isExistingForEvent
        ? requestedId
        : `cp_${crypto.randomUUID().replace(/-/g, "")}`;

      const sanitizedRiders: Array<{
        playerId: string | null;
        memberId: string | null;
      }> = [];

      if (Array.isArray(rawCar.riders)) {
        for (const r of rawCar.riders) {
          if (r.type === "player" && validPlayerIdSet.has(r.id)) {
            if (usedPlayerRiderIds.has(r.id)) continue;
            usedPlayerRiderIds.add(r.id);
            sanitizedRiders.push({ playerId: r.id, memberId: null });
          } else if (
            r.type === "adult" &&
            validMemberById.has(r.id) &&
            r.id !== resolvedDriverId
          ) {
            if (usedAdultRiderIds.has(r.id)) continue;
            usedAdultRiderIds.add(r.id);
            sanitizedRiders.push({ playerId: null, memberId: r.id });
          }
        }
      }

      let returnRidersJson: string | null = null;
      if (rawCar.hasReturnDiff && Array.isArray(rawCar.returnRiders)) {
        const sanitizedReturn: Array<{
          type: "player" | "adult";
          id: string;
        }> = [];
        for (const rr of rawCar.returnRiders) {
          if (rr.type === "player" && validPlayerIdSet.has(rr.id)) {
            if (usedReturnPlayerIds.has(rr.id)) continue;
            usedReturnPlayerIds.add(rr.id);
            sanitizedReturn.push({ type: "player", id: rr.id });
          } else if (
            rr.type === "adult" &&
            validMemberById.has(rr.id) &&
            rr.id !== resolvedDriverId
          ) {
            if (usedReturnAdultIds.has(rr.id)) continue;
            usedReturnAdultIds.add(rr.id);
            sanitizedReturn.push({ type: "adult", id: rr.id });
          }
        }
        returnRidersJson = JSON.stringify(sanitizedReturn);
      }

      const carEquipmentIds: string[] = [];
      if (Array.isArray(rawCar.equipmentIds)) {
        for (const rawEqId of rawCar.equipmentIds) {
          const cleanEqId = typeof rawEqId === "string" ? rawEqId.trim() : "";
          if (
            !cleanEqId ||
            !validEquipmentIdSet.has(cleanEqId) ||
            usedEquipmentIds.has(cleanEqId)
          ) {
            continue;
          }
          usedEquipmentIds.add(cleanEqId);
          carEquipmentIds.push(cleanEqId);
        }
      }

      const perCarpoolNameStatusMap = isExistingForEvent
        ? existingCustomStatusByCarpoolIdAndNameKey.get(carpoolId)
        : existingCustomStatusByNameKey;
      const sanitizedCustomEquipments = sanitizeCustomCarpoolEquipmentsForSave(
        rawCar.customEquipments,
        existingCustomStatusById,
        perCarpoolNameStatusMap
      );
      const customEquipmentsJson = serializeCustomCarpoolEquipments(
        sanitizedCustomEquipments
      );

      resolvedCarsToSave.push({
        carpoolId,
        isUpdate: isExistingForEvent,
        driverId: resolvedDriverId,
        carId: resolvedCarId,
        capacity,
        carType,
        riders: sanitizedRiders,
        returnRidersJson,
        equipmentIds: carEquipmentIds,
        customEquipmentsJson,
      });
    }

    // 自分が他号車の運転手になった場合は同乗者リスト（行き・帰り両方）からも除外
    for (const car of resolvedCarsToSave) {
      car.riders = car.riders.filter(
        (r) => !(r.memberId && usedDriverIds.has(r.memberId))
      );
      if (car.returnRidersJson) {
        try {
          const parsedRet = JSON.parse(car.returnRidersJson) as Array<{
            type: "player" | "adult";
            id: string;
          }>;
          const filteredRet = parsedRet.filter(
            (r) => !(r.type === "adult" && usedDriverIds.has(r.id))
          );
          car.returnRidersJson = JSON.stringify(filteredRet);
        } catch {
          car.returnRidersJson = null;
        }
      }
    }

    // 4. 削除された号車のみを DELETE（維持された号車IDは UPDATE して carpool_live_locations の位置共有を保護！）
    const retainedIdSet = new Set(resolvedCarsToSave.map((c) => c.carpoolId));
    const removedIds = Array.from(currentCarpoolIdSet).filter(
      (id) => !retainedIdSet.has(id)
    );

    if (removedIds.length > 0) {
      await db
        .delete(eventCarpoolRiders)
        .where(inArray(eventCarpoolRiders.carpoolId, removedIds));
      await db
        .delete(eventCarpools)
        .where(inArray(eventCarpools.id, removedIds));
    }

    // 維持・新規の全号車の既存 riders を一括クリアしてから再インサート
    const retainedExistingIds = resolvedCarsToSave
      .filter((c) => c.isUpdate)
      .map((c) => c.carpoolId);
    if (retainedExistingIds.length > 0) {
      await db
        .delete(eventCarpoolRiders)
        .where(inArray(eventCarpoolRiders.carpoolId, retainedExistingIds));
    }

    for (const car of resolvedCarsToSave) {
      if (car.isUpdate) {
        await db
          .update(eventCarpools)
          .set({
            driverId: car.driverId,
            carId: car.carId,
            capacity: car.capacity,
            carType: car.carType,
            returnRidersJson: car.returnRidersJson,
            customEquipmentsJson: car.customEquipmentsJson,
          })
          .where(eq(eventCarpools.id, car.carpoolId));
      } else {
        await db.insert(eventCarpools).values({
          id: car.carpoolId,
          eventId: targetEventId,
          driverId: car.driverId,
          carId: car.carId,
          capacity: car.capacity,
          carType: car.carType,
          highwayFee: 0,
          parkingFee: 0,
          returnRidersJson: car.returnRidersJson,
          customEquipmentsJson: car.customEquipmentsJson,
        });
      }
    }

    const allRiderValues = resolvedCarsToSave.flatMap((car) =>
      car.riders.map((r) => ({
        id: `cpr_${crypto.randomUUID().replace(/-/g, "")}`,
        carpoolId: car.carpoolId,
        playerId: r.playerId,
        memberId: r.memberId,
      }))
    );

    // D1のバインド変数上限（100個）を超えないよう20件ずつバッチ挿入
    for (let i = 0; i < allRiderValues.length; i += 20) {
      const chunk = allRiderValues.slice(i, i + 20);
      await db.insert(eventCarpoolRiders).values(chunk);
    }

    // 5. 道具・備品積載割当（event_equipments）の同期（既存の積載済/返却完了ステータスは維持）
    const existingStatusByEqId = new Map<
      string,
      "pending" | "loaded" | "returned"
    >();
    for (const eqRow of existingEventEqRows) {
      if (
        eqRow.equipmentId &&
        (eqRow.status === "pending" ||
          eqRow.status === "loaded" ||
          eqRow.status === "returned")
      ) {
        existingStatusByEqId.set(eqRow.equipmentId, eqRow.status);
      }
    }

    await db
      .delete(eventEquipments)
      .where(eq(eventEquipments.eventId, targetEventId));

    const eqInsertValues = resolvedCarsToSave.flatMap((car) =>
      car.equipmentIds.map((eqId) => ({
        id: `eeq_${crypto.randomUUID().replace(/-/g, "")}`,
        eventId: targetEventId,
        equipmentId: eqId,
        carpoolId: car.carpoolId,
        responsibleMemberId: car.driverId,
        status: existingStatusByEqId.get(eqId) || ("pending" as const),
      }))
    );

    for (let i = 0; i < eqInsertValues.length; i += 15) {
      const chunk = eqInsertValues.slice(i, i + 15);
      await db.insert(eventEquipments).values(chunk);
    }

    return c.json({
      success: true,
      isDemo: false,
      eventId: targetEventId,
      savedCount: resolvedCarsToSave.length,
    });
  } catch (error) {
    console.error("[POST /api/liff/carpool-simple/save] Error:", error);
    return c.json(
      { success: false, error: "簡易配車の保存に失敗しました" },
      500
    );
  }
});

/**
 * PUT /api/liff/carpool-simple/route
 * 配車ルート設定（出発地・集合時刻・経由地・目的地・復路設定・ルートメモ・連絡メモ）のみの非破壊更新
 */
liffCarpoolSimpleRouter.put("/route", async (c) => {
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      eventId?: string;
      destination?: string;
      notes?: string;
      routeConfig?: Partial<CarpoolRouteConfig>;
    };

    const teamId = (body.teamId || "").trim();
    const eventId = (body.eventId || "").trim();
    if (!teamId || !eventId) {
      return c.json(
        { success: false, error: "チームIDと予定IDが必要です" },
        400
      );
    }

    const sanitized = sanitizeCarpoolRouteConfig(body.routeConfig);

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        eventId: eventId || "demo-event-carpool",
        destination: (body.destination ?? "").trim(),
        notes: (body.notes ?? "").trim(),
        routeConfig: sanitized,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canEditCarpoolForTeam(teamId) && !access.canManageTeamId(teamId))
    ) {
      return c.json(
        { success: false, error: "配車ルートを編集する権限がありません" },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const evCheck = await db
      .select({
        id: events.id,
        location: events.location,
        description: events.description,
      })
      .from(events)
      .where(and(eq(events.id, eventId), eq(events.teamId, teamId)))
      .get();

    if (!evCheck) {
      return c.json(
        { success: false, error: "指定された予定が見つかりません" },
        404
      );
    }

    const eventUpdates: { location?: string | null; description?: string | null } =
      {};
    if (typeof body.destination === "string") {
      eventUpdates.location = body.destination.trim() || null;
    }
    if (typeof body.notes === "string") {
      eventUpdates.description = body.notes.trim() || null;
    }
    if (Object.keys(eventUpdates).length > 0) {
      await db
        .update(events)
        .set(eventUpdates)
        .where(eq(events.id, eventId));
    }

    const serialized = JSON.stringify(sanitized);
    const existingSettings = await db
      .select({ id: eventCarpoolSettings.id })
      .from(eventCarpoolSettings)
      .where(eq(eventCarpoolSettings.eventId, eventId))
      .get();

    if (existingSettings) {
      await db
        .update(eventCarpoolSettings)
        .set({ routeConfigJson: serialized })
        .where(eq(eventCarpoolSettings.id, existingSettings.id));
    } else {
      await db.insert(eventCarpoolSettings).values({
        id: `ecs_${crypto.randomUUID().replace(/-/g, "")}`,
        eventId,
        distanceKm: 0,
        gasolinePrice: 170,
        splitMethod: "by_team",
        noParentChild: false,
        routeConfigJson: serialized,
      });
    }

    return c.json({
      success: true,
      isDemo: false,
      eventId,
      destination:
        typeof body.destination === "string"
          ? body.destination.trim()
          : (evCheck.location || "").trim(),
      notes:
        typeof body.notes === "string"
          ? body.notes.trim()
          : (evCheck.description || "").trim(),
      routeConfig: sanitized,
    });
  } catch (error) {
    console.error("[PUT /api/liff/carpool-simple/route] Error:", error);
    return c.json(
      { success: false, error: "配車ルートの保存に失敗しました" },
      500
    );
  }
});

/**
 * POST /api/liff/carpool-simple/equipment-status
 * 配車ページ上での道具積載・返却完了ステータスのワンタップ更新
 */
liffCarpoolSimpleRouter.post("/equipment-status", async (c) => {
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      eventId?: string;
      equipmentId?: string;
      carpoolId?: string | null;
      status?: string;
    };
    const teamId = (body.teamId || "").trim();
    const eventId = (body.eventId || "").trim();
    const equipmentId = (body.equipmentId || "").trim();
    const nextStatus =
      body.status === "loaded" || body.status === "returned"
        ? body.status
        : "pending";

    if (!teamId || !eventId || !equipmentId) {
      return c.json(
        { success: false, error: "必須パラメータが不足しています" },
        400
      );
    }

    if (teamId === "demo-team") {
      return c.json({ success: true, isDemo: true, status: nextStatus });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      !access.canAccessTeam(teamId) ||
      !access.canMutateTeamData(teamId)
    ) {
      return c.json({ success: false, error: "アクセス権限がありません" }, 403);
    }

    const db = drizzle(c.env.DB);
    const cleanCarpoolId =
      typeof body.carpoolId === "string" && body.carpoolId.trim()
        ? body.carpoolId.trim()
        : null;

    if (isCustomCarpoolEquipmentId(equipmentId)) {
      const evRow = await db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.id, eventId), eq(events.teamId, teamId)))
        .get();

      if (!evRow) {
        return c.json({ success: false, error: "予定が見つかりません" }, 404);
      }

      let targetCarpoolRow:
        | { id: string; customEquipmentsJson: string | null }
        | undefined;

      if (cleanCarpoolId) {
        targetCarpoolRow = await db
          .select({
            id: eventCarpools.id,
            customEquipmentsJson: eventCarpools.customEquipmentsJson,
          })
          .from(eventCarpools)
          .where(
            and(
              eq(eventCarpools.id, cleanCarpoolId),
              eq(eventCarpools.eventId, eventId)
            )
          )
          .get();
        if (!targetCarpoolRow) {
          return c.json(
            { success: false, error: "指定された配車枠はこの予定に存在しません" },
            400
          );
        }
      } else {
        const eventCarpoolRows = await db
          .select({
            id: eventCarpools.id,
            customEquipmentsJson: eventCarpools.customEquipmentsJson,
          })
          .from(eventCarpools)
          .where(eq(eventCarpools.eventId, eventId))
          .all();
        targetCarpoolRow = eventCarpoolRows.find((row) =>
          parseCustomCarpoolEquipmentsJson(row.customEquipmentsJson).some(
            (item) => item.id === equipmentId
          )
        );
      }

      if (!targetCarpoolRow) {
        return c.json(
          { success: false, error: "指定された自由入力の道具が見つかりません" },
          404
        );
      }

      const updated = updateCustomCarpoolEquipmentStatus(
        targetCarpoolRow.customEquipmentsJson,
        equipmentId,
        nextStatus
      );
      if (!updated.found) {
        return c.json(
          { success: false, error: "指定された自由入力の道具が見つかりません" },
          404
        );
      }

      await db
        .update(eventCarpools)
        .set({ customEquipmentsJson: updated.serialized })
        .where(eq(eventCarpools.id, targetCarpoolRow.id));

      return c.json({ success: true, isDemo: false, status: nextStatus });
    }

    const [evRow, eqMasterRow, cpRow] = await Promise.all([
      db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.id, eventId), eq(events.teamId, teamId)))
        .get(),
      db
        .select({ id: teamEquipments.id })
        .from(teamEquipments)
        .where(
          and(
            eq(teamEquipments.id, equipmentId),
            eq(teamEquipments.teamId, teamId)
          )
        )
        .get(),
      cleanCarpoolId
        ? db
            .select({ id: eventCarpools.id })
            .from(eventCarpools)
            .where(
              and(
                eq(eventCarpools.id, cleanCarpoolId),
                eq(eventCarpools.eventId, eventId)
              )
            )
            .get()
        : Promise.resolve({ id: "" }),
    ]);

    if (!evRow) {
      return c.json({ success: false, error: "予定が見つかりません" }, 404);
    }
    if (!eqMasterRow) {
      return c.json(
        { success: false, error: "指定された道具はこのチームに存在しません" },
        400
      );
    }
    if (cleanCarpoolId && !cpRow) {
      return c.json(
        { success: false, error: "指定された配車枠はこの予定に存在しません" },
        400
      );
    }

    const existingRow = await db
      .select({ id: eventEquipments.id })
      .from(eventEquipments)
      .where(
        and(
          eq(eventEquipments.eventId, eventId),
          eq(eventEquipments.equipmentId, equipmentId)
        )
      )
      .get();

    if (existingRow) {
      await db
        .update(eventEquipments)
        .set({
          ...(body.carpoolId !== undefined ? { carpoolId: cleanCarpoolId } : {}),
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(eventEquipments.id, existingRow.id));
    } else {
      await db.insert(eventEquipments).values({
        id: `eeq_${crypto.randomUUID().replace(/-/g, "")}`,
        eventId,
        equipmentId,
        carpoolId: cleanCarpoolId,
        status: nextStatus,
      });
    }

    return c.json({ success: true, isDemo: false, status: nextStatus });
  } catch (err) {
    console.error("[POST /api/liff/carpool-simple/equipment-status] Error:", err);
    return c.json(
      { success: false, error: "道具ステータスの更新に失敗しました" },
      500
    );
  }
});

/**
 * POST /api/liff/carpool-simple/save-equipment-set
 * 配車作成モーダルから現在選択中の道具リストをそのまま「道具セット」として保存
 */
liffCarpoolSimpleRouter.post("/save-equipment-set", async (c) => {
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      name?: string;
      category?: EquipmentSetCategory;
      description?: string;
      equipmentIds?: string[];
    };

    const teamId = (body.teamId || "").trim();
    const setName = (body.name || "").trim().slice(0, 40);
    const rawIds = Array.isArray(body.equipmentIds) ? body.equipmentIds : [];

    if (!teamId || !setName) {
      return c.json(
        { success: false, error: "セット名を入力してください" },
        400
      );
    }
    if (rawIds.length === 0) {
      return c.json(
        { success: false, error: "1つ以上の道具を選択してください" },
        400
      );
    }

    if (teamId === "demo-team") {
      const demoSet: EquipmentSetItem = {
        id: `demo-set-${Date.now()}`,
        name: setName,
        category: body.category || inferEquipmentSetCategoryFromName(setName),
        description: (body.description || "").trim().slice(0, 120),
        equipmentIds: rawIds,
      };
      return c.json({
        success: true,
        isDemo: true,
        savedSet: demoSet,
        equipmentSets: [demoSet],
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canEditCarpoolForTeam(teamId) && !access.canManageTeamId(teamId))
    ) {
      return c.json(
        { success: false, error: "配車・道具セットの保存権限がありません" },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const [eqRows, teamRow] = await Promise.all([
      db
        .select({ id: teamEquipments.id })
        .from(teamEquipments)
        .where(eq(teamEquipments.teamId, teamId))
        .all(),
      db
        .select({ equipmentSetsJson: teams.equipmentSetsJson })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "チームが見つかりません" }, 404);
    }

    const validIds = new Set(eqRows.map((r) => r.id));
    const existingSets = parseEquipmentSetsJson(
      teamRow.equipmentSetsJson,
      validIds
    );
    const sameNameExisting = existingSets.find(
      (s) => s.name.toLowerCase() === setName.toLowerCase()
    );
    const newSet: EquipmentSetItem = {
      id:
        sameNameExisting?.id ||
        `eqset_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
      name: setName,
      category: body.category || inferEquipmentSetCategoryFromName(setName),
      description:
        (body.description || "").trim().slice(0, 120) ||
        sameNameExisting?.description ||
        "",
      equipmentIds: rawIds,
    };

    const mergedRaw = sameNameExisting
      ? existingSets.map((s) => (s.id === sameNameExisting.id ? newSet : s))
      : [...existingSets, newSet];
    const sanitized = sanitizeEquipmentSetsForSave(mergedRaw, validIds);

    await db
      .update(teams)
      .set({ equipmentSetsJson: JSON.stringify(sanitized) })
      .where(eq(teams.id, teamId));

    return c.json({
      success: true,
      isDemo: false,
      savedSet: newSet,
      equipmentSets: sanitized,
    });
  } catch (err) {
    console.error(
      "[POST /api/liff/carpool-simple/save-equipment-set] Error:",
      err
    );
    return c.json(
      { success: false, error: "道具セットの保存に失敗しました" },
      500
    );
  }
});

export default liffCarpoolSimpleRouter;

