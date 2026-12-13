// filepath: src/lib/liff/fee-ledger-schema.ts
import {
  buildParentToChildrenMap,
  type RosterParentChildRow,
} from "@/lib/liff/group-attendance";
import {
  resolveEffectivePlayerConditionOnDate,
  type PlayerConditionPeriod,
} from "@/lib/liff/player-condition";
import { DEFAULT_ROLE_LABELS, type Role } from "@/lib/roles";
import {
  buildPayPayTransferMemoSuggestion,
  sanitizePayPayId,
  sanitizePayPayLinkUrl,
  validatePayPayLinkUrlInput,
} from "@/lib/liff/special-events-schema";
import type { LiffSelectOption } from "@/components/liff/LiffSelect";

export {
  buildPayPayTransferMemoSuggestion,
  sanitizePayPayId,
  sanitizePayPayLinkUrl,
  validatePayPayLinkUrlInput,
};

export interface FeePayPayConfig {
  paypayDisplayName: string;
  paypayId: string;
  paypayLinkUrl: string;
  paypayQrImageUrl: string;
}

export const DEFAULT_FEE_PAYPAY_CONFIG: FeePayPayConfig = {
  paypayDisplayName: "",
  paypayId: "",
  paypayLinkUrl: "",
  paypayQrImageUrl: "",
};

const SAFE_FEE_QR_IMAGE_RE =
  /^\/api\/images\/fees\/[a-zA-Z0-9_-]{1,80}\/[a-zA-Z0-9._-]{1,180}$/;

function sanitizeFeePayPayQrImageUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 300 ||
    /[\u0000-\u001F\u007F\\]/.test(trimmed) ||
    trimmed.includes("..")
  ) {
    return "";
  }
  if (trimmed === "/liff-logo.png") {
    return trimmed;
  }
  if (SAFE_FEE_QR_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }
  return "";
}

export function sanitizeFeePayPayConfig(raw: unknown): FeePayPayConfig {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>;
        }
      } catch {
        obj = null;
      }
    }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }

  if (!obj) {
    return { ...DEFAULT_FEE_PAYPAY_CONFIG };
  }

  const paypayDisplayName =
    typeof obj.paypayDisplayName === "string"
      ? obj.paypayDisplayName.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, 60)
      : "";

  return {
    paypayDisplayName,
    paypayId: sanitizePayPayId(obj.paypayId),
    paypayLinkUrl: sanitizePayPayLinkUrl(obj.paypayLinkUrl),
    paypayQrImageUrl: sanitizeFeePayPayQrImageUrl(obj.paypayQrImageUrl),
  };
}

export function hasFeePayPayDestinationConfigured(
  cfg?: FeePayPayConfig | null
): boolean {
  return Boolean(
    cfg &&
      (cfg.paypayId.trim() ||
        cfg.paypayLinkUrl.trim() ||
        cfg.paypayQrImageUrl.trim())
  );
}

export type FeeEventCategory =
  | "club_dues"
  | "expedition"
  | "camp"
  | "gear"
  | "tournament"
  | "other";

export type FeeEventStatus = "open" | "closed" | "archived";

export type FeeTargetType = "player" | "member";

export type FeeRecordStatus = "unpaid" | "reported" | "confirmed";

export type FeePaymentMethod =
  | "cash"
  | "paypay"
  | "bank_transfer"
  | "line_pay"
  | "other";

export interface FeeCategoryMeta {
  id: FeeEventCategory;
  label: string;
  shortLabel: string;
  icon: string;
  badgeClass: string;
}

export const FEE_EVENT_CATEGORIES: readonly FeeCategoryMeta[] = [
  {
    id: "club_dues",
    label: "部費・月謝・父母会費",
    shortLabel: "部費・会費",
    icon: "💴",
    badgeClass:
      "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  },
  {
    id: "expedition",
    label: "遠征費・バス交通費",
    shortLabel: "遠征費",
    icon: "🚌",
    badgeClass:
      "bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/30",
  },
  {
    id: "camp",
    label: "合宿費・宿泊費",
    shortLabel: "合宿費",
    icon: "⛺",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35",
  },
  {
    id: "gear",
    label: "用品・ユニフォーム代",
    shortLabel: "用品代",
    icon: "🧢",
    badgeClass: "bg-primary/12 text-primary border-primary/30",
  },
  {
    id: "tournament",
    label: "大会参加費・連盟登録料",
    shortLabel: "参加・登録料",
    icon: "🏆",
    badgeClass:
      "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30",
  },
  {
    id: "other",
    label: "その他集金",
    shortLabel: "その他",
    icon: "📋",
    badgeClass:
      "bg-slate-500/12 text-slate-700 dark:text-slate-300 border-slate-500/30",
  },
] as const;

export const FEE_CATEGORY_SELECT_OPTIONS: ReadonlyArray<LiffSelectOption> =
  FEE_EVENT_CATEGORIES.map((c) => ({
    value: c.id,
    label: `${c.icon} ${c.label}`,
    badge: c.shortLabel,
    badgeTone:
      c.id === "club_dues"
        ? "emerald"
        : c.id === "expedition"
        ? "teal"
        : c.id === "camp"
        ? "amber"
        : c.id === "gear"
        ? "primary"
        : c.id === "tournament"
        ? "rose"
        : "slate",
  }));

export interface FeePaymentMethodMeta {
  id: FeePaymentMethod;
  label: string;
  shortLabel: string;
  icon: string;
}

export const FEE_PAYMENT_METHODS: readonly FeePaymentMethodMeta[] = [
  {
    id: "cash",
    label: "現金（集金袋・手渡し）",
    shortLabel: "現金",
    icon: "💴",
  },
  {
    id: "paypay",
    label: "PayPay送金",
    shortLabel: "PayPay",
    icon: "📱",
  },
  {
    id: "bank_transfer",
    label: "銀行振込",
    shortLabel: "振込",
    icon: "🏦",
  },
  {
    id: "line_pay",
    label: "LINE送金・ことら",
    shortLabel: "送金アプリ",
    icon: "💬",
  },
  {
    id: "other",
    label: "その他",
    shortLabel: "その他",
    icon: "📝",
  },
] as const;

export const FEE_PAYMENT_METHOD_SELECT_OPTIONS: ReadonlyArray<LiffSelectOption> =
  FEE_PAYMENT_METHODS.map((m) => ({
    value: m.id,
    label: `${m.icon} ${m.label}`,
    badge: m.shortLabel,
    badgeTone: m.id === "cash" ? "emerald" : m.id === "paypay" ? "rose" : "teal",
  }));

export interface FeeQuickTemplate {
  id: string;
  chipLabel: string;
  title: string;
  category: FeeEventCategory;
  defaultAmount: number;
  allowedMethods: FeePaymentMethod[];
  paymentGuide: string;
}

export const FEE_QUICK_TEMPLATES: readonly FeeQuickTemplate[] = [
  {
    id: "monthly_dues",
    chipLabel: "💴 月例部費",
    title: "月分 部費・父母会費",
    category: "club_dues",
    defaultAmount: 3000,
    allowedMethods: ["cash", "paypay", "bank_transfer"],
    paymentGuide:
      "週末練習時に集金袋でお渡しいただくか、PayPay送金・指定口座へのお振込み後に「支払済を申告」をタップしてください。",
  },
  {
    id: "expedition_bus",
    chipLabel: "🚌 遠征・交通費",
    title: "遠征 交通費・昼食代",
    category: "expedition",
    defaultAmount: 2500,
    allowedMethods: ["cash", "paypay"],
    paymentGuide:
      "当日朝の受付で現金にてお渡しいただくか、PayPay送金（メモにお子様のお名前を記載）をお願いいたします。",
  },
  {
    id: "camp_fee",
    chipLabel: "⛺ 合宿参加費",
    title: "チーム合宿 宿泊・食事代",
    category: "camp",
    defaultAmount: 15000,
    allowedMethods: ["bank_transfer", "cash", "paypay"],
    paymentGuide:
      "宿泊先への事前精算のため、期限までにお振込みまたは会計担当へのお支払いをお願いいたします。",
  },
  {
    id: "gear_order",
    chipLabel: "🧢 用品・帽子代",
    title: "練習用帽子・ストッキング代",
    category: "gear",
    defaultAmount: 3500,
    allowedMethods: ["cash", "paypay"],
    paymentGuide:
      "品物のお渡しと引き換え、または事前送金後に「支払済を申告」をタップしてください。",
  },
] as const;

export function getFeeCategoryMeta(
  raw: string | null | undefined
): FeeCategoryMeta {
  const found = FEE_EVENT_CATEGORIES.find((c) => c.id === raw);
  return found ?? FEE_EVENT_CATEGORIES[0];
}

export function normalizeFeeCategory(raw: unknown): FeeEventCategory {
  if (
    typeof raw === "string" &&
    FEE_EVENT_CATEGORIES.some((c) => c.id === raw)
  ) {
    return raw as FeeEventCategory;
  }
  return "club_dues";
}

export function normalizeFeeEventStatus(raw: unknown): FeeEventStatus {
  if (raw === "closed" || raw === "archived") return raw;
  return "open";
}

export function normalizeFeeRecordStatus(raw: unknown): FeeRecordStatus {
  if (raw === "reported" || raw === "confirmed") return raw;
  return "unpaid";
}

export function getFeePaymentMethodMeta(
  raw: string | null | undefined
): FeePaymentMethodMeta {
  const found = FEE_PAYMENT_METHODS.find((m) => m.id === raw);
  return found ?? FEE_PAYMENT_METHODS[0];
}

export function normalizeFeePaymentMethod(
  raw: unknown,
  fallback: FeePaymentMethod = "cash"
): FeePaymentMethod {
  if (
    typeof raw === "string" &&
    FEE_PAYMENT_METHODS.some((m) => m.id === raw)
  ) {
    return raw as FeePaymentMethod;
  }
  return fallback;
}

export function normalizeAllowedPaymentMethods(
  raw: unknown
): FeePaymentMethod[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  const seen = new Set<FeePaymentMethod>();
  const out: FeePaymentMethod[] = [];
  for (const item of arr) {
    if (
      typeof item === "string" &&
      FEE_PAYMENT_METHODS.some((m) => m.id === item)
    ) {
      const typed = item as FeePaymentMethod;
      if (!seen.has(typed)) {
        seen.add(typed);
        out.push(typed);
      }
    }
  }
  return out.length > 0 ? out : ["cash", "paypay", "bank_transfer"];
}

export function sanitizeFeeAmount(raw: unknown, fallback = 0): number {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
      ? Number(raw.replace(/[,，円¥\s]/g, ""))
      : NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1_000_000, Math.round(num)));
}

export function sanitizeOptionalIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

export function formatYen(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `¥${safe.toLocaleString("ja-JP")}`;
}

export function formatDueDateJaLabel(isoDate: string | null | undefined): string {
  if (!isoDate) return "";
  const m = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dowNames = ["日", "月", "火", "水", "木", "金", "土"];
  const dow = dowNames[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()] || "";
  return `${mo}/${d}(${dow})`;
}

export function toUnixSeconds(
  raw: Date | number | string | null | undefined
): number {
  if (!raw) return 0;
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw > 1e11 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  if (typeof raw === "string") {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) {
      return num > 1e11 ? Math.floor(num / 1000) : Math.floor(num);
    }
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
  }
  return 0;
}

export function formatJstShortTimestamp(unixSec: number): string {
  if (!unixSec || unixSec <= 0) return "";
  try {
    const parts = new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(unixSec * 1000));
    const m = parts.find((p) => p.type === "month")?.value || "";
    const d = parts.find((p) => p.type === "day")?.value || "";
    const hh = parts.find((p) => p.type === "hour")?.value || "00";
    const mm = parts.find((p) => p.type === "minute")?.value || "00";
    return m && d ? `${m}/${d} ${hh}:${mm}` : "";
  } catch {
    return "";
  }
}

export interface FeeTargetCandidate {
  targetKey: string; // 'player:xxx' | 'member:yyy'
  targetType: FeeTargetType;
  targetId: string;
  name: string;
  uniformNumber: string | null;
  subLabel: string;
  parentNames: string[];
  isOnLeave: boolean;
  isMyTarget: boolean;
}

export interface FeeRecordDetailItem {
  id: string;
  feeEventId: string;
  targetKey: string;
  targetType: FeeTargetType;
  targetId: string;
  targetName: string;
  uniformNumber: string | null;
  parentNames: string[];
  amount: number;
  status: FeeRecordStatus;
  paymentMethod: FeePaymentMethod | null;
  paymentMethodLabel: string;
  paymentMethodIcon: string;
  payerNote: string;
  reportedAtSec: number;
  reportedAtLabel: string;
  reportedByName: string | null;
  confirmedAtSec: number;
  confirmedAtLabel: string;
  confirmedByName: string | null;
  adminNote: string;
  isMyTarget: boolean;
}

export interface FeeEventSummary {
  targetCount: number;
  unpaidCount: number;
  reportedCount: number;
  confirmedCount: number;
  expectedTotalYen: number;
  confirmedTotalYen: number;
  reportedTotalYen: number;
  unpaidTotalYen: number;
  confirmedPct: number;
  reportedPct: number;
  isOverdue: boolean;
}

export interface FeeEventDetailItem {
  id: string;
  teamId: string;
  title: string;
  category: FeeEventCategory;
  categoryLabel: string;
  categoryShortLabel: string;
  categoryIcon: string;
  defaultAmount: number;
  dueDate: string | null;
  dueDateLabel: string;
  allowedMethods: FeePaymentMethod[];
  paymentGuide: string;
  paypayConfig: FeePayPayConfig;
  status: FeeEventStatus;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAtSec: number;
  records: FeeRecordDetailItem[];
  myTargetRecords: FeeRecordDetailItem[];
  summary: FeeEventSummary;
}

export interface RawFeeEventDbRow {
  id: string;
  teamId: string;
  title: string;
  category: string;
  defaultAmount: number;
  dueDate: string | null;
  allowedMethodsJson: string | null;
  paymentGuide: string | null;
  paypayConfigJson?: string | null;
  status: string;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: Date | number | string | null;
  updatedAt: Date | number | string | null;
}

export interface RawFeeRecordDbRow {
  id: string;
  feeEventId: string;
  teamId: string;
  targetType: string;
  targetId: string;
  targetName: string;
  uniformNumber: string | null;
  amount: number;
  status: string;
  paymentMethod: string | null;
  payerNote: string | null;
  reportedAt: Date | number | string | null;
  reportedByUserId: string | null;
  reportedByName: string | null;
  confirmedAt: Date | number | string | null;
  confirmedByUserId: string | null;
  confirmedByName: string | null;
  adminNote: string | null;
  updatedAt: Date | number | string | null;
}

export interface FeeRosterPlayerInput {
  id: string;
  name?: string | null;
  nameKana?: string | null;
  uniformNumber?: string | null;
  userId?: string | null;
  isActive?: boolean | number | null;
  conditionStatus?: string | null;
  conditionPeriods?: readonly PlayerConditionPeriod[];
}

export interface FeeRosterMemberInput {
  id: string;
  userId?: string | null;
  name?: string | null;
  nameKana?: string | null;
  memberType?: string | null;
  role?: string | null;
  subRoles?: string | null;
  status?: string | null;
}

function normalizePersonName(raw: string | null | undefined): string {
  return (raw || "")
    .replace(/[\s　()（）【】［］\[\]]+/g, "")
    .replace(/(?:さん|様)$/g, "")
    .trim();
}

function compareUniformNumbers(
  aNum: string | null | undefined,
  bNum: string | null | undefined,
  aName: string,
  bName: string
): number {
  const aClean = (aNum || "").trim();
  const bClean = (bNum || "").trim();
  const aVal = aClean !== "" ? Number(aClean) : NaN;
  const bVal = bClean !== "" ? Number(bClean) : NaN;
  const aIsNum = Number.isFinite(aVal);
  const bIsNum = Number.isFinite(bVal);
  if (aIsNum && bIsNum && aVal !== bVal) return aVal - bVal;
  if (aIsNum !== bIsNum) return aIsNum ? -1 : 1;
  return aName.localeCompare(bName, "ja");
}

export function buildFeeTargetKey(
  targetType: FeeTargetType,
  targetId: string
): string {
  return `${targetType}:${targetId}`;
}

export function parseFeeTargetKey(
  rawKey: string
): { targetType: FeeTargetType; targetId: string } | null {
  const idx = rawKey.indexOf(":");
  if (idx <= 0) return null;
  const prefix = rawKey.slice(0, idx);
  const id = rawKey.slice(idx + 1).trim();
  if (!id) return null;
  if (prefix === "player" || prefix === "member") {
    return { targetType: prefix, targetId: id };
  }
  return null;
}

export function buildFeeTargetCandidates(params: {
  players: readonly FeeRosterPlayerInput[];
  teamMembers: readonly FeeRosterMemberInput[];
  relations: readonly RosterParentChildRow[];
  candidateUserIds: readonly string[];
  callerPrimaryUserId?: string;
  callerUserName?: string;
  todayKey: string;
}): {
  candidates: FeeTargetCandidate[];
  myTargetKeys: Set<string>;
  myDisplayName: string;
} {
  const activePlayers = params.players.filter(
    (p) => p.isActive !== false && p.isActive !== 0 && Boolean(p.name?.trim())
  );
  const activeMembers = params.teamMembers.filter(
    (m) =>
      (m.status === "active" || !m.status) &&
      (m.role || "").toLowerCase() !== "viewer" &&
      Boolean(m.name?.trim())
  );

  const candidateUidSet = new Set(params.candidateUserIds.filter(Boolean));
  if (params.callerPrimaryUserId) {
    candidateUidSet.add(params.callerPrimaryUserId);
  }

  // 呼び出し元の大人 team_members を特定
  let callerMember: FeeRosterMemberInput | null = null;
  if (candidateUidSet.size > 0) {
    const matched = activeMembers.filter(
      (m) => m.userId && candidateUidSet.has(m.userId)
    );
    callerMember =
      matched.find((m) => !m.id.startsWith("tm_")) || matched[0] || null;
  }
  if (!callerMember && params.callerUserName) {
    const normCaller = normalizePersonName(params.callerUserName);
    if (normCaller.length >= 2) {
      const exact = activeMembers.filter(
        (m) => normalizePersonName(m.name) === normCaller
      );
      if (exact.length === 1) callerMember = exact[0];
    }
  }

  const myDisplayName =
    (callerMember?.name || params.callerUserName || "").trim() || "メンバー";

  const parentToChildren = buildParentToChildrenMap({
    players: activePlayers.map((p) => ({
      id: p.id,
      name: p.name || "",
      isActive: true,
    })),
    teamMembers: activeMembers.map((m) => ({
      id: m.id,
      userId: m.userId || null,
      name: m.name || "",
      memberType: m.memberType || null,
      role: m.role || null,
      status: m.status || "active",
    })),
    relations: params.relations,
  });

  // 選手ID -> 保護者名リスト ＆ 呼び出し元のお子様セット
  const parentsByPlayerId = new Map<string, string[]>();
  for (const m of activeMembers) {
    const cIds = parentToChildren.get(m.id) || [];
    for (const cid of cIds) {
      const list = parentsByPlayerId.get(cid) || [];
      if (m.name?.trim() && !list.includes(m.name.trim())) {
        list.push(m.name.trim());
      }
      parentsByPlayerId.set(cid, list);
    }
  }

  const myChildPlayerIds = new Set<string>(
    callerMember ? parentToChildren.get(callerMember.id) || [] : []
  );
  // 同一アカウントが複数の team_members 行に紐づいている場合も網羅
  for (const m of activeMembers) {
    if (m.userId && candidateUidSet.has(m.userId)) {
      for (const cid of parentToChildren.get(m.id) || []) {
        myChildPlayerIds.add(cid);
      }
    }
  }

  const playerOnLeaveMap = new Map<string, boolean>();
  for (const p of activePlayers) {
    const eff = resolveEffectivePlayerConditionOnDate({
      conditionPeriods: p.conditionPeriods || [],
      fallbackStatus: p.conditionStatus,
      dateKey: params.todayKey,
      todayKey: params.todayKey,
    });
    playerOnLeaveMap.set(p.id, eff.status === "on_leave");
  }

  const myTargetKeys = new Set<string>();
  const playerCandidates: FeeTargetCandidate[] = activePlayers.map((p) => {
    const tKey = buildFeeTargetKey("player", p.id);
    const isSelfPlayer = Boolean(p.userId && candidateUidSet.has(p.userId));
    const isMyChild = myChildPlayerIds.has(p.id);
    const isMyTarget = isSelfPlayer || isMyChild;
    if (isMyTarget) myTargetKeys.add(tKey);

    const pNames = parentsByPlayerId.get(p.id) || [];
    const uniformStr = p.uniformNumber?.trim() || null;

    return {
      targetKey: tKey,
      targetType: "player",
      targetId: p.id,
      name: (p.name || "選手").trim(),
      uniformNumber: uniformStr,
      subLabel:
        pNames.length > 0
          ? `保護者：${pNames.join("・")}`
          : uniformStr
          ? `在籍選手 #${uniformStr}`
          : "在籍選手",
      parentNames: pNames,
      isOnLeave: Boolean(playerOnLeaveMap.get(p.id)),
      isMyTarget,
    };
  });

  playerCandidates.sort((a, b) => {
    if (a.isOnLeave !== b.isOnLeave) return a.isOnLeave ? 1 : -1;
    return compareUniformNumbers(
      a.uniformNumber,
      b.uniformNumber,
      a.name,
      b.name
    );
  });

  const adultMembers = activeMembers.filter((m) => m.memberType !== "player");
  const memberCandidates: FeeTargetCandidate[] = adultMembers.map((m) => {
    const tKey = buildFeeTargetKey("member", m.id);
    const isSelfMember =
      callerMember?.id === m.id ||
      Boolean(m.userId && candidateUidSet.has(m.userId));
    if (isSelfMember) myTargetKeys.add(tKey);

    const linkedKids = parentToChildren.get(m.id) || [];
    const isAllKidsLeave =
      linkedKids.length > 0 &&
      linkedKids.every((cid) => Boolean(playerOnLeaveMap.get(cid)));
    const cleanRole = (m.role || "").trim().toLowerCase();
    const roleLabel =
      cleanRole && cleanRole in DEFAULT_ROLE_LABELS
        ? DEFAULT_ROLE_LABELS[cleanRole as Role]
        : "メンバー";

    return {
      targetKey: tKey,
      targetType: "member",
      targetId: m.id,
      name: (m.name || "メンバー").trim(),
      uniformNumber: null,
      subLabel: roleLabel,
      parentNames: [],
      isOnLeave: isAllKidsLeave,
      isMyTarget: isSelfMember,
    };
  });

  memberCandidates.sort((a, b) => {
    if (a.isOnLeave !== b.isOnLeave) return a.isOnLeave ? 1 : -1;
    return a.name.localeCompare(b.name, "ja");
  });

  return {
    candidates: [...playerCandidates, ...memberCandidates],
    myTargetKeys,
    myDisplayName,
  };
}

export function computeFeeEventSummary(
  records: readonly FeeRecordDetailItem[],
  status: FeeEventStatus,
  dueDate: string | null,
  todayKey: string
): FeeEventSummary {
  let unpaidCount = 0;
  let reportedCount = 0;
  let confirmedCount = 0;
  let expectedTotalYen = 0;
  let confirmedTotalYen = 0;
  let reportedTotalYen = 0;
  let unpaidTotalYen = 0;

  for (const r of records) {
    expectedTotalYen += r.amount;
    if (r.status === "confirmed") {
      confirmedCount += 1;
      confirmedTotalYen += r.amount;
    } else if (r.status === "reported") {
      reportedCount += 1;
      reportedTotalYen += r.amount;
    } else {
      unpaidCount += 1;
      unpaidTotalYen += r.amount;
    }
  }

  const targetCount = records.length;
  const confirmedPct =
    targetCount > 0 ? Math.round((confirmedCount / targetCount) * 100) : 0;
  const reportedPct =
    targetCount > 0 ? Math.round((reportedCount / targetCount) * 100) : 0;

  const isOverdue =
    status === "open" &&
    Boolean(dueDate && dueDate < todayKey) &&
    (unpaidCount > 0 || reportedCount > 0);

  return {
    targetCount,
    unpaidCount,
    reportedCount,
    confirmedCount,
    expectedTotalYen,
    confirmedTotalYen,
    reportedTotalYen,
    unpaidTotalYen,
    confirmedPct,
    reportedPct,
    isOverdue,
  };
}

export function buildFeeEventDetailItemsFromRaw(params: {
  eventRows: readonly RawFeeEventDbRow[];
  recordRows: readonly RawFeeRecordDbRow[];
  candidates: readonly FeeTargetCandidate[];
  myTargetKeys: ReadonlySet<string>;
  todayKey: string;
}): FeeEventDetailItem[] {
  const candidateByKey = new Map(
    params.candidates.map((c) => [c.targetKey, c])
  );

  const recordsByEventId = new Map<string, RawFeeRecordDbRow[]>();
  for (const r of params.recordRows) {
    const list = recordsByEventId.get(r.feeEventId) || [];
    list.push(r);
    recordsByEventId.set(r.feeEventId, list);
  }

  const statusRank: Record<FeeRecordStatus, number> = {
    reported: 0,
    unpaid: 1,
    confirmed: 2,
  };

  const events: FeeEventDetailItem[] = params.eventRows.map((ev) => {
    const category = normalizeFeeCategory(ev.category);
    const catMeta = getFeeCategoryMeta(category);
    const status = normalizeFeeEventStatus(ev.status);
    const dueDate = sanitizeOptionalIsoDate(ev.dueDate);
    const allowedMethods = normalizeAllowedPaymentMethods(
      ev.allowedMethodsJson
    );
    const createdAtSec = toUnixSeconds(ev.createdAt);

    const rawRecs = recordsByEventId.get(ev.id) || [];
    const records: FeeRecordDetailItem[] = rawRecs.map((rec) => {
      const targetType: FeeTargetType =
        rec.targetType === "member" ? "member" : "player";
      const tKey = buildFeeTargetKey(targetType, rec.targetId);
      const rosterCand = candidateByKey.get(tKey);
      const recStatus = normalizeFeeRecordStatus(rec.status);
      const method = rec.paymentMethod
        ? normalizeFeePaymentMethod(rec.paymentMethod)
        : null;
      const methodMeta = method ? getFeePaymentMethodMeta(method) : null;
      const repSec = toUnixSeconds(rec.reportedAt);
      const confSec = toUnixSeconds(rec.confirmedAt);
      const isMyTarget =
        params.myTargetKeys.has(tKey) || Boolean(rosterCand?.isMyTarget);

      return {
        id: rec.id,
        feeEventId: ev.id,
        targetKey: tKey,
        targetType,
        targetId: rec.targetId,
        targetName: rosterCand?.name || rec.targetName || "メンバー",
        uniformNumber: rosterCand?.uniformNumber ?? rec.uniformNumber ?? null,
        parentNames: rosterCand?.parentNames || [],
        amount: sanitizeFeeAmount(rec.amount, ev.defaultAmount),
        status: recStatus,
        paymentMethod: method,
        paymentMethodLabel: methodMeta ? methodMeta.shortLabel : "",
        paymentMethodIcon: methodMeta ? methodMeta.icon : "",
        payerNote: (rec.payerNote || "").trim(),
        reportedAtSec: repSec,
        reportedAtLabel: formatJstShortTimestamp(repSec),
        reportedByName: rec.reportedByName || null,
        confirmedAtSec: confSec,
        confirmedAtLabel: formatJstShortTimestamp(confSec),
        confirmedByName: rec.confirmedByName || null,
        adminNote: (rec.adminNote || "").trim(),
        isMyTarget,
      };
    });

    records.sort((a, b) => {
      const rDiff = statusRank[a.status] - statusRank[b.status];
      if (rDiff !== 0) return rDiff;
      if (a.targetType !== b.targetType) {
        return a.targetType === "player" ? -1 : 1;
      }
      return compareUniformNumbers(
        a.uniformNumber,
        b.uniformNumber,
        a.targetName,
        b.targetName
      );
    });

    const myTargetRecords = records.filter((r) => r.isMyTarget);
    const summary = computeFeeEventSummary(
      records,
      status,
      dueDate,
      params.todayKey
    );

    return {
      id: ev.id,
      teamId: ev.teamId,
      title: ev.title,
      category,
      categoryLabel: catMeta.label,
      categoryShortLabel: catMeta.shortLabel,
      categoryIcon: catMeta.icon,
      defaultAmount: sanitizeFeeAmount(ev.defaultAmount, 0),
      dueDate,
      dueDateLabel: formatDueDateJaLabel(dueDate),
      allowedMethods,
      paymentGuide: (ev.paymentGuide || "").trim(),
      paypayConfig: sanitizeFeePayPayConfig(ev.paypayConfigJson),
      status,
      createdByUserId: ev.createdByUserId || null,
      createdByName: ev.createdByName || null,
      createdAtSec,
      records,
      myTargetRecords,
      summary,
    };
  });

  const evStatusOrder: Record<FeeEventStatus, number> = {
    open: 0,
    closed: 1,
    archived: 2,
  };

  events.sort((a, b) => {
    const sDiff = evStatusOrder[a.status] - evStatusOrder[b.status];
    if (sDiff !== 0) return sDiff;
    if (a.status === "open") {
      const aDue = a.dueDate || "9999-12-31";
      const bDue = b.dueDate || "9999-12-31";
      if (aDue !== bDue) return aDue.localeCompare(bDue);
    }
    return b.createdAtSec - a.createdAtSec;
  });

  return events;
}

export function buildFeeEventLineShareText(
  event: FeeEventDetailItem,
  options?: {
    mode?: "announce" | "reminder";
    includeUnpaidNames?: boolean;
    teamName?: string;
    appUrl?: string;
  }
): string {
  const mode = options?.mode || "announce";
  const lines: string[] = [];

  if (mode === "reminder") {
    lines.push(
      `💴【集金ご確認のお願い】${options?.teamName ? ` ${options.teamName}` : ""}`
    );
    lines.push(`■ ${event.title}`);
    lines.push(`金額：1名あたり ${formatYen(event.defaultAmount)}`);
    if (event.dueDateLabel) {
      lines.push(`支払期限：${event.dueDateLabel}`);
    }
    lines.push(
      `現在の状況：受領済 ${event.summary.confirmedCount}名 ／ 確認待ち ${event.summary.reportedCount}名 ／ 未納 ${event.summary.unpaidCount}名`
    );

    if (options?.includeUnpaidNames) {
      const unpaidList = event.records.filter((r) => r.status === "unpaid");
      if (unpaidList.length > 0) {
        lines.push("");
        lines.push("▼ 未申告の方");
        lines.push(
          unpaidList
            .map(
              (r) =>
                `・${r.uniformNumber ? `#${r.uniformNumber} ` : ""}${r.targetName}（${formatYen(
                  r.amount
                )}）`
            )
            .join("\n")
        );
      }
    }
  } else {
    lines.push(
      `💴【集金のご案内】${options?.teamName ? ` ${options.teamName}` : ""}`
    );
    lines.push(`■ ${event.title}`);
    lines.push(`区分：${event.categoryIcon} ${event.categoryLabel}`);
    lines.push(`金額：${formatYen(event.defaultAmount)}`);
    if (event.dueDateLabel) {
      lines.push(`期限：${event.dueDateLabel}まで`);
    }
    const methodsText = event.allowedMethods
      .map((m) => getFeePaymentMethodMeta(m).shortLabel)
      .join("・");
    if (methodsText) {
      lines.push(`支払方法：${methodsText}`);
    }
    if (event.paymentGuide) {
      lines.push("");
      lines.push(event.paymentGuide);
    }
  }

  const paypayCfg = sanitizeFeePayPayConfig(event.paypayConfig);
  if (
    event.allowedMethods.includes("paypay") &&
    hasFeePayPayDestinationConfigured(paypayCfg)
  ) {
    lines.push("");
    lines.push("📱 PayPay送金先（手数料0円）");
    if (paypayCfg.paypayDisplayName) {
      lines.push(`・受取人：${paypayCfg.paypayDisplayName}`);
    }
    if (paypayCfg.paypayId) {
      lines.push(`・PayPay ID：${paypayCfg.paypayId}`);
    }
    if (paypayCfg.paypayLinkUrl) {
      lines.push(`・送金リンク：${paypayCfg.paypayLinkUrl}`);
    }
    if (
      paypayCfg.paypayQrImageUrl &&
      !paypayCfg.paypayId &&
      !paypayCfg.paypayLinkUrl
    ) {
      lines.push("・QRコード：アプリ内「集金・会費台帳」に表示");
    }
  }

  lines.push("");
  lines.push(
    "✅ お支払い（集金袋提出・PayPay・振込等）がお済みになりましたら、ミニアプリの「集金・会費台帳」から1タップで【支払済を申告】してください（決済手数料0円）。"
  );
  if (options?.appUrl) {
    lines.push(options.appUrl);
  }
  return lines.join("\n");
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = String(raw ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  // CSV 数式インジェクション防御
  const guarded = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

export function buildFeeLedgerCsvContent(event: FeeEventDetailItem): string {
  const headers = [
    "集金項目",
    "カテゴリ",
    "支払期限",
    "背番号",
    "対象者名",
    "保護者",
    "金額(円)",
    "ステータス",
    "支払方法",
    "保護者申告メモ",
    "申告日時",
    "申告者",
    "受領確認日時",
    "受領確認者",
    "会計メモ",
  ];

  const statusJa: Record<FeeRecordStatus, string> = {
    unpaid: "未納",
    reported: "申告済(確認待ち)",
    confirmed: "受領確認済",
  };

  const rows = event.records.map((r) => [
    event.title,
    event.categoryLabel,
    event.dueDate || "",
    r.uniformNumber || "",
    r.targetName,
    r.parentNames.join("・"),
    r.amount,
    statusJa[r.status],
    r.paymentMethodLabel,
    r.payerNote,
    r.reportedAtLabel,
    r.reportedByName || "",
    r.confirmedAtLabel,
    r.confirmedByName || "",
    r.adminNote,
  ]);

  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}`;
}

// ==========================================
// 体験デモ（demo-team）用サンプルデータ生成
// ==========================================
export function buildDemoFeeLedgerBundle(todayKey = "2026-11-29"): {
  candidates: FeeTargetCandidate[];
  myDisplayName: string;
  events: FeeEventDetailItem[];
} {
  const candidates: FeeTargetCandidate[] = [
    {
      targetKey: "player:demo-pl-1",
      targetType: "player",
      targetId: "demo-pl-1",
      name: "鈴木 翔太",
      uniformNumber: "1",
      subLabel: "保護者：鈴木 母",
      parentNames: ["鈴木 母"],
      isOnLeave: false,
      isMyTarget: true,
    },
    {
      targetKey: "player:demo-pl-2",
      targetType: "player",
      targetId: "demo-pl-2",
      name: "田中 蓮",
      uniformNumber: "6",
      subLabel: "保護者：田中 父",
      parentNames: ["田中 父"],
      isOnLeave: false,
      isMyTarget: false,
    },
    {
      targetKey: "player:demo-pl-3",
      targetType: "player",
      targetId: "demo-pl-3",
      name: "山本 陽向",
      uniformNumber: "8",
      subLabel: "保護者：山本 母",
      parentNames: ["山本 母"],
      isOnLeave: false,
      isMyTarget: false,
    },
    {
      targetKey: "player:demo-pl-4",
      targetType: "player",
      targetId: "demo-pl-4",
      name: "渡辺 陸",
      uniformNumber: "10",
      subLabel: "保護者：渡辺 母",
      parentNames: ["渡辺 母"],
      isOnLeave: false,
      isMyTarget: false,
    },
  ];

  const myTargetKeys = new Set<string>(["player:demo-pl-1"]);
  const baseSec = 1795740000;

  const rawEvents: RawFeeEventDbRow[] = [
    {
      id: "demo-fee-1",
      teamId: "demo-team",
      title: "12月分 部費・父母会費",
      category: "club_dues",
      defaultAmount: 3000,
      dueDate: "2026-12-10",
      allowedMethodsJson: '["cash","paypay","bank_transfer"]',
      paymentGuide:
        "週末の練習時に集金袋でお渡しいただくか、会計担当へPayPay送金後に「支払済を申告」をタップしてください。",
      paypayConfigJson: JSON.stringify({
        paypayDisplayName: "山田 太郎（チーム会計）",
        paypayId: "demo_team_treasurer",
        paypayLinkUrl: "https://qr.paypay.ne.jp/p2p01_demoExampleLink",
        paypayQrImageUrl: "",
      }),
      status: "open",
      createdByUserId: "demo-u-treasurer",
      createdByName: "会計担当",
      createdAt: baseSec,
      updatedAt: baseSec,
    },
    {
      id: "demo-fee-2",
      teamId: "demo-team",
      title: "冬用チーム帽子・ストッキング追加購入代",
      category: "gear",
      defaultAmount: 3800,
      dueDate: "2026-12-05",
      allowedMethodsJson: '["cash","paypay"]',
      paymentGuide: "品物お渡し時または事前PayPay送金にてお願いいたします。",
      status: "open",
      createdByUserId: "demo-u-treasurer",
      createdByName: "会計担当",
      createdAt: baseSec - 86400,
      updatedAt: baseSec - 86400,
    },
  ];

  const rawRecords: RawFeeRecordDbRow[] = [
    {
      id: "demo-fr-1",
      feeEventId: "demo-fee-1",
      teamId: "demo-team",
      targetType: "player",
      targetId: "demo-pl-1",
      targetName: "鈴木 翔太",
      uniformNumber: "1",
      amount: 3000,
      status: "unpaid",
      paymentMethod: null,
      payerNote: null,
      reportedAt: null,
      reportedByUserId: null,
      reportedByName: null,
      confirmedAt: null,
      confirmedByUserId: null,
      confirmedByName: null,
      adminNote: null,
      updatedAt: baseSec,
    },
    {
      id: "demo-fr-2",
      feeEventId: "demo-fee-1",
      teamId: "demo-team",
      targetType: "player",
      targetId: "demo-pl-2",
      targetName: "田中 蓮",
      uniformNumber: "6",
      amount: 3000,
      status: "reported",
      paymentMethod: "paypay",
      payerNote: "田中名義でPayPay送金しました",
      reportedAt: baseSec + 1200,
      reportedByUserId: "demo-u-p2",
      reportedByName: "田中 父",
      confirmedAt: null,
      confirmedByUserId: null,
      confirmedByName: null,
      adminNote: null,
      updatedAt: baseSec + 1200,
    },
    {
      id: "demo-fr-3",
      feeEventId: "demo-fee-1",
      teamId: "demo-team",
      targetType: "player",
      targetId: "demo-pl-3",
      targetName: "山本 陽向",
      uniformNumber: "8",
      amount: 3000,
      status: "confirmed",
      paymentMethod: "cash",
      payerNote: "土曜練習で集金袋提出",
      reportedAt: baseSec - 3600,
      reportedByUserId: "demo-u-p3",
      reportedByName: "山本 母",
      confirmedAt: baseSec + 600,
      confirmedByUserId: "demo-u-treasurer",
      confirmedByName: "会計担当",
      adminNote: "",
      updatedAt: baseSec + 600,
    },
    {
      id: "demo-fr-4",
      feeEventId: "demo-fee-1",
      teamId: "demo-team",
      targetType: "player",
      targetId: "demo-pl-4",
      targetName: "渡辺 陸",
      uniformNumber: "10",
      amount: 3000,
      status: "confirmed",
      paymentMethod: "bank_transfer",
      payerNote: "指定口座へ振込済",
      reportedAt: baseSec - 7200,
      reportedByUserId: "demo-u-p4",
      reportedByName: "渡辺 母",
      confirmedAt: baseSec + 300,
      confirmedByUserId: "demo-u-treasurer",
      confirmedByName: "会計担当",
      adminNote: "",
      updatedAt: baseSec + 300,
    },
    {
      id: "demo-fr-5",
      feeEventId: "demo-fee-2",
      teamId: "demo-team",
      targetType: "player",
      targetId: "demo-pl-1",
      targetName: "鈴木 翔太",
      uniformNumber: "1",
      amount: 3800,
      status: "reported",
      paymentMethod: "paypay",
      payerNote: "PayPay（鈴木）で送金済",
      reportedAt: baseSec - 1800,
      reportedByUserId: "demo-u-p1",
      reportedByName: "鈴木 母",
      confirmedAt: null,
      confirmedByUserId: null,
      confirmedByName: null,
      adminNote: null,
      updatedAt: baseSec - 1800,
    },
    {
      id: "demo-fr-6",
      feeEventId: "demo-fee-2",
      teamId: "demo-team",
      targetType: "player",
      targetId: "demo-pl-3",
      targetName: "山本 陽向",
      uniformNumber: "8",
      amount: 3800,
      status: "confirmed",
      paymentMethod: "cash",
      payerNote: "現地手渡し",
      reportedAt: baseSec - 10000,
      reportedByUserId: "demo-u-p3",
      reportedByName: "山本 母",
      confirmedAt: baseSec - 9000,
      confirmedByUserId: "demo-u-treasurer",
      confirmedByName: "会計担当",
      adminNote: "",
      updatedAt: baseSec - 9000,
    },
  ];

  const events = buildFeeEventDetailItemsFromRaw({
    eventRows: rawEvents,
    recordRows: rawRecords,
    candidates,
    myTargetKeys,
    todayKey,
  });

  return {
    candidates,
    myDisplayName: "鈴木 母",
    events,
  };
}
