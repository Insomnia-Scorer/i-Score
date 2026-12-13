// filepath: src/api/liff/admin-management.ts
import { Hono } from "hono";
import type { Context } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
  attendances,
  baseballBoardRooms,
  carpoolLiveLocations,
  eventCarpoolRiders,
  eventCarpools,
  eventEquipments,
  events,
  galleryAlbums,
  galleryPhotos,
  lineupTemplates,
  matches,
  matchLiveReports,
  matchScorebookSnapshots,
  matchUmpirePlans,
  memberCars,
  organizationMembers,
  organizations,
  parentChildRelations,
  playerConditionPeriods,
  players,
  relatedTeams,
  teamDocuments,
  teamEquipments,
  teamFaqs,
  teamFeeEvents,
  teamFeeRecords,
  teamGroupMembers,
  teamGroups,
  teamLinks,
  teamMembers,
  teamNoticeReads,
  teamNotices,
  teamRoleSettings,
  teamRules,
  teams,
  teamSpecialEventResponses,
  teamSpecialEvents,
  teamUmpireProfiles,
  tournaments,
  umpireDispatchRecords,
  user,
  venues,
} from "@/db/schema";
import { ensureAuthSchema } from "@/lib/auth";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import {
  inferEquipmentSetCategoryFromName,
  parseEquipmentSetsJson,
  sanitizeEquipmentSetsForSave,
  type EquipmentSetCategory,
  type EquipmentSetItem,
} from "@/lib/liff/equipment-sets-schema";
import { syncAdminMemberPlayerLinks } from "@/lib/liff/admin-member-links";
import {
  deleteSingleSquadMemberSafely,
  isMemberAttendanceTargetFlag,
  isMemberOrgWideFlag,
  normalizeSiblingAttendanceOverrides,
  propagateOrgWideMembersToNewSquad,
  syncOrgWideMemberAcrossSiblingSquads,
  unlinkOrgWideMemberFromSiblingSquads,
} from "@/lib/liff/org-member-sync";
import { parsePlayerProfileDetails } from "@/lib/liff/player-profile-schema";
import { sortSquadsByCustomOrder } from "@/lib/liff/squad-sort";
import { buildLiffAppUrl } from "@/lib/line/chat-bot-shared";
import {
  clearDefaultLineRichMenu,
  deploySixPanelRichMenu,
  getLineRichMenuStatus,
  RICH_MENU_6PANEL_IMAGE_PATH,
  RICH_MENU_6PANEL_NAME,
} from "@/lib/line/rich-menu";
import { deleteR2UrlsSafely } from "@/lib/r2-cleanup";
import { purgeR2EdgeCacheKeys } from "@/lib/r2-edge-cache";
import {
  canManageSystem,
  evaluateEffectiveRolePermissions,
  normalizeAttendanceGroupOverride,
  parseTeamRoleDefinitions,
  ROLES,
  serializeTeamRolePermissionsJson,
  toStoredAttendanceGroup,
  type AttendanceGroupOverride,
  type TeamRoleDefinition,
} from "@/lib/roles";
import {
  extractHeaderUserId,
  extractHeaderUserName,
  IGNORED_MOCK_USER_IDS,
  invalidateCallerTeamAccessBurstCache,
  parseSubRolesList,
  resolveCallerTeamAccess,
  type CallerTeamAccess,
} from "@/lib/team-access";
import {
  buildTeamSubqueryTenantWhere,
  canCallerMutateTenantEntity,
  resolveTeamTenantIds,
} from "@/lib/tenant-scope";
import { validateSafeHttpUrl } from "@/lib/utils";
import type { WorkerEnv } from "@/types/api";

const liffAdminMgmtRouter = new Hono<{ Bindings: WorkerEnv }>();

// =========================================================
// 共通インターフェース定義（フロントエンドと共有）
// =========================================================

export interface AdminOrgSummary {
  id: string;
  name: string;
  shortName: string;
  category: string;
  foundedYear: number | null;
  description: string;
  logoImageUrl: string | null;
  coverImageUrl: string | null;
}

export interface AdminSquadItem {
  id: string;
  organizationId: string | null;
  name: string;
  year: number;
  managerName: string;
  captainId: string | null;
  homeGround: string;
  tier: string;
  teamType: "regular" | "practice";
  sortOrder: number | null;
  createdAt?: string | null;
  playerCount: number;
  memberCount: number;
  matchCount: number;
  isCurrent: boolean;
}

export interface AdminTeamsResponse {
  success: boolean;
  isDemo: boolean;
  canManage: boolean;
  myRole: string;
  organization: AdminOrgSummary;
  currentSquad: AdminSquadItem;
  siblingSquads: AdminSquadItem[];
  players: Array<{
    id: string;
    name: string;
    uniformNumber: string;
  }>;
  error?: string;
}

export type AdminCarType = "normal" | "cargo" | "bus";

export interface AdminCarItem {
  id: string;
  teamId: string;
  ownerId: string | null;
  ownerName: string | null;
  ownerId2: string | null;
  ownerName2: string | null;
  name: string;
  color: string | null;
  colorCode: string | null;
  numberPlate: string | null;
  capacity: number;
  fuelEfficiency: number;
  carType: AdminCarType;
}

export interface AdminCarsResponse {
  success: boolean;
  isDemo: boolean;
  canManage: boolean;
  myRole: string;
  cars: AdminCarItem[];
  adultMembers: Array<{
    memberId: string;
    name: string;
    role: string;
    memberType: string;
  }>;
  summary: {
    totalCars: number;
    busCount: number;
    cargoCount: number;
    normalCount: number;
    sharedCount?: number;
    totalCapacity: number;
  };
  error?: string;
}

export interface AdminRoleMemberItem {
  memberId: string;
  userId: string | null;
  name: string;
  nameKana: string;
  memberType: string;
  phone: string;
  email: string;
  role: string;
  subRoles: string[];
  subLabel: string;
  status: string;
  isLineLinked: boolean;
  isOrgWide: boolean;
  orgMemberKey: string | null;
  isAttendanceTarget: boolean;
  attendanceGroup?: AttendanceGroupOverride;
}

export interface AdminCustomRoleTitle {
  role: string;
  customLabel: string;
}

export interface AdminRolesResponse {
  success: boolean;
  isDemo: boolean;
  canManage: boolean;
  myRole: string;
  members: AdminRoleMemberItem[];
  roleSettings: AdminCustomRoleTitle[];
  roleDefinitions?: TeamRoleDefinition[];
  error?: string;
}

export interface AdminFamilyRelationItem {
  id: string;
  parentId: string;
  parentName: string;
  parentMemberType: string;
  parentSubLabel: string;
  childId: string;
  childName: string;
  uniformNumber: string;
}

export interface AdminFamilyResponse {
  success: boolean;
  isDemo: boolean;
  canManage: boolean;
  myRole: string;
  players: Array<{
    id: string;
    name: string;
    uniformNumber: string;
    conditionStatus: string;
  }>;
  adultMembers: Array<{
    memberId: string;
    name: string;
    memberType: string;
    role: string;
    subLabel: string;
  }>;
  relations: AdminFamilyRelationItem[];
  presetDutyLabels: string[];
  error?: string;
}

export interface AdminTournamentItem {
  id: string;
  name: string;
  category: string;
  season: string;
  organizer: string;
  bracketUrl: string;
  timeLimit: string;
  coldGameRule: string;
  tiebreakerRule: string;
  pitchLimitRule: string;
  startDate: string;
  endDate: string;
  teamMatchCount: number;
  otherTeamMatchCount: number;
}

export interface AdminTournamentsResponse {
  success: boolean;
  isDemo: boolean;
  canManage: boolean;
  myRole: string;
  teamCategory: string;
  tournaments: AdminTournamentItem[];
  error?: string;
}

export interface AdminEquipmentItem {
  id: string;
  teamId: string;
  name: string;
  description: string;
  isHeavy: boolean;
  quantity: number;
  defaultCarId: string | null;
  defaultCarLabel: string | null;
  defaultMemberId: string | null;
  defaultMemberName: string | null;
}

export interface AdminEquipmentCarOption {
  id: string;
  label: string;
  sublabel: string;
  isCargo: boolean;
  isBus: boolean;
  isShared: boolean;
}

export interface AdminEquipmentMemberOption {
  id: string;
  name: string;
  roleLabel: string;
}

export interface AdminEquipmentsResponse {
  success: boolean;
  isDemo: boolean;
  canManage: boolean;
  myRole: string;
  equipments: AdminEquipmentItem[];
  equipmentSets?: EquipmentSetItem[];
  carOptions?: AdminEquipmentCarOption[];
  memberOptions?: AdminEquipmentMemberOption[];
  error?: string;
}

// =========================================================
// 内部ヘルパー：権限判定 ＆ ユーザーレコード保証
// =========================================================

interface ResolvedMgmtContext {
  isDemo: boolean;
  teamId: string;
  canManage: boolean;
  myRole: string;
  access: CallerTeamAccess | null;
}

const VALID_ROLES_SET = new Set<string>([
  ROLES.ADMIN,
  ROLES.MANAGER,
  ROLES.COACH,
  ROLES.SCORER,
  ROLES.UMPIRE,
  ROLES.STAFF,
  ROLES.PARENT,
  ROLES.PLAYER,
  ROLES.VIEWER,
]);

const DEFAULT_DUTY_PRESETS = [
  "1班",
  "2班",
  "3班",
  "4班",
  "5班",
  "6班",
  "配車",
  "審判",
  "用具",
  "救急",
  "免除",
];

function sanitizeCarType(raw: unknown): AdminCarType {
  if (raw === "bus" || raw === "cargo" || raw === "normal") return raw;
  return "normal";
}

function parseSubLabelsMap(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) {
          out[k] = v.trim();
        }
      }
      return out;
    }
  } catch {
    // ignore invalid json
  }
  return {};
}

async function resolveAdminMgmtContext(
  c: Context<{ Bindings: WorkerEnv }>,
  explicitTeamId: string,
  extraUserId?: string | null
): Promise<
  | { ok: true; ctx: ResolvedMgmtContext }
  | { ok: false; status: 400 | 403 | 404; error: string }
> {
  const tid = explicitTeamId.trim();
  if (!tid || tid === "demo-team") {
    return {
      ok: true,
      ctx: {
        isDemo: true,
        teamId: "demo-team",
        canManage: true,
        myRole: "admin",
        access: null,
      },
    };
  }

  await ensureAllSchemasOnce(c.env.DB);
  const access = await resolveCallerTeamAccess(c, extraUserId ? [extraUserId] : undefined);
  if (!access.canAccessTeam(tid)) {
    return {
      ok: false,
      status: 403,
      error: "このチームへのアクセス権限がありません",
    };
  }

  const grant = access.teamRoles.get(tid);
  let myRole = (grant?.role || "viewer").toLowerCase();
  const subRoles = grant?.subRoles || [];

  if (canManageSystem(myRole, subRoles) || access.isSystemAdmin) {
    myRole = "admin";
  } else if (access.canManageTeamId(tid) && myRole === "viewer") {
    myRole = "manager";
  }

  const canManage = access.isSystemAdmin || access.canManageTeamId(tid);

  return {
    ok: true,
    ctx: {
      isDemo: false,
      teamId: tid,
      canManage,
      myRole,
      access,
    },
  };
}

async function ensureValidUserRow(
  d1: D1Database,
  userIdCandidate: string,
  displayNameCandidate: string
): Promise<string | null> {
  const cleanId = userIdCandidate.trim();
  if (!cleanId || IGNORED_MOCK_USER_IDS.has(cleanId)) return null;

  await ensureAuthSchema(d1);
  const db = drizzle(d1);
  const existing = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, cleanId))
    .get();
  if (existing) return existing.id;

  await db.insert(user).values({
    id: cleanId,
    name: displayNameCandidate.trim() || "LINEユーザー",
    email: `${cleanId}@line.user`,
    emailVerified: false,
    role: "GUEST",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return cleanId;
}

// =========================================================
// 1. チーム・編成管理 API (/teams & /create-club)
// =========================================================

liffAdminMgmtRouter.get("/teams", async (c) => {
  const teamId = c.req.query("teamId") || "demo-team";
  const userId = c.req.query("userId");
  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;

  if (ctx.isDemo) {
    const demoSquadA: AdminSquadItem = {
      id: "demo-team",
      organizationId: "demo-org",
      name: "2026年度 Aチーム",
      year: 2026,
      managerName: "田中 監督",
      captainId: "demo-p-1",
      homeGround: "多摩川緑地グラウンド",
      tier: "A",
      teamType: "regular",
      sortOrder: 0,
      createdAt: "2026-01-10T00:00:00.000Z",
      playerCount: 14,
      memberCount: 18,
      matchCount: 12,
      isCurrent: true,
    };
    const demoSquadB: AdminSquadItem = {
      id: "demo-team-b",
      organizationId: "demo-org",
      name: "2026年度 Bチーム（低学年）",
      year: 2026,
      managerName: "高橋 コーチ",
      captainId: null,
      homeGround: "市立第一小グラウンド",
      tier: "B",
      teamType: "regular",
      sortOrder: 1,
      createdAt: "2026-02-01T00:00:00.000Z",
      playerCount: 11,
      memberCount: 14,
      matchCount: 6,
      isCurrent: false,
    };
    const payload: AdminTeamsResponse = {
      success: true,
      isDemo: true,
      canManage: true,
      myRole: "admin",
      organization: {
        id: "demo-org",
        name: "iScore ドリームス",
        shortName: "ドリームス",
        category: "gakudou",
        foundedYear: 2015,
        description: "全力疾走・笑顔でつなぐ全員野球！",
        logoImageUrl: "/demo-team-logo.svg",
        coverImageUrl: null,
      },
      currentSquad: demoSquadA,
      siblingSquads: [demoSquadA, demoSquadB],
      players: [
        { id: "demo-p-1", name: "鈴木 翔太", uniformNumber: "10" },
        { id: "demo-p-2", name: "佐藤 蓮", uniformNumber: "1" },
        { id: "demo-p-3", name: "高橋 陸", uniformNumber: "6" },
      ],
    };
    return c.json(payload);
  }

  const db = drizzle(c.env.DB);
  const currentRow = await db
    .select({
      id: teams.id,
      organizationId: teams.organizationId,
      name: teams.name,
      year: teams.year,
      managerName: teams.managerName,
      captainId: teams.captainId,
      homeGround: teams.homeGround,
      tier: teams.tier,
      teamType: teams.teamType,
      sortOrder: teams.sortOrder,
      createdAt: teams.createdAt,
      orgName: organizations.name,
      orgShortName: organizations.shortName,
      orgCategory: organizations.category,
      orgFoundedYear: organizations.foundedYear,
      orgDescription: organizations.description,
      orgLogoImageUrl: organizations.logoImageUrl,
      orgCoverImageUrl: organizations.coverImageUrl,
    })
    .from(teams)
    .leftJoin(organizations, eq(teams.organizationId, organizations.id))
    .where(eq(teams.id, ctx.teamId))
    .get();

  if (!currentRow) {
    return c.json({ success: false, error: "チームが見つかりません" }, 404);
  }

  const [rawSiblingTeams, teamPlayers] = await Promise.all([
    currentRow.organizationId
      ? db
          .select()
          .from(teams)
          .where(eq(teams.organizationId, currentRow.organizationId))
          .orderBy(desc(teams.year), desc(teams.createdAt))
          .all()
      : db.select().from(teams).where(eq(teams.id, ctx.teamId)).all(),
    db
      .select({
        id: players.id,
        name: players.name,
        uniformNumber: players.uniformNumber,
      })
      .from(players)
      .where(eq(players.teamId, ctx.teamId))
      .all(),
  ]);

  const authorizedSiblingTeams = sortSquadsByCustomOrder(
    rawSiblingTeams.filter(
      (st) => st.id === ctx.teamId || Boolean(ctx.access?.canAccessTeam(st.id))
    )
  );
  const siblingIds = authorizedSiblingTeams.map((t) => t.id);

  const [playerCounts, memberCounts, matchCounts] =
    siblingIds.length > 0
      ? await Promise.all([
          db
            .select({
              teamId: players.teamId,
              count: sql<number>`count(*)`,
            })
            .from(players)
            .where(inArray(players.teamId, siblingIds))
            .groupBy(players.teamId)
            .all(),
          db
            .select({
              teamId: teamMembers.teamId,
              count: sql<number>`count(*)`,
            })
            .from(teamMembers)
            .where(
              and(
                inArray(teamMembers.teamId, siblingIds),
                eq(teamMembers.status, "active")
              )
            )
            .groupBy(teamMembers.teamId)
            .all(),
          db
            .select({
              teamId: matches.teamId,
              count: sql<number>`count(*)`,
            })
            .from(matches)
            .where(inArray(matches.teamId, siblingIds))
            .groupBy(matches.teamId)
            .all(),
        ])
      : [[], [], []];

  const pCountMap = new Map(playerCounts.map((r) => [r.teamId, Number(r.count) || 0]));
  const mCountMap = new Map(memberCounts.map((r) => [r.teamId, Number(r.count) || 0]));
  const gCountMap = new Map(matchCounts.map((r) => [r.teamId, Number(r.count) || 0]));

  const siblingSquads: AdminSquadItem[] = authorizedSiblingTeams.map((st) => ({
    id: st.id,
    organizationId: st.organizationId,
    name: st.name,
    year: st.year || new Date().getFullYear(),
    managerName: st.managerName || "",
    captainId: st.captainId || null,
    homeGround: st.homeGround || "",
    tier: st.tier || "",
    teamType: st.teamType === "practice" ? "practice" : "regular",
    sortOrder: typeof st.sortOrder === "number" ? st.sortOrder : null,
    createdAt:
      st.createdAt instanceof Date
        ? st.createdAt.toISOString()
        : st.createdAt
        ? String(st.createdAt)
        : null,
    playerCount: pCountMap.get(st.id) || 0,
    memberCount: mCountMap.get(st.id) || 0,
    matchCount: gCountMap.get(st.id) || 0,
    isCurrent: st.id === ctx.teamId,
  }));

  const currentSquad =
    siblingSquads.find((s) => s.id === ctx.teamId) || {
      id: currentRow.id,
      organizationId: currentRow.organizationId,
      name: currentRow.name,
      year: currentRow.year || new Date().getFullYear(),
      managerName: currentRow.managerName || "",
      captainId: currentRow.captainId || null,
      homeGround: currentRow.homeGround || "",
      tier: currentRow.tier || "",
      teamType: currentRow.teamType === "practice" ? "practice" : "regular",
      sortOrder: typeof currentRow.sortOrder === "number" ? currentRow.sortOrder : null,
      createdAt:
        currentRow.createdAt instanceof Date
          ? currentRow.createdAt.toISOString()
          : currentRow.createdAt
          ? String(currentRow.createdAt)
          : null,
      playerCount: teamPlayers.length,
      memberCount: 0,
      matchCount: 0,
      isCurrent: true,
    };

  const payload: AdminTeamsResponse = {
    success: true,
    isDemo: false,
    canManage: ctx.canManage,
    myRole: ctx.myRole,
    organization: {
      id: currentRow.organizationId || currentRow.id,
      name: currentRow.orgName || currentRow.name,
      shortName: currentRow.orgShortName || "",
      category: currentRow.orgCategory || "gakudou",
      foundedYear: currentRow.orgFoundedYear ?? null,
      description: currentRow.orgDescription || "",
      logoImageUrl: currentRow.orgLogoImageUrl || null,
      coverImageUrl: currentRow.orgCoverImageUrl || null,
    },
    currentSquad,
    siblingSquads,
    players: teamPlayers,
  };

  return c.json(payload);
});

/**
 * 現在のクラブ（organizations）＆編成（teams）基本情報の更新
 */
liffAdminMgmtRouter.patch("/teams/current", async (c) => {
  const body = (await c.req.json()) as {
    teamId?: string;
    userId?: string;
    orgName?: string;
    orgShortName?: string;
    category?: string;
    foundedYear?: number | null;
    description?: string;
    squadName?: string;
    year?: number;
    managerName?: string;
    captainId?: string | null;
    homeGround?: string;
    tier?: string;
    teamType?: string;
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo) {
    return c.json({ success: true, isDemo: true, message: "チーム情報を保存しました（デモ）" });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const currentTeam = await db
    .select({ id: teams.id, organizationId: teams.organizationId, name: teams.name })
    .from(teams)
    .where(eq(teams.id, ctx.teamId))
    .get();

  if (!currentTeam) {
    return c.json({ success: false, error: "チームが見つかりません" }, 404);
  }

  let orgId = currentTeam.organizationId;
  const trimmedOrgName = (body.orgName || "").trim();
  const trimmedSquadName = (body.squadName || "").trim();

  if (!orgId) {
    orgId = crypto.randomUUID();
    await db.insert(organizations).values({
      id: orgId,
      name: trimmedOrgName || currentTeam.name,
      shortName: body.orgShortName ? body.orgShortName.trim() : null,
      category: (body.category || "gakudou").trim(),
      foundedYear:
        typeof body.foundedYear === "number" && Number.isFinite(body.foundedYear)
          ? body.foundedYear
          : null,
      description: body.description ? body.description.trim() : null,
      createdAt: new Date(),
    });
    await db
      .update(teams)
      .set({ organizationId: orgId })
      .where(eq(teams.id, ctx.teamId));
  } else {
    const orgUpdate: Partial<typeof organizations.$inferInsert> = {};
    if (trimmedOrgName) orgUpdate.name = trimmedOrgName;
    if (body.orgShortName !== undefined) {
      orgUpdate.shortName = body.orgShortName.trim() || null;
    }
    if (body.category !== undefined && body.category.trim()) {
      orgUpdate.category = body.category.trim();
    }
    if (body.foundedYear !== undefined) {
      orgUpdate.foundedYear =
        typeof body.foundedYear === "number" && Number.isFinite(body.foundedYear)
          ? body.foundedYear
          : null;
    }
    if (body.description !== undefined) {
      orgUpdate.description = body.description.trim() || null;
    }
    if (Object.keys(orgUpdate).length > 0) {
      await db
        .update(organizations)
        .set(orgUpdate)
        .where(eq(organizations.id, orgId));
    }
  }

  const teamUpdate: Partial<typeof teams.$inferInsert> = {};
  if (trimmedSquadName) teamUpdate.name = trimmedSquadName;
  if (typeof body.year === "number" && body.year >= 1950 && body.year <= 2100) {
    teamUpdate.year = body.year;
  }
  if (body.managerName !== undefined) {
    teamUpdate.managerName = body.managerName.trim() || null;
  }
  if (body.captainId !== undefined) {
    teamUpdate.captainId = body.captainId ? body.captainId.trim() : null;
  }
  if (body.homeGround !== undefined) {
    teamUpdate.homeGround = body.homeGround.trim() || null;
  }
  if (body.tier !== undefined) {
    teamUpdate.tier = body.tier.trim() || null;
  }
  if (body.teamType !== undefined) {
    teamUpdate.teamType = body.teamType === "practice" ? "practice" : "regular";
  }

  if (Object.keys(teamUpdate).length > 0) {
    await db.update(teams).set(teamUpdate).where(eq(teams.id, ctx.teamId));
  }

  return c.json({ success: true, message: "チーム・編成情報を更新しました" });
});

/**
 * 同一クラブ内に新しい編成（Bチーム・低学年・次年度編成等）を追加
 */
liffAdminMgmtRouter.post("/teams/squad", async (c) => {
  const body = (await c.req.json()) as {
    teamId?: string;
    userId?: string;
    userName?: string;
    name?: string;
    year?: number;
    tier?: string;
    teamType?: string;
    managerName?: string;
    homeGround?: string;
    copyStaffMembers?: boolean;
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  const squadName = (body.name || "").trim();
  if (!squadName) {
    return c.json({ success: false, error: "編成名を入力してください" }, 400);
  }

  if (ctx.isDemo) {
    return c.json({
      success: true,
      isDemo: true,
      squadId: "demo-team",
      message: `編成「${squadName}」を作成しました（デモ）`,
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const baseTeam = await db
    .select()
    .from(teams)
    .where(eq(teams.id, ctx.teamId))
    .get();
  if (!baseTeam) {
    return c.json({ success: false, error: "元のチームが見つかりません" }, 404);
  }

  const effectiveUserId =
    (body.userId || "").trim() ||
    extractHeaderUserId(c) ||
    ctx.access?.sessionUser?.id ||
    baseTeam.createdBy;
  const effectiveUserName =
    (body.userName || "").trim() ||
    extractHeaderUserName(c) ||
    ctx.access?.sessionUser?.name ||
    "管理者";

  const creatorUserId =
    (await ensureValidUserRow(c.env.DB, effectiveUserId, effectiveUserName)) ||
    baseTeam.createdBy;

  let orgId = baseTeam.organizationId;
  if (!orgId) {
    orgId = crypto.randomUUID();
    await db.insert(organizations).values({
      id: orgId,
      name: baseTeam.name,
      category: "gakudou",
      createdAt: new Date(),
    });
    await db
      .update(teams)
      .set({ organizationId: orgId })
      .where(eq(teams.id, baseTeam.id));
  }

  const newTeamId = crypto.randomUUID();
  const nextYear =
    typeof body.year === "number" && body.year >= 1950 && body.year <= 2100
      ? body.year
      : baseTeam.year || new Date().getFullYear();

  const existingSiblingOrders = await db
    .select({ sortOrder: teams.sortOrder })
    .from(teams)
    .where(eq(teams.organizationId, orgId))
    .all();
  const definedOrders = existingSiblingOrders
    .map((row) => row.sortOrder)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const nextSortOrder =
    definedOrders.length > 0 ? Math.max(...definedOrders) + 1 : null;

  await db.insert(teams).values({
    id: newTeamId,
    organizationId: orgId,
    name: squadName,
    year: nextYear,
    tier: body.tier ? body.tier.trim() : null,
    teamType: body.teamType === "practice" ? "practice" : "regular",
    managerName: body.managerName ? body.managerName.trim() : baseTeam.managerName,
    homeGround: body.homeGround ? body.homeGround.trim() : baseTeam.homeGround,
    scorebookSymbolRules: baseTeam.scorebookSymbolRules,
    scheduleDefaultTimes: baseTeam.scheduleDefaultTimes,
    sortOrder: nextSortOrder,
    createdBy: creatorUserId,
    createdAt: new Date(),
  });

  // 作成者本人 ＆ チーム全体連携ONメンバーの自動引き継ぎ ＆ オプションで現在の監督・IT管理・コーチ陣を引き継ぎ
  const addedUserIds = new Set<string>();
  if (creatorUserId) {
    addedUserIds.add(creatorUserId);
    await db.insert(teamMembers).values({
      id: `tm_${crypto.randomUUID().replace(/-/g, "")}`,
      teamId: newTeamId,
      userId: creatorUserId,
      name: effectiveUserName,
      memberType: "staff",
      role: "manager",
      status: "active",
      joinedAt: new Date(),
    });
  }

  // 🌐 既存編成で「チーム全体連携 ON」に設定されているメンバーを常に新編成へ自動連携
  const { addedOrgKeys } = await propagateOrgWideMembersToNewSquad(db, {
    organizationId: orgId,
    newTeamId,
    newTeamRolePermissionsJson: baseTeam.rolePermissionsJson,
    alreadyAddedUserIds: addedUserIds,
  });

  if (body.copyStaffMembers !== false) {
    const existingStaff = await db
      .select()
      .from(teamMembers)
      .where(
        and(eq(teamMembers.teamId, baseTeam.id), eq(teamMembers.status, "active"))
      )
      .all();

    for (const m of existingStaff) {
      if (m.isOrgWide && m.orgMemberKey && addedOrgKeys.has(m.orgMemberKey)) {
        continue;
      }
      const r = (m.role || "").toLowerCase();
      const subs = parseSubRolesList(m.subRoles);
      const isLeaderOrStaff =
        r === "admin" ||
        r === "manager" ||
        r === "coach" ||
        r === "scorer" ||
        r === "umpire" ||
        r === "staff" ||
        m.memberType === "staff" ||
        subs.some((sr) =>
          ["admin", "manager", "coach", "scorer", "umpire", "staff"].includes(
            sr.toLowerCase()
          )
        );
      if (!isLeaderOrStaff) continue;
      if (m.userId && addedUserIds.has(m.userId)) continue;
      if (m.userId) addedUserIds.add(m.userId);

      await db.insert(teamMembers).values({
        id: `tm_${crypto.randomUUID().replace(/-/g, "")}`,
        teamId: newTeamId,
        userId: m.userId,
        name: m.name,
        nameKana: m.nameKana,
        memberType: m.memberType,
        phone: m.phone,
        email: m.email,
        role: m.role,
        subRoles: m.subRoles,
        isOrgWide: false,
        orgMemberKey: null,
        isAttendanceTarget: isMemberAttendanceTargetFlag(m),
        attendanceGroup: m.attendanceGroup ?? null,
        status: "active",
        joinedAt: new Date(),
      });
    }
  }

  invalidateCallerTeamAccessBurstCache();
  return c.json({
    success: true,
    squadId: newTeamId,
    message: `新しい編成「${squadName}」を作成しました`,
  });
});

/**
 * 同一クラブ内チーム編成一覧のソート順を保存
 */
liffAdminMgmtRouter.put("/teams/sort-order", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    teamId?: string;
    userId?: string;
    orderedTeamIds?: unknown;
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;

  const rawOrderedIds = Array.isArray(body.orderedTeamIds)
    ? body.orderedTeamIds
        .map((id) => (typeof id === "string" ? id.trim() : ""))
        .filter((id) => id.length > 0)
    : [];

  if (rawOrderedIds.length === 0) {
    return c.json(
      { success: false, error: "並び替える編成IDリストが指定されていません" },
      400
    );
  }

  if (ctx.isDemo) {
    return c.json({
      success: true,
      isDemo: true,
      orderedTeamIds: Array.from(new Set(rawOrderedIds)),
      message: "チーム編成の並び順を保存しました（デモ）",
    });
  }

  if (!ctx.canManage) {
    return c.json(
      { success: false, error: "チーム編成の並び順を変更する権限がありません" },
      403
    );
  }

  const db = drizzle(c.env.DB);
  const currentTeamRow = await db
    .select({
      id: teams.id,
      organizationId: teams.organizationId,
    })
    .from(teams)
    .where(eq(teams.id, ctx.teamId))
    .get();

  if (!currentTeamRow) {
    return c.json({ success: false, error: "チームが見つかりません" }, 404);
  }

  const siblingRows = currentTeamRow.organizationId
    ? await db
        .select({
          id: teams.id,
          name: teams.name,
          year: teams.year,
          tier: teams.tier,
          sortOrder: teams.sortOrder,
          createdAt: teams.createdAt,
        })
        .from(teams)
        .where(eq(teams.organizationId, currentTeamRow.organizationId))
        .all()
    : await db
        .select({
          id: teams.id,
          name: teams.name,
          year: teams.year,
          tier: teams.tier,
          sortOrder: teams.sortOrder,
          createdAt: teams.createdAt,
        })
        .from(teams)
        .where(eq(teams.id, ctx.teamId))
        .all();

  const sortedExisting = sortSquadsByCustomOrder(siblingRows);
  const allowedIdSet = new Set(
    sortedExisting
      .filter((row) => row.id === ctx.teamId || Boolean(ctx.access?.canAccessTeam(row.id)))
      .map((row) => row.id)
  );

  const requestedValidIds: string[] = [];
  const seen = new Set<string>();
  for (const id of rawOrderedIds) {
    if (!allowedIdSet.has(id) || seen.has(id)) continue;
    seen.add(id);
    requestedValidIds.push(id);
  }

  if (requestedValidIds.length === 0) {
    return c.json(
      { success: false, error: "並び替え可能な同一クラブの編成が見つかりません" },
      400
    );
  }

  // リクエストに含まれなかった同一クラブ編成は既存順のまま後ろへ配置して連番を安定化
  const finalOrderedIds = [
    ...requestedValidIds,
    ...sortedExisting
      .map((row) => row.id)
      .filter((id) => !seen.has(id)),
  ];

  await Promise.all(
    finalOrderedIds.map((squadId, index) =>
      db
        .update(teams)
        .set({ sortOrder: index })
        .where(eq(teams.id, squadId))
    )
  );

  invalidateCallerTeamAccessBurstCache();
  return c.json({
    success: true,
    orderedTeamIds: finalOrderedIds,
    message: "チーム編成の並び順を保存しました",
  });
});

/**
 * 編成（teams）の削除（クラブ最後の1編成や現在選択中の試合あり編成の誤削除を防止）
 */
liffAdminMgmtRouter.delete("/teams/squad/:squadId", async (c) => {
  const squadId = c.req.param("squadId");
  const teamId = c.req.query("teamId") || "";
  const userId = c.req.query("userId");

  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo || squadId.startsWith("demo-")) {
    return c.json({ success: true, isDemo: true, message: "編成を削除しました（デモ）" });
  }
  if (!ctx.canManage || !ctx.access?.canManageTeamId(squadId)) {
    return c.json({ success: false, error: "この編成を削除する権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const targetSquad = await db
    .select()
    .from(teams)
    .where(eq(teams.id, squadId))
    .get();
  if (!targetSquad) {
    return c.json({ success: false, error: "編成が見つかりません" }, 404);
  }

  if (targetSquad.organizationId) {
    const siblings = await db
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.organizationId, targetSquad.organizationId))
      .all();
    if (siblings.length <= 1) {
      return c.json(
        {
          success: false,
          error: "クラブ内の最後の1編成は削除できません。",
        },
        400
      );
    }
  }

  const matchRows = await db
    .select({ id: matches.id })
    .from(matches)
    .where(eq(matches.teamId, squadId))
    .limit(1)
    .all();
  if (matchRows.length > 0) {
    return c.json(
      {
        success: false,
        error:
          "試合記録が登録されている編成は誤消失防止のため直接削除できません。先に試合データを削除するか年度保管として残してください。",
      },
      400
    );
  }

  // R2 添付・画像アセットおよび全子テーブルの孤立防止クリーンアップ
  try {
    const [
      squadPlayers,
      squadNotices,
      squadDocs,
      squadRules,
      squadLinks,
      squadPhotos,
      squadMatches,
      squadSpecialEvents,
      squadFeeEvents,
    ] = await Promise.all([
      db
        .select({
          profileImageUrl: players.profileImageUrl,
          profileDetails: players.profileDetails,
        })
        .from(players)
        .where(eq(players.teamId, squadId))
        .all()
        .catch(() => []),
      db
        .select({ imageUrl: teamNotices.imageUrl, pdfUrl: teamNotices.pdfUrl })
        .from(teamNotices)
        .where(eq(teamNotices.teamId, squadId))
        .all()
        .catch(() => []),
      db
        .select({ fileUrl: teamDocuments.fileUrl })
        .from(teamDocuments)
        .where(eq(teamDocuments.teamId, squadId))
        .all()
        .catch(() => []),
      db
        .select({ imageUrl: teamRules.imageUrl, pdfUrl: teamRules.pdfUrl })
        .from(teamRules)
        .where(eq(teamRules.teamId, squadId))
        .all()
        .catch(() => []),
      db
        .select({ imageUrl: teamLinks.imageUrl })
        .from(teamLinks)
        .where(eq(teamLinks.teamId, squadId))
        .all()
        .catch(() => []),
      db
        .select({
          thumbKey: galleryPhotos.thumbKey,
          webKey: galleryPhotos.webKey,
          originalKey: galleryPhotos.originalKey,
        })
        .from(galleryPhotos)
        .where(eq(galleryPhotos.teamId, squadId))
        .all()
        .catch(() => []),
      db
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.teamId, squadId))
        .all()
        .catch(() => []),
      db
        .select({ paymentConfigJson: teamSpecialEvents.paymentConfigJson })
        .from(teamSpecialEvents)
        .where(eq(teamSpecialEvents.teamId, squadId))
        .all()
        .catch(() => []),
      db
        .select({ paypayConfigJson: teamFeeEvents.paypayConfigJson })
        .from(teamFeeEvents)
        .where(eq(teamFeeEvents.teamId, squadId))
        .all()
        .catch(() => []),
    ]);

    const snapshotUrls: Array<string | null | undefined> = [];
    const squadMatchIds = squadMatches.map((m) => m.id);
    for (let i = 0; i < squadMatchIds.length; i += 80) {
      const chunk = squadMatchIds.slice(i, i + 80);
      const snaps = await db
        .select({
          topImageUrl: matchScorebookSnapshots.topImageUrl,
          bottomImageUrl: matchScorebookSnapshots.bottomImageUrl,
        })
        .from(matchScorebookSnapshots)
        .where(inArray(matchScorebookSnapshots.matchId, chunk))
        .all()
        .catch(() => []);
      for (const s of snaps) {
        snapshotUrls.push(s.topImageUrl, s.bottomImageUrl);
      }
    }

    const r2Urls: Array<string | null | undefined> = [
      targetSquad.scorebookLegendUrl,
      ...snapshotUrls,
    ];
    for (const p of squadPlayers) {
      r2Urls.push(p.profileImageUrl);
      const details = parsePlayerProfileDetails(p.profileDetails);
      if (details.actionImageUrl) {
        r2Urls.push(details.actionImageUrl);
      }
    }
    for (const n of squadNotices) r2Urls.push(n.imageUrl, n.pdfUrl);
    for (const d of squadDocs) r2Urls.push(d.fileUrl);
    for (const r of squadRules) {
      r2Urls.push(r.imageUrl, r.pdfUrl);
    }
    for (const l of squadLinks) r2Urls.push(l.imageUrl);
    for (const se of squadSpecialEvents) {
      if (!se.paymentConfigJson) continue;
      try {
        const parsed = JSON.parse(se.paymentConfigJson) as { paypayQrImageUrl?: unknown };
        if (typeof parsed?.paypayQrImageUrl === "string" && parsed.paypayQrImageUrl.trim()) {
          r2Urls.push(parsed.paypayQrImageUrl.trim());
        }
      } catch {
        // ignore invalid json
      }
    }
    for (const fe of squadFeeEvents) {
      if (!fe.paypayConfigJson) continue;
      try {
        const parsed = JSON.parse(fe.paypayConfigJson) as { paypayQrImageUrl?: unknown };
        if (typeof parsed?.paypayQrImageUrl === "string" && parsed.paypayQrImageUrl.trim()) {
          r2Urls.push(parsed.paypayQrImageUrl.trim());
        }
      } catch {
        // ignore invalid json
      }
    }

    const bucket = c.env.BUCKET;
    await deleteR2UrlsSafely(bucket, r2Urls);

    if (bucket && squadPhotos.length > 0) {
      const rawGalleryKeys = new Set<string>();
      for (const ph of squadPhotos) {
        for (const k of [ph.thumbKey, ph.webKey, ph.originalKey]) {
          if (k && !k.includes("..")) rawGalleryKeys.add(k);
        }
      }
      const keyList = Array.from(rawGalleryKeys);
      for (let i = 0; i < keyList.length; i += 500) {
        const chunk = keyList.slice(i, i + 500);
        await bucket.delete(chunk).catch(async () => {
          for (const singleKey of chunk) {
            await bucket.delete(singleKey).catch(() => null);
          }
        });
      }
      await purgeR2EdgeCacheKeys(keyList);
    }

    const safeRun = async (fn: () => Promise<unknown>): Promise<void> => {
      try {
        await fn();
      } catch {
        // Optional table may not exist in older local DBs
      }
    };

    await safeRun(() => db.delete(teamNoticeReads).where(eq(teamNoticeReads.teamId, squadId)));
    await safeRun(() => db.delete(teamNotices).where(eq(teamNotices.teamId, squadId)));
    await safeRun(() => db.delete(teamFeeRecords).where(eq(teamFeeRecords.teamId, squadId)));
    await safeRun(() => db.delete(teamFeeEvents).where(eq(teamFeeEvents.teamId, squadId)));
    await safeRun(() => db.delete(teamUmpireProfiles).where(eq(teamUmpireProfiles.teamId, squadId)));
    await safeRun(() => db.delete(matchUmpirePlans).where(eq(matchUmpirePlans.teamId, squadId)));
    await safeRun(() => db.delete(umpireDispatchRecords).where(eq(umpireDispatchRecords.teamId, squadId)));
    await safeRun(() =>
      db.delete(teamSpecialEventResponses).where(eq(teamSpecialEventResponses.teamId, squadId))
    );
    await safeRun(() => db.delete(teamSpecialEvents).where(eq(teamSpecialEvents.teamId, squadId)));
    await safeRun(() => db.delete(baseballBoardRooms).where(eq(baseballBoardRooms.teamId, squadId)));

    await safeRun(() =>
      db.run(
        sql`DELETE FROM event_equipments WHERE event_id IN (SELECT id FROM events WHERE team_id = ${squadId}) OR equipment_id IN (SELECT id FROM team_equipments WHERE team_id = ${squadId})`
      )
    );
    await safeRun(() => db.delete(teamEquipments).where(eq(teamEquipments.teamId, squadId)));
    await safeRun(() => db.delete(carpoolLiveLocations).where(eq(carpoolLiveLocations.teamId, squadId)));
    await safeRun(() =>
      db.run(
        sql`DELETE FROM event_carpool_riders WHERE carpool_id IN (SELECT id FROM event_carpools WHERE event_id IN (SELECT id FROM events WHERE team_id = ${squadId}))`
      )
    );
    await safeRun(() =>
      db.run(sql`DELETE FROM event_carpool_settings WHERE event_id IN (SELECT id FROM events WHERE team_id = ${squadId})`)
    );
    await safeRun(() =>
      db.run(sql`DELETE FROM event_carpools WHERE event_id IN (SELECT id FROM events WHERE team_id = ${squadId})`)
    );
    await safeRun(() =>
      db.run(sql`DELETE FROM attendances WHERE event_id IN (SELECT id FROM events WHERE team_id = ${squadId})`)
    );
    await safeRun(() => db.delete(events).where(eq(events.teamId, squadId)));

    await safeRun(() => db.delete(galleryPhotos).where(eq(galleryPhotos.teamId, squadId)));
    await safeRun(() => db.delete(galleryAlbums).where(eq(galleryAlbums.teamId, squadId)));
    await safeRun(() => db.delete(playerConditionPeriods).where(eq(playerConditionPeriods.teamId, squadId)));
    await safeRun(() => db.delete(parentChildRelations).where(eq(parentChildRelations.teamId, squadId)));
    await safeRun(() => db.delete(memberCars).where(eq(memberCars.teamId, squadId)));
    await safeRun(() =>
      db.run(sql`DELETE FROM team_group_members WHERE group_id IN (SELECT id FROM team_groups WHERE team_id = ${squadId})`)
    );
    await safeRun(() => db.delete(teamGroups).where(eq(teamGroups.teamId, squadId)));
    await safeRun(() => db.delete(teamDocuments).where(eq(teamDocuments.teamId, squadId)));
    await safeRun(() => db.delete(teamRules).where(eq(teamRules.teamId, squadId)));
    await safeRun(() => db.delete(teamLinks).where(eq(teamLinks.teamId, squadId)));
    await safeRun(() => db.delete(relatedTeams).where(eq(relatedTeams.teamId, squadId)));
    await safeRun(() => db.delete(teamFaqs).where(eq(teamFaqs.teamId, squadId)));

    await safeRun(() => db.delete(matchLiveReports).where(eq(matchLiveReports.teamId, squadId)));
    await safeRun(() =>
      db.run(sql`DELETE FROM match_scorebook_snapshots WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${squadId})`)
    );
    await safeRun(() =>
      db.run(sql`DELETE FROM match_undo_histories WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${squadId})`)
    );
    await safeRun(() =>
      db.run(sql`DELETE FROM play_logs WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${squadId})`)
    );
    await safeRun(() =>
      db.run(sql`DELETE FROM base_advances WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${squadId})`)
    );
    await safeRun(() =>
      db.run(
        sql`DELETE FROM pitches WHERE at_bat_id IN (SELECT id FROM at_bats WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${squadId}))`
      )
    );
    await safeRun(() =>
      db.run(sql`DELETE FROM at_bats WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${squadId})`)
    );
    await safeRun(() =>
      db.run(sql`DELETE FROM match_lineups WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${squadId})`)
    );
    await safeRun(() => db.delete(matches).where(eq(matches.teamId, squadId)));
    await safeRun(() => db.delete(venues).where(eq(venues.teamId, squadId)));
    await safeRun(() => db.delete(tournaments).where(eq(tournaments.teamId, squadId)));
    await safeRun(() => db.delete(lineupTemplates).where(eq(lineupTemplates.teamId, squadId)));
    await safeRun(() => db.delete(players).where(eq(players.teamId, squadId)));
    await safeRun(() => db.delete(teamRoleSettings).where(eq(teamRoleSettings.teamId, squadId)));
    await safeRun(() => db.delete(teamMembers).where(eq(teamMembers.teamId, squadId)));
  } catch (cleanupErr) {
    console.warn("[DELETE /teams/squad/:squadId] cleanup warning:", cleanupErr);
  }

  await db.delete(teams).where(eq(teams.id, squadId));
  invalidateCallerTeamAccessBurstCache();
  return c.json({ success: true, message: `編成「${targetSquad.name}」を削除しました` });
});

/**
 * 新しいクラブ（organizations）＋初期編成（teams）の新規立ち上げ
 * （未所属のLINEログイン済みユーザーが自分のチームを立ち上げるケースにも対応）
 */
liffAdminMgmtRouter.post("/create-club", async (c) => {
  await ensureAllSchemasOnce(c.env.DB);
  const body = (await c.req.json()) as {
    userId?: string;
    userName?: string;
    orgName?: string;
    orgShortName?: string;
    category?: string;
    squadName?: string;
    year?: number;
    homeGround?: string;
  };

  const orgName = (body.orgName || "").trim();
  const squadName = (body.squadName || `${new Date().getFullYear()}年度 Aチーム`).trim();
  if (!orgName) {
    return c.json({ success: false, error: "チーム（クラブ）名を入力してください" }, 400);
  }

  const access = await resolveCallerTeamAccess(c);
  if (!access.isAuthenticated || !access.primaryUserId) {
    return c.json(
      {
        success: false,
        error: "新しいチームを作成するにはLINEログインが必要です。",
      },
      401
    );
  }
  if (!access.isSystemAdmin) {
    return c.json(
      {
        success: false,
        error:
          "現在、新規チームの作成は招待制（システム管理者限定）となっています。所属チームへの参加は招待コードをご利用ください。",
      },
      403
    );
  }
  const rawUserId = access.primaryUserId;
  const rawUserName =
    (body.userName || "").trim() ||
    access.primaryUserName ||
    extractHeaderUserName(c) ||
    access.sessionUser?.name ||
    "代表・監督";

  const validUserId = await ensureValidUserRow(c.env.DB, rawUserId, rawUserName);
  if (!validUserId) {
    return c.json(
      {
        success: false,
        error: "新しいチームを作成するにはLINEログインが必要です。",
      },
      401
    );
  }

  const db = drizzle(c.env.DB);
  const orgId = crypto.randomUUID();
  const newTeamId = crypto.randomUUID();
  const yearVal =
    typeof body.year === "number" && body.year >= 1950 && body.year <= 2100
      ? body.year
      : new Date().getFullYear();

  await db.insert(organizations).values({
    id: orgId,
    name: orgName,
    shortName: body.orgShortName ? body.orgShortName.trim() : null,
    category: (body.category || "gakudou").trim(),
    createdAt: new Date(),
  });

  await db.insert(organizationMembers).values({
    id: crypto.randomUUID(),
    organizationId: orgId,
    userId: validUserId,
    role: "OWNER",
    status: "active",
    createdAt: new Date(),
  });

  await db.insert(teams).values({
    id: newTeamId,
    organizationId: orgId,
    name: squadName,
    year: yearVal,
    homeGround: body.homeGround ? body.homeGround.trim() : null,
    teamType: "regular",
    createdBy: validUserId,
    createdAt: new Date(),
  });

  await db.insert(teamMembers).values({
    id: `tm_${crypto.randomUUID().replace(/-/g, "")}`,
    teamId: newTeamId,
    userId: validUserId,
    name: rawUserName,
    memberType: "staff",
    role: "manager",
    subRoles: JSON.stringify(["admin"]),
    status: "active",
    joinedAt: new Date(),
  });

  return c.json({
    success: true,
    orgId,
    teamId: newTeamId,
    displayName: `${orgName} ${squadName}`.trim(),
    message: `新しいクラブ「${orgName}」を作成しました！`,
  });
});

// =========================================================
// 2. 車両・マイクロバス管理 API (/cars)
// =========================================================

liffAdminMgmtRouter.get("/cars", async (c) => {
  const teamId = c.req.query("teamId") || "demo-team";
  const userId = c.req.query("userId");
  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;

  if (ctx.isDemo) {
    const demoCars: AdminCarItem[] = [
      {
        id: "demo-bus-1",
        teamId: "demo-team",
        ownerId: null,
        ownerName: null,
        ownerId2: null,
        ownerName2: null,
        name: "チーム マイクロバス 1号",
        color: "ホワイト×ネイビー",
        colorCode: "#1e3a8a",
        numberPlate: "・・29",
        capacity: 24,
        fuelEfficiency: 7,
        carType: "bus",
      },
      {
        id: "demo-car-cargo-shared",
        teamId: "demo-team",
        ownerId: null,
        ownerName: null,
        ownerId2: null,
        ownerName2: null,
        name: "チーム道具車（ハイエース）",
        color: "シルバー",
        colorCode: "#94a3b8",
        numberPlate: "・・55",
        capacity: 2,
        fuelEfficiency: 9,
        carType: "cargo",
      },
      {
        id: "demo-car-cargo-1",
        teamId: "demo-team",
        ownerId: "demo-mem-3",
        ownerName: "高橋 コーチ",
        ownerId2: null,
        ownerName2: null,
        name: "軽バン（防具・バット積載）",
        color: "ホワイト",
        colorCode: "#f8fafc",
        numberPlate: "56-78",
        capacity: 1,
        fuelEfficiency: 14,
        carType: "cargo",
      },
      {
        id: "demo-car-1",
        teamId: "demo-team",
        ownerId: "demo-mem-4",
        ownerName: "伊藤 父",
        ownerId2: "demo-mem-5",
        ownerName2: "伊藤 母",
        name: "セレナ",
        color: "パールホワイト",
        colorCode: "#e2e8f0",
        numberPlate: "12-34",
        capacity: 6,
        fuelEfficiency: 12,
        carType: "normal",
      },
    ];
    const payload: AdminCarsResponse = {
      success: true,
      isDemo: true,
      canManage: true,
      myRole: "admin",
      cars: demoCars,
      adultMembers: [
        { memberId: "demo-mem-1", name: "田中 監督", role: "manager", memberType: "staff" },
        { memberId: "demo-mem-3", name: "高橋 コーチ", role: "coach", memberType: "staff" },
        { memberId: "demo-mem-4", name: "伊藤 父", role: "parent", memberType: "parent" },
        { memberId: "demo-mem-5", name: "伊藤 母", role: "parent", memberType: "parent" },
      ],
      summary: {
        totalCars: 4,
        busCount: 1,
        cargoCount: 2,
        normalCount: 1,
        sharedCount: 2,
        totalCapacity: 33,
      },
    };
    return c.json(payload);
  }

  const db = drizzle(c.env.DB);
  const owner2Alias = alias(teamMembers, "owner2");

  const [carRows, memberRows] = await Promise.all([
    db
      .select({
        id: memberCars.id,
        teamId: memberCars.teamId,
        ownerId: memberCars.ownerId,
        ownerName: teamMembers.name,
        ownerId2: memberCars.ownerId2,
        ownerName2: owner2Alias.name,
        name: memberCars.name,
        color: memberCars.color,
        colorCode: memberCars.colorCode,
        numberPlate: memberCars.numberPlate,
        capacity: memberCars.capacity,
        fuelEfficiency: memberCars.fuelEfficiency,
        carType: memberCars.carType,
      })
      .from(memberCars)
      .leftJoin(teamMembers, eq(memberCars.ownerId, teamMembers.id))
      .leftJoin(owner2Alias, eq(memberCars.ownerId2, owner2Alias.id))
      .where(eq(memberCars.teamId, ctx.teamId))
      .all(),
    db
      .select({
        memberId: teamMembers.id,
        name: teamMembers.name,
        role: teamMembers.role,
        memberType: teamMembers.memberType,
        status: teamMembers.status,
      })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, ctx.teamId))
      .all(),
  ]);

  const typeOrder: Record<AdminCarType, number> = {
    bus: 0,
    cargo: 1,
    normal: 2,
  };

  const cars: AdminCarItem[] = carRows
    .map((r) => {
      const sanitizedType = sanitizeCarType(r.carType);
      const rawCap =
        r.capacity !== null && r.capacity !== undefined
          ? Number(r.capacity)
          : NaN;
      const defaultCap = sanitizedType === "bus" ? 20 : 4;
      return {
        id: r.id,
        teamId: r.teamId,
        ownerId: r.ownerId || null,
        ownerName: r.ownerName || null,
        ownerId2: r.ownerId2 || null,
        ownerName2: r.ownerName2 || null,
        name: r.name,
        color: r.color || null,
        colorCode: r.colorCode || null,
        numberPlate: r.numberPlate || null,
        capacity: Number.isFinite(rawCap) ? Math.max(0, rawCap) : defaultCap,
        fuelEfficiency: Number(r.fuelEfficiency) || 10,
        carType: sanitizedType,
      };
    })
    .sort((a, b) => {
      const diff = typeOrder[a.carType] - typeOrder[b.carType];
      if (diff !== 0) return diff;
      const aShared = !a.ownerId;
      const bShared = !b.ownerId;
      if (aShared !== bShared) return aShared ? -1 : 1;
      return (a.ownerName || a.name).localeCompare(b.ownerName || b.name, "ja");
    });

  const adultMembers = memberRows
    .filter(
      (m) =>
        m.status === "active" &&
        m.memberType !== "player" &&
        Boolean(m.name && m.name.trim())
    )
    .map((m) => ({
      memberId: m.memberId,
      name: (m.name || "").trim(),
      role: m.role,
      memberType: m.memberType,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));

  const summary = {
    totalCars: cars.length,
    busCount: cars.filter((x) => x.carType === "bus").length,
    cargoCount: cars.filter((x) => x.carType === "cargo").length,
    normalCount: cars.filter((x) => x.carType === "normal").length,
    sharedCount: cars.filter((x) => !x.ownerId).length,
    totalCapacity: cars.reduce((sum, x) => sum + x.capacity, 0),
  };

  const payload: AdminCarsResponse = {
    success: true,
    isDemo: false,
    canManage: ctx.canManage,
    myRole: ctx.myRole,
    cars,
    adultMembers,
    summary,
  };

  return c.json(payload);
});

liffAdminMgmtRouter.post("/cars", async (c) => {
  const body = (await c.req.json()) as {
    id?: string | null;
    teamId?: string;
    userId?: string;
    ownerId?: string | null;
    ownerId2?: string | null;
    name?: string;
    color?: string | null;
    colorCode?: string | null;
    numberPlate?: string | null;
    capacity?: number;
    fuelEfficiency?: number;
    carType?: AdminCarType;
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  const carName = (body.name || "").trim();
  if (!carName) {
    return c.json({ success: false, error: "車両名を入力してください" }, 400);
  }

  if (ctx.isDemo) {
    return c.json({
      success: true,
      isDemo: true,
      message: body.id ? "車両情報を更新しました（デモ）" : "車両を登録しました（デモ）",
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const carType = sanitizeCarType(body.carType);
  const rawOwner1 =
    body.ownerId && body.ownerId !== "__shared__" ? body.ownerId.trim() : "";
  const rawOwner2 =
    rawOwner1 &&
    body.ownerId2 &&
    body.ownerId2 !== "__none__" &&
    body.ownerId2 !== rawOwner1
      ? body.ownerId2.trim()
      : "";

  const minCap = carType === "cargo" ? 0 : 1;
  const parsedCap =
    body.capacity !== undefined && body.capacity !== null
      ? Number(body.capacity)
      : NaN;
  const defaultCap = carType === "bus" ? 20 : 4;
  const capacity = Math.min(
    60,
    Math.max(
      minCap,
      Number.isFinite(parsedCap) ? Math.trunc(parsedCap) : defaultCap
    )
  );
  const fuelEfficiency = Math.min(50, Math.max(1, Number(body.fuelEfficiency) || 10));

  const db = drizzle(c.env.DB);
  const ownersToCheck = [rawOwner1, rawOwner2].filter(Boolean);
  if (ownersToCheck.length > 0) {
    const validOwners = await db
      .select({ id: teamMembers.id })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.teamId, ctx.teamId),
          inArray(teamMembers.id, ownersToCheck)
        )
      )
      .all();
    const validOwnerSet = new Set(validOwners.map((m) => m.id));
    if (ownersToCheck.some((oid) => !validOwnerSet.has(oid))) {
      return c.json(
        { success: false, error: "指定された所有者がこのチームに存在しません" },
        400
      );
    }
  }

  const values = {
    teamId: ctx.teamId,
    ownerId: rawOwner1 || null,
    ownerId2: rawOwner2 || null,
    name: carName,
    color: body.color ? body.color.trim() || null : null,
    colorCode: body.colorCode ? body.colorCode.trim() || null : null,
    numberPlate: body.numberPlate ? body.numberPlate.trim() || null : null,
    capacity,
    fuelEfficiency,
    carType,
  };

  if (body.id) {
    await db
      .update(memberCars)
      .set(values)
      .where(and(eq(memberCars.id, body.id), eq(memberCars.teamId, ctx.teamId)));
    return c.json({ success: true, message: "車両情報を更新しました" });
  }

  const newId = `car_${crypto.randomUUID().replace(/-/g, "")}`;
  await db.insert(memberCars).values({
    id: newId,
    ...values,
  });

  return c.json({ success: true, id: newId, message: "車両を登録しました" });
});

liffAdminMgmtRouter.delete("/cars/:carId", async (c) => {
  const carId = c.req.param("carId");
  const teamId = c.req.query("teamId") || "";
  const userId = c.req.query("userId");

  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo || carId.startsWith("demo-")) {
    return c.json({ success: true, isDemo: true, message: "車両を削除しました（デモ）" });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const existingCar = await db
    .select({ id: memberCars.id })
    .from(memberCars)
    .where(and(eq(memberCars.id, carId), eq(memberCars.teamId, ctx.teamId)))
    .get();
  if (!existingCar) {
    return c.json({ success: false, error: "車両が見つかりません" }, 404);
  }

  await db.batch([
    db
      .update(attendances)
      .set({ carId: null })
      .where(eq(attendances.carId, carId)),
    db
      .update(eventCarpools)
      .set({ carId: null })
      .where(eq(eventCarpools.carId, carId)),
    db
      .update(teamEquipments)
      .set({ defaultCarId: null })
      .where(
        and(
          eq(teamEquipments.teamId, ctx.teamId),
          eq(teamEquipments.defaultCarId, carId)
        )
      ),
    db
      .delete(memberCars)
      .where(and(eq(memberCars.id, carId), eq(memberCars.teamId, ctx.teamId))),
  ]);

  return c.json({ success: true, message: "車両を削除しました" });
});

// =========================================================
// 3. 権限・役職・マルチロール管理 API (/roles)
// =========================================================

liffAdminMgmtRouter.get("/roles", async (c) => {
  const teamId = c.req.query("teamId") || "demo-team";
  const userId = c.req.query("userId");
  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;

  if (ctx.isDemo) {
    const payload: AdminRolesResponse = {
      success: true,
      isDemo: true,
      canManage: true,
      myRole: "admin",
      members: [
        {
          memberId: "demo-mem-1",
          userId: "user-1",
          name: "田中 監督",
          nameKana: "タナカ カントク",
          memberType: "staff",
          phone: "090-0000-1111",
          email: "",
          role: "manager",
          subRoles: ["scorer"],
          subLabel: "総監督",
          status: "active",
          isLineLinked: true,
          isOrgWide: true,
          orgMemberKey: "demo-org-key-1",
          isAttendanceTarget: true,
          attendanceGroup: "auto",
        },
        {
          memberId: "demo-mem-2",
          userId: "user-2",
          name: "山田 事務局",
          nameKana: "ヤマダ ジムキョク",
          memberType: "staff",
          phone: "090-0000-2222",
          email: "",
          role: "admin",
          subRoles: ["parent"],
          subLabel: "チーム管理",
          status: "active",
          isLineLinked: true,
          isOrgWide: true,
          orgMemberKey: "demo-org-key-2",
          isAttendanceTarget: false,
          attendanceGroup: "none",
        },
        {
          memberId: "demo-mem-3",
          userId: "user-3",
          name: "高橋 コーチ",
          nameKana: "タカハシ コーチ",
          memberType: "staff",
          phone: "090-0000-3333",
          email: "",
          role: "coach",
          subRoles: ["parent", "scorer"],
          subLabel: "1班",
          status: "active",
          isLineLinked: true,
          isOrgWide: false,
          orgMemberKey: null,
          isAttendanceTarget: true,
          attendanceGroup: "staff",
        },
        {
          memberId: "demo-mem-4",
          userId: null,
          name: "伊藤 保護者",
          nameKana: "イトウ ホゴシャ",
          memberType: "parent",
          phone: "",
          email: "",
          role: "parent",
          subRoles: ["staff"],
          subLabel: "2班",
          status: "active",
          isLineLinked: false,
          isOrgWide: false,
          orgMemberKey: null,
          isAttendanceTarget: true,
          attendanceGroup: "auto",
        },
      ],
      roleSettings: [
        { role: "manager", customLabel: "監督・代表" },
        { role: "staff", customLabel: "事務局・役員" },
      ],
      roleDefinitions: parseTeamRoleDefinitions(null, [
        { role: "manager", customLabel: "監督・代表" },
        { role: "staff", customLabel: "事務局・役員" },
      ]),
    };
    return c.json(payload);
  }

  const db = drizzle(c.env.DB);
  const [teamRow, memberRows, roleRows] = await Promise.all([
    db
      .select({
        memberSubLabels: teams.memberSubLabels,
        rolePermissionsJson: teams.rolePermissionsJson,
      })
      .from(teams)
      .where(eq(teams.id, ctx.teamId))
      .get(),
    db
      .select()
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.status, "active")))
      .orderBy(desc(teamMembers.joinedAt))
      .all(),
    db
      .select({
        role: teamRoleSettings.role,
        customLabel: teamRoleSettings.customLabel,
      })
      .from(teamRoleSettings)
      .where(eq(teamRoleSettings.teamId, ctx.teamId))
      .all()
      .catch(() => []),
  ]);

  const roleDefinitions = parseTeamRoleDefinitions(
    teamRow?.rolePermissionsJson,
    roleRows
  );
  const validRoleSet = new Set<string>(
    roleDefinitions.map((d) => d.role.toLowerCase())
  );
  const rolePriority: Record<string, number> = {};
  for (const def of roleDefinitions) {
    rolePriority[def.role.toLowerCase()] = def.priority;
  }

  const subLabelsMap = parseSubLabelsMap(teamRow?.memberSubLabels);

  const members: AdminRoleMemberItem[] = memberRows
    .map((m) => {
      const normRole = (m.role || "parent").toLowerCase();
      const safeRole = validRoleSet.has(normRole) ? normRole : "parent";
      const subs = parseSubRolesList(m.subRoles)
        .map((s) => s.toLowerCase())
        .filter((s) => validRoleSet.has(s) && s !== safeRole);
      return {
        memberId: m.id,
        userId: ctx.canManage ? m.userId || null : null,
        name: m.name || "名称未設定",
        nameKana: m.nameKana || "",
        memberType: m.memberType || "parent",
        phone: ctx.canManage ? m.phone || "" : "",
        email: ctx.canManage ? m.email || "" : "",
        role: safeRole,
        subRoles: Array.from(new Set(subs)),
        subLabel: subLabelsMap[m.id] || "",
        status: m.status,
        isLineLinked: Boolean(m.userId),
        isOrgWide: isMemberOrgWideFlag(m),
        orgMemberKey: m.orgMemberKey || null,
        isAttendanceTarget: isMemberAttendanceTargetFlag(m),
        attendanceGroup: normalizeAttendanceGroupOverride(
          m.attendanceGroup,
          m.isAttendanceTarget
        ),
      };
    })
    .sort((a, b) => {
      const pa = rolePriority[a.role] ?? 99;
      const pb = rolePriority[b.role] ?? 99;
      if (pa !== pb) return pa - pb;
      return a.name.localeCompare(b.name, "ja");
    });

  const payload: AdminRolesResponse = {
    success: true,
    isDemo: false,
    canManage: ctx.canManage,
    myRole: ctx.myRole,
    members,
    roleSettings: roleDefinitions
      .filter((d) => !d.isBuiltin || Boolean(d.customLabel))
      .map((d) => ({
        role: d.role,
        customLabel: d.isBuiltin ? d.customLabel : d.label,
      })),
    roleDefinitions,
  };

  return c.json(payload);
});

/**
 * メンバーの新規手動追加 または 権限・兼務ロール・連携範囲・出欠対象・基本情報の更新
 */
liffAdminMgmtRouter.post("/roles/member", async (c) => {
  const body = (await c.req.json()) as {
    teamId?: string;
    userId?: string;
    memberId?: string | null;
    name?: string;
    nameKana?: string;
    memberType?: string;
    phone?: string;
    email?: string;
    role?: string;
    subRoles?: string[];
    subLabel?: string;
    childIds?: string[];
    selfPlayerId?: string | null;
    isOrgWide?: boolean;
    isAttendanceTarget?: boolean;
    attendanceGroup?: string;
    defaultOtherSquadsAttendanceTarget?: boolean;
    siblingAttendanceTargets?: Record<string, boolean>;
    removeFromSiblingSquads?: boolean;
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo) {
    return c.json({
      success: true,
      isDemo: true,
      message: body.memberId
        ? "メンバー設定を更新しました（デモ）"
        : "メンバーを事前登録しました（デモ）",
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const [teamRow, roleRows] = await Promise.all([
    db
      .select({
        organizationId: teams.organizationId,
        memberSubLabels: teams.memberSubLabels,
        rolePermissionsJson: teams.rolePermissionsJson,
      })
      .from(teams)
      .where(eq(teams.id, ctx.teamId))
      .get(),
    db
      .select({
        role: teamRoleSettings.role,
        customLabel: teamRoleSettings.customLabel,
      })
      .from(teamRoleSettings)
      .where(eq(teamRoleSettings.teamId, ctx.teamId))
      .all()
      .catch(() => []),
  ]);

  const roleDefinitions = parseTeamRoleDefinitions(
    teamRow?.rolePermissionsJson,
    roleRows
  );
  const validRoleSet = new Set<string>(
    roleDefinitions.map((d) => d.role.toLowerCase())
  );

  const primaryRole = (body.role || "parent").trim().toLowerCase();
  const safePrimaryRole = validRoleSet.has(primaryRole) ? primaryRole : "parent";
  const safeSubRoles = Array.isArray(body.subRoles)
    ? Array.from(
        new Set(
          body.subRoles
            .map((s) => String(s).trim().toLowerCase())
            .filter((s) => validRoleSet.has(s) && s !== safePrimaryRole)
        )
      )
    : [];
  const siblingAttendanceOverrides = normalizeSiblingAttendanceOverrides(
    body.siblingAttendanceTargets
  );

  if (body.memberId) {
    // 最後のチーム管理権限メンバーが0名になる変更をブロック
    const allActive = await db
      .select()
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.status, "active")))
      .all();

    const target = allActive.find((m) => m.id === body.memberId);
    if (!target) {
      return c.json({ success: false, error: "対象メンバーが見つかりません" }, 404);
    }

    const willStillHaveManager = allActive.some((m) => {
      if (m.id === body.memberId) {
        return (
          Boolean(m.userId) &&
          evaluateEffectiveRolePermissions(
            safePrimaryRole,
            safeSubRoles,
            roleDefinitions
          ).canManageTeam
        );
      }
      return (
        Boolean(m.userId) &&
        evaluateEffectiveRolePermissions(
          m.role,
          parseSubRolesList(m.subRoles),
          roleDefinitions
        ).canManageTeam
      );
    });

    if (
      target.userId &&
      evaluateEffectiveRolePermissions(
        target.role,
        parseSubRolesList(target.subRoles),
        roleDefinitions
      ).canManageTeam &&
      !willStillHaveManager &&
      !ctx.access?.isSystemAdmin
    ) {
      return c.json(
        {
          success: false,
          error:
            "LINE連携済みの「チーム管理」権限メンバーが0名になるため変更できません。先に別のメンバーへ管理権限を付与してください。",
        },
        400
      );
    }

    const prevIsOrgWide = isMemberOrgWideFlag(target);
    const prevOrgMemberKey = target.orgMemberKey || null;
    const nextIsOrgWide =
      typeof body.isOrgWide === "boolean" ? body.isOrgWide : prevIsOrgWide;

    let nextStoredAttendanceGroup: string | null = target.attendanceGroup ?? null;
    let nextIsAttendanceTarget: boolean = isMemberAttendanceTargetFlag(target);
    if (body.attendanceGroup !== undefined) {
      const normalizedGroup = normalizeAttendanceGroupOverride(body.attendanceGroup);
      nextStoredAttendanceGroup = toStoredAttendanceGroup(normalizedGroup);
      nextIsAttendanceTarget = nextStoredAttendanceGroup !== "none";
    } else if (typeof body.isAttendanceTarget === "boolean") {
      nextIsAttendanceTarget = body.isAttendanceTarget;
      nextStoredAttendanceGroup = body.isAttendanceTarget
        ? (target.attendanceGroup || "").trim().toLowerCase() === "none"
          ? null
          : target.attendanceGroup ?? null
        : "none";
    }

    const nextOrgMemberKey = nextIsOrgWide
      ? prevOrgMemberKey || crypto.randomUUID()
      : null;

    const nextName =
      body.name !== undefined && body.name.trim()
        ? body.name.trim()
        : target.name || "メンバー";
    const nextNameKana =
      body.nameKana !== undefined
        ? body.nameKana.trim() || null
        : target.nameKana || null;
    const nextMemberType =
      body.memberType !== undefined && body.memberType.trim()
        ? body.memberType.trim()
        : target.memberType || "parent";
    const nextPhone =
      body.phone !== undefined ? body.phone.trim() || null : target.phone || null;
    const nextEmail =
      body.email !== undefined ? body.email.trim() || null : target.email || null;

    const memberUpdate: Partial<typeof teamMembers.$inferInsert> = {
      role: safePrimaryRole,
      subRoles: safeSubRoles.length > 0 ? JSON.stringify(safeSubRoles) : null,
      name: nextName,
      nameKana: nextNameKana,
      memberType: nextMemberType,
      phone: nextPhone,
      email: nextEmail,
      isOrgWide: nextIsOrgWide,
      orgMemberKey: nextOrgMemberKey,
      isAttendanceTarget: nextIsAttendanceTarget,
      attendanceGroup: nextStoredAttendanceGroup,
    };

    await db
      .update(teamMembers)
      .set(memberUpdate)
      .where(and(eq(teamMembers.id, body.memberId), eq(teamMembers.teamId, ctx.teamId)));

    if (body.subLabel !== undefined) {
      const map = parseSubLabelsMap(teamRow?.memberSubLabels);
      const cleanLabel = body.subLabel.trim();
      if (cleanLabel) {
        map[body.memberId] = cleanLabel;
      } else {
        delete map[body.memberId];
      }
      await db
        .update(teams)
        .set({ memberSubLabels: JSON.stringify(map) })
        .where(eq(teams.id, ctx.teamId));
    }

    await syncAdminMemberPlayerLinks(db, {
      teamId: ctx.teamId,
      memberId: body.memberId,
      memberUserId: target.userId,
      memberName: nextName,
      childIds: body.childIds,
      selfPlayerId: body.selfPlayerId,
    });

    let syncNote = "";
    if (nextIsOrgWide && nextOrgMemberKey) {
      const syncResult = await syncOrgWideMemberAcrossSiblingSquads(db, {
        organizationId: teamRow?.organizationId,
        source: {
          id: body.memberId,
          teamId: ctx.teamId,
          userId: target.userId,
          name: nextName,
          nameKana: nextNameKana,
          memberType: nextMemberType,
          phone: nextPhone,
          email: nextEmail,
          avatarUrl: target.avatarUrl,
          role: safePrimaryRole,
          subRoles: safeSubRoles,
          orgMemberKey: nextOrgMemberKey,
          attendanceGroup: nextStoredAttendanceGroup,
        },
        access: ctx.access,
        defaultOtherSquadsAttendanceTarget:
          body.defaultOtherSquadsAttendanceTarget === true,
        siblingAttendanceTargets: siblingAttendanceOverrides,
      });
      if (syncResult.syncedCount > 0) {
        syncNote = `（他${syncResult.syncedCount}編成へ同期）`;
      }
    } else if (prevIsOrgWide && !nextIsOrgWide && prevOrgMemberKey) {
      const unlinkResult = await unlinkOrgWideMemberFromSiblingSquads(db, {
        organizationId: teamRow?.organizationId,
        currentTeamId: ctx.teamId,
        orgMemberKey: prevOrgMemberKey,
        access: ctx.access,
        removeFromSiblingSquads: body.removeFromSiblingSquads === true,
      });
      if (unlinkResult.removedCount > 0) {
        syncNote = `（他${unlinkResult.removedCount}編成から削除）`;
      } else if (unlinkResult.unlinkedCount > 0) {
        syncNote = `（他${unlinkResult.unlinkedCount}編成との連携解除）`;
      }
    }

    invalidateCallerTeamAccessBurstCache();
    return c.json({
      success: true,
      message: `メンバー情報を更新しました${syncNote}`,
    });
  }

  // 新規手動事前登録
  const newName = (body.name || "").trim();
  if (!newName) {
    return c.json({ success: false, error: "氏名を入力してください" }, 400);
  }
  const newMemberId = `tm_${crypto.randomUUID().replace(/-/g, "")}`;
  const createIsOrgWide = body.isOrgWide === true;
  const createOrgMemberKey = createIsOrgWide ? crypto.randomUUID() : null;
  let createStoredAttendanceGroup: string | null = null;
  let createIsAttendanceTarget = true;
  if (body.attendanceGroup !== undefined) {
    createStoredAttendanceGroup = toStoredAttendanceGroup(
      normalizeAttendanceGroupOverride(body.attendanceGroup)
    );
    createIsAttendanceTarget = createStoredAttendanceGroup !== "none";
  } else if (typeof body.isAttendanceTarget === "boolean") {
    createIsAttendanceTarget = body.isAttendanceTarget;
    createStoredAttendanceGroup = body.isAttendanceTarget ? null : "none";
  }
  const createMemberType = (body.memberType || "parent").trim();
  const createNameKana = body.nameKana ? body.nameKana.trim() || null : null;
  const createPhone = body.phone ? body.phone.trim() || null : null;
  const createEmail = body.email ? body.email.trim() || null : null;

  await db.insert(teamMembers).values({
    id: newMemberId,
    teamId: ctx.teamId,
    userId: null,
    name: newName,
    nameKana: createNameKana,
    memberType: createMemberType,
    phone: createPhone,
    email: createEmail,
    role: safePrimaryRole,
    subRoles: safeSubRoles.length > 0 ? JSON.stringify(safeSubRoles) : null,
    isOrgWide: createIsOrgWide,
    orgMemberKey: createOrgMemberKey,
    isAttendanceTarget: createIsAttendanceTarget,
    attendanceGroup: createStoredAttendanceGroup,
    status: "active",
    joinedAt: new Date(),
  });

  if (body.subLabel && body.subLabel.trim()) {
    const map = parseSubLabelsMap(teamRow?.memberSubLabels);
    map[newMemberId] = body.subLabel.trim();
    await db
      .update(teams)
      .set({ memberSubLabels: JSON.stringify(map) })
      .where(eq(teams.id, ctx.teamId));
  }

  await syncAdminMemberPlayerLinks(db, {
    teamId: ctx.teamId,
    memberId: newMemberId,
    memberUserId: null,
    memberName: newName,
    childIds: body.childIds,
    selfPlayerId: body.selfPlayerId,
  });

  let createSyncNote = "";
  if (createIsOrgWide && createOrgMemberKey) {
    const syncResult = await syncOrgWideMemberAcrossSiblingSquads(db, {
      organizationId: teamRow?.organizationId,
      source: {
        id: newMemberId,
        teamId: ctx.teamId,
        userId: null,
        name: newName,
        nameKana: createNameKana,
        memberType: createMemberType,
        phone: createPhone,
        email: createEmail,
        role: safePrimaryRole,
        subRoles: safeSubRoles,
        orgMemberKey: createOrgMemberKey,
        attendanceGroup: createStoredAttendanceGroup,
      },
      access: ctx.access,
      defaultOtherSquadsAttendanceTarget:
        body.defaultOtherSquadsAttendanceTarget === true,
      siblingAttendanceTargets: siblingAttendanceOverrides,
    });
    if (syncResult.syncedCount > 0) {
      createSyncNote = `（他${syncResult.syncedCount}編成へも自動連携）`;
    }
  }

  invalidateCallerTeamAccessBurstCache();
  return c.json({
    success: true,
    memberId: newMemberId,
    message: `「${newName}」さんを登録しました${createSyncNote}`,
  });
});

liffAdminMgmtRouter.delete("/roles/member/:memberId", async (c) => {
  const memberId = c.req.param("memberId");
  const teamId = c.req.query("teamId") || "";
  const userId = c.req.query("userId");
  const deleteAllSquads = c.req.query("deleteAllSquads") === "1";

  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo || memberId.startsWith("demo-")) {
    return c.json({ success: true, isDemo: true, message: "メンバーを除籍しました（デモ）" });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const [teamRow, target] = await Promise.all([
    db
      .select({
        organizationId: teams.organizationId,
      })
      .from(teams)
      .where(eq(teams.id, ctx.teamId))
      .get(),
    db
      .select({
        id: teamMembers.id,
        isOrgWide: teamMembers.isOrgWide,
        orgMemberKey: teamMembers.orgMemberKey,
      })
      .from(teamMembers)
      .where(and(eq(teamMembers.id, memberId), eq(teamMembers.teamId, ctx.teamId)))
      .get(),
  ]);

  if (!target) {
    return c.json({ success: false, error: "メンバーが見つかりません" }, 404);
  }

  const deleteRes = await deleteSingleSquadMemberSafely(db, {
    teamId: ctx.teamId,
    memberId,
    isSystemAdmin: Boolean(ctx.access?.isSystemAdmin),
  });
  if (!deleteRes.deleted) {
    if (deleteRes.skippedReason === "last_manager") {
      return c.json(
        {
          success: false,
          error: "チーム最後の管理者は削除できません。",
        },
        400
      );
    }
    return c.json({ success: false, error: "メンバーが見つかりません" }, 404);
  }

  let siblingNote = "";
  if (isMemberOrgWideFlag(target) && target.orgMemberKey) {
    const unlinkRes = await unlinkOrgWideMemberFromSiblingSquads(db, {
      organizationId: teamRow?.organizationId,
      currentTeamId: ctx.teamId,
      orgMemberKey: target.orgMemberKey,
      access: ctx.access,
      removeFromSiblingSquads: deleteAllSquads,
    });
    if (deleteAllSquads && unlinkRes.removedCount > 0) {
      siblingNote = `（他${unlinkRes.removedCount}編成からも削除）`;
    } else if (!deleteAllSquads && unlinkRes.unlinkedCount > 0) {
      siblingNote = `（他${unlinkRes.unlinkedCount}編成のデータは保持）`;
    }
  }

  invalidateCallerTeamAccessBurstCache();
  return c.json({
    success: true,
    message: `メンバーを削除しました${siblingNote}`,
  });
});

/**
 * 規定8役職（呼称・権限カスタマイズ）＋ チーム独自役職（追加・編集・削除・権限設定）の一括保存
 */
liffAdminMgmtRouter.put("/roles/titles", async (c) => {
  const body = (await c.req.json()) as {
    teamId?: string;
    userId?: string;
    settings?: Array<{ role: string; customLabel: string }>;
    roleDefinitions?: Array<Partial<TeamRoleDefinition>>;
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo) {
    const demoSerialized = Array.isArray(body.roleDefinitions)
      ? serializeTeamRolePermissionsJson(body.roleDefinitions)
      : null;
    return c.json({
      success: true,
      isDemo: true,
      roleDefinitions: demoSerialized?.normalizedDefinitions,
      message: "役職・権限設定を保存しました（デモ）",
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const [teamRow, existingRoleRows, allActive] = await Promise.all([
    db
      .select({ rolePermissionsJson: teams.rolePermissionsJson })
      .from(teams)
      .where(eq(teams.id, ctx.teamId))
      .get(),
    db
      .select({
        role: teamRoleSettings.role,
        customLabel: teamRoleSettings.customLabel,
      })
      .from(teamRoleSettings)
      .where(eq(teamRoleSettings.teamId, ctx.teamId))
      .all()
      .catch(() => []),
    db
      .select()
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.status, "active")))
      .all(),
  ]);

  const prevDefinitions = parseTeamRoleDefinitions(
    teamRow?.rolePermissionsJson,
    existingRoleRows
  );

  let targetInputDefs: Array<Partial<TeamRoleDefinition>>;
  if (Array.isArray(body.roleDefinitions)) {
    targetInputDefs = body.roleDefinitions;
  } else {
    const labelMap = new Map<string, string>();
    for (const item of Array.isArray(body.settings) ? body.settings : []) {
      const k = String(item.role || "").trim().toLowerCase();
      const v = String(item.customLabel || "").trim();
      if (k) labelMap.set(k, v);
    }
    targetInputDefs = prevDefinitions.map((def) => {
      if (!def.isBuiltin) return def;
      const nextCustom = labelMap.get(def.role) ?? "";
      return {
        ...def,
        customLabel: nextCustom,
        label: nextCustom || def.defaultLabel,
      };
    });
  }

  const serialized = serializeTeamRolePermissionsJson(targetInputDefs);
  const nextValidKeys = new Set<string>(
    serialized.normalizedDefinitions.map((d) => d.role.toLowerCase())
  );

  const resolveMemberNextRoles = (m: typeof allActive[number]) => {
    const curPrimary = (m.role || "parent").trim().toLowerCase();
    const fallbackRole =
      m.memberType === "player"
        ? "player"
        : m.memberType === "staff"
        ? "staff"
        : "parent";
    const nextPrimary = nextValidKeys.has(curPrimary) ? curPrimary : fallbackRole;
    const curSubs = parseSubRolesList(m.subRoles).map((s) => s.toLowerCase());
    const nextSubs = Array.from(
      new Set(curSubs.filter((s) => nextValidKeys.has(s) && s !== nextPrimary))
    );
    const changed =
      nextPrimary !== curPrimary || nextSubs.length !== curSubs.length;
    return { nextPrimary, nextSubs, changed };
  };

  // LINE連携済み管理者が1名以上いた状態から0名になる設定変更を防止
  const hadLinkedManager = allActive.some(
    (m) =>
      Boolean(m.userId) &&
      evaluateEffectiveRolePermissions(
        m.role,
        parseSubRolesList(m.subRoles),
        prevDefinitions
      ).canManageTeam
  );
  const willHaveLinkedManager = allActive.some((m) => {
    if (!m.userId) return false;
    const { nextPrimary, nextSubs } = resolveMemberNextRoles(m);
    return evaluateEffectiveRolePermissions(
      nextPrimary,
      nextSubs,
      serialized.normalizedDefinitions
    ).canManageTeam;
  });

  if (hadLinkedManager && !willHaveLinkedManager && !ctx.access?.isSystemAdmin) {
    return c.json(
      {
        success: false,
        error:
          "この変更を行うとLINE連携済みの「チーム管理」権限メンバーが0名になってしまいます。監督・IT管理者または管理権限付きの役職に1名以上残してください。",
      },
      400
    );
  }

  // 1. D1 teams.role_permissions_json 更新
  await db
    .update(teams)
    .set({ rolePermissionsJson: serialized.json })
    .where(eq(teams.id, ctx.teamId));

  // 2. team_role_settings 同期（旧API・参照箇所との完全互換維持）
  await db.delete(teamRoleSettings).where(eq(teamRoleSettings.teamId, ctx.teamId));
  for (const row of serialized.roleSettingsRows) {
    if (!row.role || !row.customLabel) continue;
    await db.insert(teamRoleSettings).values({
      id: `trs_${crypto.randomUUID().replace(/-/g, "")}`,
      teamId: ctx.teamId,
      role: row.role,
      customLabel: row.customLabel,
    });
  }

  // 3. 削除されたカスタム役職が割り当てられていたメンバーを安全にクリーンアップ
  for (const m of allActive) {
    const { nextPrimary, nextSubs, changed } = resolveMemberNextRoles(m);
    if (!changed) continue;
    await db
      .update(teamMembers)
      .set({
        role: nextPrimary,
        subRoles: nextSubs.length > 0 ? JSON.stringify(nextSubs) : null,
      })
      .where(and(eq(teamMembers.id, m.id), eq(teamMembers.teamId, ctx.teamId)));
  }

  invalidateCallerTeamAccessBurstCache();
  return c.json({
    success: true,
    roleDefinitions: serialized.normalizedDefinitions,
    message: "役職・権限設定を保存しました",
  });
});

// =========================================================
// 4. 家族（親子・兄弟）紐付け ＆ 当番班一括管理 API (/family)
// =========================================================

liffAdminMgmtRouter.get("/family", async (c) => {
  const teamId = c.req.query("teamId") || "demo-team";
  const userId = c.req.query("userId");
  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;

  if (ctx.isDemo) {
    const payload: AdminFamilyResponse = {
      success: true,
      isDemo: true,
      canManage: true,
      myRole: "admin",
      players: [
        { id: "demo-p-1", name: "鈴木 翔太", uniformNumber: "10", conditionStatus: "active" },
        { id: "demo-p-2", name: "鈴木 陽太", uniformNumber: "18", conditionStatus: "active" },
        { id: "demo-p-3", name: "佐藤 蓮", uniformNumber: "1", conditionStatus: "active" },
        { id: "demo-p-4", name: "高橋 陸", uniformNumber: "6", conditionStatus: "active" },
      ],
      adultMembers: [
        { memberId: "demo-mem-1", name: "鈴木 父", memberType: "parent", role: "coach", subLabel: "1班" },
        { memberId: "demo-mem-2", name: "鈴木 母", memberType: "parent", role: "parent", subLabel: "1班" },
        { memberId: "demo-mem-3", name: "佐藤 母", memberType: "parent", role: "parent", subLabel: "2班" },
        { memberId: "demo-mem-4", name: "高橋 父", memberType: "parent", role: "parent", subLabel: "" },
      ],
      relations: [
        {
          id: "demo-rel-1",
          parentId: "demo-mem-1",
          parentName: "鈴木 父",
          parentMemberType: "parent",
          parentSubLabel: "1班",
          childId: "demo-p-1",
          childName: "鈴木 翔太",
          uniformNumber: "10",
        },
        {
          id: "demo-rel-2",
          parentId: "demo-mem-1",
          parentName: "鈴木 父",
          parentMemberType: "parent",
          parentSubLabel: "1班",
          childId: "demo-p-2",
          childName: "鈴木 陽太",
          uniformNumber: "18",
        },
        {
          id: "demo-rel-3",
          parentId: "demo-mem-2",
          parentName: "鈴木 母",
          parentMemberType: "parent",
          parentSubLabel: "1班",
          childId: "demo-p-1",
          childName: "鈴木 翔太",
          uniformNumber: "10",
        },
        {
          id: "demo-rel-4",
          parentId: "demo-mem-3",
          parentName: "佐藤 母",
          parentMemberType: "parent",
          parentSubLabel: "2班",
          childId: "demo-p-3",
          childName: "佐藤 蓮",
          uniformNumber: "1",
        },
      ],
      presetDutyLabels: DEFAULT_DUTY_PRESETS,
    };
    return c.json(payload);
  }

  const db = drizzle(c.env.DB);
  const [teamRow, playerRows, memberRows, relationRows] = await Promise.all([
    db
      .select({ memberSubLabels: teams.memberSubLabels })
      .from(teams)
      .where(eq(teams.id, ctx.teamId))
      .get(),
    db
      .select({
        id: players.id,
        name: players.name,
        uniformNumber: players.uniformNumber,
        conditionStatus: players.conditionStatus,
      })
      .from(players)
      .where(eq(players.teamId, ctx.teamId))
      .all(),
    db
      .select({
        memberId: teamMembers.id,
        name: teamMembers.name,
        memberType: teamMembers.memberType,
        role: teamMembers.role,
        status: teamMembers.status,
      })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, ctx.teamId))
      .all(),
    db
      .select({
        id: parentChildRelations.id,
        parentId: parentChildRelations.parentId,
        parentName: teamMembers.name,
        parentMemberType: teamMembers.memberType,
        childId: parentChildRelations.childId,
        childName: players.name,
        uniformNumber: players.uniformNumber,
      })
      .from(parentChildRelations)
      .innerJoin(teamMembers, eq(parentChildRelations.parentId, teamMembers.id))
      .innerJoin(players, eq(parentChildRelations.childId, players.id))
      .where(eq(parentChildRelations.teamId, ctx.teamId))
      .all(),
  ]);

  const subLabelsMap = parseSubLabelsMap(teamRow?.memberSubLabels);
  const customLabelsInUse = Object.values(subLabelsMap).filter(Boolean);
  const presetSet = new Set<string>([...DEFAULT_DUTY_PRESETS, ...customLabelsInUse]);

  const sortedPlayers = [...playerRows]
    .map((p) => ({
      id: p.id,
      name: p.name,
      uniformNumber: p.uniformNumber || "",
      conditionStatus: p.conditionStatus || "active",
    }))
    .sort((a, b) => {
      const na = parseInt(a.uniformNumber, 10);
      const nb = parseInt(b.uniformNumber, 10);
      if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
      return a.name.localeCompare(b.name, "ja");
    });

  const adultMembers = memberRows
    .filter(
      (m) =>
        m.status === "active" &&
        m.memberType !== "player" &&
        Boolean(m.name && m.name.trim())
    )
    .map((m) => ({
      memberId: m.memberId,
      name: (m.name || "").trim(),
      memberType: m.memberType || "parent",
      role: m.role || "parent",
      subLabel: subLabelsMap[m.memberId] || "",
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));

  const relations: AdminFamilyRelationItem[] = relationRows.map((r) => ({
    id: r.id,
    parentId: r.parentId,
    parentName: r.parentName || "保護者",
    parentMemberType: r.parentMemberType || "parent",
    parentSubLabel: subLabelsMap[r.parentId] || "",
    childId: r.childId,
    childName: r.childName,
    uniformNumber: r.uniformNumber || "",
  }));

  const payload: AdminFamilyResponse = {
    success: true,
    isDemo: false,
    canManage: ctx.canManage,
    myRole: ctx.myRole,
    players: sortedPlayers,
    adultMembers,
    relations,
    presetDutyLabels: Array.from(presetSet),
  };

  return c.json(payload);
});

/**
 * 親子・兄弟紐付けの追加（複数選手の同時紐付け対応）
 */
liffAdminMgmtRouter.post("/family/relation", async (c) => {
  const body = (await c.req.json()) as {
    teamId?: string;
    userId?: string;
    parentId?: string;
    childIds?: string[];
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  const parentId = (body.parentId || "").trim();
  const childIds = Array.isArray(body.childIds)
    ? Array.from(new Set(body.childIds.map((id) => String(id).trim()).filter(Boolean)))
    : [];

  if (!parentId || childIds.length === 0) {
    return c.json(
      { success: false, error: "保護者と対象の選手を選択してください" },
      400
    );
  }

  if (ctx.isDemo) {
    return c.json({
      success: true,
      isDemo: true,
      addedCount: childIds.length,
      message: "親子紐付けを登録しました（デモ）",
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const existing = await db
    .select({ childId: parentChildRelations.childId })
    .from(parentChildRelations)
    .where(
      and(
        eq(parentChildRelations.teamId, ctx.teamId),
        eq(parentChildRelations.parentId, parentId)
      )
    )
    .all();

  const existingChildSet = new Set(existing.map((r) => r.childId));
  let addedCount = 0;

  for (const childId of childIds) {
    if (existingChildSet.has(childId)) continue;
    await db.insert(parentChildRelations).values({
      id: `pcr_${crypto.randomUUID().replace(/-/g, "")}`,
      teamId: ctx.teamId,
      parentId,
      childId,
      createdAt: new Date(),
    });
    addedCount += 1;
  }

  return c.json({
    success: true,
    addedCount,
    message:
      addedCount > 0
        ? `${addedCount}件の親子紐付けを登録しました`
        : "すでに登録済みの紐付けです",
  });
});

liffAdminMgmtRouter.delete("/family/relation/:relationId", async (c) => {
  const relationId = c.req.param("relationId");
  const teamId = c.req.query("teamId") || "";
  const userId = c.req.query("userId");

  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo || relationId.startsWith("demo-")) {
    return c.json({ success: true, isDemo: true, message: "紐付けを解除しました（デモ）" });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  await db
    .delete(parentChildRelations)
    .where(
      and(
        eq(parentChildRelations.id, relationId),
        eq(parentChildRelations.teamId, ctx.teamId)
      )
    );

  return c.json({ success: true, message: "親子紐付けを解除しました" });
});

/**
 * 当番班ラベル（teams.member_sub_labels）の一括保存
 */
liffAdminMgmtRouter.post("/family/duty-batch", async (c) => {
  const body = (await c.req.json()) as {
    teamId?: string;
    userId?: string;
    assignments?: Array<{ memberId: string; subLabel: string }>;
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo) {
    return c.json({
      success: true,
      isDemo: true,
      message: "当番班の割当を保存しました（デモ）",
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const tRow = await db
    .select({ memberSubLabels: teams.memberSubLabels })
    .from(teams)
    .where(eq(teams.id, ctx.teamId))
    .get();
  const map = parseSubLabelsMap(tRow?.memberSubLabels);

  const assignments = Array.isArray(body.assignments) ? body.assignments : [];
  for (const item of assignments) {
    const mid = String(item.memberId || "").trim();
    if (!mid) continue;
    const label = String(item.subLabel || "").trim();
    if (label) {
      map[mid] = label;
    } else {
      delete map[mid];
    }
  }

  await db
    .update(teams)
    .set({ memberSubLabels: JSON.stringify(map) })
    .where(eq(teams.id, ctx.teamId));

  return c.json({ success: true, message: "当番班の割当を一括保存しました" });
});

// =========================================================
// 5. 大会・リーグ戦マスタ管理 API (/tournaments)
// =========================================================

liffAdminMgmtRouter.get("/tournaments", async (c) => {
  const teamId = c.req.query("teamId") || "demo-team";
  const userId = c.req.query("userId");
  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;

  if (ctx.isDemo) {
    const payload: AdminTournamentsResponse = {
      success: true,
      isDemo: true,
      canManage: true,
      myRole: "admin",
      teamCategory: "gakudou",
      tournaments: [
        {
          id: "demo-trn-1",
          name: "春季学童軟式野球大会",
          category: "gakudou",
          season: "2026",
          organizer: "市少年野球連盟",
          bracketUrl: "",
          timeLimit: "1時間30分（新しいイニングに入らない）",
          coldGameRule: "3回10点・5回7点差",
          tiebreakerRule: "無死一・二塁 継続打順",
          pitchLimitRule: "1日70球以内（学童規定）",
          startDate: "2026-04-05",
          endDate: "2026-05-17",
          teamMatchCount: 4,
          otherTeamMatchCount: 0,
        },
        {
          id: "demo-trn-2",
          name: "夏季親善交流リーグ戦",
          category: "gakudou",
          season: "2026",
          organizer: "地域交流リーグ実行委員会",
          bracketUrl: "",
          timeLimit: "1時間20分",
          coldGameRule: "4回10点・5回7点差",
          tiebreakerRule: "引き分けあり",
          pitchLimitRule: "1日70球以内（学童規定）",
          startDate: "2026-07-01",
          endDate: "2026-08-30",
          teamMatchCount: 6,
          otherTeamMatchCount: 0,
        },
      ],
    };
    return c.json(payload);
  }

  const db = drizzle(c.env.DB);
  const [teamOrgRow, allTournaments] = await Promise.all([
    db
      .select({ orgCategory: organizations.category })
      .from(teams)
      .leftJoin(organizations, eq(teams.organizationId, organizations.id))
      .where(eq(teams.id, ctx.teamId))
      .get(),
    db
      .select()
      .from(tournaments)
      .where(
        buildTeamSubqueryTenantWhere(
          {
            organizationId: tournaments.organizationId,
            teamId: tournaments.teamId,
          },
          ctx.teamId
        )
      )
      .orderBy(desc(tournaments.createdAt))
      .all(),
  ]);

  const tournamentIds = allTournaments.map((t) => t.id);
  const matchRefRows =
    tournamentIds.length > 0
      ? await db
          .select({
            tournamentId: matches.tournamentId,
            teamId: matches.teamId,
            count: sql<number>`count(*)`,
          })
          .from(matches)
          .where(inArray(matches.tournamentId, tournamentIds))
          .groupBy(matches.tournamentId, matches.teamId)
          .all()
      : [];

  const myMatchCountMap = new Map<string, number>();
  const otherMatchCountMap = new Map<string, number>();
  for (const row of matchRefRows) {
    if (!row.tournamentId) continue;
    const cnt = Number(row.count) || 0;
    if (row.teamId === ctx.teamId) {
      myMatchCountMap.set(
        row.tournamentId,
        (myMatchCountMap.get(row.tournamentId) || 0) + cnt
      );
    } else {
      otherMatchCountMap.set(
        row.tournamentId,
        (otherMatchCountMap.get(row.tournamentId) || 0) + cnt
      );
    }
  }

  const items: AdminTournamentItem[] = allTournaments.map((t) => ({
    id: t.id,
    name: t.name,
    category: t.category || "other",
    season: t.season || String(new Date().getFullYear()),
    organizer: t.organizer || "",
    bracketUrl: t.bracketUrl || "",
    timeLimit: t.timeLimit || "",
    coldGameRule: t.coldGameRule || "",
    tiebreakerRule: t.tiebreakerRule || "",
    pitchLimitRule: t.pitchLimitRule || "",
    startDate: t.startDate || "",
    endDate: t.endDate || "",
    teamMatchCount: myMatchCountMap.get(t.id) || 0,
    otherTeamMatchCount: otherMatchCountMap.get(t.id) || 0,
  }));

  const payload: AdminTournamentsResponse = {
    success: true,
    isDemo: false,
    canManage: ctx.canManage,
    myRole: ctx.myRole,
    teamCategory: teamOrgRow?.orgCategory || "gakudou",
    tournaments: items,
  };

  return c.json(payload);
});

liffAdminMgmtRouter.post("/tournaments", async (c) => {
  const body = (await c.req.json()) as {
    id?: string | null;
    teamId?: string;
    userId?: string;
    name?: string;
    category?: string;
    season?: string;
    organizer?: string;
    bracketUrl?: string;
    timeLimit?: string;
    coldGameRule?: string;
    tiebreakerRule?: string;
    pitchLimitRule?: string;
    startDate?: string;
    endDate?: string;
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  const trnName = (body.name || "").trim();
  if (!trnName) {
    return c.json({ success: false, error: "大会・リーグ名を入力してください" }, 400);
  }

  const bracketCheck = validateSafeHttpUrl(body.bracketUrl, { allowEmpty: true });
  if (!bracketCheck.ok) {
    return c.json({ success: false, error: bracketCheck.error }, 400);
  }

  if (ctx.isDemo) {
    return c.json({
      success: true,
      isDemo: true,
      message: body.id ? "大会情報を更新しました（デモ）" : "大会を登録しました（デモ）",
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const tenant = await resolveTeamTenantIds(db, ctx.teamId);
  const values = {
    name: trnName,
    category: (body.category || "other").trim(),
    season: (body.season || String(new Date().getFullYear())).trim(),
    organizer: body.organizer ? body.organizer.trim() || null : null,
    bracketUrl: bracketCheck.url,
    timeLimit: body.timeLimit ? body.timeLimit.trim() || null : null,
    coldGameRule: body.coldGameRule ? body.coldGameRule.trim() || null : null,
    tiebreakerRule: body.tiebreakerRule ? body.tiebreakerRule.trim() || null : null,
    pitchLimitRule: body.pitchLimitRule ? body.pitchLimitRule.trim() || null : null,
    startDate: body.startDate ? body.startDate.trim() || null : null,
    endDate: body.endDate ? body.endDate.trim() || null : null,
  };

  if (body.id) {
    const existing = await db
      .select()
      .from(tournaments)
      .where(eq(tournaments.id, body.id))
      .get();
    if (!existing) {
      return c.json({ success: false, error: "対象の大会が見つかりません" }, 404);
    }
    if (
      ctx.access &&
      !canCallerMutateTenantEntity(existing, ctx.access, { requireManage: true })
    ) {
      return c.json(
        { success: false, error: "他クラブの大会情報は変更できません" },
        403
      );
    }

    await db.update(tournaments).set(values).where(eq(tournaments.id, body.id));
    return c.json({ success: true, message: "大会情報を更新しました" });
  }

  const newId = `trn_${crypto.randomUUID().replace(/-/g, "")}`;
  await db.insert(tournaments).values({
    id: newId,
    organizationId: tenant?.organizationId || null,
    teamId: ctx.teamId,
    ...values,
    createdAt: new Date(),
  });

  return c.json({ success: true, id: newId, message: "大会を登録しました" });
});

liffAdminMgmtRouter.delete("/tournaments/:tournamentId", async (c) => {
  const tournamentId = c.req.param("tournamentId");
  const teamId = c.req.query("teamId") || "";
  const userId = c.req.query("userId");

  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo || tournamentId.startsWith("demo-")) {
    return c.json({ success: true, isDemo: true, message: "大会を削除しました（デモ）" });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const existing = await db
    .select()
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId))
    .get();
  if (!existing) {
    return c.json({ success: false, error: "対象の大会が見つかりません" }, 404);
  }
  if (
    ctx.access &&
    !canCallerMutateTenantEntity(existing, ctx.access, { requireManage: true })
  ) {
    return c.json(
      { success: false, error: "他クラブの大会は削除できません" },
      403
    );
  }

  const linkedMatches = await db
    .select({ id: matches.id, teamId: matches.teamId })
    .from(matches)
    .where(eq(matches.tournamentId, tournamentId))
    .all();

  const usedByOtherTeam = linkedMatches.some(
    (m) => m.teamId !== ctx.teamId && !(ctx.access?.canAccessTeam(m.teamId))
  );
  if (usedByOtherTeam && !ctx.access?.isSystemAdmin) {
    return c.json(
      {
        success: false,
        error: "他チームの試合記録でも参照されている共通大会のため削除できません。",
      },
      400
    );
  }

  // 自クラブの試合に紐づいている場合は外部キー制約違反を防ぐため tournament_id を null へ解除してから削除
  if (linkedMatches.length > 0) {
    await db
      .update(matches)
      .set({ tournamentId: null })
      .where(eq(matches.tournamentId, tournamentId));
  }

  await db.delete(tournaments).where(eq(tournaments.id, tournamentId));
  return c.json({ success: true, message: "大会を削除しました" });
});

// =========================================================
// 6. チーム道具・備品マスタ ＆ 道具セット管理 API (/equipments)
// =========================================================

liffAdminMgmtRouter.get("/equipments", async (c) => {
  const teamId = c.req.query("teamId") || "demo-team";
  const userId = c.req.query("userId");
  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;

  if (ctx.isDemo) {
    const payload: AdminEquipmentsResponse = {
      success: true,
      isDemo: true,
      canManage: true,
      myRole: "admin",
      equipments: [
        {
          id: "demo-eq-1",
          teamId: "demo-team",
          name: "キャッチャー防具一式",
          description: "マスク・プロテクター・レガース（正・副2セット）",
          isHeavy: true,
          quantity: 2,
          defaultCarId: "demo-car-3",
          defaultCarLabel: "ハイエース（山下 監督）",
          defaultMemberId: "demo-m-3",
          defaultMemberName: "山下 監督",
        },
        {
          id: "demo-eq-2",
          teamId: "demo-team",
          name: "バットケース・ヘルメットバッグ",
          description: "チーム共用バット6本＋打者用ヘルメット7個",
          isHeavy: true,
          quantity: 1,
          defaultCarId: "demo-car-3",
          defaultCarLabel: "ハイエース（山下 監督）",
          defaultMemberId: null,
          defaultMemberName: null,
        },
        {
          id: "demo-eq-3",
          teamId: "demo-team",
          name: "タープテント・ベンチシート",
          description: "夏場・雨天待機用（道具車への積載必須）",
          isHeavy: true,
          quantity: 2,
          defaultCarId: null,
          defaultCarLabel: null,
          defaultMemberId: null,
          defaultMemberName: null,
        },
        {
          id: "demo-eq-4",
          teamId: "demo-team",
          name: "救急バッグ・アイシング用品",
          description: "コールドスプレー・氷嚢・絆創膏・経口補水液",
          isHeavy: false,
          quantity: 1,
          defaultCarId: null,
          defaultCarLabel: null,
          defaultMemberId: "demo-m-1",
          defaultMemberName: "鈴木 パパ",
        },
        {
          id: "demo-eq-5",
          teamId: "demo-team",
          name: "BSOインジケーター・携帯得点盤",
          description: "OP戦・練習試合用スコアボード",
          isHeavy: false,
          quantity: 1,
          defaultCarId: null,
          defaultCarLabel: null,
          defaultMemberId: null,
          defaultMemberName: null,
        },
        {
          id: "demo-eq-6",
          teamId: "demo-team",
          name: "団旗・プラカード・公認試合球ケース",
          description: "公式戦・開会式および大会本部提出球",
          isHeavy: false,
          quantity: 1,
          defaultCarId: null,
          defaultCarLabel: null,
          defaultMemberId: null,
          defaultMemberName: null,
        },
      ],
      equipmentSets: [
        {
          id: "demo-set-official",
          name: "公式戦セット",
          category: "official",
          description: "大会・トーナメント戦に持参する基本道具一式",
          equipmentIds: ["demo-eq-1", "demo-eq-2", "demo-eq-4", "demo-eq-6"],
        },
        {
          id: "demo-set-op",
          name: "OP戦セット",
          category: "practice_match",
          description: "OP戦（練習試合）用の道具・携帯得点盤一式",
          equipmentIds: ["demo-eq-1", "demo-eq-2", "demo-eq-4", "demo-eq-5"],
        },
        {
          id: "demo-set-summer",
          name: "遠征・夏場セット",
          category: "expedition",
          description: "日除けテント・アイシングなど遠征暑熱対策セット",
          equipmentIds: ["demo-eq-3", "demo-eq-4"],
        },
      ],
      carOptions: [
        {
          id: "demo-car-cargo-shared",
          label: "チーム道具車（ハイエース）",
          sublabel: "チーム共有車両・道具車（2席）",
          isCargo: true,
          isBus: false,
          isShared: true,
        },
        {
          id: "demo-car-3",
          label: "ハイエース（山下 監督）",
          sublabel: "個人車両・道具車（3席）",
          isCargo: true,
          isBus: false,
          isShared: false,
        },
        {
          id: "demo-car-1",
          label: "セレナ（鈴木 パパ）",
          sublabel: "個人車両・普通車（6席）",
          isCargo: false,
          isBus: false,
          isShared: false,
        },
      ],
      memberOptions: [
        { id: "demo-m-3", name: "山下 監督", roleLabel: "指導者" },
        { id: "demo-m-2", name: "田中 パパ", roleLabel: "指導者" },
        { id: "demo-m-1", name: "鈴木 パパ", roleLabel: "保護者" },
      ],
    };
    return c.json(payload);
  }

  const db = drizzle(c.env.DB);
  const [rows, teamRow, carRows, memberRows] = await Promise.all([
    db
      .select()
      .from(teamEquipments)
      .where(eq(teamEquipments.teamId, ctx.teamId))
      .orderBy(desc(teamEquipments.isHeavy), desc(teamEquipments.createdAt))
      .all(),
    db
      .select({ equipmentSetsJson: teams.equipmentSetsJson })
      .from(teams)
      .where(eq(teams.id, ctx.teamId))
      .get(),
    db
      .select()
      .from(memberCars)
      .where(eq(memberCars.teamId, ctx.teamId))
      .all()
      .catch(() => []),
    db
      .select({
        id: teamMembers.id,
        name: teamMembers.name,
        memberType: teamMembers.memberType,
        role: teamMembers.role,
        status: teamMembers.status,
      })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, ctx.teamId))
      .all()
      .catch(() => []),
  ]);

  const memberNameById = new Map<string, string>();
  const memberOptions: AdminEquipmentMemberOption[] = [];
  for (const m of memberRows) {
    if (m.status === "rejected" || m.memberType === "player") continue;
    const cleanName = (m.name || "").trim();
    if (!cleanName) continue;
    memberNameById.set(m.id, cleanName);
    const isStaff =
      m.memberType === "staff" ||
      m.role === "manager" ||
      m.role === "coach" ||
      m.role === "owner";
    memberOptions.push({
      id: m.id,
      name: cleanName,
      roleLabel: isStaff ? "指導者" : "保護者",
    });
  }
  memberOptions.sort((a, b) => {
    if (a.roleLabel !== b.roleLabel) {
      return a.roleLabel === "指導者" ? -1 : 1;
    }
    return a.name.localeCompare(b.name, "ja");
  });

  const carLabelById = new Map<string, string>();
  const carOptions: AdminEquipmentCarOption[] = carRows.map((cRow) => {
    const isBus = cRow.carType === "bus";
    const isCargo = cRow.carType === "cargo";
    const isShared = !cRow.ownerId && !cRow.ownerId2;
    const ownerNames = [cRow.ownerId, cRow.ownerId2]
      .map((oid) => (oid ? memberNameById.get(oid) || "" : ""))
      .filter(Boolean);
    const label =
      ownerNames.length > 0
        ? `${cRow.name}（${ownerNames.join("・")}）`
        : cRow.name;
    carLabelById.set(cRow.id, label);
    const cap =
      cRow.capacity !== null && cRow.capacity !== undefined
        ? Math.max(0, Number(cRow.capacity))
        : 4;
    const typeLabel = isBus ? "バス" : isCargo ? "道具車" : "普通車";
    return {
      id: cRow.id,
      label,
      sublabel: `${isShared ? "チーム共有車両" : "個人車両"}・${typeLabel}（${cap}席）`,
      isCargo,
      isBus,
      isShared,
    };
  });
  carOptions.sort((a, b) => {
    if (a.isCargo !== b.isCargo) return a.isCargo ? -1 : 1;
    if (a.isShared !== b.isShared) return a.isShared ? -1 : 1;
    return a.label.localeCompare(b.label, "ja");
  });

  const validEquipmentIds = new Set(rows.map((r) => r.id));
  const equipmentSets = parseEquipmentSetsJson(
    teamRow?.equipmentSetsJson,
    validEquipmentIds
  );

  const equipments: AdminEquipmentItem[] = rows.map((r) => {
    const defCarId =
      r.defaultCarId && carLabelById.has(r.defaultCarId)
        ? r.defaultCarId
        : null;
    const defMemberId =
      r.defaultMemberId && memberNameById.has(r.defaultMemberId)
        ? r.defaultMemberId
        : null;
    return {
      id: r.id,
      teamId: r.teamId,
      name: r.name,
      description: r.description || "",
      isHeavy: Boolean(r.isHeavy),
      quantity: Number(r.quantity) || 1,
      defaultCarId: defCarId,
      defaultCarLabel: defCarId ? carLabelById.get(defCarId) || null : null,
      defaultMemberId: defMemberId,
      defaultMemberName: defMemberId
        ? memberNameById.get(defMemberId) || null
        : null,
    };
  });

  const payload: AdminEquipmentsResponse = {
    success: true,
    isDemo: false,
    canManage: ctx.canManage,
    myRole: ctx.myRole,
    equipments,
    equipmentSets,
    carOptions,
    memberOptions,
  };

  return c.json(payload);
});

liffAdminMgmtRouter.post("/equipments/sets", async (c) => {
  const body = (await c.req.json()) as {
    teamId?: string;
    userId?: string;
    set?: {
      id?: string | null;
      name?: string;
      category?: EquipmentSetCategory;
      description?: string;
      equipmentIds?: string[];
    };
    sets?: EquipmentSetItem[];
  };

  const resolved = await resolveAdminMgmtContext(
    c,
    body.teamId || "",
    body.userId
  );
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;

  if (ctx.isDemo) {
    return c.json({
      success: true,
      isDemo: true,
      message: "道具セットを保存しました（デモ）",
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const [eqRows, teamRow] = await Promise.all([
    db
      .select({ id: teamEquipments.id })
      .from(teamEquipments)
      .where(eq(teamEquipments.teamId, ctx.teamId))
      .all(),
    db
      .select({ equipmentSetsJson: teams.equipmentSetsJson })
      .from(teams)
      .where(eq(teams.id, ctx.teamId))
      .get(),
  ]);
  const validEquipmentIds = new Set(eqRows.map((r) => r.id));

  let nextSets: EquipmentSetItem[];
  if (Array.isArray(body.sets)) {
    nextSets = sanitizeEquipmentSetsForSave(body.sets, validEquipmentIds);
  } else if (body.set) {
    const setName = (body.set.name || "").trim().slice(0, 40);
    if (!setName) {
      return c.json(
        { success: false, error: "セット名を入力してください" },
        400
      );
    }
    const existingSets = parseEquipmentSetsJson(
      teamRow?.equipmentSetsJson,
      validEquipmentIds
    );
    const targetId =
      body.set.id && body.set.id.trim()
        ? body.set.id.trim()
        : `eqset_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const candidate: EquipmentSetItem = {
      id: targetId,
      name: setName,
      category: body.set.category || inferEquipmentSetCategoryFromName(setName),
      description: (body.set.description || "").trim().slice(0, 120),
      equipmentIds: Array.isArray(body.set.equipmentIds)
        ? body.set.equipmentIds
        : [],
    };
    const mergedRaw = existingSets.some((s) => s.id === targetId)
      ? existingSets.map((s) => (s.id === targetId ? candidate : s))
      : [...existingSets, candidate];
    nextSets = sanitizeEquipmentSetsForSave(mergedRaw, validEquipmentIds);
  } else {
    return c.json({ success: false, error: "保存データが不正です" }, 400);
  }

  await db
    .update(teams)
    .set({ equipmentSetsJson: JSON.stringify(nextSets) })
    .where(eq(teams.id, ctx.teamId));

  return c.json({
    success: true,
    equipmentSets: nextSets,
    message: "道具セットを保存しました",
  });
});

liffAdminMgmtRouter.delete("/equipments/sets/:setId", async (c) => {
  const setId = c.req.param("setId");
  const teamId = c.req.query("teamId") || "";
  const userId = c.req.query("userId");

  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;

  if (ctx.isDemo || setId.startsWith("demo-")) {
    return c.json({
      success: true,
      isDemo: true,
      message: "道具セットを削除しました（デモ）",
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const teamRow = await db
    .select({ equipmentSetsJson: teams.equipmentSetsJson })
    .from(teams)
    .where(eq(teams.id, ctx.teamId))
    .get();

  const currentSets = parseEquipmentSetsJson(teamRow?.equipmentSetsJson);
  const filtered = currentSets.filter((s) => s.id !== setId);

  await db
    .update(teams)
    .set({ equipmentSetsJson: JSON.stringify(filtered) })
    .where(eq(teams.id, ctx.teamId));

  return c.json({
    success: true,
    equipmentSets: filtered,
    message: "道具セットを削除しました",
  });
});

liffAdminMgmtRouter.post("/equipments", async (c) => {
  const body = (await c.req.json()) as {
    id?: string | null;
    teamId?: string;
    userId?: string;
    name?: string;
    description?: string;
    isHeavy?: boolean;
    quantity?: number;
    defaultCarId?: string | null;
    defaultMemberId?: string | null;
  };

  const resolved = await resolveAdminMgmtContext(c, body.teamId || "", body.userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  const eqName = (body.name || "").trim();
  if (!eqName) {
    return c.json({ success: false, error: "道具・備品名を入力してください" }, 400);
  }

  if (ctx.isDemo) {
    return c.json({
      success: true,
      isDemo: true,
      message: body.id ? "道具情報を更新しました（デモ）" : "道具を登録しました（デモ）",
    });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const qty = Math.min(999, Math.max(1, Number(body.quantity) || 1));
  const descText = body.description ? body.description.trim() || null : null;
  const isHeavy = Boolean(body.isHeavy);
  const db = drizzle(c.env.DB);

  // クロステナント防止：同一チーム内の車両ID・メンバーIDのみ許可
  let safeDefaultCarId: string | null = null;
  const rawCarId = (body.defaultCarId || "").trim();
  if (rawCarId) {
    const carRow = await db
      .select({ id: memberCars.id })
      .from(memberCars)
      .where(
        and(eq(memberCars.id, rawCarId), eq(memberCars.teamId, ctx.teamId))
      )
      .get();
    if (carRow) safeDefaultCarId = carRow.id;
  }

  let safeDefaultMemberId: string | null = null;
  const rawMemberId = (body.defaultMemberId || "").trim();
  if (rawMemberId) {
    const memRow = await db
      .select({ id: teamMembers.id })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.id, rawMemberId),
          eq(teamMembers.teamId, ctx.teamId)
        )
      )
      .get();
    if (memRow) safeDefaultMemberId = memRow.id;
  }

  if (body.id) {
    await db
      .update(teamEquipments)
      .set({
        name: eqName,
        description: descText,
        isHeavy,
        quantity: qty,
        defaultCarId: safeDefaultCarId,
        defaultMemberId: safeDefaultMemberId,
      })
      .where(and(eq(teamEquipments.id, body.id), eq(teamEquipments.teamId, ctx.teamId)));
    return c.json({ success: true, message: "道具情報を更新しました" });
  }

  const newId = `eq_${crypto.randomUUID().replace(/-/g, "")}`;
  await db.insert(teamEquipments).values({
    id: newId,
    teamId: ctx.teamId,
    name: eqName,
    description: descText,
    isHeavy,
    quantity: qty,
    defaultCarId: safeDefaultCarId,
    defaultMemberId: safeDefaultMemberId,
    createdAt: new Date(),
  });

  return c.json({ success: true, id: newId, message: "道具を登録しました" });
});

liffAdminMgmtRouter.delete("/equipments/:equipmentId", async (c) => {
  const equipmentId = c.req.param("equipmentId");
  const teamId = c.req.query("teamId") || "";
  const userId = c.req.query("userId");

  const resolved = await resolveAdminMgmtContext(c, teamId, userId);
  if (!resolved.ok) {
    return c.json({ success: false, error: resolved.error }, resolved.status);
  }
  const { ctx } = resolved;
  if (ctx.isDemo || equipmentId.startsWith("demo-")) {
    return c.json({ success: true, isDemo: true, message: "道具を削除しました（デモ）" });
  }
  if (!ctx.canManage) {
    return c.json({ success: false, error: "管理者権限がありません" }, 403);
  }

  const db = drizzle(c.env.DB);
  const teamRow = await db
    .select({ equipmentSetsJson: teams.equipmentSetsJson })
    .from(teams)
    .where(eq(teams.id, ctx.teamId))
    .get();

  await Promise.all([
    db.delete(eventEquipments).where(eq(eventEquipments.equipmentId, equipmentId)),
    db
      .delete(teamEquipments)
      .where(
        and(eq(teamEquipments.id, equipmentId), eq(teamEquipments.teamId, ctx.teamId))
      ),
  ]);

  // 登録済みセット内に削除対象の道具IDが含まれていればクリーンアップ
  if (teamRow?.equipmentSetsJson) {
    const existingSets = parseEquipmentSetsJson(teamRow.equipmentSetsJson);
    const cleanedSets = existingSets.map((s) => ({
      ...s,
      equipmentIds: s.equipmentIds.filter((id) => id !== equipmentId),
    }));
    await db
      .update(teams)
      .set({ equipmentSetsJson: JSON.stringify(cleanedSets) })
      .where(eq(teams.id, ctx.teamId));
  }

  return c.json({ success: true, message: "道具を削除しました" });
});

// =========================================================
// 7. 公式LINE 6分割リッチメニュー配信管理 API (SYSTEM_ADMIN 専用)
// =========================================================

liffAdminMgmtRouter.get("/line-richmenu/status", async (c) => {
  const access = await resolveCallerTeamAccess(c);
  if (!access.isSystemAdmin) {
    return c.json(
      { success: false, error: "この操作はシステム管理者のみ実行できます。" },
      403
    );
  }

  const accessToken = (c.env.LINE_CHANNEL_ACCESS_TOKEN || "").trim();
  const appLaunchUrl = buildLiffAppUrl(c.env, "");
  if (!accessToken) {
    return c.json({
      success: true,
      hasBotToken: false,
      appLaunchUrl,
      defaultRichMenuId: null,
      isSixPanelActive: false,
      richMenus: [],
    });
  }

  try {
    const status = await getLineRichMenuStatus(accessToken);
    const activeMenu = status.richMenus.find(
      (m) => m.richMenuId === status.defaultRichMenuId
    );
    return c.json({
      success: true,
      hasBotToken: true,
      appLaunchUrl,
      defaultRichMenuId: status.defaultRichMenuId,
      isSixPanelActive: Boolean(
        activeMenu && activeMenu.name === RICH_MENU_6PANEL_NAME
      ),
      richMenus: status.richMenus,
    });
  } catch (err: unknown) {
    console.error("[GET /line-richmenu/status Error]:", err);
    return c.json(
      { success: false, error: "LINEリッチメニュー状態の取得に失敗しました。" },
      500
    );
  }
});

liffAdminMgmtRouter.post("/line-richmenu/deploy", async (c) => {
  const access = await resolveCallerTeamAccess(c);
  if (!access.isSystemAdmin) {
    return c.json(
      { success: false, error: "この操作はシステム管理者のみ実行できます。" },
      403
    );
  }

  const accessToken = (c.env.LINE_CHANNEL_ACCESS_TOKEN || "").trim();
  if (!accessToken) {
    return c.json(
      {
        success: false,
        error: "サーバーに LINE_CHANNEL_ACCESS_TOKEN が設定されていません。",
      },
      503
    );
  }

  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      appLaunchUrl?: string;
    };
    const customUrl = (body.appLaunchUrl || "").trim();
    const appLaunchUrl =
      customUrl && /^https:\/\//i.test(customUrl)
        ? customUrl
        : buildLiffAppUrl(c.env, "");

    const assetUrl = new URL(RICH_MENU_6PANEL_IMAGE_PATH, c.req.url).toString();
    const assetRes = await c.env.ASSETS.fetch(new Request(assetUrl));
    if (!assetRes.ok) {
      return c.json(
        {
          success: false,
          error: `リッチメニュー画像アセット（${RICH_MENU_6PANEL_IMAGE_PATH}）の取得に失敗しました。`,
        },
        500
      );
    }
    const imageBytes = await assetRes.arrayBuffer();

    const result = await deploySixPanelRichMenu({
      accessToken,
      appLaunchUrl,
      imageBytes,
      cleanupOldManagedMenus: true,
    });

    if (!result.success) {
      return c.json({ success: false, error: result.error }, 502);
    }

    return c.json({
      success: true,
      richMenuId: result.richMenuId,
      appLaunchUrl,
      cleanedCount: result.cleanedCount ?? 0,
      message: "6分割リッチメニューを公式LINEへ反映しました。",
    });
  } catch (err: unknown) {
    console.error("[POST /line-richmenu/deploy Error]:", err);
    return c.json(
      { success: false, error: "リッチメニューの反映処理でエラーが発生しました。" },
      500
    );
  }
});

liffAdminMgmtRouter.delete("/line-richmenu/default", async (c) => {
  const access = await resolveCallerTeamAccess(c);
  if (!access.isSystemAdmin) {
    return c.json(
      { success: false, error: "この操作はシステム管理者のみ実行できます。" },
      403
    );
  }

  const accessToken = (c.env.LINE_CHANNEL_ACCESS_TOKEN || "").trim();
  if (!accessToken) {
    return c.json(
      {
        success: false,
        error: "サーバーに LINE_CHANNEL_ACCESS_TOKEN が設定されていません。",
      },
      503
    );
  }

  const result = await clearDefaultLineRichMenu(accessToken);
  if (!result.success) {
    return c.json({ success: false, error: result.error }, 502);
  }

  return c.json({
    success: true,
    message: "API側のデフォルトリッチメニュー設定を解除しました。",
  });
});

export default liffAdminMgmtRouter;
