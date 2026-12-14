// filepath: src/lib/liff/special-events-schema.ts
import {
  buildParentToChildrenMap,
  type RosterParentChildRow,
  type RosterPlayerRow,
  type RosterTeamMemberRow,
} from "@/lib/liff/group-attendance";
import {
  resolveEffectivePlayerConditionOnDate,
  type PlayerConditionPeriod,
} from "@/lib/liff/player-condition";
import {
  buildGoogleMapsEmbedFromUrl,
  extractDirectionsTargetFromUrl,
  normalizeRawMapUrlInput,
} from "@/lib/google-maps";
import {
  resolveAdultMemberGroupAffiliation,
  type TeamRoleDefinition,
} from "@/lib/roles";

export type SpecialEventCategory =
  | "party"
  | "ceremony"
  | "recreation"
  | "meeting"
  | "survey"
  | "other";

export type SpecialEventMode = "rsvp" | "date_poll" | "survey";

export type SpecialEventResponseUnit = "household" | "individual" | "player";

export type SpecialEventStatus = "draft" | "open" | "closed" | "archived";

export type SpecialEventPublishState = "draft" | "scheduled" | "published";

export type SpecialEventAttendanceStatus = "present" | "absent" | "pending";

export type SpecialEventDateVoteMark = "ok" | "maybe" | "ng";

export type SpecialEventQuestionType = "single" | "multiple" | "text";

export interface SpecialEventResponseUnitMeta {
  id: SpecialEventResponseUnit;
  label: string;
  shortLabel: string;
  countSuffix: string;
  icon: string;
  description: string;
}

export const SPECIAL_EVENT_RESPONSE_UNITS: readonly SpecialEventResponseUnitMeta[] =
  [
    {
      id: "household",
      label: "世帯ごと（〇〇家・スタッフ）",
      shortLabel: "世帯ごと",
      countSuffix: "世帯",
      icon: "🏠",
      description: "ご家族で1件まとめて回答・集計",
    },
    {
      id: "individual",
      label: "個人ごと（選手・保護者1人ずつ）",
      shortLabel: "個人ごと",
      countSuffix: "名",
      icon: "👤",
      description: "選手・保護者・スタッフ1人ずつ回答",
    },
    {
      id: "player",
      label: "選手ごと（部員1人ずつ）",
      shortLabel: "選手ごと",
      countSuffix: "名",
      icon: "⚾",
      description: "ユニフォームサイズなど選手別の調査向け",
    },
  ] as const;

export function getSpecialEventResponseUnitMeta(
  raw: string | null | undefined
): SpecialEventResponseUnitMeta {
  const found = SPECIAL_EVENT_RESPONSE_UNITS.find((u) => u.id === raw);
  return found ?? SPECIAL_EVENT_RESPONSE_UNITS[0];
}

export interface SpecialEventTargetAudienceMeta {
  icon: string;
  compactBadgeLabel: string | null;
  fullLabel: string;
  dashboardLabel: string;
  nonTargetBadgeLabel: string;
  tone:
    | "all"
    | "player_only"
    | "family_only"
    | "parents_and_staff"
    | "parents_only";
}

/**
 * 回答単位・スタッフ有無・選手有無から統一された対象者ラベル・バッジ表記を返す。
 */
export function formatSpecialEventTargetAudienceSummary(params: {
  mode: SpecialEventMode;
  responseUnit?: SpecialEventResponseUnit;
  includeStaff?: boolean;
  includePlayers?: boolean;
}): SpecialEventTargetAudienceMeta {
  const isPlayerUnitSurvey =
    params.mode === "survey" && params.responseUnit === "player";
  if (isPlayerUnitSurvey) {
    return {
      icon: "⚾",
      compactBadgeLabel: "⚾ 選手対象",
      fullLabel: "在籍選手（選手ごと）",
      dashboardLabel: "⚾ 在籍選手のみ",
      nonTargetBadgeLabel: "⚾ 選手対象",
      tone: "player_only",
    };
  }

  const includeStaff = params.includeStaff !== false;
  const includePlayers = params.includePlayers !== false;

  if (!includePlayers && !includeStaff) {
    return {
      icon: "👪",
      compactBadgeLabel: "👪 保護者のみ",
      fullLabel: "保護者のみ（選手・スタッフ除く）",
      dashboardLabel: "👪 保護者のみ",
      nonTargetBadgeLabel: "👪 保護者対象",
      tone: "parents_only",
    };
  }

  if (!includePlayers && includeStaff) {
    return {
      icon: "👪",
      compactBadgeLabel: "👪 選手除く",
      fullLabel: "保護者・スタッフ（選手除く）",
      dashboardLabel: "👪 保護者・スタッフ（選手除く）",
      nonTargetBadgeLabel: "👪 保護者・スタッフ対象",
      tone: "parents_and_staff",
    };
  }

  if (includePlayers && !includeStaff) {
    return {
      icon: "🏠",
      compactBadgeLabel: "🏠 ご家庭のみ",
      fullLabel: "選手・保護者ご家庭のみ（スタッフ除く）",
      dashboardLabel: "🏠 選手・保護者ご家庭のみ",
      nonTargetBadgeLabel: "🏠 選手・保護者対象",
      tone: "family_only",
    };
  }

  return {
    icon: "🧢",
    compactBadgeLabel: null,
    fullLabel: "選手・保護者・スタッフ",
    dashboardLabel: "🧢 選手・保護者・スタッフ",
    nonTargetBadgeLabel: "対象外",
    tone: "all",
  };
}

export interface SpecialEventCategoryMeta {
  id: SpecialEventCategory;
  label: string;
  shortLabel: string;
  icon: string;
  badgeClass: string;
}

export const SPECIAL_EVENT_CATEGORIES: readonly SpecialEventCategoryMeta[] = [
  {
    id: "party",
    label: "忘年会・懇親会",
    shortLabel: "懇親会",
    icon: "🍻",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35",
  },
  {
    id: "ceremony",
    label: "卒団式・入団式",
    shortLabel: "式典",
    icon: "🌸",
    badgeClass:
      "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30",
  },
  {
    id: "recreation",
    label: "BBQ・親子レク",
    shortLabel: "親子レク",
    icon: "🍖",
    badgeClass:
      "bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/30",
  },
  {
    id: "meeting",
    label: "保護者総会・説明会",
    shortLabel: "総会",
    icon: "📋",
    badgeClass:
      "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30",
  },
  {
    id: "survey",
    label: "アンケート・調査",
    shortLabel: "アンケート",
    icon: "🗳️",
    badgeClass: "bg-primary/12 text-primary border-primary/30",
  },
  {
    id: "other",
    label: "その他行事",
    shortLabel: "行事",
    icon: "🎉",
    badgeClass:
      "bg-slate-500/12 text-slate-700 dark:text-slate-300 border-slate-500/30",
  },
] as const;

export function getSpecialEventCategoryMeta(
  raw: string | null | undefined
): SpecialEventCategoryMeta {
  const found = SPECIAL_EVENT_CATEGORIES.find((c) => c.id === raw);
  return found ?? SPECIAL_EVENT_CATEGORIES[0];
}

export function normalizeSpecialEventCategory(
  raw: unknown
): SpecialEventCategory {
  if (
    typeof raw === "string" &&
    SPECIAL_EVENT_CATEGORIES.some((c) => c.id === raw)
  ) {
    return raw as SpecialEventCategory;
  }
  return "party";
}

export function normalizeSpecialEventMode(raw: unknown): SpecialEventMode {
  if (raw === "date_poll" || raw === "survey") return raw;
  return "rsvp";
}

export function normalizeSpecialEventResponseUnit(
  raw: unknown,
  mode?: SpecialEventMode
): SpecialEventResponseUnit {
  if (mode && mode !== "survey") return "household";
  if (raw === "individual" || raw === "player") return raw;
  return "household";
}

export function normalizeSpecialEventGroupTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 60);
  return trimmed || null;
}

export function normalizeSpecialEventStatus(raw: unknown): SpecialEventStatus {
  if (raw === "draft" || raw === "closed" || raw === "archived") return raw;
  return "open";
}

export function normalizeSpecialEventPublishDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

export interface SpecialEventPublishEvaluation {
  publishState: SpecialEventPublishState;
  /** 一般メンバー・トップページ・カレンダー・LINEボットで閲覧可能か */
  isPubliclyVisible: boolean;
  /** 現在メンバーからの回答を受付中か */
  isAcceptingResponses: boolean;
}

/**
 * 行事・アンケートの公開状態を統一判定する単一情報源。
 * - status === "draft": 下書き（管理者・作成者のみ閲覧可、回答不可）
 * - status === "open" かつ publishDate > todayKey: 公開予約中（管理者・作成者のみ閲覧可、回答不可）
 * - 上記以外: 公開済み（publishDate 未設定は即時公開）
 */
export function resolveSpecialEventPublishState(
  fields: {
    status: SpecialEventStatus;
    publishDate?: string | null;
  },
  todayKey: string
): SpecialEventPublishEvaluation {
  if (fields.status === "draft") {
    return {
      publishState: "draft",
      isPubliclyVisible: false,
      isAcceptingResponses: false,
    };
  }
  const cleanPublishDate = normalizeSpecialEventPublishDate(fields.publishDate);
  if (
    fields.status === "open" &&
    cleanPublishDate &&
    todayKey &&
    todayKey < cleanPublishDate
  ) {
    return {
      publishState: "scheduled",
      isPubliclyVisible: false,
      isAcceptingResponses: false,
    };
  }
  return {
    publishState: "published",
    isPubliclyVisible: true,
    isAcceptingResponses: fields.status === "open",
  };
}

export type SpecialEventResultsVisibility =
  | "all"
  | "managers_only"
  | "selected_members";

export interface SpecialEventResultsVisibilityMeta {
  id: SpecialEventResultsVisibility;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
  badgeClass: string;
}

export const SPECIAL_EVENT_RESULTS_VISIBILITIES: readonly SpecialEventResultsVisibilityMeta[] =
  [
    {
      id: "all",
      label: "チーム全員に公開",
      shortLabel: "全員公開",
      icon: "🌐",
      description: "チームメンバー全員が回答一覧・集計・まとめを参照できます",
      badgeClass:
        "bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/30",
    },
    {
      id: "managers_only",
      label: "管理者・幹事のみ",
      shortLabel: "管理者のみ",
      icon: "🛡️",
      description:
        "作成者とチーム管理者・幹事のみ結果・集計を参照可能（一般メンバーには自分の回答のみ表示）",
      badgeClass:
        "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35",
    },
    {
      id: "selected_members",
      label: "作成者＋指定メンバーのみ",
      shortLabel: "指定メンバー限定",
      icon: "🔒",
      description:
        "作成者と選んだメンバーのみ参照可能（他の監督・管理者を含む指定外メンバーには完全非公開）",
      badgeClass:
        "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/35",
    },
  ] as const;

export function getSpecialEventResultsVisibilityMeta(
  raw: string | null | undefined
): SpecialEventResultsVisibilityMeta {
  const found = SPECIAL_EVENT_RESULTS_VISIBILITIES.find((v) => v.id === raw);
  return found ?? SPECIAL_EVENT_RESULTS_VISIBILITIES[0];
}

export function normalizeSpecialEventResultsVisibility(
  raw: unknown
): SpecialEventResultsVisibility {
  if (raw === "managers_only" || raw === "selected_members") return raw;
  return "all";
}

export function normalizeResultViewerMemberIds(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const clean = item.trim().slice(0, 80);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 200) break;
  }
  return out;
}

export interface SpecialEventViewerCandidate {
  memberId: string;
  name: string;
  nameKana: string;
  memberType: string;
  role: string;
  roleLabel: string;
  isManager: boolean;
  isStaff?: boolean;
}

export interface SpecialEventResultAccessEvaluation {
  canViewResults: boolean;
  isCreator: boolean;
  isExplicitViewer: boolean;
  /** このイベントの設定・閲覧者変更・締切・代理回答・削除を行えるか */
  canManageThisEvent: boolean;
}

/**
 * 結果・集計・まとめの参照権限および管理権限を厳格に評価する。
 * - `all`: チーム全員が参照可能
 * - `managers_only`: 作成者およびチーム管理者・幹事のみ参照可能
 * - `selected_members`: 作成者と `resultViewerMemberIds` に含まれるメンバーのみ厳格に参照可能
 *   （チーム管理者であっても指定外であれば参照・編集・代理回答いずれも不可）
 */
export function evaluateSpecialEventResultAccess(params: {
  resultsVisibility: SpecialEventResultsVisibility;
  resultViewerMemberIds: readonly string[];
  createdByUserId: string | null | undefined;
  candidateUserIds: readonly string[];
  callerMemberIds: readonly string[];
  isTeamEventManager: boolean;
}): SpecialEventResultAccessEvaluation {
  const {
    resultsVisibility,
    resultViewerMemberIds,
    createdByUserId,
    candidateUserIds,
    callerMemberIds,
    isTeamEventManager,
  } = params;

  const isCreator = Boolean(
    createdByUserId && candidateUserIds.includes(createdByUserId)
  );
  const viewerSet = new Set(resultViewerMemberIds);
  const isExplicitViewer = callerMemberIds.some((mid) => viewerSet.has(mid));

  if (resultsVisibility === "selected_members") {
    // 作成者IDが完全に欠落し指定メンバーも0件の異常データのみ管理者フォールバック
    const isOrphaned = !createdByUserId && resultViewerMemberIds.length === 0;
    const canViewResults =
      isCreator || isExplicitViewer || (isOrphaned && isTeamEventManager);
    const canManageThisEvent =
      isCreator ||
      (isTeamEventManager && isExplicitViewer) ||
      (isOrphaned && isTeamEventManager);
    return {
      canViewResults,
      isCreator,
      isExplicitViewer,
      canManageThisEvent,
    };
  }

  if (resultsVisibility === "managers_only") {
    const canManageThisEvent = isCreator || isTeamEventManager;
    return {
      canViewResults: canManageThisEvent,
      isCreator,
      isExplicitViewer,
      canManageThisEvent,
    };
  }

  return {
    canViewResults: true,
    isCreator,
    isExplicitViewer,
    canManageThisEvent: isCreator || isTeamEventManager,
  };
}

export interface SpecialEventFeeTier {
  id: string;
  label: string;
  amount: number;
  targetKind: "adult" | "player" | "companion" | "any";
  enabled: boolean;
}

export const DEFAULT_SPECIAL_EVENT_FEE_TIERS: readonly SpecialEventFeeTier[] = [
  {
    id: "adult",
    label: "大人（保護者・指導者）",
    amount: 4500,
    targetKind: "adult",
    enabled: true,
  },
  {
    id: "player",
    label: "選手（部員本人）",
    amount: 2000,
    targetKind: "player",
    enabled: true,
  },
  {
    id: "junior_high",
    label: "兄弟・家族（中高生）",
    amount: 3000,
    targetKind: "companion",
    enabled: true,
  },
  {
    id: "elementary",
    label: "兄弟・家族（小学生）",
    amount: 2000,
    targetKind: "companion",
    enabled: true,
  },
  {
    id: "preschool_meal",
    label: "未就学児（食事あり）",
    amount: 1000,
    targetKind: "companion",
    enabled: true,
  },
  {
    id: "infant_free",
    label: "乳幼児（席のみ・食事なし）",
    amount: 0,
    targetKind: "companion",
    enabled: true,
  },
] as const;

export const COMPANION_RELATION_PRESETS: readonly string[] = [
  "兄",
  "弟",
  "姉",
  "妹",
  "幼児",
  "祖父母",
  "家族",
] as const;

export type SpecialEventPaymentMethod =
  | "cash"
  | "paypay"
  | "bank_transfer"
  | "other";

export type SpecialEventPaymentStatus = "unpaid" | "reported" | "confirmed";

export interface SpecialEventPaymentMethodMeta {
  id: SpecialEventPaymentMethod;
  label: string;
  shortLabel: string;
  icon: string;
}

export const SPECIAL_EVENT_PAYMENT_METHODS: readonly SpecialEventPaymentMethodMeta[] =
  [
    {
      id: "paypay",
      label: "PayPay送金",
      shortLabel: "PayPay",
      icon: "📱",
    },
    {
      id: "cash",
      label: "現金（当日・手渡し）",
      shortLabel: "現金",
      icon: "💴",
    },
    {
      id: "bank_transfer",
      label: "銀行振込",
      shortLabel: "振込",
      icon: "🏦",
    },
    {
      id: "other",
      label: "その他",
      shortLabel: "その他",
      icon: "📝",
    },
  ] as const;

export function getSpecialEventPaymentMethodMeta(
  raw: string | null | undefined
): SpecialEventPaymentMethodMeta {
  const found = SPECIAL_EVENT_PAYMENT_METHODS.find((m) => m.id === raw);
  return found ?? SPECIAL_EVENT_PAYMENT_METHODS[1];
}

export function normalizeSpecialEventPaymentMethod(
  raw: unknown,
  fallback: SpecialEventPaymentMethod = "cash"
): SpecialEventPaymentMethod {
  if (
    typeof raw === "string" &&
    SPECIAL_EVENT_PAYMENT_METHODS.some((m) => m.id === raw)
  ) {
    return raw as SpecialEventPaymentMethod;
  }
  return fallback;
}

export function normalizeSpecialEventPaymentStatus(
  raw: unknown,
  legacyFeePaid?: boolean | number | null
): SpecialEventPaymentStatus {
  if (raw === "confirmed" || legacyFeePaid === true || legacyFeePaid === 1) {
    return "confirmed";
  }
  if (raw === "reported") {
    return "reported";
  }
  return "unpaid";
}

export type SpecialEventPaymentCollectionTiming = "immediate" | "after_deadline";

export interface SpecialEventPaymentConfig {
  allowedMethods: SpecialEventPaymentMethod[];
  surveyBaseFeeAmount: number;
  paypayEnabled: boolean;
  paypayId: string;
  paypayDisplayName: string;
  paypayLinkUrl: string;
  paypayQrImageUrl: string;
  paymentGuide: string;
  paymentCollectionTiming: SpecialEventPaymentCollectionTiming;
  paymentStartDate: string | null;
  paymentDueDate: string | null;
}

export const DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG: SpecialEventPaymentConfig = {
  allowedMethods: ["cash"],
  surveyBaseFeeAmount: 0,
  paypayEnabled: false,
  paypayId: "",
  paypayDisplayName: "",
  paypayLinkUrl: "",
  paypayQrImageUrl: "",
  paymentGuide: "",
  paymentCollectionTiming: "immediate",
  paymentStartDate: null,
  paymentDueDate: null,
};

export function sanitizePayPayId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001F\u007F\s　]+/g, "")
    .trim()
    .slice(0, 64);
}

/**
 * PayPayアプリからコピーした文章中（「https://qr.paypay.ne.jp/...」を含む文面）から
 * 安全なPayPay公式ドメイン（`https://*.paypay.ne.jp` / `https://paypay.ne.jp`）のURLのみを抽出・検証する。
 */
export function sanitizePayPayLinkUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const urlMatch = trimmed.match(/https:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/i);
  const candidate = (urlMatch ? urlMatch[0] : trimmed).replace(/[),.;!?]+$/, "");
  if (/[\u0000-\u001F\u007F]/.test(candidate)) return "";

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return "";
    const host = parsed.hostname.toLowerCase();
    if (host !== "paypay.ne.jp" && !host.endsWith(".paypay.ne.jp")) {
      return "";
    }
    parsed.searchParams.delete("openExternalBrowser");
    return parsed.toString().slice(0, 500);
  } catch {
    return "";
  }
}

export function validatePayPayLinkUrlInput(
  raw: unknown
): { ok: true; url: string } | { ok: false; error: string } {
  if (raw == null || typeof raw !== "string") {
    return { ok: true, url: "" };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, url: "" };
  }
  const clean = sanitizePayPayLinkUrl(trimmed);
  if (!clean) {
    return {
      ok: false,
      error:
        "PayPay公式のリンクURL（https://qr.paypay.ne.jp/... など）を入力してください",
    };
  }
  return { ok: true, url: clean };
}

function sanitizeSafeQrImagePath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001F\u007F\\]/.test(trimmed) || trimmed.includes("..")) {
    return "";
  }
  if (
    trimmed.startsWith("/api/images/special-events/") &&
    !trimmed.includes("?") &&
    !trimmed.includes("#")
  ) {
    return trimmed.slice(0, 300);
  }
  if (trimmed === "/liff-logo.png") {
    return trimmed;
  }
  return "";
}

export function sanitizeSpecialEventPaymentConfig(
  raw: unknown
): SpecialEventPaymentConfig {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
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
    return {
      ...DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG,
      allowedMethods: [...DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG.allowedMethods],
    };
  }

  const rawMethods = Array.isArray(obj.allowedMethods) ? obj.allowedMethods : [];
  const methodSet = new Set<SpecialEventPaymentMethod>();
  const methods: SpecialEventPaymentMethod[] = [];
  for (const m of rawMethods) {
    if (
      typeof m === "string" &&
      SPECIAL_EVENT_PAYMENT_METHODS.some((spec) => spec.id === m)
    ) {
      const typed = m as SpecialEventPaymentMethod;
      if (!methodSet.has(typed)) {
        methodSet.add(typed);
        methods.push(typed);
      }
    }
  }

  const paypayEnabled =
    typeof obj.paypayEnabled === "boolean"
      ? obj.paypayEnabled
      : methodSet.has("paypay");

  let syncedMethods = methods.filter((m) => paypayEnabled || m !== "paypay");
  if (paypayEnabled && !syncedMethods.includes("paypay")) {
    syncedMethods = ["paypay", ...syncedMethods];
  }
  if (syncedMethods.length === 0) {
    syncedMethods = ["cash"];
  }

  const rawBaseFee = Number(obj.surveyBaseFeeAmount);
  const surveyBaseFeeAmount = Number.isFinite(rawBaseFee)
    ? Math.max(0, Math.min(1_000_000, Math.round(rawBaseFee)))
    : 0;

  const paypayId = sanitizePayPayId(obj.paypayId);
  const paypayDisplayName =
    typeof obj.paypayDisplayName === "string"
      ? obj.paypayDisplayName.trim().slice(0, 60)
      : "";
  const paypayLinkUrl = sanitizePayPayLinkUrl(obj.paypayLinkUrl);
  const paypayQrImageUrl = sanitizeSafeQrImagePath(obj.paypayQrImageUrl);
  const paymentGuide =
    typeof obj.paymentGuide === "string"
      ? obj.paymentGuide.trim().slice(0, 1000)
      : "";
  const paymentCollectionTiming: SpecialEventPaymentCollectionTiming =
    obj.paymentCollectionTiming === "after_deadline"
      ? "after_deadline"
      : "immediate";
  const rawStartDate =
    typeof obj.paymentStartDate === "string" ? obj.paymentStartDate.trim() : "";
  const paymentStartDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStartDate)
    ? rawStartDate
    : null;
  const rawDueDate =
    typeof obj.paymentDueDate === "string" ? obj.paymentDueDate.trim() : "";
  const paymentDueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDueDate)
    ? rawDueDate
    : null;

  return {
    allowedMethods: syncedMethods,
    surveyBaseFeeAmount,
    paypayEnabled,
    paypayId,
    paypayDisplayName,
    paypayLinkUrl,
    paypayQrImageUrl,
    paymentGuide,
    paymentCollectionTiming,
    paymentStartDate,
    paymentDueDate,
  };
}

export function formatSpecialEventPaymentPeriodLabel(
  cfg:
    | Pick<SpecialEventPaymentConfig, "paymentStartDate" | "paymentDueDate">
    | null
    | undefined
): string | null {
  if (!cfg) return null;
  const startLabel = formatDateKeyToJaLabel(cfg.paymentStartDate);
  const dueLabel = formatDateKeyToJaLabel(cfg.paymentDueDate);
  if (startLabel && dueLabel) {
    if (cfg.paymentStartDate === cfg.paymentDueDate) {
      return `${dueLabel} まで`;
    }
    return `${startLabel}〜${dueLabel}`;
  }
  if (startLabel) {
    return `${startLabel}〜`;
  }
  if (dueLabel) {
    return `${dueLabel} まで`;
  }
  return null;
}

export type SpecialEventPaymentCollectionPhase =
  | "not_applicable"
  | "unpublished"
  | "waiting_deadline"
  | "open_with_rsvp"
  | "collecting"
  | "ended";

export interface SpecialEventPaymentCollectionEvaluation {
  phase: SpecialEventPaymentCollectionPhase;
  canMemberReportPayment: boolean;
  isPostDeadlineCollection: boolean;
  isWaitingForDeadline: boolean;
  collectionPeriodLabel: string | null;
}

export function resolveSpecialEventPaymentCollectionState(fields: {
  status: SpecialEventStatus;
  publishState?: SpecialEventPublishState;
  mode: SpecialEventMode;
  useFeeCalculation: boolean;
  paymentConfig?: SpecialEventPaymentConfig | null;
}): SpecialEventPaymentCollectionEvaluation {
  const cfg = sanitizeSpecialEventPaymentConfig(fields.paymentConfig);
  const collectionPeriodLabel = formatSpecialEventPaymentPeriodLabel(cfg);

  if (!fields.useFeeCalculation || fields.mode === "date_poll") {
    return {
      phase: "not_applicable",
      canMemberReportPayment: false,
      isPostDeadlineCollection: false,
      isWaitingForDeadline: false,
      collectionPeriodLabel: null,
    };
  }

  if (
    fields.status === "draft" ||
    fields.publishState === "draft" ||
    fields.publishState === "scheduled"
  ) {
    return {
      phase: "unpublished",
      canMemberReportPayment: false,
      isPostDeadlineCollection: false,
      isWaitingForDeadline: false,
      collectionPeriodLabel,
    };
  }

  if (fields.status === "archived") {
    return {
      phase: "ended",
      canMemberReportPayment: false,
      isPostDeadlineCollection: false,
      isWaitingForDeadline: false,
      collectionPeriodLabel,
    };
  }

  if (fields.status === "closed") {
    return {
      phase: "collecting",
      canMemberReportPayment: true,
      isPostDeadlineCollection: true,
      isWaitingForDeadline: false,
      collectionPeriodLabel,
    };
  }

  if (cfg.paymentCollectionTiming === "after_deadline") {
    return {
      phase: "waiting_deadline",
      canMemberReportPayment: false,
      isPostDeadlineCollection: false,
      isWaitingForDeadline: true,
      collectionPeriodLabel,
    };
  }

  return {
    phase: "open_with_rsvp",
    canMemberReportPayment: true,
    isPostDeadlineCollection: false,
    isWaitingForDeadline: false,
    collectionPeriodLabel,
  };
}

export function hasPayPayDestinationConfigured(
  cfg: SpecialEventPaymentConfig | null | undefined
): boolean {
  if (!cfg || !cfg.paypayEnabled) return false;
  return Boolean(cfg.paypayId || cfg.paypayLinkUrl || cfg.paypayQrImageUrl);
}

export function buildPayPayTransferMemoSuggestion(params: {
  eventTitle: string;
  householdLabel: string;
}): string {
  const cleanTitle = params.eventTitle.replace(/\s+/g, " ").trim().slice(0, 18);
  const cleanHousehold = params.householdLabel.replace(/\s+/g, "").trim().slice(0, 18);
  return `${cleanTitle} ${cleanHousehold}`.trim().slice(0, 40);
}

export interface SpecialEventCandidateDate {
  id: string;
  dateStr: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  note: string;
}

export interface SpecialEventQuestion {
  id: string;
  title: string;
  type: SpecialEventQuestionType;
  options: string[];
  /** 単一・複数選択で選択時に加算する集金額（円・キーは選択肢文字列） */
  optionFees?: Record<string, number>;
  /** 単一選択で選んだときに自由記載（テキスト入力）欄を表示する選択肢一覧 */
  freeTextOptions?: string[];
  /** 自由記載欄のプレースホルダー（任意） */
  freeTextPlaceholder?: string;
  /** 自由記載対象の選択肢を選んだときにテキスト入力を必須にするか */
  freeTextRequired?: boolean;
  required: boolean;
  placeholder?: string;
}

export const SURVEY_FREE_TEXT_KEY_SUFFIX = "__text";

export function getSurveyFreeTextAnswerKey(questionId: string): string {
  return `${questionId}${SURVEY_FREE_TEXT_KEY_SUFFIX}`;
}

export function isSurveyFreeTextAnswerKey(key: string): boolean {
  return key.endsWith(SURVEY_FREE_TEXT_KEY_SUFFIX);
}

/**
 * 単一選択の特定選択肢に紐づく自由記載テキストを取得（対象外の選択肢なら空文字を返す）
 */
export function getSurveyFreeTextValueForQuestion(
  q: Pick<SpecialEventQuestion, "id" | "type" | "freeTextOptions">,
  surveyAnswers: SpecialEventSurveyAnswers
): string {
  if (q.type !== "single") return "";
  const freeOpts = q.freeTextOptions;
  if (!Array.isArray(freeOpts) || freeOpts.length === 0) return "";
  const selected = surveyAnswers[q.id];
  if (typeof selected !== "string" || !freeOpts.includes(selected)) return "";
  const rawText = surveyAnswers[getSurveyFreeTextAnswerKey(q.id)];
  return typeof rawText === "string" ? rawText.trim() : "";
}

/**
 * 設問1件に対する回答を表示・LINE共有・CSV出力用に整形する（単一選択＋自由記載は「選択肢（自由記載）」）
 */
export function formatSurveyQuestionAnswerDisplay(
  q: Pick<SpecialEventQuestion, "id" | "type" | "freeTextOptions">,
  surveyAnswers: SpecialEventSurveyAnswers
): string {
  const ans = surveyAnswers[q.id];
  if (!ans) return "";
  if (Array.isArray(ans)) {
    return ans.filter(Boolean).join(" / ");
  }
  const base = ans.trim();
  if (!base) return "";
  const freeText = getSurveyFreeTextValueForQuestion(q, surveyAnswers);
  return freeText ? `${base}（${freeText}）` : base;
}

export interface SpecialEventSurveyPreset {
  id: string;
  chipLabel: string;
  question: Omit<SpecialEventQuestion, "id">;
}

export const SURVEY_QUESTION_PRESETS: readonly SpecialEventSurveyPreset[] = [
  {
    id: "preset_drink",
    chipLabel: "🍺 ドリンク区分",
    question: {
      title: "大人のドリンク区分（飲み放題）",
      type: "single",
      options: [
        "アルコール飲み放題",
        "ソフトドリンク飲み放題",
        "大人2名（アルコール1＋ソフト1）",
        "大人の出席なし",
      ],
      required: true,
    },
  },
  {
    id: "preset_allergy",
    chipLabel: "🍽️ アレルギー・食事配慮",
    question: {
      title: "食物アレルギー・食事の配慮事項（対象者名と内容）",
      type: "text",
      options: [],
      required: false,
      placeholder: "特になければ空欄でOK（例：次郎 エビ・カニ抜き希望）",
    },
  },
  {
    id: "preset_afterparty",
    chipLabel: "🌙 二次会の出欠",
    question: {
      title: "二次会（保護者・指導者向け）の参加希望",
      type: "single",
      options: ["参加する（1名）", "参加する（2名）", "参加しない", "当日相談"],
      required: false,
    },
  },
  {
    id: "preset_helper",
    chipLabel: "🎁 当日係・お手伝い",
    question: {
      title: "当日のお手伝い・係アンケート",
      type: "multiple",
      options: [
        "受付・集金サポート",
        "写真・動画撮影",
        "景品・出し物準備",
        "送迎・配車協力",
        "今回は難しい",
      ],
      required: false,
    },
  },
  {
    id: "preset_transport",
    chipLabel: "🚗 会場への移動手段",
    question: {
      title: "会場への移動手段",
      type: "single",
      options: [
        "徒歩・自転車・公共交通機関",
        "自家用車（駐車場利用希望）",
        "乗り合わせ・送迎を相談したい",
      ],
      required: false,
    },
  },
  {
    id: "preset_yesno",
    chipLabel: "⭕ はい / いいえ",
    question: {
      title: "ご希望・賛否をお選びください",
      type: "single",
      options: ["はい（希望する）", "いいえ（希望しない）", "どちらでもよい"],
      required: true,
    },
  },
  {
    id: "preset_size",
    chipLabel: "👕 ウェア・サイズ調査",
    question: {
      title: "ご希望サイズ",
      type: "single",
      options: ["130", "140", "150", "160", "S", "M", "L", "LL"],
      required: true,
    },
  },
  {
    id: "preset_free_opinion",
    chipLabel: "📝 ご意見・ご要望",
    question: {
      title: "ご意見・ご要望・自由記述（任意）",
      type: "text",
      options: [],
      required: false,
      placeholder: "気になる点やご要望があれば自由にご記入ください",
    },
  },
] as const;

export interface SpecialEventQuickTemplate {
  id: string;
  label: string;
  description: string;
  titlePlaceholder: string;
  category: SpecialEventCategory;
  mode: SpecialEventMode;
  responseUnit?: SpecialEventResponseUnit;
  startTime: string;
  endTime: string;
  includeStaff: boolean;
  includePlayers?: boolean;
  allowCompanions: boolean;
  useFeeCalculation: boolean;
  feeTiers: SpecialEventFeeTier[];
  paymentConfig?: Partial<SpecialEventPaymentConfig>;
  questions: SpecialEventQuestion[];
}

export const SPECIAL_EVENT_TEMPLATES: readonly SpecialEventQuickTemplate[] = [
  {
    id: "party_yearend",
    label: "🍻 忘年会・納会セット",
    description: "家族・兄弟の区分別会費＋ドリンク・二次会アンケート付き",
    titlePlaceholder: "2026年 チーム忘年会・納会",
    category: "party",
    mode: "rsvp",
    startTime: "18:00",
    endTime: "20:30",
    includeStaff: true,
    allowCompanions: true,
    useFeeCalculation: true,
    feeTiers: DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t })),
    questions: [
      {
        id: "q_drink",
        ...SURVEY_QUESTION_PRESETS[0].question,
      },
      {
        id: "q_afterparty",
        ...SURVEY_QUESTION_PRESETS[2].question,
      },
      {
        id: "q_allergy",
        ...SURVEY_QUESTION_PRESETS[1].question,
      },
    ],
  },
  {
    id: "ceremony_grad",
    label: "🌸 卒団式・謝恩会セット",
    description: "式典・会食の家族人数確認＋アレルギー・係アンケート付き",
    titlePlaceholder: "卒団式・謝恩会のご案内",
    category: "ceremony",
    mode: "rsvp",
    startTime: "11:30",
    endTime: "14:30",
    includeStaff: true,
    allowCompanions: true,
    useFeeCalculation: true,
    feeTiers: [
      {
        id: "adult",
        label: "大人（保護者・指導者）",
        amount: 3500,
        targetKind: "adult",
        enabled: true,
      },
      {
        id: "player",
        label: "選手（部員本人）",
        amount: 1500,
        targetKind: "player",
        enabled: true,
      },
      {
        id: "elementary",
        label: "兄弟・家族（小中高生）",
        amount: 1500,
        targetKind: "companion",
        enabled: true,
      },
      {
        id: "preschool_meal",
        label: "未就学児（お子様ランチあり）",
        amount: 800,
        targetKind: "companion",
        enabled: true,
      },
      {
        id: "infant_free",
        label: "乳幼児（席のみ・食事なし）",
        amount: 0,
        targetKind: "companion",
        enabled: true,
      },
    ],
    questions: [
      {
        id: "q_allergy",
        ...SURVEY_QUESTION_PRESETS[1].question,
      },
      {
        id: "q_helper",
        ...SURVEY_QUESTION_PRESETS[3].question,
      },
    ],
  },
  {
    id: "recreation_bbq",
    label: "🍖 親子BBQ・レクセット",
    description: "兄弟・幼児も含めた参加人数集計＋移動・備品協力アンケート",
    titlePlaceholder: "親子BBQ・レクリエーション大会",
    category: "recreation",
    mode: "rsvp",
    startTime: "11:00",
    endTime: "15:00",
    includeStaff: true,
    allowCompanions: true,
    useFeeCalculation: true,
    feeTiers: [
      {
        id: "adult",
        label: "大人（保護者・指導者）",
        amount: 2500,
        targetKind: "adult",
        enabled: true,
      },
      {
        id: "player",
        label: "選手（部員本人）",
        amount: 1000,
        targetKind: "player",
        enabled: true,
      },
      {
        id: "elementary",
        label: "兄弟・家族（小中高生）",
        amount: 1000,
        targetKind: "companion",
        enabled: true,
      },
      {
        id: "preschool_meal",
        label: "幼児（食材あり）",
        amount: 500,
        targetKind: "companion",
        enabled: true,
      },
      {
        id: "infant_free",
        label: "乳幼児（無料）",
        amount: 0,
        targetKind: "companion",
        enabled: true,
      },
    ],
    questions: [
      {
        id: "q_transport",
        ...SURVEY_QUESTION_PRESETS[4].question,
      },
      {
        id: "q_bbq_gear",
        title: "持参協力できるアウトドア用品（任意）",
        type: "multiple",
        options: [
          "タープ・テント",
          "大型クーラーボックス",
          "折りたたみテーブル・イス",
          "特になし",
        ],
        required: false,
      },
    ],
  },
  {
    id: "date_poll_party",
    label: "🗳️ 開催日調整アンケート",
    description: "候補日の◯△×を集計し、決定後に1タップで本出欠へ切替可能",
    titlePlaceholder: "忘年会 開催日アンケート",
    category: "party",
    mode: "date_poll",
    startTime: "18:00",
    endTime: "20:30",
    includeStaff: true,
    allowCompanions: true,
    useFeeCalculation: true,
    feeTiers: DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t })),
    questions: [
      {
        id: "q_pref",
        title: "ご希望の時間帯・お店ジャンル・ご要望（任意）",
        type: "text",
        options: [],
        required: false,
        placeholder: "例：駅周辺だと助かります、座敷希望 など",
      },
    ],
  },
  {
    id: "simple_survey_household",
    label: "📋 かんたんアンケート（世帯）",
    description: "出欠・会費なしの単純アンケート（複数設問・くくり対応）",
    titlePlaceholder: "チーム運営アンケート",
    category: "survey",
    mode: "survey",
    responseUnit: "household",
    startTime: "",
    endTime: "",
    includeStaff: true,
    allowCompanions: false,
    useFeeCalculation: false,
    feeTiers: [],
    questions: [
      {
        id: "q_yesno",
        ...SURVEY_QUESTION_PRESETS[5].question,
      },
      {
        id: "q_opinion",
        ...SURVEY_QUESTION_PRESETS[7].question,
      },
    ],
  },
  {
    id: "simple_survey_individual",
    label: "👤 個人・選手別アンケート",
    description: "選手・保護者1人ずつ回答（サイズ調査・希望確認など）",
    titlePlaceholder: "ウェア・ユニフォームサイズ調査",
    category: "survey",
    mode: "survey",
    responseUnit: "individual",
    startTime: "",
    endTime: "",
    includeStaff: false,
    allowCompanions: false,
    useFeeCalculation: false,
    feeTiers: [],
    questions: [
      {
        id: "q_size",
        ...SURVEY_QUESTION_PRESETS[6].question,
      },
      {
        id: "q_opinion",
        ...SURVEY_QUESTION_PRESETS[7].question,
      },
    ],
  },
  {
    id: "survey_goods_paypay",
    label: "🧢 用品・グッズ注文（集金・PayPay対応）",
    description: "選んだ品目・サイズに応じた自動金額計算＋PayPay送金案内付き",
    titlePlaceholder: "チームTシャツ・帽子 申込アンケート",
    category: "survey",
    mode: "survey",
    responseUnit: "player",
    startTime: "",
    endTime: "",
    includeStaff: false,
    includePlayers: true,
    allowCompanions: false,
    useFeeCalculation: true,
    feeTiers: [],
    paymentConfig: {
      paypayEnabled: true,
      allowedMethods: ["paypay", "cash"],
      surveyBaseFeeAmount: 0,
      paymentGuide:
        "注文確定後、表示された金額をPayPay送金または現金にてお支払いいただき「支払済を申告」をタップしてください。",
    },
    questions: [
      {
        id: "q_tshirt_order",
        title: "チームTシャツのご希望サイズ（1枚 2,500円）",
        type: "single",
        options: ["140", "150", "160", "S", "M", "L", "購入しない"],
        optionFees: {
          "140": 2500,
          "150": 2500,
          "160": 2500,
          S: 2500,
          M: 2500,
          L: 2500,
        },
        required: true,
      },
      {
        id: "q_opinion",
        ...SURVEY_QUESTION_PRESETS[7].question,
      },
    ],
  },
] as const;

export interface SpecialEventMemberAttendance {
  entityType: "player" | "member" | "self";
  entityId: string;
  name: string;
  roleGroup: "player" | "mother" | "father" | "staff";
  status: SpecialEventAttendanceStatus;
  feeTierId: string;
  note?: string;
}

export interface SpecialEventCompanion {
  id: string;
  name: string;
  relationLabel: string;
  feeTierId: string;
  dietaryNote?: string;
}

export interface SpecialEventDateVote {
  candidateId: string;
  vote: SpecialEventDateVoteMark;
  headcountHint?: number;
}

export type SpecialEventSurveyAnswers = Record<string, string | string[]>;

export interface HouseholdRosterMember {
  entityType: "player" | "member" | "self";
  entityId: string;
  name: string;
  uniformNumber?: string;
  roleGroup: "player" | "mother" | "father" | "staff";
  defaultFeeTierId: "player" | "adult";
  isOnLeave?: boolean;
}

export interface TeamHouseholdUnit {
  householdKey: string;
  householdLabel: string;
  sortKana?: string;
  sortCategory: "family" | "staff";
  isAllOnLeave: boolean;
  members: HouseholdRosterMember[];
}

export interface HouseholdResponseView {
  responseId: string | null;
  householdKey: string;
  householdLabel: string;
  sortKana?: string;
  sortCategory: "family" | "staff";
  isAllOnLeave: boolean;
  hasResponded: boolean;
  overallState: "attending" | "absent" | "pending";
  memberEntries: SpecialEventMemberAttendance[];
  companions: SpecialEventCompanion[];
  dateVotes: SpecialEventDateVote[];
  surveyAnswers: SpecialEventSurveyAnswers;
  comment: string;
  feePaid: boolean;
  paymentStatus: SpecialEventPaymentStatus;
  paymentMethod: SpecialEventPaymentMethod | null;
  payerNote: string;
  paymentReportedAtIso: string | null;
  paymentReportedByName: string | null;
  paymentConfirmedAtIso: string | null;
  paymentConfirmedByName: string | null;
  presentMemberCount: number;
  companionCount: number;
  totalHeadcount: number;
  totalFeeAmount: number;
  tierBreakdown: Array<{
    tierId: string;
    label: string;
    unitAmount: number;
    count: number;
    subtotal: number;
  }>;
  updatedByName: string | null;
  updatedAtIso: string | null;
}

export interface CandidateDateVoteSummary {
  id: string;
  dateStr: string;
  dateLabel: string;
  startTime: string;
  endTime: string;
  note: string;
  okCount: number;
  maybeCount: number;
  ngCount: number;
  estimatedHeadcount: number;
  okHouseholdLabels: string[];
  maybeHouseholdLabels: string[];
  isTopCandidate: boolean;
}

export interface SurveyQuestionAnswerSummary {
  questionId: string;
  title: string;
  type: SpecialEventQuestionType;
  required: boolean;
  optionCounts: Array<{
    option: string;
    count: number;
    householdLabels: string[];
  }>;
  textAnswers: Array<{
    householdLabel: string;
    text: string;
    option?: string;
  }>;
}

export interface SpecialEventTierTotalItem {
  tierId: string;
  label: string;
  unitAmount: number;
  memberCount: number;
  companionCount: number;
  totalCount: number;
  subtotalAmount: number;
}

export interface SpecialEventDietaryNoteItem {
  householdLabel: string;
  personLabel: string;
  note: string;
}

export interface SpecialEventAggregateSummary {
  totalHouseholdCount: number;
  activeTargetHouseholdCount: number;
  respondedHouseholdCount: number;
  attendingHouseholdCount: number;
  absentHouseholdCount: number;
  unansweredHouseholdCount: number;
  presentMemberCount: number;
  companionCount: number;
  totalHeadcount: number;
  expectedFeeTotal: number;
  paidFeeTotal: number;
  paidHouseholdCount: number;
  unpaidAttendingHouseholdCount: number;
  reportedFeeTotal: number;
  reportedHouseholdCount: number;
  paypayReportedOrPaidCount: number;
  paypayConfirmedTotal: number;
  cashConfirmedTotal: number;
  otherConfirmedTotal: number;
  tierTotals: SpecialEventTierTotalItem[];
  candidateSummaries: CandidateDateVoteSummary[];
  questionSummaries: SurveyQuestionAnswerSummary[];
  dietaryNotes: SpecialEventDietaryNoteItem[];
}

export interface SpecialEventDetailItem {
  id: string;
  teamId: string;
  title: string;
  groupTitle: string | null;
  category: SpecialEventCategory;
  mode: SpecialEventMode;
  responseUnit: SpecialEventResponseUnit;
  status: SpecialEventStatus;
  publishDate: string | null;
  publishDateLabel: string | null;
  publishState: SpecialEventPublishState;
  eventDate: string | null;
  eventDateLabel: string | null;
  startTime: string | null;
  endTime: string | null;
  timeRangeLabel: string;
  location: string;
  locationUrl: string;
  venueSiteUrl: string;
  embedMapUrl?: string;
  interimDeadlineDate: string | null;
  interimDeadlineDateLabel: string | null;
  deadlineDate: string | null;
  deadlineDateLabel: string | null;
  description: string;
  importantNotice: string;
  includeStaff: boolean;
  includePlayers?: boolean;
  allowCompanions: boolean;
  useFeeCalculation: boolean;
  feeTiers: SpecialEventFeeTier[];
  paymentConfig?: SpecialEventPaymentConfig;
  candidateDates: SpecialEventCandidateDate[];
  questions: SpecialEventQuestion[];
  resultsVisibility: SpecialEventResultsVisibility;
  resultViewerMemberIds: string[];
  resultViewerNames: string[];
  resultViewerCount: number;
  /** ログインユーザーが結果・集計・まとめを参照可能か */
  canViewResults: boolean;
  /** ログインユーザーがこのイベントの編集・締切・代理回答・削除を行えるか */
  canManageThisEvent: boolean;
  createdByUserId: string | null;
  createdByName: string | null;
  canDelete: boolean;
  isMyHouseholdTarget: boolean;
  myHouseholdResponse: HouseholdResponseView | null;
  /** 個人/選手単位アンケートで、ログイン保護者が代理回答できる自世帯対象キー一覧 */
  myEditableHouseholdKeys: string[];
  /** 自世帯の対象枠のうち回答済の件数 */
  myRespondedCount: number;
  /** 自世帯の対象枠の総数 */
  myEditableCount: number;
  households: HouseholdResponseView[];
  summary: SpecialEventAggregateSummary;
}

/**
 * 結果・集計・まとめの参照権限がないユーザー向けに、
 * 他メンバーの回答内容・集計値・氏名・閲覧者IDリストをAPIペイロードから完全に除去する。
 */
export function redactSpecialEventForNonViewer(
  item: SpecialEventDetailItem
): SpecialEventDetailItem {
  const editableKeySet = new Set(item.myEditableHouseholdKeys);
  if (item.myHouseholdResponse?.householdKey) {
    editableKeySet.add(item.myHouseholdResponse.householdKey);
  }
  const ownHouseholdsOnly = item.households.filter((h) =>
    editableKeySet.has(h.householdKey)
  );

  return {
    ...item,
    resultViewerMemberIds: [],
    resultViewerNames: [],
    canViewResults: false,
    canManageThisEvent: false,
    canDelete: false,
    households: ownHouseholdsOnly,
    summary: {
      totalHouseholdCount: 0,
      activeTargetHouseholdCount: 0,
      respondedHouseholdCount: 0,
      attendingHouseholdCount: 0,
      absentHouseholdCount: 0,
      unansweredHouseholdCount: 0,
      presentMemberCount: 0,
      companionCount: 0,
      totalHeadcount: 0,
      expectedFeeTotal: 0,
      paidFeeTotal: 0,
      paidHouseholdCount: 0,
      unpaidAttendingHouseholdCount: 0,
      reportedFeeTotal: 0,
      reportedHouseholdCount: 0,
      paypayReportedOrPaidCount: 0,
      paypayConfirmedTotal: 0,
      cashConfirmedTotal: 0,
      otherConfirmedTotal: 0,
      tierTotals: [],
      candidateSummaries: item.summary.candidateSummaries.map((cs) => ({
        ...cs,
        okCount: 0,
        maybeCount: 0,
        ngCount: 0,
        estimatedHeadcount: 0,
        okHouseholdLabels: [],
        maybeHouseholdLabels: [],
        isTopCandidate: false,
      })),
      questionSummaries: item.summary.questionSummaries.map((qs) => ({
        ...qs,
        optionCounts: qs.optionCounts.map((oc) => ({
          option: oc.option,
          count: 0,
          householdLabels: [],
        })),
        textAnswers: [],
      })),
      dietaryNotes: [],
    },
  };
}

export interface HubSpecialEventSummary {
  id: string;
  title: string;
  groupTitle?: string | null;
  category: SpecialEventCategory;
  mode: SpecialEventMode;
  responseUnit?: SpecialEventResponseUnit;
  resultsVisibility?: SpecialEventResultsVisibility;
  canViewResults?: boolean;
  status: SpecialEventStatus;
  publishDate?: string | null;
  publishDateLabel?: string | null;
  publishState?: SpecialEventPublishState;
  eventDate: string | null;
  eventDateLabel: string | null;
  timeRangeLabel: string;
  location: string;
  interimDeadlineDate?: string | null;
  interimDeadlineDateLabel?: string | null;
  deadlineDate: string | null;
  deadlineDateLabel: string | null;
  importantNotice: string;
  includeStaff?: boolean;
  includePlayers?: boolean;
  isMyHouseholdTarget?: boolean;
  questionCount?: number;
  totalHeadcount: number;
  presentMemberCount?: number;
  companionCount?: number;
  attendingHouseholdCount?: number;
  absentHouseholdCount?: number;
  unansweredHouseholdCount?: number;
  respondedHouseholdCount: number;
  activeTargetHouseholdCount: number;
  tierTotals?: Array<{
    tierId: string;
    label: string;
    totalCount: number;
  }>;
  topCandidateSummary?: {
    dateLabel: string;
    okCount: number;
    maybeCount: number;
    ngCount: number;
    estimatedHeadcount: number;
  } | null;
  myResponded: boolean;
  myRespondedCount?: number;
  myEditableCount?: number;
  myOverallState: "attending" | "absent" | "pending";
  myHeadcount: number;
  myFeeAmount: number;
  useFeeCalculation: boolean;
  paypayEnabled?: boolean;
  myPaymentStatus?: SpecialEventPaymentStatus;
  paymentCollectionTiming?: SpecialEventPaymentCollectionTiming;
  paymentStartDate?: string | null;
  paymentDueDate?: string | null;
  paymentPeriodLabel?: string | null;
  isPaymentCollectionOpen?: boolean;
}

export type SpecialEventDisplayBlock =
  | {
      kind: "single";
      event: SpecialEventDetailItem;
    }
  | {
      kind: "group";
      groupTitle: string;
      events: SpecialEventDetailItem[];
      openCount: number;
      unansweredByMeCount: number;
    };

/**
 * 同じ `groupTitle`（くくり／グループ名）を持つ行事・アンケートを1つのくくりブロックに束ねる。
 * `groupTitle` が未設定のアイテムは単体ブロックとして元の並び順を維持する。
 */
export function groupSpecialEventsForDisplay(
  events: readonly SpecialEventDetailItem[]
): SpecialEventDisplayBlock[] {
  const blocks: SpecialEventDisplayBlock[] = [];
  const groupIndexByTitle = new Map<string, number>();

  for (const ev of events) {
    const cleanGroup = normalizeSpecialEventGroupTitle(ev.groupTitle);
    if (!cleanGroup) {
      blocks.push({ kind: "single", event: ev });
      continue;
    }

    const existingIdx = groupIndexByTitle.get(cleanGroup);
    const isActivelyOpen =
      ev.status === "open" && ev.publishState === "published";
    const isUnansweredByMe =
      isActivelyOpen &&
      ev.isMyHouseholdTarget &&
      (ev.myEditableCount > 0
        ? ev.myRespondedCount < ev.myEditableCount
        : !ev.myHouseholdResponse?.hasResponded);

    if (existingIdx !== undefined) {
      const grp = blocks[existingIdx];
      if (grp && grp.kind === "group") {
        grp.events.push(ev);
        if (isActivelyOpen) grp.openCount += 1;
        if (isUnansweredByMe) grp.unansweredByMeCount += 1;
      }
    } else {
      groupIndexByTitle.set(cleanGroup, blocks.length);
      blocks.push({
        kind: "group",
        groupTitle: cleanGroup,
        events: [ev],
        openCount: isActivelyOpen ? 1 : 0,
        unansweredByMeCount: isUnansweredByMe ? 1 : 0,
      });
    }
  }

  return blocks;
}

const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"] as const;

export function formatDateKeyToJaLabel(
  dateStr: string | null | undefined
): string | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return null;
  const [yStr, mStr, dStr] = dateStr.trim().split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;
  const w = WEEKDAY_JA[dt.getUTCDay()] || "";
  return `${m}/${d}(${w})`;
}

export interface SpecialEventDeadlineFields {
  interimDeadlineDate?: string | null;
  interimDeadlineDateLabel?: string | null;
  deadlineDate?: string | null;
  deadlineDateLabel?: string | null;
}

/**
 * ホーム・カレンダー等のコンパクト行向けに2段階回答期限（中間・最終）を整形
 */
export function formatSpecialEventCompactDeadline(
  fields: SpecialEventDeadlineFields
): string | null {
  const interim =
    fields.interimDeadlineDateLabel ||
    formatDateKeyToJaLabel(fields.interimDeadlineDate) ||
    fields.interimDeadlineDate ||
    null;
  const final =
    fields.deadlineDateLabel ||
    formatDateKeyToJaLabel(fields.deadlineDate) ||
    fields.deadlineDate ||
    null;

  if (interim && final) {
    if (interim === final) return `最終〆${final}`;
    return `中間〆${interim}・最終〆${final}`;
  }
  if (interim) return `中間〆${interim}`;
  if (final) return `最終〆${final}`;
  return null;
}

/**
 * トップニュースティッカー向けに現在有効な回答期限サフィックスを生成
 */
export function formatSpecialEventTickerDeadlineSuffix(
  fields: SpecialEventDeadlineFields,
  todayKey?: string
): string {
  const interim =
    fields.interimDeadlineDateLabel ||
    formatDateKeyToJaLabel(fields.interimDeadlineDate) ||
    fields.interimDeadlineDate ||
    null;
  const final =
    fields.deadlineDateLabel ||
    formatDateKeyToJaLabel(fields.deadlineDate) ||
    fields.deadlineDate ||
    null;

  if (interim && final) {
    if (
      todayKey &&
      fields.interimDeadlineDate &&
      todayKey > fields.interimDeadlineDate
    ) {
      return `（最終〆${final}）`;
    }
    return `（中間〆${interim}・最終〆${final}）`;
  }
  if (interim) return `（中間〆${interim}）`;
  if (final) return `（最終〆${final}）`;
  return "";
}

/**
 * トップページの2段ミニカレンダーブロック用ラベル（上段：月/種別、下段：日(曜)/問数等）を生成。
 * 横幅が狭いバッジでも文字切れを起こさないよう2段に分離する。
 */
export function formatSpecialEventMiniCalendarLabels(sp: {
  mode: SpecialEventMode;
  status: SpecialEventStatus;
  eventDate?: string | null;
  eventDateLabel?: string | null;
  questionCount?: number;
  responseUnit?: SpecialEventResponseUnit;
}): { top: string; bottom: string } {
  if (sp.mode === "survey") {
    const unitMeta = getSpecialEventResponseUnitMeta(sp.responseUnit);
    return {
      top: "調査",
      bottom: sp.questionCount ? `全${sp.questionCount}問` : unitMeta.shortLabel,
    };
  }
  if (sp.mode === "date_poll") {
    return {
      top: "日程",
      bottom: sp.status !== "open" ? "締切済" : "調整中",
    };
  }

  const rawDate = (sp.eventDate || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    const [yStr, mStr, dStr] = rawDate.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (!Number.isNaN(dt.getTime())) {
      const w = WEEKDAY_JA[dt.getUTCDay()] || "";
      return {
        top: `${m}月`,
        bottom: w ? `${d}(${w})` : `${d}日`,
      };
    }
  }

  const label = (sp.eventDateLabel || "").trim();
  const matched = label.match(/^(\d{1,2})\/(\d{1,2})(.*)$/);
  if (matched) {
    const m = Number(matched[1]);
    const d = Number(matched[2]);
    const rest = (matched[3] || "").trim();
    return {
      top: `${m}月`,
      bottom: rest ? `${d}${rest}` : `${d}日`,
    };
  }

  return {
    top: "日程",
    bottom: "未定",
  };
}

/**
 * 未回答行のコンパクト表示向けに、次に到来する回答期限を1件だけ返す。
 */
export function formatSpecialEventNextDeadlineLabel(
  fields: SpecialEventDeadlineFields,
  todayKey?: string
): string | null {
  const interim =
    fields.interimDeadlineDateLabel ||
    formatDateKeyToJaLabel(fields.interimDeadlineDate) ||
    fields.interimDeadlineDate ||
    null;
  const final =
    fields.deadlineDateLabel ||
    formatDateKeyToJaLabel(fields.deadlineDate) ||
    fields.deadlineDate ||
    null;

  if (interim && final) {
    if (interim === final) return final;
    if (
      todayKey &&
      fields.interimDeadlineDate &&
      todayKey > fields.interimDeadlineDate
    ) {
      return final;
    }
    return `${interim}（中間〆）`;
  }
  if (interim) return `${interim}（中間〆）`;
  if (final) return final;
  return null;
}

export function resolveSpecialEventSortDateKey(fields: {
  eventDate?: string | null;
  interimDeadlineDate?: string | null;
  deadlineDate?: string | null;
}): string {
  return (
    fields.eventDate ||
    fields.interimDeadlineDate ||
    fields.deadlineDate ||
    "9999-12-31"
  );
}

export function buildSpecialEventTimeRangeLabel(
  startTime?: string | null,
  endTime?: string | null
): string {
  const st = (startTime || "").trim();
  const et = (endTime || "").trim();
  if (st && et) return `${st}〜${et}`;
  if (st) return `${st}〜`;
  if (et) return `〜${et}`;
  return "時間未定";
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      return fallback;
    }
  }
  if (typeof raw === "object") {
    return raw as T;
  }
  return fallback;
}

export function normalizeSpecialEventFeeTiers(
  raw: unknown
): SpecialEventFeeTier[] {
  const parsed = safeParseJson<unknown[]>(raw, []);
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t }));
  }

  const out: SpecialEventFeeTier[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < parsed.length && out.length < 12; i++) {
    const item = parsed[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawId =
      typeof rec.id === "string" && rec.id.trim()
        ? rec.id.trim().slice(0, 40)
        : `tier_${i + 1}`;
    if (seen.has(rawId)) continue;
    seen.add(rawId);

    const label =
      typeof rec.label === "string" && rec.label.trim()
        ? rec.label.trim().slice(0, 48)
        : `区分${i + 1}`;
    const rawAmount = Number(rec.amount);
    const amount = Number.isFinite(rawAmount)
      ? Math.max(0, Math.min(500_000, Math.round(rawAmount)))
      : 0;
    const rawKind = rec.targetKind;
    const targetKind: SpecialEventFeeTier["targetKind"] =
      rawKind === "adult" ||
      rawKind === "player" ||
      rawKind === "companion" ||
      rawKind === "any"
        ? rawKind
        : "any";
    const enabled = rec.enabled !== false;

    out.push({ id: rawId, label, amount, targetKind, enabled });
  }

  if (out.length === 0) {
    return DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t }));
  }
  return out;
}

export function normalizeCandidateDates(
  raw: unknown
): SpecialEventCandidateDate[] {
  const parsed = safeParseJson<unknown[]>(raw, []);
  if (!Array.isArray(parsed)) return [];

  const out: SpecialEventCandidateDate[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < parsed.length && out.length < 15; i++) {
    const item = parsed[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const dateStr =
      typeof rec.dateStr === "string" ? rec.dateStr.trim() : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;

    const id =
      typeof rec.id === "string" && rec.id.trim()
        ? rec.id.trim().slice(0, 40)
        : `cand_${dateStr}_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const startTime =
      typeof rec.startTime === "string" && /^\d{1,2}:\d{2}$/.test(rec.startTime.trim())
        ? rec.startTime.trim().padStart(5, "0")
        : "";
    const endTime =
      typeof rec.endTime === "string" && /^\d{1,2}:\d{2}$/.test(rec.endTime.trim())
        ? rec.endTime.trim().padStart(5, "0")
        : "";
    const note =
      typeof rec.note === "string" ? rec.note.trim().slice(0, 80) : "";

    out.push({ id, dateStr, startTime, endTime, note });
  }

  out.sort((a, b) => {
    if (a.dateStr !== b.dateStr) return a.dateStr.localeCompare(b.dateStr);
    return a.startTime.localeCompare(b.startTime);
  });
  return out;
}

export function normalizeSurveyQuestions(
  raw: unknown
): SpecialEventQuestion[] {
  const parsed = safeParseJson<unknown[]>(raw, []);
  if (!Array.isArray(parsed)) return [];

  const out: SpecialEventQuestion[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < parsed.length && out.length < 15; i++) {
    const item = parsed[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const title =
      typeof rec.title === "string" ? rec.title.trim().slice(0, 120) : "";
    if (!title) continue;

    const id =
      typeof rec.id === "string" && rec.id.trim()
        ? rec.id.trim().slice(0, 40)
        : `q_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const type: SpecialEventQuestionType =
      rec.type === "multiple" || rec.type === "text" ? rec.type : "single";

    const rawOptions = Array.isArray(rec.options) ? rec.options : [];
    const options: string[] = [];
    for (const opt of rawOptions) {
      if (typeof opt === "string") {
        const cleanOpt = opt.trim().slice(0, 80);
        if (cleanOpt && !options.includes(cleanOpt) && options.length < 15) {
          options.push(cleanOpt);
        }
      }
    }

    if ((type === "single" || type === "multiple") && options.length === 0) {
      continue;
    }

    const placeholder =
      typeof rec.placeholder === "string" && rec.placeholder.trim()
        ? rec.placeholder.trim().slice(0, 100)
        : undefined;

    const freeTextOptions: string[] = [];
    if (type === "single" && Array.isArray(rec.freeTextOptions)) {
      for (const opt of rec.freeTextOptions) {
        if (typeof opt !== "string") continue;
        const cleanOpt = opt.trim().slice(0, 80);
        if (
          cleanOpt &&
          options.includes(cleanOpt) &&
          !freeTextOptions.includes(cleanOpt)
        ) {
          freeTextOptions.push(cleanOpt);
        }
      }
    }
    const freeTextPlaceholder =
      freeTextOptions.length > 0 &&
      typeof rec.freeTextPlaceholder === "string" &&
      rec.freeTextPlaceholder.trim()
        ? rec.freeTextPlaceholder.trim().slice(0, 100)
        : undefined;
    const freeTextRequired =
      freeTextOptions.length > 0 ? Boolean(rec.freeTextRequired) : undefined;

    const optionFees: Record<string, number> = {};
    if (
      (type === "single" || type === "multiple") &&
      rec.optionFees &&
      typeof rec.optionFees === "object" &&
      !Array.isArray(rec.optionFees)
    ) {
      for (const [k, rawAmt] of Object.entries(
        rec.optionFees as Record<string, unknown>
      )) {
        const cleanKey = k.trim().slice(0, 80);
        if (!cleanKey || !options.includes(cleanKey)) continue;
        const num = Number(rawAmt);
        if (!Number.isFinite(num)) continue;
        const rounded = Math.round(num);
        if (rounded >= 1 && rounded <= 1_000_000) {
          optionFees[cleanKey] = rounded;
        }
      }
    }

    out.push({
      id,
      title,
      type,
      options: type === "text" ? [] : options,
      ...(Object.keys(optionFees).length > 0 ? { optionFees } : {}),
      ...(freeTextOptions.length > 0 ? { freeTextOptions } : {}),
      ...(freeTextPlaceholder ? { freeTextPlaceholder } : {}),
      ...(freeTextRequired ? { freeTextRequired } : {}),
      required: Boolean(rec.required),
      placeholder,
    });
  }

  return out;
}

export function normalizeMemberAttendanceEntries(
  raw: unknown
): SpecialEventMemberAttendance[] {
  const parsed = safeParseJson<unknown[]>(raw, []);
  if (!Array.isArray(parsed)) return [];

  const out: SpecialEventMemberAttendance[] = [];
  const seen = new Set<string>();

  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const entityId =
      typeof rec.entityId === "string" ? rec.entityId.trim() : "";
    if (!entityId) continue;
    const entityType: SpecialEventMemberAttendance["entityType"] =
      rec.entityType === "player" || rec.entityType === "self"
        ? rec.entityType
        : "member";
    const dedupKey = `${entityType}:${entityId}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const name =
      typeof rec.name === "string" && rec.name.trim()
        ? rec.name.trim().slice(0, 60)
        : "メンバー";
    const roleGroup: SpecialEventMemberAttendance["roleGroup"] =
      rec.roleGroup === "player" ||
      rec.roleGroup === "mother" ||
      rec.roleGroup === "father" ||
      rec.roleGroup === "staff"
        ? rec.roleGroup
        : entityType === "player"
        ? "player"
        : "staff";
    const status: SpecialEventAttendanceStatus =
      rec.status === "present" || rec.status === "absent"
        ? rec.status
        : "pending";
    const defaultTier = entityType === "player" ? "player" : "adult";
    const feeTierId =
      typeof rec.feeTierId === "string" && rec.feeTierId.trim()
        ? rec.feeTierId.trim().slice(0, 40)
        : defaultTier;
    const note =
      typeof rec.note === "string" && rec.note.trim()
        ? rec.note.trim().slice(0, 120)
        : undefined;

    out.push({
      entityType,
      entityId,
      name,
      roleGroup,
      status,
      feeTierId,
      note,
    });
  }

  return out;
}

export function normalizeCompanionsList(
  raw: unknown
): SpecialEventCompanion[] {
  const parsed = safeParseJson<unknown[]>(raw, []);
  if (!Array.isArray(parsed)) return [];

  const out: SpecialEventCompanion[] = [];
  for (let i = 0; i < parsed.length && out.length < 15; i++) {
    const item = parsed[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id =
      typeof rec.id === "string" && rec.id.trim()
        ? rec.id.trim().slice(0, 40)
        : `comp_${i + 1}`;
    const name =
      typeof rec.name === "string" ? rec.name.trim().slice(0, 40) : "";
    const relationLabel =
      typeof rec.relationLabel === "string" && rec.relationLabel.trim()
        ? rec.relationLabel.trim().slice(0, 20)
        : "ご家族";
    const feeTierId =
      typeof rec.feeTierId === "string" && rec.feeTierId.trim()
        ? rec.feeTierId.trim().slice(0, 40)
        : "elementary";
    const dietaryNote =
      typeof rec.dietaryNote === "string" && rec.dietaryNote.trim()
        ? rec.dietaryNote.trim().slice(0, 120)
        : undefined;

    out.push({ id, name, relationLabel, feeTierId, dietaryNote });
  }

  return out;
}

export function normalizeDateVotesList(
  raw: unknown
): SpecialEventDateVote[] {
  const parsed = safeParseJson<unknown[]>(raw, []);
  if (!Array.isArray(parsed)) return [];

  const out: SpecialEventDateVote[] = [];
  const seen = new Set<string>();

  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const candidateId =
      typeof rec.candidateId === "string" ? rec.candidateId.trim() : "";
    if (!candidateId || seen.has(candidateId)) continue;
    seen.add(candidateId);

    const vote: SpecialEventDateVoteMark =
      rec.vote === "ok" || rec.vote === "maybe" || rec.vote === "ng"
        ? rec.vote
        : "ng";
    const rawHint = Number(rec.headcountHint);
    const headcountHint =
      Number.isFinite(rawHint) && rawHint > 0
        ? Math.min(20, Math.round(rawHint))
        : undefined;

    out.push({ candidateId, vote, headcountHint });
  }

  return out;
}

export function normalizeSurveyAnswersMap(
  raw: unknown
): SpecialEventSurveyAnswers {
  const parsed = safeParseJson<Record<string, unknown>>(raw, {});
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  const out: SpecialEventSurveyAnswers = {};
  for (const [qId, val] of Object.entries(parsed)) {
    const cleanKey = qId.trim().slice(0, 64);
    if (!cleanKey) continue;
    if (typeof val === "string") {
      const trimmed = val.trim().slice(0, 400);
      if (trimmed) out[cleanKey] = trimmed;
    } else if (Array.isArray(val)) {
      const arr = val
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim().slice(0, 120))
        .filter(Boolean)
        .slice(0, 15);
      if (arr.length > 0) out[cleanKey] = arr;
    }
  }
  return out;
}

export interface SpecialEventPlayerInput extends RosterPlayerRow {
  uniformNumber?: string | null;
  nameKana?: string | null;
}

export interface SpecialEventMemberInput extends RosterTeamMemberRow {
  nameKana?: string | null;
}

function normalizeNameCompact(raw: string | null | undefined): string {
  return (raw || "").replace(/[\s　]+/g, "").trim();
}

/**
 * 全角・半角カタカナをひらがなに統一し、空白や記号を除去したソート用よみがなを返す
 */
export function normalizeKanaToHiragana(raw: string | null | undefined): string {
  if (!raw) return "";
  const nfkc = raw.normalize("NFKC").trim();
  if (!nfkc) return "";
  let out = "";
  for (let i = 0; i < nfkc.length; i++) {
    const code = nfkc.charCodeAt(i);
    // カタカナ (ァ..ヶ) -> ひらがな (ぁ..ゖ)
    if (code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCharCode(code - 0x60);
    } else {
      out += nfkc[i];
    }
  }
  return out.replace(/[\s　・･\-‐ー_()（）「」『』\[\]]+/g, "").toLowerCase();
}

const SMALL_HIRA_TO_LARGE: Record<string, string> = {
  ぁ: "あ",
  ぃ: "い",
  ぅ: "う",
  ぇ: "え",
  ぉ: "お",
  っ: "つ",
  ゃ: "や",
  ゅ: "ゆ",
  ょ: "よ",
  ゎ: "わ",
  ゕ: "か",
  ゖ: "け",
};

function toSeionHiraganaKey(hira: string): string {
  // NFD分解で濁点(\u3099)・半濁点(\u309a)を除去して清音化し、小書き仮名を大文字に揃える
  const stripped = hira.normalize("NFD").replace(/[\u3099\u309a]/g, "").normalize("NFC");
  let out = "";
  for (const ch of stripped) {
    out += SMALL_HIRA_TO_LARGE[ch] || ch;
  }
  return out;
}

/**
 * よみがな未登録チームでも苗字がJIS音読み順（山=サン、中=チュウ、大=ダイ、小=ショウ、青=セイ等）に
 * 誤ソートされないための主要日本姓よみがな辞書
 */
const COMMON_JAPANESE_SURNAME_KANA_MAP: Readonly<Record<string, string>> = {
  相沢: "あいざわ", 相澤: "あいざわ", 青木: "あおき", 青山: "あおやま", 赤坂: "あかさか",
  赤松: "あかまつ", 秋本: "あきもと", 秋山: "あきやま", 浅井: "あさい", 浅田: "あさだ",
  浅野: "あさの", 朝日: "あさひ", 芦沢: "あしざわ", 東: "あずま", 足立: "あだち",
  阿部: "あべ", 安部: "あべ", 天野: "あまの", 新井: "あらい", 荒井: "あらい",
  荒木: "あらき", 有馬: "ありま", 安藤: "あんどう",
  飯島: "いいじま", 飯田: "いいだ", 飯塚: "いいづか", 五十嵐: "いがらし", 井口: "いぐち",
  池上: "いけがみ", 池田: "いけだ", 石井: "いしい", 石川: "いしかわ", 石黒: "いしぐろ",
  石崎: "いしざき", 石田: "いしだ", 石塚: "いしづか", 石橋: "いしばし", 石原: "いしはら",
  石丸: "いしまる", 石山: "いしやま", 泉: "いずみ", 磯部: "いそべ", 板垣: "いたがき",
  板橋: "いたばし", 市川: "いちかわ", 伊藤: "いとう", 伊東: "いとう", 稲垣: "いながき",
  稲田: "いなだ", 稲葉: "いなば", 乾: "いぬい", 井上: "いのうえ", 今井: "いまい",
  今泉: "いまいずみ", 今田: "いまだ", 今西: "いまにし", 今村: "いまむら", 入江: "いりえ",
  岩井: "いわい", 岩崎: "いわさき", 岩﨑: "いわさき", 岩下: "いわした", 岩瀬: "いわせ",
  岩田: "いわた", 岩本: "いわもと",
  上田: "うえだ", 植田: "うえだ", 上野: "うえの", 上原: "うえはら", 上村: "うえむら",
  植村: "うえむら", 宇佐美: "うさみ", 牛島: "うしじま", 臼井: "うすい", 内田: "うちだ",
  内山: "うちやま", 宇野: "うの", 梅沢: "うめざわ", 梅田: "うめだ", 梅原: "うめはら",
  浦田: "うらた",
  江口: "えぐち", 江崎: "えざき", 江藤: "えとう", 榎本: "えのもと", 海老原: "えびはら",
  遠藤: "えんどう",
  及川: "おいかわ", 大石: "おおいし", 大泉: "おおいずみ", 大内: "おおうち", 大浦: "おおうら",
  大川: "おおかわ", 大木: "おおき", 大久保: "おおくぼ", 大熊: "おおくま", 大黒: "おおぐろ",
  大崎: "おおさき", 大沢: "おおさわ", 大澤: "おおさわ", 大島: "おおしま", 大嶋: "おおしま",
  大城: "おおしろ", 太田: "おおた", 大田: "おおた", 大高: "おおたか", 大竹: "おおたけ",
  大谷: "おおたに", 大塚: "おおつか", 大槻: "おおつき", 大坪: "おおつぼ", 大西: "おおにし",
  大野: "おおの", 大場: "おおば", 大橋: "おおはし", 大平: "おおひら", 大前: "おおまえ",
  大森: "おおもり", 大山: "おおやま", 岡: "おか", 岡崎: "おかざき", 岡﨑: "おかざき",
  岡田: "おかだ", 岡野: "おかの", 岡部: "おかべ", 岡本: "おかもと", 岡村: "おかむら",
  小川: "おがわ", 小倉: "おぐら", 小栗: "おぐり", 尾崎: "おざき", 尾﨑: "おざき",
  小沢: "おざわ", 小澤: "おざわ", 小田: "おだ", 織田: "おだ",
  落合: "おちあい", 小野: "おの", 小野寺: "おのでら", 小幡: "おばた", 小原: "おはら",
  甲斐: "かい", 垣内: "かきうち", 柿崎: "かきざき", 笠井: "かさい", 笠原: "かさはら",
  風間: "かざま", 梶原: "かじわら", 柏木: "かしわぎ", 片岡: "かたおか", 片桐: "かたぎり",
  片山: "かたやま", 勝又: "かつまた", 加藤: "かとう", 門脇: "かどわき", 金井: "かない",
  金子: "かねこ", 金沢: "かなざわ", 金澤: "かなざわ", 金田: "かねだ", 金丸: "かねまる",
  金本: "かねもと", 鎌田: "かまた", 上条: "かみじょう", 神谷: "かみや", 亀井: "かめい",
  亀田: "かめだ", 河合: "かわい", 川合: "かわい", 川井: "かわい", 川上: "かわかみ",
  川口: "かわぐち", 川崎: "かわさき", 川﨑: "かわさき", 川島: "かわしま", 川嶋: "かわしま",
  川瀬: "かわせ", 川田: "かわだ", 河田: "かわだ", 川端: "かわばた", 川原: "かわはら",
  河原: "かわはら", 川辺: "かわべ", 川村: "かわむら", 河村: "かわむら", 河野: "こうの",
  川野: "かわの", 菅野: "かんの", 神田: "かんだ",
  菊池: "きくち", 菊地: "きくち", 岸: "きし", 岸田: "きしだ", 岸本: "きしもと",
  北: "きた", 北川: "きたがわ", 北島: "きたじま", 北田: "きただ", 北野: "きたの",
  北原: "きたはら", 北村: "きたむら", 木下: "きのした", 木原: "きはら", 木村: "きむら",
  清田: "きよた", 桐山: "きりやま",
  日下: "くさか", 草野: "くさの", 楠本: "くすもと", 工藤: "くどう", 国分: "こくぶん",
  久保: "くぼ", 久保田: "くぼた", 熊谷: "くまがい", 熊沢: "くまざわ", 倉田: "くらた",
  栗田: "くりた", 栗原: "くりはら", 黒川: "くろかわ", 黒木: "くろき", 黒沢: "くろさわ",
  黒澤: "くろさわ", 黒田: "くろだ", 桑田: "くわた", 桑原: "くわばら",
  小池: "こいけ", 小泉: "こいずみ", 小出: "こいで", 小島: "こじま", 小嶋: "こじま",
  児玉: "こだま", 後藤: "ごとう", 小西: "こにし", 小林: "こばやし", 小堀: "こぼり",
  駒井: "こまい", 小松: "こまつ", 小山: "こやま", 近藤: "こんどう", 今野: "こんの",
  斉藤: "さいとう", 斎藤: "さいとう", 齋藤: "さいとう", 齊藤: "さいとう", 佐伯: "さえき",
  酒井: "さかい", 堺: "さかい", 坂井: "さかい", 榊原: "さかきばら", 坂口: "さかぐち",
  坂田: "さかた", 坂本: "さかもと", 阪本: "さかもと", 佐久間: "さくま", 桜井: "さくらい",
  櫻井: "さくらい", 迫田: "さこだ", 佐々木: "ささき", 佐藤: "さとう", 里見: "さとみ",
  真田: "さなだ", 佐野: "さの", 沢田: "さわだ", 澤田: "さわだ",
  椎名: "しいな", 塩崎: "しおざき", 塩田: "しおだ", 塩谷: "しおや", 志賀: "しが",
  重松: "しげまつ", 篠崎: "しのざき", 篠田: "しのだ", 篠原: "しのはら", 柴崎: "しばさき",
  柴田: "しばた", 渋沢: "しぶさわ", 渋谷: "しぶや", 島: "しま", 島崎: "しまざき",
  島田: "しまだ", 嶋田: "しまだ", 島袋: "しまぶくろ", 清水: "しみず", 下田: "しもだ",
  下村: "しもむら", 白井: "しらい", 白石: "しらいし", 白川: "しらかわ", 白木: "しらき",
  城戸: "きど", 新谷: "しんたに", 新藤: "しんどう", 新保: "しんぼ",
  末永: "すえなが", 菅: "すが", 菅原: "すがわら", 杉浦: "すぎうら", 杉田: "すぎた",
  杉本: "すぎもと", 杉山: "すぎやま", 鈴木: "すずき", 須田: "すだ", 須藤: "すどう",
  砂川: "すながわ", 角田: "つのだ", 住田: "すみだ",
  関: "せき", 関口: "せきぐち", 関根: "せきね", 瀬戸: "せと", 妹尾: "せのお",
  芹沢: "せりざわ", 仙波: "せんば",
  相馬: "そうま", 園田: "そのだ", 染谷: "そめや",
  高木: "たかぎ", 髙木: "たかぎ", 高崎: "たかさき", 高島: "たかしま", 高瀬: "たかせ",
  高田: "たかだ", 髙田: "たかだ", 高野: "たかの", 髙野: "たかの", 高橋: "たかはし",
  髙橋: "たかはし", 高原: "たかはら", 高松: "たかまつ", 高見: "たかみ", 高村: "たかむら",
  高山: "たかやま", 髙山: "たかやま", 滝沢: "たきざわ", 瀧澤: "たきざわ", 田口: "たぐち",
  竹内: "たけうち", 竹下: "たけした", 武田: "たけだ", 竹田: "たけだ", 竹中: "たけなか",
  竹本: "たけもと", 竹村: "たけむら", 田代: "たしろ", 多田: "ただ", 橘: "たちばな",
  立花: "たちばな", 辰巳: "たつみ", 伊達: "だて", 田中: "たなか", 棚橋: "たなはし",
  田辺: "たなべ", 田邊: "たなべ", 田邉: "たなべ", 谷: "たに", 谷川: "たにがわ",
  谷口: "たにぐち", 谷本: "たにもと", 田畑: "たばた", 玉井: "たまい", 玉城: "たまき",
  田村: "たむら", 丹羽: "にわ",
  千葉: "ちば", 塚田: "つかだ", 塚本: "つかもと", 辻: "つじ", 辻本: "つじもと",
  津田: "つだ", 土屋: "つちや", 筒井: "つつい", 堤: "つつみ", 椿: "つばき",
  坪井: "つぼい", 鶴田: "つるた",
  手塚: "てづか", 寺島: "てらしま", 寺田: "てらだ", 寺本: "てらもと", 照井: "てるい",
  出口: "でぐち",
  土井: "どい", 東条: "とうじょう", 遠山: "とおやま", 徳田: "とくだ", 徳永: "とくなが",
  戸田: "とだ", 富岡: "とみおか", 富田: "とみた", 冨田: "とみた", 富永: "とみなが",
  友田: "ともだ", 豊島: "とよしま", 豊田: "とよだ", 鳥居: "とりい",
  内藤: "ないとう", 中: "なか", 中井: "なかい", 中尾: "なかお", 中川: "なかがわ",
  中沢: "なかざわ", 中澤: "なかざわ", 中島: "なかじま", 中嶋: "なかじま", 中田: "なかた",
  中谷: "なかたに", 中津: "なかつ", 中西: "なかにし", 中野: "なかの", 中原: "なかはら",
  中村: "なかむら", 中本: "なかもと", 中山: "なかやま", 永井: "ながい",
  長井: "ながい", 長尾: "ながお", 長岡: "ながおか", 長崎: "ながさき", 長沢: "ながさわ",
  長島: "ながしま", 長嶋: "ながしま", 永田: "ながた", 長田: "ながた", 長野: "ながの",
  永野: "ながの", 成瀬: "なるせ", 成田: "なりた", 難波: "なんば",
  新妻: "にいづま", 新田: "にった", 二宮: "にのみや", 西: "にし", 西尾: "にしお",
  西岡: "にしおか", 西川: "にしかわ", 西沢: "にしざわ", 西田: "にしだ", 西野: "にしの",
  西原: "にしはら", 西本: "にしもと", 西村: "にしむら", 西山: "にしやま",
  根本: "ねもと",
  野口: "のぐち", 野崎: "のざき", 野沢: "のざわ", 野島: "のじま", 野田: "のだ",
  野中: "のなか", 野原: "のはら", 野村: "のむら", 野本: "のもと",
  萩原: "はぎわら", 橋本: "はしもと", 長谷川: "はせがわ", 秦: "はた", 畑: "はた",
  畑中: "はたなか", 服部: "はっとり", 花岡: "はなおか", 花田: "はなだ", 馬場: "ばば",
  浜口: "はまぐち", 浜崎: "はまさき", 浜田: "はまだ", 濱田: "はまだ", 早川: "はやかわ",
  早坂: "はやさか", 林: "はやし", 林田: "はやしだ", 原: "はら", 原口: "はらぐち",
  原田: "はらだ", 半田: "はんだ",
  日高: "ひだか", 樋口: "ひぐち", 久松: "ひさまつ", 日比野: "ひびの", 平井: "ひらい",
  平岡: "ひらおか", 平川: "ひらかわ", 平沢: "ひらさわ", 平田: "ひらた", 平野: "ひらの",
  平林: "ひらばやし", 平松: "ひらまつ", 平山: "ひらやま", 広瀬: "ひろせ", 廣瀬: "ひろせ",
  広田: "ひろた",
  深沢: "ふかざわ", 深田: "ふかだ", 深谷: "ふかや", 福井: "ふくい", 福沢: "ふくざわ",
  福島: "ふくしま", 福田: "ふくだ", 福永: "ふくなが", 福本: "ふくもと", 福山: "ふくやま",
  藤井: "ふじい", 藤岡: "ふじおか", 藤川: "ふじかわ", 藤崎: "ふじさき", 藤沢: "ふじさわ",
  藤澤: "ふじさわ", 藤田: "ふじた", 藤野: "ふじの", 藤原: "ふじわら", 藤本: "ふじもと",
  藤村: "ふじむら", 藤森: "ふじもり", 二見: "ふたみ", 古川: "ふるかわ", 古沢: "ふるさわ",
  古田: "ふるた", 古屋: "ふるや",
  北条: "ほうじょう", 星: "ほし", 星野: "ほしの", 細川: "ほそかわ", 細田: "ほそだ",
  細谷: "ほそや", 堀: "ほり", 堀内: "ほりうち", 堀江: "ほりえ", 堀口: "ほりぐち",
  堀田: "ほった", 本田: "ほんだ", 本間: "ほんま",
  前川: "まえかわ", 前島: "まえじま", 前田: "まえだ", 前原: "まえはら", 牧: "まき",
  牧野: "まきの", 増井: "ますい", 増田: "ますだ", 益田: "ますだ", 町田: "まちだ",
  松井: "まつい", 松浦: "まつうら", 松尾: "まつお", 松岡: "まつおか", 松川: "まつかわ",
  松崎: "まつざき", 松下: "まつした", 松島: "まつしま", 松田: "まつだ", 松永: "まつなが",
  松野: "まつの", 松原: "まつばら", 松本: "まつもと", 松村: "まつむら", 松山: "まつやま",
  的場: "まとば", 丸山: "まるやま",
  三浦: "みうら", 三上: "みかみ", 三木: "みき", 水口: "みずぐち", 水島: "みずしま",
  水田: "みずた", 水谷: "みずたに", 水野: "みずの", 溝口: "みぞぐち", 三田: "みた",
  三宅: "みやけ", 湊: "みなと", 南: "みなみ", 峰: "みね", 宮内: "みやうち",
  宮川: "みやがわ", 宮城: "みやぎ", 宮崎: "みやざき", 宮﨑: "みやざき", 宮下: "みやした",
  宮田: "みやた", 宮本: "みやもと", 宮脇: "みやわき", 三好: "みよし", 三輪: "みわ",
  向井: "むかい", 武藤: "むとう", 村上: "むらかみ", 村瀬: "むらせ", 村田: "むらた",
  村松: "むらまつ", 村山: "むらやま", 室田: "むろた",
  目黒: "めぐろ", 毛利: "もうり", 望月: "もちづき", 本橋: "もとはし", 本山: "もとやま",
  百瀬: "ももせ", 森: "もり", 森川: "もりかわ", 森下: "もりした", 森田: "もりた",
  森本: "もりもと", 森山: "もりやま", 諸橋: "もろはし",
  八木: "やぎ", 矢崎: "やざき", 矢島: "やじま", 安井: "やすい", 安田: "やすだ",
  矢野: "やの", 柳: "やなぎ", 柳沢: "やなぎさわ", 柳澤: "やなぎさわ", 柳田: "やなぎだ",
  矢部: "やべ", 山内: "やまうち", 山岡: "やまおか", 山県: "やまがた", 山上: "やまがみ",
  山川: "やまかわ", 山岸: "やまぎし", 山口: "やまぐち", 山崎: "やまざき", 山﨑: "やまざき",
  山下: "やました", 山城: "やましろ", 山田: "やまだ", 山中: "やまなか", 山根: "やまね",
  山野: "やまの", 山本: "やまもと", 山脇: "やまわき",
  湯浅: "ゆあさ", 結城: "ゆうき", 湯川: "ゆかわ",
  横井: "よこい", 横尾: "よこお", 横川: "よこかわ", 横田: "よこた", 横山: "よこやま",
  吉井: "よしい", 吉岡: "よしおか", 吉川: "よしかわ", 吉田: "よしだ", 吉野: "よしの",
  吉原: "よしはら", 吉村: "よしむら", 吉本: "よしもと", 米沢: "よねざわ", 米田: "よねだ",
  米山: "よねやま",
  若狭: "わかさ", 若林: "わかばやし", 若松: "わかまつ", 脇田: "わきた", 鷲尾: "わしお",
  和田: "わだ", 渡辺: "わたなべ", 渡邊: "わたなべ", 渡邉: "わたなべ", 渡部: "わたべ",
};

const LEADING_SURNAME_KANJI_KANA_MAP: Readonly<Record<string, string>> = {
  青: "あお", 赤: "あか", 秋: "あき", 浅: "あさ", 荒: "あら", 新: "あら",
  石: "いし", 磯: "いそ", 板: "いた", 市: "いち", 稲: "いな", 今: "いま", 岩: "いわ",
  上: "うえ", 植: "うえ", 内: "うち", 梅: "うめ", 浦: "うら",
  江: "え", 大: "おお", 太: "おお", 岡: "おか", 小: "お", 奥: "おく", 尾: "お",
  片: "かた", 金: "かね", 神: "かみ", 亀: "かめ", 川: "かわ", 河: "かわ",
  菊: "きく", 岸: "きし", 北: "きた", 木: "き", 清: "きよ",
  久: "く", 熊: "くま", 倉: "くら", 栗: "くり", 黒: "くろ", 桑: "くわ",
  児: "こ", 駒: "こま",
  斎: "さい", 斉: "さい", 齋: "さい", 齊: "さい", 酒: "さか", 坂: "さか", 阪: "さか",
  桜: "さくら", 櫻: "さくら", 佐: "さ", 沢: "さわ", 澤: "さわ",
  塩: "しお", 篠: "しの", 柴: "しば", 島: "しま", 嶋: "しま", 下: "しも", 白: "しら",
  菅: "すが", 杉: "すぎ", 鈴: "すず", 須: "す", 関: "せき",
  高: "たか", 髙: "たか", 滝: "たき", 瀧: "たき", 竹: "たけ", 武: "たけ", 田: "た", 谷: "たに",
  塚: "つか", 辻: "つじ", 土: "つち", 鶴: "つる", 寺: "てら", 富: "とみ", 冨: "とみ", 豊: "とよ",
  中: "なか", 長: "なが", 永: "なが", 成: "なり", 西: "にし", 野: "の",
  萩: "はぎ", 橋: "はし", 花: "はな", 浜: "はま", 濱: "はま", 早: "はや", 林: "はやし", 原: "はら",
  平: "ひら", 広: "ひろ", 廣: "ひろ", 深: "ふか", 福: "ふく", 藤: "ふじ", 古: "ふる",
  星: "ほし", 細: "ほそ", 堀: "ほり", 本: "ほん",
  前: "まえ", 牧: "まき", 増: "ます", 松: "まつ", 丸: "まる",
  三: "み", 水: "みず", 南: "みなみ", 宮: "みや", 村: "むら", 森: "もり",
  八: "や", 矢: "や", 安: "やす", 柳: "やなぎ", 山: "やま",
  横: "よこ", 吉: "よし", 米: "よね",
  若: "わか", 和: "わ", 渡: "わた",
};

/**
 * 氏名または「〇〇 家」「〇〇 監督」などの表示ラベルからあいうえお順ソート用のひらがなキーを推定する
 */
export function inferJapaneseNameReadingKana(rawLabel: string | null | undefined): string {
  if (!rawLabel) return "";
  const cleaned = rawLabel
    .trim()
    .replace(/\s*(?:ご家族|家|監督|代表|ヘッドコーチ|コーチ|マネージャー|スコアラー|お父さん|お母さん|保護者|パパ|ママ|父|母|さん|様)$/u, "")
    .trim();
  if (!cleaned) return normalizeKanaToHiragana(rawLabel);

  const tokens = cleaned.split(/[\s　]+/).filter(Boolean);
  const surnameToken = tokens[0] || cleaned;
  const restTokens = tokens.slice(1).join("");

  const exactSurnameKana = COMMON_JAPANESE_SURNAME_KANA_MAP[surnameToken];
  if (exactSurnameKana) {
    return exactSurnameKana + normalizeKanaToHiragana(restTokens);
  }

  // 先頭2文字・1文字の漢字訓読みプレフィックス補完
  if (surnameToken.length >= 2) {
    const twoChar = surnameToken.slice(0, 2);
    if (COMMON_JAPANESE_SURNAME_KANA_MAP[twoChar]) {
      return (
        COMMON_JAPANESE_SURNAME_KANA_MAP[twoChar] +
        normalizeKanaToHiragana(surnameToken.slice(2) + restTokens)
      );
    }
  }
  const firstChar = surnameToken[0] || "";
  const leadingKana = LEADING_SURNAME_KANJI_KANA_MAP[firstChar];
  if (leadingKana) {
    return leadingKana + normalizeKanaToHiragana(surnameToken.slice(1) + restTokens);
  }

  return normalizeKanaToHiragana(cleaned);
}

export function resolveHouseholdSortKana(params: {
  explicitKanaList?: ReadonlyArray<string | null | undefined>;
  householdLabel: string;
}): string {
  if (params.explicitKanaList) {
    for (const k of params.explicitKanaList) {
      const normalized = normalizeKanaToHiragana(k);
      if (normalized) return normalized;
    }
  }
  return inferJapaneseNameReadingKana(params.householdLabel);
}

const JA_AIUEO_COLLATOR = new Intl.Collator("ja", {
  usage: "sort",
  sensitivity: "variant",
  numeric: true,
});

/**
 * 世帯・回答一覧をあいうえお順（五十音順：清音ベース ➔ 濁音・半濁音 ➔ 表記順）で安定ソートする比較関数
 */
export function compareHouseholdsByAiueo<
  T extends {
    householdKey: string;
    householdLabel: string;
    sortKana?: string | null;
  },
>(a: T, b: T): number {
  const kanaA =
    normalizeKanaToHiragana(a.sortKana) ||
    inferJapaneseNameReadingKana(a.householdLabel);
  const kanaB =
    normalizeKanaToHiragana(b.sortKana) ||
    inferJapaneseNameReadingKana(b.householdLabel);

  const baseA = toSeionHiraganaKey(kanaA);
  const baseB = toSeionHiraganaKey(kanaB);

  if (baseA !== baseB) {
    const cmpBase = JA_AIUEO_COLLATOR.compare(baseA, baseB);
    if (cmpBase !== 0) return cmpBase;
  }

  if (kanaA !== kanaB) {
    const cmpExact = JA_AIUEO_COLLATOR.compare(kanaA, kanaB);
    if (cmpExact !== 0) return cmpExact;
  }

  const cmpLabel = JA_AIUEO_COLLATOR.compare(a.householdLabel, b.householdLabel);
  if (cmpLabel !== 0) return cmpLabel;

  return a.householdKey.localeCompare(b.householdKey);
}

function extractFamilyLabelFromPlayerName(
  playerName: string,
  parentNames: readonly string[]
): string {
  const trimmed = playerName.trim();
  const tokens = trimmed.split(/[\s　]+/).filter(Boolean);
  if (tokens.length >= 2 && tokens[0]) {
    return `${tokens[0]} 家`;
  }
  for (const pName of parentNames) {
    const m = normalizeNameCompact(pName).match(
      /^(.+?)(?:お父さん|お母さん|保護者|パパ|ママ|父|母|夫|妻)$/
    );
    if (m?.[1]) {
      return `${m[1]} 家`;
    }
  }
  return trimmed ? `${trimmed} ご家族` : "ご家族";
}

function classifyAdultRoleGroup(
  m: RosterTeamMemberRow,
  hasKids: boolean,
  roleDefinitions?: ReadonlyArray<TeamRoleDefinition> | null
): "mother" | "father" | "staff" | "none" {
  const affiliation = resolveAdultMemberGroupAffiliation({
    role: m.role,
    subRoles: m.subRoles,
    memberType: m.memberType,
    name: m.name,
    hasKids,
    roleDefinitions,
  });

  if (hasKids) {
    return affiliation.isMother ? "mother" : "father";
  }

  if (affiliation.primaryGroup === "staff") {
    return "staff";
  }
  if (affiliation.primaryGroup === "parent") {
    return affiliation.isMother ? "mother" : "father";
  }
  return "none";
}

/**
 * チームの `players`・`team_members`・`parent_child_relations` から
 * 重複のない「世帯（〇〇家）または個人スタッフ」単位のリストを構築する（Union-Find）。
 * ご兄弟で複数名在籍しているご家庭も自動的に1つの「〇〇家」に統合される。
 * `includeStaff: false` の場合は単独スタッフ世帯（`sortCategory === "staff"`）を集計対象から除外する。
 * `includePlayers: false` の場合は各世帯メンバーから選手（`entityType === "player"`）を除外し、保護者が紐付かない選手単独世帯も対象外とする。
 * 並び順は登録よみがな（`nameKana`）および苗字読み補完による「あいうえお順（五十音順）」とする。
 */
export function buildTeamHouseholdUnits(params: {
  players: readonly SpecialEventPlayerInput[];
  teamMembers: readonly SpecialEventMemberInput[];
  relations: readonly RosterParentChildRow[];
  candidateUserIds?: readonly string[];
  callerUserName?: string | null;
  dateKey?: string | null;
  todayKey?: string;
  includeStaff?: boolean;
  includePlayers?: boolean;
  roleDefinitions?: ReadonlyArray<TeamRoleDefinition> | null;
}): {
  units: TeamHouseholdUnit[];
  myHouseholdKey: string | null;
  excludedStaffHouseholdKeys: string[];
  excludedPlayerHouseholdKeys: string[];
  isCallerExcludedStaff: boolean;
  isCallerExcludedPlayer: boolean;
  isCallerDirectPlayer: boolean;
} {
  const includeStaff = params.includeStaff !== false;
  const includePlayers = params.includePlayers !== false;
  const activePlayers = params.players.filter(
    (p) => p.isActive !== false && p.isActive !== 0
  );
  const activeAdults = params.teamMembers.filter(
    (m) => (!m.status || m.status === "active") && m.memberType !== "player"
  );

  const onLeavePlayerIdSet = new Set<string>();
  for (const p of activePlayers) {
    const eff = resolveEffectivePlayerConditionOnDate({
      conditionPeriods: p.conditionPeriods as
        | readonly PlayerConditionPeriod[]
        | undefined,
      fallbackStatus: p.conditionStatus,
      dateKey: params.dateKey,
      todayKey: params.todayKey,
    });
    if (eff.status === "on_leave") {
      onLeavePlayerIdSet.add(p.id);
    }
  }

  const parentToChildrenMap = buildParentToChildrenMap({
    players: activePlayers,
    teamMembers: activeAdults,
    relations: params.relations,
  });

  // Union-Find over nodes `p:${playerId}` and `m:${memberId}`
  const parentNode = new Map<string, string>();
  const ensureNode = (key: string) => {
    if (!parentNode.has(key)) parentNode.set(key, key);
  };
  const findRoot = (key: string): string => {
    let cur = key;
    while (parentNode.get(cur) && parentNode.get(cur) !== cur) {
      cur = parentNode.get(cur)!;
    }
    let walk = key;
    while (parentNode.get(walk) && parentNode.get(walk) !== cur) {
      const next = parentNode.get(walk)!;
      parentNode.set(walk, cur);
      walk = next;
    }
    return cur;
  };
  const unionNodes = (a: string, b: string) => {
    ensureNode(a);
    ensureNode(b);
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) {
      parentNode.set(rb, ra);
    }
  };

  for (const p of activePlayers) {
    ensureNode(`p:${p.id}`);
  }
  for (const m of activeAdults) {
    ensureNode(`m:${m.id}`);
    const childIds = parentToChildrenMap.get(m.id) || [];
    for (const cid of childIds) {
      if (parentNode.has(`p:${cid}`)) {
        unionNodes(`p:${cid}`, `m:${m.id}`);
      }
    }
  }

  const playersById = new Map(activePlayers.map((p) => [p.id, p]));
  const adultsById = new Map(activeAdults.map((m) => [m.id, m]));

  const componentMap = new Map<
    string,
    { playerIds: string[]; memberIds: string[] }
  >();

  for (const p of activePlayers) {
    const r = findRoot(`p:${p.id}`);
    const bucket = componentMap.get(r) || { playerIds: [], memberIds: [] };
    bucket.playerIds.push(p.id);
    componentMap.set(r, bucket);
  }
  for (const m of activeAdults) {
    const r = findRoot(`m:${m.id}`);
    const bucket = componentMap.get(r) || { playerIds: [], memberIds: [] };
    bucket.memberIds.push(m.id);
    componentMap.set(r, bucket);
  }

  const allUnits: TeamHouseholdUnit[] = [];
  const entityToHouseholdKey = new Map<string, string>();
  const playerOnlyHouseholdKeys: string[] = [];
  const excludedNonParticipantMembers: SpecialEventMemberInput[] = [];

  for (const comp of componentMap.values()) {
    if (comp.playerIds.length > 0) {
      const sortedPlayerIds = [...comp.playerIds].sort();
      const householdKey = `hh_p_${sortedPlayerIds[0]}`;
      const compPlayers = comp.playerIds
        .map((id) => playersById.get(id))
        .filter((x): x is SpecialEventPlayerInput => Boolean(x));
      const compAdults = comp.memberIds
        .map((id) => adultsById.get(id))
        .filter((x): x is SpecialEventMemberInput => Boolean(x));

      const firstPlayerName = compPlayers[0]?.name || "";
      const householdLabel = extractFamilyLabelFromPlayerName(
        firstPlayerName,
        compAdults.map((a) => a.name || "")
      );
      const sortKana = resolveHouseholdSortKana({
        explicitKanaList: [
          ...compPlayers.map((p) => p.nameKana),
          ...compAdults.map((a) => a.nameKana),
        ],
        householdLabel,
      });

      const members: HouseholdRosterMember[] = [];
      for (const p of compPlayers) {
        const isLeave = onLeavePlayerIdSet.has(p.id);
        entityToHouseholdKey.set(`player:${p.id}`, householdKey);
        if (includePlayers) {
          members.push({
            entityType: "player",
            entityId: p.id,
            name: (p.name || "選手").trim(),
            uniformNumber: p.uniformNumber || undefined,
            roleGroup: "player",
            defaultFeeTierId: "player",
            isOnLeave: isLeave,
          });
        }
      }

      // 母 ➔ 父 ➔ スタッフの順で整列
      const orderMap = { mother: 1, father: 2, staff: 3, none: 4 } as const;
      const sortedAdults = [...compAdults].sort((a, b) => {
        const ga = classifyAdultRoleGroup(a, true, params.roleDefinitions);
        const gb = classifyAdultRoleGroup(b, true, params.roleDefinitions);
        return orderMap[ga] - orderMap[gb];
      });

      for (const m of sortedAdults) {
        const roleGroup = classifyAdultRoleGroup(m, true, params.roleDefinitions);
        if (roleGroup === "none") continue;
        members.push({
          entityType: "member",
          entityId: m.id,
          name: (m.name || "保護者").trim(),
          roleGroup,
          defaultFeeTierId: "adult",
        });
        entityToHouseholdKey.set(`member:${m.id}`, householdKey);
      }

      const isAllOnLeave = compPlayers.every((p) =>
        onLeavePlayerIdSet.has(p.id)
      );

      if (!includePlayers && members.length === 0) {
        playerOnlyHouseholdKeys.push(householdKey);
        continue;
      }

      allUnits.push({
        householdKey,
        householdLabel,
        sortKana,
        sortCategory: "family",
        isAllOnLeave,
        members,
      });
    } else if (comp.memberIds.length > 0) {
      for (const mid of comp.memberIds) {
        const m = adultsById.get(mid);
        if (!m) continue;
        const roleGroup = classifyAdultRoleGroup(m, false, params.roleDefinitions);
        if (roleGroup === "none") {
          excludedNonParticipantMembers.push(m);
          continue;
        }
        const householdKey = `hh_m_${m.id}`;
        const label = (m.name || "スタッフ").trim();
        const sortKana = resolveHouseholdSortKana({
          explicitKanaList: [m.nameKana],
          householdLabel: label,
        });
        allUnits.push({
          householdKey,
          householdLabel: label,
          sortKana,
          sortCategory: roleGroup === "staff" ? "staff" : "family",
          isAllOnLeave: false,
          members: [
            {
              entityType: "member",
              entityId: m.id,
              name: label,
              roleGroup,
              defaultFeeTierId: "adult",
            },
          ],
        });
        entityToHouseholdKey.set(`member:${m.id}`, householdKey);
      }
    }
  }

  // あいうえお順（五十音順）で安定ソート
  allUnits.sort(compareHouseholdsByAiueo);

  // ログインユーザーの所属世帯を特定
  let matchedMyHouseholdKey: string | null = null;
  let isCallerDirectPlayer = false;
  const candidateSet = new Set(
    (params.candidateUserIds || []).map((u) => u.trim()).filter(Boolean)
  );

  if (candidateSet.size > 0) {
    for (const m of activeAdults) {
      if (m.userId && candidateSet.has(m.userId)) {
        const found = entityToHouseholdKey.get(`member:${m.id}`);
        if (found) {
          matchedMyHouseholdKey = found;
          break;
        }
      }
    }
    if (!matchedMyHouseholdKey) {
      for (const p of activePlayers) {
        if (p.userId && candidateSet.has(p.userId)) {
          const found = entityToHouseholdKey.get(`player:${p.id}`);
          if (found) {
            matchedMyHouseholdKey = found;
            isCallerDirectPlayer = true;
            break;
          }
        }
      }
    }
  }

  const cleanCallerName = normalizeNameCompact(params.callerUserName);
  if (!matchedMyHouseholdKey && cleanCallerName) {
    for (const m of activeAdults) {
      if (normalizeNameCompact(m.name) === cleanCallerName) {
        const found = entityToHouseholdKey.get(`member:${m.id}`);
        if (found) {
          matchedMyHouseholdKey = found;
          break;
        }
      }
    }
    if (!matchedMyHouseholdKey) {
      for (const p of activePlayers) {
        if (normalizeNameCompact(p.name) === cleanCallerName) {
          const found = entityToHouseholdKey.get(`player:${p.id}`);
          if (found) {
            matchedMyHouseholdKey = found;
            isCallerDirectPlayer = true;
            break;
          }
        }
      }
    }
  }

  const isCallerNonParticipant =
    !matchedMyHouseholdKey &&
    excludedNonParticipantMembers.some(
      (m) =>
        Boolean(m.userId && candidateSet.has(m.userId)) ||
        Boolean(cleanCallerName && normalizeNameCompact(m.name) === cleanCallerName)
    );

  const staffHouseholdKeys = allUnits
    .filter((u) => u.sortCategory === "staff")
    .map((u) => u.householdKey);
  const staffKeySet = new Set(staffHouseholdKeys);
  const playerOnlyKeySet = new Set(playerOnlyHouseholdKeys);

  let units = includeStaff
    ? allUnits
    : allUnits.filter((u) => u.sortCategory !== "staff");
  let myHouseholdKey = matchedMyHouseholdKey;
  let isCallerExcludedStaff = false;
  let isCallerExcludedPlayer = false;

  if (!includeStaff && matchedMyHouseholdKey && staffKeySet.has(matchedMyHouseholdKey)) {
    myHouseholdKey = null;
    isCallerExcludedStaff = true;
  }

  if (
    !includePlayers &&
    (isCallerDirectPlayer ||
      (matchedMyHouseholdKey && playerOnlyKeySet.has(matchedMyHouseholdKey)))
  ) {
    myHouseholdKey = null;
    isCallerExcludedPlayer = true;
  }

  // 名簿未登録だが承認済みログインユーザーがいる場合のセルフ世帯フォールバック
  // （※スタッフ除外・選手除外・純粋なIT管理者等に該当するユーザーや、スタッフ除外設定かつ既に家族世帯が存在する場合は追加しない）
  const primaryUid = Array.from(candidateSet)[0] || "";
  if (
    !myHouseholdKey &&
    !isCallerExcludedStaff &&
    !isCallerExcludedPlayer &&
    !isCallerNonParticipant &&
    primaryUid &&
    (includeStaff || units.length === 0)
  ) {
    const selfKey = `hh_self_${primaryUid}`;
    const selfName = (params.callerUserName || "メンバー").trim() || "メンバー";
    myHouseholdKey = selfKey;
    const selfUnit: TeamHouseholdUnit = {
      householdKey: selfKey,
      householdLabel: selfName,
      sortKana: resolveHouseholdSortKana({ householdLabel: selfName }),
      sortCategory: "family",
      isAllOnLeave: false,
      members: [
        {
          entityType: "self",
          entityId: primaryUid,
          name: selfName,
          roleGroup: "staff",
          defaultFeeTierId: "adult",
        },
      ],
    };
    units = [...units, selfUnit].sort(compareHouseholdsByAiueo);
  }

  return {
    units,
    myHouseholdKey,
    excludedStaffHouseholdKeys: includeStaff ? [] : staffHouseholdKeys,
    excludedPlayerHouseholdKeys: includePlayers ? [] : playerOnlyHouseholdKeys,
    isCallerExcludedStaff,
    isCallerExcludedPlayer,
    isCallerDirectPlayer,
  };
}

/**
 * 回答単位（世帯ごと / 個人ごと / 選手ごと）に応じた対象ユニット一覧と、
 * ログインユーザーが回答・代理編集できる対象キー一覧（`myEditableHouseholdKeys`）を構築する。
 * - `household`: 従来の世帯（〇〇家・スタッフ）単位。
 * - `individual`: 選手・保護者・スタッフ1人ずつ（保護者は自世帯内の子ども・配偶者分もまとめて回答可）。
 * - `player`: 選手1人ずつ（保護者は自世帯内の選手分を代理回答可）。
 */
export function buildTeamResponseUnits(params: {
  players: readonly SpecialEventPlayerInput[];
  teamMembers: readonly SpecialEventMemberInput[];
  relations: readonly RosterParentChildRow[];
  candidateUserIds?: readonly string[];
  callerUserName?: string | null;
  dateKey?: string | null;
  todayKey?: string;
  includeStaff?: boolean;
  includePlayers?: boolean;
  responseUnit?: SpecialEventResponseUnit;
  roleDefinitions?: ReadonlyArray<TeamRoleDefinition> | null;
}): {
  units: TeamHouseholdUnit[];
  myHouseholdKey: string | null;
  myEditableHouseholdKeys: string[];
  excludedStaffHouseholdKeys: string[];
  excludedPlayerHouseholdKeys: string[];
  isCallerExcludedStaff: boolean;
  isCallerExcludedPlayer: boolean;
} {
  const responseUnit = params.responseUnit || "household";
  if (responseUnit === "household") {
    const res = buildTeamHouseholdUnits(params);
    return {
      units: res.units,
      myHouseholdKey: res.myHouseholdKey,
      myEditableHouseholdKeys: res.myHouseholdKey ? [res.myHouseholdKey] : [],
      excludedStaffHouseholdKeys: res.excludedStaffHouseholdKeys,
      excludedPlayerHouseholdKeys: res.excludedPlayerHouseholdKeys,
      isCallerExcludedStaff: res.isCallerExcludedStaff,
      isCallerExcludedPlayer: res.isCallerExcludedPlayer,
    };
  }

  const includeStaff =
    responseUnit === "player" ? false : params.includeStaff !== false;
  const includePlayers =
    responseUnit === "player" ? true : params.includePlayers !== false;
  const fullBundle = buildTeamHouseholdUnits({
    ...params,
    includeStaff: true,
    includePlayers: true,
  });

  const playerKanaMap = new Map<string, string | null | undefined>();
  const playerUserIdMap = new Map<string, string | null | undefined>();
  for (const p of params.players) {
    playerKanaMap.set(p.id, p.nameKana);
    playerUserIdMap.set(p.id, p.userId);
  }
  const memberKanaMap = new Map<string, string | null | undefined>();
  const memberUserIdMap = new Map<string, string | null | undefined>();
  for (const m of params.teamMembers) {
    memberKanaMap.set(m.id, m.nameKana);
    memberUserIdMap.set(m.id, m.userId);
  }

  const candidateSet = new Set(
    (params.candidateUserIds || []).map((u) => u.trim()).filter(Boolean)
  );
  const cleanCallerName = normalizeNameCompact(params.callerUserName);

  const units: TeamHouseholdUnit[] = [];
  const excludedStaffHouseholdKeys: string[] = [];
  const excludedPlayerHouseholdKeys: string[] = [];
  const myClusterUnitKeys: string[] = [];
  let myDirectUnitKey: string | null = null;
  let isCallerExcludedStaff = false;
  const isCallerExcludedPlayer =
    !includePlayers && fullBundle.isCallerDirectPlayer;

  for (const hh of fullBundle.units) {
    const isMyCluster =
      !isCallerExcludedPlayer &&
      Boolean(fullBundle.myHouseholdKey) &&
      hh.householdKey === fullBundle.myHouseholdKey;

    if (hh.sortCategory === "staff" && !includeStaff) {
      for (const m of hh.members) {
        const key =
          m.entityType === "self"
            ? hh.householdKey
            : m.entityType === "player"
            ? `ind_p_${m.entityId}`
            : `ind_m_${m.entityId}`;
        excludedStaffHouseholdKeys.push(key);
      }
      if (isMyCluster) {
        isCallerExcludedStaff = true;
      }
      continue;
    }

    for (const m of hh.members) {
      if (responseUnit === "player" && m.entityType !== "player") {
        continue;
      }
      if (!includePlayers && m.entityType === "player") {
        excludedPlayerHouseholdKeys.push(`ind_p_${m.entityId}`);
        continue;
      }
      if (m.entityType === "self") {
        // 名簿未登録セルフフォールバック
        if (responseUnit === "player") continue;
        const selfUnit: TeamHouseholdUnit = {
          householdKey: hh.householdKey,
          householdLabel: m.name,
          sortKana: resolveHouseholdSortKana({ householdLabel: m.name }),
          sortCategory: "family",
          isAllOnLeave: false,
          members: [m],
        };
        units.push(selfUnit);
        if (isMyCluster) {
          myClusterUnitKeys.push(selfUnit.householdKey);
          myDirectUnitKey = selfUnit.householdKey;
        }
        continue;
      }

      const unitKey =
        m.entityType === "player"
          ? `ind_p_${m.entityId}`
          : `ind_m_${m.entityId}`;
      const explicitKana =
        m.entityType === "player"
          ? playerKanaMap.get(m.entityId)
          : memberKanaMap.get(m.entityId);
      const unitSortCategory: "family" | "staff" =
        hh.sortCategory === "staff" ? "staff" : "family";

      units.push({
        householdKey: unitKey,
        householdLabel: m.name,
        sortKana: resolveHouseholdSortKana({
          explicitKanaList: [explicitKana],
          householdLabel: m.name,
        }),
        sortCategory: unitSortCategory,
        isAllOnLeave: Boolean(m.isOnLeave),
        members: [m],
      });

      if (isMyCluster) {
        myClusterUnitKeys.push(unitKey);
        const linkedUserId =
          m.entityType === "player"
            ? playerUserIdMap.get(m.entityId)
            : memberUserIdMap.get(m.entityId);
        if (
          !myDirectUnitKey &&
          ((linkedUserId && candidateSet.has(linkedUserId)) ||
            (cleanCallerName && normalizeNameCompact(m.name) === cleanCallerName))
        ) {
          myDirectUnitKey = unitKey;
        }
      }
    }
  }

  units.sort(compareHouseholdsByAiueo);

  // 自世帯の回答対象一覧は本人を先頭にし、残りをあいうえお順に並べる
  const unitOrderMap = new Map(units.map((u, idx) => [u.householdKey, idx]));
  const myEditableHouseholdKeys = [...myClusterUnitKeys].sort((a, b) => {
    if (a === myDirectUnitKey) return -1;
    if (b === myDirectUnitKey) return 1;
    return (unitOrderMap.get(a) ?? 9999) - (unitOrderMap.get(b) ?? 9999);
  });

  const myHouseholdKey =
    myDirectUnitKey || myEditableHouseholdKeys[0] || null;

  return {
    units,
    myHouseholdKey,
    myEditableHouseholdKeys,
    excludedStaffHouseholdKeys,
    excludedPlayerHouseholdKeys,
    isCallerExcludedStaff:
      isCallerExcludedStaff ||
      (!isCallerExcludedPlayer &&
        Boolean(fullBundle.myHouseholdKey) &&
        myEditableHouseholdKeys.length === 0),
    isCallerExcludedPlayer,
  };
}

export interface RawSpecialEventResponseRow {
  id: string;
  specialEventId: string;
  householdKey: string;
  householdLabel: string;
  memberEntriesJson: string | null;
  companionsJson: string | null;
  dateVotesJson: string | null;
  surveyAnswersJson: string | null;
  comment: string | null;
  feePaid: boolean | number | null;
  paymentStatus?: string | null;
  paymentMethod?: string | null;
  payerNote?: string | null;
  paymentReportedAt?: Date | number | string | null;
  paymentReportedByName?: string | null;
  paymentConfirmedAt?: Date | number | string | null;
  paymentConfirmedByName?: string | null;
  updatedByUserId: string | null;
  updatedByName: string | null;
  updatedAt: Date | number | string | null;
}

function parseOptionalTimestampToIso(
  raw: Date | number | string | null | undefined
): string | null {
  if (raw == null) return null;
  const dt =
    raw instanceof Date
      ? raw
      : typeof raw === "number"
      ? new Date(raw < 1e12 ? raw * 1000 : raw)
      : new Date(raw);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
}

export function computeSurveyOptionFeeBreakdown(
  questions: readonly SpecialEventQuestion[],
  surveyAnswers: SpecialEventSurveyAnswers
): HouseholdResponseView["tierBreakdown"] {
  const items: HouseholdResponseView["tierBreakdown"] = [];
  for (const q of questions) {
    if ((q.type !== "single" && q.type !== "multiple") || !q.optionFees) {
      continue;
    }
    const ans = surveyAnswers[q.id];
    if (!ans) continue;
    const rawSelected = Array.isArray(ans) ? ans : [ans];
    const seen = new Set<string>();
    for (const opt of rawSelected) {
      if (!opt || seen.has(opt)) continue;
      seen.add(opt);
      const rawFee = Number(q.optionFees[opt] ?? 0);
      if (Number.isFinite(rawFee) && rawFee > 0) {
        const unitAmount = Math.round(rawFee);
        items.push({
          tierId: `opt:${q.id}:${opt}`,
          label: `${q.title}: ${opt}`,
          unitAmount,
          count: 1,
          subtotal: unitAmount,
        });
      }
    }
  }
  return items;
}

function resolveDefaultTierIdForMember(
  defaultKind: "player" | "adult",
  feeTiers: readonly SpecialEventFeeTier[]
): string {
  const exact = feeTiers.find((t) => t.enabled && t.id === defaultKind);
  if (exact) return exact.id;
  const byTarget = feeTiers.find(
    (t) => t.enabled && t.targetKind === defaultKind
  );
  if (byTarget) return byTarget.id;
  return feeTiers.find((t) => t.enabled)?.id || feeTiers[0]?.id || defaultKind;
}

export function computeHouseholdResponseView(params: {
  unit: TeamHouseholdUnit;
  responseRow: RawSpecialEventResponseRow | null;
  mode: SpecialEventMode;
  includePlayers?: boolean;
  allowCompanions: boolean;
  useFeeCalculation: boolean;
  feeTiers: readonly SpecialEventFeeTier[];
  questions?: readonly SpecialEventQuestion[];
  paymentConfig?: SpecialEventPaymentConfig;
}): HouseholdResponseView {
  const {
    unit,
    responseRow,
    mode,
    includePlayers = true,
    allowCompanions,
    useFeeCalculation,
    feeTiers,
    questions = [],
    paymentConfig,
  } = params;

  const tierMap = new Map(feeTiers.map((t) => [t.id, t]));
  const savedEntries = responseRow
    ? normalizeMemberAttendanceEntries(responseRow.memberEntriesJson)
    : [];
  const savedByEntity = new Map(
    savedEntries.map((e) => [`${e.entityType}:${e.entityId}`, e])
  );

  const memberEntries: SpecialEventMemberAttendance[] = unit.members.map(
    (m) => {
      const saved = savedByEntity.get(`${m.entityType}:${m.entityId}`);
      const fallbackTierId = resolveDefaultTierIdForMember(
        m.defaultFeeTierId,
        feeTiers
      );
      const resolvedTierId =
        saved && tierMap.has(saved.feeTierId) ? saved.feeTierId : fallbackTierId;
      return {
        entityType: m.entityType,
        entityId: m.entityId,
        name: m.name,
        roleGroup: m.roleGroup,
        status: saved ? saved.status : "pending",
        feeTierId: resolvedTierId,
        note: saved?.note,
      };
    }
  );

  // 保存時に追加されていたメンバーが万一 unit に無い場合も保持
  // （ただし `includePlayers: false` 時は選手エントリを再混入させない）
  for (const s of savedEntries) {
    if (!includePlayers && s.entityType === "player") continue;
    const key = `${s.entityType}:${s.entityId}`;
    const alreadyIn = memberEntries.some(
      (m) => `${m.entityType}:${m.entityId}` === key
    );
    if (!alreadyIn) {
      memberEntries.push(s);
    }
  }

  const rawCompanions =
    responseRow && allowCompanions
      ? normalizeCompanionsList(responseRow.companionsJson)
      : [];
  const dateVotes = responseRow
    ? normalizeDateVotesList(responseRow.dateVotesJson)
    : [];
  const surveyAnswers = responseRow
    ? normalizeSurveyAnswersMap(responseRow.surveyAnswersJson)
    : {};
  const comment = (responseRow?.comment || "").trim();
  const paymentStatus = normalizeSpecialEventPaymentStatus(
    responseRow?.paymentStatus,
    responseRow?.feePaid
  );
  const feePaid = paymentStatus === "confirmed";
  const paymentMethod = responseRow?.paymentMethod
    ? normalizeSpecialEventPaymentMethod(responseRow.paymentMethod)
    : null;
  const payerNote = (responseRow?.payerNote || "").trim();
  const paymentReportedAtIso = parseOptionalTimestampToIso(
    responseRow?.paymentReportedAt
  );
  const paymentReportedByName = responseRow?.paymentReportedByName || null;
  const paymentConfirmedAtIso = parseOptionalTimestampToIso(
    responseRow?.paymentConfirmedAt
  );
  const paymentConfirmedByName = responseRow?.paymentConfirmedByName || null;

  const hasResponded = Boolean(responseRow);
  const presentMembers = memberEntries.filter((m) => m.status === "present");
  const allMembersAbsent =
    memberEntries.length > 0 &&
    memberEntries.every((m) => m.status === "absent");

  // 全登録メンバーが欠席の場合は誤集計防止のため同伴家族をカウント対象外とする
  const effectiveCompanions =
    mode === "rsvp" && !allMembersAbsent ? rawCompanions : [];

  let overallState: "attending" | "absent" | "pending" = "pending";
  if (mode === "survey") {
    overallState = hasResponded ? "attending" : "pending";
  } else if (mode === "date_poll") {
    if (dateVotes.length > 0) {
      const hasAvailable = dateVotes.some(
        (v) => v.vote === "ok" || v.vote === "maybe"
      );
      overallState = hasAvailable ? "attending" : "absent";
    } else if (hasResponded) {
      overallState = "pending";
    }
  } else {
    if (presentMembers.length > 0 || effectiveCompanions.length > 0) {
      overallState = "attending";
    } else if (hasResponded && allMembersAbsent) {
      overallState = "absent";
    } else {
      overallState = "pending";
    }
  }

  const tierCountMap = new Map<string, number>();
  if (mode === "rsvp") {
    for (const pm of presentMembers) {
      tierCountMap.set(pm.feeTierId, (tierCountMap.get(pm.feeTierId) || 0) + 1);
    }
    for (const comp of effectiveCompanions) {
      tierCountMap.set(
        comp.feeTierId,
        (tierCountMap.get(comp.feeTierId) || 0) + 1
      );
    }
  }

  const tierBreakdown: HouseholdResponseView["tierBreakdown"] = [];
  let totalFeeAmount = 0;

  for (const tier of feeTiers) {
    const count = tierCountMap.get(tier.id) || 0;
    if (count <= 0) continue;
    const unitAmount = useFeeCalculation ? tier.amount : 0;
    const subtotal = unitAmount * count;
    totalFeeAmount += subtotal;
    tierBreakdown.push({
      tierId: tier.id,
      label: tier.label,
      unitAmount,
      count,
      subtotal,
    });
  }

  // カスタムIDのフォールバック集計
  for (const [tid, count] of tierCountMap.entries()) {
    if (tierMap.has(tid) || count <= 0) continue;
    tierBreakdown.push({
      tierId: tid,
      label: "その他",
      unitAmount: 0,
      count,
      subtotal: 0,
    });
  }

  if (useFeeCalculation) {
    if (mode === "survey" && hasResponded) {
      const baseFee = Math.max(
        0,
        Math.round(paymentConfig?.surveyBaseFeeAmount || 0)
      );
      if (baseFee > 0) {
        totalFeeAmount += baseFee;
        tierBreakdown.push({
          tierId: "survey_base",
          label: "基本金額",
          unitAmount: baseFee,
          count: 1,
          subtotal: baseFee,
        });
      }
      const optionItems = computeSurveyOptionFeeBreakdown(
        questions,
        surveyAnswers
      );
      for (const item of optionItems) {
        totalFeeAmount += item.subtotal;
        tierBreakdown.push(item);
      }
    } else if (mode === "rsvp" && overallState === "attending") {
      const optionItems = computeSurveyOptionFeeBreakdown(
        questions,
        surveyAnswers
      );
      for (const item of optionItems) {
        totalFeeAmount += item.subtotal;
        tierBreakdown.push(item);
      }
    }
  }

  const updatedAtIso = parseOptionalTimestampToIso(responseRow?.updatedAt);

  const presentMemberCount = mode === "rsvp" ? presentMembers.length : 0;
  const companionCount = mode === "rsvp" ? effectiveCompanions.length : 0;

  const resolvedLabel = responseRow?.householdLabel || unit.householdLabel;
  const resolvedSortKana =
    unit.sortKana || resolveHouseholdSortKana({ householdLabel: resolvedLabel });

  return {
    responseId: responseRow?.id || null,
    householdKey: unit.householdKey,
    householdLabel: resolvedLabel,
    sortKana: resolvedSortKana,
    sortCategory: unit.sortCategory,
    isAllOnLeave: unit.isAllOnLeave,
    hasResponded,
    overallState,
    memberEntries,
    companions: rawCompanions,
    dateVotes,
    surveyAnswers,
    comment,
    feePaid,
    paymentStatus,
    paymentMethod,
    payerNote,
    paymentReportedAtIso,
    paymentReportedByName,
    paymentConfirmedAtIso,
    paymentConfirmedByName,
    presentMemberCount,
    companionCount,
    totalHeadcount: presentMemberCount + companionCount,
    totalFeeAmount,
    tierBreakdown,
    updatedByName: responseRow?.updatedByName || null,
    updatedAtIso,
  };
}

/**
 * 既存の回答レコード群と現在の世帯マスタを突合して全世帯ビュー＋全体サマリーを算出する。
 * 親子関係が後から追加・変更された場合でも entityId の一致により既存回答を自動引き当てし、
 * マスタ外の孤立回答も欠落させず保持する（ただし `includeStaff: false` 時は単独スタッフを除外）。
 * 回答一覧（`households`）はあいうえお順（五十音順）に整列される。
 */
export function buildSpecialEventHouseholdsAndSummary(params: {
  units: readonly TeamHouseholdUnit[];
  responseRows: readonly RawSpecialEventResponseRow[];
  mode: SpecialEventMode;
  includeStaff?: boolean;
  includePlayers?: boolean;
  excludedStaffHouseholdKeys?: Iterable<string>;
  excludedPlayerHouseholdKeys?: Iterable<string>;
  allowCompanions: boolean;
  useFeeCalculation: boolean;
  feeTiers: readonly SpecialEventFeeTier[];
  candidateDates: readonly SpecialEventCandidateDate[];
  questions: readonly SpecialEventQuestion[];
  paymentConfig?: SpecialEventPaymentConfig;
}): {
  households: HouseholdResponseView[];
  summary: SpecialEventAggregateSummary;
} {
  const {
    units,
    responseRows,
    mode,
    includeStaff = true,
    includePlayers = true,
    excludedStaffHouseholdKeys,
    excludedPlayerHouseholdKeys,
    allowCompanions,
    useFeeCalculation,
    feeTiers,
    candidateDates,
    questions,
    paymentConfig,
  } = params;

  const excludedStaffKeySet = new Set(excludedStaffHouseholdKeys || []);
  const excludedPlayerKeySet = new Set(excludedPlayerHouseholdKeys || []);
  const effectiveUnits = includeStaff
    ? units
    : units.filter((u) => u.sortCategory !== "staff");

  const unusedRowIds = new Set(responseRows.map((r) => r.id));
  const rowByKey = new Map(responseRows.map((r) => [r.householdKey, r]));

  const parsedEntriesByRowId = new Map<
    string,
    SpecialEventMemberAttendance[]
  >();
  for (const r of responseRows) {
    parsedEntriesByRowId.set(
      r.id,
      normalizeMemberAttendanceEntries(r.memberEntriesJson)
    );
  }

  const households: HouseholdResponseView[] = [];

  for (const unit of effectiveUnits) {
    let matchedRow: RawSpecialEventResponseRow | null =
      rowByKey.get(unit.householdKey) || null;

    if (!matchedRow) {
      const unitEntityKeys = new Set(
        unit.members.map((m) => `${m.entityType}:${m.entityId}`)
      );
      for (const r of responseRows) {
        if (!unusedRowIds.has(r.id)) continue;
        const entries = parsedEntriesByRowId.get(r.id) || [];
        if (
          entries.some((e) =>
            unitEntityKeys.has(`${e.entityType}:${e.entityId}`)
          )
        ) {
          matchedRow = r;
          break;
        }
      }
    }

    if (matchedRow) {
      unusedRowIds.delete(matchedRow.id);
    }

    households.push(
      computeHouseholdResponseView({
        unit,
        responseRow: matchedRow,
        mode,
        includePlayers,
        allowCompanions,
        useFeeCalculation,
        feeTiers,
        questions,
        paymentConfig,
      })
    );
  }

  // 万一どの現行世帯にもマッチしなかった回答済みレコードも保護して追加
  // （ただし `includeStaff: false` 時は単独スタッフ、`includePlayers: false` 時は選手単独回答を含めない）
  for (const r of responseRows) {
    if (!unusedRowIds.has(r.id)) continue;
    const savedEntries = parsedEntriesByRowId.get(r.id) || [];
    const isStaffOnlySaved =
      excludedStaffKeySet.has(r.householdKey) ||
      r.householdKey.startsWith("hh_self_") ||
      (savedEntries.length > 0 &&
        savedEntries.every((e) => e.roleGroup === "staff"));
    if (!includeStaff && isStaffOnlySaved) {
      continue;
    }
    const isPlayerOnlySaved =
      excludedPlayerKeySet.has(r.householdKey) ||
      r.householdKey.startsWith("ind_p_") ||
      (savedEntries.length > 0 &&
        savedEntries.every((e) => e.entityType === "player"));
    if (!includePlayers && isPlayerOnlySaved) {
      continue;
    }
    const filteredSavedEntries = includePlayers
      ? savedEntries
      : savedEntries.filter((e) => e.entityType !== "player");
    const fallbackLabel = r.householdLabel || "回答メンバー";
    const fallbackUnit: TeamHouseholdUnit = {
      householdKey: r.householdKey,
      householdLabel: fallbackLabel,
      sortKana: resolveHouseholdSortKana({ householdLabel: fallbackLabel }),
      sortCategory: isStaffOnlySaved ? "staff" : "family",
      isAllOnLeave: false,
      members: filteredSavedEntries.map((e) => ({
        entityType: e.entityType,
        entityId: e.entityId,
        name: e.name,
        roleGroup: e.roleGroup,
        defaultFeeTierId: e.entityType === "player" ? "player" : "adult",
      })),
    };
    households.push(
      computeHouseholdResponseView({
        unit: fallbackUnit,
        responseRow: r,
        mode,
        includePlayers,
        allowCompanions,
        useFeeCalculation,
        feeTiers,
        questions,
        paymentConfig,
      })
    );
  }

  // 回答一覧・LINE出力・CSV出力すべてであいうえお順（五十音順）を保証
  households.sort(compareHouseholdsByAiueo);

  // 集計計算
  let activeTargetHouseholdCount = 0;
  let respondedHouseholdCount = 0;
  let attendingHouseholdCount = 0;
  let absentHouseholdCount = 0;
  let unansweredHouseholdCount = 0;
  let presentMemberCount = 0;
  let companionCount = 0;
  let expectedFeeTotal = 0;
  let paidFeeTotal = 0;
  let paidHouseholdCount = 0;
  let unpaidAttendingHouseholdCount = 0;
  let reportedFeeTotal = 0;
  let reportedHouseholdCount = 0;
  let paypayReportedOrPaidCount = 0;
  let paypayConfirmedTotal = 0;
  let cashConfirmedTotal = 0;
  let otherConfirmedTotal = 0;

  const tierMemberCounts = new Map<string, number>();
  const tierCompanionCounts = new Map<string, number>();
  const dietaryNotes: SpecialEventDietaryNoteItem[] = [];

  for (const hh of households) {
    if (!hh.isAllOnLeave || hh.hasResponded) {
      activeTargetHouseholdCount++;
    }
    if (hh.hasResponded) {
      respondedHouseholdCount++;
    } else if (!hh.isAllOnLeave) {
      unansweredHouseholdCount++;
    }

    if (hh.overallState === "attending") {
      attendingHouseholdCount++;
    } else if (hh.overallState === "absent") {
      absentHouseholdCount++;
    }

    presentMemberCount += hh.presentMemberCount;
    companionCount += hh.companionCount;
    expectedFeeTotal += hh.totalFeeAmount;

    const isPayableRow =
      mode === "survey" ? hh.hasResponded : hh.overallState === "attending";

    if (isPayableRow && hh.totalFeeAmount > 0) {
      if (hh.paymentStatus === "confirmed") {
        paidHouseholdCount++;
        paidFeeTotal += hh.totalFeeAmount;
        if (hh.paymentMethod === "paypay") {
          paypayConfirmedTotal += hh.totalFeeAmount;
        } else if (hh.paymentMethod === "cash") {
          cashConfirmedTotal += hh.totalFeeAmount;
        } else {
          otherConfirmedTotal += hh.totalFeeAmount;
        }
      } else if (hh.paymentStatus === "reported") {
        reportedHouseholdCount++;
        reportedFeeTotal += hh.totalFeeAmount;
        unpaidAttendingHouseholdCount++;
      } else {
        unpaidAttendingHouseholdCount++;
      }
    } else if (hh.overallState === "attending" && hh.feePaid) {
      paidHouseholdCount++;
    }

    if (
      isPayableRow &&
      hh.paymentMethod === "paypay" &&
      (hh.paymentStatus === "reported" || hh.paymentStatus === "confirmed")
    ) {
      paypayReportedOrPaidCount++;
    }

    if (mode === "rsvp" && hh.overallState === "attending") {
      for (const m of hh.memberEntries) {
        if (m.status === "present") {
          tierMemberCounts.set(
            m.feeTierId,
            (tierMemberCounts.get(m.feeTierId) || 0) + 1
          );
          if (m.note) {
            dietaryNotes.push({
              householdLabel: hh.householdLabel,
              personLabel: m.name,
              note: m.note,
            });
          }
        }
      }
      for (const comp of hh.companions) {
        tierCompanionCounts.set(
          comp.feeTierId,
          (tierCompanionCounts.get(comp.feeTierId) || 0) + 1
        );
        if (comp.dietaryNote) {
          const compLabel = comp.name
            ? `${comp.name}（${comp.relationLabel}）`
            : comp.relationLabel;
          dietaryNotes.push({
            householdLabel: hh.householdLabel,
            personLabel: compLabel,
            note: comp.dietaryNote,
          });
        }
      }
    }
  }

  const tierTotals: SpecialEventTierTotalItem[] = [];
  if (mode !== "survey") {
    for (const tier of feeTiers) {
      const mCnt = tierMemberCounts.get(tier.id) || 0;
      const cCnt = tierCompanionCounts.get(tier.id) || 0;
      const totalCount = mCnt + cCnt;
      if (!tier.enabled && totalCount === 0) continue;
      const unitAmount = useFeeCalculation ? tier.amount : 0;
      tierTotals.push({
        tierId: tier.id,
        label: tier.label,
        unitAmount,
        memberCount: mCnt,
        companionCount: cCnt,
        totalCount,
        subtotalAmount: unitAmount * totalCount,
      });
    }
  }

  // 候補日アンケート集計
  const candidateSummaries: CandidateDateVoteSummary[] = candidateDates.map(
    (cand) => {
      let okCount = 0;
      let maybeCount = 0;
      let ngCount = 0;
      let estimatedHeadcount = 0;
      const okHouseholdLabels: string[] = [];
      const maybeHouseholdLabels: string[] = [];

      for (const hh of households) {
        const found = hh.dateVotes.find((v) => v.candidateId === cand.id);
        if (!found) continue;
        if (found.vote === "ok") {
          okCount++;
          okHouseholdLabels.push(hh.householdLabel);
          estimatedHeadcount +=
            found.headcountHint ?? Math.max(1, hh.memberEntries.length);
        } else if (found.vote === "maybe") {
          maybeCount++;
          maybeHouseholdLabels.push(hh.householdLabel);
          estimatedHeadcount +=
            found.headcountHint ?? Math.max(1, hh.memberEntries.length);
        } else {
          ngCount++;
        }
      }

      return {
        id: cand.id,
        dateStr: cand.dateStr,
        dateLabel: formatDateKeyToJaLabel(cand.dateStr) || cand.dateStr,
        startTime: cand.startTime,
        endTime: cand.endTime,
        note: cand.note,
        okCount,
        maybeCount,
        ngCount,
        estimatedHeadcount,
        okHouseholdLabels,
        maybeHouseholdLabels,
        isTopCandidate: false,
      };
    }
  );

  if (candidateSummaries.length > 0) {
    let bestScore = -1;
    for (const cs of candidateSummaries) {
      const score = cs.okCount * 1000 + cs.maybeCount * 10 + cs.estimatedHeadcount;
      if (cs.okCount + cs.maybeCount > 0 && score > bestScore) {
        bestScore = score;
      }
    }
    if (bestScore > 0) {
      for (const cs of candidateSummaries) {
        const score =
          cs.okCount * 1000 + cs.maybeCount * 10 + cs.estimatedHeadcount;
        if (score === bestScore) {
          cs.isTopCandidate = true;
        }
      }
    }
  }

  // カスタム設問の集計（出席または候補日参加可能、もしくは回答がある全世帯を対象）
  const questionSummaries: SurveyQuestionAnswerSummary[] = questions.map(
    (q) => {
      const optionMap = new Map<string, string[]>();
      for (const opt of q.options) {
        optionMap.set(opt, []);
      }
      const textAnswers: Array<{
        householdLabel: string;
        text: string;
        option?: string;
      }> = [];

      for (const hh of households) {
        if (!hh.hasResponded) continue;
        if (mode === "rsvp" && hh.overallState === "absent") continue;
        const ans = hh.surveyAnswers[q.id];
        if (!ans) continue;

        if (q.type === "text") {
          const textVal = Array.isArray(ans) ? ans.join(" / ") : ans;
          if (textVal.trim()) {
            textAnswers.push({
              householdLabel: hh.householdLabel,
              text: textVal.trim(),
            });
          }
        } else {
          const selected = Array.isArray(ans) ? ans : [ans];
          for (const opt of selected) {
            if (!opt) continue;
            const list = optionMap.get(opt) || [];
            list.push(hh.householdLabel);
            optionMap.set(opt, list);
          }
          if (q.type === "single" && typeof ans === "string") {
            const freeText = getSurveyFreeTextValueForQuestion(q, hh.surveyAnswers);
            if (freeText) {
              textAnswers.push({
                householdLabel: hh.householdLabel,
                text: freeText,
                option: ans,
              });
            }
          }
        }
      }

      const optionCounts = Array.from(optionMap.entries()).map(
        ([option, labels]) => ({
          option,
          count: labels.length,
          householdLabels: labels,
        })
      );

      return {
        questionId: q.id,
        title: q.title,
        type: q.type,
        required: q.required,
        optionCounts,
        textAnswers,
      };
    }
  );

  return {
    households,
    summary: {
      totalHouseholdCount: households.length,
      activeTargetHouseholdCount,
      respondedHouseholdCount,
      attendingHouseholdCount,
      absentHouseholdCount,
      unansweredHouseholdCount,
      presentMemberCount,
      companionCount,
      totalHeadcount: presentMemberCount + companionCount,
      expectedFeeTotal,
      paidFeeTotal,
      paidHouseholdCount,
      unpaidAttendingHouseholdCount,
      reportedFeeTotal,
      reportedHouseholdCount,
      paypayReportedOrPaidCount,
      paypayConfirmedTotal,
      cashConfirmedTotal,
      otherConfirmedTotal,
      tierTotals,
      candidateSummaries,
      questionSummaries,
      dietaryNotes,
    },
  };
}

export function resolveVenueSiteLabel(rawUrl?: string | null): string {
  const cleaned = (rawUrl || "").trim();
  if (!cleaned) return "お店・会場サイト";
  try {
    const host = new URL(cleaned).hostname.toLowerCase();
    if (host.includes("tabelog.com")) return "食べログ";
    if (host.includes("hotpepper.jp")) return "ホットペッパー";
    if (host.includes("gnavi.co.jp")) return "ぐるなび";
    if (host.includes("ikyu.com")) return "一休.com";
    if (host.includes("retty.me")) return "Retty";
    if (host.includes("hitosara.com")) return "ヒトサラ";
    if (host.includes("instagram.com")) return "Instagram";
  } catch {
    // ignore URL parse error
  }
  return "お店・会場サイト";
}

export function resolveSpecialEventShareMapUrl(
  rawUrl?: string | null,
  fallbackLocation?: string | null
): string {
  const cleaned = normalizeRawMapUrlInput(rawUrl);
  if (!cleaned) return "";
  if (cleaned.includes("/maps/embed")) {
    const target =
      extractDirectionsTargetFromUrl(cleaned) ||
      (fallbackLocation || "").trim();
    if (target) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        target
      )}`;
    }
    return "https://maps.google.com";
  }
  return cleaned;
}

/**
 * 📢 グループLINE向け：イベント案内＆出欠・アンケート回答依頼テキスト生成
 */
export function buildSpecialEventAnnouncementLineText(params: {
  event: SpecialEventDetailItem;
  teamName: string;
  pageUrl?: string;
  includeUnansweredList?: boolean;
}): string {
  const { event, teamName, pageUrl, includeUnansweredList } = params;
  const cat = getSpecialEventCategoryMeta(event.category);
  const unitMeta = getSpecialEventResponseUnitMeta(event.responseUnit);
  const lines: string[] = [];
  const cleanVenueSiteUrl = (event.venueSiteUrl || "").trim();
  const venueSiteLabel = resolveVenueSiteLabel(cleanVenueSiteUrl);
  const shareMapUrl = resolveSpecialEventShareMapUrl(
    event.locationUrl,
    event.location
  );

  const groupPrefix = event.groupTitle ? `【${event.groupTitle}】` : "";
  lines.push(`${cat.icon} 【${teamName}】${groupPrefix}${event.title}`);
  lines.push("━━━━━━━━━━━━━━");

  if (event.mode === "survey") {
    lines.push("📋 アンケート回答を受付中です！");
    lines.push(`${unitMeta.icon} 回答単位: ${unitMeta.label}`);
    if (event.questions.length > 0) {
      lines.push("");
      lines.push(`■ アンケート設問（全${event.questions.length}問）`);
      event.questions.forEach((q, idx) => {
        lines.push(`Q${idx + 1}. ${q.title}${q.required ? "（必須）" : ""}`);
      });
    }
  } else if (event.mode === "date_poll") {
    lines.push("🗳️ 現在、開催候補日のご都合アンケートを受付中です！");
    if (event.location) {
      lines.push(`📍 会場予定: ${event.location}`);
    }
    if (cleanVenueSiteUrl) {
      lines.push(`🍴 ${venueSiteLabel}: ${cleanVenueSiteUrl}`);
    }
    if (shareMapUrl && shareMapUrl !== cleanVenueSiteUrl) {
      lines.push(`🗺️ 地図・会場: ${shareMapUrl}`);
    }
    if (event.candidateDates.length > 0) {
      lines.push("");
      lines.push("■ 候補日一覧");
      for (const c of event.candidateDates) {
        const dLabel = formatDateKeyToJaLabel(c.dateStr) || c.dateStr;
        const tLabel = buildSpecialEventTimeRangeLabel(c.startTime, c.endTime);
        lines.push(`・${dLabel} ${tLabel}${c.note ? `（${c.note}）` : ""}`);
      }
    }
  } else {
    const dLabel = event.eventDateLabel || event.eventDate || "日程調整中";
    lines.push(`📅 日時: ${dLabel} ${event.timeRangeLabel}`);
    if (event.location) {
      lines.push(`📍 会場: ${event.location}`);
    }
    if (cleanVenueSiteUrl) {
      lines.push(`🍴 ${venueSiteLabel}: ${cleanVenueSiteUrl}`);
    }
    if (shareMapUrl && shareMapUrl !== cleanVenueSiteUrl) {
      lines.push(`🗺️ 地図・会場: ${shareMapUrl}`);
    }
  }

  const targetAudienceMeta = formatSpecialEventTargetAudienceSummary({
    mode: event.mode,
    responseUnit: event.responseUnit,
    includeStaff: event.includeStaff,
    includePlayers: event.includePlayers,
  });
  if (event.mode === "survey" && event.responseUnit === "player") {
    lines.push("⚾ 対象: 在籍選手（保護者がお子様分を代理回答できます）");
  } else if (targetAudienceMeta.tone !== "all") {
    lines.push(`${targetAudienceMeta.icon} 対象: ${targetAudienceMeta.fullLabel}`);
  }

  const announceInterimLabel =
    event.interimDeadlineDateLabel || event.interimDeadlineDate || null;
  const announceFinalLabel =
    event.deadlineDateLabel || event.deadlineDate || null;
  if (announceInterimLabel && announceFinalLabel) {
    lines.push(
      `📌 中間回答期限: ${announceInterimLabel} まで（一次集計・仮予約）`
    );
    lines.push(`⏰ 最終回答期限: ${announceFinalLabel} まで（最終日）`);
  } else if (announceInterimLabel) {
    lines.push(`📌 中間回答期限: ${announceInterimLabel} まで`);
  } else if (announceFinalLabel) {
    lines.push(`⏰ 最終回答期限: ${announceFinalLabel} まで`);
  }

  if (event.useFeeCalculation && (event.mode === "rsvp" || event.mode === "survey")) {
    const activeTiers =
      event.mode === "rsvp" ? event.feeTiers.filter((t) => t.enabled) : [];
    const baseFee =
      event.mode === "survey"
        ? Math.max(0, Math.round(event.paymentConfig?.surveyBaseFeeAmount || 0))
        : 0;
    const optionFeeLines: string[] = [];
    for (const q of event.questions) {
      if (!q.optionFees) continue;
      for (const opt of q.options) {
        const amt = Number(q.optionFees[opt] ?? 0);
        if (Number.isFinite(amt) && amt > 0) {
          optionFeeLines.push(
            `・${q.title}（${opt}）: ${Math.round(amt).toLocaleString()}円`
          );
        }
      }
    }

    if (activeTiers.length > 0 || baseFee > 0 || optionFeeLines.length > 0) {
      lines.push("");
      lines.push(event.mode === "survey" ? "💰 集金について" : "💰 会費（区分別）");
      for (const t of activeTiers) {
        lines.push(
          `・${t.label}: ${
            t.amount === 0 ? "無料" : `${t.amount.toLocaleString()}円`
          }`
        );
      }
      if (baseFee > 0) {
        lines.push(`・基本金額: ${baseFee.toLocaleString()}円`);
      }
      for (const optLine of optionFeeLines) {
        lines.push(optLine);
      }
    }

    const pCfg = event.paymentConfig;
    if (pCfg) {
      const methodText = pCfg.allowedMethods
        .map((m) => getSpecialEventPaymentMethodMeta(m).label)
        .join("・");
      if (methodText) {
        lines.push(`💳 支払方法: ${methodText}`);
      }
      if (pCfg.paymentStartDate && pCfg.paymentDueDate) {
        const startLabel =
          formatDateKeyToJaLabel(pCfg.paymentStartDate) || pCfg.paymentStartDate;
        const dueLabel =
          formatDateKeyToJaLabel(pCfg.paymentDueDate) || pCfg.paymentDueDate;
        if (pCfg.paymentStartDate === pCfg.paymentDueDate) {
          lines.push(`🗓️ 支払期限: ${dueLabel} まで`);
        } else {
          lines.push(`🗓️ 集金期間（支払期限）: ${startLabel}〜${dueLabel}`);
        }
      } else if (pCfg.paymentDueDate) {
        lines.push(
          `🗓️ 支払期限: ${
            formatDateKeyToJaLabel(pCfg.paymentDueDate) || pCfg.paymentDueDate
          } まで`
        );
      } else if (pCfg.paymentStartDate) {
        lines.push(
          `🗓️ 集金開始日: ${
            formatDateKeyToJaLabel(pCfg.paymentStartDate) || pCfg.paymentStartDate
          }〜`
        );
      }
      if (pCfg.paymentCollectionTiming === "after_deadline") {
        lines.push(
          "💡 お支払いは回答締切後の「集金期間」に受付開始となります"
        );
      }
      if (pCfg.paypayEnabled) {
        const ppTarget = pCfg.paypayDisplayName
          ? `（受取先: ${pCfg.paypayDisplayName}）`
          : "";
        lines.push(
          pCfg.paymentCollectionTiming === "after_deadline"
            ? `📱 PayPay送金に対応しています${ppTarget}（回答締切後の集金期間から送金・支払申告できます）`
            : `📱 PayPay送金に対応しています${ppTarget} — 回答後に画面から送金・支払申告できます`
        );
      }
      if (pCfg.paymentGuide) {
        lines.push(`💬 お支払い案内: ${pCfg.paymentGuide}`);
      }
    }
  }

  if (event.allowCompanions && event.mode === "rsvp") {
    lines.push("");
    lines.push(
      event.includePlayers === false
        ? "👨‍👩‍👧‍👦 同伴ご家族も一緒に登録できます！"
        : "👨‍👩‍👧‍👦 選手・保護者様に加えて、ご兄弟・幼児などの同伴ご家族も一緒に登録できます！"
    );
  }

  if (event.importantNotice?.trim()) {
    lines.push("");
    lines.push(`⚠️ 注意事項・特記事項:\n${event.importantNotice.trim()}`);
  }

  if (event.description) {
    lines.push("");
    lines.push(`📝 ご案内・連絡事項:\n${event.description}`);
  }

  if (event.resultsVisibility === "selected_members") {
    lines.push("");
    lines.push(
      "🔒 回答内容・集計は作成者および指定されたメンバーのみ参照できます（他のメンバーには非公開です）"
    );
  } else if (event.resultsVisibility === "managers_only") {
    lines.push("");
    lines.push(
      "🛡️ 回答内容・集計は管理者・幹事のみ参照できます（他のメンバーには非公開です）"
    );
  }

  if (includeUnansweredList && event.canViewResults !== false) {
    const unanswered = event.households
      .filter((h) => !h.hasResponded && !h.isAllOnLeave)
      .map((h) => h.householdLabel);
    if (unanswered.length > 0) {
      lines.push("");
      lines.push(
        `🙏 未回答（${unanswered.length}${unitMeta.countSuffix}）:\n${unanswered.join(
          "、"
        )}`
      );
    }
  }

  if (pageUrl) {
    lines.push("");
    lines.push(
      event.mode === "survey"
        ? `📲 アンケートの回答はこちら:\n${pageUrl}`
        : `📲 出欠・アンケートの回答はこちら:\n${pageUrl}`
    );
  }

  return lines.join("\n");
}

/**
 * 💰 グループLINE向け：締切後の集金期間・お支払い案内・未申告リマインドテキスト生成
 */
export function buildSpecialEventCollectionLineText(params: {
  event: SpecialEventDetailItem;
  teamName: string;
  pageUrl?: string;
  includeUnpaidList?: boolean;
}): string {
  const { event, teamName, pageUrl, includeUnpaidList } = params;
  const cat = getSpecialEventCategoryMeta(event.category);
  const unitMeta = getSpecialEventResponseUnitMeta(event.responseUnit);
  const pCfg = sanitizeSpecialEventPaymentConfig(event.paymentConfig);
  const groupPrefix = event.groupTitle ? `【${event.groupTitle}】` : "";
  const lines: string[] = [];

  lines.push(`${cat.icon} 💰 【集金のご案内】${groupPrefix}${event.title}（${teamName}）`);
  lines.push("━━━━━━━━━━━━━━");
  lines.push(
    event.status === "closed"
      ? "回答受付を締め切りました。ご参加・お申し込みの皆様はお支払いをお願いいたします！"
      : "お支払いのご案内です！"
  );

  if (event.mode === "rsvp") {
    const dLabel = event.eventDateLabel || event.eventDate || "日程調整中";
    lines.push(`📅 開催日時: ${dLabel} ${event.timeRangeLabel}`.trimEnd());
    if (event.location) {
      lines.push(`📍 会場: ${event.location}`);
    }
  }

  const periodLabel = formatSpecialEventPaymentPeriodLabel(pCfg);
  if (periodLabel) {
    if (pCfg.paymentStartDate && pCfg.paymentDueDate) {
      lines.push(`🗓️ 集金期間: ${periodLabel}`);
    } else if (pCfg.paymentStartDate) {
      lines.push(`🗓️ 集金開始日: ${periodLabel}`);
    } else {
      lines.push(`🗓️ 支払期限: ${periodLabel}`);
    }
  }

  const methodText = pCfg.allowedMethods
    .map((m) => getSpecialEventPaymentMethodMeta(m).label)
    .join("・");
  if (methodText) {
    lines.push(`💳 支払方法: ${methodText}`);
  }

  if (pCfg.paypayEnabled) {
    lines.push("");
    lines.push("📱 PayPay送金先（手数料0円）");
    if (pCfg.paypayDisplayName) {
      lines.push(`・受取人: ${pCfg.paypayDisplayName}`);
    }
    if (pCfg.paypayId) {
      lines.push(`・PayPay ID: ${pCfg.paypayId}`);
    }
    if (pCfg.paypayLinkUrl) {
      lines.push(`・送金リンク: ${pCfg.paypayLinkUrl}`);
    }
    lines.push("※ 送金後、下のURLから「支払済を申告する」をタップしてください");
  }

  if (pCfg.paymentGuide) {
    lines.push("");
    lines.push(`💬 お支払い案内:\n${pCfg.paymentGuide}`);
  }

  if (event.canViewResults !== false) {
    const payableHouseholds = event.households.filter(
      (hh) =>
        hh.hasResponded &&
        hh.totalFeeAmount > 0 &&
        (event.mode === "survey" || hh.overallState === "attending")
    );
    if (payableHouseholds.length > 0 || event.summary.expectedFeeTotal > 0) {
      const waitPart =
        event.summary.reportedHouseholdCount > 0
          ? `（確認待ち ${event.summary.reportedHouseholdCount}件）`
          : "";
      lines.push("");
      lines.push(
        `📊 集金状況: 受領済 ${event.summary.paidHouseholdCount}/${payableHouseholds.length}${unitMeta.countSuffix}${waitPart}`
      );
      lines.push(
        `💰 予定総額: ${event.summary.expectedFeeTotal.toLocaleString()}円（受領済 ${event.summary.paidFeeTotal.toLocaleString()}円）`
      );
    }

    if (includeUnpaidList) {
      const unpaidList = payableHouseholds.filter(
        (hh) => hh.paymentStatus === "unpaid"
      );
      if (unpaidList.length > 0) {
        lines.push("");
        lines.push(
          `🙏 未申告（未払い）の方（${unpaidList.length}${unitMeta.countSuffix}）:`
        );
        for (const hh of unpaidList) {
          lines.push(
            `・${hh.householdLabel}（${hh.totalFeeAmount.toLocaleString()}円）`
          );
        }
      }
    }
  }

  if (pageUrl) {
    lines.push("");
    lines.push(`📲 PayPay送金・支払申告はこちら:\n${pageUrl}`);
  }

  return lines.join("\n");
}

/**
 * 📢 グループLINE向け：1つの「くくり」内の複数アンケートを一括案内するテキスト生成
 */
export function buildSpecialEventGroupAnnouncementLineText(params: {
  groupTitle: string;
  events: readonly SpecialEventDetailItem[];
  teamName: string;
  pageUrl?: string;
}): string {
  const { groupTitle, events, teamName, pageUrl } = params;
  const openEvents = events.filter((e) => e.status === "open");
  const targetEvents = openEvents.length > 0 ? openEvents : events;

  const lines: string[] = [];
  lines.push(`📋 【${teamName}】${groupTitle}（全${targetEvents.length}件）`);
  lines.push("━━━━━━━━━━━━━━");
  lines.push("以下のアンケート・行事へのご回答をお願いいたします！");
  lines.push("");

  targetEvents.forEach((ev, idx) => {
    const unitMeta = getSpecialEventResponseUnitMeta(ev.responseUnit);
    const modeTag =
      ev.mode === "survey"
        ? `アンケート/${unitMeta.shortLabel}`
        : ev.mode === "date_poll"
        ? "日程調整"
        : "出欠確認";
    const deadlineText = formatSpecialEventCompactDeadline(ev);
    lines.push(`${idx + 1}. ${ev.title}（${modeTag}）`);
    const metaParts: string[] = [];
    if (ev.mode === "survey") {
      metaParts.push(`${ev.questions.length}問`);
    } else if (ev.eventDateLabel) {
      metaParts.push(`開催 ${ev.eventDateLabel}`);
    }
    if (ev.resultsVisibility !== "all") {
      metaParts.push("🔒 結果非公開");
    } else if (ev.canViewResults !== false) {
      metaParts.push(
        `回答 ${ev.summary.respondedHouseholdCount}/${ev.summary.activeTargetHouseholdCount}${unitMeta.countSuffix}`
      );
    }
    if (deadlineText) metaParts.push(deadlineText);
    lines.push(`　└ ${metaParts.join(" ・ ")}`);
  });

  if (pageUrl) {
    lines.push("");
    lines.push(`📲 まとめて回答・確認はこちら:\n${pageUrl}`);
  }

  return lines.join("\n");
}

/**
 * 📊 幹事・お店予約・全体報告向け：集計サマリーテキスト生成
 */
export function buildSpecialEventSummaryLineText(params: {
  event: SpecialEventDetailItem;
  teamName: string;
  includeHouseholdDetails?: boolean;
}): string {
  const { event, teamName, includeHouseholdDetails = true } = params;
  const cat = getSpecialEventCategoryMeta(event.category);
  const unitMeta = getSpecialEventResponseUnitMeta(event.responseUnit);
  const { summary } = event;
  const lines: string[] = [];

  const summaryInterimLabel =
    event.interimDeadlineDateLabel || event.interimDeadlineDate || null;
  const summaryFinalLabel =
    event.deadlineDateLabel || event.deadlineDate || null;
  const appendSummaryDeadlineLine = () => {
    const targetMeta = formatSpecialEventTargetAudienceSummary({
      mode: event.mode,
      responseUnit: event.responseUnit,
      includeStaff: event.includeStaff,
      includePlayers: event.includePlayers,
    });
    if (targetMeta.tone !== "all") {
      lines.push(`${targetMeta.icon} 対象: ${targetMeta.fullLabel}`);
    }
    if (summaryInterimLabel && summaryFinalLabel) {
      lines.push(
        `⏰ 回答期限: 中間 ${summaryInterimLabel} ／ 最終 ${summaryFinalLabel}`
      );
    } else if (summaryInterimLabel) {
      lines.push(`📌 中間回答期限: ${summaryInterimLabel} まで`);
    } else if (summaryFinalLabel) {
      lines.push(`⏰ 最終回答期限: ${summaryFinalLabel} まで`);
    }
  };

  lines.push(`${cat.icon} 【集計状況】${event.title}（${teamName}）`);
  lines.push("━━━━━━━━━━━━━━");

  if (event.status === "closed") {
    lines.push(
      event.useFeeCalculation && event.mode !== "date_poll"
        ? "📌 状態: 回答締切・集金期間中"
        : "📌 状態: 回答締切済"
    );
  } else if (event.status === "archived") {
    lines.push("📌 状態: 終了");
  }
  if (event.useFeeCalculation && event.mode !== "date_poll") {
    const periodLabel = formatSpecialEventPaymentPeriodLabel(event.paymentConfig);
    if (periodLabel) {
      lines.push(`🗓️ 集金期間: ${periodLabel}`);
    }
  }

  if (event.mode === "survey") {
    lines.push(
      `📊 回答状況: ${summary.respondedHouseholdCount}/${summary.activeTargetHouseholdCount} ${unitMeta.countSuffix}回答済（未回答 ${summary.unansweredHouseholdCount}${unitMeta.countSuffix}）`
    );
    lines.push(`${unitMeta.icon} 回答単位: ${unitMeta.label}`);
    appendSummaryDeadlineLine();
    if (event.useFeeCalculation) {
      const reportedPart =
        summary.reportedFeeTotal > 0
          ? ` / 申告済確認待: ${summary.reportedFeeTotal.toLocaleString()}円`
          : "";
      lines.push(
        `💰 集金予定総額: ${summary.expectedFeeTotal.toLocaleString()}円（受領済: ${summary.paidFeeTotal.toLocaleString()}円${reportedPart}）`
      );
    }
  } else if (event.mode === "date_poll") {
    lines.push(
      `📊 回答状況: ${summary.respondedHouseholdCount}/${summary.activeTargetHouseholdCount} 世帯回答済`
    );
    appendSummaryDeadlineLine();
    lines.push("");
    lines.push("■ 候補日ごとの集計");
    for (const cs of summary.candidateSummaries) {
      const crown = cs.isTopCandidate ? "👑 " : "・";
      const tLabel = buildSpecialEventTimeRangeLabel(cs.startTime, cs.endTime);
      lines.push(
        `${crown}${cs.dateLabel} ${tLabel}: ◯${cs.okCount} / △${cs.maybeCount} / ×${cs.ngCount}（予定計 約${cs.estimatedHeadcount}名）`
      );
    }
  } else {
    const dLabel = event.eventDateLabel || event.eventDate || "未定";
    lines.push(`📅 日時: ${dLabel} ${event.timeRangeLabel}`);
    if (event.location) {
      lines.push(`📍 会場: ${event.location}`);
    }
    const cleanVenueSiteUrl = (event.venueSiteUrl || "").trim();
    if (cleanVenueSiteUrl) {
      lines.push(
        `🍴 ${resolveVenueSiteLabel(cleanVenueSiteUrl)}: ${cleanVenueSiteUrl}`
      );
    }
    const shareMapUrl = resolveSpecialEventShareMapUrl(
      event.locationUrl,
      event.location
    );
    if (shareMapUrl && shareMapUrl !== cleanVenueSiteUrl) {
      lines.push(`🗺️ 地図・会場: ${shareMapUrl}`);
    }
    appendSummaryDeadlineLine();
    lines.push(
      `👥 参加総人数: 計 ${summary.totalHeadcount} 名（出席 ${summary.attendingHouseholdCount}世帯 / 欠席 ${summary.absentHouseholdCount}世帯 / 未回答 ${summary.unansweredHouseholdCount}世帯）`
    );
    if (summary.companionCount > 0) {
      lines.push(
        `　└ 登録メンバー ${summary.presentMemberCount}名 ＋ ご兄弟・同伴家族 ${summary.companionCount}名`
      );
    }

    const nonZeroTiers = summary.tierTotals.filter((t) => t.totalCount > 0);
    if (nonZeroTiers.length > 0) {
      lines.push("");
      lines.push("■ 区分別の人数内訳（お店予約用）");
      for (const t of nonZeroTiers) {
        const feePart = event.useFeeCalculation
          ? `（@${t.unitAmount.toLocaleString()}円 ＝ ${t.subtotalAmount.toLocaleString()}円）`
          : "";
        lines.push(`・${t.label}: ${t.totalCount}名${feePart}`);
      }
    }

    if (event.useFeeCalculation) {
      const reportedPart =
        summary.reportedFeeTotal > 0
          ? ` / 申告済確認待: ${summary.reportedFeeTotal.toLocaleString()}円`
          : "";
      lines.push(
        `💰 会費合計予定額: ${summary.expectedFeeTotal.toLocaleString()}円（集金済: ${summary.paidFeeTotal.toLocaleString()}円${reportedPart}）`
      );
    }
  }

  if (event.importantNotice?.trim()) {
    lines.push("");
    lines.push(`⚠️ 注意事項・特記事項:\n${event.importantNotice.trim()}`);
  }

  if (summary.questionSummaries.length > 0) {
    lines.push("");
    lines.push("■ アンケート集計");
    for (const qs of summary.questionSummaries) {
      lines.push(`【${qs.title}】`);
      if (qs.type === "text") {
        if (qs.textAnswers.length === 0) {
          lines.push("　（回答なし）");
        } else {
          for (const ta of qs.textAnswers) {
            lines.push(`　・${ta.householdLabel}: ${ta.text}`);
          }
        }
      } else {
        for (const oc of qs.optionCounts) {
          if (oc.count === 0) continue;
          lines.push(`　・${oc.option}: ${oc.count}件`);
          const optNotes = qs.textAnswers.filter(
            (ta) => ta.option === oc.option && ta.text.trim()
          );
          for (const note of optNotes) {
            lines.push(`　　└ ${note.householdLabel}: ${note.text}`);
          }
        }
      }
    }
  }

  if (summary.dietaryNotes.length > 0) {
    lines.push("");
    lines.push("■ 個別メモ・配慮事項");
    for (const dn of summary.dietaryNotes) {
      lines.push(`・${dn.householdLabel}（${dn.personLabel}）: ${dn.note}`);
    }
  }

  if (includeHouseholdDetails && event.mode === "survey") {
    const respondedList = event.households.filter((h) => h.hasResponded);
    if (respondedList.length > 0) {
      lines.push("");
      lines.push(`■ 回答一覧（${respondedList.length}${unitMeta.countSuffix}）`);
      for (const hh of respondedList) {
        const ansParts = event.questions
          .map((q) => {
            const str = formatSurveyQuestionAnswerDisplay(q, hh.surveyAnswers);
            return str ? `${q.title}:${str}` : "";
          })
          .filter(Boolean);
        const feeText =
          event.useFeeCalculation && hh.totalFeeAmount > 0
            ? ` / ${hh.totalFeeAmount.toLocaleString()}円${
                hh.paymentStatus === "confirmed"
                  ? "[済]"
                  : hh.paymentStatus === "reported"
                  ? "[申告済]"
                  : "[未]"
              }`
            : "";
        lines.push(
          `・${hh.householdLabel}: ${ansParts.join(" ／ ") || "回答済"}${feeText}${
            hh.comment ? `（${hh.comment}）` : ""
          }`
        );
      }
    }
  } else if (includeHouseholdDetails && event.mode === "rsvp") {
    const attendingList = event.households.filter(
      (h) => h.overallState === "attending"
    );
    if (attendingList.length > 0) {
      lines.push("");
      lines.push("■ 出席世帯・人数一覧");
      for (const hh of attendingList) {
        const names = [
          ...hh.memberEntries
            .filter((m) => m.status === "present")
            .map((m) => m.name),
          ...hh.companions.map((c) =>
            c.name ? `${c.name}(${c.relationLabel})` : c.relationLabel
          ),
        ];
        const feeText = event.useFeeCalculation
          ? ` / ${hh.totalFeeAmount.toLocaleString()}円${
              hh.paymentStatus === "confirmed"
                ? "[済]"
                : hh.paymentStatus === "reported"
                ? "[申告済]"
                : ""
            }`
          : "";
        lines.push(
          `・${hh.householdLabel}: 計${hh.totalHeadcount}名（${names.join(
            "、"
          )}）${feeText}`
        );
      }
    }
  }

  return lines.join("\n");
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const s = String(val ?? "");
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

/**
 * 📥 幹事・会計用 CSV エクスポート文字列生成（UTF-8 BOMは呼び出し側で付与可）
 */
export function buildSpecialEventCsvContent(
  event: SpecialEventDetailItem
): string {
  const questionHeaders = event.questions.map((q) => q.title);

  if (event.mode === "survey") {
    const isIndividual = event.responseUnit !== "household";
    const headerRow = [
      isIndividual ? "氏名" : "世帯・氏名",
      ...(isIndividual ? ["区分"] : []),
      "回答状態",
      ...questionHeaders,
      ...(event.useFeeCalculation
        ? ["集金額(円)", "集金状況", "支払方法", "支払メモ"]
        : []),
      "連絡メモ",
    ];
    const rows: string[][] = [headerRow.map(escapeCsvCell)];
    for (const hh of event.households) {
      const stateLabel = !hh.hasResponded
        ? hh.isAllOnLeave
          ? "休部中"
          : "未回答"
        : "回答済";
      const roleGroup = hh.memberEntries[0]?.roleGroup;
      const roleLabel =
        roleGroup === "player"
          ? "選手"
          : roleGroup === "mother" || roleGroup === "father"
          ? "保護者"
          : "スタッフ";
      const qCells = event.questions.map((q) =>
        formatSurveyQuestionAnswerDisplay(q, hh.surveyAnswers)
      );
      const feeCells: Array<string | number> = event.useFeeCalculation
        ? [
            hh.hasResponded ? hh.totalFeeAmount : 0,
            !hh.hasResponded || hh.totalFeeAmount === 0
              ? "-"
              : hh.paymentStatus === "confirmed"
              ? "集金済"
              : hh.paymentStatus === "reported"
              ? "申告済(確認待)"
              : "未集金",
            hh.hasResponded && hh.paymentMethod
              ? getSpecialEventPaymentMethodMeta(hh.paymentMethod).shortLabel
              : "",
            hh.hasResponded ? hh.payerNote || "" : "",
          ]
        : [];
      const row: Array<string | number> = [
        hh.householdLabel,
        ...(isIndividual ? [roleLabel] : []),
        stateLabel,
        ...qCells,
        ...feeCells,
        hh.comment,
      ];
      rows.push(row.map(escapeCsvCell));
    }
    return rows.map((r) => r.join(",")).join("\r\n");
  }

  const tierHeaders = event.feeTiers
    .filter((t) => t.enabled)
    .map((t) => `${t.label}(名)`);

  const headerRow = [
    "世帯・氏名",
    "回答状態",
    "出席メンバー",
    "兄弟・同伴家族",
    "合計人数",
    ...tierHeaders,
    ...(event.useFeeCalculation
      ? ["会費合計(円)", "集金状況", "支払方法", "支払メモ"]
      : []),
    ...questionHeaders,
    "連絡メモ",
  ];

  const rows: string[][] = [headerRow.map(escapeCsvCell)];
  const enabledTiers = event.feeTiers.filter((t) => t.enabled);

  for (const hh of event.households) {
    const stateLabel = !hh.hasResponded
      ? hh.isAllOnLeave
        ? "休部中"
        : "未回答"
      : hh.overallState === "attending"
      ? "出席"
      : hh.overallState === "absent"
      ? "欠席"
      : "未定";

    const presentNames = hh.memberEntries
      .filter((m) => m.status === "present")
      .map((m) => (m.note ? `${m.name}(${m.note})` : m.name))
      .join(" / ");

    const tierById = new Map(event.feeTiers.map((t) => [t.id, t.label]));
    const companionTexts = hh.companions
      .map((c) => {
        const tName = tierById.get(c.feeTierId) || c.feeTierId;
        const base = c.name
          ? `${c.name}[${c.relationLabel}・${tName}]`
          : `${c.relationLabel}[${tName}]`;
        return c.dietaryNote ? `${base}(${c.dietaryNote})` : base;
      })
      .join(" / ");

    const tierCountCells = enabledTiers.map((tier) => {
      const found = hh.tierBreakdown.find((b) => b.tierId === tier.id);
      return String(found?.count ?? 0);
    });

    const qCells = event.questions.map((q) =>
      formatSurveyQuestionAnswerDisplay(q, hh.surveyAnswers)
    );

    const row: Array<string | number> = [
      hh.householdLabel,
      stateLabel,
      presentNames,
      companionTexts,
      hh.totalHeadcount,
      ...tierCountCells,
      ...(event.useFeeCalculation
        ? [
            hh.totalFeeAmount,
            hh.overallState === "attending"
              ? hh.paymentStatus === "confirmed"
                ? "集金済"
                : hh.paymentStatus === "reported"
                ? "申告済(確認待)"
                : "未集金"
              : "-",
            hh.overallState === "attending" && hh.paymentMethod
              ? getSpecialEventPaymentMethodMeta(hh.paymentMethod).shortLabel
              : "",
            hh.overallState === "attending" ? hh.payerNote || "" : "",
          ]
        : []),
      ...qCells,
      hh.comment,
    ];

    rows.push(row.map(escapeCsvCell));
  }

  return rows.map((r) => r.join(",")).join("\r\n");
}

/**
 * 🌟 体験デモチーム（`demo-team`）用の初期サンプルデータ生成
 */
export function buildDemoSpecialEventsBundle(): {
  events: SpecialEventDetailItem[];
  hubSummaries: HubSpecialEventSummary[];
  myHouseholdKey: string;
  viewerCandidates: SpecialEventViewerCandidate[];
} {
  const demoUnits: TeamHouseholdUnit[] = [
    {
      householdKey: "hh_p_demo_1",
      householdLabel: "山田 家",
      sortCategory: "family",
      isAllOnLeave: false,
      members: [
        {
          entityType: "player",
          entityId: "demo-player-1",
          name: "山田 翔太",
          uniformNumber: "10",
          roleGroup: "player",
          defaultFeeTierId: "player",
        },
        {
          entityType: "member",
          entityId: "demo-mother-1",
          name: "山田 母",
          roleGroup: "mother",
          defaultFeeTierId: "adult",
        },
        {
          entityType: "member",
          entityId: "demo-father-1",
          name: "山田 父",
          roleGroup: "father",
          defaultFeeTierId: "adult",
        },
      ],
    },
    {
      householdKey: "hh_p_demo_2",
      householdLabel: "佐藤 家",
      sortCategory: "family",
      isAllOnLeave: false,
      members: [
        {
          entityType: "player",
          entityId: "demo-player-2",
          name: "佐藤 健太",
          uniformNumber: "1",
          roleGroup: "player",
          defaultFeeTierId: "player",
        },
        {
          entityType: "member",
          entityId: "demo-mother-2",
          name: "佐藤 母",
          roleGroup: "mother",
          defaultFeeTierId: "adult",
        },
      ],
    },
    {
      householdKey: "hh_p_demo_3",
      householdLabel: "鈴木 家",
      sortCategory: "family",
      isAllOnLeave: false,
      members: [
        {
          entityType: "player",
          entityId: "demo-player-3",
          name: "鈴木 陸",
          uniformNumber: "6",
          roleGroup: "player",
          defaultFeeTierId: "player",
        },
        {
          entityType: "member",
          entityId: "demo-mother-3",
          name: "鈴木 母",
          roleGroup: "mother",
          defaultFeeTierId: "adult",
        },
        {
          entityType: "member",
          entityId: "demo-father-3",
          name: "鈴木 父",
          roleGroup: "father",
          defaultFeeTierId: "adult",
        },
      ],
    },
    {
      householdKey: "hh_m_demo_coach",
      householdLabel: "高橋 監督",
      sortCategory: "staff",
      isAllOnLeave: false,
      members: [
        {
          entityType: "member",
          entityId: "demo-staff-1",
          name: "高橋 監督",
          roleGroup: "staff",
          defaultFeeTierId: "adult",
        },
      ],
    },
  ];

  const partyTiers = DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t }));
  const partyPaymentConfig: SpecialEventPaymentConfig = {
    allowedMethods: ["paypay", "cash"],
    surveyBaseFeeAmount: 0,
    paypayEnabled: true,
    paypayId: "iscore_demo_pay",
    paypayDisplayName: "会計 山田",
    paypayLinkUrl: "https://qr.paypay.ne.jp/p2p01_demo_iscore",
    paypayQrImageUrl: "",
    paymentGuide:
      "PayPay送金の場合はメッセージに世帯名（例：山田家）を添えてご送金後、「支払済を申告」をタップしてください。",
    paymentCollectionTiming: "immediate",
    paymentStartDate: null,
    paymentDueDate: "2026-12-15",
  };
  const partyQuestions: SpecialEventQuestion[] = [
    {
      id: "q_drink",
      ...SURVEY_QUESTION_PRESETS[0].question,
    },
    {
      id: "q_afterparty",
      ...SURVEY_QUESTION_PRESETS[2].question,
    },
    {
      id: "q_allergy",
      ...SURVEY_QUESTION_PRESETS[1].question,
    },
  ];

  const partyResponses: RawSpecialEventResponseRow[] = [
    {
      id: "demo-resp-1",
      specialEventId: "demo-spev-party",
      householdKey: "hh_p_demo_1",
      householdLabel: "山田 家",
      memberEntriesJson: JSON.stringify([
        {
          entityType: "player",
          entityId: "demo-player-1",
          name: "山田 翔太",
          roleGroup: "player",
          status: "present",
          feeTierId: "player",
        },
        {
          entityType: "member",
          entityId: "demo-mother-1",
          name: "山田 母",
          roleGroup: "mother",
          status: "present",
          feeTierId: "adult",
        },
        {
          entityType: "member",
          entityId: "demo-father-1",
          name: "山田 父",
          roleGroup: "father",
          status: "present",
          feeTierId: "adult",
        },
      ]),
      companionsJson: JSON.stringify([
        {
          id: "comp-demo-1",
          name: "陽菜",
          relationLabel: "妹",
          feeTierId: "elementary",
          dietaryNote: "エビ抜き希望",
        },
        {
          id: "comp-demo-2",
          name: "湊",
          relationLabel: "弟",
          feeTierId: "infant_free",
        },
      ]),
      dateVotesJson: "[]",
      surveyAnswersJson: JSON.stringify({
        q_drink: "大人2名（アルコール1＋ソフト1）",
        q_afterparty: "参加する（1名）",
        q_allergy: "妹（陽菜）：エビアレルギーあり",
      }),
      comment: "家族5名で参加します！よろしくお願いいたします。",
      feePaid: false,
      paymentStatus: "unpaid",
      paymentMethod: null,
      payerNote: null,
      updatedByUserId: "demo-user",
      updatedByName: "山田 母",
      updatedAt: "2026-11-20T10:00:00.000Z",
    },
    {
      id: "demo-resp-2",
      specialEventId: "demo-spev-party",
      householdKey: "hh_p_demo_2",
      householdLabel: "佐藤 家",
      memberEntriesJson: JSON.stringify([
        {
          entityType: "player",
          entityId: "demo-player-2",
          name: "佐藤 健太",
          roleGroup: "player",
          status: "present",
          feeTierId: "player",
        },
        {
          entityType: "member",
          entityId: "demo-mother-2",
          name: "佐藤 母",
          roleGroup: "mother",
          status: "present",
          feeTierId: "adult",
        },
      ]),
      companionsJson: JSON.stringify([
        {
          id: "comp-demo-3",
          name: "蒼",
          relationLabel: "弟",
          feeTierId: "preschool_meal",
        },
      ]),
      dateVotesJson: "[]",
      surveyAnswersJson: JSON.stringify({
        q_drink: "ソフトドリンク飲み放題",
        q_afterparty: "参加しない",
      }),
      comment: "車で行くためソフトドリンクでお願いします。",
      feePaid: false,
      paymentStatus: "reported",
      paymentMethod: "paypay",
      payerNote: "佐藤母でPayPay送金しました",
      paymentReportedAt: "2026-11-20T12:30:00.000Z",
      paymentReportedByName: "佐藤 母",
      updatedByUserId: "demo-user-2",
      updatedByName: "佐藤 母",
      updatedAt: "2026-11-20T12:00:00.000Z",
    },
    {
      id: "demo-resp-3",
      specialEventId: "demo-spev-party",
      householdKey: "hh_m_demo_coach",
      householdLabel: "高橋 監督",
      memberEntriesJson: JSON.stringify([
        {
          entityType: "member",
          entityId: "demo-staff-1",
          name: "高橋 監督",
          roleGroup: "staff",
          status: "present",
          feeTierId: "adult",
        },
      ]),
      companionsJson: "[]",
      dateVotesJson: "[]",
      surveyAnswersJson: JSON.stringify({
        q_drink: "アルコール飲み放題",
        q_afterparty: "参加する（1名）",
      }),
      comment: "1年間お疲れ様でした！楽しみにしています。",
      feePaid: true,
      paymentStatus: "confirmed",
      paymentMethod: "cash",
      payerNote: null,
      paymentConfirmedAt: "2026-11-20T09:10:00.000Z",
      paymentConfirmedByName: "父母会 幹事",
      updatedByUserId: "demo-coach",
      updatedByName: "高橋 監督",
      updatedAt: "2026-11-20T09:00:00.000Z",
    },
  ];

  const partyBuilt = buildSpecialEventHouseholdsAndSummary({
    units: demoUnits,
    responseRows: partyResponses,
    mode: "rsvp",
    includeStaff: true,
    allowCompanions: true,
    useFeeCalculation: true,
    feeTiers: partyTiers,
    candidateDates: [],
    questions: partyQuestions,
    paymentConfig: partyPaymentConfig,
  });

  const partyMyResp =
    partyBuilt.households.find((h) => h.householdKey === "hh_p_demo_1") || null;
  const partyEvent: SpecialEventDetailItem = {
    id: "demo-spev-party",
    teamId: "demo-team",
    title: "2026年 チーム忘年会・納会",
    groupTitle: null,
    category: "party",
    mode: "rsvp",
    responseUnit: "household",
    status: "open",
    publishDate: null,
    publishDateLabel: null,
    publishState: "published",
    eventDate: "2026-12-19",
    eventDateLabel: formatDateKeyToJaLabel("2026-12-19"),
    startTime: "18:00",
    endTime: "20:30",
    timeRangeLabel: "18:00〜20:30",
    location: "和食ダイニング さくら駅前店（2F 貸切座敷）",
    locationUrl: "https://maps.google.com/?q=35.5308,139.6969",
    venueSiteUrl: "",
    embedMapUrl: buildGoogleMapsEmbedFromUrl(
      "https://maps.google.com/?q=35.5308,139.6969"
    ),
    interimDeadlineDate: "2026-11-29",
    interimDeadlineDateLabel: formatDateKeyToJaLabel("2026-11-29"),
    deadlineDate: "2026-12-06",
    deadlineDateLabel: formatDateKeyToJaLabel("2026-12-06"),
    description:
      "1年間の振り返りムービー上映＆ビンゴ大会を予定しています！ご兄弟や小さいお子様もぜひご一緒にご参加ください。服装は自由（私服）です。",
    importantNotice:
      "前日18時以降のキャンセルはお店規定によりコース料金100%が発生します。お車でお越しの方のアルコール飲酒は固くお断りいたします。",
    includeStaff: true,
    allowCompanions: true,
    useFeeCalculation: true,
    feeTiers: partyTiers,
    paymentConfig: partyPaymentConfig,
    candidateDates: [],
    questions: partyQuestions,
    resultsVisibility: "all",
    resultViewerMemberIds: [],
    resultViewerNames: [],
    resultViewerCount: 0,
    canViewResults: true,
    canManageThisEvent: true,
    createdByUserId: "demo-user",
    createdByName: "父母会 幹事",
    canDelete: true,
    isMyHouseholdTarget: true,
    myHouseholdResponse: partyMyResp,
    myEditableHouseholdKeys: ["hh_p_demo_1"],
    myEditableCount: 1,
    myRespondedCount: partyMyResp?.hasResponded ? 1 : 0,
    households: partyBuilt.households,
    summary: partyBuilt.summary,
  };

  // デモ2件目: 卒団式・謝恩会の候補日アンケート
  const pollCandidates: SpecialEventCandidateDate[] = [
    {
      id: "cand_1",
      dateStr: "2027-02-20",
      startTime: "12:00",
      endTime: "15:00",
      note: "土曜お昼・市民ホール第1会議室",
    },
    {
      id: "cand_2",
      dateStr: "2027-02-21",
      startTime: "12:00",
      endTime: "15:00",
      note: "日曜お昼・ホテルバンケット",
    },
    {
      id: "cand_3",
      dateStr: "2027-02-28",
      startTime: "11:30",
      endTime: "14:30",
      note: "予備日（日曜）",
    },
  ];
  const pollQuestions: SpecialEventQuestion[] = [
    {
      id: "q_help",
      ...SURVEY_QUESTION_PRESETS[3].question,
    },
  ];
  const pollResponses: RawSpecialEventResponseRow[] = [
    {
      id: "demo-poll-r1",
      specialEventId: "demo-spev-poll",
      householdKey: "hh_p_demo_2",
      householdLabel: "佐藤 家",
      memberEntriesJson: "[]",
      companionsJson: "[]",
      dateVotesJson: JSON.stringify([
        { candidateId: "cand_1", vote: "ok", headcountHint: 3 },
        { candidateId: "cand_2", vote: "ok", headcountHint: 3 },
        { candidateId: "cand_3", vote: "maybe", headcountHint: 2 },
      ]),
      surveyAnswersJson: JSON.stringify({
        q_help: ["受付・集金サポート", "写真・動画撮影"],
      }),
      comment: "どちらの週末でも調整可能です！",
      feePaid: false,
      updatedByUserId: "demo-user-2",
      updatedByName: "佐藤 母",
      updatedAt: "2026-11-20T13:00:00.000Z",
    },
    {
      id: "demo-poll-r2",
      specialEventId: "demo-spev-poll",
      householdKey: "hh_m_demo_coach",
      householdLabel: "高橋 監督",
      memberEntriesJson: "[]",
      companionsJson: "[]",
      dateVotesJson: JSON.stringify([
        { candidateId: "cand_1", vote: "maybe", headcountHint: 1 },
        { candidateId: "cand_2", vote: "ok", headcountHint: 1 },
        { candidateId: "cand_3", vote: "ng", headcountHint: 1 },
      ]),
      surveyAnswersJson: "{}",
      comment: "2/21(日)が一番動きやすいです。",
      feePaid: false,
      updatedByUserId: "demo-coach",
      updatedByName: "高橋 監督",
      updatedAt: "2026-11-20T14:00:00.000Z",
    },
  ];

  const pollBuilt = buildSpecialEventHouseholdsAndSummary({
    units: demoUnits,
    responseRows: pollResponses,
    mode: "date_poll",
    includeStaff: true,
    allowCompanions: true,
    useFeeCalculation: true,
    feeTiers: SPECIAL_EVENT_TEMPLATES[1].feeTiers.map((t) => ({ ...t })),
    candidateDates: pollCandidates,
    questions: pollQuestions,
  });

  const pollMyResp =
    pollBuilt.households.find((h) => h.householdKey === "hh_p_demo_1") || null;
  const pollEvent: SpecialEventDetailItem = {
    id: "demo-spev-poll",
    teamId: "demo-team",
    title: "6年生 卒団式・謝恩会 開催日アンケート",
    groupTitle: null,
    category: "ceremony",
    mode: "date_poll",
    responseUnit: "household",
    status: "open",
    publishDate: null,
    publishDateLabel: null,
    publishState: "published",
    eventDate: null,
    eventDateLabel: null,
    startTime: "12:00",
    endTime: "15:00",
    timeRangeLabel: "12:00〜15:00",
    location: "会場候補を調整中",
    locationUrl: "",
    venueSiteUrl: "",
    interimDeadlineDate: null,
    interimDeadlineDateLabel: null,
    deadlineDate: "2026-12-15",
    deadlineDateLabel: formatDateKeyToJaLabel("2026-12-15"),
    description:
      "卒団式・謝恩会の日程を決めるため、候補日のご都合をお知らせください。日程確定後、この画面からそのまま本出欠へ切り替えられます。",
    importantNotice: "",
    includeStaff: true,
    allowCompanions: true,
    useFeeCalculation: true,
    feeTiers: SPECIAL_EVENT_TEMPLATES[1].feeTiers.map((t) => ({ ...t })),
    paymentConfig: {
      ...DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG,
      allowedMethods: ["cash"],
    },
    candidateDates: pollCandidates,
    questions: pollQuestions,
    resultsVisibility: "all",
    resultViewerMemberIds: [],
    resultViewerNames: [],
    resultViewerCount: 0,
    canViewResults: true,
    canManageThisEvent: true,
    createdByUserId: "demo-user",
    createdByName: "父母会 幹事",
    canDelete: true,
    isMyHouseholdTarget: true,
    myHouseholdResponse: pollMyResp,
    myEditableHouseholdKeys: ["hh_p_demo_1"],
    myEditableCount: 1,
    myRespondedCount: pollMyResp?.hasResponded ? 1 : 0,
    households: pollBuilt.households,
    summary: pollBuilt.summary,
  };

  // デモ3・4件目: 1つの「くくり」にまとめた複数の単純アンケート（世帯ごと ＋ 選手ごと）
  const demoGroupTitle = "2026年 新年度 各種アンケート";
  const survey1Questions: SpecialEventQuestion[] = [
    {
      id: "q_camp_pref",
      title: "夏季合宿（1泊2日）の実施希望について",
      type: "single",
      options: ["ぜひ参加したい", "日程が合えば参加したい", "日帰りなら参加したい", "参加は難しい"],
      required: true,
    },
    {
      id: "q_parent_role",
      title: "新年度で協力できそうなサポート係（複数選択可）",
      type: "multiple",
      options: ["配車・送迎", "スコア記録", "写真・動画撮影", "お茶当番・見守り", "審判協力"],
      required: false,
    },
  ];
  const survey1Responses: RawSpecialEventResponseRow[] = [
    {
      id: "demo-survey1-r1",
      specialEventId: "demo-spev-survey-1",
      householdKey: "hh_p_demo_2",
      householdLabel: "佐藤 家",
      memberEntriesJson: "[]",
      companionsJson: "[]",
      dateVotesJson: "[]",
      surveyAnswersJson: JSON.stringify({
        q_camp_pref: "ぜひ参加したい",
        q_parent_role: ["配車・送迎", "写真・動画撮影"],
      }),
      comment: "夏休み前半だと助かります！",
      feePaid: false,
      updatedByUserId: "demo-user-2",
      updatedByName: "佐藤 母",
      updatedAt: "2026-11-21T08:00:00.000Z",
    },
  ];
  const survey1Built = buildSpecialEventHouseholdsAndSummary({
    units: demoUnits.filter((u) => u.sortCategory !== "staff"),
    responseRows: survey1Responses,
    mode: "survey",
    includeStaff: false,
    allowCompanions: false,
    useFeeCalculation: false,
    feeTiers: [],
    candidateDates: [],
    questions: survey1Questions,
  });
  const survey1MyResp =
    survey1Built.households.find((h) => h.householdKey === "hh_p_demo_1") ||
    null;
  const survey1Event: SpecialEventDetailItem = {
    id: "demo-spev-survey-1",
    teamId: "demo-team",
    title: "夏合宿・保護者サポート希望調査",
    groupTitle: demoGroupTitle,
    category: "survey",
    mode: "survey",
    responseUnit: "household",
    status: "open",
    publishDate: null,
    publishDateLabel: null,
    publishState: "published",
    eventDate: null,
    eventDateLabel: null,
    startTime: null,
    endTime: null,
    timeRangeLabel: "時間未定",
    location: "",
    locationUrl: "",
    venueSiteUrl: "",
    interimDeadlineDate: null,
    interimDeadlineDateLabel: null,
    deadlineDate: "2026-12-20",
    deadlineDateLabel: formatDateKeyToJaLabel("2026-12-20"),
    description: "新年度の活動計画作成のため、各ご家庭のご意向をお聞かせください。",
    importantNotice: "",
    includeStaff: false,
    allowCompanions: false,
    useFeeCalculation: false,
    feeTiers: [],
    paymentConfig: {
      ...DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG,
      allowedMethods: [...DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG.allowedMethods],
    },
    candidateDates: [],
    questions: survey1Questions,
    resultsVisibility: "selected_members",
    resultViewerMemberIds: ["demo-mother-1", "demo-mother-2"],
    resultViewerNames: ["山田 母", "佐藤 母"],
    resultViewerCount: 2,
    canViewResults: true,
    canManageThisEvent: true,
    createdByUserId: "demo-user",
    createdByName: "父母会 幹事",
    canDelete: true,
    isMyHouseholdTarget: true,
    myHouseholdResponse: survey1MyResp,
    myEditableHouseholdKeys: ["hh_p_demo_1"],
    myEditableCount: 1,
    myRespondedCount: survey1MyResp?.hasResponded ? 1 : 0,
    households: survey1Built.households,
    summary: survey1Built.summary,
  };

  const demoPlayerUnits: TeamHouseholdUnit[] = demoUnits
    .flatMap((u) => u.members)
    .filter((m) => m.entityType === "player")
    .map((m) => ({
      householdKey: `ind_p_${m.entityId}`,
      householdLabel: m.name,
      sortKana: resolveHouseholdSortKana({ householdLabel: m.name }),
      sortCategory: "family" as const,
      isAllOnLeave: false,
      members: [m],
    }))
    .sort(compareHouseholdsByAiueo);

  const survey2Questions: SpecialEventQuestion[] = [
    {
      id: "q_jersey_size",
      title: "新ユニフォーム（上）の希望サイズ",
      type: "single",
      options: ["130", "140", "150", "160", "S", "M"],
      required: true,
    },
    {
      id: "q_cap_size",
      title: "チーム帽子のサイズ（頭囲目安）",
      type: "single",
      options: ["S (53〜54cm)", "M (55〜56cm)", "L (57〜58cm)"],
      required: true,
    },
  ];
  const survey2Responses: RawSpecialEventResponseRow[] = [
    {
      id: "demo-survey2-r1",
      specialEventId: "demo-spev-survey-2",
      householdKey: "ind_p_demo-player-1",
      householdLabel: "山田 翔太",
      memberEntriesJson: "[]",
      companionsJson: "[]",
      dateVotesJson: "[]",
      surveyAnswersJson: JSON.stringify({
        q_jersey_size: "150",
        q_cap_size: "M (55〜56cm)",
      }),
      comment: "",
      feePaid: false,
      updatedByUserId: "demo-user",
      updatedByName: "山田 母",
      updatedAt: "2026-11-21T09:00:00.000Z",
    },
    {
      id: "demo-survey2-r2",
      specialEventId: "demo-spev-survey-2",
      householdKey: "ind_p_demo-player-2",
      householdLabel: "佐藤 健太",
      memberEntriesJson: "[]",
      companionsJson: "[]",
      dateVotesJson: "[]",
      surveyAnswersJson: JSON.stringify({
        q_jersey_size: "160",
        q_cap_size: "L (57〜58cm)",
      }),
      comment: "",
      feePaid: false,
      updatedByUserId: "demo-user-2",
      updatedByName: "佐藤 母",
      updatedAt: "2026-11-21T10:00:00.000Z",
    },
  ];
  const survey2Built = buildSpecialEventHouseholdsAndSummary({
    units: demoPlayerUnits,
    responseRows: survey2Responses,
    mode: "survey",
    includeStaff: false,
    allowCompanions: false,
    useFeeCalculation: false,
    feeTiers: [],
    candidateDates: [],
    questions: survey2Questions,
  });
  const survey2MyResp =
    survey2Built.households.find(
      (h) => h.householdKey === "ind_p_demo-player-1"
    ) || null;
  const survey2Event: SpecialEventDetailItem = {
    id: "demo-spev-survey-2",
    teamId: "demo-team",
    title: "チームウェア・帽子サイズ調査（選手別）",
    groupTitle: demoGroupTitle,
    category: "survey",
    mode: "survey",
    responseUnit: "player",
    status: "open",
    publishDate: null,
    publishDateLabel: null,
    publishState: "published",
    eventDate: null,
    eventDateLabel: null,
    startTime: null,
    endTime: null,
    timeRangeLabel: "時間未定",
    location: "",
    locationUrl: "",
    venueSiteUrl: "",
    interimDeadlineDate: null,
    interimDeadlineDateLabel: null,
    deadlineDate: "2026-12-20",
    deadlineDateLabel: formatDateKeyToJaLabel("2026-12-20"),
    description: "選手1人ずつの希望サイズをご回答ください（兄弟在籍のご家庭はお子様ごとに回答できます）。",
    importantNotice: "",
    includeStaff: false,
    allowCompanions: false,
    useFeeCalculation: false,
    feeTiers: [],
    paymentConfig: {
      ...DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG,
      allowedMethods: [...DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG.allowedMethods],
    },
    candidateDates: [],
    questions: survey2Questions,
    resultsVisibility: "managers_only",
    resultViewerMemberIds: [],
    resultViewerNames: [],
    resultViewerCount: 0,
    canViewResults: true,
    canManageThisEvent: true,
    createdByUserId: "demo-user",
    createdByName: "父母会 幹事",
    canDelete: true,
    isMyHouseholdTarget: true,
    myHouseholdResponse: survey2MyResp,
    myEditableHouseholdKeys: ["ind_p_demo-player-1"],
    myEditableCount: 1,
    myRespondedCount: survey2MyResp?.hasResponded ? 1 : 0,
    households: survey2Built.households,
    summary: survey2Built.summary,
  };

  const viewerCandidates: SpecialEventViewerCandidate[] = [
    {
      memberId: "demo-mother-2",
      name: "佐藤 母",
      nameKana: "さとう はは",
      memberType: "parent",
      role: "parent",
      roleLabel: "保護者",
      isManager: false,
    },
    {
      memberId: "demo-mother-3",
      name: "鈴木 母",
      nameKana: "すずき はは",
      memberType: "parent",
      role: "parent",
      roleLabel: "保護者",
      isManager: false,
    },
    {
      memberId: "demo-coach-1",
      name: "高橋 監督",
      nameKana: "たかはし かんとく",
      memberType: "staff",
      role: "manager",
      roleLabel: "監督",
      isManager: true,
    },
    {
      memberId: "demo-father-1",
      name: "山田 父",
      nameKana: "やまだ ちち",
      memberType: "parent",
      role: "coach",
      roleLabel: "コーチ",
      isManager: true,
    },
    {
      memberId: "demo-mother-1",
      name: "山田 母",
      nameKana: "やまだ はは",
      memberType: "parent",
      role: "parent",
      roleLabel: "保護者",
      isManager: false,
    },
  ];

  const events = [partyEvent, pollEvent, survey1Event, survey2Event];
  const hubSummaries = events.map((ev) => toHubSpecialEventSummary(ev));

  return {
    events,
    hubSummaries,
    myHouseholdKey: "hh_p_demo_1",
    viewerCandidates,
  };
}

export function toHubSpecialEventSummary(
  ev: SpecialEventDetailItem
): HubSpecialEventSummary {
  const my = ev.myHouseholdResponse;
  const canViewResults = ev.canViewResults !== false;
  const topCand = canViewResults
    ? ev.summary.candidateSummaries.find((c) => c.isTopCandidate) ||
      ev.summary.candidateSummaries[0] ||
      null
    : null;

  const myEditableCount =
    ev.myEditableCount ?? (ev.isMyHouseholdTarget ? 1 : 0);
  const myRespondedCount =
    ev.myRespondedCount ?? (my?.hasResponded ? 1 : 0);
  const myResponded =
    myEditableCount > 1
      ? myRespondedCount >= myEditableCount
      : Boolean(my?.hasResponded);

  const paymentCfg = sanitizeSpecialEventPaymentConfig(ev.paymentConfig);
  const collectionEval = resolveSpecialEventPaymentCollectionState({
    status: ev.status,
    publishState: ev.publishState ?? "published",
    mode: ev.mode,
    useFeeCalculation: ev.useFeeCalculation,
    paymentConfig: paymentCfg,
  });
  const editableKeySet = new Set(ev.myEditableHouseholdKeys || []);
  const myPayableRows =
    editableKeySet.size > 0
      ? ev.households.filter(
          (h) =>
            editableKeySet.has(h.householdKey) &&
            h.hasResponded &&
            h.totalFeeAmount > 0 &&
            (ev.mode === "survey" || h.overallState === "attending")
        )
      : [];
  const unpaidPayableRows = myPayableRows.filter(
    (h) => h.paymentStatus === "unpaid"
  );
  const resolvedMyFeeAmount =
    myPayableRows.length > 0
      ? (unpaidPayableRows.length > 0 ? unpaidPayableRows : myPayableRows).reduce(
          (sum, h) => sum + Math.max(0, h.totalFeeAmount),
          0
        )
      : my?.totalFeeAmount || 0;
  const resolvedMyPaymentStatus: SpecialEventPaymentStatus =
    myPayableRows.length > 0
      ? unpaidPayableRows.length > 0
        ? "unpaid"
        : myPayableRows.some((h) => h.paymentStatus === "reported")
        ? "reported"
        : "confirmed"
      : my?.paymentStatus ?? "unpaid";

  return {
    id: ev.id,
    title: ev.title,
    groupTitle: ev.groupTitle ?? null,
    category: ev.category,
    mode: ev.mode,
    responseUnit: ev.responseUnit ?? "household",
    resultsVisibility: ev.resultsVisibility ?? "all",
    canViewResults,
    status: ev.status,
    publishDate: ev.publishDate ?? null,
    publishDateLabel: ev.publishDateLabel ?? null,
    publishState: ev.publishState ?? "published",
    eventDate: ev.eventDate,
    eventDateLabel: ev.eventDateLabel,
    timeRangeLabel: ev.timeRangeLabel,
    location: ev.location,
    interimDeadlineDate: ev.interimDeadlineDate,
    interimDeadlineDateLabel: ev.interimDeadlineDateLabel,
    deadlineDate: ev.deadlineDate,
    deadlineDateLabel: ev.deadlineDateLabel,
    importantNotice: ev.importantNotice || "",
    includeStaff: ev.includeStaff,
    includePlayers: ev.includePlayers !== false,
    isMyHouseholdTarget: ev.isMyHouseholdTarget,
    questionCount: ev.questions.length,
    totalHeadcount: canViewResults ? ev.summary.totalHeadcount : 0,
    presentMemberCount: canViewResults ? ev.summary.presentMemberCount : 0,
    companionCount: canViewResults ? ev.summary.companionCount : 0,
    attendingHouseholdCount: canViewResults
      ? ev.summary.attendingHouseholdCount
      : 0,
    absentHouseholdCount: canViewResults ? ev.summary.absentHouseholdCount : 0,
    unansweredHouseholdCount: canViewResults
      ? ev.summary.unansweredHouseholdCount
      : 0,
    respondedHouseholdCount: canViewResults
      ? ev.summary.respondedHouseholdCount
      : 0,
    activeTargetHouseholdCount: canViewResults
      ? ev.summary.activeTargetHouseholdCount
      : 0,
    tierTotals: canViewResults
      ? ev.summary.tierTotals.map((t) => ({
          tierId: t.tierId,
          label: t.label,
          totalCount: t.totalCount,
        }))
      : [],
    topCandidateSummary: topCand
      ? {
          dateLabel: topCand.dateLabel,
          okCount: topCand.okCount,
          maybeCount: topCand.maybeCount,
          ngCount: topCand.ngCount,
          estimatedHeadcount: topCand.estimatedHeadcount,
        }
      : null,
    myResponded,
    myRespondedCount,
    myEditableCount,
    myOverallState: my?.overallState || "pending",
    myHeadcount: my?.totalHeadcount || 0,
    myFeeAmount: resolvedMyFeeAmount,
    useFeeCalculation: ev.useFeeCalculation,
    paypayEnabled: Boolean(ev.useFeeCalculation && paymentCfg.paypayEnabled),
    myPaymentStatus: resolvedMyPaymentStatus,
    paymentCollectionTiming: paymentCfg.paymentCollectionTiming,
    paymentStartDate: paymentCfg.paymentStartDate,
    paymentDueDate: paymentCfg.paymentDueDate,
    paymentPeriodLabel: collectionEval.collectionPeriodLabel,
    isPaymentCollectionOpen: collectionEval.canMemberReportPayment,
  };
}
