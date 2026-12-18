// filepath: src/api/liff.ts
import { Hono, type Context } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq, desc, asc, gte, and, or, inArray, isNotNull, sql } from "drizzle-orm";
import {
  teams,
  organizations,
  organizationMembers,
  matches,
  matchLineups,
  atBats,
  baseAdvances,
  playLogs,
  matchScorebookSnapshots,
  matchLiveReports,
  events,
  attendances,
  venues,
  teamMembers,
  players,
  user,
  account,
  eventCarpools,
  eventCarpoolRiders,
  memberCars,
  eventCarpoolSettings,
  carpoolLiveLocations,
  galleryAlbums,
  teamDocuments,
  teamFaqs,
  teamRules,
  teamLinks,
  parentChildRelations,
  tournaments,
  teamEquipments,
  eventEquipments,
  teamGroups,
  teamGroupMembers,
  teamRoleSettings,
  teamSpecialEvents,
  teamSpecialEventResponses,
  teamNotices,
  teamNoticeReads,
  teamFeeRecords,
  teamUmpireProfiles,
} from "@/db/schema";
import { buildDemoSpecialEventsBundle } from "@/lib/liff/special-events-schema";
import { buildHubSpecialEventSummariesFromRaw } from "@/api/liff/special-events";
import { buildDemoNoticesBundle } from "@/lib/liff/notices-schema";
import {
  buildHubPinnedNoticesFromRaw,
  canPostTeamNotices,
} from "@/api/liff/notices";
import { parseOrganizationProfileDetails } from "@/lib/liff/team-profile-schema";
import {
  DEMO_DEFAULT_HUB_TICKER_CONFIG,
  DEMO_HUB_TICKER_SERVER_CONTEXT,
  parseHubTickerConfigJson,
  type HubTickerLiveReportSummary,
  type HubTickerServerContext,
} from "@/lib/liff/hub-ticker";
import { resolveActivityGroupLocationsWithVenueMap } from "@/lib/liff/hub-calendar-groups";
import type {
  OfficialPitcherDecision,
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";
import {
  DEMO_SCHEDULED_MATCH_CARPOOL_SYNC,
  parseMatchDayOpsJson,
  type LiffAdultMemberOption,
  type LiffMatchOpsContextResponse,
  type LiffMatchScheduleCarpoolCar,
  type LiffMatchScheduleSyncInfo,
  type LiffMyMatchIdentity,
} from "@/lib/liff/match-day-ops";
import {
  createEmptyCarpoolRouteConfig,
  formatCarpoolJstDateAndTime,
  parseCarpoolRouteConfig,
  resolveEffectiveDepartureLocation,
} from "@/lib/liff/carpool-route";
import { parseCustomCarpoolEquipmentsJson } from "@/lib/liff/carpool-custom-equipments";
import { aggregateTeamPlayerPositions } from "@/lib/liff/player-positions-and-growth";
import {
  comparePlayersByConditionAndUniform,
  findUpcomingPlayerConditionPeriod,
  getTodayJstDateKey,
  isNonActiveConditionStatus,
  maskConditionPeriodsForViewer,
  normalizeIsoDateKey,
  normalizePlayerConditionStatus,
  resolveEffectivePlayerConditionOnDate,
  shiftIsoDateKeyByDays,
  type PlayerConditionPeriod,
  type PlayerConditionStatus,
} from "@/lib/liff/player-condition";
import {
  normalizeCanonicalPositionCode,
  parseDateInputToUnixSeconds,
  parsePlayerProfileDetails,
  type PlayerProfileDetails,
} from "@/lib/liff/player-profile-schema";
import {
  cleanupLeavePeriodsMatchAttendance,
  cleanupPreJoinMatchAttendance,
  loadSinglePlayerConditionPeriods,
  loadTeamPlayerConditionPeriodsMap,
} from "@/lib/player-roster-cleanup";
import { ensureAllSchemasOnce, ensureEventColumns, ensureRulesTable, ensureLinksTable, ensureMemberOrderColumn, ensureStatusConfigColumn, ensureMemberSubLabelsColumn, ensureMatchLineupColumns, ensurePlayerProfileColumns, ensurePlayerConditionPeriodsTable, ensureVenuesColumns, ensureScheduleDefaultTimesColumn } from "@/lib/db-helper";
import { loadPreferredActiveTeam, savePreferredActiveTeam } from "@/lib/user-active-team";
import { syncAdminMemberPlayerLinks } from "@/lib/liff/admin-member-links";
import {
  isMemberAttendanceTargetFlag,
  isMemberOrgWideFlag,
  syncOrgWideMemberAcrossSiblingSquads,
  syncOrgWideMemberProfileFields,
  type LinkedSquadMemberState,
  type SiblingSquadSummary,
} from "@/lib/liff/org-member-sync";
import {
  sortMultiOrgTeamsForSwitcher,
  sortSquadsByCustomOrder,
} from "@/lib/liff/squad-sort";
import { deleteR2UrlsSafely } from "@/lib/r2-cleanup";
import {
  parseSubLinksJson,
  serializeSubLinksJson,
  validateAndNormalizeSubLinksInput,
} from "@/lib/liff/team-links-schema";
import {
  buildParentToChildrenMap,
  classifyTeamAttendanceRosters,
  computeEventGroupAttendance,
  DEMO_GROUP_ATTEND_COUNT_LIST,
  isMemberAttendanceTarget,
  normalizeGroupStatusSummaryConfig,
  resolveInitialAttendanceBoardGroup,
  type ClassifiedTeamAttendanceRosters,
} from "@/lib/liff/group-attendance";
import {
  DEFAULT_TEAM_SCHEDULE_TIMES,
  extractRawTimeHHMM,
  normalizeTeamScheduleDefaultTimes,
  resolveDefaultScheduleTimesForDate,
} from "@/lib/liff/schedule-default-times";
import { normalizeLegacyForceOutAtBat } from "@/lib/liff/scorebook-fielding";
import {
  classifyAtBatResultToken,
  evaluateHalfInningEarnedRunDetails,
  evaluateMatchPitcherDecisions,
  evaluateOfficialBattingTitleQualification,
  evaluateOfficialStreaks,
  extractFieldingCreditsForAtBat,
  formatOfficialBaseballRate,
  formatOfficialEra,
  getOfficialRegulationPitchingOuts,
  isMidAtBatStrikeoutChargedToPriorBatter,
  isMidAtBatWalkChargedToPriorPitcher,
  mapSnapshotAdvancesToPitchingEvents,
  normalizeRegulationInnings,
  type HalfInningAdvanceEventInput,
  type HalfInningAtBatPitchingInput,
  type MatchDefenseInningChronologyInput,
  type OfficialStreakGameLogInput,
  type RegulationInningsCount,
} from "@/lib/liff/baseball-official-rules";
import {
  DEFAULT_PRACTICE_MATCH_LABEL,
  extractPracticeMatchLabelFromJson,
  extractScoreTeamNameModeFromJson,
} from "@/lib/liff/scorebook-symbol-rules";
import type { WorkerEnv, AuthUser } from "@/types/api";
import { ensureAuthSchema, getAuth } from "@/lib/auth";
import {
  canManageSystem,
  canManageTeam,
  evaluateEffectiveRolePermissions,
  normalizeAttendanceGroupOverride,
  parseMemberSubRoles,
  parseTeamRoleDefinitions,
  resolveAdultMemberGroupAffiliation,
  resolvePrimaryStaffRoleKey,
  resolveRoleLabel,
  toStoredAttendanceGroup,
  type AttendanceGroupOverride,
  type ResolvedAttendanceCategory,
} from "@/lib/roles";
import {
  extractHeaderUserId,
  extractHeaderUserName,
  invalidateCallerTeamAccessBurstCache,
  linkVerifiedLiffLineUserToCaller,
  parseSubRolesList,
  resolveCallerTeamAccess,
  verifyLineAccessTokenWithLineApi,
} from "@/lib/team-access";
import {
  buildGoogleMapsEmbedFromUrl,
  expandGoogleMapsShortUrl,
  isGoogleMapsShortUrl,
} from "@/lib/google-maps";
import {
  buildTeamSubqueryTenantWhere,
  buildTeamTenantWhere,
  canCallerMutateTenantEntity,
  resolveTeamTenantIds,
} from "@/lib/tenant-scope";
import { validateSafeHttpUrl } from "@/lib/utils";

const app = new Hono<{ Bindings: WorkerEnv }>();

const toBoolean = (val: unknown, defaultVal = false): boolean => {
  if (val === true || val === 1 || val === "1" || val === "true") return true;
  if (val === false || val === 0 || val === "0" || val === "false") return false;
  return defaultVal;
};

function chunkArray<T>(items: readonly T[], size = 80): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

const IGNORED_MOCK_USER_IDS = new Set(["cached-user", "mock-user-12345"]);

/**
 * 🔑 LINE userId / Web Better-Auth userId を `account` テーブル経由で双方向展開するヘルパー
 * - Google等でWeb登録済みのユーザーに LINE `U...` が紐づいている場合 (accountId -> userId)
 * - LINE `U...` でメンバー登録済みのユーザーが Web LINEログインした場合 (userId -> accountId)
 * の双方を漏れなく解決する。
 */
async function expandCandidateUserIds(
  db: ReturnType<typeof drizzle>,
  rawIds: Array<string | null | undefined>
): Promise<string[]> {
  const idSet = new Set<string>();
  for (const raw of rawIds) {
    const trimmed = raw?.trim();
    if (trimmed && !IGNORED_MOCK_USER_IDS.has(trimmed)) {
      idSet.add(trimmed);
    }
  }
  if (idSet.size === 0) return [];

  try {
    const initialIds = Array.from(idSet);
    const linkedRows = await db
      .select({ userId: account.userId, accountId: account.accountId })
      .from(account)
      .where(
        or(
          inArray(account.accountId, initialIds),
          inArray(account.userId, initialIds)
        )
      )
      .all();

    const newlyDiscoveredUserIds: string[] = [];
    for (const row of linkedRows) {
      if (row.userId && !IGNORED_MOCK_USER_IDS.has(row.userId) && !idSet.has(row.userId)) {
        idSet.add(row.userId);
        newlyDiscoveredUserIds.push(row.userId);
      }
      if (row.accountId && !IGNORED_MOCK_USER_IDS.has(row.accountId)) {
        idSet.add(row.accountId);
      }
    }

    // 1段目で新たな Better-Auth userId が見つかった場合のみ、それに紐づく別プロバイダ accountId を補完
    if (newlyDiscoveredUserIds.length > 0) {
      const extraRows = await db
        .select({ accountId: account.accountId })
        .from(account)
        .where(inArray(account.userId, newlyDiscoveredUserIds))
        .all();
      for (const row of extraRows) {
        if (row.accountId && !IGNORED_MOCK_USER_IDS.has(row.accountId)) {
          idSet.add(row.accountId);
        }
      }
    }
  } catch (err) {
    console.warn("expandCandidateUserIds warning:", err);
  }

  return Array.from(idSet);
}

const IGNORED_GENERIC_USER_NAMES = new Set([
  "メンバー",
  "LINEユーザー",
  "ゲスト",
  "新規メンバー",
  "保護者",
  "選手",
  "name",
]);

function normalizeMemberName(raw: string): string {
  return raw.replace(/[\s　()（）【】［］\[\]]+/g, "").trim();
}

function hasFatherRoleTag(name: string): boolean {
  return /(?:父|パパ|お父さん|夫)/.test(name);
}

function hasMotherRoleTag(name: string): boolean {
  return /(?:母|ママ|お母さん|妻)/.test(name);
}

/**
 * 「小西 父」→「小西」、「風岡（母）」→「風岡」のように末尾の続柄ラベルを除いた苗字ステムを抽出
 */
function extractParentSurnameStem(rawName: string): string {
  return rawName
    .replace(/[\s　()（）【】［］\[\]]*(?:お父さん|お母さん|保護者|パパ|ママ|父|母|夫|妻)[\s　()（）【】［］\[\]]*$/g, "")
    .replace(/[\s　()（）【】［］\[\]]+/g, "")
    .trim();
}

/**
 * 「中島 敏文」⇔「敏文中島」、「守 佐藤」⇔「佐藤守」のように姓名順の揺れも吸収した正規化名セットを生成
 */
function buildCanonicalPersonNameSet(raw: string | null | undefined): Set<string> {
  const result = new Set<string>();
  if (!raw) return result;
  const trimmed = raw.trim();
  if (!trimmed || IGNORED_GENERIC_USER_NAMES.has(trimmed)) return result;

  const direct = normalizeMemberName(trimmed);
  if (direct && !IGNORED_GENERIC_USER_NAMES.has(direct)) {
    result.add(direct);
  }

  const tokens = trimmed
    .replace(/[()（）【】［］\[\]]+/g, " ")
    .trim()
    .split(/[\s　]+/)
    .filter(Boolean);
  if (tokens.length === 2) {
    const ab = normalizeMemberName(tokens[0] + tokens[1]);
    const ba = normalizeMemberName(tokens[1] + tokens[0]);
    if (ab) result.add(ab);
    if (ba) result.add(ba);
  }
  return result;
}

/**
 * 🏷️ 大人メンバー（保護者・指導者等）の安全な名前照合ヘルパー
 * 1) 空白・括弧を除去した正規化名の完全一致を最優先（複数ある場合は非 tm_ の正規IDを優先）
 * 2) 部分一致は父/母の逆転を防ぎ、候補が1名に一意特定できる場合のみ採用（同姓の父母誤爆を防止）
 * 3) 「苗字 父 / 苗字 母」形式の名簿に対し、「苗字＋実名（例：小西敏幸 → 小西 父）」で一意の家族に該当する場合は安全に解決
 */
function findMatchingAdultMemberByName<
  T extends {
    id: string;
    name: string | null;
    userId?: string | null;
    memberType?: string | null;
    status?: string | null;
  }
>(
  members: T[],
  searchNames: Array<string | null | undefined>,
  options?: { allowAmbiguousFamilyParent?: boolean }
): T | null {
  const adultActive = members.filter(
    (m) => m.memberType !== "player" && (m.status === "active" || !m.status) && Boolean(m.name?.trim())
  );
  if (adultActive.length === 0) return null;

  const cleanQueries = searchNames
    .map((s) => (s ? s.trim() : ""))
    .filter((s) => s.length > 0 && !IGNORED_GENERIC_USER_NAMES.has(s));

  for (const q of cleanQueries) {
    const normQ = normalizeMemberName(q);
    if (!normQ) continue;
    const exactMatches = adultActive.filter((m) => normalizeMemberName(m.name || "") === normQ);
    if (exactMatches.length === 1) return exactMatches[0];
    if (exactMatches.length > 1) {
      return exactMatches.find((m) => !m.id.startsWith("tm_")) || exactMatches[0];
    }
  }

  for (const q of cleanQueries) {
    const normQ = normalizeMemberName(q);
    if (!normQ || normQ.length < 2) continue;
    const qIsFather = hasFatherRoleTag(q);
    const qIsMother = hasMotherRoleTag(q);

    const partialMatches = adultActive.filter((m) => {
      const rawM = m.name || "";
      const normM = normalizeMemberName(rawM);
      if (!normM) return false;
      if (qIsFather && hasMotherRoleTag(rawM)) return false;
      if (qIsMother && hasFatherRoleTag(rawM)) return false;
      return normM.includes(normQ) || normQ.includes(normM);
    });

    if (partialMatches.length === 1) {
      return partialMatches[0];
    }
  }

  // 3) 名簿側が「苗字 父」「苗字 母」形式で、ユーザー名が「小西敏幸」「風岡 太郎」のようなフルネームの場合の家族照合
  for (const q of cleanQueries) {
    const normQ = normalizeMemberName(q);
    if (!normQ || normQ.length < 2) continue;
    const qIsFather = hasFatherRoleTag(q);
    const qIsMother = hasMotherRoleTag(q);
    const qTokens = q.trim().split(/[\s　]+/).filter(Boolean);
    const qFirstTokenNorm = qTokens.length >= 2 ? normalizeMemberName(qTokens[0]) : "";

    const stemCandidates: Array<{ member: T; stem: string }> = [];
    for (const m of adultActive) {
      const rawM = m.name || "";
      if (!hasFatherRoleTag(rawM) && !hasMotherRoleTag(rawM)) continue;
      if (qIsFather && hasMotherRoleTag(rawM)) continue;
      if (qIsMother && hasFatherRoleTag(rawM)) continue;

      const stem = extractParentSurnameStem(rawM);
      if (!stem) continue;

      const isStemMatch =
        (stem.length >= 2 && normQ.startsWith(stem)) ||
        (stem.length === 1 && qFirstTokenNorm === stem);

      if (isStemMatch) {
        stemCandidates.push({ member: m, stem });
      }
    }

    if (stemCandidates.length === 0) continue;
    const distinctStems = new Set(stemCandidates.map((c) => c.stem));
    if (distinctStems.size !== 1) continue; // 複数家族にまたがる場合は誤爆防止のためスキップ

    const familyMembers = stemCandidates.map((c) => c.member);
    if (familyMembers.length === 1) {
      return familyMembers[0];
    }

    // 同一家族内で片方の親が既に別アカウント連携済みで、もう片方のみ userId 未設定なら未設定枠を採用
    const unlinkedMembers = familyMembers.filter((m) => !m.userId);
    if (unlinkedMembers.length === 1) {
      return unlinkedMembers[0];
    }

    // 閲覧・出欠権限解決時は同一家族の代表レコードを返却（家族間で権限共有されるため安全）
    if (options?.allowAmbiguousFamilyParent) {
      return (
        familyMembers.find((m) => !m.id.startsWith("tm_") && hasFatherRoleTag(m.name || "")) ||
        familyMembers.find((m) => !m.id.startsWith("tm_")) ||
        familyMembers[0]
      );
    }
  }

  return null;
}

/**
 * 🔗 チーム内メンバーの `user.name` と表示名を照合する読み取り専用ヘルパー
 * ⚠️ セキュリティ原則（CRIT-04）: 表示名一致のみを根拠に `account` テーブルへ自動連携書き込みを行うことは厳禁。
 */
async function findAndAutoLinkMemberByUserTableName<
  T extends {
    id: string;
    name: string | null;
    userId: string | null;
    memberType?: string | null;
    status?: string | null;
  }
>(
  db: ReturnType<typeof drizzle>,
  members: T[],
  searchNames: Array<string | null | undefined>,
  _rawLineUserId?: string | null
): Promise<T | null> {
  const queryCanonical = new Set<string>();
  for (const s of searchNames) {
    for (const c of buildCanonicalPersonNameSet(s)) {
      if (c.length >= 2) queryCanonical.add(c);
    }
  }
  if (queryCanonical.size === 0) return null;

  const adultWithUid = members.filter(
    (m) =>
      m.memberType !== "player" &&
      (m.status === "active" || !m.status) &&
      Boolean(m.userId?.trim())
  );
  if (adultWithUid.length === 0) return null;

  const memberUserIds = Array.from(
    new Set(adultWithUid.map((m) => m.userId!.trim()).filter(Boolean))
  );
  if (memberUserIds.length === 0) return null;

  try {
    const linkedUsers: Array<{ id: string; name: string }> = [];
    for (const batch of chunkArray(memberUserIds, 80)) {
      const rows = await db
        .select({ id: user.id, name: user.name })
        .from(user)
        .where(inArray(user.id, batch))
        .all();
      linkedUsers.push(...rows);
    }

    const matchedUserIds = new Set<string>();
    for (const u of linkedUsers) {
      const uNames = buildCanonicalPersonNameSet(u.name);
      for (const cn of uNames) {
        if (queryCanonical.has(cn)) {
          matchedUserIds.add(u.id);
          break;
        }
      }
    }

    if (matchedUserIds.size !== 1) return null;
    const targetUserId = Array.from(matchedUserIds)[0];
    const matchedMembers = adultWithUid.filter((m) => m.userId === targetUserId);
    if (matchedMembers.length === 0) return null;

    return matchedMembers.find((m) => !m.id.startsWith("tm_")) || matchedMembers[0];
  } catch (err) {
    console.warn("findAndAutoLinkMemberByUserTableName warning:", err);
    return null;
  }
}

/**
 * 🔑 `account` テーブル経由での確定済み連携アカウントID展開
 * ⚠️ 未承認・未招待ユーザーの他人名義混入を防ぐため、表示名によるチーム横断の推測紐付けは行わない。
 */
async function autoLinkAndExpandCandidateUserIds(
  db: ReturnType<typeof drizzle>,
  rawIds: Array<string | null | undefined>,
  _searchNames?: Array<string | null | undefined>
): Promise<string[]> {
  return expandCandidateUserIds(db, rawIds);
}

// 🛡️ セキュリティ不変条件: グローバル認証テーブル `account` への書き込みは Better-Auth 本人認証フロー専用とし、
// チーム管理者API（メンバー統合等）からの直接 INSERT / UPDATE は一切行わない。

const extractMatchDateKey = (raw: string | null | undefined): string => {
  if (!raw) return "";
  const m = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!m) return "";
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
};

const extractEventRawIsoDateKey = (
  val: Date | number | string | null | undefined
): string => {
  if (!val) return "";
  if (typeof val === "string") {
    const m = val.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  const ms =
    val instanceof Date
      ? val.getTime()
      : typeof val === "number"
        ? val
        : new Date(val).getTime();
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toISOString().slice(0, 10);
};

const toEventJstDateKey = (
  val: Date | number | string | null | undefined
): string => {
  if (!val) return "";
  const ms =
    val instanceof Date
      ? val.getTime()
      : typeof val === "number"
        ? val
        : new Date(val).getTime();
  if (!Number.isFinite(ms)) return "";
  const jst = new Date(ms + 9 * 3600 * 1000);
  return jst.toISOString().slice(0, 10);
};

const toEventJstTimeText = (
  val: Date | number | string | null | undefined
): string | null => {
  if (!val) return null;
  const ms =
    val instanceof Date
      ? val.getTime()
      : typeof val === "number"
        ? val
        : new Date(val).getTime();
  if (!Number.isFinite(ms)) return null;
  const jst = new Date(ms + 9 * 3600 * 1000);
  const hh = String(jst.getUTCHours()).padStart(2, "0");
  const mi = String(jst.getUTCMinutes()).padStart(2, "0");
  if (hh === "00" && mi === "00") return null;
  return `${hh}:${mi}`;
};

const resolveEventDisplayStartTime = (
  startAt: Date | number | string | null | undefined,
  matchedDateKey?: string
): string | null => {
  if (!startAt) return null;
  const rawDate = extractEventRawIsoDateKey(startAt);
  const rawTime = extractRawTimeHHMM(startAt);
  if (matchedDateKey && rawDate && rawDate !== matchedDateKey && toEventJstDateKey(startAt) === matchedDateKey) {
    return toEventJstTimeText(startAt);
  }
  if (rawTime && rawTime !== "00:00") {
    return rawTime;
  }
  return toEventJstTimeText(startAt);
};

const findSameDayScheduleEvent = <
  T extends {
    id: string;
    startAt: Date | number | string | null;
    eventType?: string | null;
    amType?: string | null;
    pmType?: string | null;
  },
>(
  eventRows: ReadonlyArray<T>,
  dateKey: string
): T | undefined => {
  if (!dateKey) return undefined;
  const rawSameDay = eventRows.filter(
    (ev) => extractEventRawIsoDateKey(ev.startAt) === dateKey
  );
  if (rawSameDay.length > 0) {
    return (
      rawSameDay.find(
        (ev) =>
          ev.eventType === "match" ||
          ev.amType === "match" ||
          ev.pmType === "match"
      ) || rawSameDay[0]
    );
  }
  const jstSameDay = eventRows.filter(
    (ev) => toEventJstDateKey(ev.startAt) === dateKey
  );
  return (
    jstSameDay.find(
      (ev) =>
        ev.eventType === "match" ||
        ev.amType === "match" ||
        ev.pmType === "match"
    ) || jstSameDay[0]
  );
};

/**
 * 🚗 予定試合（scheduled 等）のカード向けに、同日スケジュール・配車情報を N+1 ゼロで一括解決する
 */
async function buildScheduledMatchCarpoolSyncMap(
  db: ReturnType<typeof drizzle>,
  teamId: string,
  matchRows: ReadonlyArray<{
    id: string;
    date: string | null;
    status: string | null;
    matchDayOps?: unknown;
  }>,
  preloadedEvents?: ReadonlyArray<typeof events.$inferSelect>
): Promise<Map<string, LiffMatchScheduleSyncInfo>> {
  const result = new Map<string, LiffMatchScheduleSyncInfo>();
  const candidateMatches = matchRows.filter(
    (m) => m.status !== "finished" && m.status !== "live"
  );
  if (candidateMatches.length === 0) {
    return result;
  }

  const teamEvents =
    preloadedEvents ??
    (await db
      .select()
      .from(events)
      .where(eq(events.teamId, teamId))
      .orderBy(desc(events.startAt))
      .all()
      .catch(() => [] as Array<typeof events.$inferSelect>));

  if (teamEvents.length === 0) {
    return result;
  }

  const eventIdByMatchId = new Map<string, string>();
  const matchedDateKeyByEventId = new Map<string, string>();
  const targetEventMap = new Map<string, (typeof teamEvents)[number]>();

  for (const m of candidateMatches) {
    const ops = parseMatchDayOpsJson(m.matchDayOps);
    if (ops.carpoolMode === "none") continue;

    const dateKey = extractMatchDateKey(m.date);
    let targetEvent: (typeof teamEvents)[number] | undefined;
    if (ops.linkedEventId) {
      targetEvent = teamEvents.find((ev) => ev.id === ops.linkedEventId);
    }
    if (!targetEvent && dateKey) {
      targetEvent = findSameDayScheduleEvent(teamEvents, dateKey);
    }

    if (targetEvent) {
      eventIdByMatchId.set(m.id, targetEvent.id);
      if (dateKey) matchedDateKeyByEventId.set(targetEvent.id, dateKey);
      targetEventMap.set(targetEvent.id, targetEvent);
    }
  }

  const targetEventIds = Array.from(targetEventMap.keys());
  if (targetEventIds.length === 0) {
    return result;
  }

  const eventIdChunks: string[][] = [];
  for (let i = 0; i < targetEventIds.length; i += 80) {
    eventIdChunks.push(targetEventIds.slice(i, i + 80));
  }

  const [carpoolChunkResults, settingsChunkResults] = await Promise.all([
    Promise.all(
      eventIdChunks.map((chunk) =>
        db
          .select({
            id: eventCarpools.id,
            eventId: eventCarpools.eventId,
            driverName: teamMembers.name,
            capacity: eventCarpools.capacity,
            carType: eventCarpools.carType,
            carName: memberCars.name,
            carColor: memberCars.color,
            numberPlate: memberCars.numberPlate,
          })
          .from(eventCarpools)
          .leftJoin(teamMembers, eq(eventCarpools.driverId, teamMembers.id))
          .leftJoin(memberCars, eq(eventCarpools.carId, memberCars.id))
          .where(inArray(eventCarpools.eventId, chunk))
          .all()
      )
    ),
    Promise.all(
      eventIdChunks.map((chunk) =>
        db
          .select({
            eventId: eventCarpoolSettings.eventId,
            routeConfigJson: eventCarpoolSettings.routeConfigJson,
          })
          .from(eventCarpoolSettings)
          .where(inArray(eventCarpoolSettings.eventId, chunk))
          .all()
          .catch(() => [])
      )
    ),
  ]);
  const allCarpools = carpoolChunkResults.flat();
  const routeConfigByEventId = new Map<string, ReturnType<typeof parseCarpoolRouteConfig>>();
  for (const sRow of settingsChunkResults.flat()) {
    if (!sRow.eventId) continue;
    routeConfigByEventId.set(
      sRow.eventId,
      parseCarpoolRouteConfig(sRow.routeConfigJson)
    );
  }

  const carpoolIds = allCarpools.map((c) => c.id);
  const carpoolIdChunks: string[][] = [];
  for (let i = 0; i < carpoolIds.length; i += 80) {
    carpoolIdChunks.push(carpoolIds.slice(i, i + 80));
  }

  const riderChunkResults =
    carpoolIdChunks.length > 0
      ? await Promise.all(
          carpoolIdChunks.map((chunk) =>
            db
              .select({
                carpoolId: eventCarpoolRiders.carpoolId,
                riderPlayerName: players.name,
                riderMemberName: teamMembers.name,
                riderMemberType: teamMembers.memberType,
              })
              .from(eventCarpoolRiders)
              .leftJoin(players, eq(eventCarpoolRiders.playerId, players.id))
              .leftJoin(
                teamMembers,
                eq(eventCarpoolRiders.memberId, teamMembers.id)
              )
              .where(inArray(eventCarpoolRiders.carpoolId, chunk))
              .all()
          )
        )
      : [];
  const allRiders = riderChunkResults.flat();

  const ridersByCarpoolId = new Map<string, typeof allRiders>();
  for (const r of allRiders) {
    if (!r.carpoolId) continue;
    const list = ridersByCarpoolId.get(r.carpoolId) || [];
    list.push(r);
    ridersByCarpoolId.set(r.carpoolId, list);
  }

  const carpoolsByEventId = new Map<string, typeof allCarpools>();
  for (const car of allCarpools) {
    if (!car.eventId) continue;
    const list = carpoolsByEventId.get(car.eventId) || [];
    list.push(car);
    carpoolsByEventId.set(car.eventId, list);
  }

  const syncByEventId = new Map<string, LiffMatchScheduleSyncInfo>();
  for (const [evId, targetEvent] of targetEventMap.entries()) {
    const carpoolsList = carpoolsByEventId.get(evId) || [];
    const cars: LiffMatchScheduleCarpoolCar[] = carpoolsList.map(
      (car, index) => {
        const riders = ridersByCarpoolId.get(car.id) || [];
        const passengers = riders.map((r) => {
          if (r.riderPlayerName) {
            return {
              name: `${r.riderPlayerName} (選手)`,
              type: "player" as const,
            };
          }
          return {
            name: `${r.riderMemberName || "メンバー"} (${
              r.riderMemberType === "staff" ? "指導者" : "保護者"
            })`,
            type: "adult" as const,
          };
        });

        return {
          carNumber: index + 1,
          driverName: car.driverName || "ドライバー",
          carModel: car.carName
            ? `${car.carName}${car.carColor ? ` (${car.carColor})` : ""}`
            : "登録車",
          plate: car.numberPlate || "未登録",
          capacity: car.capacity ?? 4,
          isCargo: car.carType === "cargo",
          isBus: car.carType === "bus",
          passengers,
        };
      }
    );

    const gatherTimeRaw = resolveEventDisplayStartTime(
      targetEvent.startAt,
      matchedDateKeyByEventId.get(evId)
    );
    const parsedRoute = routeConfigByEventId.get(evId);
    const routeDeparture = parsedRoute?.config.departureLocation?.trim() || "";
    const routeGatherTime = parsedRoute?.config.gatherTimeText?.trim() || "";
    syncByEventId.set(evId, {
      eventId: targetEvent.id,
      title: targetEvent.title,
      dutyGroup: targetEvent.dutyGroup || null,
      needsLunch: toBoolean(targetEvent.needsLunch, false),
      needsSnack: toBoolean(targetEvent.needsSnack, false),
      gatherTime: routeGatherTime || (gatherTimeRaw ? `${gatherTimeRaw}頃` : null),
      gatherLocation: routeDeparture || targetEvent.location || null,
      destination: targetEvent.location || null,
      cars,
    });
  }

  for (const [matchId, evId] of eventIdByMatchId.entries()) {
    const sync = syncByEventId.get(evId);
    if (sync) {
      result.set(matchId, sync);
    }
  }

  return result;
}

/**
 * デモチーム（体験用サンプルデータ）
 */
const DEMO_TEAM_LOGO_URL = "/demo-team-logo.svg";

const DEMO_TEAM = {
  id: "demo-team",
  name: "iScore ドリームス (体験デモ)",
  orgName: "iScore ドリームス",
  teamName: "体験デモチーム",
  shortName: "ドリームス",
  scoreTeamNameMode: "organization" as const,
  practiceMatchLabel: DEFAULT_PRACTICE_MATCH_LABEL,
  managerName: "山田 監督",
  homeGround: "多摩川緑地野球場 (1面)",
  logoImageUrl: DEMO_TEAM_LOGO_URL as string | undefined,
  coverImageUrl: undefined as string | undefined,
  year: 2026,
  role: "admin",
  subRoles: [] as string[],
  isDemo: true,
  canManage: true,
  canManageOps: true,
  canManagePlayers: true,
  canEditScore: true,
  canEditSchedule: true,
  canEditCarpool: true,
  canMutate: true,
};

const DEMO_NEXT_EVENT = {
  id: "demo-ev-1",
  title: "秋季大会 2回戦 vs レッドソックス",
  date: "8月30日(日)",
  time: "08:30 集合 (09:30 PB)",
  location: "多摩川緑地野球場 (1面)",
  eventType: "match",
  dutyGroup: "B班 (鍵・救急)",
  carInfo: "配車 4台 / 18名乗車",
  needsLunch: true,
  importantNotice: "球場駐車場は各チーム4台までの制限あり（乗り合わせ厳守・金属スパイク禁止）",
  attendCount: { present: 26, absent: 4, pending: 2 },
  groupAttendCount: DEMO_GROUP_ATTEND_COUNT_LIST[0],
};

const DEMO_MATCHES = [
  {
    id: "demo-match-1",
    opponent: "横浜ベイブルース",
    tournamentName: "川崎市秋季大会 1回戦",
    date: "2026/08/23",
    status: "finished",
    myScore: 7,
    opponentScore: 4,
    youtubeUrl: "https://www.youtube.com/watch?v=qkRUcYHJ1JI", // 2023 WBC 決勝 日本代表 優勝ハイライト (MLB公式)
    matchType: "official",
    battingOrder: "first" as const,
    venueName: "市民第2球場",
    venueShortName: "市民第2",
    innings: 7,
    myInningScores: [2, 0, 1, 3, 0, 1, 0],
    opponentInningScores: [0, 1, 0, 0, 2, 1, 0],
    hasLineup: true,
    hasScorebook: true,
    hasPhotos: true,
    photoCount: 6,
    galleryAlbumId: "demo-album-match-1",
    matchDayOps: {
      staffRoles: [
        { roleKey: "umpire", roleLabel: "審判", assignees: ["小西 父", "中島 父"], note: "球審・塁審（当日割振）" },
        { roleKey: "scorer", roleLabel: "スコアラー", assignees: ["佐藤 ママ"], note: "公式本部席" },
        { roleKey: "bso_board", roleLabel: "BSO・得点板", assignees: ["高橋 父"] },
        { roleKey: "line_live", roleLabel: "LINE速報", assignees: ["鈴木 パパ"] },
        { roleKey: "video_camera", roleLabel: "動画撮影", assignees: ["山本 父"], note: "バックネット裏" },
      ],
    },
  },
  {
    id: "demo-match-2",
    opponent: "ブルーサンダース",
    tournamentName: "練習試合",
    date: "2026/08/09",
    status: "finished",
    myScore: 4,
    opponentScore: 5,
    youtubeUrl: "https://www.youtube.com/watch?v=L25-Iw6kJ7w", // 2023 WBC 優勝決定 最終イニング 大谷vsトラウト (MLB公式)
    matchType: "practice",
    battingOrder: "second" as const,
    venueName: "等々力球場",
    venueShortName: "等々力",
    innings: 7,
    myInningScores: [0, 1, 0, 2, 0, 1, 0],
    opponentInningScores: [1, 0, 2, 0, 1, 1, 0],
    hasLineup: true,
    hasScorebook: true,
    hasPhotos: false,
    photoCount: 0,
    galleryAlbumId: null,
    matchDayOps: null,
  },
  {
    id: "demo-match-3",
    opponent: "レッドソックス",
    tournamentName: "秋季大会 2回戦",
    date: "2026/11/08 09:30",
    status: "scheduled",
    myScore: 0,
    opponentScore: 0,
    youtubeUrl: null,
    matchType: "official",
    battingOrder: "first" as const,
    venueName: "多摩川緑地野球場 (1面)",
    venueShortName: "多摩川緑地",
    venueParkingInfo: "河川敷駐車場利用（可能な限り乗り合い必須）",
    innings: 7,
    myInningScores: [],
    opponentInningScores: [],
    hasLineup: false,
    hasScorebook: false,
    hasPhotos: false,
    photoCount: 0,
    galleryAlbumId: null,
    matchDayOps: {
      gatherTime: "07:45 集合 / 08:00 出発",
      gatherPlace: "桜本小学校 正門前（乗り合い出発）",
      uniform: "公式戦ユニフォーム",
      meal: "lunch_and_snack",
      staffRoles: [
        { roleKey: "umpire", roleLabel: "審判", assignees: ["田中 パパ", "小西 父", "中島 父"], note: "審判服着用（球審・塁審は当日決定）" },
        { roleKey: "scorer", roleLabel: "スコアラー", assignees: ["佐藤 ママ"], note: "公式本部席" },
        { roleKey: "bso_board", roleLabel: "BSO・得点板", assignees: ["高橋 父"], note: "ベンチ横カウント操作" },
        { roleKey: "line_live", roleLabel: "LINE速報", assignees: ["鈴木 パパ"], note: "グループLINE実況" },
        { roleKey: "buzzer", roleLabel: "ブザー", assignees: ["山田 母"], note: "放送室ブザー操作" },
        { roleKey: "video_camera", roleLabel: "動画撮影", assignees: ["山本 父"], note: "バックネット裏三脚" },
        { roleKey: "announcer_whisper", roleLabel: "アナウンス・ささやき", assignees: ["鈴木 ママ"], note: "放送室アナウンス・補助" },
        { roleKey: "pitch_count", roleLabel: "投球カウント", assignees: ["渡辺 パパ"], note: "学童70球規定・毎回の球数確認" },
      ],
    },
    scheduleSync: DEMO_SCHEDULED_MATCH_CARPOOL_SYNC,
  },
];

interface MatchCardMediaSummary {
  scorebookIds: Set<string>;
  photoByMatchId: Map<string, { photoCount: number; galleryAlbumId: string | null }>;
}

/**
 * 試合カード右上の3状態ランプ（スコア取込・写真・動画）のうち、
 * スコアブック取込状況（at_bats または非空スナップショット）と写真アルバム登録状況を
 * D1 バインド上限（<= 80）を守りつつ一括高速収集するヘルパー
 */
async function collectMatchCardMediaFlags(
  db: ReturnType<typeof drizzle>,
  teamId: string,
  matchIds: string[]
): Promise<MatchCardMediaSummary> {
  const scorebookIds = new Set<string>();
  const photoByMatchId = new Map<
    string,
    { photoCount: number; galleryAlbumId: string | null; bestAlbumPhotoCount: number }
  >();

  if (matchIds.length === 0) {
    return { scorebookIds, photoByMatchId: new Map() };
  }

  const chunks: string[][] = [];
  for (let i = 0; i < matchIds.length; i += 80) {
    chunks.push(matchIds.slice(i, i + 80));
  }

  const [abChunkResults, snapChunkResults, albumChunkResults] = await Promise.all([
    Promise.all(
      chunks.map((chunk) =>
        db
          .selectDistinct({ matchId: atBats.matchId })
          .from(atBats)
          .where(inArray(atBats.matchId, chunk))
          .all()
      )
    ),
    Promise.all(
      chunks.map((chunk) =>
        db
          .select({ matchId: matchScorebookSnapshots.matchId })
          .from(matchScorebookSnapshots)
          .where(
            and(
              inArray(matchScorebookSnapshots.matchId, chunk),
              sql`(length(coalesce(${matchScorebookSnapshots.topAtBatsJson}, '')) > 2 OR length(coalesce(${matchScorebookSnapshots.bottomAtBatsJson}, '')) > 2)`
            )
          )
          .all()
          .catch(() => [])
      )
    ),
    Promise.all(
      chunks.map((chunk) =>
        db
          .select({
            id: galleryAlbums.id,
            matchId: galleryAlbums.matchId,
            photoCount: galleryAlbums.photoCount,
          })
          .from(galleryAlbums)
          .where(
            and(
              eq(galleryAlbums.teamId, teamId),
              inArray(galleryAlbums.matchId, chunk)
            )
          )
          .all()
          .catch(() => [])
      )
    ),
  ]);

  for (const rows of abChunkResults) {
    for (const ab of rows) {
      if (ab.matchId) scorebookIds.add(ab.matchId);
    }
  }
  for (const rows of snapChunkResults) {
    for (const snap of rows) {
      if (snap.matchId) scorebookIds.add(snap.matchId);
    }
  }
  for (const rows of albumChunkResults) {
    for (const al of rows) {
      if (!al.matchId) continue;
      const count = Math.max(0, Number(al.photoCount) || 0);
      const prev = photoByMatchId.get(al.matchId);
      if (!prev) {
        photoByMatchId.set(al.matchId, {
          photoCount: count,
          galleryAlbumId: al.id,
          bestAlbumPhotoCount: count,
        });
      } else {
        prev.photoCount += count;
        if (count > prev.bestAlbumPhotoCount || !prev.galleryAlbumId) {
          prev.galleryAlbumId = al.id;
          prev.bestAlbumPhotoCount = count;
        }
      }
    }
  }

  const normalizedPhotoMap = new Map<
    string,
    { photoCount: number; galleryAlbumId: string | null }
  >();
  for (const [mId, info] of photoByMatchId.entries()) {
    normalizedPhotoMap.set(mId, {
      photoCount: info.photoCount,
      galleryAlbumId: info.galleryAlbumId,
    });
  }

  return { scorebookIds, photoByMatchId: normalizedPhotoMap };
}

/**
 * LIFF設定情報（LIFF ID）の取得
 */
app.get("/config", (c) => {
  const liffId = c.env.NEXT_PUBLIC_LIFF_ID || c.env.LIFF_ID || "";
  const miniAppUrl =
    c.env.NEXT_PUBLIC_LINE_MINIAPP_URL || c.env.LINE_MINIAPP_URL || "";
  return c.json({
    success: true,
    liffId,
    miniAppUrl,
  });
});

/**
 * iScoreCloud LINE公式アカウントとの友だち状態をサーバー側 Messaging API で確認する
 * - LINEログインチャネルに公式アカウントが未リンクの場合や外部ブラウザ環境でも、
 *   同一プロバイダー配下の Messaging API (`GET /v2/bot/profile/{userId}`) で確実に判定できる
 * - 200 OK => 友だち追加済み (`isFriend: true`)
 * - 404 Not Found => 未追加またはブロック中 (`isFriend: false`)
 * - 🔑 `X-Liff-Access-Token` が付与されている場合は LINE 公式 API で検証した
 *   「現在 LIFF でログイン中の LINE ユーザーID」を最優先で照合する。
 *   （保存済みセッション証明や Better-Auth セッションの userId が LINE 以外のログイン・
 *   統合前の旧アカウント等で、実際に友だち追加した LINE ID と一致しないメンバーの誤判定を防止）
 */
app.get("/official-account-friendship", async (c) => {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");

  const liffAccessToken = (c.req.header("x-liff-access-token") || "").trim();
  const verifiedLiffUser = liffAccessToken
    ? await verifyLineAccessTokenWithLineApi(liffAccessToken, c.env).catch(
        () => null
      )
    : null;

  const access = await resolveCallerTeamAccess(c);
  if (!access.isAuthenticated && !verifiedLiffUser) {
    return c.json({
      success: true,
      isFriend: null,
      source: "unauthenticated",
    });
  }

  // 🔗 公式LINEトーク（Webhook は LINE ユーザーIDのみ受信）でチームを認識できるよう、
  // 検証済み LIFF LINE ID をアプリ本人IDへ紐付ける（メール/Google ログイン・旧 LINE ID 参加者向け）
  if (verifiedLiffUser?.uid && access.isAuthenticated && access.primaryUserId) {
    await linkVerifiedLiffLineUserToCaller(drizzle(c.env.DB), {
      verifiedLineUserId: verifiedLiffUser.uid,
      primaryUserId: access.primaryUserId,
      primaryUserName: access.primaryUserName,
      candidateUserIds: access.candidateUserIds,
    });
  }

  const botToken = (c.env.LINE_CHANNEL_ACCESS_TOKEN || "").trim();
  if (!botToken) {
    return c.json({
      success: true,
      isFriend: null,
      source: "no_bot_token",
    });
  }

  const lineUserIds = Array.from(
    new Set(
      [
        verifiedLiffUser?.uid,
        access.primaryUserId,
        ...access.candidateUserIds,
      ]
        .map((id) => (id || "").trim())
        .filter((id) => /^U[0-9a-f]{32}$/i.test(id))
    )
  );

  if (lineUserIds.length === 0) {
    return c.json({
      success: true,
      isFriend: null,
      source: "no_line_user_id",
    });
  }

  let sawDefinitiveNotFound = false;
  for (const lineUid of lineUserIds) {
    try {
      const res = await fetch(
        `https://api.line.me/v2/bot/profile/${encodeURIComponent(lineUid)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${botToken}`,
          },
          signal: AbortSignal.timeout(4500),
        }
      );

      if (res.status === 200) {
        return c.json({
          success: true,
          isFriend: true,
          source: "messaging_api",
        });
      }
      if (res.status === 404) {
        sawDefinitiveNotFound = true;
      }
    } catch {
      // network/timeout error: fall through
    }
  }

  return c.json({
    success: true,
    isFriend: sawDefinitiveNotFound ? false : null,
    source: sawDefinitiveNotFound ? "messaging_api" : "messaging_api_unavailable",
  });
});

/**
 * ユーザーの所属チームおよび参加申請ステータス取得API
 */
app.get("/my-status", async (c) => {
  await ensureAllSchemasOnce(c.env.DB);
  const db = drizzle(c.env.DB);
  const userId = c.req.query("userId");

  try {
    const access = await resolveCallerTeamAccess(c, [userId]);
    const candidateIds = access.candidateUserIds;
    if (candidateIds.length === 0) {
      return c.json({
        success: true,
        activeTeams: [],
        pendingTeams: [],
        isDemo: true,
      });
    }

    const [memberships, allTeamsRows] = await Promise.all([
      db
        .select({
          memberId: teamMembers.id,
          teamId: teamMembers.teamId,
          role: teamMembers.role,
          status: teamMembers.status,
          teamName: teams.name,
          managerName: teams.managerName,
          orgName: organizations.name,
          logoImageUrl: organizations.logoImageUrl,
        })
        .from(teamMembers)
        .leftJoin(teams, eq(teamMembers.teamId, teams.id))
        .leftJoin(organizations, eq(teams.organizationId, organizations.id))
        .where(inArray(teamMembers.userId, candidateIds))
        .all(),
      access.isSystemAdmin || access.activeTeamIds.size > 0
        ? db
            .select({
              id: teams.id,
              name: teams.name,
              orgName: organizations.name,
              logoImageUrl: organizations.logoImageUrl,
              coverImageUrl: organizations.coverImageUrl,
            })
            .from(teams)
            .leftJoin(organizations, eq(teams.organizationId, organizations.id))
            .all()
        : Promise.resolve([]),
    ]);

    const roleByTeamId = new Map<string, string>();
    for (const m of memberships) {
      if (m.status === "active" && m.teamId) {
        roleByTeamId.set(m.teamId, m.role);
      }
    }

    const activeTeams = allTeamsRows
      .filter((t) => access.isSystemAdmin || access.activeTeamIds.has(t.id))
      .map((t) => {
        const grant = access.teamRoles.get(t.id);
        return {
          id: t.id,
          name:
            t.orgName && t.orgName !== t.name
              ? `${t.orgName} ${t.name || "チーム"}`.trim()
              : t.name || t.orgName || "チーム",
          orgName: t.orgName || t.name || "チーム",
          teamName: t.name || "チーム",
          shortName: t.name || "チーム",
          logoImageUrl: t.logoImageUrl || undefined,
          coverImageUrl: t.coverImageUrl || undefined,
          role:
            grant?.role ||
            roleByTeamId.get(t.id) ||
            (access.canManageTeamId(t.id)
              ? "admin"
              : access.canMutateTeamData(t.id)
              ? "parent"
              : "viewer"),
          subRoles: grant?.subRoles || [],
          canManage: access.canManageTeamId(t.id),
          canManageOps: access.canManageOpsForTeam(t.id),
          canManagePlayers: access.canManagePlayersForTeam(t.id),
          canEditScore: access.canEditScoreForTeam(t.id),
          canEditSchedule: access.canEditScheduleForTeam(t.id),
          canEditCarpool: access.canEditCarpoolForTeam(t.id),
          canMutate: access.canMutateTeamData(t.id),
        };
      });

    const pendingTeams = memberships
      .filter(
        (m) =>
          m.status === "pending" &&
          m.teamId &&
          !access.activeTeamIds.has(m.teamId)
      )
      .map((m) => ({
        id: m.teamId,
        name:
          m.orgName && m.orgName !== m.teamName
            ? `${m.orgName} ${m.teamName || "チーム"}`.trim()
            : m.teamName || m.orgName || "チーム",
        orgName: m.orgName || m.teamName || "チーム",
        teamName: m.teamName || "チーム",
        shortName: m.teamName || "チーム",
        logoImageUrl: m.logoImageUrl || undefined,
      }));

    return c.json({
      success: true,
      activeTeams,
      pendingTeams,
      isDemo: activeTeams.length === 0,
    });
  } catch (error: unknown) {
    console.error("Failed to load user my-status:", error);
    return c.json(
      {
        success: false,
        error: "所属チーム状態の取得に失敗しました",
        activeTeams: [],
        pendingTeams: [],
        isDemo: true,
      },
      500
    );
  }
});

/**
 * チーム参加申請API (招待コードまたはチームIDでの申請)
 */
app.post("/join", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      inviteCode?: string;
      userId?: string;
      userName?: string;
      memberType?: string;
      phone?: string;
    };
    const {
      teamId,
      inviteCode,
      userName,
      memberType: rawMemberType = "parent",
      phone,
    } = body;
    const allowedJoinMemberTypes = new Set(["parent", "player", "staff"]);
    const memberType = allowedJoinMemberTypes.has(rawMemberType)
      ? rawMemberType
      : "parent";

    const code = (inviteCode || teamId || "").trim();

    // 1. デモモード・デモコードの即時判定
    if (
      code.toUpperCase() === "DEMO2026" ||
      code.toLowerCase() === "demo" ||
      code === "demo-team" ||
      teamId === "demo-team"
    ) {
      return c.json({
        success: true,
        message: "チーム参加申請を受け付けました！管理者の承認をお待ちください。（デモ）",
        status: "pending",
        teamId: "demo-team",
        teamName: DEMO_TEAM.name,
        logoImageUrl: DEMO_TEAM.logoImageUrl,
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated || !access.primaryUserId) {
      return c.json(
        {
          success: false,
          error:
            "チーム参加申請にはLINEログイン連携が必要です。画面の案内からLINE連携を行ってから再度お試しください。",
        },
        401
      );
    }

    const effectiveUserId = access.primaryUserId;
    const effectiveUserName =
      (typeof userName === "string" && userName.trim().slice(0, 60)) ||
      access.primaryUserName ||
      "";

    if (code.length < 6) {
      return c.json(
        {
          success: false,
          error: "正しいチーム招待コード（8文字以上）を入力してください。",
        },
        400
      );
    }

    // 2. チーム特定ロジック（招待コード＝チームID完全一致、または8文字以上のUUID一意前方一致のみ許可）
    let targetTeam:
      | {
          id: string;
          name: string;
          orgName: string | null;
          logoImageUrl: string | null;
        }
      | undefined = undefined;

    // ① ID完全一致
    targetTeam = await db
      .select({
        id: teams.id,
        name: teams.name,
        orgName: organizations.name,
        logoImageUrl: organizations.logoImageUrl,
      })
      .from(teams)
      .leftJoin(organizations, eq(teams.organizationId, organizations.id))
      .where(eq(teams.id, code))
      .get();

    // ② 8文字以上のUUIDコードかつ1チームに一意特定できる場合のみ前方一致を許可（チーム名部分一致やDB先頭フォールバックは厳禁）
    if (!targetTeam && code.length >= 8 && /^[0-9a-f-]+$/i.test(code)) {
      const prefixMatches = await db
        .select({
          id: teams.id,
          name: teams.name,
          orgName: organizations.name,
          logoImageUrl: organizations.logoImageUrl,
        })
        .from(teams)
        .leftJoin(organizations, eq(teams.organizationId, organizations.id))
        .where(sql`lower(${teams.id}) LIKE lower(${code + "%"})`)
        .limit(2)
        .all();
      if (prefixMatches.length === 1) {
        targetTeam = prefixMatches[0];
      }
    }

    if (!targetTeam) {
      return c.json(
        {
          success: false,
          error: "指定されたチームが見つかりませんでした。招待コードをご確認ください。",
        },
        404
      );
    }

    const targetTeamId = targetTeam.id;
    const targetDisplayName =
      targetTeam.orgName && targetTeam.orgName !== targetTeam.name
        ? `${targetTeam.orgName} ${targetTeam.name}`.trim()
        : targetTeam.orgName || targetTeam.name;
    const targetLogoImageUrl = targetTeam.logoImageUrl || undefined;

    // 3. ユーザーの整合性チェック (外部キー制約違反を防止)
    let validUserId: string | null = null;
    if (
      effectiveUserId &&
      !IGNORED_MOCK_USER_IDS.has(effectiveUserId)
    ) {
      try {
        const userExists = await db
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, effectiveUserId))
          .get();
        if (userExists) {
          validUserId = userExists.id;
        } else {
          await db.insert(user).values({
            id: effectiveUserId,
            name: effectiveUserName || "LINEユーザー",
            email: `${effectiveUserId}@line.user`,
            emailVerified: false,
            role: "GUEST",
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          validUserId = effectiveUserId;
        }
      } catch {
        validUserId = null;
      }
    }

    // 4. 確定済みアカウントID（userId / account テーブル）に基づく重複・所属チェック
    // ⚠️ 入力された表示名や電話番号だけで未承認ユーザーを即時 active 昇格させることは絶対にしない
    const joinCandidateIds = await expandCandidateUserIds(db, [
      validUserId,
      effectiveUserId,
      access.sessionUser?.id,
    ]);

    if (access.canAccessTeam(targetTeamId)) {
      return c.json({
        success: true,
        message: "すでにこのチームの承認済みメンバーとして登録されています",
        status: "active",
        teamId: targetTeamId,
        teamName: targetDisplayName,
        logoImageUrl: targetLogoImageUrl,
      });
    }

    let existingByAccount: typeof teamMembers.$inferSelect | undefined;
    if (joinCandidateIds.length > 0) {
      existingByAccount = await db
        .select()
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.teamId, targetTeamId),
            inArray(teamMembers.userId, joinCandidateIds)
          )
        )
        .get();
    }

    if (existingByAccount) {
      if (existingByAccount.status === "active") {
        return c.json({
          success: true,
          message: "すでにこのチームのメンバーとして登録されています",
          status: "active",
          teamId: targetTeamId,
          teamName: targetDisplayName,
          logoImageUrl: targetLogoImageUrl,
        });
      }
      return c.json({
        success: true,
        message: `「${targetDisplayName}」への参加申請は送信済みです。管理者の承認をお待ちください。`,
        status: "pending",
        teamId: targetTeamId,
        teamName: targetDisplayName,
        logoImageUrl: targetLogoImageUrl,
      });
    }

    // 同一名の事前登録（userId IS NULL）未承認枠がある場合に限り重複レコード作成を防ぐ（他ユーザーの pending 申請とは絶対に衝突させない）
    if (effectiveUserName) {
      const pendingSameNameRows = await db
        .select()
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.teamId, targetTeamId),
            eq(teamMembers.status, "pending"),
            eq(teamMembers.name, effectiveUserName)
          )
        )
        .all();

      const pendingSameName = pendingSameNameRows.find(
        (row) =>
          !row.userId ||
          (effectiveUserId ? row.userId === effectiveUserId : false) ||
          joinCandidateIds.includes(row.userId)
      );

      if (pendingSameName) {
        if (validUserId && !pendingSameName.userId) {
          await db
            .update(teamMembers)
            .set({ userId: validUserId })
            .where(eq(teamMembers.id, pendingSameName.id));
        }
        return c.json({
          success: true,
          message: `「${targetDisplayName}」への参加申請は送信済みです。管理者の承認をお待ちください。`,
          status: "pending",
          teamId: targetTeamId,
          teamName: targetDisplayName,
          logoImageUrl: targetLogoImageUrl,
        });
      }
    }

    // 5. 参加申請の新規登録（必ず status: "pending" で登録し、チーム管理者の承認を必須化）
    const newMemberId = `tm_${crypto.randomUUID()}`;
    await db.insert(teamMembers).values({
      id: newMemberId,
      teamId: targetTeamId,
      userId: validUserId,
      name: effectiveUserName || "新規メンバー",
      memberType: memberType || "parent",
      phone: phone?.trim() || null,
      role: "pending",
      status: "pending",
      joinedAt: new Date(),
    });

    return c.json({
      success: true,
      message: `「${targetDisplayName}」への参加申請を受け付けました！管理者の承認をお待ちください。`,
      status: "pending",
      teamId: targetTeamId,
      teamName: targetDisplayName,
      logoImageUrl: targetLogoImageUrl,
    });
  } catch (error: unknown) {
    console.error("Failed to submit join request:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error ? error.message : "参加申請の送信に失敗しました",
      },
      500
    );
  }
});

/**
 * チームHUB用総合データ取得API
 * 🛡️ 厳格なチーム分離:
 * - 未招待・未承認（`pending`）ユーザーには `DEMO_TEAM`（`demo-team`）のみを返却し、実在チーム名や実データは一切含めない。
 * - 承認済みメンバーには自身が所属するチーム（＋体験デモチーム）のみを返却する。
 */
/**
 * 🔄 選択中チーム編成の取得（ミニアプリ ⇄ LINE 1対1チャット双方向同期）
 */
app.get("/active-team", async (c) => {
  await ensureAllSchemasOnce(c.env.DB);
  const access = await resolveCallerTeamAccess(c);
  if (!access.isAuthenticated || access.candidateUserIds.length === 0) {
    return c.json({
      success: true,
      teamId: null,
      source: null,
      updatedAt: null,
    });
  }

  const pref = await loadPreferredActiveTeam(c.env.DB, access.candidateUserIds);
  if (!pref || !access.canAccessTeam(pref.teamId)) {
    return c.json({
      success: true,
      teamId: null,
      source: null,
      updatedAt: null,
    });
  }

  return c.json({
    success: true,
    teamId: pref.teamId,
    source: pref.source,
    updatedAt: pref.updatedAt,
  });
});

/**
 * 🔄 選択中チーム編成の保存（ミニアプリ側で編成切替した際に即座にD1へ同期し、LINEチャット側のデフォルト編成にも反映）
 */
app.post("/active-team", async (c) => {
  await ensureAllSchemasOnce(c.env.DB);
  const access = await resolveCallerTeamAccess(c);
  if (!access.isAuthenticated || access.candidateUserIds.length === 0) {
    return c.json({ success: false, error: "認証が必要です" }, 401);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    teamId?: string;
    updatedAt?: number;
  };
  const teamId = (body.teamId || "").trim();
  if (!teamId || teamId === "demo-team") {
    return c.json({ success: true, ignored: true });
  }

  if (!access.canAccessTeam(teamId)) {
    return c.json(
      { success: false, error: "指定されたチーム編成へのアクセス権限がありません" },
      403
    );
  }

  const clientTs =
    typeof body.updatedAt === "number" &&
    Number.isFinite(body.updatedAt) &&
    body.updatedAt > 0
      ? Math.min(body.updatedAt, Date.now() + 60_000)
      : Date.now();

  const saved = await savePreferredActiveTeam(
    c.env.DB,
    access.candidateUserIds,
    teamId,
    "liff",
    clientTs
  );

  return c.json({
    success: true,
    teamId: saved?.teamId ?? teamId,
    source: saved?.source ?? "liff",
    updatedAt: saved?.updatedAt ?? clientTs,
  });
});

app.get("/hub", async (c) => {
  await ensureEventColumns(c.env.DB);
  await ensureMatchLineupColumns(c.env.DB);
  await ensurePlayerProfileColumns(c.env.DB);
  await ensureStatusConfigColumn(c.env.DB);
  await ensureScheduleDefaultTimesColumn(c.env.DB);
  const db = drizzle(c.env.DB);
  const requestedTeamId = c.req.query("teamId");
  const userId = c.req.query("userId");
  const userName = c.req.query("userName");

  try {
    const allTeamsPromise = db
      .select({
        id: teams.id,
        organizationId: teams.organizationId,
        name: teams.name,
        shortName: teams.name,
        managerName: teams.managerName,
        homeGround: teams.homeGround,
        year: teams.year,
        tier: teams.tier,
        sortOrder: teams.sortOrder,
        createdAt: teams.createdAt,
        orgName: organizations.name,
        orgDescription: organizations.description,
        orgProfileJson: organizations.profileJson,
        logoImageUrl: organizations.logoImageUrl,
        coverImageUrl: organizations.coverImageUrl,
        scorebookSymbolRules: teams.scorebookSymbolRules,
        attendanceStatusConfig: teams.attendanceStatusConfig,
        scheduleDefaultTimes: teams.scheduleDefaultTimes,
        hubTickerJson: teams.hubTickerJson,
        rolePermissionsJson: teams.rolePermissionsJson,
      })
      .from(teams)
      .leftJoin(organizations, eq(teams.organizationId, organizations.id))
      .orderBy(desc(teams.createdAt))
      .all();

    const [access, allTeams] = await Promise.all([
      resolveCallerTeamAccess(c, [userId]),
      allTeamsPromise,
    ]);

    const sessionUser = access.sessionUser;
    const candidateIdsArray = access.candidateUserIds;
    const cleanName = (
      userName ||
      access.headerUserName ||
      sessionUser?.name ||
      ""
    ).trim();

    // 確定済みの承認済み所属チームIDセット（表示名一致や未承認レコードは一切含めない）
    const userTeamIds = access.isSystemAdmin
      ? new Set(allTeams.map((t) => t.id))
      : access.activeTeamIds;

    // チームリストの生成: 承認済みの所属チームのみを抽出し、未招待・承認待ちユーザーには実在チームを一切露出させない
    // ⚠️ 内部DBスキーマでは organizations.name (`orgName`) = チーム名、teams.name (`teamName`) = 構成名
    const authorizedRealTeams = sortMultiOrgTeamsForSwitcher(
      allTeams.filter((t) => access.isSystemAdmin || userTeamIds.has(t.id))
    );

    const teamList = [
      ...authorizedRealTeams.map((t) => {
        const grant = access.teamRoles.get(t.id);
        return {
          id: t.id,
          name:
            t.orgName && t.orgName !== t.name
              ? `${t.orgName} ${t.name}`.trim()
              : t.name,
          orgName: t.orgName || t.name,
          teamName: t.name,
          shortName: t.shortName,
          logoImageUrl: t.logoImageUrl || undefined,
          coverImageUrl: t.coverImageUrl || undefined,
          role:
            grant?.role ||
            (access.canManageTeamId(t.id)
              ? "admin"
              : access.canMutateTeamData(t.id)
              ? "parent"
              : "viewer"),
          subRoles: grant?.subRoles || [],
          canManage: access.canManageTeamId(t.id),
          canManageOps: access.canManageOpsForTeam(t.id),
          canManagePlayers: access.canManagePlayersForTeam(t.id),
          canEditScore: access.canEditScoreForTeam(t.id),
          canEditSchedule: access.canEditScheduleForTeam(t.id),
          canEditCarpool: access.canEditCarpoolForTeam(t.id),
          canMutate: access.canMutateTeamData(t.id),
          scoreTeamNameMode: extractScoreTeamNameModeFromJson(
            t.scorebookSymbolRules
          ),
          practiceMatchLabel: extractPracticeMatchLabelFromJson(
            t.scorebookSymbolRules
          ),
          isDemo: false,
          isMember: true,
        };
      }),
      DEMO_TEAM,
    ];

    const hubSessionUser = sessionUser?.id
      ? {
          userId: sessionUser.id,
          displayName: sessionUser.name || "メンバー",
          pictureUrl: sessionUser.image || undefined,
        }
      : null;

    // 本人アカウントで申請中（status = 'pending'）のチーム名・ロゴのみを取得（resolveCallerTeamAccess 取得済みの pendingTeamIds を再利用して D1 往復 0 回化）
    const allTeamsById = new Map(allTeams.map((t) => [t.id, t]));
    const pendingTeams: Array<{
      id: string;
      name: string;
      orgName: string;
      teamName: string;
      shortName: string;
      logoImageUrl?: string;
    }> = [];

    for (const tid of access.pendingTeamIds) {
      if (!tid || userTeamIds.has(tid)) continue;
      const foundTeam = allTeamsById.get(tid);
      if (!foundTeam) continue;
      pendingTeams.push({
        id: foundTeam.id,
        name:
          foundTeam.orgName && foundTeam.orgName !== foundTeam.name
            ? `${foundTeam.orgName} ${foundTeam.name}`.trim()
            : foundTeam.orgName || foundTeam.name,
        orgName: foundTeam.orgName || foundTeam.name,
        teamName: foundTeam.name,
        shortName: foundTeam.shortName,
        logoImageUrl: foundTeam.logoImageUrl || undefined,
      });
    }

    const hubLiffId = c.env.NEXT_PUBLIC_LIFF_ID || c.env.LIFF_ID || "";
    const hubMiniAppUrl =
      c.env.NEXT_PUBLIC_LINE_MINIAPP_URL || c.env.LINE_MINIAPP_URL || "";

    const rawPreferredTeam =
      access.isAuthenticated && access.candidateUserIds.length > 0
        ? await loadPreferredActiveTeam(c.env.DB, access.candidateUserIds)
        : null;
    const validPreferredTeam =
      rawPreferredTeam &&
      authorizedRealTeams.some((t) => t.id === rawPreferredTeam.teamId)
        ? rawPreferredTeam
        : null;

    // 🌟 0. 明示的に体験デモチームが要求された場合は即座にデモチームとして返却
    if (requestedTeamId === "demo-team") {
      return c.json({
        success: true,
        authVerified: access.isAuthenticated,
        isSystemAdmin: access.isSystemAdmin,
        liffId: hubLiffId,
        miniAppUrl: hubMiniAppUrl,
        preferredTeamId: validPreferredTeam?.teamId ?? null,
        preferredTeamSource: validPreferredTeam?.source ?? null,
        preferredTeamUpdatedAt: validPreferredTeam?.updatedAt ?? null,
        sessionUser: hubSessionUser,
        isDemo: true,
        team: DEMO_TEAM,
        teams: teamList,
        pendingTeams,
        nextEvent: DEMO_NEXT_EVENT,
        specialEvents: buildDemoSpecialEventsBundle().hubSummaries,
        pinnedNotices: buildDemoNoticesBundle().pinnedSummaries,
        attendanceStatusConfig: normalizeGroupStatusSummaryConfig(null),
        scheduleDefaultTimes: DEFAULT_TEAM_SCHEDULE_TIMES,
        matches: DEMO_MATCHES,
        hubTickerConfig: DEMO_DEFAULT_HUB_TICKER_CONFIG,
        hubTickerContext: DEMO_HUB_TICKER_SERVER_CONTEXT,
      });
    }

    let targetTeam: (typeof allTeams)[number] | null = null;

    // 1. リクエストされた teamId がある場合でも、必ず所属権限があるチーム（authorizedRealTeams）からのみ選択する
    if (requestedTeamId) {
      targetTeam =
        authorizedRealTeams.find((t) => t.id === requestedTeamId) || null;
    }

    // 2. 指定がない場合は、サーバー保存済みの最新選択チーム（ミニアプリ or LINEチャット）を優先
    if (!targetTeam && validPreferredTeam) {
      targetTeam =
        authorizedRealTeams.find((t) => t.id === validPreferredTeam.teamId) ||
        null;
    }

    // 3. それでも未確定で承認済み所属チームがある場合は先頭の所属チームを選択
    if (!targetTeam && authorizedRealTeams.length > 0) {
      targetTeam = authorizedRealTeams[0];
    }

    // 4. サーバー未保存の初回アクセス時は、現在の実チーム選択を自動シードしてLINEチャット側にも即反映させる
    let effectivePreferredTeam = validPreferredTeam;
    if (
      targetTeam &&
      !validPreferredTeam &&
      access.isAuthenticated &&
      access.candidateUserIds.length > 0
    ) {
      const seeded = await savePreferredActiveTeam(
        c.env.DB,
        access.candidateUserIds,
        targetTeam.id,
        "liff"
      );
      if (seeded) {
        effectivePreferredTeam = seeded;
      }
    }

    // 3. 所属チームが 0 件の未招待・承認待ちユーザーは、絶対に DB の他チームへフォールバックせず DEMO_TEAM を返却
    if (!targetTeam) {
      return c.json({
        success: true,
        authVerified: access.isAuthenticated,
        isSystemAdmin: access.isSystemAdmin,
        liffId: hubLiffId,
        miniAppUrl: hubMiniAppUrl,
        sessionUser: hubSessionUser,
        isDemo: true,
        team: DEMO_TEAM,
        teams: teamList,
        pendingTeams,
        nextEvent: DEMO_NEXT_EVENT,
        specialEvents: buildDemoSpecialEventsBundle().hubSummaries,
        pinnedNotices: buildDemoNoticesBundle().pinnedSummaries,
        attendanceStatusConfig: normalizeGroupStatusSummaryConfig(null),
        scheduleDefaultTimes: DEFAULT_TEAM_SCHEDULE_TIMES,
        matches: DEMO_MATCHES,
        hubTickerConfig: DEMO_DEFAULT_HUB_TICKER_CONFIG,
        hubTickerContext: DEMO_HUB_TICKER_SERVER_CONTEXT,
      });
    }

    const teamId = targetTeam.id;
    const fullTeamName =
      targetTeam.orgName && targetTeam.orgName !== targetTeam.name
        ? `${targetTeam.orgName} ${targetTeam.name}`.trim()
        : targetTeam.name;

    // ⚡ 単一テーブル10クエリを db.batch()、JOIN を含む直近10試合取得を .all()（D1 batch の同名カラム衝突による列ずれを完全排除）で完全並列実行
    const [
      [
        allEventsList,
        teamMemberList,
        teamPlayerRows,
        teamRelationsRows,
        teamVenues,
        hubSpecialEventRows,
        hubSpecialEventResponseRows,
        hubConvoyRows,
        hubAlbumRows,
        hubLiveReportRows,
        hubPinnedNoticeRows,
        hubNoticeReadRows,
      ],
      matchesList,
    ] = await Promise.all([
      db.batch([
        db
          .select()
          .from(events)
          .where(eq(events.teamId, teamId))
          .orderBy(asc(events.startAt)),
        db
          .select({
            id: teamMembers.id,
            userId: teamMembers.userId,
            name: teamMembers.name,
            memberType: teamMembers.memberType,
            role: teamMembers.role,
            subRoles: teamMembers.subRoles,
            status: teamMembers.status,
            isAttendanceTarget: teamMembers.isAttendanceTarget,
            attendanceGroup: teamMembers.attendanceGroup,
          })
          .from(teamMembers)
          .where(eq(teamMembers.teamId, teamId)),
        db
          .select({
            id: players.id,
            name: players.name,
            userId: players.userId,
            isActive: players.isActive,
            conditionStatus: players.conditionStatus,
          })
          .from(players)
          .where(eq(players.teamId, teamId)),
        db
          .select({
            parentId: parentChildRelations.parentId,
            childId: parentChildRelations.childId,
          })
          .from(parentChildRelations)
          .where(eq(parentChildRelations.teamId, teamId)),
        db
          .select({ name: venues.name, shortName: venues.shortName })
          .from(venues)
          .where(
            buildTeamSubqueryTenantWhere(
              { organizationId: venues.organizationId, teamId: venues.teamId },
              teamId
            )
          ),
        db
          .select()
          .from(teamSpecialEvents)
          .where(eq(teamSpecialEvents.teamId, teamId)),
        db
          .select()
          .from(teamSpecialEventResponses)
          .where(eq(teamSpecialEventResponses.teamId, teamId)),
        db
          .select({
            eventId: carpoolLiveLocations.eventId,
            status: carpoolLiveLocations.status,
            updatedAt: carpoolLiveLocations.updatedAt,
          })
          .from(carpoolLiveLocations)
          .where(
            and(
              eq(carpoolLiveLocations.teamId, teamId),
              eq(carpoolLiveLocations.isSharing, true)
            )
          ),
        db
          .select({
            id: galleryAlbums.id,
            title: galleryAlbums.title,
            albumDate: galleryAlbums.albumDate,
            photoCount: galleryAlbums.photoCount,
            updatedAt: galleryAlbums.updatedAt,
          })
          .from(galleryAlbums)
          .where(eq(galleryAlbums.teamId, teamId))
          .orderBy(desc(galleryAlbums.updatedAt))
          .limit(2),
        db
          .select({
            matchId: matchLiveReports.matchId,
            reportJson: matchLiveReports.reportJson,
            updatedAt: matchLiveReports.updatedAt,
          })
          .from(matchLiveReports)
          .where(
            and(
              eq(matchLiveReports.teamId, teamId),
              isNotNull(matchLiveReports.matchId)
            )
          )
          .orderBy(desc(matchLiveReports.updatedAt))
          .limit(3),
        db
          .select()
          .from(teamNotices)
          .where(
            and(eq(teamNotices.teamId, teamId), eq(teamNotices.isPinned, true))
          )
          .orderBy(desc(teamNotices.createdAt))
          .limit(8),
        db
          .select()
          .from(teamNoticeReads)
          .where(eq(teamNoticeReads.teamId, teamId)),
      ]),
      db
        .select({
          id: matches.id,
          opponent: matches.opponent,
          date: matches.date,
          status: matches.status,
          myScore: matches.myScore,
          opponentScore: matches.opponentScore,
          youtubeUrl: matches.youtubeUrl,
          matchType: matches.matchType,
          tournamentName: tournaments.name,
          tournamentId: matches.tournamentId,
          venueName: venues.name,
          venueShortName: venues.shortName,
          venueParkingInfo: venues.parkingInfo,
          venueSpikeRule: venues.spikeRule,
          surfaceDetails: matches.surfaceDetails,
          battingOrder: matches.battingOrder,
          innings: matches.innings,
          myInningScores: matches.myInningScores,
          opponentInningScores: matches.opponentInningScores,
          myHits: matches.myHits,
          opponentHits: matches.opponentHits,
          myErrors: matches.myErrors,
          opponentErrors: matches.opponentErrors,
          myLineup: matches.myLineup,
          matchDayOps: matches.matchDayOps,
        })
        .from(matches)
        .leftJoin(tournaments, eq(matches.tournamentId, tournaments.id))
        .leftJoin(venues, eq(matches.venueId, venues.id))
        .where(eq(matches.teamId, teamId))
        .orderBy(desc(sql`replace(${matches.date}, '/', '-')`), desc(matches.createdAt))
        .limit(10)
        .all(),
    ]);

    // ログインユーザーの memberId をメモリ上で即時解決
    const userAttendances: Record<string, string> = {};
    let currentMemberId: string | null = null;
    const hubCandidateSet = new Set(candidateIdsArray);

    if (candidateIdsArray.length > 0) {
      const matchedMembers = teamMemberList.filter((m) => m.userId && hubCandidateSet.has(m.userId));
      const canonical = matchedMembers.find((m) => !m.id.startsWith("tm_")) || matchedMembers[0];
      if (canonical) currentMemberId = canonical.id;
    }

    if (!currentMemberId && cleanName) {
      const matched = findMatchingAdultMemberByName(teamMemberList, [cleanName]);
      if (matched) currentMemberId = matched.id;
    }

    const hubEventIds = allEventsList.map((ev) => ev.id);
    const hubAttChunks: string[][] = [];
    for (let i = 0; i < hubEventIds.length; i += 80) {
      hubAttChunks.push(hubEventIds.slice(i, i + 80));
    }

    const hubMatchIds = matchesList.map((m) => m.id);

    // ⚡ 全イベント出欠一括取得・試合メディア状態（スコア/写真）・予定試合の配車連携・休部/故障期間マップを完全並列取得
    const [hubAttChunkResults, hubMediaFlags, hubScheduleSyncMap, hubConditionPeriodsMap] = await Promise.all([
      Promise.all(
        hubAttChunks.map((chunk) =>
          db
            .select({
              eventId: attendances.eventId,
              status: attendances.status,
              userId: attendances.userId,
              memberId: attendances.memberId,
              playerId: attendances.playerId,
            })
            .from(attendances)
            .where(inArray(attendances.eventId, chunk))
            .all()
        )
      ),
      collectMatchCardMediaFlags(db, teamId, hubMatchIds),
      buildScheduledMatchCarpoolSyncMap(db, teamId, matchesList, allEventsList),
      loadTeamPlayerConditionPeriodsMap(c.env.DB, teamId),
    ]);

    const hubStatusConfig = normalizeGroupStatusSummaryConfig(targetTeam.attendanceStatusConfig);
    const hubTeamScheduleDefaults = normalizeTeamScheduleDefaultTimes(targetTeam.scheduleDefaultTimes);
    const hubRoleDefinitions = parseTeamRoleDefinitions(
      targetTeam.rolePermissionsJson,
      null
    );
    const hubTodayKey = getTodayJstDateKey();
    const hubRosterPlayerInputs = teamPlayerRows.map((p) => ({
      ...p,
      conditionPeriods: hubConditionPeriodsMap.get(p.id) || [],
    }));
    const hubRostersByDateCache = new Map<string, ClassifiedTeamAttendanceRosters>();
    const getHubRostersForDate = (dateKey: string): ClassifiedTeamAttendanceRosters => {
      const cacheKey = hubConditionPeriodsMap.size > 0 ? dateKey : "__default__";
      const cached = hubRostersByDateCache.get(cacheKey);
      if (cached) return cached;
      const computed = classifyTeamAttendanceRosters({
        players: hubRosterPlayerInputs,
        teamMembers: teamMemberList,
        relations: teamRelationsRows,
        dateKey,
        todayKey: hubTodayKey,
        roleDefinitions: hubRoleDefinitions,
      });
      hubRostersByDateCache.set(cacheKey, computed);
      return computed;
    };

    const hubAttendancesByEvent = new Map<
      string,
      Array<{
        status: string | null;
        userId: string | null;
        memberId: string | null;
        playerId: string | null;
      }>
    >();

    for (const rows of hubAttChunkResults) {
      for (const a of rows) {
        if (!a.eventId) continue;
        let bucket = hubAttendancesByEvent.get(a.eventId);
        if (!bucket) {
          bucket = [];
          hubAttendancesByEvent.set(a.eventId, bucket);
        }
        bucket.push(a);

        if (
          a.status &&
          !a.playerId &&
          ((currentMemberId && a.memberId === currentMemberId) ||
            (a.userId && hubCandidateSet.has(a.userId)))
        ) {
          userAttendances[a.eventId] = a.status;
        }
      }
    }

    const venueMap = new Map<string, string>();
    for (const v of teamVenues) {
      if (v.name && v.shortName && v.shortName.trim()) {
        venueMap.set(v.name.trim(), v.shortName.trim());
      }
    }

    const formattedEventsList = allEventsList.map((ev) => {
      const d = new Date(ev.startAt);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      const dateStr = `${y}-${m}-${day}`;

      const dateDefaults = resolveDefaultScheduleTimesForDate(hubTeamScheduleDefaults, dateStr);

      let parsedHubGroups: Array<Record<string, unknown>> = [];
      if (ev.activityGroups) {
        try {
          const parsed =
            typeof ev.activityGroups === "string"
              ? JSON.parse(ev.activityGroups)
              : ev.activityGroups;
          if (Array.isArray(parsed)) {
            const objectGroups = parsed.filter(
              (item): item is Record<string, unknown> =>
                Boolean(item && typeof item === "object" && !Array.isArray(item))
            );
            parsedHubGroups = resolveActivityGroupLocationsWithVenueMap(
              objectGroups,
              venueMap
            );
          }
        } catch {}
      }

      const rawLocation = ev.location || targetTeam.homeGround || "グラウンド";
      const displayLocation = venueMap.get(rawLocation.trim()) || rawLocation;

      const rawPmLocation = ev.pmLocation ? ev.pmLocation.trim() : null;
      const displayPmLocation = rawPmLocation ? (venueMap.get(rawPmLocation) || rawPmLocation) : null;

      const isAmOff = ev.amType === "off";
      const hasAm = !isAmOff;
      const isPmOff = ev.pmType === "off";
      const hasPm =
        !isPmOff &&
        (!!ev.pmStartAt ||
          !!displayPmLocation ||
          (!!ev.pmType && ev.pmType !== "off"));

      const resolvedAmType = isAmOff
        ? "off"
        : (ev.amType || ev.eventType || "practice");
      const resolvedPmType = hasPm
        ? (ev.pmType && ev.pmType !== "off"
            ? ev.pmType
            : (ev.eventType || "practice"))
        : "off";

      // 時間の安全抽出（UTC/JSTずれ防止）
      const startHHMM = extractRawTimeHHMM(ev.startAt) || dateDefaults.amStart;
      const endHHMM = extractRawTimeHHMM(ev.endAt);
      const pmStartHHMM = extractRawTimeHHMM(ev.pmStartAt);
      const pmEndHHMM = extractRawTimeHHMM(ev.pmEndAt);

      const amTime = isAmOff
        ? ""
        : hasPm
        ? (endHHMM && (pmEndHHMM || (pmStartHHMM && endHHMM <= pmStartHHMM))
            ? `${startHHMM}〜${endHHMM}`
            : `${startHHMM}〜${dateDefaults.amEnd}`)
        : (endHHMM ? `${startHHMM}〜${endHHMM}` : `${startHHMM}〜${dateDefaults.amEnd}`);

      const pmTime = hasPm
        ? `${pmStartHHMM || (isAmOff ? startHHMM : dateDefaults.pmStart)}〜${pmEndHHMM || (!isAmOff && endHHMM && pmStartHHMM && endHHMM > pmStartHHMM ? endHHMM : dateDefaults.pmEnd)}`
        : "";

      // 🚗 練習の場合は配車なし（試合・合宿または明示的な配車のみ）
      const isMatch =
        ev.eventType === "match" ||
        ev.eventType === "camp" ||
        resolvedAmType === "match" ||
        resolvedAmType === "camp" ||
        resolvedPmType === "match" ||
        resolvedPmType === "camp";
      const carInfo = isMatch ? "配車調整中" : "";

      // 🎯 対象チーム・グループ（Aチーム/Bチーム/試合組/練習組/全体など）
      const extractedTarget = ev.targetGroup || (ev.title?.match(/\[(.*?)\]/)?.[1] || null);
      const evAttRows = hubAttendancesByEvent.get(ev.id) || [];
      const groupAtt = computeEventGroupAttendance(getHubRostersForDate(dateStr), evAttRows);

      return {
        id: ev.id,
        title: ev.title,
        date: d.toLocaleDateString("ja-JP", { month: "numeric", day: "numeric", weekday: "short" }),
        dateStr,
        startAt: ev.startAt,
        endAt: ev.endAt,
        pmStartAt: ev.pmStartAt,
        pmEndAt: ev.pmEndAt,
        hasAm,
        amType: resolvedAmType,
        amTime,
        pmType: resolvedPmType,
        pmTime,
        location: isAmOff ? (displayPmLocation || displayLocation) : displayLocation,
        amLocation: isAmOff ? "" : displayLocation,
        pmLocation: displayPmLocation,
        hasPm,
        targetGroup: extractedTarget,
        eventType: ev.eventType || "practice",
        dutyGroup: ev.dutyGroup || undefined,
        carInfo,
        needsLunch: toBoolean(ev.needsLunch, hasPm || isMatch),
        needsSnack: toBoolean(ev.needsSnack, false),
        memo: ev.description || "",
        importantNotice: ev.importantNotice || "",
        activityGroups: parsedHubGroups.length > 0 ? parsedHubGroups : undefined,
        myStatus: userAttendances[ev.id] || "pending",
        attendCount: groupAtt.attendCount,
        groupAttendCount: groupAtt.groupAttendCount,
      };
    });

    const nextEvent = formattedEventsList[0] || null;

    const formattedMatches = matchesList.map(m => {
      let hasLineup = false;
      try {
        const parsed = typeof m.myLineup === "string" ? JSON.parse(m.myLineup) : m.myLineup;
        hasLineup = Array.isArray(parsed) && parsed.some((item: { playerId?: string }) => Boolean(item?.playerId));
      } catch {}
      const { myLineup: _omittedLineup, matchDayOps: rawMatchDayOps, ...rest } = m;
      const photoMeta = hubMediaFlags.photoByMatchId.get(m.id);
      const photoCount = photoMeta?.photoCount || 0;
      return {
        ...rest,
        hasLineup,
        hasScorebook: hubMediaFlags.scorebookIds.has(m.id),
        hasPhotos: photoCount > 0,
        photoCount,
        galleryAlbumId: photoMeta?.galleryAlbumId || null,
        tournamentName: m.tournamentName || (m.tournamentId && !m.tournamentId.includes("-") ? m.tournamentId : null),
        myInningScores: typeof m.myInningScores === "string" ? JSON.parse(m.myInningScores || "[]") : (m.myInningScores || []),
        opponentInningScores: typeof m.opponentInningScores === "string" ? JSON.parse(m.opponentInningScores || "[]") : (m.opponentInningScores || []),
        matchDayOps: parseMatchDayOpsJson(rawMatchDayOps),
        scheduleSync: hubScheduleSyncMap.get(m.id) || null,
      };
    });

    const hubSpecialEventCallerMemberId = access.teamRoles.get(teamId)?.memberId;
    const hubSpecialEvents = buildHubSpecialEventSummariesFromRaw({
      eventRows: hubSpecialEventRows,
      responseRows: hubSpecialEventResponseRows,
      players: hubRosterPlayerInputs,
      teamMembers: teamMemberList,
      relations: teamRelationsRows,
      candidateUserIds: candidateIdsArray,
      callerMemberIds: hubSpecialEventCallerMemberId
        ? [hubSpecialEventCallerMemberId]
        : [],
      callerUserName: cleanName,
      canManagePlayers:
        access.canManageTeamId(teamId) ||
        access.canManageOpsForTeam(teamId) ||
        access.canManagePlayersForTeam(teamId) ||
        access.canEditScheduleForTeam(teamId),
      todayKey: hubTodayKey,
      roleDefinitions: hubRoleDefinitions,
    });

    const hubPinnedNotices = buildHubPinnedNoticesFromRaw({
      noticeRows: hubPinnedNoticeRows,
      readRows: hubNoticeReadRows,
      players: hubRosterPlayerInputs,
      teamMembers: teamMemberList,
      relations: teamRelationsRows,
      candidateUserIds: candidateIdsArray,
      callerPrimaryUserId: access.primaryUserId,
      callerUserName: cleanName,
      canPost: canPostTeamNotices(access, teamId),
      todayKey: hubTodayKey,
      roleDefinitions: hubRoleDefinitions,
    });

    // 📣 トップページ最上部ティッカー用コンテキスト（追加DB往復ゼロで一括算出）
    const nowMs = Date.now();
    const CONVOY_TTL_MS = 6 * 3600 * 1000;
    const activeConvoyList = hubConvoyRows.filter(
      (row) =>
        typeof row.updatedAt === "number" &&
        nowMs - row.updatedAt <= CONVOY_TTL_MS &&
        row.status !== "arrived"
    );
    const activeConvoyEventId = activeConvoyList[0]?.eventId || null;
    const convoyDestEvent = activeConvoyEventId
      ? formattedEventsList.find((ev) => ev.id === activeConvoyEventId)
      : undefined;

    let liveReportSummary: HubTickerLiveReportSummary | null = null;
    const latestReportRow = hubLiveReportRows[0];
    if (latestReportRow && latestReportRow.matchId) {
      try {
        const parsedReport = JSON.parse(
          latestReportRow.reportJson
        ) as Record<string, unknown>;
        const activeInning =
          typeof parsedReport.activeInning === "number"
            ? parsedReport.activeInning
            : 1;
        const activeIsBottom = Boolean(parsedReport.activeIsBottom);
        const isGameFinished = Boolean(parsedReport.isGameFinished);
        const rawUpdated = Number(latestReportRow.updatedAt) || 0;
        const updatedAtSec =
          rawUpdated > 1e11 ? Math.floor(rawUpdated / 1000) : rawUpdated;
        liveReportSummary = {
          matchId: latestReportRow.matchId,
          opponentName:
            typeof parsedReport.opponentName === "string"
              ? parsedReport.opponentName.trim()
              : "",
          tournamentText:
            typeof parsedReport.tournamentText === "string"
              ? parsedReport.tournamentText.trim()
              : "",
          inningLabel: isGameFinished
            ? "試合終了"
            : `${activeInning}回${activeIsBottom ? "裏" : "表"}`,
          isGameFinished,
          updatedAtSec,
        };
      } catch {
        liveReportSummary = null;
      }
    }

    const latestNonEmptyAlbum = hubAlbumRows.find(
      (al) => (al.photoCount || 0) > 0
    );
    const albumUpdatedSec = latestNonEmptyAlbum?.updatedAt
      ? latestNonEmptyAlbum.updatedAt instanceof Date
        ? Math.floor(latestNonEmptyAlbum.updatedAt.getTime() / 1000)
        : Number(latestNonEmptyAlbum.updatedAt) > 1e11
        ? Math.floor(Number(latestNonEmptyAlbum.updatedAt) / 1000)
        : Number(latestNonEmptyAlbum.updatedAt) || 0
      : 0;

    const currentMemberRow = currentMemberId
      ? teamMemberList.find((m) => m.id === currentMemberId)
      : undefined;
    const linkedChildIdSet = new Set(
      currentMemberId
        ? teamRelationsRows
            .filter((r) => r.parentId === currentMemberId)
            .map((r) => r.childId)
        : []
    );
    const myChildNames: string[] = [];
    for (const pl of teamPlayerRows) {
      if (
        linkedChildIdSet.has(pl.id) ||
        (pl.userId && hubCandidateSet.has(pl.userId))
      ) {
        if (pl.name?.trim()) myChildNames.push(pl.name.trim());
      }
    }
    const hubMyMatchIdentity: LiffMyMatchIdentity | null =
      currentMemberId || cleanName || myChildNames.length > 0
        ? {
            memberId: currentMemberId,
            memberName: currentMemberRow?.name || null,
            displayName: cleanName || sessionUser?.name || null,
            childNames: myChildNames,
          }
        : null;

    const parsedOrgProfile = parseOrganizationProfileDetails(
      targetTeam.orgProfileJson
    );
    const resolvedSlogan =
      parsedOrgProfile.slogan ||
      (targetTeam.orgDescription || "").trim().slice(0, 80) ||
      null;

    const canCallerManageTeam = access.canManageTeamId(teamId);
    const hubTickerContext: HubTickerServerContext = {
      activeConvoyCars: activeConvoyList.length,
      convoyDestination: convoyDestEvent?.location || null,
      liveReport: liveReportSummary,
      latestAlbum: latestNonEmptyAlbum
        ? {
            id: latestNonEmptyAlbum.id,
            title: latestNonEmptyAlbum.title,
            albumDate: latestNonEmptyAlbum.albumDate,
            photoCount: latestNonEmptyAlbum.photoCount,
            updatedAtSec: albumUpdatedSec,
          }
        : null,
      pendingMemberCount: canCallerManageTeam
        ? teamMemberList.filter((m) => m.status === "pending").length
        : 0,
      slogan: resolvedSlogan,
      myMatchIdentity: hubMyMatchIdentity,
      isMyAttendanceTarget: currentMemberRow
        ? isMemberAttendanceTarget(currentMemberRow)
        : true,
    };

    const hubTickerConfig = parseHubTickerConfigJson(targetTeam.hubTickerJson);

    return c.json({
      success: true,
      authVerified: access.isAuthenticated,
      isSystemAdmin: access.isSystemAdmin,
      liffId: hubLiffId,
      miniAppUrl: hubMiniAppUrl,
      preferredTeamId: effectivePreferredTeam?.teamId ?? null,
      preferredTeamSource: effectivePreferredTeam?.source ?? null,
      preferredTeamUpdatedAt: effectivePreferredTeam?.updatedAt ?? null,
      sessionUser: hubSessionUser,
      isDemo: false,
      team: {
        id: targetTeam.id,
        name: fullTeamName,
        orgName: targetTeam.orgName || targetTeam.name,
        teamName: targetTeam.name,
        shortName: targetTeam.name,
        scoreTeamNameMode: extractScoreTeamNameModeFromJson(
          targetTeam.scorebookSymbolRules
        ),
        practiceMatchLabel: extractPracticeMatchLabelFromJson(
          targetTeam.scorebookSymbolRules
        ),
        homeGround: targetTeam.homeGround || null,
        logoImageUrl: targetTeam.logoImageUrl || undefined,
        coverImageUrl: targetTeam.coverImageUrl || undefined,
      },
      teams: teamList,
      pendingTeams,
      nextEvent,
      events: formattedEventsList,
      specialEvents: hubSpecialEvents,
      pinnedNotices: hubPinnedNotices,
      attendanceStatusConfig: hubStatusConfig,
      scheduleDefaultTimes: hubTeamScheduleDefaults,
      matches: formattedMatches,
      hubTickerConfig,
      hubTickerContext,
      onboardingSummary: {
        activePlayerCount: teamPlayerRows.filter((p) => p.isActive !== false).length,
        activeMemberCount: teamMemberList.filter(
          (m) => !m.status || m.status === "active"
        ).length,
        venueCount: teamVenues.length,
        hasActivity:
          allEventsList.length > 0 ||
          matchesList.length > 0 ||
          hubSpecialEventRows.length > 0 ||
          hubPinnedNoticeRows.length > 0,
      },
    });
  } catch (error: unknown) {
    console.error("Failed to load liff hub data:", error);
    return c.json(
      {
        success: false,
        error: "チームデータの取得に失敗しました",
        liffId: c.env.NEXT_PUBLIC_LIFF_ID || c.env.LIFF_ID || "",
      },
      500
    );
  }
});

/**
 * チームの試合一覧取得API (動画付き試合含む)
 */
app.get("/matches", async (c) => {
  await ensureMatchLineupColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  let teamId = c.req.query("teamId");

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        matches: DEMO_MATCHES,
      });
    }

    const rawMatches = await db
      .select({
        id: matches.id,
        opponent: matches.opponent,
        date: matches.date,
        status: matches.status,
        myScore: matches.myScore,
        opponentScore: matches.opponentScore,
        youtubeUrl: matches.youtubeUrl,
        matchType: matches.matchType,
        tournamentName: tournaments.name,
        tournamentId: matches.tournamentId,
        tournamentCategory: tournaments.category,
        tournamentOrganizer: tournaments.organizer,
        tournamentBracketUrl: tournaments.bracketUrl,
        tournamentTimeLimit: tournaments.timeLimit,
        tournamentColdGameRule: tournaments.coldGameRule,
        tournamentTiebreakerRule: tournaments.tiebreakerRule,
        tournamentPitchLimitRule: tournaments.pitchLimitRule,
        venueName: venues.name,
        venueShortName: venues.shortName,
        venueParkingInfo: venues.parkingInfo,
        surfaceDetails: matches.surfaceDetails,
        battingOrder: matches.battingOrder,
        innings: matches.innings,
        myInningScores: matches.myInningScores,
        opponentInningScores: matches.opponentInningScores,
        myHits: matches.myHits,
        opponentHits: matches.opponentHits,
        myErrors: matches.myErrors,
        opponentErrors: matches.opponentErrors,
        myLineup: matches.myLineup,
        matchDayOps: matches.matchDayOps,
      })
      .from(matches)
      .leftJoin(tournaments, eq(matches.tournamentId, tournaments.id))
      .leftJoin(venues, eq(matches.venueId, venues.id))
      .where(eq(matches.teamId, teamId))
      .orderBy(desc(sql`replace(${matches.date}, '/', '-')`), desc(matches.createdAt))
      .all();

    const listMatchIds = rawMatches.map((m) => m.id);
    const [listMediaFlags, listScheduleSyncMap] = await Promise.all([
      collectMatchCardMediaFlags(db, teamId, listMatchIds),
      buildScheduledMatchCarpoolSyncMap(db, teamId, rawMatches),
    ]);

    const formattedMatches = rawMatches.map((m) => {
      let myInnings: number[] = [];
      let opponentInnings: number[] = [];
      let hasLineup = false;

      try {
        if (typeof m.myInningScores === "string") {
          myInnings = JSON.parse(m.myInningScores);
        } else if (Array.isArray(m.myInningScores)) {
          myInnings = m.myInningScores;
        }
      } catch {}

      try {
        if (typeof m.opponentInningScores === "string") {
          opponentInnings = JSON.parse(m.opponentInningScores);
        } else if (Array.isArray(m.opponentInningScores)) {
          opponentInnings = m.opponentInningScores;
        }
      } catch {}

      try {
        const parsedLineup = typeof m.myLineup === "string" ? JSON.parse(m.myLineup) : m.myLineup;
        hasLineup = Array.isArray(parsedLineup) && parsedLineup.some((item: { playerId?: string }) => Boolean(item?.playerId));
      } catch {}

      const { myLineup: _omittedLineup, matchDayOps: rawMatchDayOps, ...rest } = m;
      const photoMeta = listMediaFlags.photoByMatchId.get(m.id);
      const photoCount = photoMeta?.photoCount || 0;

      return {
        ...rest,
        hasLineup,
        hasScorebook: listMediaFlags.scorebookIds.has(m.id),
        hasPhotos: photoCount > 0,
        photoCount,
        galleryAlbumId: photoMeta?.galleryAlbumId || null,
        tournamentName: m.tournamentName || (m.tournamentId && !m.tournamentId.includes("-") ? m.tournamentId : null),
        myInningScores: myInnings,
        opponentInningScores: opponentInnings,
        matchDayOps: parseMatchDayOpsJson(rawMatchDayOps),
        scheduleSync: listScheduleSyncMap.get(m.id) || null,
      };
    });

    return c.json({
      success: true,
      isDemo: false,
      matches: formattedMatches,
    });
  } catch (error: unknown) {
    console.error("Failed to load liff matches:", error);
    return c.json({ success: false, error: "試合一覧の取得に失敗しました", matches: [] }, 500);
  }
});

/**
 * チームの予定・スケジュール一覧取得API (出欠回答状況つき)
 */
app.get("/schedule", async (c) => {
  await ensureEventColumns(c.env.DB);
  await ensurePlayerProfileColumns(c.env.DB);
  await ensureStatusConfigColumn(c.env.DB);
  await ensureScheduleDefaultTimesColumn(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");
  const userId = c.req.query("userId");
  const userName = c.req.query("userName");

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        attendanceStatusConfig: normalizeGroupStatusSummaryConfig(null),
        scheduleDefaultTimes: DEFAULT_TEAM_SCHEDULE_TIMES,
        specialEvents: buildDemoSpecialEventsBundle().hubSummaries,
        events: [
          {
            id: "demo-ev-1",
            title: "秋季大会 2回戦 ＆ Bチーム合同練習",
            date: "8月30日(日)",
            dateStr: "2026-08-30",
            time: "08:00 集合",
            location: "多摩川緑地野球場 / 桜本小",
            eventType: "match",
            dutyGroup: "B班 (鍵・救急)",
            needsLunch: true,
            needsSnack: true,
            importantNotice: "多摩川緑地野球場の駐車場は各チーム4台までの制限あり（乗り合わせ厳守・金属スパイク禁止）",
            myStatus: "present",
            mySelectedGroupId: "demo-grp-1",
            activityGroups: [
              {
                id: "demo-grp-1",
                name: "Aチーム（試合組・遠征）",
                time: "08:00集合 (09:30 PB)",
                location: "多摩川緑地野球場 (1面)",
                eventType: "match",
                dutyGroup: "B班 (鍵・救急)",
                carInfo: "配車 3台 / 12名乗車",
              },
              {
                id: "demo-grp-2",
                name: "Bチーム（練習組・学校居残り）",
                time: "09:00 〜 12:00",
                location: "桜本小学校 グラウンド",
                eventType: "practice",
                dutyGroup: "C班 (用具整備)",
                carInfo: "現地集合・送迎不要",
              },
            ],
            groupCounts: {
              "demo-grp-1": 10,
              "demo-grp-2": 6,
            },
            attendCount: { present: 26, absent: 4, pending: 2 },
            groupAttendCount: DEMO_GROUP_ATTEND_COUNT_LIST[0],
          },
          {
            id: "demo-ev-2",
            title: "全日 強化守備・走塁練習",
            date: "9月5日(土)",
            dateStr: "2026-09-05",
            time: "08:00〜12:00 / 12:00〜18:00",
            location: "桜本小学校 グラウンド",
            hasAm: true,
            amType: "practice",
            amTime: "08:00〜12:00",
            amLocation: "桜本小学校 グラウンド",
            hasPm: true,
            pmType: "practice",
            pmTime: "12:00〜18:00",
            pmLocation: "桜本小学校 グラウンド",
            eventType: "practice",
            dutyGroup: "C班 (グラウンド整備)",
            needsLunch: true,
            needsSnack: false,
            myStatus: "pending",
            attendCount: { present: 20, absent: 5, pending: 7 },
            groupAttendCount: DEMO_GROUP_ATTEND_COUNT_LIST[1],
          },
          {
            id: "demo-ev-3",
            title: "練習試合 vs グリーンライオンズ (ダブルヘッダー)",
            date: "9月6日(日)",
            dateStr: "2026-09-06",
            time: "08:00〜12:00 / 13:00〜16:00",
            location: "等々力球場",
            hasAm: true,
            amType: "match",
            amTime: "08:00〜12:00",
            amLocation: "等々力球場",
            hasPm: true,
            pmType: "match",
            pmTime: "13:00〜16:00",
            pmLocation: "等々力球場",
            eventType: "match",
            dutyGroup: "A班 (審判割当・配車)",
            needsLunch: true,
            needsSnack: false,
            myStatus: "pending",
            attendCount: { present: 19, absent: 2, pending: 11 },
            groupAttendCount: DEMO_GROUP_ATTEND_COUNT_LIST[2],
          },
        ],
      });
    }

    // ⚡ イベント一覧・球場一覧・チームメンバー・選手・親子関係・チーム設定・セッションを単一バッチ並列取得
    const cookieHeader = c.req.header("cookie") || "";
    const sessionPromise = cookieHeader.includes("better-auth")
      ? (async () => {
          try {
            const auth = getAuth(c.env.DB, c.env);
            const session = await auth.api
              .getSession({ headers: c.req.raw.headers as unknown as Headers })
              .catch(() => null);
            return session?.user ?? null;
          } catch {
            return null;
          }
        })()
      : Promise.resolve(null);

    const [
      [
        eventList,
        teamVenues,
        teamMemberList,
        teamPlayerRows,
        teamRelationsRows,
        teamConfigRows,
        schedSpecialEventRows,
        schedSpecialEventResponseRows,
      ],
      sessionUser,
    ] = await Promise.all([
      db.batch([
        db
          .select()
          .from(events)
          .where(eq(events.teamId, teamId))
          .orderBy(asc(events.startAt)),
        db
          .select({ name: venues.name, shortName: venues.shortName })
          .from(venues)
          .where(
            buildTeamSubqueryTenantWhere(
              { organizationId: venues.organizationId, teamId: venues.teamId },
              teamId
            )
          ),
        db
          .select({
            id: teamMembers.id,
            userId: teamMembers.userId,
            name: teamMembers.name,
            memberType: teamMembers.memberType,
            role: teamMembers.role,
            subRoles: teamMembers.subRoles,
            status: teamMembers.status,
            isAttendanceTarget: teamMembers.isAttendanceTarget,
            attendanceGroup: teamMembers.attendanceGroup,
          })
          .from(teamMembers)
          .where(eq(teamMembers.teamId, teamId)),
        db
          .select({
            id: players.id,
            name: players.name,
            userId: players.userId,
            isActive: players.isActive,
            conditionStatus: players.conditionStatus,
          })
          .from(players)
          .where(eq(players.teamId, teamId)),
        db
          .select({
            parentId: parentChildRelations.parentId,
            childId: parentChildRelations.childId,
          })
          .from(parentChildRelations)
          .where(eq(parentChildRelations.teamId, teamId)),
        db
          .select({
            attendanceStatusConfig: teams.attendanceStatusConfig,
            scheduleDefaultTimes: teams.scheduleDefaultTimes,
            rolePermissionsJson: teams.rolePermissionsJson,
          })
          .from(teams)
          .where(eq(teams.id, teamId))
          .limit(1),
        db
          .select()
          .from(teamSpecialEvents)
          .where(eq(teamSpecialEvents.teamId, teamId)),
        db
          .select()
          .from(teamSpecialEventResponses)
          .where(eq(teamSpecialEventResponses.teamId, teamId)),
      ]),
      sessionPromise,
    ]);

    const teamConfigRow = teamConfigRows[0];
    const schedStatusConfig = normalizeGroupStatusSummaryConfig(
      teamConfigRow?.attendanceStatusConfig
    );
    const schedDefaultTimes = normalizeTeamScheduleDefaultTimes(
      teamConfigRow?.scheduleDefaultTimes
    );

    const authUserId = sessionUser?.id;
    const authUserName = sessionUser?.name || undefined;

    // ⚡ account連携展開・全イベント出欠一括取得・休部/故障期間マップを並列実行（N+1クエリ完全排除）
    const eventIds = eventList.map((ev) => ev.id);
    const attendanceChunks: string[][] = [];
    for (let i = 0; i < eventIds.length; i += 80) {
      attendanceChunks.push(eventIds.slice(i, i + 80));
    }

    const [schedCandidateIds, attChunkResults, schedConditionPeriodsMap] = await Promise.all([
      expandCandidateUserIds(db, [userId, authUserId]),
      Promise.all(
        attendanceChunks.map((chunk) =>
          db
            .select({
              eventId: attendances.eventId,
              status: attendances.status,
              userId: attendances.userId,
              memberId: attendances.memberId,
              playerId: attendances.playerId,
              selectedGroupId: attendances.selectedGroupId,
            })
            .from(attendances)
            .where(inArray(attendances.eventId, chunk))
            .all()
        )
      ),
      loadTeamPlayerConditionPeriodsMap(c.env.DB, teamId),
    ]);

    const schedTodayKey = getTodayJstDateKey();
    const schedRoleDefinitions = parseTeamRoleDefinitions(
      teamConfigRow?.rolePermissionsJson,
      null
    );
    const schedRosterPlayerInputs = teamPlayerRows.map((p) => ({
      ...p,
      conditionPeriods: schedConditionPeriodsMap.get(p.id) || [],
    }));
    const schedRostersByDateCache = new Map<string, ClassifiedTeamAttendanceRosters>();
    const getSchedRostersForDate = (dateKey: string): ClassifiedTeamAttendanceRosters => {
      const cacheKey = schedConditionPeriodsMap.size > 0 ? dateKey : "__default__";
      const cached = schedRostersByDateCache.get(cacheKey);
      if (cached) return cached;
      const computed = classifyTeamAttendanceRosters({
        players: schedRosterPlayerInputs,
        teamMembers: teamMemberList,
        relations: teamRelationsRows,
        dateKey,
        todayKey: schedTodayKey,
        roleDefinitions: schedRoleDefinitions,
      });
      schedRostersByDateCache.set(cacheKey, computed);
      return computed;
    };

    const attendancesByEventId = new Map<
      string,
      Array<{
        status: string | null;
        userId: string | null;
        memberId: string | null;
        playerId: string | null;
        selectedGroupId: string | null;
      }>
    >();
    for (const rows of attChunkResults) {
      for (const row of rows) {
        if (!row.eventId) continue;
        let bucket = attendancesByEventId.get(row.eventId);
        if (!bucket) {
          bucket = [];
          attendancesByEventId.set(row.eventId, bucket);
        }
        bucket.push(row);
      }
    }

    const schedMemberIdsSet = new Set<string>();
    const requestedMemberId = c.req.query("memberId");
    const schedCandidateSet = new Set(schedCandidateIds);

    if (schedCandidateIds.length > 0) {
      for (const m of teamMemberList) {
        if (m.userId && schedCandidateSet.has(m.userId)) {
          schedMemberIdsSet.add(m.id);
        }
      }
    }

    if (schedMemberIdsSet.size === 0 && requestedMemberId && !requestedMemberId.startsWith("demo-")) {
      const reqMember = teamMemberList.find((m) => m.id === requestedMemberId);
      if (reqMember && (!reqMember.userId || schedCandidateSet.has(reqMember.userId))) {
        schedMemberIdsSet.add(reqMember.id);
      }
    }

    if (schedMemberIdsSet.size === 0 && (userName || authUserName)) {
      const matched = findMatchingAdultMemberByName(teamMemberList, [userName, authUserName]);
      if (matched) schedMemberIdsSet.add(matched.id);
    }

    const venueMap = new Map<string, string>();
    for (const v of teamVenues) {
      if (v.name && v.shortName && v.shortName.trim()) {
        venueMap.set(v.name.trim(), v.shortName.trim());
      }
    }

    // 各イベントの出欠集計（メモリ上で O(N) 計算、DB クエリ 0 回）
    const formattedEvents = eventList.map((ev) => {
      const startDate = new Date(ev.startAt);
      const y = startDate.getUTCFullYear();
      const m = String(startDate.getUTCMonth() + 1).padStart(2, "0");
      const d = String(startDate.getUTCDate()).padStart(2, "0");
      const dateStr = `${y}-${m}-${d}`;
      const wStr = ["日", "月", "火", "水", "木", "金", "土"][startDate.getUTCDay()];

      const attList = attendancesByEventId.get(ev.id) || [];
      const groupAtt = computeEventGroupAttendance(getSchedRostersForDate(dateStr), attList);

      let myStatus: string = "pending";
      let mySelectedGroupId: string | null = null;
      if (schedCandidateIds.length > 0 || schedMemberIdsSet.size > 0) {
        const myAtt = attList.find(
          (a) =>
            !a.playerId &&
            ((a.memberId && schedMemberIdsSet.has(a.memberId)) ||
              (a.userId && schedCandidateIds.includes(a.userId)))
        );
        if (myAtt?.status) {
          myStatus = myAtt.status;
          mySelectedGroupId = myAtt.selectedGroupId || null;
        }
      }

      // 活動グループ（JSON）のパース
      let parsedGroups: Array<{
        id: string;
        name: string;
        time?: string;
        location?: string;
        eventType?: "match" | "practice" | "meeting" | "camp";
        dutyGroup?: string;
        carInfo?: string;
      }> = [];

      if (ev.activityGroups) {
        try {
          parsedGroups = typeof ev.activityGroups === "string" ? JSON.parse(ev.activityGroups) : ev.activityGroups;
        } catch {}
      }

      // グループ別出席集計の計算
      const groupCounts: Record<string, number> = {};
      for (const att of attList) {
        if (att.status === "present" || att.status === "late" || att.status === "partial") {
          const gid = att.selectedGroupId;
          if (gid) {
            groupCounts[gid] = (groupCounts[gid] || 0) + 1;
          }
        }
      }

      const dateDefaults = resolveDefaultScheduleTimesForDate(schedDefaultTimes, dateStr);
      const isAmOff = ev.amType === "off";
      const hasAm = !isAmOff;
      const isPmOff = ev.pmType === "off";
      const hasPm =
        !isPmOff &&
        (!!ev.pmStartAt ||
          !!ev.pmLocation ||
          (!!ev.pmType && ev.pmType !== "off"));

      const resolvedAmType = isAmOff
        ? "off"
        : (ev.amType || ev.eventType || "practice");
      const resolvedPmType = hasPm
        ? (ev.pmType && ev.pmType !== "off"
            ? ev.pmType
            : (ev.eventType || "practice"))
        : "off";

      const startTimeStr = extractRawTimeHHMM(ev.startAt) || dateDefaults.amStart;
      const rawEndStr = extractRawTimeHHMM(ev.endAt);
      const pmStartStr = extractRawTimeHHMM(ev.pmStartAt);
      const pmEndStr = extractRawTimeHHMM(ev.pmEndAt);

      const resolvedAmEndStr =
        hasPm && !pmEndStr && rawEndStr && pmStartStr && rawEndStr > pmStartStr
          ? dateDefaults.amEnd
          : rawEndStr;

      const formattedAmTime = isAmOff
        ? ""
        : resolvedAmEndStr
        ? `${startTimeStr}〜${resolvedAmEndStr}`
        : `${startTimeStr} 集合`;

      let pmTime = "";
      if (hasPm) {
        if (pmStartStr) {
          const effectivePmEnd =
            pmEndStr ||
            (!isAmOff && rawEndStr && rawEndStr > pmStartStr
              ? rawEndStr
              : dateDefaults.pmEnd);
          pmTime = effectivePmEnd ? `${pmStartStr}〜${effectivePmEnd}` : `${pmStartStr}〜`;
        } else {
          pmTime = dateDefaults.pmTimeLabel;
        }
      }

      const rawLocation = ev.location || "グラウンド";
      const displayLocation = venueMap.get(rawLocation.trim()) || rawLocation;
      const rawPmLocation = ev.pmLocation || rawLocation;
      const displayPmLocation = venueMap.get(rawPmLocation.trim()) || rawPmLocation;

      const extractedTarget = ev.targetGroup || (ev.title?.match(/\[(.*?)\]/)?.[1] || null);
      const isMatch =
        ev.eventType === "match" ||
        resolvedAmType === "match" ||
        resolvedPmType === "match";

      let overallTime = formattedAmTime;
      if (isAmOff && hasPm && pmTime) {
        overallTime = pmTime;
      } else if (hasAm && hasPm && pmTime) {
        overallTime = `${formattedAmTime} / ${pmTime}`;
      } else if (!overallTime) {
        overallTime = "時間調整中";
      }

      return {
        id: ev.id,
        title: ev.title,
        targetGroup: extractedTarget,
        date: `${Number(m)}/${Number(d)}(${wStr})`,
        dateStr,
        time: overallTime,
        startAt: ev.startAt,
        endAt: ev.endAt,
        pmStartAt: ev.pmStartAt,
        pmEndAt: ev.pmEndAt,
        location: isAmOff ? displayPmLocation : displayLocation,
        rawLocation,
        hasAm,
        amTime: formattedAmTime,
        amLocation: isAmOff ? "" : displayLocation,
        pmTime,
        pmLocation: hasPm ? displayPmLocation : "",
        hasPm,
        eventType: ev.eventType || "practice",
        amType: resolvedAmType,
        pmType: resolvedPmType,
        dutyGroup: ev.dutyGroup || undefined,
        needsLunch: toBoolean(ev.needsLunch, isMatch || hasPm),
        needsSnack: toBoolean(ev.needsSnack, false),
        memo: ev.description || "",
        importantNotice: ev.importantNotice || "",
        carInfo: isMatch ? "7:30 集合・配車調整済" : undefined,
        activityGroups: parsedGroups.length > 0 ? parsedGroups : undefined,
        groupCounts,
        myStatus,
        mySelectedGroupId,
        attendCount: groupAtt.attendCount,
        groupAttendCount: groupAtt.groupAttendCount,
      };
    });

    const schedSpecialEvents = buildHubSpecialEventSummariesFromRaw({
      eventRows: schedSpecialEventRows,
      responseRows: schedSpecialEventResponseRows,
      players: schedRosterPlayerInputs,
      teamMembers: teamMemberList,
      relations: teamRelationsRows,
      candidateUserIds: schedCandidateIds,
      callerUserName: (userName || authUserName || "").trim(),
      canManagePlayers: false,
      todayKey: schedTodayKey,
      roleDefinitions: schedRoleDefinitions,
    });

    return c.json({
      success: true,
      isDemo: false,
      attendanceStatusConfig: schedStatusConfig,
      scheduleDefaultTimes: schedDefaultTimes,
      specialEvents: schedSpecialEvents,
      events: formattedEvents,
    });
  } catch (error: unknown) {
    console.error("Failed to load liff schedule:", error);
    return c.json({ success: false, error: "予定データの取得に失敗しました", events: [] }, 500);
  }
});

/**
 * 📊 出欠マトリクス・一覧表取得API
 * GET /api/liff/attendance-matrix?teamId=xxx&userId=xxx&userName=xxx&month=YYYY-MM
 */
app.get("/attendance-matrix", async (c) => {
  await ensureEventColumns(c.env.DB);
  await ensureMemberOrderColumn(c.env.DB);
  await ensureStatusConfigColumn(c.env.DB);
  await ensureMemberSubLabelsColumn(c.env.DB);
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");
  const userId = c.req.query("userId");
  const userName = c.req.query("userName");
  const monthParam = c.req.query("month"); // e.g. "2026-10"

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        includesOnLeave: true,
        memberSubLabels: {
          "demo-p-1": "1班",
          "demo-p-2": "2班",
          "demo-p-3": "3班",
          "demo-p-4": "4班",
          "demo-p-5": "1班",
          "demo-p-6": "2班",
          "demo-mother-1": "1班",
          "demo-mother-2": "2班",
          "demo-mother-3": "3班",
          "demo-mother-4": "4班",
          "demo-mother-5": "1班",
          "demo-father-1": "1班",
          "demo-father-2": "2班",
          "demo-father-3": "3班",
          "demo-father-4": "1班",
        },
        myInfo: {
          memberId: "demo-mother-1",
          playerIds: ["demo-p-1"],
          groupType: "mother",
          isManager: true,
          name: "山田 (母)",
        },
        events: [
          {
            id: "demo-ev-1",
            title: "秋季大会 2回戦 vs ライオンズ",
            dateStr: "2026-10-11",
            date: "10/11",
            dayOfWeek: "日",
            dutyGroup: "1班",
            location: "多摩川緑地第1",
            eventType: "match",
            description: "8:30現地集合。お弁当・補食持参",
            statusSummary: { duty: 2, help: 5, setup: 2, game: 3, absent: 1, totalPresent: 12 },
          },
          {
            id: "demo-ev-2",
            title: "午前合同練習 ＆ 午後練習試合",
            dateStr: "2026-10-17",
            date: "10/17",
            dayOfWeek: "土",
            dutyGroup: "2班",
            location: "桜本小グラウンド",
            eventType: "practice",
            description: "雨天時は7時までにLINE連絡。車出し3台必要",
            statusSummary: { duty: 2, help: 6, setup: 1, game: 2, absent: 2, totalPresent: 11 },
          },
          {
            id: "demo-ev-3",
            title: "支部大会 準決勝",
            dateStr: "2026-10-18",
            date: "10/18",
            dayOfWeek: "日",
            dutyGroup: "3班",
            location: "等々力球場",
            eventType: "match",
            description: "白ユニフォーム着用。アナウンス当番あり",
            statusSummary: { duty: 2, help: 7, setup: 2, game: 1, absent: 1, totalPresent: 12 },
          },
          {
            id: "demo-ev-4",
            title: "全日 基礎強化練習",
            dateStr: "2026-10-24",
            date: "10/24",
            dayOfWeek: "土",
            dutyGroup: "4班",
            location: "桜本小グラウンド",
            eventType: "practice",
            description: "水分多めに用意してください",
            statusSummary: { duty: 2, help: 4, setup: 3, game: 1, absent: 3, totalPresent: 10 },
          },
          {
            id: "demo-ev-5",
            title: "練習試合 vs ブルースカイ",
            dateStr: "2026-10-25",
            date: "10/25",
            dayOfWeek: "日",
            dutyGroup: "1班",
            location: "市民第2球場",
            eventType: "match",
            statusSummary: { duty: 2, help: 6, setup: 1, game: 2, absent: 2, totalPresent: 11 },
          },
        ],
        groups: {
          players: [
            { id: "demo-p-1", name: "山田 翔太", uniformNumber: "1", subText: "#1", groupType: "player" },
            { id: "demo-p-2", name: "佐藤 陸", uniformNumber: "2", subText: "#2", groupType: "player" },
            { id: "demo-p-3", name: "鈴木 大地", uniformNumber: "3", subText: "#3", groupType: "player" },
            { id: "demo-p-4", name: "高橋 蓮", uniformNumber: "5", subText: "#5", groupType: "player" },
            { id: "demo-p-5", name: "田中 颯真", uniformNumber: "7", subText: "#7", groupType: "player" },
            { id: "demo-p-6", name: "渡辺 湊", uniformNumber: "10", subText: "#10", groupType: "player" },
          ],
          parents: [
            { id: "demo-mother-1", name: "山田 (母)", subText: "翔太の母 (1班)", groupType: "mother" },
            { id: "demo-mother-2", name: "佐藤 (母)", subText: "陸の母 (2班)", groupType: "mother" },
            { id: "demo-mother-3", name: "鈴木 (母)", subText: "大地の母 (3班)", groupType: "mother" },
            { id: "demo-mother-4", name: "高橋 (母)", subText: "蓮の母 (4班)", groupType: "mother" },
            { id: "demo-mother-5", name: "田中 (母)", subText: "颯真の母 (1班)", groupType: "mother" },
            { id: "demo-father-1", name: "山田 (父)", subText: "翔太の父 (審判)", groupType: "father" },
            { id: "demo-father-2", name: "佐藤 (父)", subText: "陸の父 (車出し)", groupType: "father" },
            { id: "demo-father-3", name: "鈴木 (父)", subText: "大地の父 (設営)", groupType: "father" },
            { id: "demo-father-4", name: "田中 (父)", subText: "颯真の父 (審判)", groupType: "father" },
          ],
          mothers: [
            { id: "demo-mother-1", name: "山田 (母)", subText: "翔太の母 (1班)", groupType: "mother" },
            { id: "demo-mother-2", name: "佐藤 (母)", subText: "陸の母 (2班)", groupType: "mother" },
            { id: "demo-mother-3", name: "鈴木 (母)", subText: "大地の母 (3班)", groupType: "mother" },
            { id: "demo-mother-4", name: "高橋 (母)", subText: "蓮の母 (4班)", groupType: "mother" },
            { id: "demo-mother-5", name: "田中 (母)", subText: "颯真の母 (1班)", groupType: "mother" },
          ],
          fathers: [
            { id: "demo-father-1", name: "山田 (父)", subText: "翔太の父 (審判)", groupType: "father" },
            { id: "demo-father-2", name: "佐藤 (父)", subText: "陸の父 (車出し)", groupType: "father" },
            { id: "demo-father-3", name: "鈴木 (父)", subText: "大地の父 (設営)", groupType: "father" },
            { id: "demo-father-4", name: "田中 (父)", subText: "颯真の父 (審判)", groupType: "father" },
          ],
          staff: [
            { id: "demo-staff-1", name: "中村 監督", subText: "監督", groupType: "staff" },
            { id: "demo-staff-2", name: "小林 コーチ", subText: "ヘッドコーチ", groupType: "staff" },
            { id: "demo-staff-3", name: "伊藤 コーチ", subText: "守備走塁コーチ", groupType: "staff" },
          ],
        },
        matrix: {
          "demo-ev-1": {
            "demo-p-1": { status: "game", comment: "" },
            "demo-p-2": { status: "game", comment: "" },
            "demo-p-3": { status: "game", comment: "" },
            "demo-p-4": { status: "absent", comment: "法事のため" },
            "demo-p-5": { status: "game", comment: "" },
            "demo-p-6": { status: "game", comment: "" },
            "demo-mother-1": { status: "duty", comment: "救急箱持参" },
            "demo-mother-2": { status: "help", comment: "午前のみ可" },
            "demo-mother-3": { status: "absent", comment: "" },
            "demo-mother-4": { status: "help", comment: "" },
            "demo-mother-5": { status: "duty", comment: "鍵当番" },
            "demo-father-1": { status: "setup", comment: "朝のグラウンド設営" },
            "demo-father-2": { status: "help", comment: "車出し配車3名可" },
            "demo-father-3": { status: "absent", comment: "仕事" },
            "demo-father-4": { status: "setup", comment: "撤収手伝い" },
            "demo-staff-1": { status: "duty", comment: "" },
            "demo-staff-2": { status: "duty", comment: "塁審対応可" },
            "demo-staff-3": { status: "help", comment: "" },
          },
          "demo-ev-2": {
            "demo-p-1": { status: "game", comment: "" },
            "demo-p-2": { status: "game", comment: "" },
            "demo-p-3": { status: "absent", comment: "学校行事" },
            "demo-p-4": { status: "game", comment: "" },
            "demo-p-5": { status: "game", comment: "" },
            "demo-p-6": { status: "game", comment: "" },
            "demo-mother-1": { status: "help", comment: "" },
            "demo-mother-2": { status: "duty", comment: "当番" },
            "demo-mother-3": { status: "help", comment: "" },
            "demo-mother-4": { status: "help", comment: "" },
            "demo-mother-5": { status: "absent", comment: "" },
            "demo-father-1": { status: "help", comment: "" },
            "demo-father-2": { status: "duty", comment: "配車当番" },
            "demo-father-3": { status: "setup", comment: "ネット設営のみ" },
            "demo-father-4": { status: "help", comment: "" },
            "demo-staff-1": { status: "duty", comment: "" },
            "demo-staff-2": { status: "help", comment: "" },
            "demo-staff-3": { status: "duty", comment: "" },
          },
          "demo-ev-3": {
            "demo-p-1": { status: "game", comment: "" },
            "demo-p-2": { status: "game", comment: "" },
            "demo-p-3": { status: "game", comment: "" },
            "demo-p-4": { status: "game", comment: "" },
            "demo-p-5": { status: "game", comment: "" },
            "demo-p-6": { status: "game", comment: "" },
            "demo-mother-1": { status: "help", comment: "" },
            "demo-mother-2": { status: "help", comment: "" },
            "demo-mother-3": { status: "duty", comment: "アナウンス担当" },
            "demo-mother-4": { status: "duty", comment: "スコアブック" },
            "demo-mother-5": { status: "help", comment: "" },
            "demo-father-1": { status: "help", comment: "審判" },
            "demo-father-2": { status: "setup", comment: "撤収のみ" },
            "demo-father-3": { status: "help", comment: "配車4名" },
            "demo-father-4": { status: "help", comment: "" },
            "demo-staff-1": { status: "duty", comment: "" },
            "demo-staff-2": { status: "duty", comment: "" },
            "demo-staff-3": { status: "duty", comment: "" },
          },
        },
        adultCategorySettings: [
          {
            id: "demo-mother-1",
            name: "山田 (母)",
            roleLabel: "保護者",
            subText: "翔太の母 (1班)",
            attendanceGroup: "auto",
            autoResolvedGroup: "mother",
            effectiveGroup: "mother",
          },
          {
            id: "demo-mother-2",
            name: "佐藤 (母)",
            roleLabel: "保護者",
            subText: "陸の母 (2班)",
            attendanceGroup: "auto",
            autoResolvedGroup: "mother",
            effectiveGroup: "mother",
          },
          {
            id: "demo-father-1",
            name: "山田 (父)",
            roleLabel: "保護者",
            subText: "翔太の父 (審判)",
            attendanceGroup: "auto",
            autoResolvedGroup: "father",
            effectiveGroup: "father",
          },
          {
            id: "demo-staff-1",
            name: "中村 監督",
            roleLabel: "監督",
            subText: "監督",
            attendanceGroup: "auto",
            autoResolvedGroup: "staff",
            effectiveGroup: "staff",
          },
          {
            id: "demo-admin-demo",
            name: "山本 IT管理",
            roleLabel: "システム管理者",
            subText: "IT管理者",
            attendanceGroup: "none",
            autoResolvedGroup: "none",
            effectiveGroup: "none",
          },
        ],
      });
    }

    // ⚡ 1. セッション・チーム設定・メンバー・親子関係・選手・イベントの6クエリを完全並列取得
    const cookieHeader = c.req.header("cookie") || "";
    const sessionPromise = cookieHeader.includes("better-auth")
      ? (async () => {
          try {
            const auth = getAuth(c.env.DB, c.env);
            const session = await auth.api
              .getSession({ headers: c.req.raw.headers as unknown as Headers })
              .catch(() => null);
            return session?.user ?? null;
          } catch {
            return null;
          }
        })()
      : Promise.resolve(null);

    const [
      sessionUser,
      [teamRows, allTeamMembersRaw, relations, allPlayersRaw, allEvents],
    ] = await Promise.all([
      sessionPromise,
      db.batch([
        db
          .select({
            createdBy: teams.createdBy,
            organizationId: teams.organizationId,
            memberSortOrder: teams.memberSortOrder,
            attendanceStatusConfig: teams.attendanceStatusConfig,
            memberSubLabels: teams.memberSubLabels,
            rolePermissionsJson: teams.rolePermissionsJson,
          })
          .from(teams)
          .where(eq(teams.id, teamId))
          .limit(1),
        db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)),
        db
          .select({
            parentId: parentChildRelations.parentId,
            childId: parentChildRelations.childId,
          })
          .from(parentChildRelations)
          .where(eq(parentChildRelations.teamId, teamId)),
        db.select().from(players).where(eq(players.teamId, teamId)),
        db
          .select()
          .from(events)
          .where(eq(events.teamId, teamId))
          .orderBy(asc(events.startAt)),
      ]),
    ]);
    const teamRecord = teamRows[0];

    const authUserId = sessionUser?.id;
    const authUserName = sessionUser?.name;
    const isSysAdmin = (sessionUser as AuthUser | null)?.role === "SYSTEM_ADMIN";
    const requestedMemberId = c.req.query("memberId");

    let parsedSortOrder: Record<string, string[]> = {};
    try {
      if (teamRecord?.memberSortOrder) {
        parsedSortOrder = JSON.parse(teamRecord.memberSortOrder) as Record<string, string[]>;
      }
    } catch {}
    const orderedIdsSet = new Set<string>(Object.values(parsedSortOrder).flat());

    // ⚡ 候補ユーザーID展開 と 当該チームイベントのみの出欠一括取得（全テーブルスキャン廃止）を並列実行
    const teamEventIds = allEvents.map((ev) => ev.id);
    const matrixAttChunks: string[][] = [];
    for (let i = 0; i < teamEventIds.length; i += 80) {
      matrixAttChunks.push(teamEventIds.slice(i, i + 80));
    }

    const [searchUserIds, attChunkResults, matrixConditionPeriodsMap] = await Promise.all([
      expandCandidateUserIds(db, [userId, authUserId]),
      Promise.all(
        matrixAttChunks.map((chunk) =>
          db
            .select({
              eventId: attendances.eventId,
              playerId: attendances.playerId,
              memberId: attendances.memberId,
              status: attendances.status,
              comment: attendances.comment,
            })
            .from(attendances)
            .where(inArray(attendances.eventId, chunk))
            .all()
        )
      ),
      loadTeamPlayerConditionPeriodsMap(c.env.DB, teamId),
    ]);

    const isTeamCreator = Boolean(
      teamRecord?.createdBy && searchUserIds.includes(teamRecord.createdBy)
    );

    let isOrgAdmin = false;
    if (!isSysAdmin && !isTeamCreator && teamRecord?.organizationId && searchUserIds.length > 0) {
      try {
        const orgRow = await db
          .select({ role: organizationMembers.role })
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, teamRecord.organizationId),
              inArray(organizationMembers.userId, searchUserIds)
            )
          )
          .get();
        const orgRole = (orgRow?.role || "").toUpperCase();
        isOrgAdmin = orgRole === "OWNER" || orgRole === "ADMIN";
      } catch {}
    }

    const activeAllMembers = allTeamMembersRaw.filter(
      (m) => m.status === "active" || !m.status
    );

    const matchedMembers: Array<typeof teamMembers.$inferSelect> = [];
    if (searchUserIds.length > 0) {
      for (const m of activeAllMembers) {
        if (m.userId && searchUserIds.includes(m.userId)) {
          matchedMembers.push(m);
        }
      }
    }

    // Web登録済み user.name（例：小西敏幸 / 松下修造 / 石田英紀 / 敏文中島）との自動連携照合
    if (matchedMembers.length === 0 && (userName || authUserName)) {
      const matchedByUserTable = await findAndAutoLinkMemberByUserTableName(
        db,
        activeAllMembers,
        [userName, authUserName],
        userId
      );
      if (matchedByUserTable) {
        matchedMembers.push(matchedByUserTable);
      }
    }

    if (
      matchedMembers.length === 0 &&
      requestedMemberId &&
      !requestedMemberId.startsWith("demo-")
    ) {
      const reqMember = activeAllMembers.find((m) => m.id === requestedMemberId);
      if (reqMember && (!reqMember.userId || searchUserIds.includes(reqMember.userId))) {
        matchedMembers.push(reqMember);
      }
    }

    if (matchedMembers.length === 0) {
      const matchedByName = findMatchingAdultMemberByName(
        activeAllMembers,
        [userName, authUserName],
        { allowAmbiguousFamilyParent: true }
      );
      if (matchedByName) {
        matchedMembers.push(matchedByName);
      }
    }

    // 複数レコードがヒットした場合は、並び順に登録されている正規列 または 非 tm_ UUID を最優先で代表IDとする
    const currentMember =
      matchedMembers.find((m) => orderedIdsSet.has(m.id)) ||
      matchedMembers.find((m) => !m.id.startsWith("tm_")) ||
      matchedMembers[0] ||
      null;

    const myMemberId = currentMember?.id || null;
    const primaryMemberIds = Array.from(new Set(matchedMembers.map((m) => m.id)));
    const callerAccess = await resolveCallerTeamAccess(c);
    const isITAdmin = Boolean(
      isSysAdmin ||
      isTeamCreator ||
      isOrgAdmin ||
      callerAccess.canManageTeamId(teamId) ||
      matchedMembers.some((m) => {
        const r = (m.role || "").toLowerCase();
        return r === "admin" || r === "system_admin";
      })
    );
    const isManager = Boolean(
      isITAdmin ||
      callerAccess.canEditScheduleForTeam(teamId) ||
      matchedMembers.some((m) => {
        const r = (m.role || "").toLowerCase();
        return r === "manager" || r === "coach";
      })
    );

    const allPlayers = allPlayersRaw.filter((p) => p.isActive !== false);

    // 家族単位の出欠編集権限解決（本人 + 子ども選手 + 同じ子どもに紐づく配偶者[父⇔母]）
    const myPlayerIdsSet = new Set<string>();
    if (searchUserIds.length > 0) {
      for (const p of allPlayers) {
        if (p.userId && searchUserIds.includes(p.userId)) {
          myPlayerIdsSet.add(p.id);
        }
      }
    }
    for (const rel of relations) {
      if (primaryMemberIds.includes(rel.parentId) && rel.childId) {
        myPlayerIdsSet.add(rel.childId);
      }
    }

    // 親子関係テーブル未設定時のセーフティネット（苗字ステム一致の一意な子ども選手を補完）
    if (myPlayerIdsSet.size === 0 && matchedMembers.length > 0) {
      for (const m of matchedMembers) {
        const stem = extractParentSurnameStem(m.name || "");
        if (!stem) continue;
        const surnamePlayers = allPlayers.filter((p) => {
          const pTokens = (p.name || "").trim().split(/[\s　]+/).filter(Boolean);
          if (pTokens.length >= 2) {
            return normalizeMemberName(pTokens[0]) === stem;
          }
          return stem.length >= 2 && normalizeMemberName(p.name || "").startsWith(stem);
        });
        if (surnamePlayers.length > 0) {
          for (const sp of surnamePlayers) {
            myPlayerIdsSet.add(sp.id);
          }
        }
      }
    }

    const familyMemberIdsSet = new Set<string>(primaryMemberIds);
    if (myPlayerIdsSet.size > 0) {
      for (const rel of relations) {
        if (rel.childId && myPlayerIdsSet.has(rel.childId) && rel.parentId) {
          familyMemberIdsSet.add(rel.parentId);
        }
      }
    }
    // 同一苗字ステムを持つ配偶者レコード（例：小西 父 ⇔ 小西 母）も同一家族として編集許可
    for (const m of matchedMembers) {
      const rawM = m.name || "";
      if (!hasFatherRoleTag(rawM) && !hasMotherRoleTag(rawM)) continue;
      const stem = extractParentSurnameStem(rawM);
      if (!stem) continue;
      const sameStemParents = activeAllMembers.filter((cand) => {
        const rawC = cand.name || "";
        if (cand.memberType === "player") return false;
        if (!hasFatherRoleTag(rawC) && !hasMotherRoleTag(rawC)) return false;
        return extractParentSurnameStem(rawC) === stem;
      });
      if (sameStemParents.length <= 2) {
        for (const sp of sameStemParents) {
          familyMemberIdsSet.add(sp.id);
        }
      }
    }

    const myMemberIds = Array.from(familyMemberIdsSet);
    const myPlayerIds = Array.from(myPlayerIdsSet);

    // ⏸ 休部中 (on_leave) の選手も出欠一覧表に表示（初期順は末尾へ配置し、期間内のイベントは⏸休部バッジ＆「休」セルで明示）
    // 🩹 リハビリ・調整中 / ⚠️ 一部制限あり と合わせて conditionStatus & conditionPeriods を付与する
    const matrixTodayKey = getTodayJstDateKey();
    const formattedPlayers = allPlayers
      .map((p) => {
        const rawPeriods = matrixConditionPeriodsMap.get(p.id) || [];
        const effectiveToday = resolveEffectivePlayerConditionOnDate({
          conditionPeriods: rawPeriods,
          fallbackStatus: p.conditionStatus,
          dateKey: matrixTodayKey,
          todayKey: matrixTodayKey,
        });
        return {
          id: p.id,
          name: p.name,
          uniformNumber: p.uniformNumber || "",
          subText: p.uniformNumber ? `#${p.uniformNumber}` : "",
          groupType: "player" as const,
          conditionStatus: effectiveToday.status,
          conditionPeriods: maskConditionPeriodsForViewer(rawPeriods, false),
        };
      })
      .sort(comparePlayersByConditionAndUniform);

    const formattedPlayerById = new Map(formattedPlayers.map((fp) => [fp.id, fp]));

    // 4. 大人のメンバー一覧分類 (選手除外 & 承認済みアクティブ & 出欠対象ONのみ)
    const allAdultsForCategories = activeAllMembers.filter(
      (m) => m.memberType !== "player"
    );
    const allTeamMembers = allAdultsForCategories.filter((m) =>
      isMemberAttendanceTarget(m)
    );

    // 親ID -> 子供IDリスト・子供名リストのマッピング（親子関係テーブル ＋ 未設定時の苗字一致補完）
    const parentToChildIdsMap = buildParentToChildrenMap({
      players: allPlayers.map((p) => ({
        id: p.id,
        name: p.name,
        userId: p.userId,
        isActive: p.isActive,
        conditionStatus: p.conditionStatus,
        conditionPeriods: matrixConditionPeriodsMap.get(p.id) || [],
      })),
      teamMembers: allAdultsForCategories,
      relations,
    });
    const parentChildrenMap = new Map<string, string[]>();
    for (const [parentId, cIds] of parentToChildIdsMap.entries()) {
      const names = cIds
        .map((cid) => formattedPlayerById.get(cid)?.name)
        .filter((n): n is string => Boolean(n));
      if (names.length > 0) {
        parentChildrenMap.set(parentId, names);
      }
    }

    interface MatrixAdultRosterItem {
      id: string;
      name: string;
      subText: string;
      groupType: "staff" | "mother" | "father" | "parent";
      linkedChildIds?: string[];
      conditionStatus?: "active" | "on_leave";
    }

    const matrixRoleDefinitions = parseTeamRoleDefinitions(
      teamRecord?.rolePermissionsJson,
      null
    );

    const mothersList: MatrixAdultRosterItem[] = [];
    const fathersList: MatrixAdultRosterItem[] = [];
    const staffList: MatrixAdultRosterItem[] = [];
    const otherParentsList: MatrixAdultRosterItem[] = [];

    for (const m of allTeamMembers) {
      const name = m.name || "";
      const linkedChildIds = parentToChildIdsMap.get(m.id) || [];
      const kids = parentChildrenMap.get(m.id) || [];
      const hasKids = kids.length > 0;
      const kidsName = hasKids ? kids.join("・") : "";
      const isAllKidsOnLeaveToday =
        linkedChildIds.length > 0 &&
        linkedChildIds.every(
          (cid) => formattedPlayerById.get(cid)?.conditionStatus === "on_leave"
        );

      const affiliation = resolveAdultMemberGroupAffiliation({
        role: m.role,
        subRoles: m.subRoles,
        memberType: m.memberType,
        name,
        hasKids,
        attendanceGroup: m.attendanceGroup,
        isAttendanceTarget: m.isAttendanceTarget,
        roleDefinitions: matrixRoleDefinitions,
      });

      // 指導者・スタッフリストへの登録
      if (affiliation.includeInStaff) {
        const effectiveStaffRoleKey =
          affiliation.staffRoleKeys.length > 0
            ? resolvePrimaryStaffRoleKey(
                affiliation.staffRoleKeys,
                matrixRoleDefinitions
              )
            : null;
        const roleLabel = effectiveStaffRoleKey
          ? resolveRoleLabel(effectiveStaffRoleKey, matrixRoleDefinitions)
          : name.includes("監督")
          ? "監督"
          : name.includes("コーチ")
          ? "コーチ"
          : name.includes("代表")
          ? "代表"
          : "スタッフ";
        staffList.push({
          id: m.id,
          name: name,
          subText: hasKids ? `${kidsName} / ${roleLabel}` : roleLabel,
          groupType: "staff",
        });
      }

      // 保護者リストへの登録（母・父・その他の保護者）
      if (affiliation.includeInParent) {
        if (affiliation.isMother) {
          mothersList.push({
            id: m.id,
            name: name,
            subText: hasKids ? `${kidsName}の母` : "保護者(母)",
            groupType: "mother",
            linkedChildIds,
            conditionStatus: isAllKidsOnLeaveToday ? "on_leave" : "active",
          });
        } else {
          // 母設定・キーワードがない保護者は父グループとして扱い、タブ未所属による孤立や選手誤判定を防ぐ
          fathersList.push({
            id: m.id,
            name: name,
            subText: hasKids ? `${kidsName}の父` : "保護者(父)",
            groupType: "father",
            linkedChildIds,
            conditionStatus: isAllKidsOnLeaveToday ? "on_leave" : "active",
          });
        }
      }
    }

    const sortParentDefault = (list: MatrixAdultRosterItem[]) =>
      list.sort((a, b) => {
        const aLeave = a.conditionStatus === "on_leave";
        const bLeave = b.conditionStatus === "on_leave";
        if (aLeave !== bLeave) return aLeave ? 1 : -1;
        return 0;
      });
    sortParentDefault(mothersList);
    sortParentDefault(fathersList);

    // 👪 保護者全体（母 + 父 + 一般保護者）
    const allParentsList = [...mothersList, ...fathersList, ...otherParentsList];

    const canEditMatrixCategories = Boolean(isManager || isITAdmin);
    const adultCategorySettings: Array<{
      id: string;
      name: string;
      roleLabel: string;
      subText: string;
      attendanceGroup: AttendanceGroupOverride;
      autoResolvedGroup: ResolvedAttendanceCategory;
      effectiveGroup: ResolvedAttendanceCategory;
    }> = [];
    if (canEditMatrixCategories) {
      for (const m of allAdultsForCategories) {
        const name = (m.name || "").trim();
        const kids = parentChildrenMap.get(m.id) || [];
        const hasKids = kids.length > 0;
        const kidsName = hasKids ? kids.join("・") : "";
        const autoAff = resolveAdultMemberGroupAffiliation({
          role: m.role,
          subRoles: m.subRoles,
          memberType: m.memberType,
          name,
          hasKids,
          roleDefinitions: matrixRoleDefinitions,
        });
        const effectiveAff = resolveAdultMemberGroupAffiliation({
          role: m.role,
          subRoles: m.subRoles,
          memberType: m.memberType,
          name,
          hasKids,
          attendanceGroup: m.attendanceGroup,
          isAttendanceTarget: m.isAttendanceTarget,
          roleDefinitions: matrixRoleDefinitions,
        });
        const roleLabel = resolveRoleLabel(
          (m.role || "parent").toLowerCase(),
          matrixRoleDefinitions
        );
        adultCategorySettings.push({
          id: m.id,
          name: name || "名称未設定",
          roleLabel,
          subText: hasKids ? `${kidsName}の保護者` : roleLabel,
          attendanceGroup: normalizeAttendanceGroupOverride(
            m.attendanceGroup,
            m.isAttendanceTarget
          ),
          autoResolvedGroup: autoAff.resolvedAttendanceGroup,
          effectiveGroup: effectiveAff.resolvedAttendanceGroup,
        });
      }
      adultCategorySettings.sort((a, b) => a.name.localeCompare(b.name, "ja"));
    }

    const wStr = ["日", "月", "火", "水", "木", "金", "土"];
    const formattedEvents = allEvents.map(ev => {
      const st = new Date(ev.startAt);
      const y = st.getFullYear();
      const m = String(st.getMonth() + 1).padStart(2, "0");
      const d = String(st.getDate()).padStart(2, "0");
      const dateStr = `${y}-${m}-${d}`;
      const day = wStr[st.getDay()];

      return {
        id: ev.id,
        title: ev.title,
        description: ev.description || "",
        importantNotice: ev.importantNotice || "",
        dateStr,
        date: `${st.getMonth() + 1}/${st.getDate()}`,
        dayOfWeek: day,
        dutyGroup: ev.dutyGroup || "なし",
        location: ev.location || "グラウンド",
        eventType:
          ev.amType === "match" || ev.pmType === "match"
            ? "match"
            : ev.amType === "camp" || ev.pmType === "camp"
            ? "camp"
            : ev.eventType || "practice",
      };
    });

    // ⚡ 6. 出欠レコードを O(N) でイベントごとにバケット化してマトリクス構築
    const attendancesByEvent = new Map<
      string,
      Array<{
        playerId: string | null;
        memberId: string | null;
        status: string | null;
        comment: string | null;
      }>
    >();
    for (const rows of attChunkResults) {
      for (const att of rows) {
        if (!att.eventId) continue;
        let bucket = attendancesByEvent.get(att.eventId);
        if (!bucket) {
          bucket = [];
          attendancesByEvent.set(att.eventId, bucket);
        }
        bucket.push(att);
      }
    }

    interface MatrixEventStatusSummary {
      duty: number;
      help: number;
      setup: number;
      game: number;
      absent: number;
      totalPresent: number;
    }

    const matrix: Record<string, Record<string, { status: string; comment: string }>> = {};
    const eventSummaries: Record<string, MatrixEventStatusSummary> = {};

    for (const ev of formattedEvents) {
      matrix[ev.id] = {};
      let duty = 0;
      let help = 0;
      let setup = 0;
      let game = 0;
      let absent = 0;

      const evAtts = attendancesByEvent.get(ev.id) || [];
      for (const att of evAtts) {
        const key = att.playerId || att.memberId;
        if (!key) continue;

        let st: string = (att.status as string) || "pending";
        // 互換性マッピング
        if (st === "present") st = "help";
        if (st === "late" || st === "partial") st = "setup";

        matrix[ev.id][key] = {
          status: st,
          comment: att.comment || "",
        };

        if (st === "duty") duty++;
        else if (st === "help") help++;
        else if (st === "setup") setup++;
        else if (st === "game") game++;
        else if (st === "absent") absent++;
      }

      eventSummaries[ev.id] = {
        duty,
        help,
        setup,
        game,
        absent,
        totalPresent: duty + help + setup + game,
      };
    }

    const eventsWithSummary = formattedEvents.map(ev => ({
      ...ev,
      statusSummary: eventSummaries[ev.id] || { duty: 0, help: 0, setup: 0, game: 0, absent: 0, totalPresent: 0 },
    }));

    let memberSortOrder = {};
    try {
      if (teamRecord?.memberSortOrder) {
        memberSortOrder = JSON.parse(teamRecord.memberSortOrder);
      }
    } catch {}

    let attendanceStatusConfig = null;
    try {
      if (teamRecord?.attendanceStatusConfig) {
        attendanceStatusConfig = JSON.parse(teamRecord.attendanceStatusConfig);
      }
    } catch {}

    let memberSubLabels = {};
    try {
      if (teamRecord?.memberSubLabels) {
        memberSubLabels = JSON.parse(teamRecord.memberSubLabels);
      }
    } catch {}

    const isSelfPlayerAccount = Boolean(
      currentMember?.memberType === "player" ||
        (currentMember?.role || "").toLowerCase() === "player" ||
        (searchUserIds.length > 0 &&
          allPlayers.some((p) =>
            Boolean(p.userId && searchUserIds.includes(p.userId))
          ))
    );
    const resolvedMyGroupType = resolveInitialAttendanceBoardGroup({
      myMemberId,
      primaryMemberIds,
      fatherIds: fathersList.map((f) => f.id),
      motherIds: mothersList.map((m) => m.id),
      staffIds: staffList.map((s) => s.id),
      isSelfPlayerAccount,
    });

    return c.json({
      success: true,
      isDemo: false,
      includesOnLeave: true,
      memberSortOrder,
      attendanceStatusConfig,
      memberSubLabels,
      myInfo: {
        memberId: myMemberId,
        memberIds: myMemberIds,
        isITAdmin,
        groupType: resolvedMyGroupType,
        playerIds: myPlayerIds,
        isManager,
        name: currentMember?.name || userName || "ゲスト",
      },
      events: eventsWithSummary,
      groups: {
        players: formattedPlayers,
        parents: allParentsList,
        mothers: mothersList,
        fathers: fathersList,
        staff: staffList,
      },
      matrix,
      ...(canEditMatrixCategories ? { adultCategorySettings } : {}),
    });
  } catch (error: unknown) {
    console.error("Failed to load attendance matrix:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error ? error.message : "出欠マトリクスの取得に失敗しました",
      },
      500
    );
  }
});

type LiffAttendanceStatus =
  | "present"
  | "absent"
  | "pending"
  | "late"
  | "partial"
  | "duty"
  | "help"
  | "setup"
  | "game";

const VALID_LIFF_ATTENDANCE_STATUSES = new Set<LiffAttendanceStatus>([
  "present",
  "absent",
  "pending",
  "late",
  "partial",
  "duty",
  "help",
  "setup",
  "game",
]);

function normalizeLiffAttendanceStatus(raw: unknown): LiffAttendanceStatus {
  const clean = typeof raw === "string" ? (raw.trim() as LiffAttendanceStatus) : "pending";
  return VALID_LIFF_ATTENDANCE_STATUSES.has(clean) ? clean : "pending";
}

/**
 * 📊 出欠マトリクス・セル更新API
 * POST /api/liff/attendance-matrix
 */
app.post("/attendance-matrix", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json()) as {
      eventId?: string;
      personId?: string;
      personType?: string;
      status?: string;
      comment?: string;
      carId?: string | null;
      userId?: string;
    };
    const { eventId, personId, personType, status, comment, carId, userId } = body;

    if (!eventId || !personId || !status) {
      return c.json({ success: false, error: "eventId, personId, and status are required" }, 400);
    }

    const normalizedStatus = normalizeLiffAttendanceStatus(status);

    if (eventId.startsWith("demo-")) {
      return c.json({
        success: true,
        message: "出欠を更新しました（デモ）",
        updated: { eventId, personId, status: normalizedStatus, comment: comment || "" },
      });
    }

    const eventRow = await db
      .select({ id: events.id, teamId: events.teamId })
      .from(events)
      .where(eq(events.id, eventId))
      .get();
    if (!eventRow) {
      return c.json({ success: false, error: "指定された予定が見つかりません" }, 404);
    }

    const targetTeamId = eventRow.teamId;
    if (targetTeamId === "demo-team") {
      return c.json({
        success: true,
        message: "出欠を更新しました（デモ）",
        updated: { eventId, personId, status: normalizedStatus, comment: comment || "" },
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(targetTeamId) || !access.canMutateTeamData(targetTeamId)) {
      return c.json(
        { success: false, error: "このチームの出欠を更新する権限がありません" },
        403
      );
    }

    const canManageOthers =
      access.canEditScheduleForTeam(targetTeamId) ||
      access.canManagePlayersForTeam(targetTeamId) ||
      access.canManageTeamId(targetTeamId);
    const candidateIds = access.candidateUserIds;
    const candidateIdSet = new Set(candidateIds);
    const grantMemberId = access.teamRoles.get(targetTeamId)?.memberId || null;

    let resolvedCarId: string | null | undefined = undefined;
    if (carId !== undefined) {
      if (carId && carId.trim()) {
        const validCar = await db
          .select({ id: memberCars.id })
          .from(memberCars)
          .where(
            and(
              eq(memberCars.id, carId.trim()),
              eq(memberCars.teamId, targetTeamId)
            )
          )
          .get();
        if (!validCar) {
          return c.json(
            { success: false, error: "指定された車両はこのチームに登録されていません" },
            400
          );
        }
        resolvedCarId = validCar.id;
      } else {
        resolvedCarId = null;
      }
    }

    // 対象チーム内で選手かメンバーかを厳密に判定
    const [targetPlayer, targetMember] = await Promise.all([
      db
        .select({ id: players.id, userId: players.userId })
        .from(players)
        .where(and(eq(players.id, personId), eq(players.teamId, targetTeamId)))
        .get(),
      db
        .select({ id: teamMembers.id, userId: teamMembers.userId })
        .from(teamMembers)
        .where(and(eq(teamMembers.id, personId), eq(teamMembers.teamId, targetTeamId)))
        .get(),
    ]);

    const isPlayer =
      personType === "player"
        ? Boolean(targetPlayer)
        : targetPlayer
          ? true
          : false;

    if (personType === "player" && !targetPlayer) {
      return c.json(
        { success: false, error: "指定された選手がこのチームに見つかりません" },
        404
      );
    }
    if (!isPlayer && !targetMember) {
      return c.json(
        { success: false, error: "指定されたメンバーがこのチームに見つかりません" },
        404
      );
    }

    if (!canManageOthers) {
      if (isPlayer && targetPlayer) {
        const isSelfPlayer = Boolean(
          targetPlayer.userId && candidateIdSet.has(targetPlayer.userId)
        );
        let isLinkedChild = false;
        if (!isSelfPlayer) {
          const myMemberIdSet = new Set<string>();
          if (grantMemberId) myMemberIdSet.add(grantMemberId);
          if (candidateIds.length > 0) {
            const myMembers = await db
              .select({ id: teamMembers.id })
              .from(teamMembers)
              .where(
                and(
                  eq(teamMembers.teamId, targetTeamId),
                  inArray(teamMembers.userId, candidateIds)
                )
              )
              .all();
            for (const m of myMembers) {
              myMemberIdSet.add(m.id);
            }
          }
          if (myMemberIdSet.size > 0) {
            const rel = await db
              .select({ id: parentChildRelations.id })
              .from(parentChildRelations)
              .where(
                and(
                  eq(parentChildRelations.teamId, targetTeamId),
                  eq(parentChildRelations.childId, personId),
                  inArray(parentChildRelations.parentId, Array.from(myMemberIdSet))
                )
              )
              .get();
            isLinkedChild = Boolean(rel);
          }
        }
        if (!isSelfPlayer && !isLinkedChild) {
          return c.json(
            { success: false, error: "他家庭の選手の出欠を変更する権限がありません" },
            403
          );
        }
      } else if (targetMember) {
        const isSelfMember =
          targetMember.id === grantMemberId ||
          Boolean(targetMember.userId && candidateIdSet.has(targetMember.userId));
        if (!isSelfMember) {
          return c.json(
            { success: false, error: "他メンバーの出欠を変更する権限がありません" },
            403
          );
        }
      }
    }

    // 💡 外部キー整合性チェック (account連携済みの場合は正規 Better-Auth user.id を優先採用)
    let validUserId: string | null = null;
    const candidateForUserFk =
      candidateIds.length > 0
        ? candidateIds
        : canManageOthers && userId
          ? await expandCandidateUserIds(db, [userId])
          : [];
    if (candidateForUserFk.length > 0) {
      const sortedIds = [
        ...candidateForUserFk.filter((id) => !id.startsWith("U")),
        ...candidateForUserFk.filter((id) => id.startsWith("U")),
      ];
      for (const uid of sortedIds) {
        try {
          const u = await db.select({ id: user.id }).from(user).where(eq(user.id, uid)).get();
          if (u) {
            validUserId = u.id;
            break;
          }
        } catch {}
      }
    }

    if (!validUserId && !isPlayer && targetMember?.userId) {
      try {
        const u = await db
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, targetMember.userId))
          .get();
        if (u) validUserId = u.id;
      } catch {}
    }

    if (isPlayer) {
      const existing = await db
        .select()
        .from(attendances)
        .where(and(eq(attendances.eventId, eventId), eq(attendances.playerId, personId)))
        .get();

      if (existing) {
        await db
          .update(attendances)
          .set({
            status: normalizedStatus,
            carId: resolvedCarId !== undefined ? resolvedCarId : existing.carId,
            comment: comment !== undefined ? comment : existing.comment,
            updatedAt: new Date(),
          })
          .where(eq(attendances.id, existing.id));
      } else {
        try {
          await db.insert(attendances).values({
            id: `att_${crypto.randomUUID()}`,
            eventId,
            playerId: personId,
            userId: validUserId,
            status: normalizedStatus,
            carId: resolvedCarId ?? null,
            roleInEvent: "player",
            comment: comment || null,
            updatedAt: new Date(),
          });
        } catch {
          await db
            .update(attendances)
            .set({
              status: normalizedStatus,
              carId: resolvedCarId !== undefined ? resolvedCarId : null,
              comment: comment !== undefined ? comment : null,
              updatedAt: new Date(),
            })
            .where(and(eq(attendances.eventId, eventId), eq(attendances.playerId, personId)));
        }
      }
    } else {
      // メンバー（保護者・スタッフ）
      const existing = await db
        .select()
        .from(attendances)
        .where(and(eq(attendances.eventId, eventId), eq(attendances.memberId, personId)))
        .get();

      if (existing) {
        await db
          .update(attendances)
          .set({
            status: normalizedStatus,
            carId: resolvedCarId !== undefined ? resolvedCarId : existing.carId,
            comment: comment !== undefined ? comment : existing.comment,
            updatedAt: new Date(),
          })
          .where(eq(attendances.id, existing.id));
      } else {
        try {
          await db.insert(attendances).values({
            id: `att_${crypto.randomUUID()}`,
            eventId,
            memberId: personId,
            userId: validUserId,
            status: normalizedStatus,
            carId: resolvedCarId ?? null,
            roleInEvent: "parent",
            comment: comment || null,
            updatedAt: new Date(),
          });
        } catch {
          await db
            .update(attendances)
            .set({
              status: normalizedStatus,
              carId: resolvedCarId !== undefined ? resolvedCarId : null,
              comment: comment !== undefined ? comment : null,
              updatedAt: new Date(),
            })
            .where(and(eq(attendances.eventId, eventId), eq(attendances.memberId, personId)));
        }
      }
    }

    return c.json({
      success: true,
      message: "出欠を保存しました",
      updated: { eventId, personId, status: normalizedStatus, comment: comment || "" },
    });
  } catch (error: unknown) {
    console.error("Failed to update attendance matrix cell:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "更新に失敗しました",
      },
      500
    );
  }
});

/**
 * 📊 出欠マトリクス・メンバー表示順（グループ内並び順）保存API
 * POST /api/liff/attendance-matrix/member-order
 */
app.post("/attendance-matrix/member-order", async (c) => {
  await ensureMemberOrderColumn(c.env.DB);
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json();
    const { teamId, memberSortOrder } = body;
    if (!teamId || !memberSortOrder) {
      return c.json({ success: false, error: "teamId and memberSortOrder are required" }, 400);
    }
    if (teamId === "demo-team") {
      return c.json({ success: true, isDemo: true, message: "並び順を保存しました（デモ）" });
    }
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canEditScheduleForTeam(teamId) && !access.canManageTeamId(teamId))
    ) {
      return c.json({ success: false, error: "並び順を変更する権限がありません" }, 403);
    }

    await db.update(teams)
      .set({ memberSortOrder: JSON.stringify(memberSortOrder) })
      .where(eq(teams.id, teamId));

    return c.json({ success: true, message: "並び順を保存しました" });
  } catch (err: unknown) {
    console.error("Failed to save member sort order:", err);
    return c.json({ success: false, error: err instanceof Error ? err.message : "並び順の保存に失敗しました" }, 500);
  }
});

/**
 * 📝 イベント（日程）ごとのメモ・備考保存API
 * POST /api/liff/attendance-matrix/event-note
 */
app.post("/attendance-matrix/event-note", async (c) => {
  await ensureEventColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json();
    const { eventId, description, importantNotice } = body;
    if (!eventId) {
      return c.json({ success: false, error: "eventId is required" }, 400);
    }
    if (String(eventId).startsWith("demo-")) {
      return c.json({ success: true, isDemo: true, message: "日別メモを保存しました（デモ）" });
    }
    const evRow = await db
      .select({ teamId: events.teamId })
      .from(events)
      .where(eq(events.id, eventId))
      .get();
    if (!evRow) {
      return c.json({ success: false, error: "予定が見つかりません" }, 404);
    }
    if (evRow.teamId === "demo-team") {
      return c.json({ success: true, isDemo: true, message: "日別メモを保存しました（デモ）" });
    }
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canEditScheduleForTeam(evRow.teamId) &&
        !access.canManageTeamId(evRow.teamId))
    ) {
      return c.json({ success: false, error: "日別メモを編集する権限がありません" }, 403);
    }

    const patch: Partial<typeof events.$inferInsert> = {};
    if (description !== undefined) {
      patch.description = description || null;
    }
    if (importantNotice !== undefined) {
      patch.importantNotice = typeof importantNotice === "string" && importantNotice.trim() ? importantNotice.trim() : null;
    }

    if (Object.keys(patch).length > 0) {
      await db.update(events)
        .set(patch)
        .where(eq(events.id, eventId));
    }

    return c.json({ success: true, message: "日別メモを保存しました" });
  } catch (err: unknown) {
    console.error("Failed to save event description:", err);
    return c.json({ success: false, error: err instanceof Error ? err.message : "日別メモの保存に失敗しました" }, 500);
  }
});

/**
 * 🏷️ グループ別 出欠ステータス設定保存API
 * POST /api/liff/attendance-matrix/status-config
 */
app.post("/attendance-matrix/status-config", async (c) => {
  await ensureStatusConfigColumn(c.env.DB);
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json();
    const { teamId, statusConfig } = body;
    if (!teamId || !statusConfig) {
      return c.json({ success: false, error: "teamId and statusConfig are required" }, 400);
    }
    if (teamId === "demo-team") {
      return c.json({ success: true, isDemo: true, message: "ステータス設定を保存しました（デモ）" });
    }
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canEditScheduleForTeam(teamId) && !access.canManageTeamId(teamId))
    ) {
      return c.json({ success: false, error: "確認項目を変更する権限がありません" }, 403);
    }

    await db.update(teams)
      .set({ attendanceStatusConfig: JSON.stringify(statusConfig) })
      .where(eq(teams.id, teamId));

    return c.json({ success: true, message: "ステータス設定を保存しました" });
  } catch (err: unknown) {
    console.error("Failed to save status config:", err);
    return c.json({ success: false, error: err instanceof Error ? err.message : "ステータス設定の保存に失敗しました" }, 500);
  }
});

/**
 * 🏷️ メンバーサブラベル（班・役職等）保存API
 * POST /api/liff/attendance-matrix/sub-labels
 */
app.post("/attendance-matrix/sub-labels", async (c) => {
  await ensureMemberSubLabelsColumn(c.env.DB);
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json();
    const { teamId, memberSubLabels } = body;
    if (!teamId || !memberSubLabels) {
      return c.json({ success: false, error: "teamId and memberSubLabels are required" }, 400);
    }
    if (teamId === "demo-team") {
      return c.json({ success: true, isDemo: true, message: "サブラベルを保存しました（デモ）" });
    }
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canEditScheduleForTeam(teamId) && !access.canManageTeamId(teamId))
    ) {
      return c.json({ success: false, error: "当番班ラベルを変更する権限がありません" }, 403);
    }

    await db.update(teams)
      .set({ memberSubLabels: JSON.stringify(memberSubLabels) })
      .where(eq(teams.id, teamId));

    return c.json({ success: true, message: "サブラベルを保存しました" });
  } catch (err: unknown) {
    console.error("Failed to save member sub labels:", err);
    return c.json({ success: false, error: err instanceof Error ? err.message : "サブラベルの保存に失敗しました" }, 500);
  }
});

/**
 * 👥 メンバー出欠カテゴリ（母・父・スタッフ・自動判定・表示しない）一括保存API
 * POST /api/liff/attendance-matrix/member-categories
 */
app.post("/attendance-matrix/member-categories", async (c) => {
  await ensureAllSchemasOnce(c.env.DB);
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      teamId?: string;
      updates?: Record<string, string>;
    };
    const teamId = (body.teamId || "").trim();
    const rawUpdates = body.updates;
    if (
      !teamId ||
      !rawUpdates ||
      typeof rawUpdates !== "object" ||
      Array.isArray(rawUpdates)
    ) {
      return c.json(
        { success: false, error: "teamId と updates は必須です" },
        400
      );
    }
    const entries = Object.entries(rawUpdates)
      .map(([memberId, rawGroup]) => [memberId.trim(), rawGroup] as const)
      .filter(([memberId]) => Boolean(memberId))
      .slice(0, 300);

    if (entries.length === 0) {
      return c.json({
        success: true,
        updatedCount: 0,
        message: "変更はありませんでした",
      });
    }

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        updatedCount: entries.length,
        message: "出欠カテゴリ設定を保存しました（デモ）",
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canManageTeamId(teamId) && !access.canEditScheduleForTeam(teamId))
    ) {
      return c.json(
        { success: false, error: "出欠カテゴリを変更する権限がありません" },
        403
      );
    }

    const stmts = entries.map(([memberId, rawGroup]) => {
      const normalized = normalizeAttendanceGroupOverride(rawGroup);
      const storedGroup = toStoredAttendanceGroup(normalized);
      const nextIsAttendanceTarget = storedGroup !== "none";
      return db
        .update(teamMembers)
        .set({
          attendanceGroup: storedGroup,
          isAttendanceTarget: nextIsAttendanceTarget,
        })
        .where(
          and(eq(teamMembers.id, memberId), eq(teamMembers.teamId, teamId))
        );
    });

    for (let i = 0; i < stmts.length; i += 50) {
      const chunk = stmts.slice(i, i + 50);
      if (chunk.length === 1) {
        await chunk[0];
      } else if (chunk.length > 1) {
        await db.batch([chunk[0], ...chunk.slice(1)]);
      }
    }

    invalidateCallerTeamAccessBurstCache();
    return c.json({
      success: true,
      updatedCount: entries.length,
      message: "出欠カテゴリ設定を保存しました",
    });
  } catch (err: unknown) {
    console.error("Failed to save member attendance categories:", err);
    return c.json(
      {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : "出欠カテゴリ設定の保存に失敗しました",
      },
      500
    );
  }
});

/**
 * ⏰ チームの予定スケジューラー初期時間設定（午前・午後／季節・対象月別）取得・保存API
 * GET  /api/liff/schedule-default-times?teamId=xxx
 * POST /api/liff/schedule-default-times
 */
app.get("/schedule-default-times", async (c) => {
  await ensureScheduleDefaultTimesColumn(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        scheduleDefaultTimes: DEFAULT_TEAM_SCHEDULE_TIMES,
      });
    }

    const row = await db
      .select({ scheduleDefaultTimes: teams.scheduleDefaultTimes })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();

    return c.json({
      success: true,
      isDemo: false,
      scheduleDefaultTimes: normalizeTeamScheduleDefaultTimes(row?.scheduleDefaultTimes),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "初期時間設定の取得に失敗しました";
    return c.json({ success: false, error: msg }, 500);
  }
});

app.post("/schedule-default-times", async (c) => {
  await ensureScheduleDefaultTimesColumn(c.env.DB);
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      scheduleDefaultTimes?: unknown;
    };
    const teamId = body.teamId?.trim();
    if (!teamId) {
      return c.json({ success: false, error: "teamId is required" }, 400);
    }

    const normalized = normalizeTeamScheduleDefaultTimes(body.scheduleDefaultTimes);

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        scheduleDefaultTimes: normalized,
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canManageOpsForTeam(teamId) && !access.canManageTeamId(teamId))
    ) {
      return c.json(
        { success: false, error: "予定初期時間の設定を変更する権限がありません" },
        403
      );
    }

    await db
      .update(teams)
      .set({ scheduleDefaultTimes: JSON.stringify(normalized) })
      .where(eq(teams.id, teamId));

    return c.json({
      success: true,
      isDemo: false,
      scheduleDefaultTimes: normalized,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "初期時間設定の保存に失敗しました";
    return c.json({ success: false, error: msg }, 500);
  }
});

/**
 * 👨‍👦 ログイン中保護者の親子関係・お子様一覧取得API
 * GET /api/liff/my-family?teamId=xxx&userId=xxx&userName=xxx&parentId=xxx
 */
app.get("/my-family", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");
  const userId = c.req.query("userId");
  const userName = c.req.query("userName");
  const targetParentId = c.req.query("parentId");

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isParent: true,
        children: [
          {
            id: "demo-player-1",
            name: "山田 翔太",
            uniformNumber: "#10",
            memberType: "player",
            conditionStatus: "active" as PlayerConditionStatus,
          },
        ],
        allFamilyRelations: [
          { id: "demo-rel-1", parentId: "demo-parent-1", parentName: "山田 (保護者)", childId: "demo-player-1", childName: "山田 翔太", uniformNumber: "#10" }
        ],
        attendances: {},
      });
    }

    // 1. チーム全体の親子関係一覧 ＆ 在籍選手一覧 ＆ 休部/故障期間マップ ＆ ロール定義を並列取得
    const [
      allRelations,
      familyAllPlayers,
      familyConditionPeriodsMap,
      myFamilyTeamRow,
    ] = await Promise.all([
      db
        .select({
          id: parentChildRelations.id,
          parentId: parentChildRelations.parentId,
          parentName: teamMembers.name,
          childId: parentChildRelations.childId,
          childName: players.name,
          uniformNumber: players.uniformNumber,
          conditionStatus: players.conditionStatus,
        })
        .from(parentChildRelations)
        .leftJoin(teamMembers, eq(parentChildRelations.parentId, teamMembers.id))
        .leftJoin(players, eq(parentChildRelations.childId, players.id))
        .where(eq(parentChildRelations.teamId, teamId))
        .all(),
      db
        .select({
          id: players.id,
          name: players.name,
          uniformNumber: players.uniformNumber,
          conditionStatus: players.conditionStatus,
          isActive: players.isActive,
        })
        .from(players)
        .where(eq(players.teamId, teamId))
        .all(),
      loadTeamPlayerConditionPeriodsMap(c.env.DB, teamId),
      db
        .select({ rolePermissionsJson: teams.rolePermissionsJson })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
    ]);

    // 2. チームメンバーから保護者レコードを特定（account双方向連携 & 安全な名前照合）
    let authUserId: string | undefined;
    let authUserName: string | undefined;
    try {
      const auth = getAuth(c.env.DB, c.env);
      const session = await auth.api
        .getSession({ headers: c.req.raw.headers as unknown as Headers })
        .catch(() => null);
      authUserId = session?.user?.id;
      authUserName = session?.user?.name || undefined;
    } catch {}

    const familyCandidateIds = await expandCandidateUserIds(db, [userId, authUserId]);
    let member: typeof teamMembers.$inferSelect | null = null;
    const matchedFamilyMemberIds = new Set<string>();

    if (targetParentId && !targetParentId.startsWith("demo-")) {
      const targetRow = await db
        .select()
        .from(teamMembers)
        .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.id, targetParentId)))
        .get();
      if (targetRow) {
        member = targetRow;
        matchedFamilyMemberIds.add(targetRow.id);
      }
    }

    if (!member && familyCandidateIds.length > 0) {
      const rows = await db
        .select()
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.teamId, teamId),
            or(...familyCandidateIds.map((uid) => eq(teamMembers.userId, uid)))
          )
        )
        .all();
      const activeRows = rows.filter((r) => r.status === "active" || !r.status);
      for (const r of activeRows) {
        matchedFamilyMemberIds.add(r.id);
      }
      member =
        activeRows.find((r) => !r.id.startsWith("tm_")) ||
        activeRows[0] ||
        null;
    }

    if (!member && (userName || authUserName)) {
      const teamMemberList = await db
        .select()
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId))
        .all();
      const matchedByUserTable = await findAndAutoLinkMemberByUserTableName(
        db,
        teamMemberList,
        [userName, authUserName],
        userId
      );
      const matched =
        matchedByUserTable ||
        findMatchingAdultMemberByName(teamMemberList, [userName, authUserName], {
          allowAmbiguousFamilyParent: true,
        });
      if (matched) {
        member = matched;
        matchedFamilyMemberIds.add(matched.id);
      }
    }

    // 3. 親子関係から該当する保護者のお子様のみを抽出（重複排除 ＋ 未設定時の苗字一致補完）
    const familyTodayKey = getTodayJstDateKey();
    let childrenList: Array<{
      id: string;
      name: string;
      uniformNumber?: string;
      parentId?: string;
      parentName?: string;
      conditionStatus?: PlayerConditionStatus;
      conditionPeriods?: PlayerConditionPeriod[];
    }> = [];

    if (member) {
      const myRelations = allRelations.filter(
        (r) => (r.parentId === member!.id || matchedFamilyMemberIds.has(r.parentId)) && !!r.childId
      );
      const seen = new Set<string>();
      for (const rel of myRelations) {
        if (!seen.has(rel.childId)) {
          seen.add(rel.childId);
          const rawPeriods = familyConditionPeriodsMap.get(rel.childId) || [];
          const effectiveToday = resolveEffectivePlayerConditionOnDate({
            conditionPeriods: rawPeriods,
            fallbackStatus: rel.conditionStatus,
            dateKey: familyTodayKey,
            todayKey: familyTodayKey,
          });
          childrenList.push({
            id: rel.childId,
            name: rel.childName || "選手",
            uniformNumber: rel.uniformNumber ? (rel.uniformNumber.startsWith("#") ? rel.uniformNumber : `#${rel.uniformNumber}`) : undefined,
            parentId: member.id,
            parentName: member.name || undefined,
            conditionStatus: effectiveToday.status,
            conditionPeriods: maskConditionPeriodsForViewer(rawPeriods, false),
          });
        }
      }

      if (childrenList.length === 0) {
        const fallbackParentMap = buildParentToChildrenMap({
          players: familyAllPlayers,
          teamMembers: [member],
          relations: [],
        });
        const fallbackChildIds = fallbackParentMap.get(member.id) || [];
        for (const cid of fallbackChildIds) {
          const pRow = familyAllPlayers.find((fp) => fp.id === cid);
          if (!pRow || seen.has(cid)) continue;
          seen.add(cid);
          const rawPeriods = familyConditionPeriodsMap.get(cid) || [];
          const effectiveToday = resolveEffectivePlayerConditionOnDate({
            conditionPeriods: rawPeriods,
            fallbackStatus: pRow.conditionStatus,
            dateKey: familyTodayKey,
            todayKey: familyTodayKey,
          });
          childrenList.push({
            id: cid,
            name: pRow.name || "選手",
            uniformNumber: pRow.uniformNumber
              ? pRow.uniformNumber.startsWith("#")
                ? pRow.uniformNumber
                : `#${pRow.uniformNumber}`
              : undefined,
            parentId: member.id,
            parentName: member.name || undefined,
            conditionStatus: effectiveToday.status,
            conditionPeriods: maskConditionPeriodsForViewer(rawPeriods, false),
          });
        }
      }
    }

    // 4. 子供たちの既存出欠一覧を取得
    const childIds = childrenList.map((c) => c.id);
    const childAttMap: Record<string, Record<string, "present" | "absent" | "pending" | "late">> = {};
    const childGroupMap: Record<string, Record<string, string>> = {};

    if (childIds.length > 0) {
      const attList: Array<{
        eventId: string;
        playerId: string | null;
        status: string | null;
        selectedGroupId: string | null;
      }> = [];
      for (const batch of chunkArray(childIds, 80)) {
        const rows = await db
          .select({
            eventId: attendances.eventId,
            playerId: attendances.playerId,
            status: attendances.status,
            selectedGroupId: attendances.selectedGroupId,
          })
          .from(attendances)
          .where(inArray(attendances.playerId, batch))
          .all();
        attList.push(...rows);
      }

      for (const att of attList) {
        if (att.eventId && att.playerId && att.status) {
          if (!childAttMap[att.eventId]) {
            childAttMap[att.eventId] = {};
          }
          const mappedStatus: "present" | "absent" | "pending" | "late" =
            att.status === "present" ||
            att.status === "absent" ||
            att.status === "late"
              ? att.status
              : att.status === "duty" ||
                  att.status === "help" ||
                  att.status === "game"
                ? "present"
                : att.status === "setup" || att.status === "partial"
                  ? "late"
                  : "pending";
          childAttMap[att.eventId][att.playerId] = mappedStatus;

          if (att.selectedGroupId) {
            if (!childGroupMap[att.eventId]) {
              childGroupMap[att.eventId] = {};
            }
            childGroupMap[att.eventId][att.playerId] = att.selectedGroupId;
          }
        }
      }
    }

    // 6. 保護者本人の既存出欠一覧を取得
    const parentAttMap: Record<string, "present" | "absent" | "pending" | "late"> = {};
    const parentGroupMap: Record<string, string> = {};
    const parentCarMap: Record<string, boolean> = {};
    if (matchedFamilyMemberIds.size > 0 || familyCandidateIds.length > 0) {
      const parentConditions = [];
      for (const mid of matchedFamilyMemberIds) {
        parentConditions.push(eq(attendances.memberId, mid));
      }
      for (const uid of familyCandidateIds) {
        parentConditions.push(eq(attendances.userId, uid));
      }

      if (parentConditions.length > 0) {
        const parentAttList = await db
          .select({
            eventId: attendances.eventId,
            status: attendances.status,
            selectedGroupId: attendances.selectedGroupId,
            hasCar: attendances.hasCar,
          })
          .from(attendances)
          .where(or(...parentConditions))
          .all();

        for (const att of parentAttList) {
          if (att.eventId && att.status) {
            parentAttMap[att.eventId] =
              (att.status as "present" | "absent" | "pending" | "late") || "pending";
            if (att.selectedGroupId) {
              parentGroupMap[att.eventId] = att.selectedGroupId;
            }
            if (att.hasCar !== null && att.hasCar !== undefined) {
              parentCarMap[att.eventId] = Boolean(att.hasCar);
            }
          }
        }
      }
    }

    const myFamilyRoleDefs = parseTeamRoleDefinitions(
      myFamilyTeamRow?.rolePermissionsJson,
      null
    );
    const memberSubRoles = member ? parseMemberSubRoles(member.subRoles) : [];
    const memberAffiliation = member
      ? resolveAdultMemberGroupAffiliation({
          role: member.role,
          subRoles: memberSubRoles,
          memberType: member.memberType,
          name: member.name,
          hasKids: childrenList.length > 0,
          attendanceGroup: member.attendanceGroup,
          isAttendanceTarget: member.isAttendanceTarget,
          roleDefinitions: myFamilyRoleDefs,
        })
      : null;

    return c.json({
      success: true,
      isParent: true,
      memberId: member?.id || null,
      memberName: member?.name || null,
      memberRole: member?.role || null,
      memberSubRoles,
      memberType: member?.memberType || null,
      memberAttendanceGroup: member
        ? normalizeAttendanceGroupOverride(
            member.attendanceGroup,
            member.isAttendanceTarget
          )
        : "auto",
      memberGroupType: memberAffiliation?.primaryGroup || "parent",
      isAttendanceTarget: member
        ? isMemberAttendanceTarget(member) &&
          memberAffiliation?.resolvedAttendanceGroup !== "none"
        : true,
      children: childrenList,
      attendances: childAttMap,
      childGroupMap,
      parentAttendances: parentAttMap,
      parentGroupMap,
      parentCarMap,
    });
  } catch (error: unknown) {
    console.error("Failed to load my-family:", error);
    return c.json(
      {
        success: false,
        error: "家族情報の取得に失敗しました",
        isParent: true,
        children: [],
        attendances: {},
        parentAttendances: {},
        parentCarMap: {},
      },
      500
    );
  }
});

/**
 * 出欠回答送信API (保護者本人または選手個別の出欠を保存)
 */
app.post("/attendance", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json()) as {
      eventId?: string;
      userId?: string;
      memberId?: string;
      playerId?: string;
      status?: string;
      selectedGroupId?: string | null;
      hasCar?: boolean;
      carId?: string | null;
      comment?: string;
      userRole?: string;
    };
    const {
      eventId,
      userId,
      memberId,
      playerId,
      status,
      selectedGroupId,
      hasCar,
      carId,
      comment,
      userRole,
    } = body;

    if (!eventId || !status) {
      return c.json({ success: false, error: "eventId and status are required" }, 400);
    }

    if (eventId.startsWith("demo-")) {
      return c.json({ success: true, message: "出欠回答を記録しました（デモ）" });
    }

    const evRow = await db
      .select({ id: events.id, teamId: events.teamId })
      .from(events)
      .where(eq(events.id, eventId))
      .get();
    if (!evRow) {
      return c.json({ success: false, error: "指定された予定が見つかりません" }, 404);
    }

    const targetTeamId = evRow.teamId;
    if (targetTeamId === "demo-team") {
      return c.json({ success: true, message: "出欠回答を記録しました（デモ）" });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(targetTeamId) || !access.canMutateTeamData(targetTeamId)) {
      return c.json(
        { success: false, error: "このチームの出欠を回答・変更する権限がありません" },
        403
      );
    }

    const canManageOthers =
      access.canEditScheduleForTeam(targetTeamId) ||
      access.canManagePlayersForTeam(targetTeamId) ||
      access.canManageTeamId(targetTeamId);
    const candidateIds = access.candidateUserIds;
    const candidateIdSet = new Set(candidateIds);
    const grantMemberId = access.teamRoles.get(targetTeamId)?.memberId || null;

    let resolvedCarId: string | null | undefined = undefined;
    if (carId !== undefined) {
      if (carId && carId.trim()) {
        const validCar = await db
          .select({ id: memberCars.id })
          .from(memberCars)
          .where(
            and(
              eq(memberCars.id, carId.trim()),
              eq(memberCars.teamId, targetTeamId)
            )
          )
          .get();
        if (!validCar) {
          return c.json(
            { success: false, error: "指定された車両はこのチームに登録されていません" },
            400
          );
        }
        resolvedCarId = validCar.id;
      } else {
        resolvedCarId = null;
      }
    }

    const normalizedStatus = normalizeLiffAttendanceStatus(status);

    // 💡 外部キー整合性チェック (account連携済みの場合は正規 Better-Auth user.id を優先採用)
    let validUserId: string | null = null;
    if (candidateIds.length > 0) {
      const sortedIds = [
        ...candidateIds.filter((id) => !id.startsWith("U")),
        ...candidateIds.filter((id) => id.startsWith("U")),
      ];
      for (const uid of sortedIds) {
        try {
          const u = await db.select({ id: user.id }).from(user).where(eq(user.id, uid)).get();
          if (u) {
            validUserId = u.id;
            break;
          }
        } catch {}
      }
    }
    if (!validUserId && canManageOthers && userId) {
      try {
        const expandedIds = await expandCandidateUserIds(db, [userId]);
        for (const uid of expandedIds) {
          const u = await db.select({ id: user.id }).from(user).where(eq(user.id, uid)).get();
          if (u) {
            validUserId = u.id;
            break;
          }
        }
      } catch {}
    }

    // 👦 選手の出欠の場合 (playerId が指定されている場合)
    if (playerId) {
      const targetPlayer = await db
        .select({ id: players.id, userId: players.userId })
        .from(players)
        .where(and(eq(players.id, playerId), eq(players.teamId, targetTeamId)))
        .get();
      if (!targetPlayer) {
        return c.json(
          { success: false, error: "指定された選手がこのチームに見つかりません" },
          404
        );
      }

      if (!canManageOthers) {
        const isSelfPlayer = Boolean(
          targetPlayer.userId && candidateIdSet.has(targetPlayer.userId)
        );
        let isLinkedChild = false;
        if (!isSelfPlayer) {
          const myMemberIdSet = new Set<string>();
          if (grantMemberId) myMemberIdSet.add(grantMemberId);
          if (candidateIds.length > 0) {
            const myMembers = await db
              .select({ id: teamMembers.id })
              .from(teamMembers)
              .where(
                and(
                  eq(teamMembers.teamId, targetTeamId),
                  inArray(teamMembers.userId, candidateIds)
                )
              )
              .all();
            for (const m of myMembers) {
              myMemberIdSet.add(m.id);
            }
          }
          if (myMemberIdSet.size > 0) {
            const rel = await db
              .select({ id: parentChildRelations.id })
              .from(parentChildRelations)
              .where(
                and(
                  eq(parentChildRelations.teamId, targetTeamId),
                  eq(parentChildRelations.childId, playerId),
                  inArray(parentChildRelations.parentId, Array.from(myMemberIdSet))
                )
              )
              .get();
            isLinkedChild = Boolean(rel);
          }
        }
        if (!isSelfPlayer && !isLinkedChild) {
          return c.json(
            { success: false, error: "他家庭の選手の出欠を変更する権限がありません" },
            403
          );
        }
      }

      const existing = await db
        .select()
        .from(attendances)
        .where(and(eq(attendances.eventId, eventId), eq(attendances.playerId, playerId)))
        .get();

      const isAttending =
        normalizedStatus !== "absent" && normalizedStatus !== "pending";
      if (existing) {
        await db
          .update(attendances)
          .set({
            status: normalizedStatus,
            selectedGroupId: isAttending
              ? selectedGroupId || existing.selectedGroupId
              : null,
            carId: resolvedCarId !== undefined ? resolvedCarId : existing.carId,
            comment: comment !== undefined ? comment || existing.comment : existing.comment,
            updatedAt: new Date(),
          })
          .where(eq(attendances.id, existing.id));
      } else {
        await db.insert(attendances).values({
          id: `att_${crypto.randomUUID()}`,
          eventId,
          playerId,
          userId: validUserId,
          status: normalizedStatus,
          selectedGroupId: isAttending ? selectedGroupId || null : null,
          carId: resolvedCarId ?? null,
          roleInEvent: "player",
          comment: comment || null,
          updatedAt: new Date(),
        });
      }

      return c.json({ success: true, message: "お子様の出欠回答を保存しました" });
    }

    // 👨 保護者・メンバー本人の出欠の場合（イベントの所属チーム内で正確に特定）
    let effectiveMemberId: string | null = memberId ? memberId.trim() : null;
    let resolvedMemberType: string | null = null;
    let resolvedMemberRole: string | null = null;
    let resolvedMemberSubRoles: string | null = null;
    let resolvedMemberName: string | null = null;
    let resolvedMemberAttendanceGroup: string | null = null;
    let resolvedMemberIsAttendanceTarget: boolean | null = null;
    if (effectiveMemberId) {
      const verifiedMember = await db
        .select({
          id: teamMembers.id,
          userId: teamMembers.userId,
          name: teamMembers.name,
          role: teamMembers.role,
          subRoles: teamMembers.subRoles,
          memberType: teamMembers.memberType,
          attendanceGroup: teamMembers.attendanceGroup,
          isAttendanceTarget: teamMembers.isAttendanceTarget,
        })
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.teamId, targetTeamId),
            eq(teamMembers.id, effectiveMemberId)
          )
        )
        .get();
      if (!verifiedMember) {
        return c.json(
          { success: false, error: "指定されたメンバーがこのチームに見つかりません" },
          404
        );
      }
      if (!canManageOthers) {
        const isSelfMember =
          verifiedMember.id === grantMemberId ||
          Boolean(verifiedMember.userId && candidateIdSet.has(verifiedMember.userId));
        if (!isSelfMember) {
          return c.json(
            { success: false, error: "他メンバーの出欠を変更する権限がありません" },
            403
          );
        }
      }
      resolvedMemberType = verifiedMember.memberType || null;
      resolvedMemberRole = verifiedMember.role || null;
      resolvedMemberSubRoles = verifiedMember.subRoles || null;
      resolvedMemberName = verifiedMember.name || null;
      resolvedMemberAttendanceGroup = verifiedMember.attendanceGroup || null;
      resolvedMemberIsAttendanceTarget =
        typeof verifiedMember.isAttendanceTarget === "boolean"
          ? verifiedMember.isAttendanceTarget
          : null;
      if (!validUserId && verifiedMember.userId) {
        const u = await db
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, verifiedMember.userId))
          .get();
        if (u) validUserId = u.id;
      }
    }

    if (!effectiveMemberId && candidateIds.length > 0) {
      const tmRows = await db
        .select({
          id: teamMembers.id,
          userId: teamMembers.userId,
          name: teamMembers.name,
          role: teamMembers.role,
          subRoles: teamMembers.subRoles,
          memberType: teamMembers.memberType,
          attendanceGroup: teamMembers.attendanceGroup,
          isAttendanceTarget: teamMembers.isAttendanceTarget,
        })
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.teamId, targetTeamId),
            inArray(teamMembers.userId, candidateIds)
          )
        )
        .all();
      const canonicalTm = tmRows.find((r) => !r.id.startsWith("tm_")) || tmRows[0];
      if (canonicalTm) {
        effectiveMemberId = canonicalTm.id;
        resolvedMemberType = canonicalTm.memberType || null;
        resolvedMemberRole = canonicalTm.role || null;
        resolvedMemberSubRoles = canonicalTm.subRoles || null;
        resolvedMemberName = canonicalTm.name || null;
        resolvedMemberAttendanceGroup = canonicalTm.attendanceGroup || null;
        resolvedMemberIsAttendanceTarget =
          typeof canonicalTm.isAttendanceTarget === "boolean"
            ? canonicalTm.isAttendanceTarget
            : null;
        if (!validUserId && canonicalTm.userId) {
          const u = await db
            .select({ id: user.id })
            .from(user)
            .where(eq(user.id, canonicalTm.userId))
            .get();
          if (u) validUserId = u.id;
        }
      }
    }

    if (!effectiveMemberId && grantMemberId) {
      effectiveMemberId = grantMemberId;
    }

    if (!effectiveMemberId && !validUserId) {
      return c.json(
        { success: false, error: "出欠対象のメンバーを特定できませんでした" },
        403
      );
    }

    const resolvedRoleInEvent =
      resolveAdultMemberGroupAffiliation({
        role: resolvedMemberRole || userRole,
        subRoles: resolvedMemberSubRoles,
        memberType: resolvedMemberType,
        name: resolvedMemberName,
        hasKids: false,
        attendanceGroup: resolvedMemberAttendanceGroup,
        isAttendanceTarget: resolvedMemberIsAttendanceTarget,
      }).primaryGroup === "staff"
        ? "staff"
        : "parent";

    const conditions = [];
    if (effectiveMemberId) conditions.push(eq(attendances.memberId, effectiveMemberId));
    if (validUserId) conditions.push(eq(attendances.userId, validUserId));

    let existing = null;
    if (conditions.length > 0) {
      existing = await db
        .select()
        .from(attendances)
        .where(and(eq(attendances.eventId, eventId), or(...conditions)))
        .get();
    }

    const isAttending =
      normalizedStatus !== "absent" && normalizedStatus !== "pending";
    if (existing) {
      await db
        .update(attendances)
        .set({
          status: normalizedStatus,
          selectedGroupId: isAttending
            ? selectedGroupId || existing.selectedGroupId
            : null,
          userId: validUserId || existing.userId || null,
          memberId: effectiveMemberId || existing.memberId,
          hasCar: hasCar !== undefined ? hasCar : existing.hasCar,
          carId: resolvedCarId !== undefined ? resolvedCarId : existing.carId,
          roleInEvent: existing.roleInEvent || resolvedRoleInEvent,
          comment: comment !== undefined ? comment || existing.comment : existing.comment,
          updatedAt: new Date(),
        })
        .where(eq(attendances.id, existing.id));
    } else {
      await db.insert(attendances).values({
        id: `att_${crypto.randomUUID()}`,
        eventId,
        userId: validUserId,
        memberId: effectiveMemberId || null,
        status: normalizedStatus,
        selectedGroupId: isAttending ? selectedGroupId || null : null,
        hasCar: !!hasCar,
        carId: resolvedCarId ?? null,
        roleInEvent: resolvedRoleInEvent,
        comment: comment || null,
        updatedAt: new Date(),
      });
    }

    return c.json({ success: true, message: "出欠回答を保存しました" });
  } catch (error: unknown) {
    console.error("Failed to save attendance:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "出欠回答の保存に失敗しました",
      },
      500
    );
  }
});

/**
 * 配車表取得API (実イベント配車またはデモ配車)
 */
app.get("/carpool", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");
  const eventId = c.req.query("eventId");

  const DEMO_CARPOOL = {
    eventId: "demo-event-carpool",
    eventTitle: "秋季大会 2回戦 vs レッドソックス",
    date: "2026年8月30日(日)",
    gatherTime: "07:45 集合 / 08:00 出発",
    gatherLocation: "桜本小学校 正門前",
    destination: "多摩川緑地野球場 第1駐車場",
    costShare: "1家族あたり 約 600 円 (高速・ガソリン代割り勘)",
    notes: "※道具車はボールケース・テント・救急箱を積載します。\n※各自水筒と氷の準備をお願いします。",
    hasSavedRouteConfig: true,
    routeConfig: {
      ...createEmptyCarpoolRouteConfig(),
      departureLocation: "桜本小学校 正門前",
      gatherTimeText: "07:45 集合 / 08:00 出発",
    },
    availableEvents: [
      {
        eventId: "demo-event-carpool",
        title: "秋季大会 2回戦 vs レッドソックス",
        dateLabel: "8/30(日)",
        carCount: 3,
      },
    ],
    cars: [
      {
        carpoolId: "demo-cp-1",
        carNumber: 1,
        driverName: "鈴木 パパ",
        carModel: "セレナ (白)",
        plate: "・12-34",
        capacity: 6,
        passengers: [
          { name: "鈴木 翔太 (選手)", type: "player" },
          { name: "佐藤 蓮 (選手)", type: "player" },
          { name: "高橋 陸 (選手)", type: "player" },
          { name: "田中 健太 (選手)", type: "player" },
          { name: "佐藤 ママ (保護者)", type: "adult" },
        ],
        hasReturnDiff: true,
        returnPassengers: [
          { name: "鈴木 翔太 (選手)", type: "player" },
          { name: "佐藤 蓮 (選手)", type: "player" },
          { name: "高橋 陸 (選手)", type: "player" },
          { name: "佐藤 ママ (保護者)", type: "adult" },
        ],
        equipments: [
          {
            eventEquipmentId: "custom_eq_demo_1",
            equipmentId: "custom_eq_demo_1",
            name: "氷・クーラーボックス",
            quantity: 1,
            isHeavy: false,
            status: "pending" as const,
            isCustom: true,
          },
        ],
      },
      {
        carpoolId: "demo-cp-2",
        carNumber: 2,
        driverName: "田中 パパ (コーチ)",
        carModel: "アルファード (黒)",
        plate: "・・88",
        capacity: 5,
        passengers: [
          { name: "田中 颯太 (選手)", type: "player" },
          { name: "伊藤 悠斗 (選手)", type: "player" },
          { name: "渡辺 陽向 (選手)", type: "player" },
          { name: "渡辺 パパ (コーチ)", type: "adult" },
        ],
        hasReturnDiff: true,
        returnPassengers: [
          { name: "田中 颯太 (選手)", type: "player" },
          { name: "田中 健太 (選手)", type: "player" },
          { name: "伊藤 悠斗 (選手)", type: "player" },
          { name: "渡辺 陽向 (選手)", type: "player" },
          { name: "渡辺 パパ (コーチ)", type: "adult" },
        ],
        equipments: [],
      },
      {
        carpoolId: "demo-cp-3",
        carNumber: 3,
        driverName: "山下 監督",
        carModel: "ハイエース (道具車)",
        plate: "・56-78",
        capacity: 3,
        isCargo: true,
        passengers: [
          { name: "中村 湊 (選手)", type: "player" },
          { name: "小林 樹 (選手)", type: "player" },
        ],
        hasReturnDiff: false,
        returnPassengers: [
          { name: "中村 湊 (選手)", type: "player" },
          { name: "小林 樹 (選手)", type: "player" },
        ],
        equipments: [
          {
            eventEquipmentId: "demo-eq-ev-1",
            equipmentId: "demo-eq-1",
            name: "ワンタッチテント (大)",
            quantity: 2,
            isHeavy: true,
            status: "loaded" as const,
            isCustom: false,
          },
          {
            eventEquipmentId: "demo-eq-ev-2",
            equipmentId: "demo-eq-2",
            name: "試合球・キャッチャー防具一式",
            quantity: 1,
            isHeavy: true,
            status: "loaded" as const,
            isCustom: false,
          },
          {
            eventEquipmentId: "demo-eq-ev-3",
            equipmentId: "demo-eq-3",
            name: "救急バッグ・アイシング氷嚢",
            quantity: 1,
            isHeavy: false,
            status: "pending" as const,
            isCustom: false,
          },
        ],
      },
    ],
  };

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        carpool: DEMO_CARPOOL,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);

    // チーム内のイベント一覧と各イベントの配車台数を並列取得し、当日〜直近予定の配車イベントを最優先で選択
    const teamEvents = await db
      .select()
      .from(events)
      .where(eq(events.teamId, teamId))
      .orderBy(desc(events.startAt))
      .all();

    if (teamEvents.length === 0) {
      return c.json({
        success: true,
        isDemo: false,
        carpool: null,
      });
    }

    const allEventIds = teamEvents.map((ev) => ev.id);
    const carpoolCountRows: Array<{ eventId: string; count: number }> = [];
    for (const batch of chunkArray(allEventIds, 80)) {
      const rows = await db
        .select({
          eventId: eventCarpools.eventId,
          count: sql<number>`count(*)`,
        })
        .from(eventCarpools)
        .where(inArray(eventCarpools.eventId, batch))
        .groupBy(eventCarpools.eventId)
        .all();
      carpoolCountRows.push(...rows);
    }

    const carCountByEventId = new Map<string, number>();
    for (const row of carpoolCountRows) {
      carCountByEventId.set(row.eventId, Number(row.count) || 0);
    }

    const availableEvents = teamEvents
      .filter((ev) => (carCountByEventId.get(ev.id) || 0) > 0)
      .slice(0, 12)
      .map((ev) => ({
        eventId: ev.id,
        title: ev.title,
        dateLabel: formatCarpoolJstDateAndTime(ev.startAt).shortDateLabel,
        carCount: carCountByEventId.get(ev.id) || 0,
      }));

    let targetEvent: (typeof teamEvents)[number] | null = null;
    if (eventId) {
      targetEvent = teamEvents.find((ev) => ev.id === eventId) || null;
    } else {
      // 当日朝0:00(JST)以降の「配車ありイベント（近い順）」 -> 「当日以降の予定（近い順）」 -> 「直近過去の配車ありイベント」 -> 「最新イベント」
      const jstNow = new Date(Date.now() + 9 * 3600_000);
      const jstTodayStartMs =
        Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate()) -
        9 * 3600_000;

      const upcomingEventsAsc = teamEvents
        .filter((ev) => new Date(ev.startAt).getTime() >= jstTodayStartMs)
        .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());

      const upcomingWithCars = upcomingEventsAsc.find(
        (ev) => (carCountByEventId.get(ev.id) || 0) > 0
      );
      const pastWithCars = teamEvents.find(
        (ev) => (carCountByEventId.get(ev.id) || 0) > 0
      );

      targetEvent =
        upcomingWithCars ||
        upcomingEventsAsc[0] ||
        pastWithCars ||
        teamEvents[0] ||
        null;
    }

    if (!targetEvent) {
      return c.json({
        success: true,
        isDemo: false,
        carpool: null,
      });
    }

    // 配車枠・チーム基本情報・ルート設定・同日試合を並列取得
    const targetEventDateKey = toEventJstDateKey(targetEvent.startAt);
    const [carpoolsList, teamRow, settingsRow, sameDayMatches] = await Promise.all([
      db
        .select({
          id: eventCarpools.id,
          driverId: eventCarpools.driverId,
          driverName: teamMembers.name,
          capacity: eventCarpools.capacity,
          carType: eventCarpools.carType,
          returnRidersJson: eventCarpools.returnRidersJson,
          customEquipmentsJson: eventCarpools.customEquipmentsJson,
          carName: memberCars.name,
          carColor: memberCars.color,
          numberPlate: memberCars.numberPlate,
        })
        .from(eventCarpools)
        .leftJoin(teamMembers, eq(eventCarpools.driverId, teamMembers.id))
        .leftJoin(memberCars, eq(eventCarpools.carId, memberCars.id))
        .where(eq(eventCarpools.eventId, targetEvent.id))
        .all(),
      db
        .select({ homeGround: teams.homeGround })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select({ routeConfigJson: eventCarpoolSettings.routeConfigJson })
        .from(eventCarpoolSettings)
        .where(eq(eventCarpoolSettings.eventId, targetEvent.id))
        .get()
        .catch(() => null),
      targetEventDateKey
        ? db
            .select({ matchDayOps: matches.matchDayOps })
            .from(matches)
            .where(and(eq(matches.teamId, teamId), eq(matches.date, targetEventDateKey)))
            .all()
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const parsedRoute = parseCarpoolRouteConfig(settingsRow?.routeConfigJson);
    const jstParts = formatCarpoolJstDateAndTime(targetEvent.startAt);
    let matchOpsGatherPlace = "";
    for (const sm of sameDayMatches) {
      const ops = parseMatchDayOpsJson(sm.matchDayOps);
      const gp = ops?.gatherPlace?.trim();
      if (gp) {
        matchOpsGatherPlace = gp;
        break;
      }
    }
    const resolvedGatherLocation = resolveEffectiveDepartureLocation({
      parsedConfig: parsedRoute.config,
      isExplicit: parsedRoute.isExplicit,
      matchOpsGatherPlace,
      teamHomeGround: teamRow?.homeGround,
    });
    const resolvedGatherTime =
      parsedRoute.config.gatherTimeText || jstParts.defaultGatherTimeLabel;
    const resolvedDestination = (targetEvent.location || "").trim();

    if (carpoolsList.length === 0) {
      return c.json({
        success: true,
        isDemo: false,
        carpool: {
          eventId: targetEvent.id,
          eventTitle: targetEvent.title,
          date: jstParts.dateLabel,
          gatherTime: resolvedGatherTime,
          gatherLocation: resolvedGatherLocation,
          destination: resolvedDestination,
          costShare: "配車割り当て調整中",
          notes: targetEvent.description || "",
          hasSavedRouteConfig: parsedRoute.isExplicit,
          routeConfig: parsedRoute.config,
          availableEvents,
          cars: [],
        },
      });
    }

    // ⚡ 全車両の乗車メンバー・帰り便名簿・積載道具を並列取得（N+1クエリを排除）
    const carpoolIds = carpoolsList.map((car) => car.id);
    const hasAnyReturnOverride = carpoolsList.some((car) =>
      Boolean(car.returnRidersJson && car.returnRidersJson.trim())
    );
    const [allRiders, teamEqRows, eventEqRows, playerNameRows, memberNameRows] =
      await Promise.all([
        (async () => {
          const out: Array<{
            carpoolId: string;
            riderPlayerName: string | null;
            riderMemberName: string | null;
            riderMemberType: string | null;
          }> = [];
          for (const batch of chunkArray(carpoolIds, 80)) {
            const rows = await db
              .select({
                carpoolId: eventCarpoolRiders.carpoolId,
                riderPlayerName: players.name,
                riderMemberName: teamMembers.name,
                riderMemberType: teamMembers.memberType,
              })
              .from(eventCarpoolRiders)
              .leftJoin(players, eq(eventCarpoolRiders.playerId, players.id))
              .leftJoin(teamMembers, eq(eventCarpoolRiders.memberId, teamMembers.id))
              .where(inArray(eventCarpoolRiders.carpoolId, batch))
              .all();
            out.push(...rows);
          }
          return out;
        })(),
        db
          .select({
            id: teamEquipments.id,
            name: teamEquipments.name,
            quantity: teamEquipments.quantity,
            isHeavy: teamEquipments.isHeavy,
          })
          .from(teamEquipments)
          .where(eq(teamEquipments.teamId, teamId))
          .all()
          .catch(() => []),
        db
          .select({
            id: eventEquipments.id,
            equipmentId: eventEquipments.equipmentId,
            carpoolId: eventEquipments.carpoolId,
            status: eventEquipments.status,
          })
          .from(eventEquipments)
          .where(eq(eventEquipments.eventId, targetEvent.id))
          .all()
          .catch(() => []),
        hasAnyReturnOverride
          ? db
              .select({ id: players.id, name: players.name })
              .from(players)
              .where(eq(players.teamId, teamId))
              .all()
              .catch(() => [])
          : Promise.resolve([]),
        hasAnyReturnOverride
          ? db
              .select({
                id: teamMembers.id,
                name: teamMembers.name,
                memberType: teamMembers.memberType,
              })
              .from(teamMembers)
              .where(eq(teamMembers.teamId, teamId))
              .all()
              .catch(() => [])
          : Promise.resolve([]),
      ]);

    const playerNameById = new Map<string, string>();
    for (const pr of playerNameRows) {
      playerNameById.set(pr.id, pr.name || "選手");
    }
    const memberById = new Map<string, { name: string; memberType: string | null }>();
    for (const mr of memberNameRows) {
      memberById.set(mr.id, {
        name: mr.name || "メンバー",
        memberType: mr.memberType || null,
      });
    }

    const teamEqById = new Map<
      string,
      { name: string; quantity: number; isHeavy: boolean }
    >();
    for (const eqRow of teamEqRows) {
      teamEqById.set(eqRow.id, {
        name: eqRow.name,
        quantity: eqRow.quantity ?? 1,
        isHeavy: Boolean(eqRow.isHeavy),
      });
    }

    const equipmentsByCarpoolId = new Map<
      string,
      Array<{
        eventEquipmentId: string;
        equipmentId: string;
        name: string;
        quantity: number;
        isHeavy: boolean;
        status: "pending" | "loaded" | "returned";
        isCustom: boolean;
      }>
    >();
    for (const evEq of eventEqRows) {
      if (!evEq.carpoolId || !evEq.equipmentId) continue;
      const master = teamEqById.get(evEq.equipmentId);
      if (!master) continue;
      const normStatus: "pending" | "loaded" | "returned" =
        evEq.status === "loaded" || evEq.status === "returned"
          ? evEq.status
          : "pending";
      let list = equipmentsByCarpoolId.get(evEq.carpoolId);
      if (!list) {
        list = [];
        equipmentsByCarpoolId.set(evEq.carpoolId, list);
      }
      list.push({
        eventEquipmentId: evEq.id,
        equipmentId: evEq.equipmentId,
        name: master.name,
        quantity: master.quantity,
        isHeavy: master.isHeavy,
        status: normStatus,
        isCustom: false,
      });
    }

    const ridersByCarpoolId = new Map<string, typeof allRiders>();
    for (const r of allRiders) {
      if (!r.carpoolId) continue;
      let list = ridersByCarpoolId.get(r.carpoolId);
      if (!list) {
        list = [];
        ridersByCarpoolId.set(r.carpoolId, list);
      }
      list.push(r);
    }

    const carsWithPassengers = carpoolsList.map((car, index) => {
      const riders = ridersByCarpoolId.get(car.id) || [];
      const passengers = riders.map((r) => {
        if (r.riderPlayerName) {
          return { name: `${r.riderPlayerName} (選手)`, type: "player" as const };
        }
        return {
          name: `${r.riderMemberName || "メンバー"} (${r.riderMemberType === "staff" ? "指導者" : "保護者"})`,
          type: "adult" as const,
        };
      });

      let hasReturnDiff = false;
      let returnPassengers = passengers;
      if (car.returnRidersJson && car.returnRidersJson.trim()) {
        try {
          const parsedRaw = JSON.parse(car.returnRidersJson) as unknown;
          if (Array.isArray(parsedRaw)) {
            hasReturnDiff = true;
            returnPassengers = parsedRaw
              .filter(
                (item): item is { type?: unknown; id?: unknown; name?: unknown } =>
                  Boolean(item && typeof item === "object")
              )
              .map((item) => {
                const rid = typeof item.id === "string" ? item.id.trim() : "";
                const rType = item.type === "adult" ? "adult" : "player";
                if (rType === "player") {
                  const pName =
                    playerNameById.get(rid) ||
                    (typeof item.name === "string" && item.name.trim()
                      ? item.name.trim()
                      : "選手");
                  return {
                    name: pName.includes("(") ? pName : `${pName} (選手)`,
                    type: "player" as const,
                  };
                }
                const mInfo = memberById.get(rid);
                const mName =
                  mInfo?.name ||
                  (typeof item.name === "string" && item.name.trim()
                    ? item.name.trim()
                    : "メンバー");
                const roleSuffix = mInfo?.memberType === "staff" ? "指導者" : "保護者";
                return {
                  name: mName.includes("(") ? mName : `${mName} (${roleSuffix})`,
                  type: "adult" as const,
                };
              });
          }
        } catch {
          hasReturnDiff = false;
          returnPassengers = passengers;
        }
      }

      const masterEquipments = equipmentsByCarpoolId.get(car.id) || [];
      const customEquipments = parseCustomCarpoolEquipmentsJson(
        car.customEquipmentsJson
      ).map((item) => ({
        eventEquipmentId: item.id,
        equipmentId: item.id,
        name: item.name,
        quantity: item.quantity,
        isHeavy: false,
        status: item.status,
        isCustom: true,
      }));

      return {
        carpoolId: car.id,
        carNumber: index + 1,
        driverName: car.driverName || "ドライバー",
        carModel: car.carName ? `${car.carName}${car.carColor ? ` (${car.carColor})` : ""}` : "登録車",
        plate: car.numberPlate || "未登録",
        capacity: car.capacity ?? 4,
        isCargo: car.carType === "cargo",
        isBus: car.carType === "bus",
        passengers,
        hasReturnDiff,
        returnPassengers,
        equipments: [...masterEquipments, ...customEquipments],
      };
    });

    return c.json({
      success: true,
      isDemo: false,
      carpool: {
        eventId: targetEvent.id,
        eventTitle: targetEvent.title,
        date: jstParts.dateLabel,
        gatherTime: resolvedGatherTime,
        gatherLocation: resolvedGatherLocation,
        destination: resolvedDestination,
        costShare: "1家族あたり実費割り勘",
        notes: targetEvent.description || "",
        hasSavedRouteConfig: parsedRoute.isExplicit,
        routeConfig: parsedRoute.config,
        availableEvents,
        cars: carsWithPassengers,
      },
    });
  } catch (error: unknown) {
    console.error("Failed to load liff carpool:", error);
    return c.json({ success: false, error: "配車データの取得に失敗しました", carpool: null }, 500);
  }
});

/**
 * 🧢 試合詳細ページ用：当日運営スタッフ候補・ログイン保護者本人照合・同日スケジュール/配車サマリー一括取得API
 * - N+1ゼロ（Promise.all 並列取得 ＋ 配車乗車メンバーの inArray 一括取得）
 * - 書き込みDDLロックゼロ（Isolateキャッシュ済みスキーマ検証のみ）
 */
app.get("/match-ops-context", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");
  const matchDate = c.req.query("matchDate") || "";
  const linkedEventId = c.req.query("linkedEventId") || "";
  const rawUserId = c.req.query("userId") || "";
  const rawUserName = c.req.query("userName") || "";

  const extractDateKey = (raw: string): string => {
    const m = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (!m) return "";
    return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  };

  const toJstDateKey = (val: Date | number | string | null | undefined): string => {
    if (!val) return "";
    const ms = val instanceof Date ? val.getTime() : typeof val === "number" ? val : new Date(val).getTime();
    if (!Number.isFinite(ms)) return "";
    const jst = new Date(ms + 9 * 3600 * 1000);
    return jst.toISOString().slice(0, 10);
  };

  const toJstTimeText = (val: Date | number | string | null | undefined): string | null => {
    if (!val) return null;
    const ms = val instanceof Date ? val.getTime() : typeof val === "number" ? val : new Date(val).getTime();
    if (!Number.isFinite(ms)) return null;
    const jst = new Date(ms + 9 * 3600 * 1000);
    const hh = String(jst.getUTCHours()).padStart(2, "0");
    const mi = String(jst.getUTCMinutes()).padStart(2, "0");
    if (hh === "00" && mi === "00") return null;
    return `${hh}:${mi}`;
  };

  // デモモード
  if (!teamId || teamId === "demo-team") {
    const demoAdultMembers: LiffAdultMemberOption[] = [
      { id: "demo-m-1", name: "山下 監督", memberType: "staff", role: "coach", isFatherOrStaff: true },
      { id: "demo-m-2", name: "田中 パパ", memberType: "staff", role: "coach", isFatherOrStaff: true },
      { id: "demo-m-3", name: "渡辺 パパ", memberType: "staff", role: "coach", isFatherOrStaff: true },
      { id: "demo-m-4", name: "鈴木 パパ", memberType: "guardian", role: "member", isFatherOrStaff: true },
      { id: "demo-m-5", name: "小西 父", memberType: "guardian", role: "member", isFatherOrStaff: true },
      { id: "demo-m-6", name: "中島 父", memberType: "guardian", role: "member", isFatherOrStaff: true },
      { id: "demo-m-7", name: "高橋 父", memberType: "guardian", role: "member", isFatherOrStaff: true },
      { id: "demo-m-8", name: "山本 父", memberType: "guardian", role: "member", isFatherOrStaff: true },
      { id: "demo-m-9", name: "佐藤 ママ", memberType: "guardian", role: "member", isFatherOrStaff: false },
      { id: "demo-m-10", name: "山田 母", memberType: "guardian", role: "member", isFatherOrStaff: false },
      { id: "demo-m-11", name: "鈴木 ママ", memberType: "guardian", role: "member", isFatherOrStaff: false },
    ];

    const targetDateKey = extractDateKey(matchDate);
    const isDemoScheduledMatch = !targetDateKey || targetDateKey === "2026-11-08";

    const demoScheduleSync: LiffMatchScheduleSyncInfo | null = isDemoScheduledMatch
      ? DEMO_SCHEDULED_MATCH_CARPOOL_SYNC
      : null;

    const demoDisplayName =
      rawUserName && !IGNORED_GENERIC_USER_NAMES.has(rawUserName.trim())
        ? rawUserName.trim()
        : "鈴木 パパ";

    const demoPayload: LiffMatchOpsContextResponse = {
      success: true,
      isDemo: true,
      adultMembers: demoAdultMembers,
      myIdentity: {
        memberId: "demo-m-4",
        memberName: demoDisplayName,
        displayName: demoDisplayName,
        childNames: ["鈴木 蓮"],
      },
      scheduleSync: demoScheduleSync,
    };
    return c.json(demoPayload);
  }

  try {
    await ensureEventColumns(c.env.DB);
    const targetDateKey = extractDateKey(matchDate);

    const [allMembers, familyRows, teamEvents, authSession, opsTeamRow] = await Promise.all([
      db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)).all(),
      db
        .select({
          parentId: parentChildRelations.parentId,
          playerId: players.id,
          playerName: players.name,
        })
        .from(parentChildRelations)
        .innerJoin(players, eq(parentChildRelations.childId, players.id))
        .where(eq(parentChildRelations.teamId, teamId))
        .all()
        .catch(() => [] as Array<{ parentId: string; playerId: string; playerName: string }>),
      linkedEventId || targetDateKey
        ? db
            .select()
            .from(events)
            .where(eq(events.teamId, teamId))
            .orderBy(desc(events.startAt))
            .all()
        : Promise.resolve([]),
      getAuth(c.env.DB, c.env)
        .api.getSession({ headers: c.req.raw.headers })
        .catch(() => null),
      db
        .select({ rolePermissionsJson: teams.rolePermissionsJson })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
    ]);

    const opsRoleDefinitions = parseTeamRoleDefinitions(
      opsTeamRow?.rolePermissionsJson,
      null
    );
    const hasKidsMemberIds = new Set(familyRows.map((r) => r.parentId));

    // 1. 大人メンバー一覧（保護者・指導者・スタッフ）を重複排除・ソートして整形
    const activeAdultsRaw = allMembers.filter(
      (m) =>
        m.memberType !== "player" &&
        (m.status === "active" || !m.status) &&
        Boolean(m.name && m.name.trim())
    );

    const dedupByNormName = new Map<string, (typeof activeAdultsRaw)[number]>();
    for (const m of activeAdultsRaw) {
      const key = normalizeMemberName(m.name || "");
      if (!key) continue;
      const existing = dedupByNormName.get(key);
      if (!existing) {
        dedupByNormName.set(key, m);
      } else {
        const existingScore = (existing.id.startsWith("tm_") ? 0 : 2) + (existing.userId ? 1 : 0);
        const nextScore = (m.id.startsWith("tm_") ? 0 : 2) + (m.userId ? 1 : 0);
        if (nextScore > existingScore) {
          dedupByNormName.set(key, m);
        }
      }
    }

    const adultMembers: LiffAdultMemberOption[] = Array.from(dedupByNormName.values())
      .map((m) => {
        const rawName = (m.name || "").trim();
        const mType = m.memberType || "guardian";
        const mRole = m.role || "member";
        const affiliation = resolveAdultMemberGroupAffiliation({
          role: mRole,
          subRoles: m.subRoles,
          memberType: mType,
          name: rawName,
          hasKids: hasKidsMemberIds.has(m.id),
          roleDefinitions: opsRoleDefinitions,
        });
        const isFatherOrStaff =
          affiliation.includeInStaff ||
          (affiliation.includeInParent && !affiliation.isMother) ||
          (!affiliation.hasAdminRole && hasFatherRoleTag(rawName));
        return {
          id: m.id,
          name: rawName,
          memberType: mType,
          role: mRole,
          isFatherOrStaff,
        };
      })
      .sort((a, b) => {
        if (a.isFatherOrStaff !== b.isFatherOrStaff) {
          return a.isFatherOrStaff ? -1 : 1;
        }
        return a.name.localeCompare(b.name, "ja");
      });

    // 2. ログイン中の保護者・指導者アイデンティティ解決
    const sessionUser = authSession?.user as AuthUser | undefined;
    const expandedIds = await expandCandidateUserIds(db, [rawUserId, sessionUser?.id]);
    const candidateIdSet = new Set<string>(expandedIds);

    let matchedMember =
      activeAdultsRaw.find((m) => Boolean(m.userId && candidateIdSet.has(m.userId))) || null;

    if (!matchedMember) {
      matchedMember = await findAndAutoLinkMemberByUserTableName(
        db,
        activeAdultsRaw,
        [rawUserName, sessionUser?.name],
        rawUserId
      );
    }

    if (!matchedMember) {
      matchedMember = findMatchingAdultMemberByName(
        activeAdultsRaw,
        [rawUserName, sessionUser?.name],
        { allowAmbiguousFamilyParent: true }
      );
    }

    if (matchedMember?.userId) {
      candidateIdSet.add(matchedMember.userId);
    }
    if (matchedMember?.id) {
      candidateIdSet.add(matchedMember.id);
    }

    const childNamesSet = new Set<string>();
    for (const rel of familyRows) {
      if (rel.parentId && candidateIdSet.has(rel.parentId) && rel.playerName) {
        childNamesSet.add(rel.playerName);
      }
    }

    const cleanDisplayName =
      rawUserName && !IGNORED_GENERIC_USER_NAMES.has(rawUserName.trim())
        ? rawUserName.trim()
        : sessionUser?.name && !IGNORED_GENERIC_USER_NAMES.has(sessionUser.name.trim())
          ? sessionUser.name.trim()
          : null;

    const myIdentity: LiffMyMatchIdentity = {
      memberId: matchedMember?.id || null,
      memberName: matchedMember?.name?.trim() || null,
      displayName: cleanDisplayName,
      childNames: Array.from(childNamesSet),
    };

    // 3. 同日のスケジュール・配車データを自動リンク
    let targetEvent: (typeof teamEvents)[number] | undefined;
    if (linkedEventId) {
      targetEvent = teamEvents.find((ev) => ev.id === linkedEventId);
    }
    if (!targetEvent && targetDateKey) {
      targetEvent = findSameDayScheduleEvent(teamEvents, targetDateKey);
    }

    let scheduleSync: LiffMatchScheduleSyncInfo | null = null;
    if (targetEvent) {
      const [carpoolsList, carpoolSettingsRow] = await Promise.all([
        db
          .select({
            id: eventCarpools.id,
            driverName: teamMembers.name,
            capacity: eventCarpools.capacity,
            carType: eventCarpools.carType,
            carName: memberCars.name,
            carColor: memberCars.color,
            numberPlate: memberCars.numberPlate,
          })
          .from(eventCarpools)
          .leftJoin(teamMembers, eq(eventCarpools.driverId, teamMembers.id))
          .leftJoin(memberCars, eq(eventCarpools.carId, memberCars.id))
          .where(eq(eventCarpools.eventId, targetEvent.id))
          .all(),
        db
          .select({ routeConfigJson: eventCarpoolSettings.routeConfigJson })
          .from(eventCarpoolSettings)
          .where(eq(eventCarpoolSettings.eventId, targetEvent.id))
          .get()
          .catch(() => null),
      ]);

      const carpoolIds = carpoolsList.map((car) => car.id);
      const allRiders: Array<{
        carpoolId: string;
        riderPlayerName: string | null;
        riderMemberName: string | null;
        riderMemberType: string | null;
      }> = [];
      for (const batch of chunkArray(carpoolIds, 80)) {
        const rows = await db
          .select({
            carpoolId: eventCarpoolRiders.carpoolId,
            riderPlayerName: players.name,
            riderMemberName: teamMembers.name,
            riderMemberType: teamMembers.memberType,
          })
          .from(eventCarpoolRiders)
          .leftJoin(players, eq(eventCarpoolRiders.playerId, players.id))
          .leftJoin(teamMembers, eq(eventCarpoolRiders.memberId, teamMembers.id))
          .where(inArray(eventCarpoolRiders.carpoolId, batch))
          .all();
        allRiders.push(...rows);
      }

      const ridersByCarpoolId = new Map<string, typeof allRiders>();
      for (const r of allRiders) {
        if (!r.carpoolId) continue;
        const list = ridersByCarpoolId.get(r.carpoolId) || [];
        list.push(r);
        ridersByCarpoolId.set(r.carpoolId, list);
      }

      const cars: LiffMatchScheduleCarpoolCar[] = carpoolsList.map((car, index) => {
        const riders = ridersByCarpoolId.get(car.id) || [];
        const passengers = riders.map((r) => {
          if (r.riderPlayerName) {
            return { name: `${r.riderPlayerName} (選手)`, type: "player" as const };
          }
          return {
            name: `${r.riderMemberName || "メンバー"} (${
              r.riderMemberType === "staff" ? "指導者" : "保護者"
            })`,
            type: "adult" as const,
          };
        });

        return {
          carNumber: index + 1,
          driverName: car.driverName || "ドライバー",
          carModel: car.carName
            ? `${car.carName}${car.carColor ? ` (${car.carColor})` : ""}`
            : "登録車",
          plate: car.numberPlate || "未登録",
          capacity: car.capacity ?? 4,
          isCargo: car.carType === "cargo",
          isBus: car.carType === "bus",
          passengers,
        };
      });

      const gatherTimeRaw = resolveEventDisplayStartTime(targetEvent.startAt, targetDateKey);
      const parsedRoute = parseCarpoolRouteConfig(carpoolSettingsRow?.routeConfigJson);
      const routeDeparture = parsedRoute.config.departureLocation.trim();
      const routeGatherTime = parsedRoute.config.gatherTimeText.trim();
      scheduleSync = {
        eventId: targetEvent.id,
        title: targetEvent.title,
        dutyGroup: targetEvent.dutyGroup || null,
        needsLunch: toBoolean(targetEvent.needsLunch, false),
        needsSnack: toBoolean(targetEvent.needsSnack, false),
        gatherTime: routeGatherTime || (gatherTimeRaw ? `${gatherTimeRaw}頃` : null),
        gatherLocation: routeDeparture || targetEvent.location || null,
        destination: targetEvent.location || null,
        importantNotice: targetEvent.importantNotice || null,
        cars,
      };
    }

    const responsePayload: LiffMatchOpsContextResponse = {
      success: true,
      isDemo: false,
      adultMembers,
      myIdentity,
      scheduleSync,
    };
    return c.json(responsePayload);
  } catch (error) {
    console.error("Failed to load match-ops-context:", error);
    const fallbackPayload: LiffMatchOpsContextResponse = {
      success: false,
      adultMembers: [],
      myIdentity: {
        memberId: null,
        memberName: null,
        displayName: null,
        childNames: [],
      },
      scheduleSync: null,
    };
    return c.json(fallbackPayload, 500);
  }
});

/**
 * 球場・グラウンド一覧取得API
 */
app.get("/grounds", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");

  const DEMO_VENUES = [
    {
      id: "venue-3",
      name: "桜本小学校 グラウンド (ホーム)",
      shortName: "桜本小 (ホーム)",
      category: "home",
      categoryLabel: "本拠地・ホーム",
      address: "神奈川県川崎市川崎区桜本1-10-1",
      mapUrl: "https://maps.google.com/?q=川崎市立桜本小学校",
      surface: "土 (クレー)",
      spikeRule: "ポイントスパイクまたはトレーニングシューズ",
      parkingInfo: "正門から入り体育館裏へ（事前登録車のみ3台まで駐車可）。近隣コインPあり。",
      notes: "学校敷地内です。近隣住宅へのボール飛び出し防止ネットの確認必須。ゴミは全て持ち帰り。",
    },
    {
      id: "venue-2",
      name: "川崎市等々力球場",
      shortName: "等々力球場",
      category: "stadium",
      categoryLabel: "球場・公営",
      address: "神奈川県川崎市中原区等々力1-1",
      mapUrl: "https://maps.google.com/?q=等々力球場",
      surface: "人工芝 (全面)",
      spikeRule: "⚠️ 金具スパイク禁止 (ポイント・アップシューズのみ)",
      parkingInfo: "等々力緑地公園 東駐車場を利用（有料）。満車の可能性が高いため乗り合い必須。",
      notes: "屋根付きスタンドあり。更衣室・シャワー完備。敷地内全面禁煙。",
    },
    {
      id: "venue-1",
      name: "多摩川緑地野球場 (多摩川緑地広場)",
      shortName: "多摩川緑地 (1面・2面)",
      category: "stadium",
      categoryLabel: "球場・公営",
      address: "神奈川県川崎市高津区二子地先",
      mapUrl: "https://maps.google.com/?q=多摩川緑地野球場",
      surface: "土 (内野) / 天然芝 (外野)",
      spikeRule: "金具スパイク可 / ポイント推奨",
      parkingInfo: "第1駐車場（土日祝は1台500円）。チーム枠4台まで。河川敷道路は徐行厳守。",
      notes: "水道あり・簡易トイレあり。自販機は土手上にあり。雨天後はグラウンド水はけ注意。",
    },
    {
      id: "venue-4",
      name: "宮崎中学校 野球場",
      shortName: "宮崎中",
      category: "school",
      categoryLabel: "学校・地域",
      address: "神奈川県川崎市宮前区宮崎100",
      mapUrl: "https://maps.google.com/?q=川崎市立宮崎中学校",
      surface: "土 (クレー)",
      spikeRule: "金具禁止・ポイントスパイクのみ",
      parkingInfo: "体育館横スペース（チーム最大4台・要駐車証掲示）。",
      notes: "校内完全禁煙。通用門の施錠確認を徹底してください。",
    },
    {
      id: "venue-5",
      name: "かわさきベースボールラボ (室内練習場)",
      shortName: "川崎インドア",
      category: "indoor",
      categoryLabel: "室内・練習場",
      address: "神奈川県川崎市幸区南幸町2-15",
      mapUrl: "https://maps.google.com/?q=川崎市幸区南幸町2-15",
      surface: "人工芝 (室内)",
      spikeRule: "⚠️ スパイク禁止 (アップシューズ・スニーカーのみ)",
      parkingInfo: "施設前2台のみ。満車時は隣接コインパーキングをご利用ください。",
      notes: "雨天練習・夜間バッティング対応。マシン打席・ピッチングレーンあり。",
    },
  ];

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        canCreate: true,
        canUseAiLookup: false,
        venues: DEMO_VENUES.map((dv) => ({
          ...dv,
          canEdit: true,
          canDelete: true,
        })),
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId)) {
      return c.json(
        { success: false, error: "対象チームへのアクセス権限がありません", venues: [] },
        403
      );
    }

    const canCreate =
      access.isAuthenticated &&
      (access.canManagePlayersForTeam(teamId) || access.canManageTeamId(teamId));
    const canUseAiLookup = canCreate;

    await ensureVenuesColumns(c.env.DB);
    const tenant = await resolveTeamTenantIds(db, teamId);
    const venuesList = await db
      .select()
      .from(venues)
      .where(
        buildTeamTenantWhere(
          { organizationId: venues.organizationId, teamId: venues.teamId },
          tenant
        )
      )
      .all();

    if (venuesList.length === 0) {
      return c.json({
        success: true,
        isDemo: false,
        canCreate,
        canUseAiLookup,
        venues: [],
      });
    }

    const venueIds = venuesList.map((v) => v.id);
    const matchRefs: Array<{ venueId: string | null; teamId: string | null }> = [];
    if (!access.isSystemAdmin && venueIds.length > 0) {
      for (const batch of chunkArray(venueIds, 80)) {
        const rows = await db
          .select({ venueId: matches.venueId, teamId: matches.teamId })
          .from(matches)
          .where(inArray(matches.venueId, batch))
          .all();
        matchRefs.push(...rows);
      }
    }
    const crossTeamLockedVenueIds = new Set<string>();
    if (!access.isSystemAdmin) {
      for (const ref of matchRefs) {
        if (ref.venueId && ref.teamId && !access.canAccessTeam(ref.teamId)) {
          crossTeamLockedVenueIds.add(ref.venueId);
        }
      }
    }

    const categoryLabels: Record<string, string> = {
      home: "本拠地・ホーム",
      stadium: "球場・公営",
      school: "学校・地域",
      indoor: "室内・練習場",
    };

    const inferCategory = (name: string, shortName?: string | null, notes?: string | null, cat?: string | null): { category: string; categoryLabel: string } => {
      if (cat && categoryLabels[cat]) {
        return { category: cat, categoryLabel: categoryLabels[cat] };
      }
      const text = `${name} ${shortName || ""} ${notes || ""}`;
      if (text.includes("ホーム") || text.includes("本拠地") || text.includes("専用") || text.includes("拠点")) {
        return { category: "home", categoryLabel: "本拠地・ホーム" };
      }
      if (text.includes("小学校") || text.includes("中学校") || text.includes("高校") || text.includes("大学") || text.includes("学校")) {
        return { category: "school", categoryLabel: "学校・地域" };
      }
      if (text.includes("室内") || text.includes("インドア") || text.includes("ドーム") || text.includes("練習場") || text.includes("バッティング")) {
        return { category: "indoor", categoryLabel: "室内・練習場" };
      }
      return { category: "stadium", categoryLabel: "球場・公営" };
    };

    const formatted = await Promise.all(
      venuesList.map(async (v) => {
        const catInfo = inferCategory(v.name, v.shortName, v.notes, v.category);
        const rawMapUrl = (v.mapUrl || "").trim();
        let resolvedEmbedMapUrl = "";
        if (rawMapUrl) {
          const expanded = isGoogleMapsShortUrl(rawMapUrl)
            ? await expandGoogleMapsShortUrl(rawMapUrl)
            : rawMapUrl;
          resolvedEmbedMapUrl = buildGoogleMapsEmbedFromUrl(expanded);
        }
        const canMutateThisVenue =
          canCreate &&
          canCallerMutateTenantEntity(v, access, { requirePlayerManage: true }) &&
          !crossTeamLockedVenueIds.has(v.id);
        return {
          id: v.id,
          name: v.name,
          shortName: v.shortName || v.name,
          category: catInfo.category,
          categoryLabel: catInfo.categoryLabel,
          address: v.address || "住所未登録",
          mapUrl:
            rawMapUrl ||
            `https://maps.google.com/?q=${encodeURIComponent(v.address || v.name)}`,
          embedMapUrl: resolvedEmbedMapUrl || undefined,
          surface:
            v.surfaceType === "artificial_turf" || v.surfaceType === "turf"
              ? "人工芝"
              : v.surfaceType === "natural_turf" || v.surfaceType === "grass"
              ? "天然芝"
              : v.surfaceType || "土 (クレー)",
          spikeRule: v.spikeRule || "ポイントスパイクまたはトレーニングシューズ",
          parkingInfo: v.parkingInfo || "駐車場ルールは管理者にお問い合わせください",
          notes: v.notes || "",
          canEdit: canMutateThisVenue,
          canDelete: canMutateThisVenue,
        };
      })
    );

    return c.json({
      success: true,
      isDemo: false,
      canCreate,
      canUseAiLookup,
      venues: formatted,
    });
  } catch (error: unknown) {
    console.error("Failed to load liff grounds:", error);
    return c.json(
      { success: false, error: "球場データの取得に失敗しました", venues: [] },
      500
    );
  }
});

/**
 * ➕ 球場・施設 新規登録API
 */
app.post("/grounds", async (c) => {
  await ensureVenuesColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    const body = await c.req.json<{
      name: string;
      shortName?: string;
      category?: string;
      address?: string;
      mapUrl?: string;
      surface?: string;
      parkingInfo?: string;
      spikeRule?: string;
      notes?: string;
      teamId?: string;
    }>();

    if (!body.name || !body.name.trim()) {
      return c.json({ success: false, error: "球場・施設名は必須です" }, 400);
    }

    const requestedTeamId = (body.teamId || "").trim();
    if (!requestedTeamId || requestedTeamId === "demo-team") {
      return c.json({ success: true, id: `demo-venue-${Date.now()}`, message: "施設を登録しました（デモ）" });
    }

    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      !access.canMutateTeamData(requestedTeamId) ||
      (!access.canManagePlayersForTeam(requestedTeamId) &&
        !access.canManageTeamId(requestedTeamId))
    ) {
      return c.json(
        { success: false, error: "施設を登録する権限がありません" },
        403
      );
    }

    const mapUrlCheck = validateSafeHttpUrl(body.mapUrl, { allowEmpty: true });
    if (!mapUrlCheck.ok) {
      return c.json({ success: false, error: mapUrlCheck.error }, 400);
    }

    const tenant = await resolveTeamTenantIds(db, requestedTeamId);
    if (!tenant) {
      return c.json({ success: false, error: "対象チームが見つかりません" }, 404);
    }

    const newId = crypto.randomUUID();
    const mapUrl =
      mapUrlCheck.url ||
      `https://maps.google.com/?q=${encodeURIComponent(body.address || body.name)}`;

    await db.insert(venues).values({
      id: newId,
      organizationId: tenant.organizationId,
      teamId: tenant.teamId,
      name: body.name.trim(),
      shortName: body.shortName?.trim() || body.name.trim(),
      category: body.category || "stadium",
      address: body.address?.trim() || null,
      mapUrl: mapUrl,
      surfaceType: body.surface?.trim() || "土 (クレー)",
      parkingInfo: body.parkingInfo?.trim() || null,
      spikeRule: body.spikeRule?.trim() || null,
      notes: body.notes?.trim() || null,
    });

    return c.json({ success: true, id: newId });
  } catch (error: unknown) {
    console.error("Failed to create ground:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "球場・施設の登録に失敗しました",
      },
      500
    );
  }
});

/**
 * ✏️ 球場・施設 更新API
 */
app.patch("/grounds/:id", async (c) => {
  await ensureVenuesColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");

  try {
    const body = await c.req.json<{
      name?: string;
      shortName?: string;
      category?: string;
      address?: string;
      mapUrl?: string;
      surface?: string;
      parkingInfo?: string;
      spikeRule?: string;
      notes?: string;
    }>();

    if (id.startsWith("venue-") || id.startsWith("demo-")) {
      return c.json({ success: true, message: "施設情報を更新しました（デモ）" });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated) {
      return c.json({ success: false, error: "施設情報を変更する権限がありません" }, 403);
    }

    const existing = await db.select().from(venues).where(eq(venues.id, id)).get();
    if (!existing) {
      return c.json({ success: false, error: "対象の施設が見つかりません" }, 404);
    }
    if (!canCallerMutateTenantEntity(existing, access, { requirePlayerManage: true })) {
      return c.json(
        { success: false, error: "この施設情報を変更する権限がありません" },
        403
      );
    }

    if (body.mapUrl !== undefined && body.mapUrl.trim()) {
      const mapUrlCheck = validateSafeHttpUrl(body.mapUrl, { allowEmpty: true });
      if (!mapUrlCheck.ok) {
        return c.json({ success: false, error: mapUrlCheck.error }, 400);
      }
    }

    if (!access.isSystemAdmin) {
      const refMatches = await db
        .select({ teamId: matches.teamId })
        .from(matches)
        .where(eq(matches.venueId, id))
        .all();
      if (refMatches.some((m) => Boolean(m.teamId && !access.canAccessTeam(m.teamId)))) {
        return c.json(
          {
            success: false,
            error: "他のチームの試合記録で使用されている施設のため変更できません",
          },
          403
        );
      }
    }

    const updateData: Partial<typeof venues.$inferInsert> = {};
    if (body.name !== undefined) updateData.name = body.name.trim();
    if (body.shortName !== undefined) updateData.shortName = body.shortName ? body.shortName.trim() : null;
    if (body.category !== undefined) updateData.category = body.category;
    if (body.address !== undefined) updateData.address = body.address ? body.address.trim() : null;
    if (body.mapUrl !== undefined) {
      updateData.mapUrl = body.mapUrl.trim()
        ? body.mapUrl.trim()
        : `https://maps.google.com/?q=${encodeURIComponent(body.address || body.name || existing.name)}`;
    }
    if (body.surface !== undefined) updateData.surfaceType = body.surface ? body.surface.trim() : null;
    if (body.parkingInfo !== undefined) updateData.parkingInfo = body.parkingInfo ? body.parkingInfo.trim() : null;
    if (body.spikeRule !== undefined) updateData.spikeRule = body.spikeRule ? body.spikeRule.trim() : null;
    if (body.notes !== undefined) updateData.notes = body.notes ? body.notes.trim() : null;

    await db.update(venues).set(updateData).where(eq(venues.id, id));

    return c.json({ success: true });
  } catch (error: unknown) {
    console.error("Failed to update ground:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "球場・施設の更新に失敗しました",
      },
      500
    );
  }
});

/**
 * 🗑️ 球場・施設 削除API
 */
app.delete("/grounds/:id", async (c) => {
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");

  try {
    if (id.startsWith("venue-") || id.startsWith("demo-")) {
      return c.json({ success: true, message: "施設を削除しました（デモ）" });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated) {
      return c.json({ success: false, error: "施設を削除する権限がありません" }, 403);
    }

    const existing = await db.select().from(venues).where(eq(venues.id, id)).get();
    if (!existing) {
      return c.json({ success: false, error: "対象の施設が見つかりません" }, 404);
    }
    if (!canCallerMutateTenantEntity(existing, access, { requirePlayerManage: true })) {
      return c.json(
        { success: false, error: "この施設を削除する権限がありません" },
        403
      );
    }

    const refMatches = await db
      .select({ teamId: matches.teamId })
      .from(matches)
      .where(eq(matches.venueId, id))
      .all();
    if (!access.isSystemAdmin) {
      if (refMatches.some((m) => Boolean(m.teamId && !access.canAccessTeam(m.teamId)))) {
        return c.json(
          {
            success: false,
            error: "他のチームの試合記録で使用されている施設のため削除できません",
          },
          403
        );
      }
    }

    if (refMatches.length > 0) {
      await db.update(matches).set({ venueId: null }).where(eq(matches.venueId, id));
    }
    await db.delete(venues).where(eq(venues.id, id));
    return c.json({ success: true });
  } catch (error: unknown) {
    console.error("Failed to delete ground:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "球場・施設の削除に失敗しました",
      },
      500
    );
  }
});

/**
 * チーム成績・スタッツ取得API（勝敗・得失点内訳・試合別スコア・個人打撃/投手成績）
 */
type StatsFilterKey = "all" | "official" | "exchange" | "practice";

interface LiffStatsSummaryPayload {
  totalMatches: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: string;
  winRatePercent: number;
  runsScored: number;
  runsAllowed: number;
  runDiff: string;
  avgRunsScored: string;
  avgRunsAllowed: string;
  maxRunsScored: number;
  shutouts: number;
  teamHits: number;
  opponentHits: number;
  teamErrors: number;
  opponentErrors: number;
  teamAvg: string;
  teamOps: string;
  teamHomeRuns: number;
  teamStolenBases: number;
  teamEra: string;
}

interface LiffStatsMatchItemPayload {
  id: string;
  date: string;
  opponent: string;
  matchType: "official" | "exchange" | "practice";
  tournamentName: string | null;
  venueName: string | null;
  battingOrder: "first" | "second";
  myScore: number;
  opponentScore: number;
  result: "win" | "loss" | "draw";
  myHits: number;
  opponentHits: number;
  myErrors: number;
  opponentErrors: number;
  isColdGame: boolean;
  isTiebreaker: boolean;
  hasScorebook: boolean;
}

interface LiffSeasonBatterStatPayload {
  id: string;
  name: string;
  uniformNumber: string;
  games: number;
  plateAppearances: number;
  atBats: number;
  hits: number;
  doubles: number;
  triples: number;
  homeRuns: number;
  totalBases: number;
  rbi: number;
  runs: number;
  walks: number;
  hitByPitch: number;
  strikeouts: number;
  sacBunts: number;
  sacFlies: number;
  stolenBases: number;
  avg: string;
  obp: string;
  ops: string;
  currentHitStreak: number;
  maxHitStreak: number;
  currentOnBaseStreak: number;
  maxOnBaseStreak: number;
  isRegulationQualified: boolean;
  qualifiedByRule922Exception: boolean;
}

interface LiffSeasonPitcherStatPayload {
  id: string;
  name: string;
  uniformNumber: string;
  games: number;
  wins: number;
  losses: number;
  saves: number;
  holds: number;
  completeGames: number;
  shutouts: number;
  outs: number;
  ip: string;
  battersFaced: number;
  hitsAllowed: number;
  homeRunsAllowed: number;
  strikeouts: number;
  walks: number;
  hitByPitch: number;
  runs: number;
  earnedRuns: number;
  era: string;
  whip: string;
  isRegulationQualified: boolean;
}

interface LiffStatsQualificationPayload {
  regulationPa: number;
  regulationOuts: number;
  regulationIp: string;
  eraRegulationInnings?: RegulationInningsCount;
  avgLeaderId: string | null;
  isAvgReferenceOnly: boolean;
  isEraReferenceOnly: boolean;
}

interface LiffStatsSectionPayload {
  summary: LiffStatsSummaryPayload;
  battingStats: LiffSeasonBatterStatPayload[];
  pitchingStats: LiffSeasonPitcherStatPayload[];
  qualification: LiffStatsQualificationPayload;
}

function normalizeStatsMatchCategory(
  rawType: string | null | undefined
): "official" | "exchange" | "practice" {
  if (rawType === "official") return "official";
  if (rawType === "exchange") return "exchange";
  return "practice";
}

function isNonRbiAdvanceReasonForSeason(rawReason: string | null | undefined): boolean {
  const r = String(rawReason || "").trim().toLowerCase();
  if (!r) return false;
  return (
    r === "wp" ||
    r === "pb" ||
    r === "balk" ||
    r === "steal" ||
    r === "pickoff_error" ||
    r === "error" ||
    r === "obstruction" ||
    r === "indifference" ||
    r === "tiebreak" ||
    r === "other" ||
    r.includes("暴投") ||
    r.includes("捕逸") ||
    r.includes("ボーク") ||
    r.includes("盗塁") ||
    r.includes("失策") ||
    r.includes("エラー") ||
    r.includes("無関心") ||
    r.includes("タイブレーク")
  );
}

function buildDemoStatsResponse() {
  const demoMatches: LiffStatsMatchItemPayload[] = [
    {
      id: "demo-match-1",
      date: "2026-10-25 13:00",
      opponent: "相模原西リトルシニア",
      matchType: "practice",
      tournamentName: null,
      venueName: "東芝エレベーターG",
      battingOrder: "second",
      myScore: 6,
      opponentScore: 3,
      result: "win",
      myHits: 9,
      opponentHits: 5,
      myErrors: 1,
      opponentErrors: 2,
      isColdGame: false,
      isTiebreaker: false,
      hasScorebook: true,
    },
    {
      id: "demo-match-2",
      date: "2026-10-18 10:00",
      opponent: "横浜青葉ボーイズ",
      matchType: "exchange",
      tournamentName: "秋季一年生交流戦",
      venueName: "多摩川緑地野球場",
      battingOrder: "first",
      myScore: 8,
      opponentScore: 2,
      result: "win",
      myHits: 11,
      opponentHits: 4,
      myErrors: 0,
      opponentErrors: 3,
      isColdGame: false,
      isTiebreaker: false,
      hasScorebook: true,
    },
    {
      id: "demo-match-3",
      date: "2026-10-11 09:00",
      opponent: "中央ベアーズ",
      matchType: "official",
      tournamentName: "市連盟秋季大会 準々決勝",
      venueName: "等々力球場",
      battingOrder: "second",
      myScore: 4,
      opponentScore: 5,
      result: "loss",
      myHits: 7,
      opponentHits: 8,
      myErrors: 2,
      opponentErrors: 1,
      isColdGame: false,
      isTiebreaker: true,
      hasScorebook: true,
    },
    {
      id: "demo-match-4",
      date: "2026-10-04 11:00",
      opponent: "世田谷イーグルス",
      matchType: "official",
      tournamentName: "市連盟秋季大会 2回戦",
      venueName: "多摩川緑地野球場",
      battingOrder: "first",
      myScore: 7,
      opponentScore: 0,
      result: "win",
      myHits: 10,
      opponentHits: 2,
      myErrors: 0,
      opponentErrors: 1,
      isColdGame: true,
      isTiebreaker: false,
      hasScorebook: true,
    },
    {
      id: "demo-match-5",
      date: "2026-09-27 13:30",
      opponent: "港北ファイターズ",
      matchType: "exchange",
      tournamentName: "秋季一年生交流戦",
      venueName: "新横浜少年野球場",
      battingOrder: "second",
      myScore: 5,
      opponentScore: 5,
      result: "draw",
      myHits: 8,
      opponentHits: 7,
      myErrors: 1,
      opponentErrors: 1,
      isColdGame: false,
      isTiebreaker: false,
      hasScorebook: true,
    },
  ];

  const demoBatters: LiffSeasonBatterStatPayload[] = [
    {
      id: "demo-player-1",
      name: "山田 翔太",
      uniformNumber: "10",
      games: 14,
      plateAppearances: 37,
      atBats: 32,
      hits: 14,
      doubles: 4,
      triples: 1,
      homeRuns: 2,
      totalBases: 26,
      rbi: 11,
      runs: 13,
      walks: 4,
      hitByPitch: 1,
      strikeouts: 3,
      sacBunts: 0,
      sacFlies: 0,
      stolenBases: 7,
      avg: ".438",
      obp: ".514",
      ops: "1.326",
      currentHitStreak: 6,
      maxHitStreak: 8,
      currentOnBaseStreak: 9,
      maxOnBaseStreak: 11,
      isRegulationQualified: true,
      qualifiedByRule922Exception: false,
    },
    {
      id: "demo-player-2",
      name: "佐藤 健太",
      uniformNumber: "1",
      games: 14,
      plateAppearances: 34,
      atBats: 31,
      hits: 12,
      doubles: 3,
      triples: 0,
      homeRuns: 1,
      totalBases: 18,
      rbi: 9,
      runs: 10,
      walks: 3,
      hitByPitch: 0,
      strikeouts: 4,
      sacBunts: 0,
      sacFlies: 0,
      stolenBases: 4,
      avg: ".387",
      obp: ".441",
      ops: "1.022",
      currentHitStreak: 4,
      maxHitStreak: 6,
      currentOnBaseStreak: 5,
      maxOnBaseStreak: 8,
      isRegulationQualified: true,
      qualifiedByRule922Exception: false,
    },
    {
      id: "demo-player-6",
      name: "渡辺 陽向",
      uniformNumber: "4",
      games: 14,
      plateAppearances: 38,
      atBats: 33,
      hits: 12,
      doubles: 2,
      triples: 1,
      homeRuns: 3,
      totalBases: 25,
      rbi: 14,
      runs: 12,
      walks: 5,
      hitByPitch: 0,
      strikeouts: 5,
      sacBunts: 0,
      sacFlies: 0,
      stolenBases: 6,
      avg: ".364",
      obp: ".447",
      ops: "1.205",
      currentHitStreak: 3,
      maxHitStreak: 5,
      currentOnBaseStreak: 7,
      maxOnBaseStreak: 9,
      isRegulationQualified: true,
      qualifiedByRule922Exception: false,
    },
    {
      id: "demo-player-4",
      name: "高橋 陸",
      uniformNumber: "8",
      games: 13,
      plateAppearances: 36,
      atBats: 31,
      hits: 11,
      doubles: 2,
      triples: 1,
      homeRuns: 1,
      totalBases: 18,
      rbi: 8,
      runs: 11,
      walks: 4,
      hitByPitch: 1,
      strikeouts: 4,
      sacBunts: 0,
      sacFlies: 0,
      stolenBases: 9,
      avg: ".355",
      obp: ".444",
      ops: "1.025",
      currentHitStreak: 2,
      maxHitStreak: 5,
      currentOnBaseStreak: 4,
      maxOnBaseStreak: 7,
      isRegulationQualified: true,
      qualifiedByRule922Exception: false,
    },
    {
      id: "demo-player-3",
      name: "鈴木 大輔",
      uniformNumber: "2",
      games: 14,
      plateAppearances: 35,
      atBats: 30,
      hits: 10,
      doubles: 2,
      triples: 0,
      homeRuns: 1,
      totalBases: 15,
      rbi: 7,
      runs: 8,
      walks: 4,
      hitByPitch: 0,
      strikeouts: 3,
      sacBunts: 1,
      sacFlies: 0,
      stolenBases: 2,
      avg: ".333",
      obp: ".412",
      ops: ".912",
      currentHitStreak: 2,
      maxHitStreak: 4,
      currentOnBaseStreak: 3,
      maxOnBaseStreak: 6,
      isRegulationQualified: true,
      qualifiedByRule922Exception: false,
    },
  ];

  const demoPitchers: LiffSeasonPitcherStatPayload[] = [
    {
      id: "demo-player-2",
      name: "佐藤 健太",
      uniformNumber: "1",
      games: 8,
      wins: 6,
      losses: 1,
      saves: 0,
      holds: 0,
      completeGames: 2,
      shutouts: 1,
      outs: 72,
      ip: "24.0",
      battersFaced: 88,
      hitsAllowed: 14,
      homeRunsAllowed: 1,
      strikeouts: 28,
      walks: 5,
      hitByPitch: 1,
      runs: 7,
      earnedRuns: 5,
      era: "1.46",
      whip: "0.79",
      isRegulationQualified: true,
    },
    {
      id: "demo-player-4",
      name: "高橋 陸",
      uniformNumber: "8",
      games: 6,
      wins: 3,
      losses: 1,
      saves: 1,
      holds: 1,
      completeGames: 0,
      shutouts: 0,
      outs: 54,
      ip: "18.0",
      battersFaced: 62,
      hitsAllowed: 11,
      homeRunsAllowed: 0,
      strikeouts: 19,
      walks: 4,
      hitByPitch: 1,
      runs: 6,
      earnedRuns: 5,
      era: "1.94",
      whip: "0.83",
      isRegulationQualified: true,
    },
    {
      id: "demo-player-10",
      name: "小林 樹",
      uniformNumber: "18",
      games: 5,
      wins: 1,
      losses: 1,
      saves: 2,
      holds: 1,
      completeGames: 0,
      shutouts: 0,
      outs: 36,
      ip: "12.0",
      battersFaced: 45,
      hitsAllowed: 9,
      homeRunsAllowed: 1,
      strikeouts: 14,
      walks: 3,
      hitByPitch: 0,
      runs: 5,
      earnedRuns: 4,
      era: "2.33",
      whip: "1.00",
      isRegulationQualified: true,
    },
  ];

  const makeDemoSummary = (
    totalMatches: number,
    wins: number,
    losses: number,
    draws: number,
    runsScored: number,
    runsAllowed: number,
    maxRunsScored: number,
    shutouts: number
  ): LiffStatsSummaryPayload => {
    const decided = wins + losses;
    const diff = runsScored - runsAllowed;
    return {
      totalMatches,
      wins,
      losses,
      draws,
      winRate: formatOfficialBaseballRate(wins, decided, ".000"),
      winRatePercent: decided > 0 ? Math.round((wins / decided) * 100) : 0,
      runsScored,
      runsAllowed,
      runDiff: diff > 0 ? `+${diff}` : `${diff}`,
      avgRunsScored: totalMatches > 0 ? (runsScored / totalMatches).toFixed(1) : "0.0",
      avgRunsAllowed: totalMatches > 0 ? (runsAllowed / totalMatches).toFixed(1) : "0.0",
      maxRunsScored,
      shutouts,
      teamHits: 112,
      opponentHits: 64,
      teamErrors: 11,
      opponentErrors: 19,
      teamAvg: ".342",
      teamOps: ".918",
      teamHomeRuns: 8,
      teamStolenBases: 31,
      teamEra: "1.81",
    };
  };

  const makeDemoSection = (
    summary: LiffStatsSummaryPayload
  ): LiffStatsSectionPayload => {
    const batEval = evaluateOfficialBattingTitleQualification(
      demoBatters.map((b) => ({
        id: b.id,
        pa: b.plateAppearances,
        ab: b.atBats,
        hits: b.hits,
        totalBases: b.totalBases,
        walks: b.walks,
        hbp: b.hitByPitch,
        sacFlies: b.sacFlies,
      })),
      summary.totalMatches,
      "avg",
      7
    );
    const regOuts = getOfficialRegulationPitchingOuts(summary.totalMatches, 7);
    const regFull = Math.floor(regOuts / 3);
    const regRem = regOuts % 3;
    const regIp = regRem > 0 ? `${regFull}.${regRem}` : `${regFull}.0`;
    const mappedBatters = demoBatters.map((b) => {
      const q = batEval.entries.get(b.id);
      return {
        ...b,
        isRegulationQualified: q?.isRegulationQualified ?? false,
        qualifiedByRule922Exception: q?.qualifiedByRule922Exception ?? false,
      };
    });
    const mappedPitchers = demoPitchers.map((p) => ({
      ...p,
      isRegulationQualified: regOuts > 0 && p.outs >= regOuts,
    }));
    return {
      summary,
      battingStats: mappedBatters,
      pitchingStats: mappedPitchers,
      qualification: {
        regulationPa: batEval.regulationPa,
        regulationOuts: regOuts,
        regulationIp: regIp,
        avgLeaderId: batEval.leaderId,
        isAvgReferenceOnly: batEval.isReferenceRecordOnly,
        isEraReferenceOnly: !mappedPitchers.some((p) => p.isRegulationQualified),
      },
    };
  };

  const allSummary = makeDemoSummary(14, 10, 3, 1, 86, 42, 11, 2);
  const officialSummary = makeDemoSummary(5, 4, 1, 0, 31, 14, 9, 1);
  const exchangeSummary = makeDemoSummary(5, 3, 1, 1, 32, 16, 8, 1);
  const practiceSummary = makeDemoSummary(4, 3, 1, 0, 23, 12, 7, 0);

  return {
    success: true,
    isDemo: true,
    team: {
      id: DEMO_TEAM.id,
      name: DEMO_TEAM.name,
      orgName: DEMO_TEAM.orgName,
      teamName: DEMO_TEAM.teamName,
      managerName: DEMO_TEAM.managerName || null,
      logoImageUrl: DEMO_TEAM.logoImageUrl || null,
      coverImageUrl: DEMO_TEAM.coverImageUrl || null,
      year: DEMO_TEAM.year || 2026,
    },
    stats: allSummary,
    sectionsByFilter: {
      all: makeDemoSection(allSummary),
      official: makeDemoSection(officialSummary),
      exchange: makeDemoSection(exchangeSummary),
      practice: makeDemoSection(practiceSummary),
    },
    matches: demoMatches,
  };
}

app.get("/stats", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json(buildDemoStatsResponse());
    }

    const [teamRow, rawTeamMatches, rosterPlayers] = await Promise.all([
      db
        .select({
          id: teams.id,
          name: teams.name,
          managerName: teams.managerName,
          orgName: organizations.name,
          logoImageUrl: organizations.logoImageUrl,
          coverImageUrl: organizations.coverImageUrl,
          year: teams.year,
        })
        .from(teams)
        .leftJoin(organizations, eq(teams.organizationId, organizations.id))
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select({
          id: matches.id,
          date: matches.date,
          opponent: matches.opponent,
          matchType: matches.matchType,
          battingOrder: matches.battingOrder,
          innings: matches.innings,
          status: matches.status,
          myScore: matches.myScore,
          opponentScore: matches.opponentScore,
          myInningScores: matches.myInningScores,
          opponentInningScores: matches.opponentInningScores,
          myHits: matches.myHits,
          opponentHits: matches.opponentHits,
          myErrors: matches.myErrors,
          opponentErrors: matches.opponentErrors,
          isColdGame: matches.isColdGame,
          isTiebreaker: matches.isTiebreaker,
          createdAt: matches.createdAt,
          tournamentName: tournaments.name,
          venueShortName: venues.shortName,
          venueFullName: venues.name,
          surfaceDetails: matches.surfaceDetails,
        })
        .from(matches)
        .leftJoin(tournaments, eq(matches.tournamentId, tournaments.id))
        .leftJoin(venues, eq(matches.venueId, venues.id))
        .where(eq(matches.teamId, teamId))
        .orderBy(desc(matches.date), desc(matches.createdAt))
        .all(),
      db
        .select({
          id: players.id,
          name: players.name,
          uniformNumber: players.uniformNumber,
        })
        .from(players)
        .where(eq(players.teamId, teamId))
        .all(),
    ]);

    const finishedRaw = rawTeamMatches
      .filter(
        (m) =>
          m.status === "finished" &&
          m.myScore !== null &&
          m.opponentScore !== null
      )
      .sort((a, b) =>
        b.date.replace(/\//g, "-").localeCompare(a.date.replace(/\//g, "-"))
      );

    const finishedIds = finishedRaw.map((m) => m.id);

    const normalizeNameKey = (raw: string | null | undefined): string =>
      (raw || "").replace(/[\s　]+/g, "").trim();

    const playerMetaById = new Map<string, { name: string; uniformNumber: string }>();
    const playerIdByCleanName = new Map<string, string>();
    for (const rp of rosterPlayers) {
      playerMetaById.set(rp.id, {
        name: rp.name,
        uniformNumber: rp.uniformNumber || "-",
      });
      const cn = normalizeNameKey(rp.name);
      if (cn && !playerIdByCleanName.has(cn)) {
        playerIdByCleanName.set(cn, rp.id);
      }
    }

    const chunkIds = (ids: string[], size = 50): string[][] => {
      const out: string[][] = [];
      for (let i = 0; i < ids.length; i += size) {
        out.push(ids.slice(i, i + size));
      }
      return out;
    };

    const allAtBats: Array<typeof atBats.$inferSelect> = [];
    const allAdvances: Array<typeof baseAdvances.$inferSelect> = [];
    const allPlayLogs: Array<{
      atBatId: string | null;
      matchId: string;
      description: string;
    }> = [];
    const allLineups: Array<{
      matchId: string;
      playerId: string;
    }> = [];
    const allSnapshots: Array<typeof matchScorebookSnapshots.$inferSelect> = [];

    if (finishedIds.length > 0) {
      const idChunks = chunkIds(finishedIds, 50);
      for (const batch of idChunks) {
        const [abRows, advRows, plRows, luRows, snapRows] = await db.batch([
          db
            .select()
            .from(atBats)
            .where(inArray(atBats.matchId, batch))
            .orderBy(asc(atBats.inning), asc(atBats.createdAt)),
          db
            .select()
            .from(baseAdvances)
            .where(inArray(baseAdvances.matchId, batch)),
          db
            .select({
              atBatId: playLogs.atBatId,
              matchId: playLogs.matchId,
              description: playLogs.description,
            })
            .from(playLogs)
            .where(inArray(playLogs.matchId, batch)),
          db
            .select({
              matchId: matchLineups.matchId,
              playerId: matchLineups.playerId,
            })
            .from(matchLineups)
            .where(inArray(matchLineups.matchId, batch)),
          db
            .select()
            .from(matchScorebookSnapshots)
            .where(inArray(matchScorebookSnapshots.matchId, batch)),
        ]);
        allAtBats.push(...abRows);
        allAdvances.push(...advRows);
        allPlayLogs.push(...plRows);
        allLineups.push(...luRows);
        allSnapshots.push(...snapRows);
      }
    }

    // スナップショットとプレイログからの補完マップ構築
    const explicitRbiByAtBatId = new Map<string, number>();
    const playLogDescByAtBatId = new Map<string, string>();
    for (const pl of allPlayLogs) {
      if (!pl.atBatId || !pl.description) continue;
      playLogDescByAtBatId.set(pl.atBatId, pl.description);
      const rbiMatch = pl.description.match(/打点(\d+)/);
      if (rbiMatch) {
        explicitRbiByAtBatId.set(pl.atBatId, Number(rbiMatch[1]));
      }
    }

    const extractBatterFromLog = (descText: string | undefined): string => {
      if (!descText) return "";
      const m = descText.match(/^(?:\d+番\s*)?([^:：]+)[：:]/);
      return m ? m[1].trim() : "";
    };

    const parseInningScoresJson = (raw: string | null | undefined): number[] => {
      if (!raw) return [];
      try {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          return arr.map((v) => {
            const n = Number(v);
            return Number.isFinite(n) && n >= 0 ? n : 0;
          });
        }
      } catch {}
      return [];
    };

    const matchMetaMap = new Map<
      string,
      {
        isMyTeamTop: boolean;
        matchType: "official" | "exchange" | "practice";
        scheduledInnings: number;
        rawMyInningScores: number[];
        rawOpponentInningScores: number[];
      }
    >();
    for (const m of finishedRaw) {
      matchMetaMap.set(m.id, {
        isMyTeamTop: m.battingOrder === "first",
        matchType: normalizeStatsMatchCategory(m.matchType),
        scheduledInnings: m.innings && m.innings > 0 ? m.innings : 7,
        rawMyInningScores: parseInningScoresJson(m.myInningScores),
        rawOpponentInningScores: parseInningScoresJson(m.opponentInningScores),
      });
    }

    const snapMapByDbAtBatId = new Map<string, ScorebookV2AtBat>();
    const myStructureByMatchId = new Map<string, ScorebookSheetStructure>();
    const oppStructureByMatchId = new Map<string, ScorebookSheetStructure>();
    const snapByMatchId = new Map<string, typeof matchScorebookSnapshots.$inferSelect>();
    for (const sn of allSnapshots) {
      snapByMatchId.set(sn.matchId, sn);
    }

    const atBatsByMatchId = new Map<string, Array<typeof atBats.$inferSelect>>();
    for (const ab of allAtBats) {
      const list = atBatsByMatchId.get(ab.matchId) || [];
      list.push(ab);
      atBatsByMatchId.set(ab.matchId, list);
    }

    for (const m of finishedRaw) {
      const sn = snapByMatchId.get(m.id);
      if (!sn) continue;
      const isTop = m.battingOrder === "first";
      const myAtBatsJson = isTop ? sn.topAtBatsJson : sn.bottomAtBatsJson;
      const oppAtBatsJson = isTop ? sn.bottomAtBatsJson : sn.topAtBatsJson;
      const myStructJson = isTop ? sn.topStructureJson : sn.bottomStructureJson;
      const oppStructJson = isTop ? sn.bottomStructureJson : sn.topStructureJson;

      let mySnapAbs: ScorebookV2AtBat[] = [];
      let oppSnapAbs: ScorebookV2AtBat[] = [];
      try {
        if (myAtBatsJson) {
          mySnapAbs = (JSON.parse(myAtBatsJson) as ScorebookV2AtBat[]).map(
            (ab) => normalizeLegacyForceOutAtBat(ab)
          );
        }
      } catch {}
      try {
        if (oppAtBatsJson) {
          oppSnapAbs = (JSON.parse(oppAtBatsJson) as ScorebookV2AtBat[]).map(
            (ab) => normalizeLegacyForceOutAtBat(ab)
          );
        }
      } catch {}
      try {
        if (myStructJson) {
          const mySt = JSON.parse(myStructJson) as ScorebookSheetStructure;
          myStructureByMatchId.set(m.id, mySt);
          for (const slot of mySt.batters || []) {
            if (slot.playerId && slot.name?.trim()) {
              const prev = playerMetaById.get(slot.playerId);
              if (!prev) {
                playerMetaById.set(slot.playerId, {
                  name: slot.name.trim(),
                  uniformNumber: slot.uniformNumber?.trim() || "-",
                });
              }
            }
          }
        }
      } catch {}
      try {
        if (oppStructJson) {
          oppStructureByMatchId.set(
            m.id,
            JSON.parse(oppStructJson) as ScorebookSheetStructure
          );
        }
      } catch {}

      const myQueueByInn = new Map<number, ScorebookV2AtBat[]>();
      for (const sAb of mySnapAbs) {
        const q = myQueueByInn.get(sAb.inning) || [];
        q.push(sAb);
        myQueueByInn.set(sAb.inning, q);
      }
      const oppQueueByInn = new Map<number, ScorebookV2AtBat[]>();
      for (const sAb of oppSnapAbs) {
        const q = oppQueueByInn.get(sAb.inning) || [];
        q.push(sAb);
        oppQueueByInn.set(sAb.inning, q);
      }
      const myOffsets = new Map<number, number>();
      const oppOffsets = new Map<number, number>();
      for (const dbAb of atBatsByMatchId.get(m.id) || []) {
        if (dbAb.isTop === isTop) {
          const idx = myOffsets.get(dbAb.inning) || 0;
          myOffsets.set(dbAb.inning, idx + 1);
          const sAb = myQueueByInn.get(dbAb.inning)?.[idx];
          if (sAb) snapMapByDbAtBatId.set(dbAb.id, sAb);
        } else {
          const idx = oppOffsets.get(dbAb.inning) || 0;
          oppOffsets.set(dbAb.inning, idx + 1);
          const sAb = oppQueueByInn.get(dbAb.inning)?.[idx];
          if (sAb) snapMapByDbAtBatId.set(dbAb.id, sAb);
        }
      }
    }

    const advancesByAtBatId = new Map<string, Array<typeof baseAdvances.$inferSelect>>();
    for (const adv of allAdvances) {
      const arr = advancesByAtBatId.get(adv.atBatId) || [];
      arr.push(adv);
      advancesByAtBatId.set(adv.atBatId, arr);
    }

    // 各試合の安打・失策数を打席データからも自動補完し、試合別スコア一覧を生成
    const enrichedMatches: LiffStatsMatchItemPayload[] = finishedRaw.map((m) => {
      const isMyTop = m.battingOrder === "first";
      const mAbs = atBatsByMatchId.get(m.id) || [];
      let calcMyHits = 0;
      let calcOppHits = 0;
      let calcMyErrors = 0;
      let calcOppErrors = 0;

      for (const ab of mAbs) {
        const snapAb = snapMapByDbAtBatId.get(ab.id);
        const cls = classifyAtBatResultToken(ab.result, snapAb);
        let playErrors = 0;
        if (snapAb) {
          playErrors = extractFieldingCreditsForAtBat(snapAb).teamErrorCount;
        } else {
          if (cls.isErrorReach || cls.isInterferenceReach) {
            playErrors += 1;
          } else {
            const abAdvs = advancesByAtBatId.get(ab.id) || [];
            const hasAdvError = abAdvs.some((a) => {
              const rs = String(a.reason || "").toLowerCase();
              return (
                rs === "error" ||
                rs === "pickoff_error" ||
                rs.includes("失策") ||
                rs.includes("エラー")
              );
            });
            if (hasAdvError) playErrors += 1;
          }
        }

        if (ab.isTop === isMyTop) {
          if (cls.isHit) calcMyHits++;
          calcOppErrors += playErrors;
        } else {
          if (cls.isHit) calcOppHits++;
          calcMyErrors += playErrors;
        }
      }

      const myScore = m.myScore ?? 0;
      const oppScore = m.opponentScore ?? 0;
      const result: "win" | "loss" | "draw" =
        myScore > oppScore ? "win" : myScore < oppScore ? "loss" : "draw";

      const venueDisplay =
        m.venueShortName?.trim() ||
        m.venueFullName?.trim() ||
        m.surfaceDetails?.trim() ||
        null;

      return {
        id: m.id,
        date: m.date,
        opponent: m.opponent,
        matchType: normalizeStatsMatchCategory(m.matchType),
        tournamentName: m.tournamentName || null,
        venueName: venueDisplay,
        battingOrder: m.battingOrder === "first" ? "first" : "second",
        myScore,
        opponentScore: oppScore,
        result,
        myHits: Math.max(m.myHits || 0, calcMyHits),
        opponentHits: Math.max(m.opponentHits || 0, calcOppHits),
        myErrors: Math.max(m.myErrors || 0, calcMyErrors),
        opponentErrors: Math.max(m.opponentErrors || 0, calcOppErrors),
        isColdGame: Boolean(m.isColdGame),
        isTiebreaker: Boolean(m.isTiebreaker),
        hasScorebook: mAbs.length > 0,
      };
    });

    // スコープ別の集計関数（全体 / 公式戦 / 交流戦 / OP戦）
    const buildSectionForFilter = (filterKey: StatsFilterKey): LiffStatsSectionPayload => {
      const targetMatches =
        filterKey === "all"
          ? enrichedMatches
          : enrichedMatches.filter((m) => m.matchType === filterKey);
      const targetMatchIds = new Set(targetMatches.map((m) => m.id));
      const chronologicalTargetMatches = [...targetMatches].reverse();

      interface BatterAcc {
        id: string;
        name: string;
        uniformNumber: string;
        matchSet: Set<string>;
        gameLogsByMatchId: Map<string, OfficialStreakGameLogInput>;
        plateAppearances: number;
        atBats: number;
        singles: number;
        doubles: number;
        triples: number;
        homeRuns: number;
        hits: number;
        walks: number;
        hitByPitch: number;
        runs: number;
        rbi: number;
        stolenBases: number;
        strikeouts: number;
        sacBunts: number;
        sacFlies: number;
      }

      interface PitcherAcc {
        id: string;
        name: string;
        uniformNumber: string;
        matchSet: Set<string>;
        wins: number;
        losses: number;
        saves: number;
        holds: number;
        completeGames: number;
        shutouts: number;
        outs: number;
        battersFaced: number;
        hitsAllowed: number;
        homeRunsAllowed: number;
        strikeouts: number;
        walks: number;
        hitByPitch: number;
        runs: number;
        earnedRuns: number;
      }

      interface MatchPitcherLocalAcc {
        id: string;
        sortOrder: number;
        outs: number;
        runs: number;
        earnedRuns: number;
        hitsAllowed: number;
        walksAllowed: number;
        manualDecision: OfficialPitcherDecision | null;
      }

      const batterMap = new Map<string, BatterAcc>();
      const pitcherMap = new Map<string, PitcherAcc>();
      const pitcherKeyByAtBatId = new Map<string, string>();
      const priorPitcherKeyByAtBatId = new Map<string, string>();
      const matchPitchersByMatchId = new Map<string, Map<string, MatchPitcherLocalAcc>>();
      const matchPitcherSeqByMatchId = new Map<string, number>();
      const defenseAbsByMatchIdAndInning = new Map<
        string,
        Map<number, Array<typeof allAtBats[number]>>
      >();

      const ensureBatter = (
        key: string,
        fallbackName: string,
        fallbackNumber = "-"
      ): BatterAcc => {
        const existing = batterMap.get(key);
        if (existing) return existing;
        const meta = playerMetaById.get(key);
        const created: BatterAcc = {
          id: key,
          name: meta?.name || fallbackName || "不明",
          uniformNumber: meta?.uniformNumber || fallbackNumber || "-",
          matchSet: new Set<string>(),
          gameLogsByMatchId: new Map<string, OfficialStreakGameLogInput>(),
          plateAppearances: 0,
          atBats: 0,
          singles: 0,
          doubles: 0,
          triples: 0,
          homeRuns: 0,
          hits: 0,
          walks: 0,
          hitByPitch: 0,
          runs: 0,
          rbi: 0,
          stolenBases: 0,
          strikeouts: 0,
          sacBunts: 0,
          sacFlies: 0,
        };
        batterMap.set(key, created);
        return created;
      };

      const ensureBatterGameLog = (
        batter: BatterAcc,
        matchId: string
      ): OfficialStreakGameLogInput => {
        let log = batter.gameLogsByMatchId.get(matchId);
        if (!log) {
          log = {
            pa: 0,
            ab: 0,
            hits: 0,
            walks: 0,
            hbp: 0,
            sacBunts: 0,
            sacFlies: 0,
            interferences: 0,
          };
          batter.gameLogsByMatchId.set(matchId, log);
        }
        return log;
      };

      const ensurePitcher = (
        key: string,
        fallbackName: string,
        fallbackNumber = "-"
      ): PitcherAcc => {
        const existing = pitcherMap.get(key);
        if (existing) return existing;
        const meta = playerMetaById.get(key);
        const created: PitcherAcc = {
          id: key,
          name: meta?.name || fallbackName || "不明",
          uniformNumber: meta?.uniformNumber || fallbackNumber || "-",
          matchSet: new Set<string>(),
          wins: 0,
          losses: 0,
          saves: 0,
          holds: 0,
          completeGames: 0,
          shutouts: 0,
          outs: 0,
          battersFaced: 0,
          hitsAllowed: 0,
          homeRunsAllowed: 0,
          strikeouts: 0,
          walks: 0,
          hitByPitch: 0,
          runs: 0,
          earnedRuns: 0,
        };
        pitcherMap.set(key, created);
        return created;
      };

      const ensureMatchPitcher = (
        matchId: string,
        pKey: string,
        explicitOrder?: number,
        manualDecision?: OfficialPitcherDecision | null
      ): MatchPitcherLocalAcc => {
        let mMap = matchPitchersByMatchId.get(matchId);
        if (!mMap) {
          mMap = new Map<string, MatchPitcherLocalAcc>();
          matchPitchersByMatchId.set(matchId, mMap);
        }
        const existing = mMap.get(pKey);
        if (existing) {
          if (manualDecision !== undefined && manualDecision !== null) {
            existing.manualDecision = manualDecision;
          }
          return existing;
        }
        const nextSeq = (matchPitcherSeqByMatchId.get(matchId) || 0) + 1;
        matchPitcherSeqByMatchId.set(matchId, nextSeq);
        const created: MatchPitcherLocalAcc = {
          id: pKey,
          sortOrder: explicitOrder ?? nextSeq,
          outs: 0,
          runs: 0,
          earnedRuns: 0,
          hitsAllowed: 0,
          walksAllowed: 0,
          manualDecision: manualDecision ?? null,
        };
        mMap.set(pKey, created);
        return created;
      };

      // 出場ラインナップからの試合数記録（実際に打席・個人データが存在する試合のみ対象とし、個人データ削除済み試合のスタメン残存による試合数水増しを防止）
      const matchesWithPersonalData = new Set<string>();
      for (const ab of allAtBats) {
        if (targetMatchIds.has(ab.matchId)) {
          matchesWithPersonalData.add(ab.matchId);
        }
      }
      for (const lu of allLineups) {
        if (
          !targetMatchIds.has(lu.matchId) ||
          !matchesWithPersonalData.has(lu.matchId) ||
          !lu.playerId
        ) {
          continue;
        }
        if (playerMetaById.has(lu.playerId)) {
          ensureBatter(lu.playerId, "").matchSet.add(lu.matchId);
        }
      }

      // 構造JSONの投手継投に公式記録員手動指定（9.01 / 9.17）がある場合も確実にシード
      for (const tm of targetMatches) {
        const oppSt = oppStructureByMatchId.get(tm.id);
        if (!oppSt?.pitchers) continue;
        for (const st of oppSt.pitchers) {
          const hasManual =
            st.manualDecision !== undefined && st.manualDecision !== null;
          if (!matchesWithPersonalData.has(tm.id) && !hasManual) continue;
          const cleanStName = normalizeNameKey(st.name);
          const stKey =
            st.playerId ||
            (cleanStName &&
            cleanStName !== "相手投手" &&
            cleanStName !== "投手" &&
            cleanStName !== "不明"
              ? playerIdByCleanName.get(cleanStName) || `name:${cleanStName}`
              : "");
          if (!stKey) continue;
          if (hasManual) {
            const pSeason = ensurePitcher(
              stKey,
              st.name || "不明",
              st.uniformNumber?.trim() || "-"
            );
            pSeason.matchSet.add(tm.id);
            ensureMatchPitcher(
              tm.id,
              stKey,
              st.order,
              st.manualDecision ?? null
            );
          }
        }
      }

      for (const ab of allAtBats) {
        if (!targetMatchIds.has(ab.matchId)) continue;
        const mMeta = matchMetaMap.get(ab.matchId);
        if (!mMeta) continue;

        const isMyAttack = ab.isTop === mMeta.isMyTeamTop;
        const snapAb = snapMapByDbAtBatId.get(ab.id);
        const cls = classifyAtBatResultToken(ab.result, snapAb);

        if (isMyAttack) {
          const fallbackName =
            snapAb?.batterName?.trim() ||
            extractBatterFromLog(playLogDescByAtBatId.get(ab.id)) ||
            "";
          const cleanBatter = normalizeNameKey(fallbackName);
          const batterKey =
            ab.batterId ||
            snapAb?.batterPlayerId ||
            (cleanBatter
              ? playerIdByCleanName.get(cleanBatter) || `name:${cleanBatter}`
              : "");

          const abAdvances = advancesByAtBatId.get(ab.id) || [];

          if (batterKey && !cls.isUnfinishedRunnerOut) {
            // 公認野球規則 9.15(b): 2ストライク後に代打が出場して三振した場合、打席・打数・三振は前打者に記録
            const chargeSoToPrior = isMidAtBatStrikeoutChargedToPriorBatter(
              snapAb?.midAtBatPriorBatter,
              cls.isStrikeout
            );
            const priorInfo =
              chargeSoToPrior && snapAb?.midAtBatPriorBatter
                ? snapAb.midAtBatPriorBatter
                : null;
            const cleanPrior = priorInfo ? normalizeNameKey(priorInfo.name) : "";
            const priorKey = priorInfo
              ? priorInfo.playerId ||
                (cleanPrior
                  ? playerIdByCleanName.get(cleanPrior) || `name:${cleanPrior}`
                  : "")
              : "";

            // 代打本人も出場試合数は記録
            const actualBatterAcc = ensureBatter(batterKey, fallbackName);
            actualBatterAcc.matchSet.add(ab.matchId);

            const b =
              priorInfo && priorKey
                ? ensureBatter(
                    priorKey,
                    priorInfo.name || "不明",
                    priorInfo.uniformNumber || "-"
                  )
                : actualBatterAcc;
            b.matchSet.add(ab.matchId);
            const bGameLog = ensureBatterGameLog(b, ab.matchId);

            b.plateAppearances++;
            bGameLog.pa++;

            if (cls.isWalk) {
              b.walks++;
              bGameLog.walks++;
            }
            if (cls.isHbp) {
              b.hitByPitch++;
              bGameLog.hbp++;
            }
            if (cls.isInterferenceReach) {
              bGameLog.interferences = (bGameLog.interferences || 0) + 1;
            }
            if (cls.isSacBunt) {
              b.sacBunts++;
              bGameLog.sacBunts++;
            }
            if (cls.isSacFly) {
              b.sacFlies++;
              bGameLog.sacFlies++;
            }

            if (cls.isOfficialAtBat) {
              b.atBats++;
              bGameLog.ab++;
            }

            if (cls.isHomeRun) {
              b.homeRuns++;
              b.hits++;
              bGameLog.hits++;
            } else if (cls.isTriple) {
              b.triples++;
              b.hits++;
              bGameLog.hits++;
            } else if (cls.isDouble) {
              b.doubles++;
              b.hits++;
              bGameLog.hits++;
            } else if (cls.isSingle) {
              b.singles++;
              b.hits++;
              bGameLog.hits++;
            }

            if (cls.isStrikeout) b.strikeouts++;

            const abSafeRuns = abAdvances.filter(
              (a) => a.toBase === 4 && !a.isOut
            );
            const snapSelfScored = Boolean(
              snapAb?.advances?.some(
                (a) => a.from === "BAT" && a.to === "HP" && !a.isOut
              )
            );
            const hasBatterSelfRunRow =
              abSafeRuns.some(
                (a) => a.runnerId === batterKey || a.fromBase === 0
              ) ||
              (abSafeRuns.length > 0 && snapSelfScored);

            if (cls.isHomeRun && !hasBatterSelfRunRow) {
              b.runs++;
            }

            const isForcedWalkRbiEligible =
              (cls.isWalk || cls.isHbp || cls.isInterferenceReach) &&
              (abSafeRuns.some((a) => {
                const r = String(a.reason || "").trim().toLowerCase();
                return (
                  r === "walk" ||
                  r === "hbp" ||
                  r === "interference" ||
                  r.includes("押し出し")
                );
              }) ||
                snapAb?.advances?.some(
                  (a) => !a.isOut && a.to === "HP" && a.method === "walk"
                ) ||
                abAdvances.filter((a) => !a.isOut && a.fromBase > 0).length >= 3);

            const explicitRbi = explicitRbiByAtBatId.get(ab.id);
            const rbiCount =
              typeof explicitRbi === "number"
                ? explicitRbi
                : typeof snapAb?.rbi === "number"
                ? snapAb.rbi
                : cls.isGroundedIntoDoublePlay || cls.isErrorReach || cls.isStrikeout
                ? 0
                : cls.isWalk || cls.isHbp || cls.isInterferenceReach
                ? isForcedWalkRbiEligible
                  ? Math.min(
                      1,
                      abSafeRuns.filter(
                        (a) => !isNonRbiAdvanceReasonForSeason(a.reason)
                      ).length
                    )
                  : 0
                : abSafeRuns.filter(
                    (a) => !isNonRbiAdvanceReasonForSeason(a.reason)
                  ).length + (cls.isHomeRun && !hasBatterSelfRunRow ? 1 : 0);
            b.rbi += rbiCount;
          }

          // 走塁（得点・盗塁）集計（公認野球規則 9.07(d)：重盗時に一方が盗塁刺の場合は他方の盗塁も不成立）
          const isDbCaughtStealingRow = (row: (typeof abAdvances)[number]): boolean => {
            const rs = String(row.reason || "");
            if (
              rs === "caught_stealing" ||
              rs.includes("CS") ||
              rs.includes("盗塁刺") ||
              rs.includes("盗塁死")
            ) {
              return true;
            }
            return (
              Boolean(row.isOut) &&
              (rs === "steal" ||
                rs.includes("stolen") ||
                rs.includes("SB") ||
                rs.includes("盗塁"))
            );
          };

          abAdvances.forEach((adv, advIdx) => {
            const snapAdv = snapAb?.advances?.[advIdx];
            const fallbackRunner = snapAdv?.runnerName?.trim() || "";
            const cleanRunner = normalizeNameKey(fallbackRunner);
            const runnerKey =
              adv.runnerId ||
              (cleanRunner
                ? playerIdByCleanName.get(cleanRunner) || `name:${cleanRunner}`
                : "");
            if (!runnerKey) return;

            const rAcc = ensureBatter(runnerKey, fallbackRunner);
            rAcc.matchSet.add(ab.matchId);
            if (adv.toBase === 4 && !adv.isOut) {
              rAcc.runs++;
            }
            const reasonStr = String(adv.reason || "");
            if (
              !adv.isOut &&
              !isDbCaughtStealingRow(adv) &&
              (reasonStr === "steal" ||
                reasonStr.includes("stolen") ||
                reasonStr.includes("SB") ||
                reasonStr.includes("盗塁"))
            ) {
              const hasCompanionCs = abAdvances.some((other) => {
                if (other === adv || !isDbCaughtStealingRow(other)) return false;
                if (adv.pitchId && other.pitchId) {
                  return adv.pitchId === other.pitchId;
                }
                return true;
              });
              if (!hasCompanionCs) {
                rAcc.stolenBases++;
              }
            }
          });
        } else {
          // 自チーム守備イニング（投手成績：各試合・各ハーフイニングごとに規則 9.16〜9.19 を再構築）
          const oppSt = oppStructureByMatchId.get(ab.matchId);
          const fallbackPitcher = snapAb?.pitcherName?.trim() || "";
          const cleanPitcher = normalizeNameKey(fallbackPitcher);
          const matchedStint = oppSt?.pitchers?.find(
            (st) =>
              (ab.pitcherId && st.playerId === ab.pitcherId) ||
              (cleanPitcher && normalizeNameKey(st.name) === cleanPitcher)
          );
          const pitcherKey =
            ab.pitcherId ||
            snapAb?.pitcherPlayerId ||
            matchedStint?.playerId ||
            (cleanPitcher &&
            cleanPitcher !== "相手投手" &&
            cleanPitcher !== "投手" &&
            cleanPitcher !== "不明"
              ? playerIdByCleanName.get(cleanPitcher) || `name:${cleanPitcher}`
              : "");

          if (pitcherKey) {
            pitcherKeyByAtBatId.set(ab.id, pitcherKey);

            const p = ensurePitcher(
              pitcherKey,
              fallbackPitcher,
              matchedStint?.uniformNumber?.trim() || "-"
            );
            p.matchSet.add(ab.matchId);
            const mp = ensureMatchPitcher(
              ab.matchId,
              pitcherKey,
              matchedStint?.order,
              matchedStint?.manualDecision ?? null
            );

            // 公認野球規則 9.16(h): カウント途中の投手交代における四球帰属
            const priorInfo = snapAb?.midAtBatPriorPitcher ?? null;
            let priorPAcc: PitcherAcc | null = null;
            let priorMPAcc: MatchPitcherLocalAcc | null = null;
            if (priorInfo) {
              const cleanPrior = normalizeNameKey(priorInfo.name);
              const matchedPriorStint = oppSt?.pitchers?.find(
                (st) =>
                  (priorInfo.playerId && st.playerId === priorInfo.playerId) ||
                  (cleanPrior && normalizeNameKey(st.name) === cleanPrior)
              );
              const resolvedPriorKey =
                priorInfo.playerId ||
                matchedPriorStint?.playerId ||
                (cleanPrior &&
                cleanPrior !== "相手投手" &&
                cleanPrior !== "投手" &&
                cleanPrior !== "不明"
                  ? playerIdByCleanName.get(cleanPrior) || `name:${cleanPrior}`
                  : "");
              if (resolvedPriorKey && resolvedPriorKey !== pitcherKey) {
                priorPAcc = ensurePitcher(
                  resolvedPriorKey,
                  priorInfo.name || matchedPriorStint?.name || "不明",
                  priorInfo.uniformNumber ||
                    matchedPriorStint?.uniformNumber?.trim() ||
                    "-"
                );
                priorPAcc.matchSet.add(ab.matchId);
                priorMPAcc = ensureMatchPitcher(
                  ab.matchId,
                  resolvedPriorKey,
                  matchedPriorStint?.order,
                  matchedPriorStint?.manualDecision ?? null
                );
                priorPitcherKeyByAtBatId.set(ab.id, resolvedPriorKey);
              }
            }

            const chargeWalkToPrior =
              priorPAcc !== null &&
              isMidAtBatWalkChargedToPriorPitcher(priorInfo, cls.isWalk);

            if (cls.isHit) {
              p.hitsAllowed++;
              mp.hitsAllowed++;
            }
            if (cls.isHomeRun) p.homeRunsAllowed++;
            if (cls.isStrikeout) p.strikeouts++;
            if (cls.isWalk) {
              if (chargeWalkToPrior && priorPAcc && priorMPAcc) {
                priorPAcc.walks++;
                priorMPAcc.walksAllowed++;
              } else {
                p.walks++;
                mp.walksAllowed++;
              }
            }
            if (cls.isHbp) p.hitByPitch++;
          }

          let mInnMap = defenseAbsByMatchIdAndInning.get(ab.matchId);
          if (!mInnMap) {
            mInnMap = new Map<number, Array<typeof allAtBats[number]>>();
            defenseAbsByMatchIdAndInning.set(ab.matchId, mInnMap);
          }
          const innList = mInnMap.get(ab.inning) || [];
          innList.push(ab);
          mInnMap.set(ab.inning, innList);
        }
      }

      // 試合ごとに自責点再構築（9.16）・チーム自責点算出（9.16(i) 注）・勝敗S/H完封判定（9.17〜9.19）を実行
      let totalEffectiveTeamEr = 0;

      for (const tm of targetMatches) {
        const mMeta = matchMetaMap.get(tm.id);
        const mInnMap = defenseAbsByMatchIdAndInning.get(tm.id);
        const sortedDefInns = mInnMap
          ? Array.from(mInnMap.entries()).sort((a, b) => a[0] - b[0])
          : [];

        let matchTeamErSum = 0;
        const defenseChronology: MatchDefenseInningChronologyInput[] = [];

        for (const [inn, halfAbs] of sortedDefInns) {
          const halfPlays: HalfInningAtBatPitchingInput[] = halfAbs.map((ab) => {
            const snapAb = snapMapByDbAtBatId.get(ab.id);
            const pKey = pitcherKeyByAtBatId.get(ab.id) || "";
            const priorPKey = priorPitcherKeyByAtBatId.get(ab.id);
            const defAdvances = advancesByAtBatId.get(ab.id) || [];
            const mappedDbAdvs: HalfInningAdvanceEventInput[] = defAdvances
              .filter(
                (a) =>
                  a.toBase >= 1 &&
                  a.toBase <= 4 &&
                  a.fromBase >= 0 &&
                  a.fromBase <= 3 &&
                  !(a.fromBase > 0 && !a.isOut && a.fromBase === a.toBase)
              )
              .map((a) => ({
                fromBase: a.fromBase as 0 | 1 | 2 | 3,
                toBase: a.toBase as 1 | 2 | 3 | 4,
                isOut: Boolean(a.isOut),
                reason: String(a.reason || ""),
              }));
            const effectiveAdvs =
              snapAb && Array.isArray(snapAb.advances) && snapAb.advances.length > 0
                ? mapSnapshotAdvancesToPitchingEvents(snapAb.advances)
                : mappedDbAdvs;
            const dbSafeRuns = defAdvances.filter(
              (a) => !a.isOut && a.toBase === 4
            ).length;

            return {
              atBatId: ab.id,
              pitcherKey: pKey,
              priorPitcherKey: priorPKey,
              rawResult: ab.result,
              runsInPlay: Math.max(snapAb?.runsInPlay || 0, dbSafeRuns),
              snapAb,
              advances: effectiveAdvs,
            };
          });

          const details = evaluateHalfInningEarnedRunDetails(halfPlays);
          for (const [pKey, ch] of details.pitcherCharges.entries()) {
            const seasonTarget = pitcherMap.get(pKey);
            if (seasonTarget) {
              seasonTarget.outs += ch.outs;
              seasonTarget.battersFaced += ch.battersFaced;
              seasonTarget.runs += ch.runs;
              seasonTarget.earnedRuns += ch.earnedRuns;
            }
            const matchTarget = matchPitchersByMatchId.get(tm.id)?.get(pKey);
            if (matchTarget) {
              matchTarget.outs += ch.outs;
              matchTarget.runs += ch.runs;
              matchTarget.earnedRuns += ch.earnedRuns;
            }
          }
          matchTeamErSum += details.teamEarnedRuns;
          defenseChronology.push({
            inning: inn,
            scoredRunsInOrder: details.scoredRunsInOrder,
            pitcherEntrySnapshots: details.pitcherEntrySnapshots,
          });
        }

        const mPitcherMap = matchPitchersByMatchId.get(tm.id);
        const orderedMatchPitchers = mPitcherMap
          ? Array.from(mPitcherMap.values()).sort(
              (a, b) => a.sortOrder - b.sortOrder
            )
          : [];

        const matchPersonalErSum = orderedMatchPitchers.reduce(
          (s, mp) => s + mp.earnedRuns,
          0
        );
        totalEffectiveTeamEr +=
          sortedDefInns.length > 0
            ? Math.min(matchPersonalErSum, matchTeamErSum)
            : matchPersonalErSum;

        if (mMeta && orderedMatchPitchers.length > 0) {
          const myStructScores =
            myStructureByMatchId.get(tm.id)?.innings.map((s) => s.runs) || [];
          const oppStructScores =
            oppStructureByMatchId.get(tm.id)?.innings.map((s) => s.runs) || [];
          const effectiveMyScores =
            mMeta.rawMyInningScores.length > 0
              ? mMeta.rawMyInningScores
              : myStructScores;
          const effectiveOppScores =
            mMeta.rawOpponentInningScores.length > 0
              ? mMeta.rawOpponentInningScores
              : oppStructScores;

          const decisionEval = evaluateMatchPitcherDecisions({
            isMyTeamBatFirst: mMeta.isMyTeamTop,
            scheduledInnings: mMeta.scheduledInnings,
            myFinalScore: tm.myScore,
            opponentFinalScore: tm.opponentScore,
            myInningScores: effectiveMyScores,
            opponentInningScores: effectiveOppScores,
            pitchers: orderedMatchPitchers.map((mp, idx) => ({
              pitcherKey: mp.id,
              order: idx + 1,
              outsRecorded: mp.outs,
              runsAllowed: mp.runs,
              earnedRunsAllowed: mp.earnedRuns,
              hitsAllowed: mp.hitsAllowed,
              walksAllowed: mp.walksAllowed,
              manualDecision: mp.manualDecision ?? undefined,
            })),
            defenseInnings: defenseChronology,
          });

          for (const mp of orderedMatchPitchers) {
            const dec = decisionEval.byPitcherKey.get(mp.id);
            const seasonTarget = pitcherMap.get(mp.id);
            if (!dec || !seasonTarget) continue;
            if (dec.decision === "win") seasonTarget.wins += 1;
            else if (dec.decision === "loss") seasonTarget.losses += 1;
            else if (dec.decision === "save") seasonTarget.saves += 1;
            else if (dec.decision === "hold") seasonTarget.holds += 1;
            if (dec.completeGame) seasonTarget.completeGames += 1;
            if (dec.shutout) seasonTarget.shutouts += 1;
          }
        }
      }

      const avgScheduledInnings =
        targetMatches.length > 0
          ? targetMatches.reduce(
              (s, tm) => s + (matchMetaMap.get(tm.id)?.scheduledInnings || 7),
              0
            ) / targetMatches.length
          : 7;
      const eraRegulationInnings = normalizeRegulationInnings(
        avgScheduledInnings,
        7
      );

      const eligibleBatters = Array.from(batterMap.values()).filter(
        (b) =>
          b.plateAppearances > 0 ||
          b.runs > 0 ||
          b.stolenBases > 0 ||
          b.rbi > 0
      );

      // 公認野球規則 9.22(a): 規定打席到達判定 ＆ 不足打席凡打加算による例外首位資格判定
      const battingTitleEval = evaluateOfficialBattingTitleQualification(
        eligibleBatters.map((b) => ({
          id: b.id,
          pa: b.plateAppearances,
          ab: b.atBats,
          hits: b.hits,
          totalBases:
            b.singles + b.doubles * 2 + b.triples * 3 + b.homeRuns * 4,
          walks: b.walks,
          hbp: b.hitByPitch,
          sacFlies: b.sacFlies,
        })),
        targetMatches.length,
        "avg",
        avgScheduledInnings
      );

      // 公認野球規則 9.22(b): 規定投球回（アウト数）判定
      const regulationOuts = getOfficialRegulationPitchingOuts(
        targetMatches.length,
        avgScheduledInnings
      );
      const regFullInn = Math.floor(regulationOuts / 3);
      const regRemOuts = regulationOuts % 3;
      const regulationIp =
        regRemOuts > 0 ? `${regFullInn}.${regRemOuts}` : `${regFullInn}.0`;

      const battingStats: LiffSeasonBatterStatPayload[] = eligibleBatters
        .map((b) => {
          const totalBases =
            b.singles + b.doubles * 2 + b.triples * 3 + b.homeRuns * 4;
          const obpDenom = b.atBats + b.walks + b.hitByPitch + b.sacFlies;
          const obpNum =
            obpDenom > 0 ? (b.hits + b.walks + b.hitByPitch) / obpDenom : 0;
          const slgNum = b.atBats > 0 ? totalBases / b.atBats : 0;

          // 公認野球規則 9.20(b): 時系列順（古い試合→新しい試合）に連続試合安打・連続試合出塁を算出
          const chronLogs: OfficialStreakGameLogInput[] = [];
          for (const tm of chronologicalTargetMatches) {
            const gLog = b.gameLogsByMatchId.get(tm.id);
            if (gLog) chronLogs.push(gLog);
          }
          const streaks = evaluateOfficialStreaks(chronLogs);
          const qualEntry = battingTitleEval.entries.get(b.id);

          return {
            id: b.id,
            name: b.name,
            uniformNumber: b.uniformNumber,
            games: b.matchSet.size,
            plateAppearances: b.plateAppearances,
            atBats: b.atBats,
            hits: b.hits,
            doubles: b.doubles,
            triples: b.triples,
            homeRuns: b.homeRuns,
            totalBases,
            rbi: b.rbi,
            runs: b.runs,
            walks: b.walks,
            hitByPitch: b.hitByPitch,
            strikeouts: b.strikeouts,
            sacBunts: b.sacBunts,
            sacFlies: b.sacFlies,
            stolenBases: b.stolenBases,
            avg: formatOfficialBaseballRate(b.hits, b.atBats, ".000"),
            obp: formatOfficialBaseballRate(
              b.hits + b.walks + b.hitByPitch,
              obpDenom,
              ".000"
            ),
            ops: formatOfficialBaseballRate(
              obpNum + slgNum,
              b.atBats > 0 || obpDenom > 0 ? 1 : 0,
              ".000"
            ),
            currentHitStreak: streaks.currentHitStreak,
            maxHitStreak: streaks.maxHitStreak,
            currentOnBaseStreak: streaks.currentOnBaseStreak,
            maxOnBaseStreak: streaks.maxOnBaseStreak,
            isRegulationQualified: qualEntry?.isRegulationQualified ?? false,
            qualifiedByRule922Exception:
              qualEntry?.qualifiedByRule922Exception ?? false,
          };
        })
        .sort((a, b) => {
          if (b.hits !== a.hits) return b.hits - a.hits;
          if (b.rbi !== a.rbi) return b.rbi - a.rbi;
          return b.plateAppearances - a.plateAppearances;
        });

      const pitchingStats: LiffSeasonPitcherStatPayload[] = Array.from(
        pitcherMap.values()
      )
        .filter(
          (p) =>
            p.battersFaced > 0 ||
            p.outs > 0 ||
            p.wins + p.losses + p.saves + p.holds > 0
        )
        .map((p) => {
          const fullInn = Math.floor(p.outs / 3);
          const remOuts = p.outs % 3;
          const ip = remOuts > 0 ? `${fullInn}.${remOuts}` : `${fullInn}.0`;
          const whipVal =
            p.outs > 0 ? ((p.hitsAllowed + p.walks) * 3) / p.outs : 0;
          return {
            id: p.id,
            name: p.name,
            uniformNumber: p.uniformNumber,
            games: p.matchSet.size,
            wins: p.wins,
            losses: p.losses,
            saves: p.saves,
            holds: p.holds,
            completeGames: p.completeGames,
            shutouts: p.shutouts,
            outs: p.outs,
            ip,
            battersFaced: p.battersFaced,
            hitsAllowed: p.hitsAllowed,
            homeRunsAllowed: p.homeRunsAllowed,
            strikeouts: p.strikeouts,
            walks: p.walks,
            hitByPitch: p.hitByPitch,
            runs: p.runs,
            earnedRuns: p.earnedRuns,
            era: formatOfficialEra(
              p.earnedRuns,
              p.outs,
              eraRegulationInnings,
              "0.00"
            ),
            whip: p.outs > 0 ? whipVal.toFixed(2) : "0.00",
            isRegulationQualified:
              regulationOuts > 0 && p.outs >= regulationOuts,
          };
        })
        .sort((a, b) => {
          if (b.outs !== a.outs) return b.outs - a.outs;
          return b.strikeouts - a.strikeouts;
        });

      const wins = targetMatches.filter((m) => m.result === "win").length;
      const losses = targetMatches.filter((m) => m.result === "loss").length;
      const draws = targetMatches.filter((m) => m.result === "draw").length;
      const total = targetMatches.length;
      const decided = wins + losses;
      const winRate = formatOfficialBaseballRate(wins, decided, ".000");
      const winRatePercent =
        decided > 0 ? Math.round((wins / decided) * 100) : 0;

      const runsScored = targetMatches.reduce((acc, m) => acc + m.myScore, 0);
      const runsAllowed = targetMatches.reduce(
        (acc, m) => acc + m.opponentScore,
        0
      );
      const diff = runsScored - runsAllowed;
      const runDiff = diff > 0 ? `+${diff}` : `${diff}`;
      const avgRunsScored =
        total > 0 ? (runsScored / total).toFixed(1) : "0.0";
      const avgRunsAllowed =
        total > 0 ? (runsAllowed / total).toFixed(1) : "0.0";
      const maxRunsScored =
        total > 0 ? Math.max(...targetMatches.map((m) => m.myScore)) : 0;
      const shutouts = targetMatches.filter(
        (m) => m.result === "win" && m.opponentScore === 0
      ).length;

      const totalAB = battingStats.reduce((s, b) => s + b.atBats, 0);
      const totalBatterHits = battingStats.reduce((s, b) => s + b.hits, 0);
      const totalWalks = battingStats.reduce((s, b) => s + b.walks, 0);
      const totalHbp = battingStats.reduce((s, b) => s + b.hitByPitch, 0);
      const totalSf = battingStats.reduce((s, b) => s + b.sacFlies, 0);
      const totalTb = battingStats.reduce((s, b) => s + b.totalBases, 0);
      const totalHr = battingStats.reduce((s, b) => s + b.homeRuns, 0);
      const totalSb = battingStats.reduce((s, b) => s + b.stolenBases, 0);

      const obpDen = totalAB + totalWalks + totalHbp + totalSf;
      const teamObp =
        obpDen > 0 ? (totalBatterHits + totalWalks + totalHbp) / obpDen : 0;
      const teamSlg = totalAB > 0 ? totalTb / totalAB : 0;

      const totalPitcherOuts = pitchingStats.reduce((s, p) => s + p.outs, 0);

      const matchSumMyHits = targetMatches.reduce(
        (s, m) => s + m.myHits,
        0
      );
      const matchSumOppHits = targetMatches.reduce(
        (s, m) => s + m.opponentHits,
        0
      );
      const matchSumMyErr = targetMatches.reduce(
        (s, m) => s + m.myErrors,
        0
      );
      const matchSumOppErr = targetMatches.reduce(
        (s, m) => s + m.opponentErrors,
        0
      );

      return {
        summary: {
          totalMatches: total,
          wins,
          losses,
          draws,
          winRate,
          winRatePercent,
          runsScored,
          runsAllowed,
          runDiff,
          avgRunsScored,
          avgRunsAllowed,
          maxRunsScored,
          shutouts,
          teamHits: Math.max(matchSumMyHits, totalBatterHits),
          opponentHits: matchSumOppHits,
          teamErrors: matchSumMyErr,
          opponentErrors: matchSumOppErr,
          teamAvg: formatOfficialBaseballRate(totalBatterHits, totalAB, ".000"),
          teamOps: formatOfficialBaseballRate(
            teamObp + teamSlg,
            totalAB > 0 || obpDen > 0 ? 1 : 0,
            ".000"
          ),
          teamHomeRuns: totalHr,
          teamStolenBases: totalSb,
          teamEra: formatOfficialEra(
            totalEffectiveTeamEr,
            totalPitcherOuts,
            eraRegulationInnings,
            "0.00"
          ),
        },
        battingStats,
        pitchingStats,
        qualification: {
          regulationPa: battingTitleEval.regulationPa,
          regulationOuts,
          regulationIp,
          eraRegulationInnings,
          avgLeaderId: battingTitleEval.leaderId,
          isAvgReferenceOnly: battingTitleEval.isReferenceRecordOnly,
          isEraReferenceOnly: !pitchingStats.some((p) => p.isRegulationQualified),
        },
      };
    };

    const sectionsByFilter: Record<StatsFilterKey, LiffStatsSectionPayload> = {
      all: buildSectionForFilter("all"),
      official: buildSectionForFilter("official"),
      exchange: buildSectionForFilter("exchange"),
      practice: buildSectionForFilter("practice"),
    };

    return c.json({
      success: true,
      isDemo: false,
      team: {
        id: teamRow?.id || teamId,
        name: teamRow
          ? `${teamRow.orgName ? `${teamRow.orgName} ` : ""}${teamRow.name}`.trim()
          : "チーム",
        orgName: teamRow?.orgName || teamRow?.name || "チーム",
        teamName: teamRow?.name || "",
        managerName: teamRow?.managerName || null,
        logoImageUrl: teamRow?.logoImageUrl || null,
        coverImageUrl: teamRow?.coverImageUrl || null,
        year: teamRow?.year || new Date().getFullYear(),
      },
      stats: sectionsByFilter.all.summary,
      sectionsByFilter,
      matches: enrichedMatches,
    });
  } catch (error: unknown) {
    console.error("Failed to load liff stats:", error);
    return c.json(
      {
        success: false,
        stats: null,
        error: error instanceof Error ? error.message : "成績データの取得に失敗しました",
      },
      500
    );
  }
});

/**
 * チーム資料一覧取得API (チーム全体共有 + この編成限定)
 */
app.get("/documents", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");

  const DEMO_DOCUMENTS = [
    {
      id: "demo-doc-1",
      title: "2026年度 チーム規約・父母会会則",
      category: "rules",
      categoryLabel: "規約・会則",
      fileType: "PDF",
      fileSize: "1.2 MB",
      updatedAt: "2026/04/01",
      description: "チームの理念、部費・活動方針、父母会の役割と運営規定に関する基本規約です。",
      fileUrl: "https://example.com/demo-rules.pdf",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-doc-2",
      title: "配車・送迎マニュアル & 安全ガイドライン",
      category: "manual",
      categoryLabel: "配車・当番",
      fileType: "PDF",
      fileSize: "840 KB",
      updatedAt: "2026/05/15",
      description: "遠征時の集合場所、ジュニアシートの着用基準、高速代・ガソリン代の精算ルールです。",
      fileUrl: "https://example.com/demo-carpool.pdf",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-doc-3",
      title: "29期 秋季遠征合宿のしおり・持ち物表",
      category: "trip",
      categoryLabel: "遠征・合宿",
      fileType: "PDF",
      fileSize: "1.8 MB",
      updatedAt: "2026/08/10",
      description: "29期専用の遠征合宿スケジュール、宿泊先案内、持ち物リスト、健康チェックシートです。",
      fileUrl: "https://example.com/demo-trip.pdf",
      scope: "team",
      scopeLabel: "29期",
    },
    {
      id: "demo-doc-4",
      title: "学童・少年野球 連盟指定用具・服装規定",
      category: "equipment",
      categoryLabel: "用具・服装",
      fileType: "PDF",
      fileSize: "2.1 MB",
      updatedAt: "2026/03/20",
      description: "公式戦で使用可能なバット(JSBBマーク)、ヘルメット、スパイク(金具禁止)、アンダーシャツの規定です。",
      fileUrl: "https://example.com/demo-equipment.pdf",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-doc-5",
      title: "スポーツ安全保険 補償内容・事故時対応マニュアル",
      category: "insurance",
      categoryLabel: "保険・安全",
      fileType: "PDF",
      fileSize: "650 KB",
      updatedAt: "2026/04/01",
      description: "怪我や事故が発生した際の初期対応手順、病院受診時の連絡先、保険金請求の流れです。",
      fileUrl: "https://example.com/demo-insurance.pdf",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-doc-6",
      title: "2026年度 部費・合宿会計収支報告書（Excel雛形）",
      category: "rules",
      categoryLabel: "規約・会則",
      fileType: "XLSX",
      fileSize: "48 KB",
      updatedAt: "2026/04/10",
      description: "期ごとの部費徴収、遠征費、備品購入の収支を管理・報告するための標準エクセルテンプレートです。",
      fileUrl: "https://example.com/demo-accounting.xlsx",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-doc-7",
      title: "遠征・練習試合 配車管理・交通費精算シート（Excel）",
      category: "manual",
      categoryLabel: "配車・当番",
      fileType: "XLSX",
      fileSize: "64 KB",
      updatedAt: "2026/05/20",
      description: "配車当番、同乗児童、高速道路料金・ガソリン代の割り勘精算を自動計算するエクセルシートです。",
      fileUrl: "https://example.com/demo-carpool-calc.xlsx",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-doc-8",
      title: "2026年度 連盟春季大会 トーナメント組み合わせ表・大会要項",
      category: "match",
      categoryLabel: "大会・試合",
      fileType: "PDF",
      fileSize: "1.4 MB",
      updatedAt: "2026/04/15",
      description: "市少年野球連盟主催 春季公式戦トーナメント組み合わせ、試合会場・審判割当および大会規定です。",
      fileUrl: "https://example.com/demo-tournament.pdf",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
  ];

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        documents: DEMO_DOCUMENTS,
      });
    }

    // チームと組織IDを取得
    const currentTeam = await db
      .select({
        id: teams.id,
        name: teams.name,
        organizationId: teams.organizationId,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();

    if (!currentTeam) {
      return c.json({ success: true, isDemo: false, documents: [] });
    }

    // 組織全体資料 または この編成限定資料を取得
    const conditions = [eq(teamDocuments.teamId, teamId)];
    if (currentTeam.organizationId) {
      conditions.push(eq(teamDocuments.organizationId, currentTeam.organizationId));
    }

    const docs = await db
      .select()
      .from(teamDocuments)
      .where(or(...conditions))
      .orderBy(desc(teamDocuments.createdAt))
      .all();

    const categoryLabels: Record<string, string> = {
      match: "大会・試合",
      tournament: "大会・試合",
      rules: "規約・会則",
      manual: "配車・当番",
      equipment: "用具・服装",
      insurance: "保険・安全",
      form: "届出書類",
      trip: "遠征・合宿",
      other: "その他",
    };

    const formatted = docs.map((d) => ({
      id: d.id,
      title: d.title,
      category: d.category,
      categoryLabel: categoryLabels[d.category] || "その他",
      fileType: d.fileType || "PDF",
      fileSize: d.fileSize || "ファイル",
      updatedAt: new Date(d.createdAt).toLocaleDateString("ja-JP", { year: "numeric", month: "2-digit", day: "2-digit" }),
      description: d.description || "",
      fileUrl: d.fileUrl,
      scope: d.scope,
      scopeLabel: d.scope === "organization" ? "チーム全体" : (currentTeam.name || "編成"),
    }));

    return c.json({
      success: true,
      isDemo: false,
      documents: formatted,
    });
  } catch (error: unknown) {
    console.error("Failed to load liff documents:", error);
    return c.json({ success: false, error: "資料データの取得に失敗しました", documents: [] }, 500);
  }
});

function canCallerEditTeamScheduleOrManage(
  access: Awaited<ReturnType<typeof resolveCallerTeamAccess>>,
  teamId: string
): boolean {
  if (!teamId || teamId === "demo-team") return true;
  if (!access.isAuthenticated) return false;
  if (access.isSystemAdmin) return true;
  return (
    access.canAccessTeam(teamId) &&
    access.canMutateTeamData(teamId) &&
    (access.canEditScheduleForTeam(teamId) || access.canManageTeamId(teamId))
  );
}

function canCallerMutateOrgOrTeamContent(
  entity: { organizationId?: string | null; teamId?: string | null },
  access: Awaited<ReturnType<typeof resolveCallerTeamAccess>>
): boolean {
  if (!access.isAuthenticated) return false;
  if (access.isSystemAdmin) return true;
  if (entity.teamId) {
    return canCallerEditTeamScheduleOrManage(access, entity.teamId);
  }
  if (entity.organizationId) {
    if (!access.canAccessOrganization(entity.organizationId)) return false;
    const orgTeamIds = access.teamsByOrgId?.get(entity.organizationId) || [];
    return orgTeamIds.some((tid) => canCallerEditTeamScheduleOrManage(access, tid));
  }
  return false;
}

async function resolveAllowedTeamIdsForScope(
  db: ReturnType<typeof drizzle>,
  params: { teamId?: string | null; organizationId?: string | null }
): Promise<Set<string>> {
  const allowed = new Set<string>();
  if (params.teamId) {
    allowed.add(params.teamId);
  }
  if (params.organizationId) {
    const orgTeams = await db
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.organizationId, params.organizationId))
      .all();
    for (const row of orgTeams) {
      if (row.id) allowed.add(row.id);
    }
  }
  return allowed;
}

function validateSafeTeamAssetUrl(
  rawUrl: unknown,
  options: { allowEmpty: boolean; allowedTeamIds: ReadonlySet<string> }
): { ok: true; url: string | null } | { ok: false; error: string } {
  if (rawUrl === null || rawUrl === undefined || String(rawUrl).trim() === "") {
    if (options.allowEmpty) {
      return { ok: true, url: null };
    }
    return { ok: false, error: "ファイルURLが必要です" };
  }

  const trimmed = String(rawUrl).trim();
  if (
    /[\u0000-\u001F\u007F\\]/.test(trimmed) ||
    trimmed.includes("..") ||
    /^(?:javascript|data|vbscript|file|blob):/i.test(trimmed)
  ) {
    return { ok: false, error: "不正なURLスキームまたはパスは指定できません" };
  }

  if (trimmed === "/liff-logo.png") {
    return { ok: true, url: trimmed };
  }

  if (trimmed.startsWith("/api/documents/files/")) {
    if (trimmed.includes("?") || trimmed.includes("#")) {
      return { ok: false, error: "不正なファイルパスです" };
    }
    const rel = trimmed.slice("/api/documents/files/".length);
    const parts = rel.split("/");
    if (
      parts.length < 2 ||
      parts.some((seg) => !seg || seg === "." || seg === "..")
    ) {
      return { ok: false, error: "不正なファイルパスです" };
    }
    if (!options.allowedTeamIds.has(parts[0])) {
      return { ok: false, error: "他チームの資料ファイルURLは指定できません" };
    }
    return { ok: true, url: trimmed };
  }

  if (trimmed.startsWith("/api/images/")) {
    if (trimmed.includes("?") || trimmed.includes("#")) {
      return { ok: false, error: "不正な画像パスです" };
    }
    const rel = trimmed.slice("/api/images/".length);
    const parts = rel.split("/");
    if (
      parts.length < 2 ||
      parts.some((seg) => !seg || seg === "." || seg === "..")
    ) {
      return { ok: false, error: "不正な画像パスです" };
    }
    const namespacedFolders = new Set([
      "rules",
      "links",
      "notices",
      "players",
      "documents",
      "albums",
      "gallery",
    ]);
    const ownerTeamId = namespacedFolders.has(parts[0])
      ? parts.length >= 3
        ? parts[1]
        : ""
      : parts[0];
    if (!ownerTeamId || !options.allowedTeamIds.has(ownerTeamId)) {
      return { ok: false, error: "他チームの画像ファイルURLは指定できません" };
    }
    return { ok: true, url: trimmed };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const httpCheck = validateSafeHttpUrl(trimmed, { allowEmpty: false });
    if (!httpCheck.ok || !httpCheck.url) {
      return {
        ok: false,
        error: httpCheck.ok ? "有効なURLを指定してください" : httpCheck.error,
      };
    }
    return { ok: true, url: httpCheck.url };
  }

  return {
    ok: false,
    error: "有効なURL（https://）またはチーム内アップロードファイルを指定してください",
  };
}

/**
 * 📄 資料ファイルアップロード API (POST /api/liff/documents/upload)
 */
app.post("/documents/upload", async (c) => {
  try {
    let file: File | null = null;
    let teamId = "";

    try {
      const formData = await c.req.formData();
      const rawFile = formData.get("file");
      if (rawFile instanceof File) file = rawFile;
      const t = formData.get("teamId");
      if (typeof t === "string" && t.trim()) teamId = t.trim();
    } catch {
      const body = await c.req.parseBody();
      const rawFile = body["file"];
      if (rawFile instanceof File) file = rawFile;
      if (typeof body["teamId"] === "string" && body["teamId"].trim()) {
        teamId = body["teamId"].trim();
      }
    }

    if (!teamId || !/^[a-zA-Z0-9_-]{1,64}$/.test(teamId)) {
      return c.json({ success: false, error: "有効なチームIDが指定されていません" }, 400);
    }

    if (teamId !== "demo-team") {
      const access = await resolveCallerTeamAccess(c);
      if (!canCallerEditTeamScheduleOrManage(access, teamId)) {
        return c.json(
          { success: false, error: "このチームへの資料アップロード権限がありません" },
          403
        );
      }
    }

    if (!file || !file.name) {
      return c.json({ success: false, error: "ファイルが選択されていません" }, 400);
    }

    const sizeBytes = file.size || 0;
    if (sizeBytes <= 0 || sizeBytes > 20 * 1024 * 1024) {
      return c.json(
        { success: false, error: "資料ファイルは20MB以下にしてください" },
        413
      );
    }

    const originalName = file.name.trim() || "document.pdf";
    const ext = originalName.split(".").pop()?.toLowerCase() || "";
    const docSpecMap: Record<
      string,
      { fileType: string; mimeType: string; inlineAllowed: boolean }
    > = {
      pdf: { fileType: "PDF", mimeType: "application/pdf", inlineAllowed: true },
      png: { fileType: "IMG", mimeType: "image/png", inlineAllowed: true },
      jpg: { fileType: "IMG", mimeType: "image/jpeg", inlineAllowed: true },
      jpeg: { fileType: "IMG", mimeType: "image/jpeg", inlineAllowed: true },
      webp: { fileType: "IMG", mimeType: "image/webp", inlineAllowed: true },
      xls: { fileType: "XLSX", mimeType: "application/vnd.ms-excel", inlineAllowed: false },
      xlsx: {
        fileType: "XLSX",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        inlineAllowed: false,
      },
      csv: { fileType: "XLSX", mimeType: "text/csv; charset=utf-8", inlineAllowed: false },
      doc: { fileType: "DOCX", mimeType: "application/msword", inlineAllowed: false },
      docx: {
        fileType: "DOCX",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        inlineAllowed: false,
      },
      ppt: { fileType: "PPTX", mimeType: "application/vnd.ms-powerpoint", inlineAllowed: false },
      pptx: {
        fileType: "PPTX",
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        inlineAllowed: false,
      },
    };

    const spec = docSpecMap[ext];
    if (!spec) {
      return c.json(
        {
          success: false,
          error:
            "対応していないファイル形式です（PDF / JPEG・PNG・WebP画像 / Word / Excel / PowerPoint / CSV のみ可能）",
        },
        400
      );
    }

    let fileSizeStr = `${(sizeBytes / 1024).toFixed(0)} KB`;
    if (sizeBytes >= 1024 * 1024) {
      fileSizeStr = `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        fileUrl: "/api/documents/files/demo-team/sample.pdf",
        fileName: originalName,
        fileType: spec.fileType,
        fileSize: fileSizeStr,
      });
    }

    if (c.env.BUCKET) {
      const randomToken = crypto.randomUUID().replace(/-/g, "");
      const filename = `${Date.now()}-${randomToken}.${ext}`;
      const r2Key = `documents/${teamId}/${filename}`;
      const safeDispName = encodeURIComponent(originalName.replace(/[\r\n"]/g, "_"));
      const dispMode = spec.inlineAllowed ? "inline" : "attachment";
      const arrayBuffer = await file.arrayBuffer();

      await c.env.BUCKET.put(r2Key, arrayBuffer, {
        httpMetadata: {
          contentType: spec.mimeType,
          contentDisposition: `${dispMode}; filename*=UTF-8''${safeDispName}`,
        },
        customMetadata: {
          originalName: safeDispName,
          teamId,
        },
      });

      const fileUrl = `/api/documents/files/${teamId}/${filename}`;

      return c.json({
        success: true,
        fileUrl,
        fileName: originalName,
        fileType: spec.fileType,
        fileSize: fileSizeStr,
      });
    }

    return c.json({ success: false, error: "R2ストレージが設定されていません" }, 500);
  } catch (error: unknown) {
    console.error("Document upload in liff error:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "アップロードに失敗しました",
      },
      500
    );
  }
});

/**
 * 資料登録API
 */
app.post("/documents", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json();
    const { teamId, title, category, fileUrl, fileType, fileSize, description, scope, userId } = body;

    if (!teamId || !title || !fileUrl) {
      return c.json({ success: false, error: "teamId, title, fileUrl are required" }, 400);
    }

    if (teamId === "demo-team") {
      return c.json({ success: true, message: "資料を登録しました（デモ）" });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerEditTeamScheduleOrManage(access, teamId)) {
      return c.json({ success: false, error: "資料を登録する権限がありません" }, 403);
    }

    // チーム情報を取得して organizationId を特定
    const currentTeam = await db
      .select({
        id: teams.id,
        organizationId: teams.organizationId,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();
    if (!currentTeam) {
      return c.json({ success: false, error: "対象のチームが見つかりません" }, 404);
    }

    const organizationId = currentTeam.organizationId || null;
    const documentScope: "organization" | "team" =
      scope === "organization" && organizationId ? "organization" : "team";

    const allowedTeamIds = await resolveAllowedTeamIdsForScope(db, {
      teamId,
      organizationId: documentScope === "organization" ? organizationId : null,
    });
    const fileCheck = validateSafeTeamAssetUrl(fileUrl, {
      allowEmpty: false,
      allowedTeamIds,
    });
    if (!fileCheck.ok || !fileCheck.url) {
      return c.json(
        {
          success: false,
          error: fileCheck.ok ? "ファイルURLが必要です" : fileCheck.error,
        },
        400
      );
    }

    await db.insert(teamDocuments).values({
      id: `doc_${crypto.randomUUID()}`,
      organizationId: documentScope === "organization" ? organizationId : null,
      teamId: documentScope === "team" ? teamId : null,
      title: String(title).trim(),
      category: category || "other",
      fileUrl: fileCheck.url,
      fileType: fileType || "PDF",
      fileSize: fileSize || "WEB",
      description: description ? String(description).trim() : null,
      scope: documentScope,
      createdById: userId || null,
      createdAt: new Date(),
    });

    return c.json({ success: true, message: "資料を登録しました" });
  } catch (error: unknown) {
    console.error("Failed to create document:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "資料の登録に失敗しました",
      },
      500
    );
  }
});

/**
 * ❓ チーム・編成Q&A (FAQ) 一覧取得API
 */
app.get("/faqs", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");

  const DEMO_FAQS = [
    {
      id: "demo-faq-1",
      category: "rain",
      categoryLabel: "雨天・中止判断",
      question: "雨天時の練習・試合の中止判断はいつ、どこで連絡されますか？",
      answer: "原則として【当日の朝 6:30 まで】にLINEグループおよびチームHUBにて連絡します。グラウンド状態により現地判断となる場合もありますので、連絡があるまでは待機をお願いします。",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-faq-2",
      category: "duty",
      categoryLabel: "当番・配車",
      question: "お当番の日に急用や体調不良で行けなくなった場合はどうすればいいですか？",
      answer: "まずは同じ班のメンバーにLINEで連絡し、交代可能かご相談ください。調整がつかない場合は、父母会長または学年幹事へ速やかにご連絡をお願いします。",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-faq-3",
      category: "duty",
      categoryLabel: "当番・配車",
      question: "配車時の高速代やガソリン代の精算はどうなりますか？",
      answer: "遠征終了後、配車表に記載された目安金額を元に、同乗した各家庭から運転手の方へ直接現金またはPayPay等でお支払いいただきます（1家族あたり500〜800円程度が目安です）。",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-faq-4",
      category: "trip",
      categoryLabel: "遠征・合宿",
      question: "29期の遠征合宿の集合時間とお小遣いの上限は？",
      answer: "集合は川崎駅西口 6:00 厳守です。お小遣いは2,000円以内（飲み物・お土産用）とし、名前を書いた封筒に入れて持たせてください。",
      scope: "team",
      scopeLabel: "29期",
    },
    {
      id: "demo-faq-5",
      category: "equipment",
      categoryLabel: "用具・持ち物",
      question: "バットやスパイクを新しく購入する際の注意点はありますか？",
      answer: "公式戦では全日本軟式野球連盟（JSBB）公認マークのバットが必要です。また、小学生（学童部）は金属刃のスパイクは禁止されており、ポイントスパイクまたはゴム底のみ使用可能です。購入前に監督・コーチにご相談いただくことをおすすめします。",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-faq-6",
      category: "equipment",
      categoryLabel: "用具・持ち物",
      question: "夏場の活動時の持ち物や熱中症対策について教えてください。",
      answer: "水筒（2L以上推奨・スポーツドリンク推奨）、氷嚢（アイシング用）、塩分タブレット、着替え用アンダーシャツを必ずご持参ください。ベンチにはチーム用の大型クーラーボックスと氷を用意しています。",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-faq-7",
      category: "cost",
      categoryLabel: "部費・保険",
      question: "部費の支払い方法と期限について教えてください。",
      answer: "部費は毎月25日までに指定口座へのお振込み、または父母会会計への手渡しとなります。半期・年間のまとめ払いも可能です。",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
    {
      id: "demo-faq-8",
      category: "manner",
      categoryLabel: "試合観戦マナー",
      question: "試合の応援やベンチ裏での観戦ルールはありますか？",
      answer: "選手への過度な指示出し（審判へのアピールや暴言）は禁止されています。全力プレーを称える温かい声援と拍手をお願いします。また、球場ごとの指定応援席エリアのルールを遵守してください。",
      scope: "organization",
      scopeLabel: "チーム全体",
    },
  ];

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        faqs: DEMO_FAQS,
      });
    }

    // チーム情報を取得して organizationId を特定
    const currentTeam = await db
      .select({
        id: teams.id,
        name: teams.name,
        organizationId: teams.organizationId,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();

    if (!currentTeam) {
      return c.json({ success: true, isDemo: false, faqs: [] });
    }

    // 組織全体FAQ または この編成限定FAQを取得
    const conditions = [eq(teamFaqs.teamId, teamId)];
    if (currentTeam.organizationId) {
      conditions.push(eq(teamFaqs.organizationId, currentTeam.organizationId));
    }

    const rows = await db
      .select()
      .from(teamFaqs)
      .where(or(...conditions))
      .orderBy(desc(teamFaqs.createdAt))
      .all();

    const categoryLabels: Record<string, string> = {
      rain: "雨天・中止判断",
      duty: "当番・配車",
      equipment: "用具・持ち物",
      cost: "部費・保険",
      manner: "観戦マナー",
      trip: "遠征・合宿",
      general: "その他・全般",
    };

    const formatted = rows.map((f) => ({
      id: f.id,
      question: f.question,
      answer: f.answer,
      category: f.category,
      categoryLabel: categoryLabels[f.category] || "その他",
      scope: f.scope,
      scopeLabel: f.scope === "organization" ? "チーム全体" : (currentTeam.name || "編成"),
      createdAt: f.createdAt,
    }));

    return c.json({
      success: true,
      isDemo: false,
      faqs: formatted,
    });
  } catch (error: unknown) {
    console.error("Failed to load liff faqs:", error);
    return c.json({ success: false, error: "Q&Aデータの取得に失敗しました", faqs: [] }, 500);
  }
});

/**
 * ❓ Q&A (FAQ) 新規登録API
 */
app.post("/faqs", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json();
    const { teamId, question, answer, category, scope, userId } = body;

    if (!teamId || !question || !answer) {
      return c.json({ success: false, error: "teamId, question, answer are required" }, 400);
    }

    if (teamId === "demo-team") {
      return c.json({ success: true, message: "Q&Aを登録しました（デモ）" });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerEditTeamScheduleOrManage(access, teamId)) {
      return c.json({ success: false, error: "Q&Aを登録する権限がありません" }, 403);
    }

    // チーム情報を取得して organizationId を特定
    const currentTeam = await db
      .select({
        id: teams.id,
        organizationId: teams.organizationId,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();
    if (!currentTeam) {
      return c.json({ success: false, error: "対象のチームが見つかりません" }, 404);
    }

    const organizationId = currentTeam.organizationId || null;
    const faqScope: "organization" | "team" =
      scope === "organization" && organizationId ? "organization" : "team";

    await db.insert(teamFaqs).values({
      id: `faq_${crypto.randomUUID()}`,
      organizationId: faqScope === "organization" ? organizationId : null,
      teamId: faqScope === "team" ? teamId : null,
      question: String(question).trim(),
      answer: String(answer).trim(),
      category: category || "general",
      scope: faqScope,
      createdById: userId || null,
      createdAt: new Date(),
    });

    return c.json({ success: true, message: "Q&Aを登録しました" });
  } catch (error: unknown) {
    console.error("Failed to create faq:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Q&Aの登録に失敗しました",
      },
      500
    );
  }
});

/**
 * 📄 資料更新API (PUT /documents/:id)
 */
app.put("/documents/:id", async (c) => {
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");
  try {
    const body = await c.req.json();
    const { title, category, fileUrl, fileType, fileSize, description, scope, teamId } = body;

    if (id.startsWith("demo-")) {
      return c.json({ success: true, message: "資料を更新しました（デモ）" });
    }

    const currentDoc = await db.select().from(teamDocuments).where(eq(teamDocuments.id, id)).get();
    if (!currentDoc) {
      return c.json({ success: false, error: "指定された資料が見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerMutateOrgOrTeamContent(currentDoc, access)) {
      return c.json({ success: false, error: "資料を更新する権限がありません" }, 403);
    }

    const nextScope: "organization" | "team" =
      scope === "organization" || scope === "team" ? scope : currentDoc.scope;

    let organizationId = currentDoc.organizationId;
    let targetTeamId = currentDoc.teamId;

    if (nextScope === "organization") {
      if (!organizationId && targetTeamId) {
        const team = await db
          .select({ orgId: teams.organizationId })
          .from(teams)
          .where(eq(teams.id, targetTeamId))
          .get();
        organizationId = team?.orgId || null;
      }
      if (
        !organizationId ||
        !canCallerMutateOrgOrTeamContent({ organizationId, teamId: null }, access)
      ) {
        return c.json(
          { success: false, error: "クラブ共通スコープへ変更する権限がありません" },
          403
        );
      }
      targetTeamId = null;
    } else {
      const candidateTeamId =
        typeof teamId === "string" && teamId.trim() ? teamId.trim() : targetTeamId;
      if (!candidateTeamId) {
        return c.json({ success: false, error: "移動先のチームIDが必要です" }, 400);
      }
      if (!canCallerEditTeamScheduleOrManage(access, candidateTeamId)) {
        return c.json(
          { success: false, error: "指定されたチームへ移動・更新する権限がありません" },
          403
        );
      }
      const dstTeam = await db
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.id, candidateTeamId))
        .get();
      if (!dstTeam) {
        return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
      }
      targetTeamId = candidateTeamId;
      organizationId = null;
    }

    const allowedTeamIds = await resolveAllowedTeamIdsForScope(db, {
      teamId: targetTeamId || currentDoc.teamId,
      organizationId: organizationId || currentDoc.organizationId,
    });

    let nextFileUrl = currentDoc.fileUrl;
    if (fileUrl !== undefined && String(fileUrl).trim()) {
      const fileCheck = validateSafeTeamAssetUrl(fileUrl, {
        allowEmpty: false,
        allowedTeamIds,
      });
      if (!fileCheck.ok || !fileCheck.url) {
        return c.json(
          {
            success: false,
            error: fileCheck.ok ? "ファイルURLが必要です" : fileCheck.error,
          },
          400
        );
      }
      nextFileUrl = fileCheck.url;
    }

    if (currentDoc.fileUrl && nextFileUrl !== currentDoc.fileUrl) {
      await deleteR2UrlsSafely(c.env.BUCKET, [currentDoc.fileUrl]);
    }

    await db
      .update(teamDocuments)
      .set({
        title: title ? String(title).trim() : currentDoc.title,
        category: category || currentDoc.category,
        fileUrl: nextFileUrl,
        fileType: fileType || currentDoc.fileType,
        fileSize: fileSize || currentDoc.fileSize,
        description:
          description !== undefined
            ? description
              ? String(description).trim()
              : null
            : currentDoc.description,
        scope: nextScope,
        organizationId: nextScope === "organization" ? organizationId : null,
        teamId: nextScope === "team" ? targetTeamId : null,
      })
      .where(eq(teamDocuments.id, id));

    return c.json({ success: true, message: "資料を更新しました" });
  } catch (error: unknown) {
    console.error("Failed to update document:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "資料の更新に失敗しました",
      },
      500
    );
  }
});

/**
 * 📄 資料削除API (DELETE /documents/:id)
 */
app.delete("/documents/:id", async (c) => {
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");
  try {
    if (id.startsWith("demo-")) {
      return c.json({ success: true, message: "資料を削除しました（デモ）" });
    }

    const currentDoc = await db
      .select()
      .from(teamDocuments)
      .where(eq(teamDocuments.id, id))
      .get();
    if (!currentDoc) {
      return c.json({ success: false, error: "指定された資料が見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerMutateOrgOrTeamContent(currentDoc, access)) {
      return c.json({ success: false, error: "資料を削除する権限がありません" }, 403);
    }

    if (currentDoc.fileUrl?.startsWith("/api/documents/files/")) {
      await deleteR2UrlsSafely(c.env.BUCKET, [currentDoc.fileUrl]);
    }

    await db.delete(teamDocuments).where(eq(teamDocuments.id, id));
    return c.json({ success: true, message: "資料を削除しました" });
  } catch (error: unknown) {
    console.error("Failed to delete document:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "資料の削除に失敗しました",
      },
      500
    );
  }
});

/**
 * ❓ Q&A更新API (PUT /faqs/:id)
 */
app.put("/faqs/:id", async (c) => {
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");
  try {
    const body = await c.req.json();
    const { question, answer, category, scope, teamId } = body;

    if (id.startsWith("demo-")) {
      return c.json({ success: true, message: "Q&Aを更新しました（デモ）" });
    }

    const currentFaq = await db.select().from(teamFaqs).where(eq(teamFaqs.id, id)).get();
    if (!currentFaq) {
      return c.json({ success: false, error: "指定されたQ&Aが見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerMutateOrgOrTeamContent(currentFaq, access)) {
      return c.json({ success: false, error: "Q&Aを更新する権限がありません" }, 403);
    }

    const nextScope: "organization" | "team" =
      scope === "organization" || scope === "team" ? scope : currentFaq.scope;

    let organizationId = currentFaq.organizationId;
    let targetTeamId = currentFaq.teamId;

    if (nextScope === "organization") {
      if (!organizationId && targetTeamId) {
        const team = await db
          .select({ orgId: teams.organizationId })
          .from(teams)
          .where(eq(teams.id, targetTeamId))
          .get();
        organizationId = team?.orgId || null;
      }
      if (
        !organizationId ||
        !canCallerMutateOrgOrTeamContent({ organizationId, teamId: null }, access)
      ) {
        return c.json(
          { success: false, error: "クラブ共通スコープへ変更する権限がありません" },
          403
        );
      }
      targetTeamId = null;
    } else {
      const candidateTeamId =
        typeof teamId === "string" && teamId.trim() ? teamId.trim() : targetTeamId;
      if (!candidateTeamId) {
        return c.json({ success: false, error: "移動先のチームIDが必要です" }, 400);
      }
      if (!canCallerEditTeamScheduleOrManage(access, candidateTeamId)) {
        return c.json(
          { success: false, error: "指定されたチームへ移動・更新する権限がありません" },
          403
        );
      }
      const dstTeam = await db
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.id, candidateTeamId))
        .get();
      if (!dstTeam) {
        return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
      }
      targetTeamId = candidateTeamId;
      organizationId = null;
    }

    await db
      .update(teamFaqs)
      .set({
        question: question ? String(question).trim() : currentFaq.question,
        answer: answer ? String(answer).trim() : currentFaq.answer,
        category: category || currentFaq.category,
        scope: nextScope,
        organizationId: nextScope === "organization" ? organizationId : null,
        teamId: nextScope === "team" ? targetTeamId : null,
      })
      .where(eq(teamFaqs.id, id));

    return c.json({ success: true, message: "Q&Aを更新しました" });
  } catch (error: unknown) {
    console.error("Failed to update faq:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Q&Aの更新に失敗しました",
      },
      500
    );
  }
});

/**
 * ❓ Q&A削除API (DELETE /faqs/:id)
 */
app.delete("/faqs/:id", async (c) => {
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");
  try {
    if (id.startsWith("demo-")) {
      return c.json({ success: true, message: "Q&Aを削除しました（デモ）" });
    }

    const currentFaq = await db
      .select()
      .from(teamFaqs)
      .where(eq(teamFaqs.id, id))
      .get();
    if (!currentFaq) {
      return c.json({ success: false, error: "指定されたQ&Aが見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerMutateOrgOrTeamContent(currentFaq, access)) {
      return c.json({ success: false, error: "Q&Aを削除する権限がありません" }, 403);
    }

    await db.delete(teamFaqs).where(eq(teamFaqs.id, id));
    return c.json({ success: true, message: "Q&Aを削除しました" });
  } catch (error: unknown) {
    console.error("Failed to delete faq:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Q&Aの削除に失敗しました",
      },
      500
    );
  }
});


// ========================================================
// ⚠️ チーム・編成別 注意事項 (Rules / Guidelines) API
// ========================================================

const DEMO_RULES = [
  {
    id: "demo-rule-0",
    category: "match",
    categoryLabel: "試合・遠征",
    title: "公式戦・遠征時の集合厳守とお弁当・補食の準備",
    content: "・公式戦当日は試合開始2時間前集合を原則とし、遅刻・欠席の連絡は集合30分前までに必ず学年幹事へご連絡ください。\n・遠征時のお弁当は消化が良く傷みにくいもの（おにぎり・サンドイッチ等）をご用意ください（ゼリー飲料や塩分補給タブレット等の捕食も推奨）。\n・遠征時のお小遣いは原則2,000円以内とし、財布や貴重品には必ず記名をお願いします。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 0,
    isImportant: true,
    imageUrl: null,
    pdfUrl: null,
    pdfName: null,
  },
  {
    id: "demo-rule-1",
    category: "carpool",
    categoryLabel: "配車・送迎",
    title: "配車時のチャイルドシート着用と車内飲食マナー",
    content: "・小学生未満またはジュニアシートが必要なお子様が同乗する場合は、保護者間で必ず専用シートの貸し借り・装着を行ってください。\n・車内での飲食は原則フタ付きの飲み物（水筒・ペットボトル）のみとし、お菓子やアイス等の車内飲食はご遠慮ください。\n・泥汚れ防止のため、乗車前に靴の泥を落とし、必要に応じてタオル等を座席に敷くようご協力をお願いします。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 1,
    isImportant: true,
    imageUrl: null,
    pdfUrl: null,
    pdfName: null,
  },
  {
    id: "demo-rule-2",
    category: "duty",
    categoryLabel: "当番・保護者",
    title: "お当番の活動服装と救急キット・水分確認",
    content: "・お当番時は動きやすい服装・運動靴でご参加ください（サンダル・ヒール等は怪我防止のため不可）。\n・集合時にチーム救急箱（AED・冷却パック・テーピング・消毒液）の所在と、予備ジャグの水・スポーツドリンク残量をご確認ください。\n・活動中に体調不良（熱中症の初期症状等）が見られる選手がいた場合は、無理をさせず直ちに日陰で休ませ、指導者へ報告してください。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 2,
    isImportant: false,
    imageUrl: null,
    pdfUrl: null,
    pdfName: null,
  },
  {
    id: "demo-rule-3",
    category: "venue",
    categoryLabel: "グラウンド・観戦",
    title: "球場利用時の駐車マナー・喫煙ルールおよびゴミ持ち帰り",
    content: "・各グラウンドごとに指定された駐車可能台数・指定エリアを厳守してください（近隣の商業施設や路上への無断駐車は厳禁です）。\n・球場敷地内および周辺道路は【全面禁煙】です。\n・発生したゴミ（空き缶・ペットボトル・テーピング等）は各自およびチームで必ずすべて持ち帰りをお願いします。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 3,
    isImportant: false,
    imageUrl: null,
    pdfUrl: null,
    pdfName: null,
  },
  {
    id: "demo-rule-4",
    category: "equipment",
    categoryLabel: "用具・ユニフォーム",
    title: "試合用ユニフォームの着こなし規定と忘れ物防止",
    content: "・公式戦・練習試合時は、指定ユニフォーム・帽子・アンダーシャツ・ソックス・ベルトを正しく着用してください。\n・バット・グローブ・ヘルメット・水筒等のすべての持ち物に、必ず油性ペンで【氏名（フルネーム）】を明記してください。\n・ベンチ内での用具整理整頓（バットケース・ヘルメット掛けの活用）を選手自ら徹底するよう指導しています。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 4,
    isImportant: false,
    imageUrl: null,
    pdfUrl: null,
    pdfName: null,
  },
  {
    id: "demo-rule-5",
    category: "safety",
    categoryLabel: "熱中症・安全管理",
    title: "夏期練習時の水分補給（2L以上）と氷嚢持参の徹底",
    content: "・5月〜10月の活動時は、最低2L以上の水分（スポーツドリンク推奨）と、アイシング用の【氷嚢（または保冷剤）】を必ず持参してください。\n・朝の検温を行い、37.0℃以上の発熱や倦怠感・睡眠不足がある場合は無理をせず参加を見合わせてください。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 5,
    isImportant: true,
    imageUrl: null,
    pdfUrl: null,
    pdfName: null,
  },
  {
    id: "demo-rule-6",
    category: "emergency",
    categoryLabel: "雨天・緊急連絡",
    title: "雨天時の活動可否判断基準とLINE連絡タイミング",
    content: "・雨天による活動中止・時間変更の判断は、原則として【当日朝 6:30 まで】にLINEグループにて一斉連絡します。\n・連絡があるまでは各自集合場所へ向かう準備をして待機をお願いします。\n・急な天候悪化により現地で活動打ち切りとなる場合も、速やかにLINEにてお迎え等の連絡を行います。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 6,
    isImportant: false,
    imageUrl: null,
    pdfUrl: null,
    pdfName: null,
  },
];

/**
 * 📷 / 📄 ルール & 注意事項 添付ファイル（画像・PDF）アップロード API (POST /rules/upload)
 */
app.post("/rules/upload", async (c) => {
  try {
    let file: File | null = null;
    let teamId = "";

    try {
      const formData = await c.req.formData();
      const rawFile = formData.get("file");
      if (rawFile instanceof File) file = rawFile;
      const t = formData.get("teamId");
      if (typeof t === "string" && t.trim()) teamId = t.trim();
    } catch {
      const body = await c.req.parseBody();
      const rawFile = body["file"];
      if (rawFile instanceof File) file = rawFile;
      if (typeof body["teamId"] === "string" && body["teamId"].trim()) {
        teamId = body["teamId"].trim();
      }
    }

    if (!teamId || !/^[a-zA-Z0-9_-]{1,64}$/.test(teamId)) {
      return c.json({ success: false, error: "有効なチームIDが指定されていません" }, 400);
    }

    if (teamId !== "demo-team") {
      const access = await resolveCallerTeamAccess(c);
      if (!canCallerEditTeamScheduleOrManage(access, teamId)) {
        return c.json(
          { success: false, error: "このチームへの添付ファイル登録権限がありません" },
          403
        );
      }
    }

    if (!file || !file.name) {
      return c.json({ success: false, error: "ファイルが選択されていません" }, 400);
    }

    const originalName = file.name.trim() || "rule_file";
    const ext = originalName.split(".").pop()?.toLowerCase() || "";
    const ruleAllowedExts: Record<string, { mime: string; isPdf: boolean }> = {
      pdf: { mime: "application/pdf", isPdf: true },
      jpg: { mime: "image/jpeg", isPdf: false },
      jpeg: { mime: "image/jpeg", isPdf: false },
      png: { mime: "image/png", isPdf: false },
      webp: { mime: "image/webp", isPdf: false },
      gif: { mime: "image/gif", isPdf: false },
    };
    const spec = ruleAllowedExts[ext];
    if (!spec) {
      return c.json(
        {
          success: false,
          error: "PDF または画像（JPEG / PNG / WebP / GIF）のみ添付可能です",
        },
        400
      );
    }

    const maxBytes = spec.isPdf ? 20 * 1024 * 1024 : 10 * 1024 * 1024;
    if (!file.size || file.size <= 0 || file.size > maxBytes) {
      return c.json(
        {
          success: false,
          error: spec.isPdf
            ? "PDFファイルは20MB以下にしてください"
            : "画像ファイルは10MB以下にしてください",
        },
        413
      );
    }

    const isPdf = spec.isPdf;
    const mimeType = spec.mime;

    if (teamId === "demo-team") {
      const demoUrl = isPdf
        ? "/api/documents/files/demo-team/sample.pdf"
        : "/liff-logo.png";
      return c.json({
        success: true,
        fileUrl: demoUrl,
        imageUrl: isPdf ? null : demoUrl,
        pdfUrl: isPdf ? demoUrl : null,
        fileName: originalName,
        isPdf,
      });
    }

    // R2バケットへ保存
    if (c.env.BUCKET) {
      const randomToken = crypto.randomUUID().replace(/-/g, "");
      const filename = `rules/${teamId}/${Date.now()}-${randomToken}.${ext}`;
      const safeDispName = encodeURIComponent(originalName.replace(/[\r\n"]/g, "_"));
      const arrayBuffer = await file.arrayBuffer();

      await c.env.BUCKET.put(filename, arrayBuffer, {
        httpMetadata: {
          contentType: mimeType,
          contentDisposition: `inline; filename*=UTF-8''${safeDispName}`,
        },
      });

      const fileUrl = `/api/images/${filename}`;
      return c.json({
        success: true,
        fileUrl,
        imageUrl: isPdf ? null : fileUrl,
        pdfUrl: isPdf ? fileUrl : null,
        fileName: originalName,
        isPdf,
      });
    }

    return c.json({ success: false, error: "R2ストレージが設定されていません" }, 500);
  } catch (error: unknown) {
    console.error("Rules file upload error:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "ファイルのアップロードに失敗しました",
      },
      500
    );
  }
});

/**
 * ⚠️ チーム・編成 ルール & 注意事項 (Rules) 一覧取得API
 */
app.get("/rules", async (c) => {
  await ensureRulesTable(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        rules: DEMO_RULES,
      });
    }

    const currentTeam = await db
      .select({
        id: teams.id,
        organizationId: teams.organizationId,
        teamName: teams.name,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();

    const organizationId = currentTeam?.organizationId;

    const conditions = [];
    if (organizationId) {
      conditions.push(eq(teamRules.organizationId, organizationId));
    }
    conditions.push(eq(teamRules.teamId, teamId));

    const rulesList = await db
      .select({
        id: teamRules.id,
        title: teamRules.title,
        content: teamRules.content,
        category: teamRules.category,
        scope: teamRules.scope,
        priority: teamRules.priority,
        isImportant: teamRules.isImportant,
        imageUrl: teamRules.imageUrl,
        pdfUrl: teamRules.pdfUrl,
        pdfName: teamRules.pdfName,
        createdAt: teamRules.createdAt,
        organizationId: teamRules.organizationId,
        teamId: teamRules.teamId,
      })
      .from(teamRules)
      .where(or(...conditions))
      .orderBy(desc(teamRules.isImportant), asc(teamRules.priority), desc(teamRules.createdAt))
      .all();

    const categoryLabels: Record<string, string> = {
      match: "試合・遠征",
      carpool: "配車・送迎",
      duty: "当番・保護者",
      venue: "グラウンド・観戦",
      equipment: "用具・ユニフォーム",
      safety: "熱中症・安全管理",
      emergency: "雨天・緊急連絡",
      general: "その他・心得",
    };

    const formattedRules = rulesList.map((r) => {
      const isOrg = r.scope === "organization" || !!r.organizationId;
      return {
        id: r.id,
        title: r.title,
        content: r.content,
        category: r.category,
        categoryLabel: categoryLabels[r.category] || "その他",
        scope: (isOrg ? "organization" : "team") as "organization" | "team",
        scopeLabel: isOrg ? "チーム全体" : (currentTeam?.teamName || "編成"),
        priority: r.priority || 0,
        isImportant: toBoolean(r.isImportant, false),
        imageUrl: r.imageUrl || null,
        pdfUrl: r.pdfUrl || null,
        pdfName: r.pdfName || null,
      };
    });

    return c.json({
      success: true,
      isDemo: false,
      rules: formattedRules.length > 0 ? formattedRules : DEMO_RULES,
    });
  } catch (error: unknown) {
    console.error("Failed to load rules:", error);
    return c.json(
      {
        success: false,
        error: "ルール・注意事項の取得に失敗しました",
        rules: [],
      },
      500
    );
  }
});

/**
 * ⚠️ ルール & 注意事項 新規登録API
 */
app.post("/rules", async (c) => {
  await ensureRulesTable(c.env.DB);
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json();
    const { teamId, title, content, category, scope, userId, priority, isImportant, imageUrl, pdfUrl, pdfName } = body;

    if (!teamId || !title || !content) {
      return c.json({ success: false, error: "teamId, title, content are required" }, 400);
    }

    if (teamId === "demo-team") {
      return c.json({ success: true, message: "ルール & 注意事項を登録しました（デモ）" });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerEditTeamScheduleOrManage(access, teamId)) {
      return c.json(
        { success: false, error: "ルール & 注意事項を登録する権限がありません" },
        403
      );
    }

    const currentTeam = await db
      .select({
        id: teams.id,
        organizationId: teams.organizationId,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();
    if (!currentTeam) {
      return c.json({ success: false, error: "対象のチームが見つかりません" }, 404);
    }

    const organizationId = currentTeam.organizationId || null;
    const ruleScope: "organization" | "team" =
      scope === "organization" && organizationId ? "organization" : "team";

    const allowedTeamIds = await resolveAllowedTeamIdsForScope(db, {
      teamId,
      organizationId: ruleScope === "organization" ? organizationId : null,
    });
    const imgCheck = validateSafeTeamAssetUrl(imageUrl, {
      allowEmpty: true,
      allowedTeamIds,
    });
    if (!imgCheck.ok) {
      return c.json({ success: false, error: imgCheck.error }, 400);
    }
    const pdfCheck = validateSafeTeamAssetUrl(pdfUrl, {
      allowEmpty: true,
      allowedTeamIds,
    });
    if (!pdfCheck.ok) {
      return c.json({ success: false, error: pdfCheck.error }, 400);
    }

    await db.insert(teamRules).values({
      id: `rule_${crypto.randomUUID()}`,
      organizationId: ruleScope === "organization" ? organizationId : null,
      teamId: ruleScope === "team" ? teamId : null,
      title: String(title).trim(),
      content: String(content).trim(),
      category: category || "general",
      scope: ruleScope,
      priority: Number(priority) || 0,
      isImportant: toBoolean(isImportant, false),
      imageUrl: imgCheck.url,
      pdfUrl: pdfCheck.url,
      pdfName: pdfName ? String(pdfName).trim() : null,
      createdById: userId || null,
      createdAt: new Date(),
    });

    return c.json({ success: true, message: "ルール & 注意事項を登録しました" });
  } catch (error: unknown) {
    console.error("Failed to create rule:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "ルール & 注意事項の登録に失敗しました",
      },
      500
    );
  }
});

/**
 * ⚠️ ルール & 注意事項 更新API (PUT /rules/:id)
 */
app.put("/rules/:id", async (c) => {
  await ensureRulesTable(c.env.DB);
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");
  try {
    const body = await c.req.json();
    const { title, content, category, scope, teamId, priority, isImportant, imageUrl, pdfUrl, pdfName } = body;

    if (id.startsWith("demo-")) {
      return c.json({ success: true, message: "ルール & 注意事項を更新しました（デモ）" });
    }

    const currentRule = await db.select().from(teamRules).where(eq(teamRules.id, id)).get();
    if (!currentRule) {
      return c.json({ success: false, error: "指定されたルール & 注意事項が見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerMutateOrgOrTeamContent(currentRule, access)) {
      return c.json({ success: false, error: "ルール & 注意事項を更新する権限がありません" }, 403);
    }

    const nextScope: "organization" | "team" =
      scope === "organization" || scope === "team" ? scope : currentRule.scope;

    let organizationId = currentRule.organizationId;
    let targetTeamId = currentRule.teamId;

    if (nextScope === "organization") {
      if (!organizationId && targetTeamId) {
        const team = await db
          .select({ orgId: teams.organizationId })
          .from(teams)
          .where(eq(teams.id, targetTeamId))
          .get();
        organizationId = team?.orgId || null;
      }
      if (
        !organizationId ||
        !canCallerMutateOrgOrTeamContent({ organizationId, teamId: null }, access)
      ) {
        return c.json(
          { success: false, error: "クラブ共通スコープへ変更する権限がありません" },
          403
        );
      }
      targetTeamId = null;
    } else {
      const candidateTeamId =
        typeof teamId === "string" && teamId.trim() ? teamId.trim() : targetTeamId;
      if (!candidateTeamId) {
        return c.json({ success: false, error: "移動先のチームIDが必要です" }, 400);
      }
      if (!canCallerEditTeamScheduleOrManage(access, candidateTeamId)) {
        return c.json(
          { success: false, error: "指定されたチームへ移動・更新する権限がありません" },
          403
        );
      }
      const dstTeam = await db
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.id, candidateTeamId))
        .get();
      if (!dstTeam) {
        return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
      }
      targetTeamId = candidateTeamId;
      organizationId = null;
    }

    const allowedTeamIds = await resolveAllowedTeamIdsForScope(db, {
      teamId: targetTeamId || currentRule.teamId,
      organizationId: organizationId || currentRule.organizationId,
    });

    let nextImageUrl = currentRule.imageUrl;
    if (imageUrl !== undefined) {
      const imgCheck = validateSafeTeamAssetUrl(imageUrl, {
        allowEmpty: true,
        allowedTeamIds,
      });
      if (!imgCheck.ok) {
        return c.json({ success: false, error: imgCheck.error }, 400);
      }
      nextImageUrl = imgCheck.url;
    }

    let nextPdfUrl = currentRule.pdfUrl;
    if (pdfUrl !== undefined) {
      const pdfCheck = validateSafeTeamAssetUrl(pdfUrl, {
        allowEmpty: true,
        allowedTeamIds,
      });
      if (!pdfCheck.ok) {
        return c.json({ success: false, error: pdfCheck.error }, 400);
      }
      nextPdfUrl = pdfCheck.url;
    }

    const replacedUrls: string[] = [];
    if (currentRule.imageUrl && nextImageUrl !== currentRule.imageUrl) {
      replacedUrls.push(currentRule.imageUrl);
    }
    if (currentRule.pdfUrl && nextPdfUrl !== currentRule.pdfUrl) {
      replacedUrls.push(currentRule.pdfUrl);
    }
    if (replacedUrls.length > 0) {
      await deleteR2UrlsSafely(c.env.BUCKET, replacedUrls);
    }

    await db
      .update(teamRules)
      .set({
        title: title ? String(title).trim() : currentRule.title,
        content: content ? String(content).trim() : currentRule.content,
        category: category || currentRule.category,
        scope: nextScope,
        priority: priority !== undefined ? Number(priority) : currentRule.priority,
        isImportant: isImportant !== undefined ? toBoolean(isImportant, false) : currentRule.isImportant,
        imageUrl: nextImageUrl,
        pdfUrl: nextPdfUrl,
        pdfName: pdfName !== undefined ? (pdfName ? String(pdfName).trim() : null) : currentRule.pdfName,
        organizationId: nextScope === "organization" ? organizationId : null,
        teamId: nextScope === "team" ? targetTeamId : null,
      })
      .where(eq(teamRules.id, id));

    return c.json({ success: true, message: "ルール & 注意事項を更新しました" });
  } catch (error: unknown) {
    console.error("Failed to update rule:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "ルール & 注意事項の更新に失敗しました",
      },
      500
    );
  }
});

/**
 * ⚠️ ルール & 注意事項 削除API (DELETE /rules/:id)
 */
app.delete("/rules/:id", async (c) => {
  await ensureRulesTable(c.env.DB);
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");
  try {
    if (id.startsWith("demo-")) {
      return c.json({ success: true, message: "ルール & 注意事項を削除しました（デモ）" });
    }

    const currentRule = await db
      .select()
      .from(teamRules)
      .where(eq(teamRules.id, id))
      .get();
    if (!currentRule) {
      return c.json(
        { success: false, error: "指定されたルール & 注意事項が見つかりません" },
        404
      );
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerMutateOrgOrTeamContent(currentRule, access)) {
      return c.json(
        { success: false, error: "ルール & 注意事項を削除する権限がありません" },
        403
      );
    }

    await deleteR2UrlsSafely(c.env.BUCKET, [
      currentRule.imageUrl?.startsWith("/api/images/rules/")
        ? currentRule.imageUrl
        : null,
      currentRule.pdfUrl?.startsWith("/api/images/rules/")
        ? currentRule.pdfUrl
        : null,
    ]);

    await db.delete(teamRules).where(eq(teamRules.id, id));
    return c.json({ success: true, message: "ルール & 注意事項を削除しました" });
  } catch (error: unknown) {
    console.error("Failed to delete rule:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "ルール & 注意事項の削除に失敗しました",
      },
      500
    );
  }
});

// ==========================================
// 🔗 関連リンク (Links) API エンドポイント
// ==========================================

const DEMO_LINKS = [
  {
    id: "demo-link-1",
    category: "league",
    categoryLabel: "連盟・協会",
    title: "公益財団法人 全日本軟式野球連盟 (JSBB)",
    url: "https://jsbb.or.jp/",
    description: "公認野球規則、全国大会日程、用具規定（JSBBマーク基準）などの公式情報ポータルです。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 0,
    isImportant: true,
    imageUrl: null,
    subLinks: [
      {
        id: "demo-sub-1-1",
        title: "全国大会日程・組み合わせ速報",
        url: "https://jsbb.or.jp/game/",
        note: "高円宮賜杯・全日本学童などの大会情報",
      },
      {
        id: "demo-sub-1-2",
        title: "JSBB公認用具・バット規定案内",
        url: "https://jsbb.or.jp/outline/rule/",
        note: "複合バット・ヘルメット等の使用基準",
      },
    ],
  },
  {
    id: "demo-link-2",
    category: "weather",
    categoryLabel: "天気・暑さ指数",
    title: "環境省 熱中症予防情報サイト (暑さ指数 WBGT速報)",
    url: "https://www.wbgt.env.go.jp/",
    description: "各グラウンド地域のリアルタイムWBGT値（暑さ指数）および活動中止・警戒基準を確認できます。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 1,
    isImportant: true,
    imageUrl: null,
    subLinks: [
      {
        id: "demo-sub-2-1",
        title: "全国の暑さ指数（WBGT）実況・予測",
        url: "https://www.wbgt.env.go.jp/wbgt_data.php",
        note: "グラウンド最寄り観測地点の確認用",
      },
    ],
  },
  {
    id: "demo-link-3",
    category: "weather",
    categoryLabel: "天気・暑さ指数",
    title: "雨雲レーダー・ピンポイント天気 (Yahoo!天気)",
    url: "https://weather.yahoo.co.jp/weather/zoomradar/",
    description: "今後の降雨・降雪予想、雷雲の接近予測がリアルタイムで確認できます。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 2,
    isImportant: false,
    imageUrl: null,
    subLinks: [
      {
        id: "demo-sub-3-1",
        title: "落雷・雷レーダー予測",
        url: "https://weather.yahoo.co.jp/weather/zoomradar/lightning/",
        note: "雷鳴時の中断・避難判断に活用",
      },
    ],
  },
  {
    id: "demo-link-4",
    category: "sns",
    categoryLabel: "公式SNS・HP",
    title: "チーム公式 Instagram (活動写真・ハイライト)",
    url: "https://www.instagram.com/",
    description: "試合風景、イベント写真、練習動画を随時更新中！ぜひフォロー＆いいねをお願いします。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 3,
    isImportant: true,
    imageUrl: null,
    subLinks: [],
  },
  {
    id: "demo-link-5",
    category: "grounds",
    categoryLabel: "球場・施設予約",
    title: "自治体 公共スポーツ施設 予約システム",
    url: "https://www.city.sports-reserve.jp/",
    description: "グラウンド・体育館の空き状況確認および施設予約の公式ポータルです。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 4,
    isImportant: false,
    imageUrl: null,
    subLinks: [
      {
        id: "demo-sub-5-1",
        title: "空き状況照会（ログイン不要）",
        url: "https://www.city.sports-reserve.jp/availability",
        note: "今週末のグラウンド空き枠確認",
      },
      {
        id: "demo-sub-5-2",
        title: "雨天キャンセル・利用案内",
        url: "https://www.city.sports-reserve.jp/guide",
        note: "当日朝の還付・取消手続きルール",
      },
    ],
  },
  {
    id: "demo-link-6",
    category: "partner",
    categoryLabel: "提携・ショップ",
    title: "ベースボールプロショップ (チーム指定用品店)",
    url: "https://www.baseball-shop-sample.com/",
    description: "指定ユニフォーム・ヘルメット・グラブのメンテナンス・割引購入が可能です。",
    scope: "organization",
    scopeLabel: "チーム全体",
    priority: 5,
    isImportant: false,
    imageUrl: null,
    subLinks: [],
  },
];

/**
 * 📷 関連リンク ロゴ/画像アップロード API (POST /links/upload)
 */
app.post("/links/upload", async (c) => {
  try {
    let file: File | null = null;
    let teamId = "";

    try {
      const formData = await c.req.formData();
      const rawFile = formData.get("file");
      if (rawFile instanceof File) file = rawFile;
      const t = formData.get("teamId");
      if (typeof t === "string" && t.trim()) teamId = t.trim();
    } catch {
      const body = await c.req.parseBody();
      const rawFile = body["file"];
      if (rawFile instanceof File) file = rawFile;
      if (typeof body["teamId"] === "string" && body["teamId"].trim()) {
        teamId = body["teamId"].trim();
      }
    }

    if (!teamId || !/^[a-zA-Z0-9_-]{1,64}$/.test(teamId)) {
      return c.json({ success: false, error: "有効なチームIDが指定されていません" }, 400);
    }

    if (teamId !== "demo-team") {
      const access = await resolveCallerTeamAccess(c);
      if (!canCallerEditTeamScheduleOrManage(access, teamId)) {
        return c.json(
          { success: false, error: "このチームへの画像アップロード権限がありません" },
          403
        );
      }
    }

    if (!file || !file.name) {
      return c.json({ success: false, error: "ファイルが選択されていません" }, 400);
    }

    if (!file.size || file.size <= 0 || file.size > 10 * 1024 * 1024) {
      return c.json(
        { success: false, error: "画像ファイルは10MB以下にしてください" },
        413
      );
    }

    const originalName = file.name.trim() || "link_image.jpg";
    const ext = originalName.split(".").pop()?.toLowerCase() || "";
    const linkImgMimes: Record<string, string> = {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      gif: "image/gif",
    };
    const mimeType = linkImgMimes[ext];
    if (!mimeType) {
      return c.json(
        {
          success: false,
          error: "JPEG / PNG / WebP / GIF 形式の画像のみアップロード可能です",
        },
        400
      );
    }

    if (teamId === "demo-team") {
      return c.json({ success: true, imageUrl: "/liff-logo.png" });
    }

    if (c.env.BUCKET) {
      const randomToken = crypto.randomUUID().replace(/-/g, "");
      const filename = `links/${teamId}/${Date.now()}-${randomToken}.${ext}`;
      const arrayBuffer = await file.arrayBuffer();

      await c.env.BUCKET.put(filename, arrayBuffer, {
        httpMetadata: { contentType: mimeType },
      });

      const imageUrl = `/api/images/${filename}`;
      return c.json({ success: true, imageUrl });
    }

    return c.json({ success: false, error: "R2ストレージが設定されていません" }, 500);
  } catch (error: unknown) {
    console.error("Links image upload error:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "画像のアップロードに失敗しました",
      },
      500
    );
  }
});

/**
 * 🔗 関連リンク (Links) 一覧取得API
 */
app.get("/links", async (c) => {
  await ensureLinksTable(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        links: DEMO_LINKS,
      });
    }

    const currentTeam = await db
      .select({
        id: teams.id,
        organizationId: teams.organizationId,
        teamName: teams.name,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();

    const organizationId = currentTeam?.organizationId;

    const conditions = [];
    if (organizationId) {
      conditions.push(eq(teamLinks.organizationId, organizationId));
    }
    conditions.push(eq(teamLinks.teamId, teamId));

    const linksList = await db
      .select({
        id: teamLinks.id,
        title: teamLinks.title,
        url: teamLinks.url,
        description: teamLinks.description,
        category: teamLinks.category,
        scope: teamLinks.scope,
        priority: teamLinks.priority,
        isImportant: teamLinks.isImportant,
        imageUrl: teamLinks.imageUrl,
        subLinks: teamLinks.subLinks,
        createdAt: teamLinks.createdAt,
        organizationId: teamLinks.organizationId,
        teamId: teamLinks.teamId,
      })
      .from(teamLinks)
      .where(or(...conditions))
      .orderBy(desc(teamLinks.isImportant), asc(teamLinks.priority), desc(teamLinks.createdAt))
      .all();

    const categoryLabels: Record<string, string> = {
      league: "連盟・協会",
      tournament: "大会・速報",
      sns: "公式SNS・HP",
      grounds: "球場・施設予約",
      weather: "天気・暑さ指数",
      partner: "提携・ショップ",
      other: "その他・お役立ち",
    };

    const formattedLinks = linksList.map((l) => {
      const isOrg = l.scope === "organization" || !!l.organizationId;
      return {
        id: l.id,
        title: l.title,
        url: l.url,
        description: l.description || "",
        category: l.category,
        categoryLabel: categoryLabels[l.category] || "その他",
        scope: (isOrg ? "organization" : "team") as "organization" | "team",
        scopeLabel: isOrg ? "チーム全体" : (currentTeam?.teamName || "編成"),
        priority: l.priority || 0,
        isImportant: toBoolean(l.isImportant, false),
        imageUrl: l.imageUrl || null,
        subLinks: parseSubLinksJson(l.subLinks),
      };
    });

    return c.json({
      success: true,
      isDemo: false,
      links: formattedLinks.length > 0 ? formattedLinks : DEMO_LINKS,
    });
  } catch (error: unknown) {
    console.error("Failed to load links:", error);
    return c.json(
      {
        success: false,
        error: "関連リンクの取得に失敗しました",
        links: [],
      },
      500
    );
  }
});

/**
 * 🔗 関連リンク 新規登録API
 */
app.post("/links", async (c) => {
  await ensureLinksTable(c.env.DB);
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json();
    const {
      teamId,
      title,
      url,
      description,
      category,
      scope,
      userId,
      priority,
      isImportant,
      imageUrl,
      subLinks,
    } = body;

    if (!teamId || !title || !url) {
      return c.json({ success: false, error: "teamId, title, url are required" }, 400);
    }

    const subLinksCheck = validateAndNormalizeSubLinksInput(subLinks);
    if (!subLinksCheck.ok) {
      return c.json({ success: false, error: subLinksCheck.error }, 400);
    }

    if (teamId === "demo-team") {
      return c.json({ success: true, message: "関連リンクを登録しました（デモ）" });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerEditTeamScheduleOrManage(access, teamId)) {
      return c.json(
        { success: false, error: "関連リンクを登録する権限がありません" },
        403
      );
    }

    const urlCheck = validateSafeHttpUrl(url, { allowEmpty: false });
    if (!urlCheck.ok || !urlCheck.url) {
      return c.json(
        {
          success: false,
          error: urlCheck.ok ? "URLを入力してください" : urlCheck.error,
        },
        400
      );
    }

    const currentTeam = await db
      .select({
        id: teams.id,
        organizationId: teams.organizationId,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();
    if (!currentTeam) {
      return c.json({ success: false, error: "対象のチームが見つかりません" }, 404);
    }

    const organizationId = currentTeam.organizationId || null;
    const linkScope: "organization" | "team" =
      scope === "organization" && organizationId ? "organization" : "team";

    const allowedTeamIds = await resolveAllowedTeamIdsForScope(db, {
      teamId,
      organizationId: linkScope === "organization" ? organizationId : null,
    });
    const imgCheck = validateSafeTeamAssetUrl(imageUrl, {
      allowEmpty: true,
      allowedTeamIds,
    });
    if (!imgCheck.ok) {
      return c.json({ success: false, error: imgCheck.error }, 400);
    }

    await db.insert(teamLinks).values({
      id: `link_${crypto.randomUUID()}`,
      organizationId: linkScope === "organization" ? organizationId : null,
      teamId: linkScope === "team" ? teamId : null,
      title: String(title).trim(),
      url: urlCheck.url,
      description: description ? String(description).trim() : null,
      category: category || "other",
      scope: linkScope,
      priority: Number(priority) || 0,
      isImportant: toBoolean(isImportant, false),
      imageUrl: imgCheck.url,
      subLinks: serializeSubLinksJson(subLinksCheck.subLinks),
      createdById: userId || null,
      createdAt: new Date(),
    });

    return c.json({ success: true, message: "関連リンクを登録しました" });
  } catch (error: unknown) {
    console.error("Failed to create link:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error ? error.message : "関連リンクの登録に失敗しました",
      },
      500
    );
  }
});

/**
 * 🔗 関連リンク 更新API (PUT /links/:id)
 */
app.put("/links/:id", async (c) => {
  await ensureLinksTable(c.env.DB);
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");
  try {
    const body = await c.req.json();
    const {
      title,
      url,
      description,
      category,
      scope,
      teamId,
      priority,
      isImportant,
      imageUrl,
      subLinks,
    } = body;

    let nextSubLinksJson: string | null | undefined = undefined;
    if (subLinks !== undefined) {
      const subLinksCheck = validateAndNormalizeSubLinksInput(subLinks);
      if (!subLinksCheck.ok) {
        return c.json({ success: false, error: subLinksCheck.error }, 400);
      }
      nextSubLinksJson = serializeSubLinksJson(subLinksCheck.subLinks);
    }

    if (id.startsWith("demo-")) {
      return c.json({ success: true, message: "関連リンクを更新しました（デモ）" });
    }

    const currentLink = await db.select().from(teamLinks).where(eq(teamLinks.id, id)).get();
    if (!currentLink) {
      return c.json({ success: false, error: "指定された関連リンクが見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerMutateOrgOrTeamContent(currentLink, access)) {
      return c.json(
        { success: false, error: "関連リンクを更新する権限がありません" },
        403
      );
    }

    let sanitizedUrl = currentLink.url;
    if (url !== undefined && String(url).trim()) {
      const urlCheck = validateSafeHttpUrl(String(url), { allowEmpty: false });
      if (!urlCheck.ok || !urlCheck.url) {
        return c.json(
          {
            success: false,
            error: urlCheck.ok ? "URLを入力してください" : urlCheck.error,
          },
          400
        );
      }
      sanitizedUrl = urlCheck.url;
    }

    const nextScope: "organization" | "team" =
      scope === "organization" || scope === "team" ? scope : currentLink.scope;

    let organizationId = currentLink.organizationId;
    let targetTeamId = currentLink.teamId;

    if (nextScope === "organization") {
      if (!organizationId && targetTeamId) {
        const team = await db
          .select({ orgId: teams.organizationId })
          .from(teams)
          .where(eq(teams.id, targetTeamId))
          .get();
        organizationId = team?.orgId || null;
      }
      if (
        !organizationId ||
        !canCallerMutateOrgOrTeamContent({ organizationId, teamId: null }, access)
      ) {
        return c.json(
          { success: false, error: "クラブ共通スコープへ変更する権限がありません" },
          403
        );
      }
      targetTeamId = null;
    } else {
      const candidateTeamId =
        typeof teamId === "string" && teamId.trim() ? teamId.trim() : targetTeamId;
      if (!candidateTeamId) {
        return c.json({ success: false, error: "移動先のチームIDが必要です" }, 400);
      }
      if (!canCallerEditTeamScheduleOrManage(access, candidateTeamId)) {
        return c.json(
          { success: false, error: "指定されたチームへ移動・更新する権限がありません" },
          403
        );
      }
      const dstTeam = await db
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.id, candidateTeamId))
        .get();
      if (!dstTeam) {
        return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
      }
      targetTeamId = candidateTeamId;
      organizationId = null;
    }

    const allowedTeamIds = await resolveAllowedTeamIdsForScope(db, {
      teamId: targetTeamId || currentLink.teamId,
      organizationId: organizationId || currentLink.organizationId,
    });

    let nextLinkImageUrl = currentLink.imageUrl;
    if (imageUrl !== undefined) {
      const imgCheck = validateSafeTeamAssetUrl(imageUrl, {
        allowEmpty: true,
        allowedTeamIds,
      });
      if (!imgCheck.ok) {
        return c.json({ success: false, error: imgCheck.error }, 400);
      }
      nextLinkImageUrl = imgCheck.url;
    }

    if (currentLink.imageUrl && nextLinkImageUrl !== currentLink.imageUrl) {
      await deleteR2UrlsSafely(c.env.BUCKET, [currentLink.imageUrl]);
    }

    await db
      .update(teamLinks)
      .set({
        title: title ? String(title).trim() : currentLink.title,
        url: sanitizedUrl,
        description:
          description !== undefined
            ? description
              ? String(description).trim()
              : null
            : currentLink.description,
        category: category || currentLink.category,
        scope: nextScope,
        priority: priority !== undefined ? Number(priority) : currentLink.priority,
        isImportant: isImportant !== undefined ? toBoolean(isImportant, false) : currentLink.isImportant,
        imageUrl: nextLinkImageUrl,
        subLinks:
          nextSubLinksJson !== undefined ? nextSubLinksJson : currentLink.subLinks,
        organizationId: nextScope === "organization" ? organizationId : null,
        teamId: nextScope === "team" ? targetTeamId : null,
      })
      .where(eq(teamLinks.id, id));

    return c.json({ success: true, message: "関連リンクを更新しました" });
  } catch (error: unknown) {
    console.error("Failed to update link:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error ? error.message : "関連リンクの更新に失敗しました",
      },
      500
    );
  }
});

/**
 * 🗑️ 関連リンク 削除API (DELETE /links/:id)
 */
app.delete("/links/:id", async (c) => {
  await ensureLinksTable(c.env.DB);
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");
  try {
    if (id.startsWith("demo-")) {
      return c.json({ success: true, message: "関連リンクを削除しました（デモ）" });
    }

    const currentLink = await db
      .select()
      .from(teamLinks)
      .where(eq(teamLinks.id, id))
      .get();
    if (!currentLink) {
      return c.json(
        { success: false, error: "指定された関連リンクが見つかりません" },
        404
      );
    }

    const access = await resolveCallerTeamAccess(c);
    if (!canCallerMutateOrgOrTeamContent(currentLink, access)) {
      return c.json(
        { success: false, error: "関連リンクを削除する権限がありません" },
        403
      );
    }

    if (currentLink.imageUrl?.startsWith("/api/images/links/")) {
      await deleteR2UrlsSafely(c.env.BUCKET, [currentLink.imageUrl]);
    }

    await db.delete(teamLinks).where(eq(teamLinks.id, id));
    return c.json({ success: true, message: "関連リンクを削除しました" });
  } catch (error: unknown) {
    console.error("Failed to delete link:", error);
    return c.json(
      {
        success: false,
        error:
          error instanceof Error ? error.message : "関連リンクの削除に失敗しました",
      },
      500
    );
  }
});

/**
 * 🛡️ IT管理者ダッシュボード情報取得API (GET /admin/dashboard)
 */
app.get("/admin/dashboard", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");
  const userId = c.req.query("userId");
  const envMapsKey =
    (c.env.GOOGLE_MAPS_API_KEY || "").trim() ||
    (c.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim() ||
    null;
  const adminLiffId = c.env.NEXT_PUBLIC_LIFF_ID || c.env.LIFF_ID || "";
  const adminMiniAppUrl =
    c.env.NEXT_PUBLIC_LINE_MINIAPP_URL || c.env.LINE_MINIAPP_URL || "";

  // 1. デモモードまたはチーム未指定時のフォールバック（環境変数APIキーは絶対に露出させない）
  if (!teamId || teamId === "demo-team") {
    return c.json({
      success: true,
      isDemo: true,
      canManage: true,
      myRole: "admin",
      liffId: adminLiffId,
      miniAppUrl: adminMiniAppUrl,
      googleMapsApiKey: null,
      googleMapsKeySource: "none",
      team: {
        id: "demo-team",
        name: DEMO_TEAM.name,
        orgName: DEMO_TEAM.orgName,
        logoImageUrl: DEMO_TEAM.logoImageUrl,
        inviteCode: "DEMO2026",
      },
      stats: {
        pendingCount: 2,
        activeCount: 18,
        playerCount: 14,
      },
      pendingRequests: [
        {
          memberId: "demo-pending-1",
          userId: "demo-req-u1",
          name: "鈴木 健一",
          nameKana: "スズキ ケンイチ",
          memberType: "father",
          phone: "090-1234-5678",
          email: "kenichi.suzuki@example.com",
          joinedAt: "2026-10-24T14:30:00Z",
          role: "pending",
        },
        {
          memberId: "demo-pending-2",
          userId: "demo-req-u2",
          name: "佐藤 美咲",
          nameKana: "サトウ ミサキ",
          memberType: "mother",
          phone: "080-9876-5432",
          email: "misaki.sato@example.com",
          joinedAt: "2026-10-25T08:15:00Z",
          role: "pending",
        },
      ],
      activeMembers: [
        {
          memberId: "demo-mem-1",
          userId: "user-1",
          name: "田中 監督",
          nameKana: "タナカ カントク",
          role: "manager",
          subRoles: ["scorer"],
          memberType: "staff",
          subLabel: "監督",
          phone: "090-0000-1111",
          isLineLinked: true,
          isOrgWide: true,
          orgMemberKey: "demo-org-key-1",
          isAttendanceTarget: true,
          attendanceGroup: "auto",
          linkedSquadStates: [
            {
              teamId: "demo-team-b",
              teamName: "2026年度 Bチーム（低学年）",
              year: 2026,
              tier: "Bチーム",
              memberId: "demo-mem-b-1",
              isAttendanceTarget: false,
              canManage: true,
            },
          ],
          linkedChildren: [],
          selfPlayerId: null,
          selfPlayerName: null,
          playerUniformNumber: null,
        },
        {
          memberId: "demo-mem-2",
          userId: "user-2",
          name: "山田 IT担当",
          nameKana: "ヤマダ アイティ",
          role: "admin",
          subRoles: ["parent"],
          memberType: "staff",
          subLabel: "1班",
          phone: "090-0000-2222",
          isLineLinked: true,
          isOrgWide: true,
          orgMemberKey: "demo-org-key-2",
          isAttendanceTarget: false,
          attendanceGroup: "none",
          linkedSquadStates: [
            {
              teamId: "demo-team-b",
              teamName: "2026年度 Bチーム（低学年）",
              year: 2026,
              tier: "Bチーム",
              memberId: "demo-mem-b-2",
              isAttendanceTarget: false,
              canManage: true,
            },
          ],
          linkedChildren: [
            {
              id: "demo-p-1",
              name: "山田 健太",
              nameKana: "ヤマダ ケンタ",
              uniformNumber: "6",
            },
          ],
          selfPlayerId: null,
          selfPlayerName: null,
          playerUniformNumber: null,
        },
        {
          memberId: "demo-mem-3",
          userId: "user-3",
          name: "高橋 コーチ",
          nameKana: "タカハシ コーチ",
          role: "coach",
          subRoles: ["parent", "scorer"],
          memberType: "staff",
          subLabel: "1班",
          phone: "090-0000-3333",
          isLineLinked: true,
          isOrgWide: false,
          orgMemberKey: null,
          isAttendanceTarget: true,
          attendanceGroup: "staff",
          linkedSquadStates: [],
          linkedChildren: [
            {
              id: "demo-p-2",
              name: "高橋 陸",
              nameKana: "タカハシ リク",
              uniformNumber: "1",
            },
          ],
          selfPlayerId: null,
          selfPlayerName: null,
          playerUniformNumber: null,
        },
        {
          memberId: "demo-mem-4",
          userId: null,
          name: "伊藤 父母会長",
          nameKana: "イトウ フボカイチョウ",
          role: "parent",
          subRoles: ["staff"],
          memberType: "parent",
          subLabel: "2班",
          phone: "090-0000-4444",
          isLineLinked: false,
          isOrgWide: false,
          orgMemberKey: null,
          isAttendanceTarget: true,
          attendanceGroup: "auto",
          linkedSquadStates: [],
          linkedChildren: [
            {
              id: "demo-p-3",
              name: "伊藤 蒼",
              nameKana: "イトウ アオイ",
              uniformNumber: "2",
            },
          ],
          selfPlayerId: null,
          selfPlayerName: null,
          playerUniformNumber: null,
        },
        {
          memberId: "demo-mem-5",
          userId: "user-5",
          name: "鈴木 母",
          nameKana: "スズキ ハハ",
          role: "parent",
          subRoles: [],
          memberType: "parent",
          subLabel: "1班",
          phone: "",
          isLineLinked: true,
          isOrgWide: false,
          orgMemberKey: null,
          isAttendanceTarget: true,
          attendanceGroup: "auto",
          linkedSquadStates: [],
          linkedChildren: [
            {
              id: "demo-p-4",
              name: "鈴木 翔太",
              nameKana: "スズキ ショウタ",
              uniformNumber: "10",
            },
            {
              id: "demo-p-5",
              name: "鈴木 陽太",
              nameKana: "スズキ ヒナタ",
              uniformNumber: "18",
            },
          ],
          selfPlayerId: null,
          selfPlayerName: null,
          playerUniformNumber: null,
        },
        {
          memberId: "demo-mem-6",
          userId: "user-6",
          name: "佐藤 父",
          nameKana: "サトウ チチ",
          role: "parent",
          subRoles: [],
          memberType: "parent",
          subLabel: "2班",
          phone: "",
          isLineLinked: true,
          isOrgWide: false,
          orgMemberKey: null,
          isAttendanceTarget: true,
          attendanceGroup: "auto",
          linkedSquadStates: [],
          linkedChildren: [
            {
              id: "demo-p-6",
              name: "佐藤 蓮",
              nameKana: "サトウ レン",
              uniformNumber: "8",
            },
          ],
          selfPlayerId: null,
          selfPlayerName: null,
          playerUniformNumber: null,
        },
        {
          memberId: "demo-mem-7",
          userId: "user-7",
          name: "鈴木 翔太",
          nameKana: "スズキ ショウタ",
          role: "player",
          subRoles: [],
          memberType: "player",
          subLabel: "",
          phone: "",
          isLineLinked: true,
          isOrgWide: false,
          orgMemberKey: null,
          isAttendanceTarget: true,
          attendanceGroup: "auto",
          linkedSquadStates: [],
          linkedChildren: [],
          selfPlayerId: "demo-p-4",
          selfPlayerName: "鈴木 翔太",
          playerUniformNumber: "10",
        },
      ],
      siblingSquads: [
        {
          id: "demo-team",
          name: "2026年度 Aチーム",
          year: 2026,
          tier: "Aチーム",
          isCurrent: true,
          canManage: true,
        },
        {
          id: "demo-team-b",
          name: "2026年度 Bチーム（低学年）",
          year: 2026,
          tier: "Bチーム",
          isCurrent: false,
          canManage: true,
        },
      ],
      rosterPlayers: [
        {
          id: "demo-p-2",
          name: "高橋 陸",
          nameKana: "タカハシ リク",
          uniformNumber: "1",
          linkedUserId: null,
          linkedMemberId: null,
          linkedMemberName: null,
        },
        {
          id: "demo-p-3",
          name: "伊藤 蒼",
          nameKana: "イトウ アオイ",
          uniformNumber: "2",
          linkedUserId: null,
          linkedMemberId: null,
          linkedMemberName: null,
        },
        {
          id: "demo-p-1",
          name: "山田 健太",
          nameKana: "ヤマダ ケンタ",
          uniformNumber: "6",
          linkedUserId: null,
          linkedMemberId: null,
          linkedMemberName: null,
        },
        {
          id: "demo-p-6",
          name: "佐藤 蓮",
          nameKana: "サトウ レン",
          uniformNumber: "8",
          linkedUserId: null,
          linkedMemberId: null,
          linkedMemberName: null,
        },
        {
          id: "demo-p-4",
          name: "鈴木 翔太",
          nameKana: "スズキ ショウタ",
          uniformNumber: "10",
          linkedUserId: "user-7",
          linkedMemberId: "demo-mem-7",
          linkedMemberName: "鈴木 翔太",
        },
        {
          id: "demo-p-5",
          name: "鈴木 陽太",
          nameKana: "スズキ ヒナタ",
          uniformNumber: "18",
          linkedUserId: null,
          linkedMemberId: null,
          linkedMemberName: null,
        },
      ],
      presetDutyGroups: ["1班", "2班", "3班", "4班"],
      roleSettings: [
        { role: "manager", customLabel: "監督・代表" },
        { role: "staff", customLabel: "事務局・役員" },
      ],
      roleDefinitions: parseTeamRoleDefinitions(null, [
        { role: "manager", customLabel: "監督・代表" },
        { role: "staff", customLabel: "事務局・役員" },
      ]),
    });
  }

  try {
    await ensureAllSchemasOnce(c.env.DB);

    // 2. チーム情報の取得
    const targetTeam = await db
      .select({
        id: teams.id,
        name: teams.name,
        organizationId: teams.organizationId,
        orgName: organizations.name,
        orgLogoImageUrl: organizations.logoImageUrl,
        orgGoogleMapsApiKey: organizations.googleMapsApiKey,
        createdBy: teams.createdBy,
        memberSubLabels: teams.memberSubLabels,
        scheduleSettings: teams.scheduleSettings,
        rolePermissionsJson: teams.rolePermissionsJson,
      })
      .from(teams)
      .leftJoin(organizations, eq(teams.organizationId, organizations.id))
      .where(eq(teams.id, teamId))
      .get();

    if (!targetTeam) {
      return c.json({ success: false, error: "チームが見つかりません" }, 404);
    }

    // 3. ユーザーの所属・管理権限チェック（確定済みアカウントID・創設者・組織OWNER/ADMIN・SYSTEM_ADMIN・カスタム管理役職を含む）
    const access = await resolveCallerTeamAccess(c, [userId]);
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

    // 4. メンバー一覧・選手名簿・親子紐付け・役職カスタム呼称・同一クラブ他編成を並列取得
    const [allMembers, playersList, relationRows, roleRows, rawOrgSquads] = await Promise.all([
      db
        .select({
          memberId: teamMembers.id,
          userId: teamMembers.userId,
          name: teamMembers.name,
          nameKana: teamMembers.nameKana,
          memberType: teamMembers.memberType,
          phone: teamMembers.phone,
          email: teamMembers.email,
          role: teamMembers.role,
          subRoles: teamMembers.subRoles,
          isOrgWide: teamMembers.isOrgWide,
          orgMemberKey: teamMembers.orgMemberKey,
          isAttendanceTarget: teamMembers.isAttendanceTarget,
          attendanceGroup: teamMembers.attendanceGroup,
          status: teamMembers.status,
          joinedAt: teamMembers.joinedAt,
        })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId))
        .orderBy(desc(teamMembers.joinedAt))
        .all(),
      db
        .select({
          id: players.id,
          name: players.name,
          nameKana: players.nameKana,
          uniformNumber: players.uniformNumber,
          userId: players.userId,
          isActive: players.isActive,
        })
        .from(players)
        .where(eq(players.teamId, teamId))
        .all(),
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
        .select({
          role: teamRoleSettings.role,
          customLabel: teamRoleSettings.customLabel,
        })
        .from(teamRoleSettings)
        .where(eq(teamRoleSettings.teamId, teamId))
        .all()
        .catch(() => [] as Array<{ role: string; customLabel: string }>),
      targetTeam.organizationId
        ? db
            .select({
              id: teams.id,
              name: teams.name,
              year: teams.year,
              tier: teams.tier,
              sortOrder: teams.sortOrder,
              createdAt: teams.createdAt,
            })
            .from(teams)
            .where(eq(teams.organizationId, targetTeam.organizationId))
            .orderBy(desc(teams.year), desc(teams.createdAt))
            .all()
            .catch(
              () =>
                [] as Array<{
                  id: string;
                  name: string;
                  year: number;
                  tier: string | null;
                  sortOrder: number | null;
                  createdAt: Date | null;
                }>
            )
        : Promise.resolve(
            [] as Array<{
              id: string;
              name: string;
              year: number;
              tier: string | null;
              sortOrder: number | null;
              createdAt: Date | null;
            }>
          ),
    ]);

    const roleDefinitions = parseTeamRoleDefinitions(
      targetTeam.rolePermissionsJson,
      roleRows
    );
    const validRoleSet = new Set<string>(
      roleDefinitions.map((d) => d.role.toLowerCase())
    );
    const rolePriority: Record<string, number> = {};
    for (const def of roleDefinitions) {
      rolePriority[def.role.toLowerCase()] = def.priority;
    }

    const candidateUserIds = access.candidateUserIds;
    let myRole = "viewer";
    let parsedSubRoles: string[] = [];

    if (candidateUserIds.length > 0) {
      const idMatches = allMembers.filter(
        (m) =>
          m.status === "active" &&
          Boolean(m.userId && candidateUserIds.includes(m.userId))
      );

      const myMembership =
        idMatches.find(
          (m) =>
            evaluateEffectiveRolePermissions(
              m.role,
              parseSubRolesList(m.subRoles),
              roleDefinitions
            ).canManageTeam
        ) || idMatches[0];

      if (myMembership) {
        myRole = (myMembership.role || "viewer").toLowerCase();
        parsedSubRoles = parseSubRolesList(myMembership.subRoles).map((s) =>
          s.toLowerCase()
        );
        if (canManageSystem(myRole, parsedSubRoles)) {
          myRole = "admin";
        }
      }
    }

    const isFounder = Boolean(
      targetTeam.createdBy && candidateUserIds.includes(targetTeam.createdBy)
    );
    const canManage =
      isFounder ||
      access.isSystemAdmin ||
      access.canManageTeamId(teamId) ||
      evaluateEffectiveRolePermissions(myRole, parsedSubRoles, roleDefinitions)
        .canManageTeam;

    if (
      canManage &&
      (myRole === "viewer" || myRole === "parent" || myRole === "player") &&
      !evaluateEffectiveRolePermissions(myRole, parsedSubRoles, roleDefinitions)
        .canManageTeam
    ) {
      myRole = "admin";
    }

    const orgMapsKey = (targetTeam.orgGoogleMapsApiKey || "").trim() || null;
    const effectiveMapsKey = envMapsKey || orgMapsKey;
    const mapsKeySource: "env" | "org" | "none" = envMapsKey
      ? "env"
      : orgMapsKey
      ? "org"
      : "none";

    // 🌐 同一クラブ内の編成一覧 ＆ チーム全体連携メンバーの他編成出欠対象状態を一括取得（N+1ゼロ）
    const siblingSquads: SiblingSquadSummary[] = sortSquadsByCustomOrder(
      rawOrgSquads.filter((sq) => sq.id === teamId || access.canAccessTeam(sq.id))
    ).map((sq) => ({
      id: sq.id,
      name: sq.name,
      year: sq.year || new Date().getFullYear(),
      tier: sq.tier || null,
      isCurrent: sq.id === teamId,
      canManage:
        sq.id === teamId
          ? canManage
          : access.isSystemAdmin || access.canManageTeamId(sq.id),
    }));
    const squadSummaryById = new Map(siblingSquads.map((sq) => [sq.id, sq]));
    const otherSquadIds = siblingSquads
      .filter((sq) => !sq.isCurrent)
      .map((sq) => sq.id);
    const orgMemberKeysInCurrent = Array.from(
      new Set(
        allMembers
          .filter(
            (m) =>
              m.status === "active" &&
              isMemberOrgWideFlag(m) &&
              Boolean(m.orgMemberKey)
          )
          .map((m) => m.orgMemberKey as string)
      )
    );
    const linkedStatesByOrgKey = new Map<string, LinkedSquadMemberState[]>();
    if (canManage && otherSquadIds.length > 0 && orgMemberKeysInCurrent.length > 0) {
      for (let i = 0; i < orgMemberKeysInCurrent.length; i += 80) {
        const keyChunk = orgMemberKeysInCurrent.slice(i, i + 80);
        const siblingRows = await db
          .select({
            id: teamMembers.id,
            teamId: teamMembers.teamId,
            orgMemberKey: teamMembers.orgMemberKey,
            isAttendanceTarget: teamMembers.isAttendanceTarget,
            attendanceGroup: teamMembers.attendanceGroup,
            status: teamMembers.status,
          })
          .from(teamMembers)
          .where(
            and(
              inArray(teamMembers.teamId, otherSquadIds),
              inArray(teamMembers.orgMemberKey, keyChunk)
            )
          )
          .all()
          .catch(() => []);
        for (const sr of siblingRows) {
          if (!sr.orgMemberKey || sr.status === "rejected") continue;
          const sqMeta = squadSummaryById.get(sr.teamId);
          if (!sqMeta) continue;
          const list = linkedStatesByOrgKey.get(sr.orgMemberKey) || [];
          list.push({
            teamId: sr.teamId,
            teamName: sqMeta.name,
            year: sqMeta.year,
            tier: sqMeta.tier,
            memberId: sr.id,
            isAttendanceTarget: isMemberAttendanceTargetFlag(sr),
            canManage: sqMeta.canManage,
          });
          linkedStatesByOrgKey.set(sr.orgMemberKey, list);
        }
      }
    }

    // 5. サブラベル・当番班プリセット・親子紐付けのパース
    let subLabelsMap: Record<string, string> = {};
    try {
      if (targetTeam.memberSubLabels) {
        subLabelsMap = JSON.parse(targetTeam.memberSubLabels) as Record<
          string,
          string
        >;
      }
    } catch {}

    let presetDutyGroups: string[] = [];
    try {
      if (targetTeam.scheduleSettings) {
        const parsedSched = JSON.parse(targetTeam.scheduleSettings) as {
          dutyGroups?: unknown;
        };
        if (Array.isArray(parsedSched?.dutyGroups)) {
          presetDutyGroups = parsedSched.dutyGroups
            .map((g) => String(g || "").trim())
            .filter(Boolean)
            .slice(0, 16);
        }
      }
    } catch {}

    const playerById = new Map<
      string,
      { id: string; name: string; nameKana: string; uniformNumber: string }
    >();
    const selfPlayerByUserId = new Map<
      string,
      { id: string; name: string; uniformNumber: string }
    >();
    for (const p of playersList) {
      playerById.set(p.id, {
        id: p.id,
        name: p.name || "",
        nameKana: p.nameKana || "",
        uniformNumber: p.uniformNumber || "",
      });
      if (p.userId && p.isActive !== false) {
        selfPlayerByUserId.set(p.userId, {
          id: p.id,
          name: p.name || "",
          uniformNumber: p.uniformNumber || "",
        });
      }
    }

    const activeMemberByUserId = new Map<
      string,
      { memberId: string; name: string }
    >();
    for (const m of allMembers) {
      if (m.status === "active" && m.userId && !activeMemberByUserId.has(m.userId)) {
        activeMemberByUserId.set(m.userId, {
          memberId: m.memberId,
          name: m.name || "名称未設定",
        });
      }
    }

    const rosterPlayers = playersList
      .filter((p) => p.isActive !== false)
      .map((p) => {
        const linkedMem = p.userId ? activeMemberByUserId.get(p.userId) : undefined;
        return {
          id: p.id,
          name: p.name || "",
          nameKana: p.nameKana || "",
          uniformNumber: p.uniformNumber || "",
          linkedUserId: p.userId || null,
          linkedMemberId: linkedMem?.memberId || null,
          linkedMemberName: linkedMem?.name || null,
        };
      })
      .sort((a, b) =>
        a.uniformNumber.localeCompare(b.uniformNumber, "ja", { numeric: true })
      );

    const childrenByParentId = new Map<
      string,
      Array<{ id: string; name: string; nameKana: string; uniformNumber: string }>
    >();
    for (const rel of relationRows) {
      const child = playerById.get(rel.childId);
      if (!child) continue;
      const list = childrenByParentId.get(rel.parentId) || [];
      if (!list.some((c) => c.id === child.id)) {
        list.push(child);
      }
      childrenByParentId.set(rel.parentId, list);
    }
    for (const [, list] of childrenByParentId) {
      list.sort((a, b) =>
        a.uniformNumber.localeCompare(b.uniformNumber, "ja", { numeric: true })
      );
    }

    const parseMemberSubRoles = (
      raw: string | null | undefined,
      primaryRole: string
    ): string[] => {
      return Array.from(
        new Set(
          parseSubRolesList(raw)
            .map((s) => s.toLowerCase())
            .filter((s) => validRoleSet.has(s) && s !== primaryRole)
        )
      );
    };

    const pendingRequests = allMembers
      .filter((m) => m.status === "pending")
      .map((m) => ({
        memberId: m.memberId,
        userId: m.userId,
        name: m.name,
        nameKana: m.nameKana,
        memberType: m.memberType,
        phone: m.phone,
        email: m.email,
        role: m.role,
        status: m.status,
        joinedAt: m.joinedAt
          ? new Date(m.joinedAt).toISOString()
          : new Date().toISOString(),
      }));

    const activeMembers = allMembers
      .filter((m) => m.status === "active")
      .map((m) => {
        const normRole = (m.role || "parent").toLowerCase();
        const safeRole = validRoleSet.has(normRole) ? normRole : "parent";
        const linkedChildren = childrenByParentId.get(m.memberId) || [];
        const selfPlayer = m.userId ? selfPlayerByUserId.get(m.userId) : undefined;
        const orgWide = isMemberOrgWideFlag(m);
        const orgKey = m.orgMemberKey || null;
        return {
          memberId: m.memberId,
          userId: m.userId,
          name: m.name || "名称未設定",
          nameKana: m.nameKana || "",
          memberType: m.memberType || "parent",
          phone: m.phone || "",
          email: m.email || "",
          role: safeRole,
          subRoles: parseMemberSubRoles(m.subRoles, safeRole),
          subLabel: subLabelsMap[m.memberId] || "",
          isLineLinked: Boolean(m.userId),
          isOrgWide: orgWide,
          orgMemberKey: orgKey,
          isAttendanceTarget: isMemberAttendanceTargetFlag(m),
          attendanceGroup: normalizeAttendanceGroupOverride(
            m.attendanceGroup,
            m.isAttendanceTarget
          ),
          linkedSquadStates:
            orgWide && orgKey ? linkedStatesByOrgKey.get(orgKey) || [] : [],
          joinedAt: m.joinedAt ? new Date(m.joinedAt).toISOString() : undefined,
          linkedChildren,
          selfPlayerId: selfPlayer?.id || null,
          selfPlayerName: selfPlayer?.name || null,
          playerUniformNumber: selfPlayer?.uniformNumber || null,
        };
      })
      .sort((a, b) => {
        const pa = rolePriority[a.role] ?? 99;
        const pb = rolePriority[b.role] ?? 99;
        if (pa !== pb) return pa - pb;
        return a.name.localeCompare(b.name, "ja");
      });

    return c.json({
      success: true,
      isDemo: false,
      canManage,
      myRole,
      liffId: adminLiffId,
      miniAppUrl: adminMiniAppUrl,
      googleMapsApiKey: canManage && mapsKeySource === "org" ? effectiveMapsKey : null,
      googleMapsKeySource: canManage ? mapsKeySource : "none",
      team: {
        id: targetTeam.id,
        name: `${targetTeam.orgName ? `${targetTeam.orgName} ` : ""}${targetTeam.name}`.trim(),
        orgName: targetTeam.orgName || targetTeam.name,
        shortName: targetTeam.name,
        logoImageUrl: targetTeam.orgLogoImageUrl || undefined,
        inviteCode: canManage ? targetTeam.id : "",
      },
      stats: {
        pendingCount: canManage ? pendingRequests.length : 0,
        activeCount: activeMembers.length,
        playerCount: playersList.filter((p) => p.isActive !== false).length,
      },
      pendingRequests: canManage ? pendingRequests : [],
      activeMembers: canManage ? activeMembers : [],
      siblingSquads: canManage ? siblingSquads : [],
      rosterPlayers: canManage ? rosterPlayers : [],
      presetDutyGroups: canManage ? presetDutyGroups : [],
      roleSettings: roleDefinitions
        .filter((d) => !d.isBuiltin || Boolean(d.customLabel))
        .map((d) => ({
          role: d.role,
          customLabel: d.isBuiltin ? d.customLabel : d.label,
        })),
      roleDefinitions,
    });
  } catch (error: unknown) {
    console.error("Failed to load admin dashboard:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "データの取得に失敗しました",
      },
      500
    );
  }
});

/**
 * 🛡️ 参加申請の承認・却下実行API (POST /admin/requests/action)
 */
app.post("/admin/requests/action", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      memberId?: string;
      action?: string;
      role?: string;
      subRoles?: string[];
      subLabel?: string;
      childIds?: string[];
      selfPlayerId?: string | null;
      isOrgWide?: boolean;
      isAttendanceTarget?: boolean;
      attendanceGroup?: string;
      defaultOtherSquadsAttendanceTarget?: boolean;
    };
    const { teamId, memberId, action, role: rawRole = "parent" } = body;

    if (!teamId || !memberId || !action) {
      return c.json({ success: false, error: "パラメーターが不足しています" }, 400);
    }

    if (teamId === "demo-team" || memberId.startsWith("demo-")) {
      return c.json({
        success: true,
        message: action === "approve" ? "参加申請を承認しました（デモ）" : "参加申請を却下しました（デモ）",
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canManageTeamId(teamId)) {
      return c.json({ success: false, error: "管理者権限がありません" }, 403);
    }

    if (action === "approve") {
      const [tRow, targetMemberRow] = await Promise.all([
        db
          .select({
            organizationId: teams.organizationId,
            rolePermissionsJson: teams.rolePermissionsJson,
            memberSubLabels: teams.memberSubLabels,
          })
          .from(teams)
          .where(eq(teams.id, teamId))
          .get(),
        db
          .select({
            id: teamMembers.id,
            userId: teamMembers.userId,
            name: teamMembers.name,
            nameKana: teamMembers.nameKana,
            phone: teamMembers.phone,
            email: teamMembers.email,
            avatarUrl: teamMembers.avatarUrl,
            memberType: teamMembers.memberType,
            orgMemberKey: teamMembers.orgMemberKey,
          })
          .from(teamMembers)
          .where(and(eq(teamMembers.id, memberId), eq(teamMembers.teamId, teamId)))
          .get(),
      ]);

      const roleDefs = parseTeamRoleDefinitions(
        tRow?.rolePermissionsJson,
        null
      );
      const validSet = new Set(roleDefs.map((d) => d.role.toLowerCase()));
      const normalizedRole = rawRole.trim().toLowerCase();
      const safeRole = validSet.has(normalizedRole) ? normalizedRole : "parent";
      const safeSubRoles = Array.isArray(body.subRoles)
        ? Array.from(
            new Set(
              body.subRoles
                .map((s) => String(s || "").trim().toLowerCase())
                .filter((s) => validSet.has(s) && s !== safeRole)
            )
          )
        : [];

      const nextIsOrgWide = body.isOrgWide === true;
      let nextStoredAttendanceGroup: string | null = null;
      let nextIsAttendanceTarget = true;
      if (body.attendanceGroup !== undefined) {
        nextStoredAttendanceGroup = toStoredAttendanceGroup(
          normalizeAttendanceGroupOverride(body.attendanceGroup)
        );
        nextIsAttendanceTarget = nextStoredAttendanceGroup !== "none";
      } else if (typeof body.isAttendanceTarget === "boolean") {
        nextIsAttendanceTarget = body.isAttendanceTarget;
        nextStoredAttendanceGroup = body.isAttendanceTarget ? null : "none";
      }
      const nextOrgMemberKey = nextIsOrgWide
        ? targetMemberRow?.orgMemberKey || crypto.randomUUID()
        : null;
      const resolvedMemberType =
        safeRole === "player"
          ? "player"
          : targetMemberRow?.memberType || "parent";

      const approveUpdate: Partial<typeof teamMembers.$inferInsert> = {
        status: "active",
        role: safeRole,
        isOrgWide: nextIsOrgWide,
        orgMemberKey: nextOrgMemberKey,
        isAttendanceTarget: nextIsAttendanceTarget,
        attendanceGroup: nextStoredAttendanceGroup,
      };
      if (safeSubRoles.length > 0) {
        approveUpdate.subRoles = JSON.stringify(safeSubRoles);
      }
      if (safeRole === "player") {
        approveUpdate.memberType = "player";
      }

      await db
        .update(teamMembers)
        .set(approveUpdate)
        .where(and(eq(teamMembers.id, memberId), eq(teamMembers.teamId, teamId)));

      if (body.subLabel !== undefined && body.subLabel.trim()) {
        let currentMap: Record<string, string> = {};
        try {
          if (tRow?.memberSubLabels) {
            currentMap = JSON.parse(tRow.memberSubLabels) as Record<
              string,
              string
            >;
          }
        } catch {}
        currentMap[memberId] = body.subLabel.trim();
        await db
          .update(teams)
          .set({ memberSubLabels: JSON.stringify(currentMap) })
          .where(eq(teams.id, teamId));
      }

      await syncAdminMemberPlayerLinks(db, {
        teamId,
        memberId,
        memberUserId: targetMemberRow?.userId,
        memberName: targetMemberRow?.name || "メンバー",
        childIds: body.childIds,
        selfPlayerId: body.selfPlayerId,
      });

      if (nextIsOrgWide && nextOrgMemberKey && targetMemberRow) {
        await syncOrgWideMemberAcrossSiblingSquads(db, {
          organizationId: tRow?.organizationId,
          source: {
            id: memberId,
            teamId,
            userId: targetMemberRow.userId,
            name: targetMemberRow.name || "メンバー",
            nameKana: targetMemberRow.nameKana || null,
            memberType: resolvedMemberType,
            phone: targetMemberRow.phone || null,
            email: targetMemberRow.email || null,
            avatarUrl: targetMemberRow.avatarUrl || null,
            role: safeRole,
            subRoles: safeSubRoles,
            orgMemberKey: nextOrgMemberKey,
            attendanceGroup: nextStoredAttendanceGroup,
          },
          access,
          defaultOtherSquadsAttendanceTarget:
            body.defaultOtherSquadsAttendanceTarget === true,
        });
      }

      invalidateCallerTeamAccessBurstCache();
      return c.json({ success: true, message: "参加申請を承認しました" });
    } else {
      await db
        .delete(teamMembers)
        .where(and(eq(teamMembers.id, memberId), eq(teamMembers.teamId, teamId)));

      invalidateCallerTeamAccessBurstCache();
      return c.json({ success: true, message: "参加申請を却下しました" });
    }
  } catch (error: unknown) {
    console.error("Failed to execute request action:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "処理に失敗しました",
      },
      500
    );
  }
});

/**
 * 🛡️ メンバーの役割・班更新API (POST /admin/members/update)
 */
app.post("/admin/members/update", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      memberId?: string;
      role?: string;
      subLabel?: string;
    };
    const { teamId, memberId, role, subLabel } = body;

    if (!teamId || !memberId) {
      return c.json({ success: false, error: "パラメーターが不足しています" }, 400);
    }

    if (teamId === "demo-team" || memberId.startsWith("demo-")) {
      return c.json({ success: true, message: "設定を更新しました（デモ）" });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canManageTeamId(teamId)) {
      return c.json({ success: false, error: "管理者権限がありません" }, 403);
    }

    if (role) {
      const tRow = await db
        .select({ rolePermissionsJson: teams.rolePermissionsJson })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get();
      const roleDefs = parseTeamRoleDefinitions(
        tRow?.rolePermissionsJson,
        null
      );
      const validSet = new Set(roleDefs.map((d) => d.role.toLowerCase()));
      const normalizedRole = role.trim().toLowerCase();
      if (!validSet.has(normalizedRole)) {
        return c.json({ success: false, error: "無効なロールが指定されました" }, 400);
      }
      await db
        .update(teamMembers)
        .set({ role: normalizedRole })
        .where(and(eq(teamMembers.id, memberId), eq(teamMembers.teamId, teamId)));
      invalidateCallerTeamAccessBurstCache();
    }

    if (subLabel !== undefined) {
      const teamRow = await db.select({ memberSubLabels: teams.memberSubLabels }).from(teams).where(eq(teams.id, teamId)).get();
      let currentMap: Record<string, string> = {};
      try {
        if (teamRow?.memberSubLabels) {
          currentMap = JSON.parse(teamRow.memberSubLabels) as Record<string, string>;
        }
      } catch {}

      if (subLabel) {
        currentMap[memberId] = subLabel.trim();
      } else {
        delete currentMap[memberId];
      }

      await db
        .update(teams)
        .set({ memberSubLabels: JSON.stringify(currentMap) })
        .where(eq(teams.id, teamId));
    }

    return c.json({ success: true, message: "メンバー情報を更新しました" });
  } catch (error: unknown) {
    console.error("Failed to update member:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "更新に失敗しました",
      },
      500
    );
  }
});

/**
 * 🔗 メンバー統合（マージ）実行API (POST /admin/members/merge)
 * 手動登録メンバーとLINE等で参加承認されたアカウントを1つに合流・統合
 */
app.post("/admin/members/merge", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      targetMemberId?: string;
      sourceMemberId?: string;
    };
    const { teamId, targetMemberId, sourceMemberId } = body;

    if (!teamId || !targetMemberId || !sourceMemberId) {
      return c.json({ success: false, error: "統合対象のメンバーが正しく指定されていません" }, 400);
    }

    if (targetMemberId === sourceMemberId) {
      return c.json({ success: false, error: "同じメンバー同士を統合することはできません" }, 400);
    }

    // デモモード時のフォールバック
    if (teamId === "demo-team" || targetMemberId.startsWith("demo-") || sourceMemberId.startsWith("demo-")) {
      return c.json({
        success: true,
        message: "メンバーを正常に統合しました（デモ）",
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canManageTeamId(teamId)) {
      return c.json({ success: false, error: "管理者権限がありません" }, 403);
    }

    const target = await db.select().from(teamMembers).where(and(eq(teamMembers.id, targetMemberId), eq(teamMembers.teamId, teamId))).get();
    const source = await db.select().from(teamMembers).where(and(eq(teamMembers.id, sourceMemberId), eq(teamMembers.teamId, teamId))).get();

    if (!target) return c.json({ success: false, error: "統合先のメンバーが見つかりません" }, 404);
    if (!source) return c.json({ success: false, error: "統合元のメンバーが見つかりません" }, 404);

    // 🛡️ 統合後のユーザーIDは当該チーム内レコードの統合のみとし、グローバル認証 `account` テーブルへの書き込みは厳禁
    const resolvedUserId: string | null = target.userId || source.userId || null;

    // 1. 🔗 親子関係の統合 (parentChildRelations)
    const sourceRelations = await db.select().from(parentChildRelations)
      .where(and(eq(parentChildRelations.teamId, teamId), eq(parentChildRelations.parentId, sourceMemberId))).all();
    for (const rel of sourceRelations) {
      const existing = await db.select().from(parentChildRelations)
        .where(and(eq(parentChildRelations.teamId, teamId), eq(parentChildRelations.parentId, targetMemberId), eq(parentChildRelations.childId, rel.childId))).get();
      if (existing) {
        await db.delete(parentChildRelations).where(eq(parentChildRelations.id, rel.id));
      } else {
        await db.update(parentChildRelations).set({ parentId: targetMemberId }).where(eq(parentChildRelations.id, rel.id));
      }
    }

    // 2. 📊 出欠記録の統合 (attendances)
    const sourceAttendances = await db.select().from(attendances)
      .where(eq(attendances.memberId, sourceMemberId)).all();
    for (const att of sourceAttendances) {
      const targetAtt = await db.select().from(attendances)
        .where(and(eq(attendances.eventId, att.eventId), eq(attendances.memberId, targetMemberId))).get();
      if (targetAtt) {
        if (targetAtt.status === 'pending' && att.status !== 'pending') {
          await db.update(attendances).set({
            status: att.status,
            comment: att.comment || targetAtt.comment,
            selectedGroupId: att.selectedGroupId || targetAtt.selectedGroupId,
            hasCar: att.hasCar || targetAtt.hasCar,
            carId: att.carId || targetAtt.carId,
            userId: resolvedUserId,
            updatedAt: new Date(),
          }).where(eq(attendances.id, targetAtt.id));
        }
        await db.delete(attendances).where(eq(attendances.id, att.id));
      } else {
        await db.update(attendances).set({
          memberId: targetMemberId,
          userId: resolvedUserId,
        }).where(eq(attendances.id, att.id));
      }
    }

    // 3. 🚗 登録車両の統合 (memberCars)
    await db.update(memberCars).set({ ownerId: targetMemberId })
      .where(and(eq(memberCars.teamId, teamId), eq(memberCars.ownerId, sourceMemberId)));
    await db.update(memberCars).set({ ownerId2: targetMemberId })
      .where(and(eq(memberCars.teamId, teamId), eq(memberCars.ownerId2, sourceMemberId)));

    // 4. 🚙 配車ドライバーの統合 (eventCarpools)
    await db.update(eventCarpools).set({ driverId: targetMemberId })
      .where(eq(eventCarpools.driverId, sourceMemberId));

    // 5. 👥 配車同乗者の統合 (eventCarpoolRiders)
    const sourceRiders = await db.select().from(eventCarpoolRiders)
      .where(eq(eventCarpoolRiders.memberId, sourceMemberId)).all();
    for (const rider of sourceRiders) {
      const existing = await db.select().from(eventCarpoolRiders)
        .where(and(eq(eventCarpoolRiders.carpoolId, rider.carpoolId), eq(eventCarpoolRiders.memberId, targetMemberId))).get();
      if (existing) {
        await db.delete(eventCarpoolRiders).where(eq(eventCarpoolRiders.id, rider.id));
      } else {
        await db.update(eventCarpoolRiders).set({ memberId: targetMemberId }).where(eq(eventCarpoolRiders.id, rider.id));
      }
    }

    // 6. 🏷️ チームグループ所属の統合 (teamGroupMembers)
    const sourceGroupMembers = await db.select().from(teamGroupMembers)
      .where(eq(teamGroupMembers.teamMemberId, sourceMemberId)).all();
    for (const tgm of sourceGroupMembers) {
      const existing = await db.select().from(teamGroupMembers)
        .where(and(eq(teamGroupMembers.groupId, tgm.groupId), eq(teamGroupMembers.teamMemberId, targetMemberId))).get();
      if (existing) {
        await db.delete(teamGroupMembers).where(eq(teamGroupMembers.id, tgm.id));
      } else {
        await db.update(teamGroupMembers).set({ teamMemberId: targetMemberId }).where(eq(teamGroupMembers.id, tgm.id));
      }
    }

    // 7. 📦 用具積載担当・デフォルト担当者の統合 (eventEquipments / teamEquipments)
    await db.update(eventEquipments).set({ responsibleMemberId: targetMemberId })
      .where(eq(eventEquipments.responsibleMemberId, sourceMemberId));
    await db
      .update(teamEquipments)
      .set({ defaultMemberId: targetMemberId })
      .where(
        and(
          eq(teamEquipments.teamId, teamId),
          eq(teamEquipments.defaultMemberId, sourceMemberId)
        )
      )
      .catch(() => null);

    // 7b. ⚖️ 審判プロフィール台帳の統合 (teamUmpireProfiles)
    try {
      const sourceUmpire = await db
        .select()
        .from(teamUmpireProfiles)
        .where(
          and(
            eq(teamUmpireProfiles.teamId, teamId),
            eq(teamUmpireProfiles.memberId, sourceMemberId)
          )
        )
        .get();
      if (sourceUmpire) {
        const targetUmpire = await db
          .select()
          .from(teamUmpireProfiles)
          .where(
            and(
              eq(teamUmpireProfiles.teamId, teamId),
              eq(teamUmpireProfiles.memberId, targetMemberId)
            )
          )
          .get();
        if (targetUmpire) {
          await db
            .delete(teamUmpireProfiles)
            .where(eq(teamUmpireProfiles.id, sourceUmpire.id));
        } else {
          await db
            .update(teamUmpireProfiles)
            .set({
              memberId: targetMemberId,
              memberName: target.name || sourceUmpire.memberName,
            })
            .where(eq(teamUmpireProfiles.id, sourceUmpire.id));
        }
      }
    } catch {
      // optional umpire table
    }

    // 7c. 📢 お知らせ既読スタンプの統合 (teamNoticeReads)
    try {
      const sourceReads = await db
        .select()
        .from(teamNoticeReads)
        .where(
          and(
            eq(teamNoticeReads.teamId, teamId),
            eq(teamNoticeReads.memberId, sourceMemberId)
          )
        )
        .all();
      for (const sr of sourceReads) {
        const existingRead = await db
          .select({ id: teamNoticeReads.id })
          .from(teamNoticeReads)
          .where(
            and(
              eq(teamNoticeReads.noticeId, sr.noticeId),
              eq(teamNoticeReads.memberId, targetMemberId)
            )
          )
          .get();
        if (existingRead) {
          await db.delete(teamNoticeReads).where(eq(teamNoticeReads.id, sr.id));
        } else {
          await db
            .update(teamNoticeReads)
            .set({
              memberId: targetMemberId,
              userId: resolvedUserId || sr.userId,
            })
            .where(eq(teamNoticeReads.id, sr.id));
        }
      }
    } catch {
      // optional notice reads table
    }

    // 7d. 💴 集金明細の統合・未納重複クリーンアップ (teamFeeRecords: targetType = 'member')
    try {
      const sourceFees = await db
        .select()
        .from(teamFeeRecords)
        .where(
          and(
            eq(teamFeeRecords.teamId, teamId),
            eq(teamFeeRecords.targetType, "member"),
            eq(teamFeeRecords.targetId, sourceMemberId)
          )
        )
        .all();
      for (const sf of sourceFees) {
        const targetFee = await db
          .select()
          .from(teamFeeRecords)
          .where(
            and(
              eq(teamFeeRecords.feeEventId, sf.feeEventId),
              eq(teamFeeRecords.targetType, "member"),
              eq(teamFeeRecords.targetId, targetMemberId)
            )
          )
          .get();
        if (targetFee) {
          if (targetFee.status === "unpaid" && sf.status !== "unpaid") {
            await db
              .update(teamFeeRecords)
              .set({
                status: sf.status,
                paymentMethod: sf.paymentMethod,
                payerNote: sf.payerNote || targetFee.payerNote,
                reportedAt: sf.reportedAt,
                reportedByUserId: sf.reportedByUserId,
                reportedByName: sf.reportedByName,
                confirmedAt: sf.confirmedAt,
                confirmedByUserId: sf.confirmedByUserId,
                confirmedByName: sf.confirmedByName,
                adminNote: sf.adminNote || targetFee.adminNote,
                updatedAt: new Date(),
              })
              .where(eq(teamFeeRecords.id, targetFee.id));
          }
          await db.delete(teamFeeRecords).where(eq(teamFeeRecords.id, sf.id));
        } else {
          await db
            .update(teamFeeRecords)
            .set({
              targetId: targetMemberId,
              targetName: target.name || sf.targetName,
              updatedAt: new Date(),
            })
            .where(eq(teamFeeRecords.id, sf.id));
        }
      }
    } catch {
      // optional fee ledger table
    }

    // 8. 👤 ターゲットメンバーの更新 (userId, contact, status, org-wide sync)
    const newAvatar = target.avatarUrl || source.avatarUrl || null;
    const newPhone = target.phone || source.phone || null;
    const newEmail = target.email || source.email || null;
    const newNameKana = target.nameKana || source.nameKana || null;
    const mergedIsOrgWide =
      isMemberOrgWideFlag(target) || isMemberOrgWideFlag(source);
    const mergedOrgMemberKey = mergedIsOrgWide
      ? target.orgMemberKey || source.orgMemberKey || crypto.randomUUID()
      : null;

    await db.update(teamMembers).set({
      userId: resolvedUserId,
      avatarUrl: newAvatar,
      phone: newPhone,
      email: newEmail,
      nameKana: newNameKana,
      isOrgWide: mergedIsOrgWide,
      orgMemberKey: mergedOrgMemberKey,
      status: 'active',
    }).where(eq(teamMembers.id, targetMemberId));

    if (mergedIsOrgWide && mergedOrgMemberKey) {
      await syncOrgWideMemberProfileFields(db, {
        currentTeamId: teamId,
        orgMemberKey: mergedOrgMemberKey,
        userId: resolvedUserId,
        name: target.name || source.name || null,
        nameKana: newNameKana,
        phone: newPhone,
        email: newEmail,
        avatarUrl: newAvatar,
      });
    }

    // 9. 🏷️ チームの並び順・班サブラベル設定からの旧IDクリーンアップ＆引き継ぎ
    try {
      const teamCfg = await db
        .select({
          memberSortOrder: teams.memberSortOrder,
          memberSubLabels: teams.memberSubLabels,
        })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get();

      if (teamCfg) {
        const teamUpdates: { memberSortOrder?: string; memberSubLabels?: string } = {};

        if (teamCfg.memberSubLabels) {
          try {
            const subMap = JSON.parse(teamCfg.memberSubLabels) as Record<string, string>;
            if (sourceMemberId in subMap) {
              if (!subMap[targetMemberId] && subMap[sourceMemberId]) {
                subMap[targetMemberId] = subMap[sourceMemberId];
              }
              delete subMap[sourceMemberId];
              teamUpdates.memberSubLabels = JSON.stringify(subMap);
            }
          } catch {}
        }

        if (teamCfg.memberSortOrder) {
          try {
            const orderMap = JSON.parse(teamCfg.memberSortOrder) as Record<string, string[]>;
            let orderChanged = false;
            for (const grpKey of Object.keys(orderMap)) {
              const arr = orderMap[grpKey];
              if (Array.isArray(arr) && arr.includes(sourceMemberId)) {
                orderChanged = true;
                if (arr.includes(targetMemberId)) {
                  orderMap[grpKey] = arr.filter((id) => id !== sourceMemberId);
                } else {
                  orderMap[grpKey] = arr.map((id) => (id === sourceMemberId ? targetMemberId : id));
                }
              }
            }
            if (orderChanged) {
              teamUpdates.memberSortOrder = JSON.stringify(orderMap);
            }
          } catch {}
        }

        if (Object.keys(teamUpdates).length > 0) {
          await db.update(teams).set(teamUpdates).where(eq(teams.id, teamId));
        }
      }
    } catch (cfgErr) {
      console.warn("Team config cleanup on merge warning:", cfgErr);
    }

    // 10. 🗑️ 統合元メンバー（重複した参加レコード）の削除
    await db.delete(teamMembers).where(eq(teamMembers.id, sourceMemberId));
    invalidateCallerTeamAccessBurstCache();

    return c.json({
      success: true,
      message: `「${target.name || 'メンバー'}」に「${source.name || 'アカウント'}」を正常に統合しました！`,
    });
  } catch (error: unknown) {
    console.error("Failed to merge members:", error);
    return c.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "メンバー統合に失敗しました",
      },
      500
    );
  }
});

// ==========================================
// 👤 個人プロフィール設定・親子紐付け・マイカー登録 API
// ==========================================

async function resolveProfileMember(
  c: { env: WorkerEnv; req: { raw: Request } },
  db: ReturnType<typeof drizzle>,
  params: {
    teamId: string;
    memberId?: string | null;
    userId?: string | null;
    userName?: string | null;
    createIfMissing?: boolean;
    initialName?: string | null;
    initialMemberType?: string | null;
  }
) {
  const {
    teamId,
    memberId,
    userName,
    createIfMissing = false,
    initialName,
    initialMemberType,
  } = params;

  const access = await resolveCallerTeamAccess(
    c as Context<{ Bindings: WorkerEnv }>
  );
  if (
    createIfMissing &&
    teamId !== "demo-team" &&
    (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId))
  ) {
    return null;
  }
  const sessionUser = access.sessionUser;
  const candidateIds = access.candidateUserIds;

  // `user` テーブル整合性付きの有効な userId 確保（連携済みの正規 Better-Auth ID を優先）
  let validUserId: string | null = null;
  const prioritizedUserIds = [
    ...candidateIds.filter((id) => !id.startsWith("U")),
    ...candidateIds.filter((id) => id.startsWith("U")),
  ];
  for (const uid of prioritizedUserIds) {
    try {
      const userExists = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, uid))
        .get();
      if (userExists) {
        validUserId = userExists.id;
        break;
      }
    } catch {}
  }

  const preferredUid =
    sessionUser?.id || (access.primaryUserId ? access.primaryUserId : null);

  if (!validUserId && preferredUid && createIfMissing) {
    try {
      await db.insert(user).values({
        id: preferredUid,
        name: (
          initialName ||
          access.primaryUserName ||
          userName ||
          sessionUser?.name ||
          "LINEユーザー"
        ).trim(),
        email: `${preferredUid}@line.user`,
        emailVerified: false,
        role: "GUEST",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      validUserId = preferredUid;
    } catch {
      validUserId = null;
    }
  }

  let foundMember: typeof teamMembers.$inferSelect | undefined;

  // 1. userId / account双方向連携による照合（正規の非 tm_ ID を最優先）
  if (candidateIds.length > 0) {
    const matchedByUid = await db
      .select()
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.teamId, teamId),
          or(...candidateIds.map((uid) => eq(teamMembers.userId, uid)))
        )
      )
      .all();
    const activeMatched = matchedByUid.filter(
      (m) => m.status === "active" || !m.status
    );
    foundMember =
      activeMatched.find((m) => !m.id.startsWith("tm_")) ||
      activeMatched[0] ||
      matchedByUid[0];
  }

  // 🛡️ 未連携レコードの自動照合・紐付けは、いかなる管理・編集権限も持たない一般ロール（parent/player/viewer）のみに厳格限定
  const teamRoleRow = !foundMember
    ? await db
        .select({ rolePermissionsJson: teams.rolePermissionsJson })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get()
    : undefined;
  const teamRoleDefs = !foundMember
    ? parseTeamRoleDefinitions(teamRoleRow?.rolePermissionsJson, null)
    : null;
  const isNonPrivilegedUnlinkedMember = (
    m: typeof teamMembers.$inferSelect
  ): boolean => {
    if (m.userId || m.status === "pending") return false;
    const subRoles = parseSubRolesList(m.subRoles);
    if (canManageTeam(m.role, subRoles)) return false;
    const perms = evaluateEffectiveRolePermissions(
      m.role,
      subRoles,
      teamRoleDefs
    );
    return !(
      perms.canManageTeam ||
      perms.canManageOps ||
      perms.canManagePlayers ||
      perms.canEditScore ||
      perms.canEditSchedule ||
      perms.canEditCarpool
    );
  };

  // 2. memberId 明示指定（管理者が指定した場合、または userId未連携の非特権一般メンバーキャッシュ照合）
  if (!foundMember && memberId && memberId.trim() && !memberId.startsWith("demo-")) {
    const byId = await db
      .select()
      .from(teamMembers)
      .where(
        and(eq(teamMembers.teamId, teamId), eq(teamMembers.id, memberId.trim()))
      )
      .get();
    if (byId) {
      const isOwnLinked = Boolean(byId.userId && candidateIds.includes(byId.userId));
      const isSafeUnlinked = isNonPrivilegedUnlinkedMember(byId);
      if (isOwnLinked || access.canManageTeamId(teamId) || isSafeUnlinked) {
        foundMember = byId;
      }
    }
  }

  // 3. 名前照合（所属認可済みチーム内の userId 未連携・非特権一般メンバー限定。coach/scorer/staff/管理枠の横取りは厳禁）
  const searchNames = [
    initialName,
    access.primaryUserName,
    userName,
    sessionUser?.name,
  ];
  if (!foundMember && searchNames.some((s) => Boolean(s?.trim()))) {
    const allTeamMembers = await db
      .select()
      .from(teamMembers)
      .where(eq(teamMembers.teamId, teamId))
      .all();

    const safeUnlinkedPool = allTeamMembers.filter(isNonPrivilegedUnlinkedMember);

    if (initialMemberType === "player") {
      const normTargets = searchNames
        .map((s) => (s ? normalizeMemberName(s) : ""))
        .filter(Boolean);
      foundMember = safeUnlinkedPool.find(
        (m) =>
          m.memberType === "player" &&
          Boolean(m.name) &&
          normTargets.includes(normalizeMemberName(m.name || ""))
      );
    } else {
      foundMember =
        findMatchingAdultMemberByName(safeUnlinkedPool, searchNames) || undefined;
    }

    if (
      foundMember &&
      createIfMissing &&
      !foundMember.userId &&
      validUserId &&
      isNonPrivilegedUnlinkedMember(foundMember)
    ) {
      try {
        await db
          .update(teamMembers)
          .set({ userId: validUserId })
          .where(eq(teamMembers.id, foundMember.id));
        foundMember = { ...foundMember, userId: validUserId };
      } catch {}
    }
  }

  // 4. 未登録かつ createIfMissing の場合は安全に自動作成（一般保護者の自己申告による staff 権限昇格を防止）
  const fallbackName = (
    initialName ||
    access.primaryUserName ||
    userName ||
    sessionUser?.name ||
    "メンバー"
  ).trim();
  if (!foundMember && createIfMissing) {
    const teamExists = await db
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();

    if (teamExists) {
      const newMemberId = `tm_${crypto.randomUUID()}`;
      const mType = initialMemberType || "parent";
      const assignedRole =
        mType === "staff" && access.canManagePlayersForTeam(teamId)
          ? "staff"
          : "parent";
      const createdRow = {
        id: newMemberId,
        teamId,
        userId: validUserId,
        name: fallbackName,
        nameKana: null as string | null,
        memberType: mType,
        phone: null as string | null,
        email: null as string | null,
        avatarUrl: null as string | null,
        role: assignedRole,
        subRoles: null as string | null,
        isOrgWide: false,
        orgMemberKey: null as string | null,
        isAttendanceTarget: true,
        attendanceGroup: null as string | null,
        status: "active",
        joinedAt: new Date(),
      };
      await db.insert(teamMembers).values(createdRow);
      foundMember = createdRow;
    }
  }

  return foundMember || null;
}

/**
 * 📋 個人プロフィール・親子紐付け・マイカー一覧取得 (GET /api/liff/profile)
 */
app.get("/profile", async (c) => {
  await ensureMemberSubLabelsColumn(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId") || "demo-team";
  const memberId = c.req.query("memberId");
  const userId = c.req.query("userId");
  const userName = c.req.query("userName");

  if (teamId === "demo-team") {
    return c.json({
      success: true,
      isDemo: true,
      member: {
        id: "demo-parent-1",
        name: userName || "山田 太郎（翔太父）",
        nameKana: "ヤマダ タロウ",
        phone: "090-1234-5678",
        email: "",
        memberType: "parent",
        role: "parent",
        subLabel: "2班",
        status: "active",
      },
      groups: [{ groupId: "demo-grp-1", groupName: "保護者会・2班", role: "配車サポート" }],
      players: [
        { id: "demo-player-1", name: "山田 翔太", nameKana: "ヤマダ ショウタ", uniformNumber: "10", primaryPosition: "遊撃手", isSelfLinked: true, isOtherUserLinked: false },
        { id: "demo-player-2", name: "佐藤 健太", nameKana: "サトウ ケンタ", uniformNumber: "1", primaryPosition: "投手", isSelfLinked: false, isOtherUserLinked: false },
        { id: "demo-player-3", name: "鈴木 大輔", nameKana: "スズキ ダイスケ", uniformNumber: "2", primaryPosition: "捕手", isSelfLinked: false, isOtherUserLinked: false },
        { id: "demo-player-4", name: "高橋 陸", nameKana: "タカハシ リク", uniformNumber: "8", primaryPosition: "中堅手", isSelfLinked: false, isOtherUserLinked: false },
      ],
      mySelfPlayer: {
        id: "demo-player-1",
        name: "山田 翔太",
        uniformNumber: "10",
        primaryPosition: "遊撃手",
      },
      myChildren: [
        { relationId: "demo-rel-1", childId: "demo-player-1", childName: "山田 翔太", uniformNumber: "10" },
      ],
      myCars: [
        {
          id: "demo-car-1",
          name: "日産 セレナ",
          color: "パールホワイト",
          numberPlate: "12-34",
          capacity: 5,
          fuelEfficiency: 12,
          carType: "normal",
        },
      ],
    });
  }

  try {
    const teamRow = await db
      .select({ id: teams.id, memberSubLabels: teams.memberSubLabels })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();

    if (!teamRow) {
      return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
    }

    let subLabelsMap: Record<string, string> = {};
    try {
      if (teamRow.memberSubLabels) {
        subLabelsMap = JSON.parse(teamRow.memberSubLabels);
      }
    } catch {}

    let sessionUserId: string | undefined;
    try {
      if (c.req.raw.headers.get("cookie")) {
        const auth = getAuth(c.env.DB, c.env);
        const session = await auth.api
          .getSession({ headers: c.req.raw.headers as unknown as Headers })
          .catch(() => null);
        sessionUserId = session?.user?.id;
      }
    } catch {}

    const callerCandidateIds = await expandCandidateUserIds(db, [
      userId,
      extractHeaderUserId(c),
      sessionUserId,
    ]);

    const member = await resolveProfileMember(c, db, {
      teamId,
      memberId,
      userId,
      userName,
      createIfMissing: false,
    });

    // チーム選手一覧（背番号順ソート・休部中は末尾へ）
    const rawPlayers = await db
      .select({
        id: players.id,
        name: players.name,
        nameKana: players.nameKana,
        uniformNumber: players.uniformNumber,
        primaryPosition: players.primaryPosition,
        userId: players.userId,
        conditionStatus: players.conditionStatus,
        isActive: players.isActive,
      })
      .from(players)
      .where(eq(players.teamId, teamId))
      .all();

    const activePlayers = rawPlayers
      .filter((p) => p.isActive !== false)
      .sort(comparePlayersByConditionAndUniform)
      .map((p) => {
        const isSelfLinked = Boolean(p.userId && callerCandidateIds.includes(p.userId));
        const isOtherUserLinked = Boolean(p.userId && !isSelfLinked);
        return {
          id: p.id,
          name: p.name,
          nameKana: p.nameKana,
          uniformNumber: p.uniformNumber,
          primaryPosition: p.primaryPosition,
          conditionStatus: normalizePlayerConditionStatus(p.conditionStatus),
          isSelfLinked,
          isOtherUserLinked,
        };
      });

    const selfPlayerMatch = activePlayers.find((p) => p.isSelfLinked) || null;
    const mySelfPlayer = selfPlayerMatch
      ? {
          id: selfPlayerMatch.id,
          name: selfPlayerMatch.name,
          uniformNumber: selfPlayerMatch.uniformNumber,
          primaryPosition: selfPlayerMatch.primaryPosition || null,
        }
      : null;

    let myGroups: Array<{ groupId: string; groupName: string; role: string | null }> = [];
    let myChildren: Array<{ relationId: string; childId: string; childName: string; uniformNumber: string }> = [];
    let myCars: Array<{
      id: string;
      name: string;
      color: string | null;
      numberPlate: string | null;
      capacity: number;
      fuelEfficiency: number;
      carType: "normal" | "cargo" | "bus";
    }> = [];

    if (member) {
      try {
        const grpRows = await db
          .select({
            groupId: teamGroups.id,
            groupName: teamGroups.name,
            role: teamGroupMembers.role,
          })
          .from(teamGroupMembers)
          .innerJoin(teamGroups, eq(teamGroupMembers.groupId, teamGroups.id))
          .where(and(eq(teamGroups.teamId, teamId), eq(teamGroupMembers.teamMemberId, member.id)))
          .all();
        myGroups = grpRows;
      } catch {}

      const relRows = await db
        .select({
          relationId: parentChildRelations.id,
          childId: parentChildRelations.childId,
          childName: players.name,
          uniformNumber: players.uniformNumber,
        })
        .from(parentChildRelations)
        .leftJoin(players, eq(parentChildRelations.childId, players.id))
        .where(and(eq(parentChildRelations.teamId, teamId), eq(parentChildRelations.parentId, member.id)))
        .all();

      myChildren = relRows
        .filter((r) => Boolean(r.childId))
        .map((r) => ({
          relationId: r.relationId,
          childId: r.childId,
          childName: r.childName || "選手",
          uniformNumber: r.uniformNumber || "",
        }));

      const carRows = await db
        .select()
        .from(memberCars)
        .where(
          and(
            eq(memberCars.teamId, teamId),
            or(eq(memberCars.ownerId, member.id), eq(memberCars.ownerId2, member.id))
          )
        )
        .all();

      myCars = carRows.map((car) => ({
        id: car.id,
        name: car.name,
        color: car.color,
        numberPlate: car.numberPlate,
        capacity: car.capacity,
        fuelEfficiency: car.fuelEfficiency,
        carType: (car.carType as "normal" | "cargo" | "bus") || "normal",
      }));
    }

    return c.json({
      success: true,
      isDemo: false,
      member: member
        ? {
            id: member.id,
            name: member.name || userName || "",
            nameKana: member.nameKana || "",
            phone: member.phone || "",
            email: member.email || "",
            memberType: member.memberType || "parent",
            role: member.role || "parent",
            subLabel: subLabelsMap[member.id] || "",
            status: member.status || "active",
          }
        : null,
      groups: myGroups,
      players: activePlayers,
      mySelfPlayer,
      myChildren,
      myCars,
    });
  } catch (err: unknown) {
    console.error("Failed to fetch LIFF profile:", err);
    return c.json(
      { success: false, error: err instanceof Error ? err.message : "プロフィールの取得に失敗しました" },
      500
    );
  }
});

/**
 * 💾 基本プロフィールの更新 (POST /api/liff/profile)
 */
app.post("/profile", async (c) => {
  await ensureMemberSubLabelsColumn(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      memberId?: string;
      userId?: string;
      userName?: string;
      name?: string;
      nameKana?: string;
      phone?: string;
      memberType?: string;
      subLabel?: string;
    };

    const teamId = body.teamId || "demo-team";
    const trimmedName = (body.name || "").trim();
    if (!trimmedName) {
      return c.json({ success: false, error: "チーム内の表示名を入力してください" }, 400);
    }

    const allowedMemberTypes = ["parent", "staff", "player", "other"];
    const nextMemberType = allowedMemberTypes.includes(body.memberType || "") ? (body.memberType as string) : "parent";

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        memberId: "demo-parent-1",
        message: "プロフィールを保存しました（デモ）",
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "このチームのプロフィールを変更する権限がありません" },
        403
      );
    }

    const member = await resolveProfileMember(c, db, {
      teamId,
      memberId: body.memberId,
      userId: body.userId,
      userName: body.userName || trimmedName,
      createIfMissing: true,
      initialName: trimmedName,
      initialMemberType: nextMemberType,
    });

    if (!member) {
      return c.json({ success: false, error: "メンバー情報の特定に失敗しました" }, 404);
    }

    await db
      .update(teamMembers)
      .set({
        name: trimmedName,
        nameKana: body.nameKana?.trim() || null,
        phone: body.phone?.trim() || null,
        memberType: nextMemberType,
      })
      .where(and(eq(teamMembers.id, member.id), eq(teamMembers.teamId, teamId)));

    if (isMemberOrgWideFlag(member) && member.orgMemberKey) {
      await syncOrgWideMemberProfileFields(db, {
        currentTeamId: teamId,
        orgMemberKey: member.orgMemberKey,
        name: trimmedName,
        nameKana: body.nameKana?.trim() || null,
        phone: body.phone?.trim() || null,
        memberType: nextMemberType,
      });
    }

    // サブラベル（担当班・役割タグ）の同期
    if (body.subLabel !== undefined) {
      const teamRow = await db
        .select({ memberSubLabels: teams.memberSubLabels })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get();
      let currentMap: Record<string, string> = {};
      try {
        if (teamRow?.memberSubLabels) {
          currentMap = JSON.parse(teamRow.memberSubLabels);
        }
      } catch {}

      const cleanSub = body.subLabel.trim();
      if (cleanSub) {
        currentMap[member.id] = cleanSub;
      } else {
        delete currentMap[member.id];
      }

      await db
        .update(teams)
        .set({ memberSubLabels: JSON.stringify(currentMap) })
        .where(eq(teams.id, teamId));
    }

    return c.json({
      success: true,
      isDemo: false,
      memberId: member.id,
      message: "プロフィールを保存しました",
    });
  } catch (err: unknown) {
    console.error("Failed to update LIFF profile:", err);
    return c.json(
      { success: false, error: err instanceof Error ? err.message : "プロフィールの保存に失敗しました" },
      500
    );
  }
});

/**
 * 🔗 お子様（選手）との親子紐付け追加 (POST /api/liff/profile/family)
 */
app.post("/profile/family", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      memberId?: string;
      userId?: string;
      userName?: string;
      childId?: string;
    };

    const teamId = body.teamId || "demo-team";
    const childId = (body.childId || "").trim();
    if (!childId) {
      return c.json({ success: false, error: "紐付ける選手を選択してください" }, 400);
    }

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        relationId: `demo-rel-${childId}`,
        memberId: "demo-parent-1",
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "お子様の紐付けを登録する権限がありません" },
        403
      );
    }

    const childPlayer = await db
      .select({ id: players.id })
      .from(players)
      .where(and(eq(players.id, childId), eq(players.teamId, teamId)))
      .get();
    if (!childPlayer) {
      return c.json({ success: false, error: "指定された選手がこのチームに見つかりません" }, 404);
    }

    const member = await resolveProfileMember(c, db, {
      teamId,
      memberId: body.memberId,
      userId: body.userId,
      userName: body.userName,
      createIfMissing: true,
      initialName: body.userName,
      initialMemberType: "parent",
    });

    if (!member) {
      return c.json({ success: false, error: "保護者メンバー情報が見つかりません" }, 404);
    }

    const existing = await db
      .select()
      .from(parentChildRelations)
      .where(
        and(
          eq(parentChildRelations.teamId, teamId),
          eq(parentChildRelations.parentId, member.id),
          eq(parentChildRelations.childId, childId)
        )
      )
      .get();

    if (existing) {
      return c.json({
        success: true,
        isDemo: false,
        relationId: existing.id,
        memberId: member.id,
      });
    }

    const relationId = `pc_${crypto.randomUUID().replace(/-/g, "")}`;
    await db.insert(parentChildRelations).values({
      id: relationId,
      teamId,
      parentId: member.id,
      childId,
    });

    return c.json({
      success: true,
      isDemo: false,
      relationId,
      memberId: member.id,
    });
  } catch (err: unknown) {
    console.error("Failed to link child in LIFF profile:", err);
    return c.json(
      { success: false, error: err instanceof Error ? err.message : "お子様の紐付けに失敗しました" },
      500
    );
  }
});

/**
 * 🗑️ お子様（選手）との親子紐付け解除 (DELETE /api/liff/profile/family/:relationId)
 */
app.delete("/profile/family/:relationId", async (c) => {
  const relationId = c.req.param("relationId");
  if (relationId.startsWith("demo-")) {
    return c.json({ success: true, isDemo: true });
  }

  const db = drizzle(c.env.DB);
  try {
    const existingRel = await db
      .select()
      .from(parentChildRelations)
      .where(eq(parentChildRelations.id, relationId))
      .get();
    if (!existingRel) {
      return c.json({ success: true, isDemo: false });
    }

    const access = await resolveCallerTeamAccess(c);
    if (
      !access.canAccessTeam(existingRel.teamId) ||
      !access.canMutateTeamData(existingRel.teamId)
    ) {
      return c.json(
        { success: false, error: "親子紐付けを解除する権限がありません" },
        403
      );
    }

    if (
      !access.canManagePlayersForTeam(existingRel.teamId) &&
      !access.canManageTeamId(existingRel.teamId)
    ) {
      const callerMember = await resolveProfileMember(c, db, {
        teamId: existingRel.teamId,
        createIfMissing: false,
      });
      if (!callerMember || callerMember.id !== existingRel.parentId) {
        return c.json(
          { success: false, error: "他メンバーの親子紐付けを解除する権限がありません" },
          403
        );
      }
    }

    await db.delete(parentChildRelations).where(eq(parentChildRelations.id, relationId));
    return c.json({ success: true, isDemo: false });
  } catch (err: unknown) {
    console.error("Failed to unlink child in LIFF profile:", err);
    return c.json(
      { success: false, error: "紐付けの解除に失敗しました" },
      500
    );
  }
});

/**
 * ⚾ 選手本人のLINEアカウント紐付け登録 (POST /api/liff/profile/self-player)
 * - 1アカウントにつき1チーム1選手まで紐付け可能
 * - 既に他アカウントが紐付いている選手への上書き（なりすまし）は完全拒否
 */
app.post("/profile/self-player", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      playerId?: string;
      memberId?: string;
      userId?: string;
      userName?: string;
    };

    const teamId = (body.teamId || "demo-team").trim();
    const playerId = (body.playerId || "").trim();
    if (!playerId) {
      return c.json({ success: false, error: "紐付けるご自身の選手を選択してください" }, 400);
    }

    if (teamId === "demo-team" || playerId.startsWith("demo-")) {
      return c.json({
        success: true,
        isDemo: true,
        selfPlayer: {
          id: playerId,
          name: "デモ選手",
          uniformNumber: "10",
          primaryPosition: "SS",
        },
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated || !access.primaryUserId) {
      return c.json(
        { success: false, error: "選手本人紐付けを行うにはLINE連携ログインが必要です" },
        401
      );
    }
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "このチームで選手本人紐付けを行う権限がありません" },
        403
      );
    }

    const candidateIds = access.candidateUserIds;
    if (candidateIds.length === 0) {
      return c.json(
        { success: false, error: "選手本人紐付けを行うにはLINE連携ログインが必要です" },
        401
      );
    }

    const targetPlayer = await db
      .select({
        id: players.id,
        name: players.name,
        uniformNumber: players.uniformNumber,
        primaryPosition: players.primaryPosition,
        userId: players.userId,
      })
      .from(players)
      .where(and(eq(players.id, playerId), eq(players.teamId, teamId)))
      .get();

    if (!targetPlayer) {
      return c.json({ success: false, error: "対象の選手が見つかりません" }, 404);
    }

    if (targetPlayer.userId && !candidateIds.includes(targetPlayer.userId)) {
      return c.json(
        {
          success: false,
          error:
            "この選手には既に別のLINEアカウントが紐付けられています。変更が必要な場合はチームの指導者・管理者へご相談ください。",
        },
        409
      );
    }

    // `user` 外部キー整合性を満たす有効な userId を確保
    let validUserId: string | null = null;
    const prioritizedUserIds = [
      ...candidateIds.filter((id) => !id.startsWith("U")),
      ...candidateIds.filter((id) => id.startsWith("U")),
    ];
    for (const uid of prioritizedUserIds) {
      try {
        const uRow = await db.select({ id: user.id }).from(user).where(eq(user.id, uid)).get();
        if (uRow) {
          validUserId = uRow.id;
          break;
        }
      } catch {}
    }

    const preferredUid = access.primaryUserId;

    if (!validUserId && preferredUid) {
      try {
        await db.insert(user).values({
          id: preferredUid,
          name: (access.primaryUserName || targetPlayer.name || "LINEユーザー").trim(),
          email: `${preferredUid}@line.user`,
          emailVerified: false,
          role: "GUEST",
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        validUserId = preferredUid;
      } catch {
        validUserId = null;
      }
    }

    if (!validUserId) {
      return c.json({ success: false, error: "ユーザーアカウントの確認に失敗しました" }, 500);
    }

    // 同一チーム内で既に別選手に自分のIDが付いていれば先に解除（1人1選手保証）
    await db
      .update(players)
      .set({ userId: null })
      .where(
        and(
          eq(players.teamId, teamId),
          or(...candidateIds.map((uid) => eq(players.userId, uid)))
        )
      );

    await db
      .update(players)
      .set({ userId: validUserId })
      .where(and(eq(players.id, playerId), eq(players.teamId, teamId)));

    return c.json({
      success: true,
      isDemo: false,
      selfPlayer: {
        id: targetPlayer.id,
        name: targetPlayer.name,
        uniformNumber: targetPlayer.uniformNumber,
        primaryPosition: targetPlayer.primaryPosition || null,
      },
    });
  } catch (err: unknown) {
    console.error("Failed to link self player:", err);
    return c.json(
      {
        success: false,
        error: "選手本人紐付けに失敗しました",
      },
      500
    );
  }
});

/**
 * 🔓 選手本人のLINEアカウント紐付け解除 (DELETE /api/liff/profile/self-player)
 */
app.delete("/profile/self-player", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    const teamId = (c.req.query("teamId") || "demo-team").trim();
    const targetPlayerId = (c.req.query("playerId") || "").trim();

    if (teamId === "demo-team" || targetPlayerId.startsWith("demo-")) {
      return c.json({ success: true, isDemo: true });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated) {
      return c.json({ success: false, error: "ログイン情報が見つかりません" }, 401);
    }
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "このチームで選手本人紐付けを解除する権限がありません" },
        403
      );
    }

    if (
      targetPlayerId &&
      (access.canManagePlayersForTeam(teamId) || access.canManageTeamId(teamId))
    ) {
      await db
        .update(players)
        .set({ userId: null })
        .where(and(eq(players.id, targetPlayerId), eq(players.teamId, teamId)));
      return c.json({ success: true, isDemo: false });
    }

    const candidateIds = access.candidateUserIds;
    if (candidateIds.length === 0) {
      return c.json({ success: false, error: "ログイン情報が見つかりません" }, 401);
    }

    await db
      .update(players)
      .set({ userId: null })
      .where(
        and(
          eq(players.teamId, teamId),
          or(...candidateIds.map((uid) => eq(players.userId, uid)))
        )
      );

    return c.json({ success: true, isDemo: false });
  } catch (err: unknown) {
    console.error("Failed to unlink self player:", err);
    return c.json(
      {
        success: false,
        error: "選手本人紐付けの解除に失敗しました",
      },
      500
    );
  }
});

/**
 * 🚗 マイカー情報の登録・更新 (POST /api/liff/profile/cars)
 */
app.post("/profile/cars", async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = (await c.req.json()) as {
      id?: string;
      teamId?: string;
      memberId?: string;
      userId?: string;
      userName?: string;
      name?: string;
      color?: string;
      numberPlate?: string;
      capacity?: number;
      carType?: "normal" | "cargo" | "bus";
    };

    const teamId = body.teamId || "demo-team";
    const carName = (body.name || "").trim();
    if (!carName) {
      return c.json({ success: false, error: "車種名を入力してください（例: セレナ）" }, 400);
    }

    const capacityNum = Math.max(1, Math.min(60, Number(body.capacity) || 4));
    const carType: "normal" | "cargo" | "bus" =
      body.carType === "bus" ? "bus" : body.carType === "cargo" ? "cargo" : "normal";

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        memberId: "demo-parent-1",
        car: {
          id: body.id || `demo-car-${Date.now()}`,
          name: carName,
          color: body.color?.trim() || null,
          numberPlate: body.numberPlate?.trim() || null,
          capacity: capacityNum,
          fuelEfficiency: 10,
          carType,
        },
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "このチームで車両情報を変更する権限がありません" },
        403
      );
    }

    const member = await resolveProfileMember(c, db, {
      teamId,
      memberId: body.memberId,
      userId: body.userId,
      userName: body.userName,
      createIfMissing: true,
      initialName: body.userName,
      initialMemberType: "parent",
    });

    if (!member) {
      return c.json({ success: false, error: "所有者メンバー情報が見つかりません" }, 404);
    }

    const carId = body.id || `car_${crypto.randomUUID().replace(/-/g, "")}`;
    const values = {
      id: carId,
      teamId,
      ownerId: member.id,
      name: carName,
      color: body.color?.trim() || null,
      numberPlate: body.numberPlate?.trim() || null,
      capacity: capacityNum,
      fuelEfficiency: 10,
      carType,
    };

    if (body.id) {
      const existingCar = await db
        .select()
        .from(memberCars)
        .where(and(eq(memberCars.id, body.id), eq(memberCars.teamId, teamId)))
        .get();
      if (!existingCar) {
        return c.json({ success: false, error: "対象の車両が見つかりません" }, 404);
      }
      const isOwner =
        existingCar.ownerId === member.id || existingCar.ownerId2 === member.id;
      if (
        !isOwner &&
        !access.canManagePlayersForTeam(teamId) &&
        !access.canManageTeamId(teamId)
      ) {
        return c.json(
          { success: false, error: "他メンバーの車両情報を編集する権限がありません" },
          403
        );
      }

      await db
        .update(memberCars)
        .set({
          name: values.name,
          color: values.color,
          numberPlate: values.numberPlate,
          capacity: values.capacity,
          carType: values.carType,
        })
        .where(and(eq(memberCars.id, body.id), eq(memberCars.teamId, teamId)));
    } else {
      await db.insert(memberCars).values(values);
    }

    return c.json({
      success: true,
      isDemo: false,
      memberId: member.id,
      car: values,
    });
  } catch (err: unknown) {
    console.error("Failed to save car in LIFF profile:", err);
    return c.json(
      { success: false, error: "車両情報の保存に失敗しました" },
      500
    );
  }
});

/**
 * 🗑️ マイカー情報の削除 (DELETE /api/liff/profile/cars/:carId)
 */
app.delete("/profile/cars/:carId", async (c) => {
  const carId = c.req.param("carId");
  if (carId.startsWith("demo-")) {
    return c.json({ success: true, isDemo: true });
  }

  const db = drizzle(c.env.DB);
  try {
    const existingCar = await db
      .select()
      .from(memberCars)
      .where(eq(memberCars.id, carId))
      .get();
    if (!existingCar) {
      return c.json({ success: true, isDemo: false });
    }

    const access = await resolveCallerTeamAccess(c);
    if (
      !access.canAccessTeam(existingCar.teamId) ||
      !access.canMutateTeamData(existingCar.teamId)
    ) {
      return c.json(
        { success: false, error: "このチームで車両情報を削除する権限がありません" },
        403
      );
    }

    if (
      !access.canManagePlayersForTeam(existingCar.teamId) &&
      !access.canManageTeamId(existingCar.teamId)
    ) {
      const callerMember = await resolveProfileMember(c, db, {
        teamId: existingCar.teamId,
        createIfMissing: false,
      });
      const isOwner =
        callerMember &&
        (existingCar.ownerId === callerMember.id ||
          existingCar.ownerId2 === callerMember.id);
      if (!isOwner) {
        return c.json(
          { success: false, error: "他メンバーの車両情報を削除する権限がありません" },
          403
        );
      }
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
            eq(teamEquipments.teamId, existingCar.teamId),
            eq(teamEquipments.defaultCarId, carId)
          )
        ),
      db
        .delete(memberCars)
        .where(and(eq(memberCars.id, carId), eq(memberCars.teamId, existingCar.teamId))),
    ]);
    return c.json({ success: true, isDemo: false });
  } catch (err: unknown) {
    console.error("Failed to delete car in LIFF profile:", err);
    return c.json(
      { success: false, error: "車両情報の削除に失敗しました" },
      500
    );
  }
});

// ==========================================
// ⚾ 選手名鑑（ロースター & 通算成績付きディレクトリ）API
// ==========================================

interface CallerPlayerEditPermissions {
  canMutate: boolean;
  canManagePlayers: boolean;
  searchUserIds: string[];
  linkedChildIds: Set<string>;
}

async function resolveCallerPlayerEditPermissions(
  c: {
    env: WorkerEnv;
    req: { raw: Request };
  },
  db: ReturnType<typeof drizzle>,
  params: {
    teamId: string;
    userId?: string | null;
    userName?: string | null;
    createdBy?: string | null;
    organizationId?: string | null;
  }
): Promise<CallerPlayerEditPermissions> {
  if (!params.teamId || params.teamId === "demo-team") {
    return {
      canMutate: true,
      canManagePlayers: true,
      searchUserIds: [],
      linkedChildIds: new Set<string>(),
    };
  }

  const access = await resolveCallerTeamAccess(c as Context<{ Bindings: WorkerEnv }>);
  const canMutate =
    access.canAccessTeam(params.teamId) && access.canMutateTeamData(params.teamId);
  const canManagePlayers =
    canMutate &&
    (access.canManagePlayersForTeam(params.teamId) ||
      access.canManageTeamId(params.teamId));
  const searchUserIds = access.candidateUserIds;

  const [allTeamMembersRaw, allRelations] = await Promise.all([
    db
      .select()
      .from(teamMembers)
      .where(eq(teamMembers.teamId, params.teamId))
      .all(),
    db
      .select({
        parentId: parentChildRelations.parentId,
        childId: parentChildRelations.childId,
      })
      .from(parentChildRelations)
      .where(eq(parentChildRelations.teamId, params.teamId))
      .all(),
  ]);

  const activeAllMembers = allTeamMembersRaw.filter(
    (m) => m.status === "active" || !m.status
  );

  const matchedMembers: Array<typeof teamMembers.$inferSelect> = [];
  if (searchUserIds.length > 0) {
    for (const m of activeAllMembers) {
      if (m.userId && searchUserIds.includes(m.userId)) {
        matchedMembers.push(m);
      }
    }
  }

  // 未連携(!userId)の保護者レコードに対してのみ、わが子ハイライト用の安全な氏名フォールバックを許可（指導者権限には一切昇格させない）
  const candidateNames = [access.primaryUserName, params.userName].filter((s) =>
    Boolean(s?.trim())
  );
  if (matchedMembers.length === 0 && candidateNames.length > 0) {
    const unlinkedMembers = activeAllMembers.filter((m) => !m.userId);
    const matchedByName = findMatchingAdultMemberByName(
      unlinkedMembers,
      candidateNames,
      { allowAmbiguousFamilyParent: false }
    );
    if (matchedByName) {
      matchedMembers.push(matchedByName);
    }
  }

  const matchedMemberIdSet = new Set(matchedMembers.map((m) => m.id));
  const linkedChildIds = new Set<string>();
  for (const rel of allRelations) {
    if (rel.parentId && rel.childId && matchedMemberIdSet.has(rel.parentId)) {
      linkedChildIds.add(rel.childId);
    }
  }

  return {
    canMutate,
    canManagePlayers,
    searchUserIds,
    linkedChildIds,
  };
}

function sanitizeUserIdCandidate(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed || IGNORED_MOCK_USER_IDS.has(trimmed)) return "";
  return trimmed;
}

async function resolveCanManageTeamPlayers(
  c: {
    env: WorkerEnv;
    req: { raw: Request };
  },
  db: ReturnType<typeof drizzle>,
  params: {
    teamId: string;
    userId?: string | null;
    userName?: string | null;
    createdBy?: string | null;
    organizationId?: string | null;
  }
): Promise<boolean> {
  const perm = await resolveCallerPlayerEditPermissions(c, db, params);
  return perm.canManagePlayers;
}

app.get("/players", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId") || "demo-team";
  const userId = c.req.query("userId");
  const userName = c.req.query("userName");

  if (teamId === "demo-team") {
    return c.json({
      success: true,
      isDemo: true,
      canManagePlayers: true,
      mySelfPlayerId: "demo-player-1",
      myLinkedChildIds: [] as string[],
      canClaimSelfPlayer: false,
      team: {
        id: DEMO_TEAM.id,
        name: DEMO_TEAM.name,
        orgName: DEMO_TEAM.orgName,
        teamName: DEMO_TEAM.teamName,
        managerName: DEMO_TEAM.managerName,
        logoImageUrl: DEMO_TEAM.logoImageUrl || null,
        coverImageUrl: DEMO_TEAM.coverImageUrl || null,
        year: DEMO_TEAM.year,
        captainId: "demo-player-1",
      },
      players: [
        {
          id: "demo-player-2",
          name: "佐藤 健太",
          nameKana: "サトウ ケンタ",
          uniformNumber: "1",
          nickname: "ケンタ",
          primaryPosition: "P",
          subPositions: ["CF", "1B"],
          registeredPrimaryPosition: "P",
          registeredSubPositions: ["CF"],
          positionCounts: [
            { position: "P", games: 8, sharePercent: 67 },
            { position: "CF", games: 4, sharePercent: 33 },
            { position: "1B", games: 1, sharePercent: 8 },
          ],
          totalPositionGames: 12,
          positionSource: "match_data",
          throws: "R",
          bats: "R",
          height: 171,
          weight: 63,
          editableWeight: 63,
          profileImageUrl: null,
          notes: "伸びのある直球と制球力が武器の大黒柱エース。",
          profileDetails: parsePlayerProfileDetails({
            seasonGoal: "防御率1点台＆年間50奪三振！",
            playStyleTags: ["control", "strikeout", "clutch"],
            gradeOrAge: "20代後半",
            baseballHistory: "県大会ベスト8〜草野球4年目",
            admiredPlayer: "ダルビッシュ 有",
            favoriteTeam: "北海道日本ハムファイターズ",
            gloveGear: "ミズノプロ 投手用（Dブルー）",
            batGear: "ビヨンドマックスレガシー 84cm",
            walkUpSong: "第ゼロ感 / 10-FEET",
            maxVelocityKmh: 132,
            dash50mSec: "6.5",
            longTossM: 88,
            hideWeight: false,
          }),
          isSelf: false,
          isLinkedChild: false,
          canEditProfile: true,
          hasLinkedUser: false,
          conditionStatus: "active" as PlayerConditionStatus,
          conditionNote: null,
          isCaptain: false,
          joinedAt: null,
          batting: { pa: 34, ab: 31, hits: 12, hr: 1, walks: 3, avg: ".387" },
          pitching: { battersFaced: 88, outs: 72, inningsText: "24", strikeouts: 28, hitsAllowed: 14, walks: 5 },
        },
        {
          id: "demo-player-3",
          name: "鈴木 大輔",
          nameKana: "スズキ ダイスケ",
          uniformNumber: "2",
          nickname: "ダイちゃん",
          primaryPosition: "C",
          subPositions: ["1B"],
          registeredPrimaryPosition: "C",
          registeredSubPositions: ["1B", "3B"],
          positionCounts: [
            { position: "C", games: 11, sharePercent: 92 },
            { position: "1B", games: 2, sharePercent: 17 },
          ],
          totalPositionGames: 12,
          positionSource: "match_data",
          throws: "R",
          bats: "R",
          height: 168,
          weight: 66,
          editableWeight: 66,
          profileImageUrl: null,
          notes: "強肩と冷静なリードで投手陣を引っ張る扇の要。",
          profileDetails: parsePlayerProfileDetails({
            seasonGoal: "盗塁阻止率5割＆チーム防御率No.1！",
            playStyleTags: ["arm", "brain", "mood"],
            gradeOrAge: "30代",
            baseballHistory: "野球歴15年（小4〜大学・草野球）",
            admiredPlayer: "古田 敦也",
            favoriteTeam: "東京ヤクルトスワローズ",
            gloveGear: "ハタケヤマ 甲斐モデル",
            batGear: "SSK MM23 84cm",
            walkUpSong: "タマシイレボリューション / Superfly",
            maxVelocityKmh: null,
            dash50mSec: null,
            longTossM: 82,
            hideWeight: false,
          }),
          isSelf: false,
          isLinkedChild: false,
          canEditProfile: true,
          hasLinkedUser: false,
          conditionStatus: "active" as PlayerConditionStatus,
          conditionNote: null,
          isCaptain: false,
          joinedAt: null,
          batting: { pa: 35, ab: 30, hits: 10, hr: 1, walks: 5, avg: ".333" },
          pitching: null,
        },
        {
          id: "demo-player-5",
          name: "伊藤 蒼真",
          nameKana: "イトウ ソウマ",
          uniformNumber: "3",
          primaryPosition: "1B",
          subPositions: ["3B"],
          registeredPrimaryPosition: "1B",
          positionCounts: [
            { position: "1B", games: 10, sharePercent: 83 },
            { position: "3B", games: 2, sharePercent: 17 },
          ],
          totalPositionGames: 12,
          positionSource: "match_data",
          throws: "L",
          bats: "L",
          height: 174,
          weight: 68,
          profileImageUrl: null,
          notes: "広角に長打を放つ左のスラッガー。一塁守備も安定。",
          conditionStatus: "active" as PlayerConditionStatus,
          conditionNote: null,
          isCaptain: false,
          joinedAt: null,
          batting: { pa: 33, ab: 29, hits: 9, hr: 2, walks: 4, avg: ".310" },
          pitching: null,
        },
        {
          id: "demo-player-6",
          name: "渡辺 陽向",
          nameKana: "ワタナベ ヒナタ",
          uniformNumber: "4",
          primaryPosition: "2B",
          subPositions: ["SS"],
          registeredPrimaryPosition: "2B",
          positionCounts: [
            { position: "2B", games: 9, sharePercent: 75 },
            { position: "SS", games: 3, sharePercent: 25 },
          ],
          totalPositionGames: 12,
          positionSource: "match_data",
          throws: "R",
          bats: "L",
          height: 163,
          weight: 55,
          profileImageUrl: null,
          notes: "俊足巧打のチャンスメーカー。広い守備範囲が魅力。",
          conditionStatus: "active" as PlayerConditionStatus,
          conditionNote: null,
          isCaptain: false,
          joinedAt: null,
          batting: { pa: 38, ab: 33, hits: 12, hr: 3, walks: 5, avg: ".364" },
          pitching: null,
        },
        {
          id: "demo-player-7",
          name: "中村 颯",
          nameKana: "ナカムラ ハヤテ",
          uniformNumber: "5",
          primaryPosition: "3B",
          subPositions: ["2B"],
          registeredPrimaryPosition: "3B",
          positionCounts: [
            { position: "3B", games: 10, sharePercent: 91 },
            { position: "2B", games: 1, sharePercent: 9 },
          ],
          totalPositionGames: 11,
          positionSource: "match_data",
          throws: "R",
          bats: "R",
          height: 169,
          weight: 62,
          profileImageUrl: null,
          notes: "ホットコーナーを守る元気印。勝負強い打撃が光る。",
          conditionStatus: "active" as PlayerConditionStatus,
          conditionNote: null,
          isCaptain: false,
          joinedAt: null,
          batting: { pa: 30, ab: 27, hits: 8, hr: 0, walks: 3, avg: ".296" },
          pitching: null,
        },
        {
          id: "demo-player-8",
          name: "山本 蓮",
          nameKana: "ヤマモト レン",
          uniformNumber: "7",
          primaryPosition: "LF",
          subPositions: ["RF", "CF"],
          registeredPrimaryPosition: "LF",
          positionCounts: [
            { position: "LF", games: 8, sharePercent: 80 },
            { position: "RF", games: 2, sharePercent: 20 },
            { position: "CF", games: 1, sharePercent: 10 },
          ],
          totalPositionGames: 10,
          positionSource: "match_data",
          throws: "R",
          bats: "B",
          height: 166,
          weight: 58,
          profileImageUrl: null,
          notes: "スイッチヒッターのユーティリティ外野手。",
          conditionStatus: "active" as PlayerConditionStatus,
          conditionNote: null,
          isCaptain: false,
          joinedAt: null,
          batting: { pa: 28, ab: 25, hits: 8, hr: 0, walks: 3, avg: ".320" },
          pitching: null,
        },
        {
          id: "demo-player-4",
          name: "高橋 陸",
          nameKana: "タカハシ リク",
          uniformNumber: "8",
          primaryPosition: "CF",
          subPositions: ["P"],
          registeredPrimaryPosition: "CF",
          positionCounts: [
            { position: "CF", games: 9, sharePercent: 75 },
            { position: "P", games: 6, sharePercent: 50 },
          ],
          totalPositionGames: 12,
          positionSource: "match_data",
          throws: "L",
          bats: "L",
          height: 170,
          weight: 60,
          profileImageUrl: null,
          notes: "チームNo.1の俊足センター。リリーフ登板もこなす二刀流。",
          conditionStatus: "active" as PlayerConditionStatus,
          conditionNote: null,
          isCaptain: false,
          joinedAt: null,
          batting: { pa: 36, ab: 31, hits: 11, hr: 1, walks: 5, avg: ".355" },
          pitching: { battersFaced: 62, outs: 54, inningsText: "18", strikeouts: 19, hitsAllowed: 11, walks: 4 },
        },
        {
          id: "demo-player-9",
          name: "松本 悠斗",
          nameKana: "マツモト ユウト",
          uniformNumber: "9",
          primaryPosition: "RF",
          subPositions: ["LF"],
          registeredPrimaryPosition: "RF",
          positionCounts: [
            { position: "RF", games: 9, sharePercent: 90 },
            { position: "LF", games: 1, sharePercent: 10 },
          ],
          totalPositionGames: 10,
          positionSource: "match_data",
          throws: "R",
          bats: "R",
          height: 172,
          weight: 64,
          profileImageUrl: null,
          notes: "レーザービーム送球が武器の強肩ライト。",
          conditionStatus: "active" as PlayerConditionStatus,
          conditionNote: null,
          isCaptain: false,
          joinedAt: null,
          batting: { pa: 29, ab: 26, hits: 7, hr: 1, walks: 3, avg: ".269" },
          pitching: null,
        },
        {
          id: "demo-player-1",
          name: "山田 翔太",
          nameKana: "ヤマダ ショウタ",
          uniformNumber: "10",
          nickname: "ショウタ",
          primaryPosition: "SS",
          subPositions: ["2B", "P"],
          registeredPrimaryPosition: "SS",
          registeredSubPositions: ["2B", "P"],
          positionCounts: [
            { position: "SS", games: 10, sharePercent: 83 },
            { position: "2B", games: 3, sharePercent: 25 },
            { position: "P", games: 1, sharePercent: 8 },
          ],
          totalPositionGames: 12,
          positionSource: "match_data",
          throws: "R",
          bats: "R",
          height: 168,
          weight: 61,
          editableWeight: 61,
          profileImageUrl: null,
          notes: "走攻守三拍子揃った頼れるキャプテン。ここ一番の集中力は抜群。",
          profileDetails: parsePlayerProfileDetails({
            seasonGoal: "打率4割＆全試合ノーエラーで優勝へ導く！",
            playStyleTags: ["speed", "defense", "clutch"],
            gradeOrAge: "20代後半",
            baseballHistory: "〇〇高〜大学準硬式〜草野球5年目",
            admiredPlayer: "源田 壮亮",
            favoriteTeam: "埼玉西武ライオンズ",
            gloveGear: "ZETT プロステイタス（源田モデル）",
            batGear: "ミズノ ビヨンドマックスレガシー 83cm",
            walkUpSong: "できっこないを やらなくちゃ / サンボマスター",
            maxVelocityKmh: 124,
            dash50mSec: "6.2",
            longTossM: 85,
            hideWeight: false,
          }),
          isSelf: true,
          isLinkedChild: false,
          canEditProfile: true,
          hasLinkedUser: true,
          conditionStatus: "active" as PlayerConditionStatus,
          conditionNote: null,
          isCaptain: true,
          joinedAt: null,
          batting: { pa: 37, ab: 32, hits: 14, hr: 2, walks: 5, avg: ".438" },
          pitching: null,
        },
        {
          id: "demo-player-10",
          name: "小林 樹",
          nameKana: "コバヤシ イツキ",
          uniformNumber: "18",
          primaryPosition: "P",
          subPositions: ["RF"],
          registeredPrimaryPosition: "P",
          positionCounts: [
            { position: "P", games: 5, sharePercent: 83 },
            { position: "RF", games: 2, sharePercent: 33 },
          ],
          totalPositionGames: 6,
          positionSource: "match_data",
          throws: "R",
          bats: "L",
          height: 173,
          weight: 64,
          editableWeight: 64,
          profileImageUrl: null,
          notes: "キレ味鋭いスライダーで三振を奪う本格派右腕。",
          conditionStatus: "restricted" as PlayerConditionStatus,
          conditionNote: "右肘ケアのため投球球数制限（打撃・外野守備は通常参加可）",
          isCaptain: false,
          joinedAt: null,
          batting: { pa: 16, ab: 14, hits: 4, hr: 0, walks: 2, avg: ".286" },
          pitching: { battersFaced: 45, outs: 36, inningsText: "12", strikeouts: 14, hitsAllowed: 9, walks: 3 },
        },
      ],
      archivedPlayers: [],
    });
  }

  try {
    const [teamRow, rawPlayers, teamMatchRows, matchAppQueryRes, periodsByPlayerId] =
      await Promise.all([
        db
          .select({
            id: teams.id,
            name: teams.name,
            year: teams.year,
            managerName: teams.managerName,
            captainId: teams.captainId,
            createdBy: teams.createdBy,
            organizationId: teams.organizationId,
            orgName: organizations.name,
            logoImageUrl: organizations.logoImageUrl,
            coverImageUrl: organizations.coverImageUrl,
          })
          .from(teams)
          .leftJoin(organizations, eq(teams.organizationId, organizations.id))
          .where(eq(teams.id, teamId))
          .get(),
        db
          .select({
            id: players.id,
            name: players.name,
            nameKana: players.nameKana,
            uniformNumber: players.uniformNumber,
            nickname: players.nickname,
            primaryPosition: players.primaryPosition,
            subPositions: players.subPositions,
            throws: players.throws,
            bats: players.bats,
            height: players.height,
            weight: players.weight,
            profileImageUrl: players.profileImageUrl,
            userId: players.userId,
            notes: players.notes,
            profileDetails: players.profileDetails,
            conditionStatus: players.conditionStatus,
            conditionNote: players.conditionNote,
            isActive: players.isActive,
            joinedAt: players.joinedAt,
          })
          .from(players)
          .where(eq(players.teamId, teamId))
          .all(),
        db
          .select({
            id: matches.id,
            status: matches.status,
            battingOrder: matches.battingOrder,
          })
          .from(matches)
          .where(eq(matches.teamId, teamId))
          .all(),
        c.env.DB.prepare(`
          SELECT DISTINCT player_id AS playerId FROM (
            SELECT ab.batter_id AS player_id FROM at_bats ab JOIN matches m ON ab.match_id = m.id WHERE m.team_id = ? AND ab.batter_id IS NOT NULL
            UNION
            SELECT ab.pitcher_id AS player_id FROM at_bats ab JOIN matches m ON ab.match_id = m.id WHERE m.team_id = ? AND ab.pitcher_id IS NOT NULL
            UNION
            SELECT ml.player_id AS player_id FROM match_lineups ml JOIN matches m ON ml.match_id = m.id WHERE m.team_id = ? AND ml.player_id IS NOT NULL
            UNION
            SELECT ba.runner_id AS player_id FROM base_advances ba JOIN matches m ON ba.match_id = m.id WHERE m.team_id = ? AND ba.runner_id IS NOT NULL
          )
        `)
          .bind(teamId, teamId, teamId, teamId)
          .all<{ playerId?: string }>()
          .catch(() => ({ results: [] as Array<{ playerId?: string }> })),
        loadTeamPlayerConditionPeriodsMap(c.env.DB, teamId),
      ]);

    if (!teamRow) {
      return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
    }

    const callerPerm = await resolveCallerPlayerEditPermissions(c, db, {
      teamId,
      userId,
      userName,
      createdBy: teamRow.createdBy,
      organizationId: teamRow.organizationId,
    });
    const canManagePlayers = callerPerm.canManagePlayers;

    // シーズン打撃成績・投手成績の公認野球規則準拠集計（スナップショット優先＋at_bats/base_advancesフォールバック）
    interface BatterAggRow {
      playerId: string;
      pa: number;
      ab: number;
      hits: number;
      hr: number;
      walks: number;
    }

    interface PitcherAggRow {
      playerId: string;
      battersFaced: number;
      outs: number;
      strikeouts: number;
      hitsAllowed: number;
      walks: number;
    }

    const battingMap = new Map<string, BatterAggRow>();
    const pitchingMap = new Map<string, PitcherAggRow>();
    const matchRecordPlayerIds = new Set<string>();

    for (const r of matchAppQueryRes.results || []) {
      if (r.playerId) {
        matchRecordPlayerIds.add(r.playerId);
      }
    }

    const normalizeDirNameKey = (raw: string | null | undefined): string =>
      (raw || "").replace(/[\s　]+/g, "").trim();

    const playerIdSet = new Set<string>();
    const playerIdByCleanName = new Map<string, string>();
    for (const rp of rawPlayers) {
      playerIdSet.add(rp.id);
      const cn = normalizeDirNameKey(rp.name);
      if (cn && !playerIdByCleanName.has(cn)) {
        playerIdByCleanName.set(cn, rp.id);
      }
    }

    const ensureBatterAgg = (pid: string): BatterAggRow => {
      const existing = battingMap.get(pid);
      if (existing) return existing;
      const created: BatterAggRow = {
        playerId: pid,
        pa: 0,
        ab: 0,
        hits: 0,
        hr: 0,
        walks: 0,
      };
      battingMap.set(pid, created);
      return created;
    };

    const ensurePitcherAgg = (pid: string): PitcherAggRow => {
      const existing = pitchingMap.get(pid);
      if (existing) return existing;
      const created: PitcherAggRow = {
        playerId: pid,
        battersFaced: 0,
        outs: 0,
        strikeouts: 0,
        hitsAllowed: 0,
        walks: 0,
      };
      pitchingMap.set(pid, created);
      return created;
    };

    const finishedMatches = teamMatchRows.filter((m) => m.status === "finished");
    const finishedMatchIds = finishedMatches.map((m) => m.id);

    if (finishedMatchIds.length > 0) {
      const dirAtBats: Array<typeof atBats.$inferSelect> = [];
      const dirAdvances: Array<typeof baseAdvances.$inferSelect> = [];
      const dirPlayLogs: Array<{
        atBatId: string | null;
        matchId: string;
        description: string;
      }> = [];
      const dirSnapshots: Array<{
        matchId: string;
        topAtBatsJson: string | null;
        bottomAtBatsJson: string | null;
        topStructureJson: string | null;
        bottomStructureJson: string | null;
      }> = [];

      const CHUNK_SIZE = 80;
      for (let i = 0; i < finishedMatchIds.length; i += CHUNK_SIZE) {
        const batch = finishedMatchIds.slice(i, i + CHUNK_SIZE);
        const [abRows, advRows, plRows, snapRows] = await db.batch([
          db
            .select()
            .from(atBats)
            .where(inArray(atBats.matchId, batch))
            .orderBy(asc(atBats.inning), asc(atBats.createdAt)),
          db
            .select()
            .from(baseAdvances)
            .where(inArray(baseAdvances.matchId, batch)),
          db
            .select({
              atBatId: playLogs.atBatId,
              matchId: playLogs.matchId,
              description: playLogs.description,
            })
            .from(playLogs)
            .where(inArray(playLogs.matchId, batch)),
          db
            .select({
              matchId: matchScorebookSnapshots.matchId,
              topAtBatsJson: matchScorebookSnapshots.topAtBatsJson,
              bottomAtBatsJson: matchScorebookSnapshots.bottomAtBatsJson,
              topStructureJson: matchScorebookSnapshots.topStructureJson,
              bottomStructureJson: matchScorebookSnapshots.bottomStructureJson,
            })
            .from(matchScorebookSnapshots)
            .where(inArray(matchScorebookSnapshots.matchId, batch)),
        ]);
        dirAtBats.push(...abRows);
        dirAdvances.push(...advRows);
        dirPlayLogs.push(...plRows);
        dirSnapshots.push(...snapRows);
      }

      const playLogDescByAtBatId = new Map<string, string>();
      for (const pl of dirPlayLogs) {
        if (pl.atBatId && pl.description) {
          playLogDescByAtBatId.set(pl.atBatId, pl.description);
        }
      }

      const extractBatterNameFromLog = (descText: string | undefined): string => {
        if (!descText) return "";
        const m = descText.match(/^(?:\d+番\s*)?([^:：]+)[：:]/);
        return m ? m[1].trim() : "";
      };

      const advancesByAtBatId = new Map<
        string,
        Array<typeof baseAdvances.$inferSelect>
      >();
      for (const adv of dirAdvances) {
        const list = advancesByAtBatId.get(adv.atBatId) || [];
        list.push(adv);
        advancesByAtBatId.set(adv.atBatId, list);
      }

      const dbAtBatsByMatchId = new Map<
        string,
        Array<typeof atBats.$inferSelect>
      >();
      for (const ab of dirAtBats) {
        const list = dbAtBatsByMatchId.get(ab.matchId) || [];
        list.push(ab);
        dbAtBatsByMatchId.set(ab.matchId, list);
      }

      const snapByMatchId = new Map<string, (typeof dirSnapshots)[number]>();
      for (const sn of dirSnapshots) {
        snapByMatchId.set(sn.matchId, sn);
      }

      interface UnifiedDirectoryPlay {
        id: string;
        matchId: string;
        inning: number;
        isMyAttack: boolean;
        dbBatterId: string | null;
        dbPitcherId: string | null;
        rawResult: string | null;
        snapAb?: ScorebookV2AtBat;
        dbAdvances: Array<typeof baseAdvances.$inferSelect>;
      }

      for (const m of finishedMatches) {
        const isMyTop = m.battingOrder === "first";
        const sn = snapByMatchId.get(m.id);
        let mySnapAbs: ScorebookV2AtBat[] = [];
        let oppSnapAbs: ScorebookV2AtBat[] = [];
        let oppStructure: ScorebookSheetStructure | undefined;

        if (sn) {
          const myAtBatsJson = isMyTop ? sn.topAtBatsJson : sn.bottomAtBatsJson;
          const oppAtBatsJson = isMyTop ? sn.bottomAtBatsJson : sn.topAtBatsJson;
          const myStructJson = isMyTop
            ? sn.topStructureJson
            : sn.bottomStructureJson;
          const oppStructJson = isMyTop
            ? sn.bottomStructureJson
            : sn.topStructureJson;

          try {
            if (myAtBatsJson) {
              mySnapAbs = (JSON.parse(myAtBatsJson) as ScorebookV2AtBat[]).map(
                (ab) => normalizeLegacyForceOutAtBat(ab)
              );
            }
          } catch {}
          try {
            if (oppAtBatsJson) {
              oppSnapAbs = (JSON.parse(oppAtBatsJson) as ScorebookV2AtBat[]).map(
                (ab) => normalizeLegacyForceOutAtBat(ab)
              );
            }
          } catch {}
          try {
            if (myStructJson) {
              const mySt = JSON.parse(myStructJson) as ScorebookSheetStructure;
              for (const slot of mySt.batters || []) {
                if (slot.playerId && playerIdSet.has(slot.playerId)) {
                  matchRecordPlayerIds.add(slot.playerId);
                }
              }
            }
          } catch {}
          try {
            if (oppStructJson) {
              oppStructure = JSON.parse(oppStructJson) as ScorebookSheetStructure;
              for (const st of oppStructure.pitchers || []) {
                if (st.playerId && playerIdSet.has(st.playerId)) {
                  matchRecordPlayerIds.add(st.playerId);
                }
              }
            }
          } catch {}
        }

        const myQueueByInn = new Map<number, ScorebookV2AtBat[]>();
        for (const sAb of mySnapAbs) {
          const q = myQueueByInn.get(sAb.inning) || [];
          q.push(sAb);
          myQueueByInn.set(sAb.inning, q);
        }
        const oppQueueByInn = new Map<number, ScorebookV2AtBat[]>();
        for (const sAb of oppSnapAbs) {
          const q = oppQueueByInn.get(sAb.inning) || [];
          q.push(sAb);
          oppQueueByInn.set(sAb.inning, q);
        }

        const matchPlays: UnifiedDirectoryPlay[] = [];
        const myOffsets = new Map<number, number>();
        const oppOffsets = new Map<number, number>();

        for (const dbAb of dbAtBatsByMatchId.get(m.id) || []) {
          const isMyAttack = dbAb.isTop === isMyTop;
          let snapAb: ScorebookV2AtBat | undefined;
          if (isMyAttack) {
            const idx = myOffsets.get(dbAb.inning) || 0;
            myOffsets.set(dbAb.inning, idx + 1);
            snapAb = myQueueByInn.get(dbAb.inning)?.[idx];
          } else {
            const idx = oppOffsets.get(dbAb.inning) || 0;
            oppOffsets.set(dbAb.inning, idx + 1);
            snapAb = oppQueueByInn.get(dbAb.inning)?.[idx];
          }
          matchPlays.push({
            id: dbAb.id,
            matchId: m.id,
            inning: dbAb.inning,
            isMyAttack,
            dbBatterId: dbAb.batterId,
            dbPitcherId: dbAb.pitcherId,
            rawResult: dbAb.result,
            snapAb,
            dbAdvances: advancesByAtBatId.get(dbAb.id) || [],
          });
        }

        // スナップショットのみに存在する打席（DB未展開分）も漏れなく補完
        for (const [inn, q] of myQueueByInn.entries()) {
          const used = myOffsets.get(inn) || 0;
          for (let idx = used; idx < q.length; idx++) {
            const sAb = q[idx];
            matchPlays.push({
              id: sAb.id || `snap_my_${m.id}_${inn}_${idx}`,
              matchId: m.id,
              inning: inn,
              isMyAttack: true,
              dbBatterId: sAb.batterPlayerId || null,
              dbPitcherId: sAb.pitcherPlayerId || null,
              rawResult: sAb.resultCode || null,
              snapAb: sAb,
              dbAdvances: [],
            });
          }
        }
        for (const [inn, q] of oppQueueByInn.entries()) {
          const used = oppOffsets.get(inn) || 0;
          for (let idx = used; idx < q.length; idx++) {
            const sAb = q[idx];
            matchPlays.push({
              id: sAb.id || `snap_opp_${m.id}_${inn}_${idx}`,
              matchId: m.id,
              inning: inn,
              isMyAttack: false,
              dbBatterId: sAb.batterPlayerId || null,
              dbPitcherId: sAb.pitcherPlayerId || null,
              rawResult: sAb.resultCode || null,
              snapAb: sAb,
              dbAdvances: [],
            });
          }
        }

        const resolveRosterPlayerId = (
          directId: string | null | undefined,
          rawName: string | null | undefined
        ): string => {
          if (directId && playerIdSet.has(directId)) {
            return directId;
          }
          const clean = normalizeDirNameKey(rawName);
          if (!clean) return "";
          return playerIdByCleanName.get(clean) || "";
        };

        const defensePlaysByInning = new Map<number, HalfInningAtBatPitchingInput[]>();

        for (const play of matchPlays) {
          const cls = classifyAtBatResultToken(play.rawResult, play.snapAb);

          if (play.isMyAttack) {
            const fallbackName =
              play.snapAb?.batterName?.trim() ||
              extractBatterNameFromLog(playLogDescByAtBatId.get(play.id)) ||
              "";
            const batterPlayerId = resolveRosterPlayerId(
              play.dbBatterId || play.snapAb?.batterPlayerId,
              fallbackName
            );
            if (batterPlayerId) {
              matchRecordPlayerIds.add(batterPlayerId);
            }

            if (cls.isUnfinishedRunnerOut) {
              continue;
            }

            const chargeSoToPrior = isMidAtBatStrikeoutChargedToPriorBatter(
              play.snapAb?.midAtBatPriorBatter,
              cls.isStrikeout
            );
            const priorInfo =
              chargeSoToPrior && play.snapAb?.midAtBatPriorBatter
                ? play.snapAb.midAtBatPriorBatter
                : null;
            const priorPlayerId = priorInfo
              ? resolveRosterPlayerId(priorInfo.playerId, priorInfo.name)
              : "";
            if (priorPlayerId) {
              matchRecordPlayerIds.add(priorPlayerId);
            }

            const creditedBatterId = priorPlayerId || batterPlayerId;
            if (!creditedBatterId) continue;

            const bAgg = ensureBatterAgg(creditedBatterId);
            bAgg.pa += 1;
            if (cls.isOfficialAtBat) {
              bAgg.ab += 1;
            }
            if (cls.isHit) {
              bAgg.hits += 1;
            }
            if (cls.isHomeRun) {
              bAgg.hr += 1;
            }
            if (cls.isWalk || cls.isHbp) {
              bAgg.walks += 1;
            }
          } else {
            const fallbackPitcher = play.snapAb?.pitcherName?.trim() || "";
            const cleanPitcher = normalizeDirNameKey(fallbackPitcher);
            const matchedStint = oppStructure?.pitchers?.find(
              (st) =>
                (play.dbPitcherId && st.playerId === play.dbPitcherId) ||
                (cleanPitcher && normalizeDirNameKey(st.name) === cleanPitcher)
            );
            const pitcherPlayerId = resolveRosterPlayerId(
              play.dbPitcherId ||
                play.snapAb?.pitcherPlayerId ||
                matchedStint?.playerId,
              fallbackPitcher || matchedStint?.name
            );
            if (pitcherPlayerId) {
              matchRecordPlayerIds.add(pitcherPlayerId);
            }

            const priorInfo = play.snapAb?.midAtBatPriorPitcher ?? null;
            let priorPitcherId = "";
            if (priorInfo) {
              const cleanPrior = normalizeDirNameKey(priorInfo.name);
              const matchedPriorStint = oppStructure?.pitchers?.find(
                (st) =>
                  (priorInfo.playerId && st.playerId === priorInfo.playerId) ||
                  (cleanPrior && normalizeDirNameKey(st.name) === cleanPrior)
              );
              const candidatePriorId = resolveRosterPlayerId(
                priorInfo.playerId || matchedPriorStint?.playerId,
                priorInfo.name || matchedPriorStint?.name
              );
              if (candidatePriorId && candidatePriorId !== pitcherPlayerId) {
                priorPitcherId = candidatePriorId;
                matchRecordPlayerIds.add(priorPitcherId);
              }
            }

            if (pitcherPlayerId) {
              const pAgg = ensurePitcherAgg(pitcherPlayerId);
              const chargeWalkToPrior =
                Boolean(priorPitcherId) &&
                isMidAtBatWalkChargedToPriorPitcher(priorInfo, cls.isWalk);

              if (cls.isHit) {
                pAgg.hitsAllowed += 1;
              }
              if (cls.isStrikeout) {
                pAgg.strikeouts += 1;
              }
              if (cls.isWalk) {
                if (chargeWalkToPrior && priorPitcherId) {
                  ensurePitcherAgg(priorPitcherId).walks += 1;
                } else {
                  pAgg.walks += 1;
                }
              }
              if (cls.isHbp) {
                pAgg.walks += 1;
              }
            }

            const mappedDbAdvs: HalfInningAdvanceEventInput[] = play.dbAdvances
              .filter(
                (a) =>
                  a.toBase >= 1 &&
                  a.toBase <= 4 &&
                  a.fromBase >= 0 &&
                  a.fromBase <= 3 &&
                  !(a.fromBase > 0 && !a.isOut && a.fromBase === a.toBase)
              )
              .map((a) => ({
                fromBase: a.fromBase as 0 | 1 | 2 | 3,
                toBase: a.toBase as 1 | 2 | 3 | 4,
                isOut: Boolean(a.isOut),
                reason: String(a.reason || ""),
              }));
            const effectiveAdvs =
              play.snapAb &&
              Array.isArray(play.snapAb.advances) &&
              play.snapAb.advances.length > 0
                ? mapSnapshotAdvancesToPitchingEvents(play.snapAb.advances)
                : mappedDbAdvs;
            const dbSafeRuns = play.dbAdvances.filter(
              (a) => !a.isOut && a.toBase === 4
            ).length;

            const innPlays = defensePlaysByInning.get(play.inning) || [];
            innPlays.push({
              atBatId: play.id,
              pitcherKey: pitcherPlayerId,
              priorPitcherKey: priorPitcherId || undefined,
              rawResult: play.rawResult,
              runsInPlay: Math.max(play.snapAb?.runsInPlay || 0, dbSafeRuns),
              snapAb: play.snapAb,
              advances: effectiveAdvs,
            });
            defensePlaysByInning.set(play.inning, innPlays);
          }
        }

        const sortedDefInns = Array.from(defensePlaysByInning.entries()).sort(
          (a, b) => a[0] - b[0]
        );
        for (const [, halfPlays] of sortedDefInns) {
          const details = evaluateHalfInningEarnedRunDetails(halfPlays);
          for (const [pKey, ch] of details.pitcherCharges.entries()) {
            if (!pKey || !playerIdSet.has(pKey)) continue;
            const pAgg = ensurePitcherAgg(pKey);
            pAgg.outs += ch.outs;
            pAgg.battersFaced += ch.battersFaced;
          }
        }
      }
    }

    const { byPlayerId: aggregatedPosMap } = await aggregateTeamPlayerPositions(
      c.env.DB,
      teamId,
      rawPlayers.map((rp) => ({
        id: rp.id,
        name: rp.name,
        uniformNumber: rp.uniformNumber,
        primaryPosition: rp.primaryPosition,
        subPositions: rp.subPositions,
      }))
    );

    const formatPitcherInningsText = (outs: number): string => {
      const full = Math.floor(outs / 3);
      const rem = outs % 3;
      return rem > 0 ? `${full} ${rem}/3` : `${full}`;
    };

    const playersTodayKey = getTodayJstDateKey();
    const prepareSortableEntry = (p: (typeof rawPlayers)[number]) => {
      const rawPeriods = periodsByPlayerId.get(p.id) || [];
      const effectiveToday = resolveEffectivePlayerConditionOnDate({
        conditionPeriods: rawPeriods,
        fallbackStatus: p.conditionStatus,
        fallbackNote: p.conditionNote,
        dateKey: playersTodayKey,
        todayKey: playersTodayKey,
      });
      return {
        raw: p,
        rawPeriods,
        effectiveToday,
        conditionStatus: effectiveToday.status,
        uniformNumber: p.uniformNumber,
        name: p.name,
      };
    };

    const formatDirectoryPlayer = ({
      raw: p,
      rawPeriods,
      effectiveToday,
    }: ReturnType<typeof prepareSortableEntry>) => {
      const bStat = battingMap.get(p.id);
      const pStat = pitchingMap.get(p.id);

      const batting =
        bStat && bStat.pa > 0
          ? {
              pa: bStat.pa,
              ab: bStat.ab,
              hits: bStat.hits,
              hr: bStat.hr,
              walks: bStat.walks,
              avg: formatOfficialBaseballRate(bStat.hits, bStat.ab, ".000"),
            }
          : null;

      const pitching =
        pStat && (pStat.battersFaced > 0 || pStat.outs > 0 || pStat.walks > 0)
          ? {
              battersFaced: pStat.battersFaced,
              outs: pStat.outs,
              inningsText: formatPitcherInningsText(pStat.outs),
              strikeouts: pStat.strikeouts,
              hitsAllowed: pStat.hitsAllowed,
              walks: pStat.walks,
            }
          : null;

      let parsedSubs: string[] = [];
      if (Array.isArray(p.subPositions)) {
        parsedSubs = p.subPositions;
      } else if (typeof p.subPositions === "string") {
        try {
          const parsed = JSON.parse(p.subPositions);
          if (Array.isArray(parsed)) parsedSubs = parsed;
        } catch {}
      }

      const posAgg = aggregatedPosMap.get(p.id);

      let joinedTs: number | null = null;
      if (p.joinedAt instanceof Date) {
        joinedTs = Math.floor(p.joinedAt.getTime() / 1000);
      } else if (typeof p.joinedAt === "number") {
        joinedTs = p.joinedAt;
      }

      const normalizedCondition = effectiveToday.status;
      const resolvedPrivateNote =
        normalizedCondition !== "active"
          ? effectiveToday.note ?? p.conditionNote
          : p.conditionNote;
      const maskedPeriods = maskConditionPeriodsForViewer(rawPeriods, canManagePlayers);
      const activeConditionPeriod = effectiveToday.period
        ? maskConditionPeriodsForViewer([effectiveToday.period], canManagePlayers)[0] || null
        : null;
      const upcomingRaw = findUpcomingPlayerConditionPeriod(rawPeriods, playersTodayKey);
      const upcomingConditionPeriod = upcomingRaw
        ? maskConditionPeriodsForViewer([upcomingRaw], canManagePlayers)[0] || null
        : null;

      const profileDetails = parsePlayerProfileDetails(p.profileDetails);
      const isSelf = Boolean(p.userId && callerPerm.searchUserIds.includes(p.userId));
      const isLinkedChild = callerPerm.linkedChildIds.has(p.id);
      const canEditProfile =
        callerPerm.canMutate && (canManagePlayers || isSelf || isLinkedChild);
      const hasMatchRecords =
        matchRecordPlayerIds.has(p.id) ||
        Boolean(posAgg && posAgg.totalPositionGames > 0) ||
        Boolean(bStat && bStat.pa > 0) ||
        Boolean(pStat && (pStat.battersFaced > 0 || pStat.outs > 0 || pStat.walks > 0));

      return {
        id: p.id,
        name: p.name,
        nameKana: p.nameKana || null,
        uniformNumber: p.uniformNumber,
        nickname: p.nickname || null,
        primaryPosition: posAgg ? posAgg.primaryPosition : (p.primaryPosition || null),
        subPositions: posAgg ? posAgg.subPositions : parsedSubs,
        registeredPrimaryPosition: posAgg
          ? posAgg.registeredPrimaryPosition
          : (p.primaryPosition || null),
        registeredSubPositions: parsedSubs,
        positionCounts: posAgg ? posAgg.positionCounts : [],
        totalPositionGames: posAgg ? posAgg.totalPositionGames : 0,
        positionSource: posAgg ? posAgg.positionSource : "profile",
        throws: p.throws || null,
        bats: p.bats || null,
        height: p.height ?? null,
        weight: profileDetails.hideWeight ? null : (p.weight ?? null),
        editableWeight: canEditProfile ? (p.weight ?? null) : null,
        profileImageUrl: p.profileImageUrl || null,
        notes: p.notes || null,
        profileDetails,
        isSelf,
        isLinkedChild,
        canEditProfile,
        hasLinkedUser: Boolean(p.userId),
        conditionStatus: normalizedCondition,
        conditionNote: canManagePlayers ? resolvedPrivateNote || null : null,
        conditionPeriods: maskedPeriods,
        activeConditionPeriod,
        upcomingConditionPeriod,
        isCaptain: Boolean(teamRow.captainId && teamRow.captainId === p.id),
        isActive: p.isActive !== false,
        hasMatchRecords,
        joinedAt: joinedTs,
        batting,
        pitching,
      };
    };

    const sortedPlayers = rawPlayers
      .filter((p) => p.isActive !== false)
      .map(prepareSortableEntry)
      .sort(comparePlayersByConditionAndUniform)
      .map(formatDirectoryPlayer);

    const archivedPlayers = canManagePlayers
      ? rawPlayers
          .filter((p) => p.isActive === false)
          .map(prepareSortableEntry)
          .sort(comparePlayersByConditionAndUniform)
          .map(formatDirectoryPlayer)
      : [];

    const mySelfPlayer = sortedPlayers.find((p) => p.isSelf) || null;
    const myLinkedChildIds = sortedPlayers
      .filter((p) => p.isLinkedChild)
      .map((p) => p.id);

    return c.json({
      success: true,
      isDemo: false,
      canManagePlayers,
      mySelfPlayerId: mySelfPlayer?.id || null,
      myLinkedChildIds,
      canClaimSelfPlayer:
        callerPerm.canMutate && callerPerm.searchUserIds.length > 0 && !mySelfPlayer,
      team: {
        id: teamRow.id,
        name: `${teamRow.orgName ? `${teamRow.orgName} ` : ""}${teamRow.name}`.trim(),
        orgName: teamRow.orgName || teamRow.name,
        teamName: teamRow.name,
        managerName: teamRow.managerName || null,
        logoImageUrl: teamRow.logoImageUrl || null,
        coverImageUrl: teamRow.coverImageUrl || null,
        year: teamRow.year || 2026,
        captainId: teamRow.captainId || null,
      },
      players: sortedPlayers,
      archivedPlayers,
    });
  } catch (err: unknown) {
    console.error("Failed to fetch LIFF players directory:", err);
    return c.json(
      { success: false, error: err instanceof Error ? err.message : "選手名鑑の取得に失敗しました" },
      500
    );
  }
});

/**
 * ➕ 選手新規登録・一括登録API (POST /players/create)
 * - 指導者・管理者（`canManagePlayers`）限定
 * - 1名ずつの詳細登録およびテキスト一括登録（最大60名）の双方に対応
 */
app.post("/players/create", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  interface PlayerCreateInputItem {
    name?: string;
    nameKana?: string | null;
    uniformNumber?: string | null;
    nickname?: string | null;
    primaryPosition?: string | null;
    throws?: string | null;
    bats?: string | null;
    gradeOrAge?: string | null;
    joinedAt?: string | number | null;
  }

  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      userId?: string | null;
      userName?: string | null;
      players?: PlayerCreateInputItem[];
      name?: string;
      nameKana?: string | null;
      uniformNumber?: string | null;
      nickname?: string | null;
      primaryPosition?: string | null;
      throws?: string | null;
      bats?: string | null;
      gradeOrAge?: string | null;
      joinedAt?: string | number | null;
    };

    const teamId = (body.teamId || "").trim();
    const rawItems: PlayerCreateInputItem[] = Array.isArray(body.players)
      ? body.players
      : body.name
        ? [
            {
              name: body.name,
              nameKana: body.nameKana,
              uniformNumber: body.uniformNumber,
              nickname: body.nickname,
              primaryPosition: body.primaryPosition,
              throws: body.throws,
              bats: body.bats,
              gradeOrAge: body.gradeOrAge,
              joinedAt: body.joinedAt,
            },
          ]
        : [];

    const validItems = rawItems
      .map((item) => ({
        name: (item.name || "").trim().slice(0, 50),
        nameKana: item.nameKana ? item.nameKana.trim().slice(0, 80) : null,
        uniformNumber: (item.uniformNumber ?? "").trim().slice(0, 8),
        nickname: item.nickname ? item.nickname.trim().slice(0, 40) : null,
        primaryPosition:
          normalizeCanonicalPositionCode(item.primaryPosition) ||
          (item.primaryPosition ? item.primaryPosition.trim().slice(0, 12) : null),
        throws:
          item.throws === "R" || item.throws === "L"
            ? item.throws
            : null,
        bats:
          item.bats === "R" || item.bats === "L" || item.bats === "S"
            ? item.bats
            : null,
        gradeOrAge: item.gradeOrAge ? item.gradeOrAge.trim().slice(0, 24) : null,
        joinedAt: item.joinedAt ?? null,
      }))
      .filter((item) => item.name.length > 0);

    if (validItems.length === 0) {
      return c.json({ success: false, error: "登録する選手名を入力してください" }, 400);
    }
    if (validItems.length > 60) {
      return c.json(
        { success: false, error: "一度に登録できる選手は最大60名までです" },
        400
      );
    }

    if (!teamId || teamId === "demo-team") {
      const demoCreated = validItems.map((item, idx) => ({
        id: `demo-player-new-${Date.now()}-${idx}`,
        name: item.name,
        nameKana: item.nameKana,
        uniformNumber: item.uniformNumber,
        nickname: item.nickname,
        primaryPosition: item.primaryPosition,
        throws: item.throws,
        bats: item.bats,
        gradeOrAge: item.gradeOrAge,
      }));
      return c.json({
        success: true,
        isDemo: true,
        createdCount: demoCreated.length,
        createdPlayers: demoCreated,
      });
    }

    const teamRow = await db
      .select({
        id: teams.id,
        createdBy: teams.createdBy,
        organizationId: teams.organizationId,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();

    if (!teamRow) {
      return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
    }

    const perm = await resolveCallerPlayerEditPermissions(c, db, {
      teamId,
      userId: body.userId || extractHeaderUserId(c) || null,
      userName: body.userName || extractHeaderUserName(c) || null,
      createdBy: teamRow.createdBy,
      organizationId: teamRow.organizationId,
    });

    if (!perm.canManagePlayers) {
      return c.json(
        {
          success: false,
          error: "選手を登録する権限がありません（監督・指導者・管理者のみ登録できます）",
        },
        403
      );
    }

    const nowTs = Math.floor(Date.now() / 1000);
    const createdPlayers: Array<{
      id: string;
      name: string;
      uniformNumber: string;
      joinedDateKey: string | null;
    }> = [];

    const insertStmts = validItems.map((item) => {
      const newPlayerId = crypto.randomUUID();
      const { unixSeconds: joinedAtSeconds, dateKey: joinedDateKey } =
        parseDateInputToUnixSeconds(item.joinedAt);
      const profileDetailsJson = item.gradeOrAge
        ? JSON.stringify(parsePlayerProfileDetails({ gradeOrAge: item.gradeOrAge }))
        : null;

      createdPlayers.push({
        id: newPlayerId,
        name: item.name,
        uniformNumber: item.uniformNumber,
        joinedDateKey,
      });

      return c.env.DB.prepare(
        `INSERT INTO players (
          id, team_id, name, name_kana, uniform_number, nickname,
          primary_position, throws, bats, profile_details,
          is_active, condition_status, joined_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?, ?)`
      ).bind(
        newPlayerId,
        teamId,
        item.name,
        item.nameKana || null,
        item.uniformNumber,
        item.nickname || null,
        item.primaryPosition || null,
        item.throws || null,
        item.bats || null,
        profileDetailsJson,
        joinedAtSeconds,
        nowTs
      );
    });

    await c.env.DB.batch(insertStmts);

    const joinCleanupTargets = createdPlayers.filter((cp) => Boolean(cp.joinedDateKey));
    if (joinCleanupTargets.length > 0) {
      await Promise.all(
        joinCleanupTargets.map((cp) =>
          cleanupPreJoinMatchAttendance(
            c.env.DB,
            teamId,
            cp.id,
            cp.joinedDateKey as string
          ).catch(() => {})
        )
      );
    }

    return c.json({
      success: true,
      isDemo: false,
      createdCount: createdPlayers.length,
      createdPlayers: createdPlayers.map(({ id, name, uniformNumber }) => ({
        id,
        name,
        uniformNumber,
      })),
    });
  } catch (err: unknown) {
    console.error("Failed to create LIFF players:", err);
    return c.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "選手の登録に失敗しました",
      },
      500
    );
  }
});

/**
 * 📦 選手の在籍外（卒団・退団）アーカイブ切替API (POST /players/:playerId/archive)
 * - 過去の試合記録・通算成績を保持したまま `players.is_active` を切り替える
 */
app.post("/players/:playerId/archive", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  const playerId = c.req.param("playerId");

  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      isActive?: boolean;
      userId?: string | null;
      userName?: string | null;
    };

    const teamId = (body.teamId || "").trim();
    const nextIsActive = body.isActive === true;

    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        playerId,
        isActive: nextIsActive,
      });
    }

    const [teamRow, existingPlayer] = await Promise.all([
      db
        .select({
          id: teams.id,
          captainId: teams.captainId,
          createdBy: teams.createdBy,
          organizationId: teams.organizationId,
        })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select({ id: players.id, name: players.name })
        .from(players)
        .where(and(eq(players.id, playerId), eq(players.teamId, teamId)))
        .get(),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
    }
    if (!existingPlayer) {
      return c.json({ success: false, error: "対象の選手が見つかりません" }, 404);
    }

    const perm = await resolveCallerPlayerEditPermissions(c, db, {
      teamId,
      userId: body.userId || extractHeaderUserId(c) || null,
      userName: body.userName || extractHeaderUserName(c) || null,
      createdBy: teamRow.createdBy,
      organizationId: teamRow.organizationId,
    });

    if (!perm.canManagePlayers) {
      return c.json(
        {
          success: false,
          error: "在籍ステータスを変更する権限がありません（監督・指導者・管理者のみ操作できます）",
        },
        403
      );
    }

    await db
      .update(players)
      .set({ isActive: nextIsActive })
      .where(and(eq(players.id, playerId), eq(players.teamId, teamId)));

    if (!nextIsActive && teamRow.captainId === playerId) {
      await db
        .update(teams)
        .set({ captainId: null })
        .where(eq(teams.id, teamId));
    }

    return c.json({
      success: true,
      isDemo: false,
      playerId,
      isActive: nextIsActive,
    });
  } catch (err: unknown) {
    console.error("Failed to toggle player archive status:", err);
    return c.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "在籍ステータスの更新に失敗しました",
      },
      500
    );
  }
});

/**
 * 🗑️ 選手の完全削除API (DELETE /players/:playerId)
 * - 誤登録削除用：過去の試合出場・打席・走塁記録が1件でもある場合は409で拒否し「在籍外（卒団・退団）」へ誘導する
 */
app.delete("/players/:playerId", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  const playerId = c.req.param("playerId");

  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      teamId?: string;
      userId?: string | null;
      userName?: string | null;
    };
    const teamId = (c.req.query("teamId") || body.teamId || "").trim();

    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        playerId,
      });
    }

    const [teamRow, existingPlayer] = await Promise.all([
      db
        .select({
          id: teams.id,
          createdBy: teams.createdBy,
          organizationId: teams.organizationId,
        })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select({
          id: players.id,
          profileImageUrl: players.profileImageUrl,
          profileDetails: players.profileDetails,
        })
        .from(players)
        .where(and(eq(players.id, playerId), eq(players.teamId, teamId)))
        .get(),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
    }
    if (!existingPlayer) {
      return c.json({ success: false, error: "対象の選手が見つかりません" }, 404);
    }

    const perm = await resolveCallerPlayerEditPermissions(c, db, {
      teamId,
      userId: body.userId || extractHeaderUserId(c) || null,
      userName: body.userName || extractHeaderUserName(c) || null,
      createdBy: teamRow.createdBy,
      organizationId: teamRow.organizationId,
    });

    if (!perm.canManagePlayers) {
      return c.json(
        {
          success: false,
          error: "選手を削除する権限がありません（監督・指導者・管理者のみ操作できます）",
        },
        403
      );
    }

    const [abRow, advRow, lineupRow, jsonLineupRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id FROM at_bats WHERE batter_id = ? OR pitcher_id = ? LIMIT 1`
      )
        .bind(playerId, playerId)
        .first<{ id: string }>(),
      c.env.DB.prepare(
        `SELECT id FROM base_advances WHERE runner_id = ? LIMIT 1`
      )
        .bind(playerId)
        .first<{ id: string }>()
        .catch(() => null),
      c.env.DB.prepare(
        `SELECT id FROM match_lineups WHERE player_id = ? LIMIT 1`
      )
        .bind(playerId)
        .first<{ id: string }>()
        .catch(() => null),
      c.env.DB.prepare(
        `SELECT id FROM matches WHERE team_id = ? AND my_lineup LIKE ? LIMIT 1`
      )
        .bind(teamId, `%${playerId}%`)
        .first<{ id: string }>()
        .catch(() => null),
    ]);

    if (abRow || advRow || lineupRow || jsonLineupRow) {
      return c.json(
        {
          success: false,
          code: "HAS_MATCH_RECORDS",
          error:
            "過去の試合記録が存在するため完全削除できません。戦績データを保護するため「在籍外（卒団・退団）」へ移動してください。",
        },
        409
      );
    }

    const details = parsePlayerProfileDetails(existingPlayer.profileDetails);
    await deleteR2UrlsSafely(c.env.BUCKET, [
      existingPlayer.profileImageUrl?.startsWith("/api/images/players/")
        ? existingPlayer.profileImageUrl
        : null,
      details.actionImageUrl?.startsWith("/api/images/players/")
        ? details.actionImageUrl
        : null,
    ]);

    await Promise.all([
      db
        .delete(eventCarpoolRiders)
        .where(eq(eventCarpoolRiders.playerId, playerId))
        .catch(() => null),
      db
        .delete(teamFeeRecords)
        .where(
          and(
            eq(teamFeeRecords.teamId, teamId),
            eq(teamFeeRecords.targetType, "player"),
            eq(teamFeeRecords.targetId, playerId),
            eq(teamFeeRecords.status, "unpaid")
          )
        )
        .catch(() => null),
    ]);

    await c.env.DB.batch([
      c.env.DB.prepare(
        `DELETE FROM player_condition_periods WHERE player_id = ?`
      ).bind(playerId),
      c.env.DB.prepare(
        `DELETE FROM parent_child_relations WHERE child_id = ?`
      ).bind(playerId),
      c.env.DB.prepare(
        `DELETE FROM team_group_members WHERE player_id = ?`
      ).bind(playerId),
      c.env.DB.prepare(`DELETE FROM attendances WHERE player_id = ?`).bind(
        playerId
      ),
      c.env.DB.prepare(
        `UPDATE teams SET captain_id = NULL WHERE id = ? AND captain_id = ?`
      ).bind(teamId, playerId),
      c.env.DB.prepare(`DELETE FROM players WHERE id = ? AND team_id = ?`).bind(
        playerId,
        teamId
      ),
    ]).catch(async () => {
      await c.env.DB.prepare(
        `DELETE FROM players WHERE id = ? AND team_id = ?`
      )
        .bind(playerId, teamId)
        .run();
    });

    return c.json({
      success: true,
      isDemo: false,
      playerId,
    });
  } catch (err: unknown) {
    console.error("Failed to delete player:", err);
    return c.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "選手の削除に失敗しました",
      },
      500
    );
  }
});

/**
 * ✏️ 選手名鑑プロフィール更新API (POST /players/:playerId/profile)
 * - 選手本人（`players.userId`一致）・紐付け済み保護者（`parent_child_relations`）・指導者/管理者が更新可能
 * - `背番号`・`正式登録名`・`主将設定` は公式スコアブック整合性保護のため指導者/管理者のみ変更可能
 */
app.post("/players/:playerId/profile", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  const playerId = c.req.param("playerId");

  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      userId?: string | null;
      userName?: string | null;
      // 指導者・管理者限定項目
      name?: string;
      uniformNumber?: string | null;
      isCaptain?: boolean;
      joinedAt?: string | number | null;
      // 本人・保護者・指導者共通項目
      nameKana?: string | null;
      nickname?: string | null;
      registeredPrimaryPosition?: string | null;
      registeredSubPositions?: string[];
      throws?: string | null;
      bats?: string | null;
      height?: number | string | null;
      weight?: number | string | null;
      notes?: string | null;
      profileDetails?: Partial<PlayerProfileDetails> | null;
    };

    const normalizeSubmittedUniform = (raw: string | null | undefined): string => {
      if (raw === null || raw === undefined) return "";
      const cleaned = raw
        .replace(/[０-９]/g, (ch) =>
          String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
        )
        .trim()
        .replace(/^[#＃]+/, "");
      if (
        !cleaned ||
        cleaned === "-" ||
        cleaned === "--" ||
        cleaned === "ー" ||
        cleaned === "なし" ||
        cleaned === "未設定"
      ) {
        return "";
      }
      return cleaned.slice(0, 6);
    };

    const hasUniformField = Object.prototype.hasOwnProperty.call(
      body,
      "uniformNumber"
    );

    const teamId = (body.teamId || c.req.query("teamId") || "").trim();

    const cleanNameKana =
      typeof body.nameKana === "string" && body.nameKana.trim()
        ? body.nameKana.trim().slice(0, 50)
        : null;
    const cleanNickname =
      typeof body.nickname === "string" && body.nickname.trim()
        ? body.nickname.trim().slice(0, 24)
        : null;
    const cleanPrimaryPos = normalizeCanonicalPositionCode(body.registeredPrimaryPosition);

    const rawSubs = Array.isArray(body.registeredSubPositions)
      ? body.registeredSubPositions
      : [];
    const subSet = new Set<string>();
    const cleanSubPositions: string[] = [];
    for (const s of rawSubs) {
      const code = normalizeCanonicalPositionCode(s);
      if (code && code !== cleanPrimaryPos && !subSet.has(code)) {
        subSet.add(code);
        cleanSubPositions.push(code);
        if (cleanSubPositions.length >= 5) break;
      }
    }

    const cleanThrows =
      body.throws === "R" || body.throws === "L" ? body.throws : null;
    const cleanBats =
      body.bats === "R" || body.bats === "L" || body.bats === "B"
        ? body.bats
        : null;

    const parseBoundedInt = (
      val: number | string | null | undefined,
      min: number,
      max: number
    ): number | null => {
      if (val === null || val === undefined || val === "") return null;
      const num = typeof val === "number" ? val : Number(String(val).trim());
      if (!Number.isFinite(num)) return null;
      const rounded = Math.round(num);
      return rounded >= min && rounded <= max ? rounded : null;
    };

    const cleanHeight = parseBoundedInt(body.height, 90, 230);
    const cleanWeight = parseBoundedInt(body.weight, 15, 160);
    const cleanNotes =
      typeof body.notes === "string" && body.notes.trim()
        ? body.notes.trim().slice(0, 200)
        : null;
    const cleanDetails = parsePlayerProfileDetails(body.profileDetails);

    if (!teamId || teamId === "demo-team" || playerId.startsWith("demo-")) {
      const demoName =
        typeof body.name === "string" && body.name.trim()
          ? body.name.trim().slice(0, 40)
          : undefined;
      const demoUniform =
        hasUniformField &&
        (typeof body.uniformNumber === "string" || body.uniformNumber === null)
          ? normalizeSubmittedUniform(body.uniformNumber)
          : undefined;
      const demoJoined =
        body.joinedAt !== undefined
          ? parseDateInputToUnixSeconds(body.joinedAt).unixSeconds
          : undefined;

      return c.json({
        success: true,
        isDemo: true,
        playerId,
        updated: {
          ...(demoName ? { name: demoName } : {}),
          ...(demoUniform !== undefined ? { uniformNumber: demoUniform } : {}),
          ...(typeof body.isCaptain === "boolean" ? { isCaptain: body.isCaptain } : {}),
          ...(demoJoined !== undefined ? { joinedAt: demoJoined } : {}),
          nameKana: cleanNameKana,
          nickname: cleanNickname,
          registeredPrimaryPosition: cleanPrimaryPos,
          registeredSubPositions: cleanSubPositions,
          throws: cleanThrows,
          bats: cleanBats,
          height: cleanHeight,
          weight: cleanDetails.hideWeight ? null : cleanWeight,
          editableWeight: cleanWeight,
          notes: cleanNotes,
          profileDetails: cleanDetails,
        },
      });
    }

    const [teamRow, existingPlayer] = await Promise.all([
      db
        .select({
          id: teams.id,
          captainId: teams.captainId,
          createdBy: teams.createdBy,
          organizationId: teams.organizationId,
        })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select({
          id: players.id,
          teamId: players.teamId,
          name: players.name,
          uniformNumber: players.uniformNumber,
          userId: players.userId,
          joinedAt: players.joinedAt,
          profileDetails: players.profileDetails,
        })
        .from(players)
        .where(and(eq(players.id, playerId), eq(players.teamId, teamId)))
        .get(),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
    }
    if (!existingPlayer) {
      return c.json({ success: false, error: "対象の選手が見つかりません" }, 404);
    }

    const perm = await resolveCallerPlayerEditPermissions(c, db, {
      teamId,
      userId: body.userId || c.req.query("userId"),
      userName: body.userName || c.req.query("userName"),
      createdBy: teamRow.createdBy,
      organizationId: teamRow.organizationId,
    });

    const isSelf = Boolean(
      existingPlayer.userId && perm.searchUserIds.includes(existingPlayer.userId)
    );
    const isLinkedChild = perm.linkedChildIds.has(playerId);

    if (!perm.canMutate || (!perm.canManagePlayers && !isSelf && !isLinkedChild)) {
      return c.json(
        {
          success: false,
          error:
            "この選手のプロフィールを編集する権限がありません（ご本人・紐付け保護者・指導者のみ編集できます）",
        },
        403
      );
    }

    const existingJoinedSeconds =
      existingPlayer.joinedAt instanceof Date
        ? Math.floor(existingPlayer.joinedAt.getTime() / 1000)
        : typeof existingPlayer.joinedAt === "number"
        ? existingPlayer.joinedAt
        : null;

    let nextName = existingPlayer.name;
    let nextUniform = existingPlayer.uniformNumber;
    let nextCaptainId = teamRow.captainId || null;
    let shouldUpdateTeamCaptain = false;
    let nextJoinedSeconds: number | null = existingJoinedSeconds;
    let nextJoinedDate: Date | null =
      existingJoinedSeconds !== null ? new Date(existingJoinedSeconds * 1000) : null;
    let nextJoinedDateKey: string | null = null;

    if (perm.canManagePlayers) {
      if (typeof body.name === "string" && body.name.trim()) {
        nextName = body.name.trim().slice(0, 40);
      }
      if (
        hasUniformField &&
        (typeof body.uniformNumber === "string" || body.uniformNumber === null)
      ) {
        nextUniform = normalizeSubmittedUniform(body.uniformNumber);
      }
      if (typeof body.isCaptain === "boolean") {
        if (body.isCaptain && teamRow.captainId !== playerId) {
          nextCaptainId = playerId;
          shouldUpdateTeamCaptain = true;
        } else if (!body.isCaptain && teamRow.captainId === playerId) {
          nextCaptainId = null;
          shouldUpdateTeamCaptain = true;
        }
      }
      if (body.joinedAt !== undefined) {
        const parsedJoin = parseDateInputToUnixSeconds(body.joinedAt);
        nextJoinedSeconds = parsedJoin.unixSeconds;
        nextJoinedDateKey = parsedJoin.dateKey;
        nextJoinedDate =
          parsedJoin.unixSeconds !== null ? new Date(parsedJoin.unixSeconds * 1000) : null;
      }
    }

    // 写真専用APIで更新された背景プレー写真URLがプロフィール保存で消えないよう既存DB値を優先保護
    const existingDetails = parsePlayerProfileDetails(existingPlayer.profileDetails);
    const mergedDetails: PlayerProfileDetails = {
      ...cleanDetails,
      actionImageUrl:
        body.profileDetails &&
        Object.prototype.hasOwnProperty.call(body.profileDetails, "actionImageUrl") &&
        body.profileDetails.actionImageUrl !== undefined
          ? cleanDetails.actionImageUrl
          : existingDetails.actionImageUrl,
    };

    await db
      .update(players)
      .set({
        name: nextName,
        nameKana: cleanNameKana,
        uniformNumber: nextUniform,
        nickname: cleanNickname,
        primaryPosition: cleanPrimaryPos,
        subPositions: cleanSubPositions,
        throws: cleanThrows,
        bats: cleanBats,
        height: cleanHeight,
        weight: cleanWeight,
        notes: cleanNotes,
        profileDetails: JSON.stringify(mergedDetails),
        joinedAt: nextJoinedDate,
      })
      .where(and(eq(players.id, playerId), eq(players.teamId, teamId)));

    if (shouldUpdateTeamCaptain) {
      await db
        .update(teams)
        .set({ captainId: nextCaptainId })
        .where(eq(teams.id, teamId));
    }

    let cleanedPastMatchesCount = 0;
    if (nextJoinedDateKey) {
      cleanedPastMatchesCount = await cleanupPreJoinMatchAttendance(
        c.env.DB,
        teamId,
        playerId,
        nextJoinedDateKey
      );
    }

    return c.json({
      success: true,
      isDemo: false,
      playerId,
      captainId: nextCaptainId,
      cleanedPastMatchesCount,
      updated: {
        name: nextName,
        nameKana: cleanNameKana,
        uniformNumber: nextUniform,
        nickname: cleanNickname,
        registeredPrimaryPosition: cleanPrimaryPos,
        registeredSubPositions: cleanSubPositions,
        throws: cleanThrows,
        bats: cleanBats,
        height: cleanHeight,
        weight: mergedDetails.hideWeight ? null : cleanWeight,
        editableWeight: cleanWeight,
        notes: cleanNotes,
        profileDetails: mergedDetails,
        isCaptain: nextCaptainId === playerId,
        joinedAt: nextJoinedSeconds,
      },
    });
  } catch (err: unknown) {
    console.error("Failed to update player profile:", err);
    return c.json(
      {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : "選手プロフィールの保存に失敗しました",
      },
      500
    );
  }
});

/**
 * 🩹 選手の在籍・コンディション状態＆期間履歴更新API (POST /players/:playerId/condition)
 * 指導者・管理者限定で「通常 / 一部制限あり / リハビリ・調整中 / 休部中」、期間（いつから〜いつまで/未定）、非公開メモを管理する
 */
app.post("/players/:playerId/condition", async (c) => {
  await ensurePlayerConditionPeriodsTable(c.env.DB);
  const db = drizzle(c.env.DB);
  const playerId = c.req.param("playerId");

  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      userId?: string | null;
      userName?: string | null;
      action?: "save_status" | "save_period" | "delete_period";
      conditionStatus?: string;
      conditionNote?: string | null;
      periodId?: string | null;
      startDate?: string | null;
      endDate?: string | null;
      returnDate?: string | null;
    };

    const teamId = (body.teamId || c.req.query("teamId") || "").trim();
    const action = body.action || "save_status";
    const nextStatus = normalizePlayerConditionStatus(body.conditionStatus);
    const rawNote = typeof body.conditionNote === "string" ? body.conditionNote.trim() : "";
    const nextNote = rawNote ? rawNote.slice(0, 160) : null;
    const todayKey = getTodayJstDateKey();

    if (!teamId || teamId === "demo-team" || playerId.startsWith("demo-")) {
      return c.json({
        success: true,
        isDemo: true,
        playerId,
        conditionStatus: nextStatus,
        conditionNote: nextNote,
      });
    }

    const [teamRow, existingPlayer, existingPeriods] = await Promise.all([
      db
        .select({
          id: teams.id,
          createdBy: teams.createdBy,
          organizationId: teams.organizationId,
        })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select({
          id: players.id,
          teamId: players.teamId,
          conditionNote: players.conditionNote,
        })
        .from(players)
        .where(and(eq(players.id, playerId), eq(players.teamId, teamId)))
        .get(),
      loadSinglePlayerConditionPeriods(c.env.DB, teamId, playerId),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
    }
    if (!existingPlayer) {
      return c.json({ success: false, error: "対象の選手が見つかりません" }, 404);
    }

    const canManagePlayers = await resolveCanManageTeamPlayers(c, db, {
      teamId,
      userId: body.userId || c.req.query("userId"),
      userName: body.userName || c.req.query("userName"),
      createdBy: teamRow.createdBy,
      organizationId: teamRow.organizationId,
    });

    if (!canManagePlayers) {
      return c.json(
        {
          success: false,
          error: "在籍・コンディション設定を変更する権限がありません（指導者・管理者限定）",
        },
        403
      );
    }

    const nowSec = Math.floor(Date.now() / 1000);

    if (action === "delete_period") {
      const targetPeriodId = (body.periodId || "").trim();
      if (!targetPeriodId) {
        return c.json({ success: false, error: "削除対象の期間IDが指定されていません" }, 400);
      }
      await c.env.DB.prepare(
        `DELETE FROM player_condition_periods WHERE id = ? AND team_id = ? AND player_id = ?`
      )
        .bind(targetPeriodId, teamId, playerId)
        .run();
    } else if (action === "save_period") {
      if (!isNonActiveConditionStatus(nextStatus)) {
        return c.json(
          { success: false, error: "期間履歴には一部制限・リハビリ・休部のいずれかを指定してください" },
          400
        );
      }
      const sDate = normalizeIsoDateKey(body.startDate);
      if (!sDate) {
        return c.json({ success: false, error: "開始日（いつから）を入力してください" }, 400);
      }
      const eDate = body.endDate ? normalizeIsoDateKey(body.endDate) : null;
      if (body.endDate && !eDate) {
        return c.json({ success: false, error: "終了日の形式が正しくありません" }, 400);
      }
      if (eDate && eDate < sDate) {
        return c.json({ success: false, error: "終了日は開始日以降の日付を指定してください" }, 400);
      }

      const editId = (body.periodId || "").trim();
      const hasExisting = editId && existingPeriods.some((p) => p.id === editId);
      if (hasExisting) {
        await c.env.DB.prepare(
          `UPDATE player_condition_periods
           SET status = ?, start_date = ?, end_date = ?, private_note = ?, updated_at = ?
           WHERE id = ? AND team_id = ? AND player_id = ?`
        )
          .bind(nextStatus, sDate, eDate, nextNote, nowSec, editId, teamId, playerId)
          .run();
      } else {
        const newId = crypto.randomUUID();
        await c.env.DB.prepare(
          `INSERT INTO player_condition_periods
           (id, team_id, player_id, status, start_date, end_date, private_note, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(newId, teamId, playerId, nextStatus, sDate, eDate, nextNote, nowSec, nowSec)
          .run();
      }
    } else {
      // action === "save_status"
      if (nextStatus === "active") {
        // 通常（出場可）への復帰：現在有効な期間があれば終了日を自動クローズして過去履歴として保持する
        const returnDateKey = normalizeIsoDateKey(body.returnDate) || todayKey;
        const closeEndKey = shiftIsoDateKeyByDays(returnDateKey, -1);
        const ongoingPeriods = existingPeriods.filter(
          (p) => p.startDate <= todayKey && (!p.endDate || todayKey <= p.endDate)
        );
        for (const op of ongoingPeriods) {
          if (op.startDate === todayKey && returnDateKey <= todayKey) {
            // 当日誤操作で作成して即座に通常へ戻した場合は不要な当日ゴミ履歴を残さず削除
            await c.env.DB.prepare(
              `DELETE FROM player_condition_periods WHERE id = ? AND team_id = ? AND player_id = ?`
            )
              .bind(op.id, teamId, playerId)
              .run();
          } else {
            const safeEnd = closeEndKey < op.startDate ? op.startDate : closeEndKey;
            await c.env.DB.prepare(
              `UPDATE player_condition_periods SET end_date = ?, updated_at = ? WHERE id = ? AND team_id = ? AND player_id = ?`
            )
              .bind(safeEnd, nowSec, op.id, teamId, playerId)
              .run();
          }
        }
      } else {
        const sDate = normalizeIsoDateKey(body.startDate) || todayKey;
        const eDate = body.endDate ? normalizeIsoDateKey(body.endDate) : null;
        if (eDate && eDate < sDate) {
          return c.json({ success: false, error: "終了日は開始日以降の日付を指定してください" }, 400);
        }

        const explicitPeriodId = (body.periodId || "").trim();
        const matchingById = explicitPeriodId
          ? existingPeriods.find((p) => p.id === explicitPeriodId)
          : undefined;
        const ongoing = existingPeriods.find(
          (p) => p.startDate <= todayKey && (!p.endDate || todayKey <= p.endDate)
        );

        if (matchingById) {
          await c.env.DB.prepare(
            `UPDATE player_condition_periods
             SET status = ?, start_date = ?, end_date = ?, private_note = ?, updated_at = ?
             WHERE id = ? AND team_id = ? AND player_id = ?`
          )
            .bind(nextStatus, sDate, eDate, nextNote, nowSec, matchingById.id, teamId, playerId)
            .run();
        } else if (ongoing) {
          if (ongoing.status === nextStatus || ongoing.startDate >= sDate) {
            await c.env.DB.prepare(
              `UPDATE player_condition_periods
               SET status = ?, start_date = ?, end_date = ?, private_note = ?, updated_at = ?
               WHERE id = ? AND team_id = ? AND player_id = ?`
            )
              .bind(nextStatus, sDate, eDate, nextNote, nowSec, ongoing.id, teamId, playerId)
              .run();
          } else {
            // 例：リハビリ（10/1〜）から一部制限（11/10〜）へ段階移行した場合、前期間を前日で閉じて新期間を追加
            const prevCloseEnd = shiftIsoDateKeyByDays(sDate, -1);
            await c.env.DB.batch([
              c.env.DB.prepare(
                `UPDATE player_condition_periods SET end_date = ?, updated_at = ? WHERE id = ? AND team_id = ? AND player_id = ?`
              ).bind(
                prevCloseEnd < ongoing.startDate ? ongoing.startDate : prevCloseEnd,
                nowSec,
                ongoing.id,
                teamId,
                playerId
              ),
              c.env.DB.prepare(
                `INSERT INTO player_condition_periods
                 (id, team_id, player_id, status, start_date, end_date, private_note, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
              ).bind(
                crypto.randomUUID(),
                teamId,
                playerId,
                nextStatus,
                sDate,
                eDate,
                nextNote,
                nowSec,
                nowSec
              ),
            ]);
          }
        } else {
          await c.env.DB.prepare(
            `INSERT INTO player_condition_periods
             (id, team_id, player_id, status, start_date, end_date, private_note, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              crypto.randomUUID(),
              teamId,
              playerId,
              nextStatus,
              sDate,
              eDate,
              nextNote,
              nowSec,
              nowSec
            )
            .run();
        }
      }
    }

    const updatedPeriods = await loadSinglePlayerConditionPeriods(c.env.DB, teamId, playerId);
    const effectiveToday = resolveEffectivePlayerConditionOnDate({
      conditionPeriods: updatedPeriods,
      fallbackStatus: action === "save_status" && nextStatus === "active" ? "active" : undefined,
      fallbackNote: action === "save_status" && nextStatus === "active" ? nextNote : null,
      dateKey: todayKey,
      todayKey,
    });

    const syncedStatus = effectiveToday.status;
    const syncedNote =
      syncedStatus !== "active"
        ? effectiveToday.note
        : action === "save_status"
        ? nextNote
        : existingPlayer.conditionNote || null;

    await Promise.all([
      db
        .update(players)
        .set({
          conditionStatus: syncedStatus,
          conditionNote: syncedNote,
        })
        .where(and(eq(players.id, playerId), eq(players.teamId, teamId))),
      cleanupLeavePeriodsMatchAttendance(c.env.DB, teamId, playerId, updatedPeriods),
    ]);

    const maskedPeriods = maskConditionPeriodsForViewer(updatedPeriods, true);
    const activeConditionPeriod = effectiveToday.period
      ? maskConditionPeriodsForViewer([effectiveToday.period], true)[0] || null
      : null;
    const upcomingRaw = findUpcomingPlayerConditionPeriod(updatedPeriods, todayKey);
    const upcomingConditionPeriod = upcomingRaw
      ? maskConditionPeriodsForViewer([upcomingRaw], true)[0] || null
      : null;

    return c.json({
      success: true,
      isDemo: false,
      playerId,
      conditionStatus: syncedStatus,
      conditionNote: syncedNote,
      conditionPeriods: maskedPeriods,
      activeConditionPeriod,
      upcomingConditionPeriod,
    });
  } catch (err: unknown) {
    console.error("Failed to update player condition:", err);
    return c.json(
      {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : "在籍・コンディション状態の保存に失敗しました",
      },
      500
    );
  }
});

/**
 * 📷 選手プロフィール写真（正面写真 `portrait` / 背景プレー写真 `action`）の撮影・アップロード保存API (POST /players/:playerId/photo)
 */
app.post("/players/:playerId/photo", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  const playerId = c.req.param("playerId");

  try {
    let file: File | null = null;
    let teamId = c.req.query("teamId") || "";
    let photoKind: "portrait" | "action" =
      c.req.query("kind") === "action" ? "action" : "portrait";
    let userId = c.req.query("userId") || "";
    let userName = c.req.query("userName") || "";

    try {
      const formData = await c.req.formData();
      const rawFile = formData.get("file");
      if (rawFile && typeof rawFile !== "string") {
        file = rawFile as File;
      }
      const rawTeamId = formData.get("teamId");
      if (typeof rawTeamId === "string" && rawTeamId.trim()) {
        teamId = rawTeamId.trim();
      }
      const rawKind = formData.get("kind");
      if (rawKind === "action") {
        photoKind = "action";
      }
      const rawUserId = formData.get("userId");
      if (typeof rawUserId === "string" && rawUserId.trim()) {
        userId = rawUserId.trim();
      }
      const rawUserName = formData.get("userName");
      if (typeof rawUserName === "string" && rawUserName.trim()) {
        userName = rawUserName.trim();
      }
    } catch {
      const body = await c.req.parseBody();
      const rawFile = body["file"];
      if (rawFile && typeof rawFile !== "string") {
        file = rawFile as File;
      }
      const rawTeamId = body["teamId"];
      if (typeof rawTeamId === "string" && rawTeamId.trim()) {
        teamId = rawTeamId.trim();
      }
      if (body["kind"] === "action") {
        photoKind = "action";
      }
      const rawUserId = body["userId"];
      if (typeof rawUserId === "string" && rawUserId.trim()) {
        userId = rawUserId.trim();
      }
      const rawUserName = body["userName"];
      if (typeof rawUserName === "string" && rawUserName.trim()) {
        userName = rawUserName.trim();
      }
    }

    if (!file || !file.name) {
      return c.json({ success: false, error: "写真ファイルが選択されていません" }, 400);
    }

    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      return c.json(
        { success: false, error: "写真ファイルは10MB以下の画像をお選びください" },
        400
      );
    }

    const rawExt = file.name.split(".").pop()?.toLowerCase() || "";
    const rawFileMime = (file.type || "").toLowerCase();
    const isAllowedExt =
      rawExt === "jpg" || rawExt === "jpeg" || rawExt === "png" || rawExt === "webp";
    const isAllowedMime =
      !rawFileMime ||
      rawFileMime === "image/jpeg" ||
      rawFileMime === "image/jpg" ||
      rawFileMime === "image/png" ||
      rawFileMime === "image/webp";
    if (!isAllowedExt || !isAllowedMime) {
      return c.json(
        { success: false, error: "JPEG・PNG・WebP形式の画像ファイルのみアップロード可能です" },
        400
      );
    }

    const safeExt = rawExt === "png" ? "png" : rawExt === "webp" ? "webp" : "jpg";
    const mimeType =
      safeExt === "png" ? "image/png" : safeExt === "webp" ? "image/webp" : "image/jpeg";
    const arrayBuffer = await file.arrayBuffer();

    const toDataUrl = (): string => {
      const bytes = new Uint8Array(arrayBuffer);
      let binary = "";
      const chunkSize = 8192;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, i + chunkSize);
        for (let j = 0; j < sub.length; j++) {
          binary += String.fromCharCode(sub[j]);
        }
      }
      return `data:${mimeType};base64,${btoa(binary)}`;
    };

    // デモモードではDBを更新せずプレビュー用DataURLを即時返却
    if (!teamId || teamId === "demo-team" || playerId.startsWith("demo-")) {
      const demoDataUrl = toDataUrl();
      return c.json({
        success: true,
        isDemo: true,
        playerId,
        kind: photoKind,
        ...(photoKind === "action"
          ? { actionImageUrl: demoDataUrl }
          : { profileImageUrl: demoDataUrl }),
      });
    }

    const [teamRow, existingPlayer] = await Promise.all([
      db
        .select({
          id: teams.id,
          createdBy: teams.createdBy,
          organizationId: teams.organizationId,
        })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select({
          id: players.id,
          teamId: players.teamId,
          userId: players.userId,
          profileImageUrl: players.profileImageUrl,
          profileDetails: players.profileDetails,
        })
        .from(players)
        .where(and(eq(players.id, playerId), eq(players.teamId, teamId)))
        .get(),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
    }
    if (!existingPlayer) {
      return c.json({ success: false, error: "対象の選手が見つかりません" }, 404);
    }

    const perm = await resolveCallerPlayerEditPermissions(c, db, {
      teamId,
      userId: userId || null,
      userName: userName || null,
      createdBy: teamRow.createdBy,
      organizationId: teamRow.organizationId,
    });
    const isSelf = Boolean(
      existingPlayer.userId && perm.searchUserIds.includes(existingPlayer.userId)
    );
    const isLinkedChild = perm.linkedChildIds.has(playerId);

    if (!perm.canMutate || (!perm.canManagePlayers && !isSelf && !isLinkedChild)) {
      return c.json(
        {
          success: false,
          error:
            "この選手の写真を変更する権限がありません（ご本人・紐付け保護者・指導者のみ設定できます）",
        },
        403
      );
    }

    const existingDetails = parsePlayerProfileDetails(existingPlayer.profileDetails);
    const prevUrl =
      photoKind === "action"
        ? existingDetails.actionImageUrl || ""
        : existingPlayer.profileImageUrl || "";

    let imageUrl = "";
    if (c.env.BUCKET) {
      // 既存のR2選手写真がある場合は容量節約＋Edgeキャッシュパージのためクリーンアップ
      if (prevUrl.startsWith("/api/images/players/")) {
        await deleteR2UrlsSafely(c.env.BUCKET, [prevUrl]);
      }

      const safePlayerKey = playerId.replace(/[^a-zA-Z0-9_-]/g, "");
      const safeTeamKey = teamId.replace(/[^a-zA-Z0-9_-]/g, "");
      const rand = crypto.randomUUID().replace(/-/g, "");
      const suffix =
        photoKind === "action" ? `-action-${Date.now()}-${rand}` : `-${Date.now()}-${rand}`;
      const objectKey = `players/${safeTeamKey}/${safePlayerKey}${suffix}.${safeExt}`;

      await c.env.BUCKET.put(objectKey, arrayBuffer, {
        httpMetadata: { contentType: mimeType },
      });
      imageUrl = `/api/images/${objectKey}`;
    } else {
      imageUrl = toDataUrl();
    }

    if (photoKind === "action") {
      const nextDetails: PlayerProfileDetails = {
        ...existingDetails,
        actionImageUrl: imageUrl,
      };
      await db
        .update(players)
        .set({ profileDetails: JSON.stringify(nextDetails) })
        .where(and(eq(players.id, playerId), eq(players.teamId, teamId)));

      return c.json({
        success: true,
        isDemo: false,
        playerId,
        kind: "action",
        actionImageUrl: imageUrl,
      });
    }

    await db
      .update(players)
      .set({ profileImageUrl: imageUrl })
      .where(and(eq(players.id, playerId), eq(players.teamId, teamId)));

    return c.json({
      success: true,
      isDemo: false,
      playerId,
      kind: "portrait",
      profileImageUrl: imageUrl,
    });
  } catch (err: unknown) {
    console.error("Failed to upload player photo:", err);
    return c.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "選手写真の保存に失敗しました",
      },
      500
    );
  }
});

/**
 * 🗑️ 選手プロフィール写真（正面写真 `portrait` / 背景プレー写真 `action`）の削除API (DELETE /players/:playerId/photo)
 */
app.delete("/players/:playerId/photo", async (c) => {
  await ensurePlayerProfileColumns(c.env.DB);
  const db = drizzle(c.env.DB);
  const playerId = c.req.param("playerId");
  const teamId = c.req.query("teamId") || "";
  const photoKind: "portrait" | "action" =
    c.req.query("kind") === "action" ? "action" : "portrait";
  const userId = c.req.query("userId") || null;
  const userName = c.req.query("userName") || null;

  try {
    if (!teamId || teamId === "demo-team" || playerId.startsWith("demo-")) {
      return c.json({
        success: true,
        isDemo: true,
        playerId,
        kind: photoKind,
        ...(photoKind === "action"
          ? { actionImageUrl: null }
          : { profileImageUrl: null }),
      });
    }

    const [teamRow, existingPlayer] = await Promise.all([
      db
        .select({
          id: teams.id,
          createdBy: teams.createdBy,
          organizationId: teams.organizationId,
        })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select({
          id: players.id,
          userId: players.userId,
          profileImageUrl: players.profileImageUrl,
          profileDetails: players.profileDetails,
        })
        .from(players)
        .where(and(eq(players.id, playerId), eq(players.teamId, teamId)))
        .get(),
    ]);

    if (!teamRow) {
      return c.json({ success: false, error: "指定されたチームが見つかりません" }, 404);
    }
    if (!existingPlayer) {
      return c.json({ success: false, error: "対象の選手が見つかりません" }, 404);
    }

    const perm = await resolveCallerPlayerEditPermissions(c, db, {
      teamId,
      userId,
      userName,
      createdBy: teamRow.createdBy,
      organizationId: teamRow.organizationId,
    });
    const isSelf = Boolean(
      existingPlayer.userId && perm.searchUserIds.includes(existingPlayer.userId)
    );
    const isLinkedChild = perm.linkedChildIds.has(playerId);

    if (!perm.canMutate || (!perm.canManagePlayers && !isSelf && !isLinkedChild)) {
      return c.json(
        {
          success: false,
          error:
            "この選手の写真を削除する権限がありません（ご本人・紐付け保護者・指導者のみ削除できます）",
        },
        403
      );
    }

    if (photoKind === "action") {
      const existingDetails = parsePlayerProfileDetails(existingPlayer.profileDetails);
      if (existingDetails.actionImageUrl?.startsWith("/api/images/players/")) {
        await deleteR2UrlsSafely(c.env.BUCKET, [existingDetails.actionImageUrl]);
      }
      const nextDetails: PlayerProfileDetails = {
        ...existingDetails,
        actionImageUrl: null,
      };
      await db
        .update(players)
        .set({ profileDetails: JSON.stringify(nextDetails) })
        .where(and(eq(players.id, playerId), eq(players.teamId, teamId)));

      return c.json({
        success: true,
        isDemo: false,
        playerId,
        kind: "action",
        actionImageUrl: null,
      });
    }

    if (existingPlayer.profileImageUrl?.startsWith("/api/images/players/")) {
      await deleteR2UrlsSafely(c.env.BUCKET, [existingPlayer.profileImageUrl]);
    }

    await db
      .update(players)
      .set({ profileImageUrl: null })
      .where(and(eq(players.id, playerId), eq(players.teamId, teamId)));

    return c.json({
      success: true,
      isDemo: false,
      playerId,
      kind: "portrait",
      profileImageUrl: null,
    });
  } catch (err: unknown) {
    console.error("Failed to delete player photo:", err);
    return c.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "選手写真の削除に失敗しました",
      },
      500
    );
  }
});

/**
 * 🏆 大会一覧取得API (GET /tournaments)
 * LIFF内の試合基本情報編集画面などからセッションCookie不要で登録済み大会候補を取得
 */
app.get("/tournaments", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = c.req.query("teamId");

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        tournaments: [
          {
            id: "demo-trn-1",
            name: "川崎市秋季大会",
            season: "2026",
            category: "city",
            organizer: "川崎市少年野球連盟",
            timeLimit: "85分（新しいイニングに入らない）",
            coldGameRule: "4回10点差・5回7点差",
            tiebreakerRule: "7回以降 無死一・二塁（継続打順）",
            pitchLimitRule: "1日70球以内（学童規定）",
            bracketUrl: null,
          },
          {
            id: "demo-trn-2",
            name: "高津区少年野球大会",
            season: "2026",
            category: "ward",
            organizer: "高津区少年野球連盟",
            timeLimit: "80分",
            coldGameRule: "4回10点差・5回7点差",
            tiebreakerRule: "無死満塁",
            pitchLimitRule: "1日70球以内（学童規定）",
            bracketUrl: null,
          },
          {
            id: "demo-trn-3",
            name: "多摩川親善交流リーグ",
            season: "2026",
            category: "other",
            organizer: "多摩川交流リーグ実行委員会",
            timeLimit: "90分",
            coldGameRule: "5回7点差",
            tiebreakerRule: "なし",
            pitchLimitRule: "1日70球以内（学童規定）",
            bracketUrl: null,
          },
        ],
      });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId)) {
      return c.json(
        {
          success: false,
          error: "対象チームへのアクセス権限がありません",
          isDemo: false,
          tournaments: [],
        },
        403
      );
    }

    await ensureAllSchemasOnce(c.env.DB);
    const rows = await db
      .select({
        id: tournaments.id,
        name: tournaments.name,
        season: tournaments.season,
        category: tournaments.category,
        organizer: tournaments.organizer,
        bracketUrl: tournaments.bracketUrl,
        timeLimit: tournaments.timeLimit,
        coldGameRule: tournaments.coldGameRule,
        tiebreakerRule: tournaments.tiebreakerRule,
        pitchLimitRule: tournaments.pitchLimitRule,
        startDate: tournaments.startDate,
        endDate: tournaments.endDate,
      })
      .from(tournaments)
      .where(
        buildTeamSubqueryTenantWhere(
          { organizationId: tournaments.organizationId, teamId: tournaments.teamId },
          teamId
        )
      )
      .orderBy(desc(tournaments.createdAt))
      .all();

    return c.json({
      success: true,
      isDemo: false,
      tournaments: rows,
    });
  } catch (err: unknown) {
    console.error("Failed to fetch LIFF tournaments:", err);
    return c.json(
      {
        success: false,
        error: "大会データの取得に失敗しました",
        isDemo: false,
        tournaments: [],
      },
      500
    );
  }
});

/**
 * 🛡️ チームロゴ画像のアップロード・更新API (POST /teams/:teamId/logo)
 * LIFF内のチーム設定画面からセッションCookie不要で `organizations.logoImageUrl` + R2 を安全に更新する
 */
app.post("/teams/:teamId/logo", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = (c.req.param("teamId") || "").trim();

  try {
    const body = (await c.req.json()) as {
      imageBase64?: string;
      mimeType?: string;
      clear?: boolean;
    };

    if (!teamId || teamId === "demo-team") {
      if (body.clear) {
        return c.json({
          success: true,
          isDemo: true,
          teamId: "demo-team",
          logoImageUrl: null,
        });
      }
      const rawData = (body.imageBase64 || "").trim();
      if (!rawData) {
        return c.json({ success: false, error: "ロゴ画像データがありません" }, 400);
      }
      const safeMime = (body.mimeType || "image/png").trim() || "image/png";
      const dataUrl = rawData.startsWith("data:")
        ? rawData
        : `data:${safeMime};base64,${rawData}`;
      return c.json({
        success: true,
        isDemo: true,
        teamId: "demo-team",
        logoImageUrl: dataUrl,
      });
    }

    const teamObj = await db
      .select({
        id: teams.id,
        name: teams.name,
        organizationId: teams.organizationId,
        logoImageUrl: organizations.logoImageUrl,
      })
      .from(teams)
      .leftJoin(organizations, eq(teams.organizationId, organizations.id))
      .where(eq(teams.id, teamId))
      .get();

    if (!teamObj) {
      return c.json({ success: false, error: "対象のチームが見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    if (
      !access.canManageOpsForTeam(teamId) &&
      !access.canManagePlayersForTeam(teamId) &&
      !access.canManageTeamId(teamId)
    ) {
      return c.json(
        {
          success: false,
          error: "チームロゴを変更する権限がありません（「運用・規定の設定」または「選手・試合管理」権限が必要です）",
        },
        403
      );
    }

    let orgId = teamObj.organizationId;
    if (!orgId) {
      orgId = crypto.randomUUID();
      await db.insert(organizations).values({
        id: orgId,
        name: teamObj.name,
        category: "other",
      });
      await db
        .update(teams)
        .set({ organizationId: orgId })
        .where(eq(teams.id, teamObj.id));
    }

    const cleanupOldLogoInR2 = async () => {
      const prevUrl = teamObj.logoImageUrl || "";
      if (prevUrl.startsWith("/api/images/teams/")) {
        await deleteR2UrlsSafely(c.env.BUCKET, [prevUrl]);
      }
    };

    if (body.clear) {
      await cleanupOldLogoInR2();
      await db
        .update(organizations)
        .set({ logoImageUrl: null })
        .where(eq(organizations.id, orgId));

      return c.json({
        success: true,
        isDemo: false,
        teamId: teamObj.id,
        logoImageUrl: null,
      });
    }

    const rawBase64 = (body.imageBase64 || "").trim();
    if (!rawBase64) {
      return c.json({ success: false, error: "ロゴ画像データがありません" }, 400);
    }

    const cleanBase64 = rawBase64.includes(",")
      ? (rawBase64.split(",")[1] || "").trim()
      : rawBase64;
    const binaryStr = atob(cleanBase64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    if (bytes.byteLength === 0 || bytes.byteLength > 2_400_000) {
      return c.json(
        {
          success: false,
          error: "画像サイズが大きすぎます（2.4MB以下の画像をお選びください）",
        },
        400
      );
    }

    const rawMime = (body.mimeType || "image/png").toLowerCase();
    if (rawMime.includes("svg") || rawMime.includes("html") || rawMime.includes("xml")) {
      return c.json(
        {
          success: false,
          error: "SVG形式の画像はセキュリティ保護のため利用できません。PNG・WebP・JPEG形式をお選びください",
        },
        400
      );
    }
    const safeMimeType =
      rawMime === "image/webp"
        ? "image/webp"
        : rawMime === "image/jpeg" || rawMime === "image/jpg"
          ? "image/jpeg"
          : "image/png";
    const ext =
      safeMimeType === "image/webp"
        ? "webp"
        : safeMimeType === "image/jpeg"
          ? "jpg"
          : "png";

    let nextLogoUrl: string;
    if (c.env.BUCKET) {
      const safeOrgKey = orgId.replace(/[^a-zA-Z0-9_-]/g, "");
      const rand = crypto.randomUUID().replace(/-/g, "");
      const r2Key = `teams/logo-${safeOrgKey}-${Date.now()}-${rand}.${ext}`;
      const arrayBuf = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
      await c.env.BUCKET.put(r2Key, arrayBuf, {
        httpMetadata: { contentType: safeMimeType },
      });
      await cleanupOldLogoInR2();
      nextLogoUrl = `/api/images/${r2Key}`;
    } else {
      nextLogoUrl = `data:${safeMimeType};base64,${cleanBase64}`;
    }

    await db
      .update(organizations)
      .set({ logoImageUrl: nextLogoUrl })
      .where(eq(organizations.id, orgId));

    return c.json({
      success: true,
      isDemo: false,
      teamId: teamObj.id,
      logoImageUrl: nextLogoUrl,
    });
  } catch (err: unknown) {
    console.error("Failed to upload team logo:", err);
    return c.json(
      {
        success: false,
        error: "チームロゴの保存に失敗しました",
      },
      500
    );
  }
});

/**
 * 🗑️ チームロゴ画像の削除API (DELETE /teams/:teamId/logo)
 */
app.delete("/teams/:teamId/logo", async (c) => {
  const db = drizzle(c.env.DB);
  const teamId = (c.req.param("teamId") || "").trim();

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        teamId: "demo-team",
        logoImageUrl: null,
      });
    }

    const teamObj = await db
      .select({
        id: teams.id,
        organizationId: teams.organizationId,
        logoImageUrl: organizations.logoImageUrl,
      })
      .from(teams)
      .leftJoin(organizations, eq(teams.organizationId, organizations.id))
      .where(eq(teams.id, teamId))
      .get();

    if (!teamObj) {
      return c.json({ success: false, error: "対象のチームが見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    if (
      !access.canManageOpsForTeam(teamId) &&
      !access.canManagePlayersForTeam(teamId) &&
      !access.canManageTeamId(teamId)
    ) {
      return c.json(
        {
          success: false,
          error: "チームロゴを削除する権限がありません（「運用・規定の設定」または「選手・試合管理」権限が必要です）",
        },
        403
      );
    }

    if (teamObj.logoImageUrl?.startsWith("/api/images/teams/")) {
      await deleteR2UrlsSafely(c.env.BUCKET, [teamObj.logoImageUrl]);
    }

    if (teamObj.organizationId) {
      await db
        .update(organizations)
        .set({ logoImageUrl: null })
        .where(eq(organizations.id, teamObj.organizationId));
    }

    return c.json({
      success: true,
      isDemo: false,
      teamId: teamObj.id,
      logoImageUrl: null,
    });
  } catch (err: unknown) {
    console.error("Failed to delete team logo:", err);
    return c.json(
      {
        success: false,
        error: "チームロゴの削除に失敗しました",
      },
      500
    );
  }
});

/**
 * 🏟️ チームヘッダー背景画像（カバー写真）のアップロード・更新API (POST /teams/:teamId/cover)
 * 指導者・管理者・運用設定担当者限定で `organizations.coverImageUrl` + R2 を安全に更新する
 */
app.post("/teams/:teamId/cover", async (c) => {
  await ensureAllSchemasOnce(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = (c.req.param("teamId") || "").trim();

  try {
    let file: File | null = null;
    let userId = c.req.query("userId") || "";
    let userName = c.req.query("userName") || "";
    let jsonImageBase64 = "";
    let jsonMimeType = "image/jpeg";
    let clearFlag = false;

    const contentType = (c.req.header("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const body = (await c.req.json()) as {
        imageBase64?: string;
        mimeType?: string;
        clear?: boolean;
        userId?: string;
        userName?: string;
      };
      jsonImageBase64 = (body.imageBase64 || "").trim();
      if (body.mimeType) jsonMimeType = body.mimeType.trim();
      if (body.clear) clearFlag = true;
      if (body.userId) userId = body.userId.trim();
      if (body.userName) userName = body.userName.trim();
    } else {
      try {
        const formData = await c.req.formData();
        const rawFile = formData.get("file");
        if (rawFile && typeof rawFile !== "string") {
          file = rawFile as File;
        }
        const rawUid = formData.get("userId");
        if (typeof rawUid === "string" && rawUid.trim()) {
          userId = rawUid.trim();
        }
        const rawUname = formData.get("userName");
        if (typeof rawUname === "string" && rawUname.trim()) {
          userName = rawUname.trim();
        }
      } catch {
        const body = await c.req.parseBody();
        const rawFile = body["file"];
        if (rawFile && typeof rawFile !== "string") {
          file = rawFile as File;
        }
      }
    }

    const bytesToDataUrl = (bytes: Uint8Array, mime: string): string => {
      let binary = "";
      const chunkSize = 8192;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, i + chunkSize);
        for (let j = 0; j < sub.length; j++) {
          binary += String.fromCharCode(sub[j]);
        }
      }
      return `data:${mime};base64,${btoa(binary)}`;
    };

    if (!teamId || teamId === "demo-team") {
      if (clearFlag) {
        return c.json({
          success: true,
          isDemo: true,
          teamId: "demo-team",
          coverImageUrl: null,
        });
      }
      if (file) {
        const buf = await file.arrayBuffer();
        const mime = file.type || "image/jpeg";
        return c.json({
          success: true,
          isDemo: true,
          teamId: "demo-team",
          coverImageUrl: bytesToDataUrl(new Uint8Array(buf), mime),
        });
      }
      if (!jsonImageBase64) {
        return c.json({ success: false, error: "背景画像データがありません" }, 400);
      }
      const dataUrl = jsonImageBase64.startsWith("data:")
        ? jsonImageBase64
        : `data:${jsonMimeType};base64,${jsonImageBase64}`;
      return c.json({
        success: true,
        isDemo: true,
        teamId: "demo-team",
        coverImageUrl: dataUrl,
      });
    }

    const teamObj = await db
      .select({
        id: teams.id,
        name: teams.name,
        createdBy: teams.createdBy,
        organizationId: teams.organizationId,
        coverImageUrl: organizations.coverImageUrl,
      })
      .from(teams)
      .leftJoin(organizations, eq(teams.organizationId, organizations.id))
      .where(eq(teams.id, teamId))
      .get();

    if (!teamObj) {
      return c.json({ success: false, error: "対象のチームが見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    const canManagePlayers = await resolveCanManageTeamPlayers(c, db, {
      teamId,
      userId: userId || null,
      userName: userName || null,
      createdBy: teamObj.createdBy,
      organizationId: teamObj.organizationId,
    });
    if (
      !canManagePlayers &&
      !access.canManageOpsForTeam(teamId) &&
      !access.canManageTeamId(teamId)
    ) {
      return c.json(
        {
          success: false,
          error:
            "チームのヘッダー背景画像を変更する権限がありません（「運用・規定の設定」または「選手・試合管理」権限が必要です）",
        },
        403
      );
    }

    let orgId = teamObj.organizationId;
    if (!orgId) {
      orgId = crypto.randomUUID();
      await db.insert(organizations).values({
        id: orgId,
        name: teamObj.name,
        category: "other",
      });
      await db
        .update(teams)
        .set({ organizationId: orgId })
        .where(eq(teams.id, teamObj.id));
    }

    const cleanupOldCoverInR2 = async () => {
      const prevUrl = teamObj.coverImageUrl || "";
      if (prevUrl.startsWith("/api/images/teams/cover-")) {
        await deleteR2UrlsSafely(c.env.BUCKET, [prevUrl]);
      }
    };

    if (clearFlag) {
      await cleanupOldCoverInR2();
      await db
        .update(organizations)
        .set({ coverImageUrl: null })
        .where(eq(organizations.id, orgId));

      return c.json({
        success: true,
        isDemo: false,
        teamId: teamObj.id,
        coverImageUrl: null,
      });
    }

    let bytes: Uint8Array;
    let rawMime = "image/jpeg";

    if (file) {
      const arrayBuf = await file.arrayBuffer();
      bytes = new Uint8Array(arrayBuf);
      rawMime = (file.type || "image/jpeg").toLowerCase();
    } else if (jsonImageBase64) {
      const cleanBase64 = jsonImageBase64.includes(",")
        ? (jsonImageBase64.split(",")[1] || "").trim()
        : jsonImageBase64;
      const binaryStr = atob(cleanBase64);
      bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      rawMime = jsonMimeType.toLowerCase();
    } else {
      return c.json({ success: false, error: "背景画像ファイルが選択されていません" }, 400);
    }

    if (bytes.byteLength === 0 || bytes.byteLength > 3_500_000) {
      return c.json(
        {
          success: false,
          error: "画像サイズが大きすぎます（3.5MB以下の画像をお選びください）",
        },
        400
      );
    }

    const safeMimeType =
      rawMime === "image/webp"
        ? "image/webp"
        : rawMime === "image/png"
          ? "image/png"
          : "image/jpeg";
    const ext =
      safeMimeType === "image/webp"
        ? "webp"
        : safeMimeType === "image/png"
          ? "png"
          : "jpg";

    let nextCoverUrl: string;
    if (c.env.BUCKET) {
      const safeOrgKey = orgId.replace(/[^a-zA-Z0-9_-]/g, "");
      const rand = crypto.randomUUID().replace(/-/g, "");
      const r2Key = `teams/cover-${safeOrgKey}-${Date.now()}-${rand}.${ext}`;
      const arrayBuf = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
      await c.env.BUCKET.put(r2Key, arrayBuf, {
        httpMetadata: { contentType: safeMimeType },
      });
      await cleanupOldCoverInR2();
      nextCoverUrl = `/api/images/${r2Key}`;
    } else {
      nextCoverUrl = bytesToDataUrl(bytes, safeMimeType);
    }

    await db
      .update(organizations)
      .set({ coverImageUrl: nextCoverUrl })
      .where(eq(organizations.id, orgId));

    return c.json({
      success: true,
      isDemo: false,
      teamId: teamObj.id,
      coverImageUrl: nextCoverUrl,
    });
  } catch (err: unknown) {
    console.error("Failed to upload team cover image:", err);
    return c.json(
      {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : "チーム背景画像の保存に失敗しました",
      },
      500
    );
  }
});

/**
 * 🗑️ チームヘッダー背景画像（カバー写真）の削除API (DELETE /teams/:teamId/cover)
 */
app.delete("/teams/:teamId/cover", async (c) => {
  await ensureAllSchemasOnce(c.env.DB);
  const db = drizzle(c.env.DB);
  const teamId = (c.req.param("teamId") || "").trim();
  const userId = c.req.query("userId") || null;
  const userName = c.req.query("userName") || null;

  try {
    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        teamId: "demo-team",
        coverImageUrl: null,
      });
    }

    const teamObj = await db
      .select({
        id: teams.id,
        createdBy: teams.createdBy,
        organizationId: teams.organizationId,
        coverImageUrl: organizations.coverImageUrl,
      })
      .from(teams)
      .leftJoin(organizations, eq(teams.organizationId, organizations.id))
      .where(eq(teams.id, teamId))
      .get();

    if (!teamObj) {
      return c.json({ success: false, error: "対象のチームが見つかりません" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    const canManagePlayers = await resolveCanManageTeamPlayers(c, db, {
      teamId,
      userId,
      userName,
      createdBy: teamObj.createdBy,
      organizationId: teamObj.organizationId,
    });
    if (
      !canManagePlayers &&
      !access.canManageOpsForTeam(teamId) &&
      !access.canManageTeamId(teamId)
    ) {
      return c.json(
        {
          success: false,
          error:
            "チームのヘッダー背景画像を削除する権限がありません（「運用・規定の設定」または「選手・試合管理」権限が必要です）",
        },
        403
      );
    }

    if (teamObj.coverImageUrl?.startsWith("/api/images/teams/cover-")) {
      await deleteR2UrlsSafely(c.env.BUCKET, [teamObj.coverImageUrl]);
    }

    if (teamObj.organizationId) {
      await db
        .update(organizations)
        .set({ coverImageUrl: null })
        .where(eq(organizations.id, teamObj.organizationId));
    }

    return c.json({
      success: true,
      isDemo: false,
      teamId: teamObj.id,
      coverImageUrl: null,
    });
  } catch (err: unknown) {
    console.error("Failed to delete team cover image:", err);
    return c.json(
      {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : "チーム背景画像の削除に失敗しました",
      },
      500
    );
  }
});

export default app;
