// filepath: src/components/liff/SpecialEventModals.tsx
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  ClipboardList,
  Clock,
  Coins,
  Crown,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  FolderOpen,
  HelpCircle,
  Info,
  Loader2,
  Lock,
  MapPin,
  Maximize2,
  PartyPopper,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Utensils,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import {
  LiffSelect,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import {
  LiffLocationPicker,
  getGroundDisplayLabel,
  type LiffGroundItem,
} from "@/components/liff/LiffLocationPicker";
import { useLiff } from "@/components/liff/LiffProvider";
import { sharePlainTextViaLine, buildShareableLiffPageUrl } from "@/lib/liff/liff-client";
import { normalizeRawMapUrlInput } from "@/lib/google-maps";
import {
  COMPANION_RELATION_PRESETS,
  DEFAULT_SPECIAL_EVENT_FEE_TIERS,
  DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG,
  SPECIAL_EVENT_CATEGORIES,
  SPECIAL_EVENT_PAYMENT_METHODS,
  SPECIAL_EVENT_RESPONSE_UNITS,
  SPECIAL_EVENT_RESULTS_VISIBILITIES,
  SPECIAL_EVENT_TEMPLATES,
  SURVEY_QUESTION_PRESETS,
  buildSpecialEventAnnouncementLineText,
  buildSpecialEventCollectionLineText,
  buildSpecialEventCsvContent,
  buildSpecialEventSummaryLineText,
  buildSpecialEventTimeRangeLabel,
  compareHouseholdsByAiueo,
  computeSurveyOptionFeeBreakdown,
  formatDateKeyToJaLabel,
  formatSpecialEventPaymentPeriodLabel,
  formatSpecialEventTargetAudienceSummary,
  formatSurveyQuestionAnswerDisplay,
  getSpecialEventCategoryMeta,
  getSpecialEventPaymentMethodMeta,
  getSpecialEventResponseUnitMeta,
  getSpecialEventResultsVisibilityMeta,
  getSurveyFreeTextAnswerKey,
  hasPayPayDestinationConfigured,
  isSurveyFreeTextAnswerKey,
  resolveVenueSiteLabel,
  sanitizeSpecialEventPaymentConfig,
  validatePayPayLinkUrlInput,
  type HouseholdResponseView,
  type SpecialEventAttendanceStatus,
  type SpecialEventCandidateDate,
  type SpecialEventCategory,
  type SpecialEventCompanion,
  type SpecialEventDateVote,
  type SpecialEventDateVoteMark,
  type SpecialEventDetailItem,
  type SpecialEventFeeTier,
  type SpecialEventMemberAttendance,
  type SpecialEventMode,
  type SpecialEventPaymentConfig,
  type SpecialEventPaymentMethod,
  type SpecialEventPaymentStatus,
  type SpecialEventQuestion,
  type SpecialEventQuestionType,
  type SpecialEventResponseUnit,
  type SpecialEventResultsVisibility,
  type SpecialEventStatus,
  type SpecialEventSurveyAnswers,
  type SpecialEventViewerCandidate,
} from "@/lib/liff/special-events-schema";
import { ImportantNoticeBanner } from "@/components/liff/ImportantNoticeBanner";
import {
  SpecialEventLocationMapCard,
  isGoogleMapsFamilyUrl,
} from "@/components/liff/SpecialEventMapEmbed";
import {
  cn,
  sanitizeSafeExternalHref,
  validateSafeHttpUrl,
} from "@/lib/utils";

function makeLocalId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeVenueSiteInputUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (
    !/^[a-z][a-z0-9+.-]*:/i.test(trimmed) &&
    /^[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/i.test(trimmed)
  ) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function resolveInitialEventUrls(
  ev: Pick<SpecialEventDetailItem, "locationUrl" | "venueSiteUrl" | "embedMapUrl">
): {
  locationUrl: string;
  venueSiteUrl: string;
} {
  const rawLocUrl = (ev.locationUrl || "").trim();
  const rawSiteUrl = (ev.venueSiteUrl || "").trim();
  if (!rawSiteUrl && rawLocUrl) {
    const normalizedLoc = normalizeRawMapUrlInput(rawLocUrl);
    if (
      normalizedLoc &&
      !isGoogleMapsFamilyUrl(normalizedLoc) &&
      !ev.embedMapUrl &&
      validateSafeHttpUrl(normalizedLoc, { allowEmpty: false }).ok
    ) {
      return { locationUrl: "", venueSiteUrl: normalizedLoc };
    }
  }
  return { locationUrl: rawLocUrl, venueSiteUrl: rawSiteUrl };
}

function getNextWeekendDateStrings(): [string, string] {
  const base = new Date();
  const day = base.getDay();
  const diffToSat = ((6 - day + 7) % 7) || 7;
  const sat1 = new Date(base);
  sat1.setDate(base.getDate() + diffToSat + 7);
  const sat2 = new Date(sat1);
  sat2.setDate(sat1.getDate() + 7);
  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${dd}`;
  };
  return [fmt(sat1), fmt(sat2)];
}

export interface UpsertSpecialEventPayload {
  title: string;
  groupTitle: string | null;
  category: SpecialEventCategory;
  mode: SpecialEventMode;
  responseUnit: SpecialEventResponseUnit;
  status: SpecialEventStatus;
  publishDate: string | null;
  eventDate: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string;
  locationUrl: string;
  venueSiteUrl: string;
  interimDeadlineDate: string | null;
  deadlineDate: string | null;
  description: string;
  importantNotice: string;
  includeStaff: boolean;
  includePlayers: boolean;
  allowCompanions: boolean;
  useFeeCalculation: boolean;
  feeTiers: SpecialEventFeeTier[];
  paymentConfig?: SpecialEventPaymentConfig;
  candidateDates: SpecialEventCandidateDate[];
  questions: SpecialEventQuestion[];
  resultsVisibility: SpecialEventResultsVisibility;
  resultViewerMemberIds: string[];
}

interface CreateOrEditSpecialEventModalProps {
  isOpen: boolean;
  editingEvent: SpecialEventDetailItem | null;
  initialMode?: SpecialEventMode;
  initialGroupTitle?: string | null;
  existingGroupTitles?: string[];
  viewerCandidates?: SpecialEventViewerCandidate[];
  myMemberId?: string | null;
  teamId?: string;
  recentPayPayConfig?: SpecialEventPaymentConfig | null;
  grounds: LiffGroundItem[];
  isSaving: boolean;
  onClose: () => void;
  onSave: (
    payload: UpsertSpecialEventPayload,
    options?: { addAnotherInGroup?: boolean }
  ) => Promise<boolean | void>;
  onDelete?: (eventId: string) => Promise<void>;
}

const CATEGORY_SELECT_OPTIONS: LiffSelectOption[] =
  SPECIAL_EVENT_CATEGORIES.map((cat) => ({
    value: cat.id,
    label: `${cat.icon} ${cat.label}`,
    badge: cat.shortLabel,
    badgeTone:
      cat.id === "party"
        ? "amber"
        : cat.id === "ceremony"
        ? "rose"
        : cat.id === "recreation"
        ? "teal"
        : "primary",
  }));

const STATUS_SELECT_OPTIONS: LiffSelectOption[] = [
  {
    value: "draft",
    label: "📝 下書き（非公開）",
    sublabel: "管理者・作成者のみ確認でき、メンバーには表示されません",
    badge: "下書き",
    badgeTone: "slate",
  },
  {
    value: "open",
    label: "🟢 回答受付中（公開／予約）",
    sublabel: "公開予約日が未設定なら即時公開、日付指定時は当日0:00から自動公開",
    badge: "公開",
    badgeTone: "emerald",
  },
  {
    value: "closed",
    label: "💰 回答締切・集金期間中",
    sublabel:
      "一般メンバーの回答変更をロックし、集金（PayPay送金・支払申告）や準備を進めます",
    badge: "締切・集金",
    badgeTone: "amber",
  },
  {
    value: "archived",
    label: "📦 終了（完了・履歴へ移動）",
    sublabel:
      "「終了」タブへ移動し、支払申告を締め切ってホーム・カレンダーから非表示にします",
    badge: "終了",
    badgeTone: "slate",
  },
];

const QUESTION_TYPE_OPTIONS: LiffSelectOption[] = [
  {
    value: "single",
    label: "🔘 単一選択（1つだけ選ぶ）",
    sublabel: "コース選択・飲み放題区分・二次会出欠など",
  },
  {
    value: "multiple",
    label: "☑️ 複数選択（当てはまるもの全て）",
    sublabel: "係のお手伝い・持参可能な備品など",
  },
  {
    value: "text",
    label: "✏️ 自由記述（テキスト入力）",
    sublabel: "アレルギー詳細・要望メモなど",
  },
];

const TIER_TARGET_KIND_OPTIONS: LiffSelectOption[] = [
  { value: "adult", label: "大人（保護者・指導者）向け" },
  { value: "player", label: "選手（部員本人）向け" },
  { value: "companion", label: "兄弟・同伴家族向け" },
  { value: "any", label: "共通（全員選択可）" },
];

const SPECIAL_EVENT_TEXT_MAX_LENGTH = 4000;

function appendBulletLine(current: string): string {
  if (!current || current.endsWith("\n")) {
    return `${current}・`;
  }
  return `${current}\n・`;
}

interface AutoGrowEventTextareaProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  minHeightPx: number;
  maxAutoHeightPx?: number;
  maxLength?: number;
  className?: string;
}

function AutoGrowEventTextarea({
  value,
  onChange,
  placeholder,
  rows = 5,
  minHeightPx,
  maxAutoHeightPx = 440,
  maxLength = SPECIAL_EVENT_TEXT_MAX_LENGTH,
  className,
}: AutoGrowEventTextareaProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const manualMinHeightRef = useRef<number>(0);

  useEffect(() => {
    if (!value) {
      manualMinHeightRef.current = 0;
    }
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    const autoTarget = Math.min(el.scrollHeight + 2, maxAutoHeightPx);
    const nextHeight = Math.max(
      minHeightPx,
      manualMinHeightRef.current,
      autoTarget
    );
    el.style.height = `${nextHeight}px`;
  }, [value, minHeightPx, maxAutoHeightPx]);

  return (
    <textarea
      ref={ref}
      rows={rows}
      maxLength={maxLength}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onPointerUp={() => {
        const el = ref.current;
        if (!el) return;
        if (el.offsetHeight > minHeightPx + 8) {
          manualMinHeightRef.current = el.offsetHeight;
        }
      }}
      placeholder={placeholder}
      style={{ minHeight: `${minHeightPx}px` }}
      className={cn(
        "w-full p-3 rounded-xl border bg-card text-[13px] sm:text-sm font-bold text-foreground leading-relaxed resize-y focus:outline-none",
        className
      )}
    />
  );
}

interface ExpandedEventTextEditorModalProps {
  field: "description" | "importantNotice";
  value: string;
  onChange: (next: string) => void;
  onClose: () => void;
}

function ExpandedEventTextEditorModal({
  field,
  value,
  onChange,
  onClose,
}: ExpandedEventTextEditorModalProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isNotice = field === "importantNotice";
  const lineCount = value ? value.split("\n").length : 1;

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      try {
        el.setSelectionRange(len, len);
      } catch {
        // ignore selection range errors on unsupported environments
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const handleInsertBullet = () => {
    const next = appendBulletLine(value).slice(0, SPECIAL_EVENT_TEXT_MAX_LENGTH);
    onChange(next);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      try {
        el.setSelectionRange(len, len);
      } catch {
        // ignore
      }
    });
  };

  return (
    <div className="fixed inset-0 z-[10010] bg-slate-950/75 flex flex-col sm:items-center sm:justify-center p-0 sm:p-4">
      <div className="w-full h-dvh max-h-dvh sm:h-[82dvh] sm:max-w-2xl sm:rounded-2xl sm:border sm:border-border bg-card shadow-2xl overflow-hidden flex flex-col">
        {/* A-3 Dark Cap Header */}
        <div
          className={cn(
            "px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] flex items-center justify-between gap-2 shrink-0",
            isNotice ? "border-rose-500" : "border-teal-500"
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={cn(
                "w-7 h-7 rounded-xl flex items-center justify-center shrink-0",
                isNotice
                  ? "bg-rose-600 text-white"
                  : "bg-teal-500 text-slate-950"
              )}
            >
              {isNotice ? (
                <AlertTriangle className="w-4 h-4" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="text-sm font-black text-white truncate">
                  {isNotice
                    ? "注意事項・特記事項を大きく編集"
                    : "ご案内・持ち物・連絡事項を大きく編集"}
                </h3>
                {isNotice && (
                  <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-black shrink-0">
                    常時強調表示
                  </span>
                )}
              </div>
              <p className="text-[10px] font-bold text-slate-300 truncate">
                入力内容はそのままリアルタイムで元の編集画面に反映されます
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
            aria-label="拡大編集を閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Helper Toolbar */}
        <div
          className={cn(
            "px-3.5 py-2 border-b border-border flex items-center justify-between gap-2 shrink-0",
            isNotice ? "bg-rose-500/5" : "bg-muted/35"
          )}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleInsertBullet}
              className="px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[11px] font-black text-foreground active:scale-95 transition-all cursor-pointer"
            >
              ＋「・」箇条書きを追加
            </button>
            {value.length > 0 && (
              <button
                type="button"
                onClick={() => onChange("")}
                className="px-2 py-1 rounded-lg text-[10.5px] font-bold text-muted-foreground hover:text-rose-600 cursor-pointer"
              >
                クリア
              </button>
            )}
          </div>
          <span className="text-[10.5px] font-bold text-muted-foreground tabular-nums">
            {lineCount}行・{value.length.toLocaleString()} /{" "}
            {SPECIAL_EVENT_TEXT_MAX_LENGTH.toLocaleString()}文字
          </span>
        </div>

        {/* Full-Height Textarea Area */}
        <div
          className={cn(
            "flex-1 min-h-0 p-3 sm:p-4 flex flex-col",
            isNotice ? "bg-rose-500/5" : "bg-card"
          )}
        >
          <textarea
            ref={textareaRef}
            maxLength={SPECIAL_EVENT_TEXT_MAX_LENGTH}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={
              isNotice
                ? "・前日18時以降のキャンセルはコース料金100%発生\n・お車での飲酒厳禁（運転代行・公共交通機関をご利用ください）\n・食物アレルギーがある場合は必ず事前申告をお願いします"
                : "・集合時間・受付場所のご案内\n・会費の集金方法（当日現金・封筒に世帯名を記入など）\n・コース内容・飲み放題メニュー・持ち物・ビンゴ景品や服装の案内など"
            }
            className={cn(
              "flex-1 min-h-0 w-full p-3.5 rounded-xl border bg-card text-sm sm:text-[15px] font-bold text-foreground leading-relaxed resize-none focus:outline-none",
              isNotice
                ? "border-rose-500/40 focus:border-rose-500"
                : "border-border focus:border-primary"
            )}
          />
        </div>

        {/* Footer */}
        <div className="px-4 pt-2.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "w-full sm:w-auto sm:min-w-[220px] px-5 h-11 rounded-xl text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs cursor-pointer",
              isNotice
                ? "bg-rose-600 hover:bg-rose-700"
                : "bg-primary hover:bg-primary/90 text-primary-foreground"
            )}
          >
            <Check className="w-4 h-4" />
            <span>入力完了（元の編集画面へ戻る）</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function CreateOrEditSpecialEventModal({
  isOpen,
  editingEvent,
  initialMode,
  initialGroupTitle,
  existingGroupTitles = [],
  viewerCandidates = [],
  myMemberId = null,
  teamId = "demo-team",
  recentPayPayConfig = null,
  grounds,
  isSaving,
  onClose,
  onSave,
  onDelete,
}: CreateOrEditSpecialEventModalProps) {
  const [mounted, setMounted] = useState(false);
  const [title, setTitle] = useState("");
  const [groupTitle, setGroupTitle] = useState("");
  const [category, setCategory] = useState<SpecialEventCategory>("party");
  const [mode, setMode] = useState<SpecialEventMode>("rsvp");
  const [responseUnit, setResponseUnit] =
    useState<SpecialEventResponseUnit>("household");
  const [status, setStatus] = useState<SpecialEventStatus>("open");
  const [publishDate, setPublishDate] = useState("");
  const [publishTiming, setPublishTiming] = useState<
    "immediate" | "scheduled" | "draft"
  >("immediate");
  const [eventDate, setEventDate] = useState("");
  const [startTime, setStartTime] = useState("18:00");
  const [endTime, setEndTime] = useState("20:30");
  const [location, setLocation] = useState("");
  const [locationUrl, setLocationUrl] = useState("");
  const [venueSiteUrl, setVenueSiteUrl] = useState("");
  const [interimDeadlineDate, setInterimDeadlineDate] = useState("");
  const [deadlineDate, setDeadlineDate] = useState("");
  const [description, setDescription] = useState("");
  const [importantNotice, setImportantNotice] = useState("");
  const [expandedTextField, setExpandedTextField] = useState<
    "description" | "importantNotice" | null
  >(null);
  const [includeStaff, setIncludeStaff] = useState(true);
  const [includePlayers, setIncludePlayers] = useState(true);
  const [allowCompanions, setAllowCompanions] = useState(true);
  const [useFeeCalculation, setUseFeeCalculation] = useState(true);
  const [paymentConfig, setPaymentConfig] = useState<SpecialEventPaymentConfig>(
    () => sanitizeSpecialEventPaymentConfig(null)
  );
  const [uploadingQr, setUploadingQr] = useState(false);
  const [qrUploadError, setQrUploadError] = useState<string | null>(null);
  const sessionUploadedQrUrlsRef = useRef<Set<string>>(new Set());
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);
  const [feeTiers, setFeeTiers] = useState<SpecialEventFeeTier[]>(() =>
    DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t }))
  );
  const [candidateDates, setCandidateDates] = useState<
    SpecialEventCandidateDate[]
  >([]);
  const [questions, setQuestions] = useState<SpecialEventQuestion[]>([]);
  const [resultsVisibility, setResultsVisibility] =
    useState<SpecialEventResultsVisibility>("all");
  const [resultViewerMemberIds, setResultViewerMemberIds] = useState<string[]>(
    []
  );
  const [viewerSearch, setViewerSearch] = useState("");
  const [newOptionDrafts, setNewOptionDrafts] = useState<Record<string, string>>(
    {}
  );
  const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const effectiveTeamId = (teamId || "demo-team").trim() || "demo-team";

  const cleanupUnsavedQrUrls = (urls: readonly string[]) => {
    if (effectiveTeamId === "demo-team") return;
    const expectedPrefix = `/api/images/special-events/${effectiveTeamId}/`;
    const initialSavedQr =
      sanitizeSpecialEventPaymentConfig(editingEvent?.paymentConfig)
        .paypayQrImageUrl || "";
    const targets = urls.filter(
      (u) => u && u !== initialSavedQr && u.startsWith(expectedPrefix)
    );
    for (const url of targets) {
      void fetch("/api/liff/special-events/upload-qr", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId: effectiveTeamId, url }),
      }).catch(() => {
        // ignore best-effort cleanup failure
      });
    }
  };

  const handleRequestClose = () => {
    const tempUrls = Array.from(sessionUploadedQrUrlsRef.current);
    sessionUploadedQrUrlsRef.current.clear();
    cleanupUnsavedQrUrls(tempUrls);
    onClose();
  };

  const handleUploadQrFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingQr(true);
    setQrUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("teamId", effectiveTeamId);
      const res = await fetch("/api/liff/special-events/upload-qr", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as {
        success?: boolean;
        url?: string;
        error?: string;
      };
      if (!res.ok || !data.success || !data.url) {
        throw new Error(
          data.error || "QRコード画像のアップロードに失敗しました"
        );
      }

      const prevUrl = paymentConfig.paypayQrImageUrl;
      if (
        prevUrl &&
        prevUrl !== data.url &&
        sessionUploadedQrUrlsRef.current.has(prevUrl)
      ) {
        sessionUploadedQrUrlsRef.current.delete(prevUrl);
        cleanupUnsavedQrUrls([prevUrl]);
      }

      const initialSavedQr =
        sanitizeSpecialEventPaymentConfig(editingEvent?.paymentConfig)
          .paypayQrImageUrl || "";
      if (data.url !== initialSavedQr && data.url !== "/liff-logo.png") {
        sessionUploadedQrUrlsRef.current.add(data.url);
      }
      setPaymentConfig((prev) => ({
        ...prev,
        paypayQrImageUrl: data.url!,
      }));
      toast.success("PayPay QRコード画像をアップロードしました");
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "QRコード画像のアップロードに失敗しました";
      setQrUploadError(msg);
      toast.error(msg);
    } finally {
      setUploadingQr(false);
    }
  };

  const handleRemoveQrImage = () => {
    const currentUrl = paymentConfig.paypayQrImageUrl;
    if (currentUrl && sessionUploadedQrUrlsRef.current.has(currentUrl)) {
      sessionUploadedQrUrlsRef.current.delete(currentUrl);
      cleanupUnsavedQrUrls([currentUrl]);
    }
    setPaymentConfig((prev) => ({
      ...prev,
      paypayQrImageUrl: "",
    }));
  };

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setExpandedTextField(null);
      return;
    }
    sessionUploadedQrUrlsRef.current.clear();
    setUploadingQr(false);
    setQrUploadError(null);
    setExpandedTextField(null);
    setConfirmDeleteChecked(false);
    setNewOptionDrafts({});
    setViewerSearch("");

    if (editingEvent) {
      const initialUrls = resolveInitialEventUrls(editingEvent);
      setTitle(editingEvent.title);
      setGroupTitle(editingEvent.groupTitle || "");
      setCategory(editingEvent.category);
      setMode(editingEvent.mode);
      setResponseUnit(editingEvent.responseUnit || "household");
      setStatus(editingEvent.status);
      const existingPubDate = editingEvent.publishDate || "";
      setPublishDate(existingPubDate);
      setPublishTiming(
        editingEvent.status === "draft"
          ? "draft"
          : editingEvent.status === "open" &&
            editingEvent.publishState === "scheduled" &&
            existingPubDate
          ? "scheduled"
          : "immediate"
      );
      setEventDate(editingEvent.eventDate || "");
      setStartTime(editingEvent.startTime || "18:00");
      setEndTime(editingEvent.endTime || "20:30");
      setLocation(editingEvent.location || "");
      setLocationUrl(initialUrls.locationUrl);
      setVenueSiteUrl(initialUrls.venueSiteUrl);
      setInterimDeadlineDate(editingEvent.interimDeadlineDate || "");
      setDeadlineDate(editingEvent.deadlineDate || "");
      setDescription(editingEvent.description || "");
      setImportantNotice(editingEvent.importantNotice || "");
      setIncludeStaff(editingEvent.includeStaff !== false);
      setIncludePlayers(editingEvent.includePlayers !== false);
      setAllowCompanions(editingEvent.allowCompanions);
      setUseFeeCalculation(editingEvent.useFeeCalculation);
      setPaymentConfig(
        sanitizeSpecialEventPaymentConfig(editingEvent.paymentConfig)
      );
      setFeeTiers(
        editingEvent.feeTiers.length > 0
          ? editingEvent.feeTiers.map((t) => ({ ...t }))
          : DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t }))
      );
      setCandidateDates(
        editingEvent.candidateDates.map((c) => ({ ...c }))
      );
      setQuestions(
        editingEvent.questions.map((q) => ({
          ...q,
          options: [...q.options],
          ...(q.optionFees ? { optionFees: { ...q.optionFees } } : {}),
          ...(q.freeTextOptions
            ? { freeTextOptions: [...q.freeTextOptions] }
            : {}),
        }))
      );
      setResultsVisibility(editingEvent.resultsVisibility || "all");
      setResultViewerMemberIds(
        Array.isArray(editingEvent.resultViewerMemberIds)
          ? [...editingEvent.resultViewerMemberIds]
          : []
      );
    } else {
      const startMode: SpecialEventMode = initialMode || "rsvp";
      const tpl =
        startMode === "survey"
          ? SPECIAL_EVENT_TEMPLATES.find((t) => t.mode === "survey") ||
            SPECIAL_EVENT_TEMPLATES[0]
          : startMode === "date_poll"
          ? SPECIAL_EVENT_TEMPLATES.find((t) => t.mode === "date_poll") ||
            SPECIAL_EVENT_TEMPLATES[0]
          : SPECIAL_EVENT_TEMPLATES[0];
      const [sat1, sat2] = getNextWeekendDateStrings();
      setTitle("");
      setGroupTitle((initialGroupTitle || "").trim());
      setCategory(startMode === "survey" ? "survey" : tpl.category);
      setMode(startMode);
      setResponseUnit(tpl.responseUnit || "household");
      setStatus("open");
      setPublishDate("");
      setPublishTiming("immediate");
      setEventDate(startMode === "survey" ? "" : sat1);
      setStartTime(tpl.startTime);
      setEndTime(tpl.endTime);
      setLocation("");
      setLocationUrl("");
      setVenueSiteUrl("");
      setInterimDeadlineDate("");
      setDeadlineDate("");
      setDescription("");
      setImportantNotice("");
      setIncludeStaff(tpl.includeStaff);
      setIncludePlayers(tpl.includePlayers !== false);
      setAllowCompanions(tpl.allowCompanions);
      setUseFeeCalculation(tpl.useFeeCalculation);
      setPaymentConfig(sanitizeSpecialEventPaymentConfig(tpl.paymentConfig));
      setFeeTiers(
        tpl.feeTiers.length > 0
          ? tpl.feeTiers.map((t) => ({ ...t }))
          : DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t }))
      );
      setResultsVisibility("all");
      setResultViewerMemberIds([]);
      setCandidateDates([
        {
          id: makeLocalId("cand"),
          dateStr: sat1,
          startTime: "18:00",
          endTime: "20:30",
          note: "第1候補",
        },
        {
          id: makeLocalId("cand"),
          dateStr: sat2,
          startTime: "18:00",
          endTime: "20:30",
          note: "第2候補",
        },
      ]);
      setQuestions(
        tpl.questions.map((q) => ({
          ...q,
          id: makeLocalId("q"),
          options: [...q.options],
          ...(q.optionFees ? { optionFees: { ...q.optionFees } } : {}),
          ...(q.freeTextOptions
            ? { freeTextOptions: [...q.freeTextOptions] }
            : {}),
        }))
      );
    }
  }, [editingEvent, initialGroupTitle, initialMode, isOpen]);

  if (!mounted || !isOpen) return null;

  const isSurveyMode = mode === "survey";

  const handleSelectMode = (nextMode: SpecialEventMode) => {
    setMode(nextMode);
    if (nextMode === "survey") {
      if (category === "party") {
        setCategory("survey");
      }
      setAllowCompanions(false);
      setUseFeeCalculation(false);
      if (questions.length === 0) {
        setQuestions([
          {
            id: makeLocalId("q"),
            title: "",
            type: "single",
            options: ["はい", "いいえ"],
            required: true,
          },
        ]);
      }
    } else if (nextMode === "date_poll") {
      setResponseUnit("household");
      setUseFeeCalculation(false);
      if (candidateDates.length === 0) {
        const [sat1, sat2] = getNextWeekendDateStrings();
        setCandidateDates([
          {
            id: makeLocalId("cand"),
            dateStr: sat1,
            startTime: startTime || "18:00",
            endTime: endTime || "20:30",
            note: "第1候補",
          },
          {
            id: makeLocalId("cand"),
            dateStr: sat2,
            startTime: startTime || "18:00",
            endTime: endTime || "20:30",
            note: "第2候補",
          },
        ]);
      }
    } else {
      setResponseUnit("household");
      if (feeTiers.length === 0) {
        setFeeTiers(DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t })));
      }
    }
  };

  const handleSelectIncludeStaff = (nextVal: boolean) => {
    setIncludeStaff(nextVal);
    setFeeTiers((prev) =>
      prev.map((t) => {
        if (t.id !== "adult") return t;
        if (!nextVal && t.label === "大人（保護者・指導者）") {
          return { ...t, label: "大人（保護者）" };
        }
        if (nextVal && t.label === "大人（保護者）") {
          return { ...t, label: "大人（保護者・指導者）" };
        }
        return t;
      })
    );
  };

  const handleSelectIncludePlayers = (nextVal: boolean) => {
    setIncludePlayers(nextVal);
    setFeeTiers((prev) =>
      prev.map((t) => {
        if (t.id !== "player") return t;
        return { ...t, enabled: nextVal };
      })
    );
  };

  const applyTemplate = (tplId: string) => {
    const tpl = SPECIAL_EVENT_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    if (!title.trim()) {
      setTitle(tpl.titlePlaceholder);
    }
    setCategory(tpl.category);
    setMode(tpl.mode);
    setResponseUnit(tpl.responseUnit || "household");
    setStartTime(tpl.startTime);
    setEndTime(tpl.endTime);
    setIncludeStaff(tpl.includeStaff);
    setIncludePlayers(tpl.includePlayers !== false);
    setAllowCompanions(tpl.allowCompanions);
    setUseFeeCalculation(tpl.useFeeCalculation);
    setPaymentConfig(sanitizeSpecialEventPaymentConfig(tpl.paymentConfig));
    setFeeTiers(
      tpl.feeTiers.length > 0
        ? tpl.feeTiers.map((t) => ({ ...t }))
        : DEFAULT_SPECIAL_EVENT_FEE_TIERS.map((t) => ({ ...t }))
    );
    setQuestions(
      tpl.questions.map((q) => ({
        ...q,
        id: makeLocalId("q"),
        options: [...q.options],
        ...(q.optionFees ? { optionFees: { ...q.optionFees } } : {}),
        ...(q.freeTextOptions
          ? { freeTextOptions: [...q.freeTextOptions] }
          : {}),
      }))
    );
    if (tpl.mode === "date_poll" && candidateDates.length === 0) {
      const [sat1, sat2] = getNextWeekendDateStrings();
      setCandidateDates([
        {
          id: makeLocalId("cand"),
          dateStr: sat1,
          startTime: tpl.startTime,
          endTime: tpl.endTime,
          note: "第1候補",
        },
        {
          id: makeLocalId("cand"),
          dateStr: sat2,
          startTime: tpl.startTime,
          endTime: tpl.endTime,
          note: "第2候補",
        },
      ]);
    }
    toast.success(`「${tpl.label}」のひな形をセットしました！`);
  };

  const handleAddPresetQuestion = (presetId: string) => {
    const preset = SURVEY_QUESTION_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setQuestions((prev) => [
      ...prev,
      {
        id: makeLocalId("q"),
        title: preset.question.title,
        type: preset.question.type,
        options: [...preset.question.options],
        required: preset.question.required,
        placeholder: preset.question.placeholder,
      },
    ]);
    toast.success("アンケート項目を追加しました");
  };

  const handleAddCustomQuestion = () => {
    setQuestions((prev) => [
      ...prev,
      {
        id: makeLocalId("q"),
        title: "",
        type: "single",
        options: ["はい", "いいえ"],
        required: isSurveyMode,
      },
    ]);
  };

  const handleMoveQuestion = (idx: number, dir: -1 | 1) => {
    setQuestions((prev) => {
      const targetIdx = idx + dir;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, moved);
      return copy;
    });
  };

  const handleSubmit = async (addAnotherInGroup = false) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      toast.error(
        isSurveyMode
          ? "アンケート名（例：ウェアサイズ調査）を入力してください"
          : "イベント名（例：2026年 忘年会）を入力してください"
      );
      return;
    }
    const cleanGroupTitle = groupTitle.trim().slice(0, 60) || null;
    const normalizedVenueSiteUrl = isSurveyMode
      ? ""
      : normalizeVenueSiteInputUrl(venueSiteUrl);
    if (
      normalizedVenueSiteUrl &&
      !validateSafeHttpUrl(normalizedVenueSiteUrl, { allowEmpty: false }).ok
    ) {
      toast.error(
        "食べログ・お店サイトのURLは https:// で始まる正しいWebアドレスを入力してください"
      );
      return;
    }
    if (
      interimDeadlineDate &&
      deadlineDate &&
      interimDeadlineDate > deadlineDate
    ) {
      toast.error(
        "中間回答期限は、最終回答期限（最終日）と同じか前の日付を設定してください"
      );
      return;
    }
    const effectiveStatus: SpecialEventStatus =
      publishTiming === "draft"
        ? "draft"
        : status === "draft"
        ? "open"
        : status;
    const isDraftSave = effectiveStatus === "draft";
    const effectivePublishDate =
      publishTiming === "immediate"
        ? null
        : publishDate.trim() || null;

    if (
      !isDraftSave &&
      effectivePublishDate &&
      deadlineDate &&
      effectivePublishDate > deadlineDate
    ) {
      toast.error(
        "公開予約日は、最終回答期限（最終日）と同じか前の日付を設定してください"
      );
      return;
    }
    if (!isDraftSave && mode === "date_poll") {
      const validCands = candidateDates.filter((c) =>
        /^\d{4}-\d{2}-\d{2}$/.test(c.dateStr)
      );
      if (validCands.length === 0) {
        toast.error("候補日を1つ以上設定してください");
        return;
      }
    }
    if (!isDraftSave && isSurveyMode && questions.length === 0) {
      toast.error("単純アンケートでは設問を1つ以上追加してください");
      return;
    }
    if (!isDraftSave) {
      for (const q of questions) {
        if (!q.title.trim()) {
          toast.error("未入力のアンケート質問文があります（不要な枠は削除してください）");
          return;
        }
        if ((q.type === "single" || q.type === "multiple") && q.options.length === 0) {
          toast.error(`「${q.title}」の選択肢を1つ以上追加してください`);
          return;
        }
      }
    }

    const effectiveUnit: SpecialEventResponseUnit = isSurveyMode
      ? responseUnit
      : "household";
    const effectiveIncludeStaff =
      isSurveyMode && effectiveUnit === "player" ? false : includeStaff;
    const effectiveIncludePlayers =
      isSurveyMode && effectiveUnit === "player" ? true : includePlayers;

    const effectiveUseFeeCalculation =
      mode === "date_poll" ? false : useFeeCalculation;
    let normalizedPaymentConfig = sanitizeSpecialEventPaymentConfig(null);
    if (effectiveUseFeeCalculation) {
      if (paymentConfig.allowedMethods.includes("paypay")) {
        const linkCheck = validatePayPayLinkUrlInput(
          paymentConfig.paypayLinkUrl
        );
        if (!linkCheck.ok) {
          toast.error(linkCheck.error);
          return;
        }
        normalizedPaymentConfig = sanitizeSpecialEventPaymentConfig({
          ...paymentConfig,
          paypayLinkUrl: linkCheck.url,
        });
      } else {
        normalizedPaymentConfig = sanitizeSpecialEventPaymentConfig(
          paymentConfig
        );
      }
      if (
        normalizedPaymentConfig.paymentStartDate &&
        normalizedPaymentConfig.paymentDueDate &&
        normalizedPaymentConfig.paymentStartDate >
          normalizedPaymentConfig.paymentDueDate
      ) {
        toast.error(
          "集金開始日はお支払い期限と同じか前の日付を指定してください"
        );
        return;
      }
    }

    const ok = await onSave(
      {
        title: cleanTitle,
        groupTitle: cleanGroupTitle,
        category,
        mode,
        responseUnit: effectiveUnit,
        status: effectiveStatus,
        publishDate: effectivePublishDate,
        eventDate: mode === "rsvp" && eventDate ? eventDate : null,
        startTime: isSurveyMode ? null : startTime || null,
        endTime: isSurveyMode ? null : endTime || null,
        location: isSurveyMode ? "" : location.trim(),
        locationUrl: isSurveyMode ? "" : normalizeRawMapUrlInput(locationUrl),
        venueSiteUrl: normalizedVenueSiteUrl,
        interimDeadlineDate: interimDeadlineDate || null,
        deadlineDate: deadlineDate || null,
        description: description.trim(),
        importantNotice: importantNotice.trim(),
        includeStaff: effectiveIncludeStaff,
        includePlayers: effectiveIncludePlayers,
        allowCompanions: isSurveyMode ? false : allowCompanions,
        useFeeCalculation: effectiveUseFeeCalculation,
        feeTiers: isSurveyMode ? [] : feeTiers,
        paymentConfig: normalizedPaymentConfig,
        candidateDates: isSurveyMode ? [] : candidateDates,
        questions,
        resultsVisibility,
        resultViewerMemberIds:
          resultsVisibility === "selected_members" ? resultViewerMemberIds : [],
      },
      { addAnotherInGroup }
    );

    if (ok !== false) {
      const keepQr = effectiveUseFeeCalculation
        ? normalizedPaymentConfig.paypayQrImageUrl
        : "";
      const unusedTempUrls = Array.from(
        sessionUploadedQrUrlsRef.current
      ).filter((u) => u !== keepQr);
      sessionUploadedQrUrlsRef.current.clear();
      cleanupUnsavedQrUrls(unusedTempUrls);
    }

    if (addAnotherInGroup && ok !== false && !editingEvent) {
      // 同じ「くくり」・期限・単位を維持して次のアンケート作成へ即リセット
      setTitle("");
      setDescription("");
      setImportantNotice("");
      setNewOptionDrafts({});
      setMode("survey");
      setCategory("survey");
      setUseFeeCalculation(false);
      setPaymentConfig(sanitizeSpecialEventPaymentConfig(null));
      setQuestions([
        {
          id: makeLocalId("q"),
          title: "",
          type: "single",
          options: ["はい", "いいえ"],
          required: true,
        },
      ]);
    }
  };

  const handleConfirmDelete = async () => {
    if (!editingEvent || !onDelete || !confirmDeleteChecked) return;
    setIsDeleting(true);
    try {
      await onDelete(editingEvent.id);
    } finally {
      setIsDeleting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={handleRequestClose}
    >
      <div
        className="w-full max-w-xl max-h-[88dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 Dark Cap Header */}
        <div
          className={cn(
            "px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] flex items-center justify-between gap-2 shrink-0",
            isSurveyMode
              ? "border-primary"
              : mode === "date_poll"
              ? "border-amber-500"
              : "border-teal-500"
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={cn(
                "w-7 h-7 rounded-xl flex items-center justify-center shrink-0",
                isSurveyMode
                  ? "bg-primary text-primary-foreground"
                  : mode === "date_poll"
                  ? "bg-amber-500 text-slate-950"
                  : "bg-teal-500 text-slate-950"
              )}
            >
              {isSurveyMode ? (
                <ClipboardList className="w-4 h-4" />
              ) : (
                <PartyPopper className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-white truncate">
                {editingEvent
                  ? isSurveyMode
                    ? "アンケートを編集"
                    : "行事・アンケートを編集"
                  : isSurveyMode
                  ? "アンケートを新規作成"
                  : "行事・アンケートを新規作成"}
              </h2>
              <p className="text-[10px] font-bold text-slate-300 truncate">
                {isSurveyMode
                  ? "設問を集計（オプション料金・PayPay集金にも対応／同じ「くくり」で複数作成もOK）"
                  : "通常の練習出欠とは別枠で家族・兄弟同伴やアンケートを集計"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRequestClose}
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-5 bg-card">
          {/* 1. ひな形ワンタップ反映（新規作成時） */}
          {!editingEvent && (
            <div className="rounded-2xl border border-border bg-muted/40 p-3 space-y-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span className="text-[11px] font-black text-foreground">
                  かんたん初期セット（タップで自動入力）
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {SPECIAL_EVENT_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl.id)}
                    className="p-2 rounded-xl border border-border bg-card hover:border-teal-500/50 text-left transition-all active:scale-[0.98] cursor-pointer shadow-2xs"
                  >
                    <p className="text-[11px] font-black text-foreground truncate">
                      {tpl.label}
                    </p>
                    <p className="text-[9.5px] font-bold text-muted-foreground line-clamp-1 mt-0.5">
                      {tpl.description}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 2. 募集モード切替（3モード：本出欠 / 日程調整 / 単純アンケート） */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-foreground block">
              作成タイプ
            </label>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-muted border border-border">
              <button
                type="button"
                onClick={() => handleSelectMode("rsvp")}
                className={cn(
                  "py-2 px-1.5 rounded-xl text-[11px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                  mode === "rsvp"
                    ? "bg-card text-foreground font-black border-2 border-teal-500 shadow-xs"
                    : "text-muted-foreground font-bold border border-transparent"
                )}
              >
                <span>📅 本出欠</span>
                <span className="text-[9px] opacity-80 leading-tight">
                  家族・会費集計
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectMode("date_poll")}
                className={cn(
                  "py-2 px-1.5 rounded-xl text-[11px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                  mode === "date_poll"
                    ? "bg-card text-foreground font-black border-2 border-amber-500 shadow-xs"
                    : "text-muted-foreground font-bold border border-transparent"
                )}
              >
                <span>🗳️ 日程調整</span>
                <span className="text-[9px] opacity-80 leading-tight">
                  候補日◯△×
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectMode("survey")}
                className={cn(
                  "py-2 px-1.5 rounded-xl text-[11px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                  mode === "survey"
                    ? "bg-card text-foreground font-black border-2 border-primary shadow-xs"
                    : "text-muted-foreground font-bold border border-transparent"
                )}
              >
                <span>📋 アンケート</span>
                <span className="text-[9px] opacity-80 leading-tight">
                  単純アンケート
                </span>
              </button>
            </div>
          </div>

          {/* 2A. くくり（グループ／テーマ）設定：複数のアンケートを1つにまとめる */}
          <div className="rounded-2xl border border-border bg-muted/25 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11.5px] font-black text-foreground flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-primary shrink-0" />
                <span>くくり（グループ名・任意）</span>
              </label>
              {groupTitle && (
                <button
                  type="button"
                  onClick={() => setGroupTitle("")}
                  className="text-[10px] font-black text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  単独に戻す
                </button>
              )}
            </div>
            <input
              type="text"
              maxLength={60}
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
              placeholder="例：2026年 新年度アンケート / 春季合宿関連（空欄なら単独表示）"
              className="w-full h-9.5 px-3 rounded-xl border border-border bg-card text-xs font-bold text-foreground focus:outline-none focus:border-primary"
            />
            {existingGroupTitles.length > 0 && (
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-muted-foreground block">
                  既存のくくりから選ぶ:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {existingGroupTitles.map((gName) => {
                    const isSelected = groupTitle.trim() === gName;
                    return (
                      <button
                        key={gName}
                        type="button"
                        onClick={() => setGroupTitle(isSelected ? "" : gName)}
                        className={cn(
                          "px-2.5 py-1 rounded-full border text-[10.5px] font-black transition-all active:scale-95 cursor-pointer",
                          isSelected
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card text-foreground border-border hover:border-primary/50"
                        )}
                      >
                        📁 {gName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <p className="text-[10px] font-bold text-muted-foreground leading-snug">
              同じ「くくり」名を設定すると、一覧で1つのグループ枠にまとまり、複数アンケートをまとめて回答・LINE一括案内できます
            </p>
          </div>

          {/* 2B. 単純アンケート専用：回答・集計単位の選択 */}
          {isSurveyMode && (
            <div className="space-y-1.5">
              <label className="text-xs font-black text-foreground block">
                回答・集計の単位
              </label>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-muted border border-border">
                {SPECIAL_EVENT_RESPONSE_UNITS.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setResponseUnit(u.id);
                      if (u.id === "player") {
                        setIncludeStaff(false);
                      }
                    }}
                    className={cn(
                      "py-2 px-1.5 rounded-xl text-[11px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                      responseUnit === u.id
                        ? "bg-card text-foreground font-black border-2 border-primary shadow-xs"
                        : "text-muted-foreground font-bold border border-transparent"
                    )}
                  >
                    <span>
                      {u.icon} {u.shortLabel}
                    </span>
                    <span className="text-[9px] opacity-80 leading-tight">
                      {u.id === "household"
                        ? "〇〇家単位"
                        : u.id === "individual"
                        ? "選手・保護者別"
                        : "部員1人ずつ"}
                    </span>
                  </button>
                ))}
              </div>
              {editingEvent &&
                editingEvent.responseUnit !== responseUnit &&
                editingEvent.summary.respondedHouseholdCount > 0 && (
                  <p className="text-[10.5px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-2.5 py-1.5">
                    ※ すでに回答があるため、回答単位を切り替えると集計対象キーが変わります
                  </p>
                )}
            </div>
          )}

          {/* 2C. 集計対象メンバー（選手・スタッフをそれぞれ含める／除外する） */}
          {(!isSurveyMode || responseUnit !== "player") && (() => {
            const targetPreview = formatSpecialEventTargetAudienceSummary({
              mode,
              responseUnit,
              includeStaff,
              includePlayers,
            });
            return (
              <div className="space-y-2 rounded-2xl border border-border bg-muted/25 p-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-black text-foreground">
                    集計対象メンバー
                  </label>
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-full text-[10px] font-black border shrink-0",
                      targetPreview.tone === "all"
                        ? "bg-teal-500/12 text-teal-800 dark:text-teal-300 border-teal-500/30"
                        : targetPreview.tone === "parents_only"
                        ? "bg-indigo-500/12 text-indigo-800 dark:text-indigo-300 border-indigo-500/30"
                        : "bg-sky-500/12 text-sky-800 dark:text-sky-300 border-sky-500/30"
                    )}
                  >
                    {targetPreview.icon} {targetPreview.fullLabel}
                  </span>
                </div>

                {/* 選手（部員）を含める / 除外する */}
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11px] font-black text-foreground block">
                      ⚾ 選手（部員）
                    </span>
                    <span className="text-[9.5px] font-bold text-muted-foreground block">
                      父母会・大人向け行事では「除外する」を選択
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-muted border border-border shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSelectIncludePlayers(true)}
                      className={cn(
                        "h-7 px-2.5 rounded-lg text-[11px] transition-all cursor-pointer",
                        includePlayers
                          ? "bg-card text-foreground font-black border border-teal-500 shadow-2xs"
                          : "text-muted-foreground font-bold border border-transparent"
                      )}
                    >
                      含める
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectIncludePlayers(false)}
                      className={cn(
                        "h-7 px-2.5 rounded-lg text-[11px] transition-all cursor-pointer",
                        !includePlayers
                          ? "bg-card text-foreground font-black border border-indigo-500 shadow-2xs"
                          : "text-muted-foreground font-bold border border-transparent"
                      )}
                    >
                      除外する
                    </button>
                  </div>
                </div>

                {/* スタッフ（監督・指導者）を含める / 除外する */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/70">
                  <div className="min-w-0">
                    <span className="text-[11px] font-black text-foreground block">
                      🧢 スタッフ（監督・指導者）
                    </span>
                    <span className="text-[9.5px] font-bold text-muted-foreground block">
                      ご家庭のみ対象にしたい場合は「除外する」を選択
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-muted border border-border shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSelectIncludeStaff(true)}
                      className={cn(
                        "h-7 px-2.5 rounded-lg text-[11px] transition-all cursor-pointer",
                        includeStaff
                          ? "bg-card text-foreground font-black border border-teal-500 shadow-2xs"
                          : "text-muted-foreground font-bold border border-transparent"
                      )}
                    >
                      含める
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectIncludeStaff(false)}
                      className={cn(
                        "h-7 px-2.5 rounded-lg text-[11px] transition-all cursor-pointer",
                        !includeStaff
                          ? "bg-card text-foreground font-black border border-sky-500 shadow-2xs"
                          : "text-muted-foreground font-bold border border-transparent"
                      )}
                    >
                      除外する
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 2D. 🔒 結果・集計・まとめの参照権限（プライバシー・セキュリティ設定） */}
          <div className="space-y-2 rounded-2xl border border-border bg-muted/25 p-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-black text-foreground flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>結果・集計・まとめの参照権限</span>
              </label>
              <span
                className={cn(
                  "px-2 py-0.5 rounded-full text-[9.5px] font-black border shrink-0",
                  getSpecialEventResultsVisibilityMeta(resultsVisibility)
                    .badgeClass
                )}
              >
                {getSpecialEventResultsVisibilityMeta(resultsVisibility).icon}{" "}
                {
                  getSpecialEventResultsVisibilityMeta(resultsVisibility)
                    .shortLabel
                }
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-muted border border-border">
              {SPECIAL_EVENT_RESULTS_VISIBILITIES.map((vis) => {
                const isSelected = resultsVisibility === vis.id;
                return (
                  <button
                    key={vis.id}
                    type="button"
                    onClick={() => setResultsVisibility(vis.id)}
                    className={cn(
                      "py-2 px-1.5 rounded-xl text-[10.5px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                      isSelected
                        ? vis.id === "selected_members"
                          ? "bg-card text-foreground font-black border-2 border-rose-500 shadow-xs"
                          : vis.id === "managers_only"
                          ? "bg-card text-foreground font-black border-2 border-amber-500 shadow-xs"
                          : "bg-card text-foreground font-black border-2 border-teal-500 shadow-xs"
                        : "text-muted-foreground font-bold border border-transparent"
                    )}
                  >
                    <span>
                      {vis.icon} {vis.shortLabel}
                    </span>
                    <span className="text-[8.5px] opacity-80 leading-tight">
                      {vis.id === "all"
                        ? "全員が閲覧可"
                        : vis.id === "managers_only"
                        ? "作成者＋管理者"
                        : "厳格メンバー指定"}
                    </span>
                  </button>
                );
              })}
            </div>

            <p className="text-[10.5px] font-bold text-muted-foreground leading-relaxed">
              {
                getSpecialEventResultsVisibilityMeta(resultsVisibility)
                  .description
              }
            </p>

            {resultsVisibility === "selected_members" && (
              <div className="space-y-2 pt-1">
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/8 px-2.5 py-2 text-[10.5px] font-bold text-rose-800 dark:text-rose-200 leading-relaxed">
                  🔒 <strong>厳格プライバシー保護：</strong>
                  作成者（あなた）と下で選んだメンバーのみ結果・集計・まとめを参照できます。
                  <strong>指定外の監督・チーム管理者を含む他メンバーには他人の回答や集計が一切表示されません。</strong>
                </div>

                {/* 検索＋一括選択クイックボタン */}
                <div className="space-y-1.5">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={viewerSearch}
                      onChange={(e) => setViewerSearch(e.target.value)}
                      placeholder="メンバー名・役職で絞り込み..."
                      className="w-full h-8 pl-8 pr-2.5 rounded-xl border border-border bg-card text-[11px] font-bold text-foreground focus:outline-none focus:border-rose-500"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const mgrIds = viewerCandidates
                          .filter((c) => c.isManager)
                          .map((c) => c.memberId);
                        setResultViewerMemberIds((prev) =>
                          Array.from(new Set([...prev, ...mgrIds]))
                        );
                      }}
                      className="px-2 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[10px] font-black text-foreground cursor-pointer active:scale-95 transition-all"
                    >
                      ＋ 管理者・指導者を追加
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const staffIds = viewerCandidates
                          .filter((c) =>
                            typeof c.isStaff === "boolean"
                              ? c.isStaff
                              : c.memberType === "staff"
                          )
                          .map((c) => c.memberId);
                        setResultViewerMemberIds((prev) =>
                          Array.from(new Set([...prev, ...staffIds]))
                        );
                      }}
                      className="px-2 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[10px] font-black text-foreground cursor-pointer active:scale-95 transition-all"
                    >
                      ＋ スタッフを追加
                    </button>
                    {resultViewerMemberIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setResultViewerMemberIds([])}
                        className="px-2 py-1 rounded-lg border border-rose-500/30 bg-rose-500/8 text-[10px] font-black text-rose-700 dark:text-rose-300 cursor-pointer active:scale-95 transition-all"
                      >
                        選択をクリア
                      </button>
                    )}
                    <span className="ml-auto text-[10px] font-black text-rose-700 dark:text-rose-300 tabular-nums">
                      指定中: {resultViewerMemberIds.length}名（＋作成者）
                    </span>
                  </div>
                </div>

                {/* メンバー選択チェックリスト */}
                {viewerCandidates.length === 0 ? (
                  <p className="text-[10.5px] font-bold text-muted-foreground rounded-xl border border-border bg-card px-3 py-2.5">
                    チームメンバーが見つかりません（作成者のみ閲覧可能な状態で保存されます）
                  </p>
                ) : (
                  <div className="max-h-44 overflow-y-auto overscroll-contain rounded-xl border border-border bg-card divide-y divide-border">
                    {viewerCandidates
                      .filter((c) => {
                        const q = viewerSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          c.name.toLowerCase().includes(q) ||
                          c.nameKana.toLowerCase().includes(q) ||
                          c.roleLabel.toLowerCase().includes(q)
                        );
                      })
                      .map((cand) => {
                        const isChecked = resultViewerMemberIds.includes(
                          cand.memberId
                        );
                        const isSelfCreator = Boolean(
                          myMemberId && cand.memberId === myMemberId
                        );
                        return (
                          <label
                            key={cand.memberId}
                            className={cn(
                              "flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition-colors",
                              isChecked
                                ? "bg-rose-500/8"
                                : "hover:bg-muted/40"
                            )}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setResultViewerMemberIds((prev) =>
                                    checked
                                      ? Array.from(
                                          new Set([...prev, cand.memberId])
                                        )
                                      : prev.filter((id) => id !== cand.memberId)
                                  );
                                }}
                                className="w-4 h-4 accent-rose-600 shrink-0"
                              />
                              <span className="text-xs font-black text-foreground truncate">
                                {cand.name}
                              </span>
                              {isSelfCreator && (
                                <span className="px-1.5 py-0.2 rounded-full bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-[9px] font-black shrink-0">
                                  作成者（常時可）
                                </span>
                              )}
                            </div>
                            <span className="px-1.5 py-0.5 rounded-md bg-muted border border-border text-[9.5px] font-bold text-muted-foreground shrink-0">
                              {cand.roleLabel}
                            </span>
                          </label>
                        );
                      })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 3. 基本情報 */}
          <div className="space-y-3 rounded-2xl border border-border bg-muted/25 p-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-black text-foreground block">
                  カテゴリ
                </label>
                <LiffSelect
                  value={category}
                  onChange={(v) => setCategory(v as SpecialEventCategory)}
                  options={CATEGORY_SELECT_OPTIONS}
                  title="イベント種別を選択"
                  accent="teal"
                  size="sm"
                />
              </div>
              {editingEvent && (
                <div className="space-y-1">
                  <label className="text-[11px] font-black text-foreground block">
                    受付ステータス
                  </label>
                  <LiffSelect
                    value={publishTiming === "draft" ? "draft" : status}
                    onChange={(v) => {
                      const next = v as SpecialEventStatus;
                      setStatus(next);
                      if (next === "draft") {
                        setPublishTiming("draft");
                      } else if (next === "open") {
                        setPublishTiming(publishDate ? "scheduled" : "immediate");
                      } else {
                        setPublishTiming("immediate");
                      }
                    }}
                    options={STATUS_SELECT_OPTIONS}
                    title="受付ステータスを選択"
                    accent="teal"
                    size="sm"
                  />
                </div>
              )}
            </div>

            {/* 公開タイミング設定（即時公開 / 公開予約 / 下書きモード） */}
            {(status === "open" || status === "draft") && (
              <div className="rounded-xl border border-border bg-card p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-black text-foreground">
                    公開設定（下書き・公開予約）
                  </label>
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-full text-[9.5px] font-black border",
                      publishTiming === "draft"
                        ? "bg-muted text-muted-foreground border-border"
                        : publishTiming === "scheduled" && publishDate
                        ? "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/35"
                        : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35"
                    )}
                  >
                    {publishTiming === "draft"
                      ? "非公開（下書き）"
                      : publishTiming === "scheduled" && publishDate
                      ? `${formatDateKeyToJaLabel(publishDate) || publishDate}〜 公開予約`
                      : "即時公開"}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-muted border border-border">
                  <button
                    type="button"
                    onClick={() => {
                      setPublishTiming("immediate");
                      setStatus("open");
                      setPublishDate("");
                    }}
                    className={cn(
                      "py-1.5 px-1 rounded-lg text-[10.5px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                      publishTiming === "immediate"
                        ? "bg-card text-foreground font-black border-2 border-emerald-500 shadow-2xs"
                        : "text-muted-foreground font-bold border border-transparent"
                    )}
                  >
                    <span>🚀 今すぐ公開</span>
                    <span className="text-[8.5px] opacity-80 leading-tight">
                      保存と同時に公開
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPublishTiming("scheduled");
                      setStatus("open");
                    }}
                    className={cn(
                      "py-1.5 px-1 rounded-lg text-[10.5px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                      publishTiming === "scheduled"
                        ? "bg-card text-foreground font-black border-2 border-sky-500 shadow-2xs"
                        : "text-muted-foreground font-bold border border-transparent"
                    )}
                  >
                    <span>🗓️ 公開予約</span>
                    <span className="text-[8.5px] opacity-80 leading-tight">
                      日付指定で自動公開
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPublishTiming("draft");
                      setStatus("draft");
                    }}
                    className={cn(
                      "py-1.5 px-1 rounded-lg text-[10.5px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                      publishTiming === "draft"
                        ? "bg-card text-foreground font-black border-2 border-slate-500 shadow-2xs"
                        : "text-muted-foreground font-bold border border-transparent"
                    )}
                  >
                    <span>📝 下書き</span>
                    <span className="text-[8.5px] opacity-80 leading-tight">
                      メンバー非公開
                    </span>
                  </button>
                </div>

                {publishTiming === "scheduled" && (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[10.5px] font-black text-foreground">
                        公開開始日（未設定の場合は即時公開）
                      </label>
                      {publishDate && (
                        <button
                          type="button"
                          onClick={() => setPublishDate("")}
                          className="text-[10px] font-black text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          日付をクリア
                        </button>
                      )}
                    </div>
                    <input
                      type="date"
                      value={publishDate}
                      onChange={(e) => setPublishDate(e.target.value)}
                      className="w-full h-9.5 px-2.5 rounded-xl border border-sky-500/40 bg-card text-xs font-bold text-foreground focus:outline-none focus:border-sky-500"
                    />
                    <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
                      {publishDate
                        ? `指定日（${formatDateKeyToJaLabel(publishDate) || publishDate}）の 0:00（日本時間）に自動で全員へ公開されます。公開までは管理者・作成者のみ確認できます。`
                        : "※日付を指定しないまま保存すると即時公開になります。"}
                    </p>
                  </div>
                )}

                {publishTiming === "draft" && (
                  <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
                    下書き状態は管理者・作成者のみ「行事・アンケート」一覧で確認できます。作成途中でも保存でき、準備ができたら一覧からワンタップで公開できます。
                    {editingEvent && editingEvent.summary.respondedHouseholdCount > 0
                      ? "（※既存の回答データはそのまま保持されます）"
                      : ""}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                {isSurveyMode ? "アンケート名" : "イベント・アンケート名"}{" "}
                <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  isSurveyMode
                    ? "例：ユニフォームサイズ調査 / 保護者係アンケート"
                    : "例：2026年 チーム忘年会・納会"
                }
                className="w-full h-10 px-3 rounded-xl border border-border bg-card text-xs font-bold text-foreground focus:outline-none focus:border-primary"
              />
            </div>

            {!isSurveyMode && (mode === "rsvp" ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-3 sm:col-span-1 space-y-1">
                    <label className="text-[11px] font-black text-foreground block">
                      開催日（カレンダー連動）
                    </label>
                    <input
                      type="date"
                      value={eventDate}
                      onChange={(e) => setEventDate(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-xl border border-border bg-card text-xs font-bold text-foreground"
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-2 grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-black text-foreground block">
                        開始時間
                      </label>
                      <input
                        type="time"
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                        className="w-full h-10 px-2.5 rounded-xl border border-border bg-card text-xs font-bold text-foreground"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-black text-foreground block">
                        終了時間
                      </label>
                      <input
                        type="time"
                        value={endTime}
                        onChange={(e) => setEndTime(e.target.value)}
                        className="w-full h-10 px-2.5 rounded-xl border border-border bg-card text-xs font-bold text-foreground"
                      />
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* 候補日リスト設定 */
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-black text-foreground">
                    候補日リスト（◯ / △ / × で投票）
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setCandidateDates((prev) => [
                        ...prev,
                        {
                          id: makeLocalId("cand"),
                          dateStr: eventDate || getNextWeekendDateStrings()[0],
                          startTime: startTime || "18:00",
                          endTime: endTime || "20:30",
                          note: "",
                        },
                      ])
                    }
                    className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>候補日を追加</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {candidateDates.map((cand, idx) => (
                    <div
                      key={cand.id}
                      className="p-2.5 rounded-xl border border-border bg-card space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[10px] font-black">
                          候補 {idx + 1}
                        </span>
                        {candidateDates.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setCandidateDates((prev) =>
                                prev.filter((c) => c.id !== cand.id)
                              )
                            }
                            className="p-1 rounded-lg text-muted-foreground hover:text-red-600 hover:bg-red-500/10 cursor-pointer"
                            aria-label="候補日を削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <input
                          type="date"
                          value={cand.dateStr}
                          onChange={(e) =>
                            setCandidateDates((prev) =>
                              prev.map((c) =>
                                c.id === cand.id
                                  ? { ...c, dateStr: e.target.value }
                                  : c
                              )
                            )
                          }
                          className="h-9 px-2 rounded-lg border border-border bg-card text-[11px] font-bold"
                        />
                        <input
                          type="time"
                          value={cand.startTime}
                          onChange={(e) =>
                            setCandidateDates((prev) =>
                              prev.map((c) =>
                                c.id === cand.id
                                  ? { ...c, startTime: e.target.value }
                                  : c
                              )
                            )
                          }
                          className="h-9 px-2 rounded-lg border border-border bg-card text-[11px] font-bold"
                        />
                        <input
                          type="time"
                          value={cand.endTime}
                          onChange={(e) =>
                            setCandidateDates((prev) =>
                              prev.map((c) =>
                                c.id === cand.id
                                  ? { ...c, endTime: e.target.value }
                                  : c
                              )
                            )
                          }
                          className="h-9 px-2 rounded-lg border border-border bg-card text-[11px] font-bold"
                        />
                      </div>
                      <input
                        type="text"
                        value={cand.note}
                        onChange={(e) =>
                          setCandidateDates((prev) =>
                            prev.map((c) =>
                              c.id === cand.id
                                ? { ...c, note: e.target.value }
                                : c
                            )
                          )
                        }
                        placeholder="補足メモ（任意：土曜夜・昼の部など）"
                        className="w-full h-8 px-2.5 rounded-lg border border-border bg-muted/30 text-[11px] font-bold"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}

            {/* 会場・お店選択（単純アンケート時は非表示） */}
            {!isSurveyMode && (
              <>
            <div className="space-y-1.5">
              <label className="text-[11px] font-black text-foreground block">
                会場・お店の名前
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="例：海鮮ダイニング 〇〇 駅前店 / 〇〇公民館"
                className="w-full h-10 px-3 rounded-xl border border-border bg-card text-xs font-bold text-foreground focus:outline-none focus:border-primary"
              />
              {grounds.length > 0 && (
                <LiffLocationPicker
                  value={location}
                  onChange={(val) => {
                    setLocation(val);
                    const matchedGround = grounds.find(
                      (g) =>
                        getGroundDisplayLabel(g) === val ||
                        g.name.trim() === val.trim()
                    );
                    if (matchedGround?.mapUrl && !locationUrl.trim()) {
                      setLocationUrl(matchedGround.mapUrl);
                    }
                  }}
                  grounds={grounds}
                  title="登録施設から選ぶ（または上欄に直接お店名を入力）"
                  placeholder="登録グラウンド・施設から選ぶ場合はこちら"
                  size="sm"
                />
              )}
            </div>

            <div className="space-y-1.5 p-3 rounded-xl border border-border bg-muted/20">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-[11.5px] font-black text-foreground flex items-center gap-1.5">
                  <Utensils className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>食べログ・お店／会場のサイトURL（任意）</span>
                </label>
                <div className="flex items-center gap-1.5">
                  {venueSiteUrl && (
                    <button
                      type="button"
                      onClick={() => setVenueSiteUrl("")}
                      className="px-2 py-0.5 rounded-md text-[10px] font-black text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      クリア
                    </button>
                  )}
                  {(() => {
                    const rawPreview = normalizeVenueSiteInputUrl(venueSiteUrl);
                    if (
                      !rawPreview ||
                      !validateSafeHttpUrl(rawPreview, { allowEmpty: false }).ok
                    ) {
                      return null;
                    }
                    const previewHref = sanitizeSafeExternalHref(rawPreview, "");
                    if (!previewHref) return null;
                    const label = resolveVenueSiteLabel(previewHref);
                    return (
                      <a
                        href={previewHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(
                          "px-2.5 py-1 rounded-lg text-white text-[10px] font-black inline-flex items-center gap-1 shrink-0",
                          label === "Instagram"
                            ? "bg-[#E1306C] hover:bg-[#C1275C]"
                            : "bg-amber-600 hover:bg-amber-700"
                        )}
                      >
                        <span>{label}を確認</span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                      </a>
                    );
                  })()}
                </div>
              </div>
              <input
                type="text"
                inputMode="url"
                value={venueSiteUrl}
                onChange={(e) => setVenueSiteUrl(e.target.value)}
                placeholder="https://tabelog.com/... または ホットペッパー・お店や施設の公式HP"
                className="w-full h-10 px-3 rounded-xl border border-border bg-card text-[11.5px] font-bold text-foreground focus:outline-none focus:border-amber-600"
              />
              <p className="text-[10px] font-bold text-muted-foreground leading-snug">
                食べログ・ホットペッパー・ぐるなび・公式HP等を設定すると、案内ページにサイトボタンが表示されます（下のGoogleマップと併用可）
              </p>
            </div>

            <div className="space-y-1.5 p-3 rounded-xl border border-border bg-muted/20">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-[11.5px] font-black text-foreground flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#1A73E8] shrink-0" />
                  <span>Googleマップの地図URL（任意・案内ページに地図表示）</span>
                </label>
                <div className="flex items-center gap-1.5">
                  {locationUrl && (
                    <button
                      type="button"
                      onClick={() => setLocationUrl("")}
                      className="px-2 py-0.5 rounded-md text-[10px] font-black text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      クリア
                    </button>
                  )}
                  <a
                    href={
                      location.trim()
                        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                            location.trim()
                          )}`
                        : "https://maps.google.com"
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] text-white text-[10px] font-black inline-flex items-center gap-1 shrink-0"
                  >
                    <span>Googleマップで検索</span>
                    <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                  </a>
                </div>
              </div>
              <input
                type="text"
                inputMode="url"
                value={locationUrl}
                onChange={(e) => {
                  const raw = e.target.value;
                  setLocationUrl(
                    raw.trim().startsWith("<iframe")
                      ? normalizeRawMapUrlInput(raw)
                      : raw
                  );
                }}
                placeholder="https://maps.app.goo.gl/... または https://www.google.com/maps/..."
                className="w-full h-10 px-3 rounded-xl border border-border bg-card text-[11.5px] font-bold text-foreground focus:outline-none focus:border-[#1A73E8]"
              />
              <p className="text-[10px] font-bold text-muted-foreground leading-snug">
                Googleマップの「共有 ➔ リンクをコピー」（短縮URL可）を貼り付けると、案内ページに会場マップが表示されます
              </p>
              <SpecialEventLocationMapCard
                location={location}
                locationUrl={locationUrl}
                embedMapUrl={
                  editingEvent &&
                  normalizeRawMapUrlInput(editingEvent.locationUrl) ===
                    normalizeRawMapUrlInput(locationUrl)
                    ? editingEvent.embedMapUrl
                    : undefined
                }
                onMoveToVenueSiteUrl={(movedUrl) => {
                  setVenueSiteUrl(movedUrl);
                  setLocationUrl("");
                  toast.success("食べログ・お店サイトURL欄へ移動しました！");
                }}
                previewOnly
              />
            </div>
              </>
            )}

            <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2">
              <div className="space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-foreground flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>回答期限の設定（任意・2段階対応）</span>
                  </span>
                  <span className="px-1.5 py-0.2 rounded bg-amber-500 text-slate-950 text-[9px] font-black shrink-0">
                    中間・最終日
                  </span>
                </div>
                <p className="text-[10px] font-bold text-muted-foreground leading-snug">
                  お店の仮予約・一次集計用の「中間」と、人数確定の「最終日」を設定できます（片方のみの設定も可）
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <label className="text-[10.5px] font-black text-sky-800 dark:text-sky-300">
                      📌 中間回答期限（中間日）
                    </label>
                    {interimDeadlineDate && (
                      <button
                        type="button"
                        onClick={() => setInterimDeadlineDate("")}
                        className="text-[9.5px] font-black text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        クリア
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    value={interimDeadlineDate}
                    max={deadlineDate || undefined}
                    onChange={(e) => setInterimDeadlineDate(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl border border-border bg-card text-[11px] font-bold text-foreground"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <label className="text-[10.5px] font-black text-amber-800 dark:text-amber-300">
                      ⏰ 最終回答期限（最終日）
                    </label>
                    {deadlineDate && (
                      <button
                        type="button"
                        onClick={() => setDeadlineDate("")}
                        className="text-[9.5px] font-black text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        クリア
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    value={deadlineDate}
                    min={interimDeadlineDate || undefined}
                    onChange={(e) => setDeadlineDate(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl border border-border bg-card text-[11px] font-bold text-foreground"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1.5 p-3 rounded-xl border border-border bg-muted/20">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-[11.5px] font-black text-foreground flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                  <span>ご案内・持ち物・連絡事項（任意）</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setDescription((prev) =>
                        appendBulletLine(prev).slice(
                          0,
                          SPECIAL_EVENT_TEXT_MAX_LENGTH
                        )
                      )
                    }
                    className="px-2 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[10px] font-black text-foreground active:scale-95 transition-all cursor-pointer"
                  >
                    ＋「・」
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedTextField("description")}
                    className="px-2.5 py-1 rounded-lg border border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-[10.5px] font-black text-teal-800 dark:text-teal-200 inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                  >
                    <Maximize2 className="w-3 h-3 shrink-0" />
                    <span>大きく入力</span>
                  </button>
                </div>
              </div>
              <AutoGrowEventTextarea
                rows={6}
                minHeightPx={156}
                value={description}
                onChange={setDescription}
                placeholder={
                  "・集合時間、会費の集金方法のご案内\n・コース内容、持ち物、ビンゴ景品や服装の案内など\n（改行して複数行で記載すると自動で枠が広がります）"
                }
                className="border-border focus:border-primary"
              />
            </div>

            <div className="space-y-1.5 p-3 rounded-xl border border-rose-500/35 bg-rose-500/5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-[11.5px] font-black text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>注意事項・特記事項（任意）</span>
                  <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-black shrink-0">
                    常時強調表示
                  </span>
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setImportantNotice((prev) =>
                        appendBulletLine(prev).slice(
                          0,
                          SPECIAL_EVENT_TEXT_MAX_LENGTH
                        )
                      )
                    }
                    className="px-2 py-1 rounded-lg border border-rose-500/30 bg-card hover:bg-rose-500/10 text-[10px] font-black text-rose-800 dark:text-rose-200 active:scale-95 transition-all cursor-pointer"
                  >
                    ＋「・」
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedTextField("importantNotice")}
                    className="px-2.5 py-1 rounded-lg border border-rose-500/45 bg-rose-600 hover:bg-rose-700 text-[10.5px] font-black text-white inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                  >
                    <Maximize2 className="w-3 h-3 shrink-0" />
                    <span>大きく入力</span>
                  </button>
                </div>
              </div>
              <AutoGrowEventTextarea
                rows={5}
                minHeightPx={132}
                value={importantNotice}
                onChange={setImportantNotice}
                placeholder={
                  "・前日18時以降のキャンセルはコース料金100%発生\n・お車での飲酒厳禁／アレルギーがある方は要事前申告 など"
                }
                className="border-rose-500/35 focus:border-rose-500"
              />
            </div>
          </div>

          {/* 4. 家族・兄弟同伴 ＆ 区分別会費設定（単純アンケート時は非表示） */}
          {!isSurveyMode && (
          <div className="rounded-2xl border border-border overflow-hidden bg-card">
            <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-2 border-teal-500 flex items-center justify-between">
              <span className="text-xs font-black flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-teal-400" />
                <span>兄弟・同伴家族 ＆ 会費区分設定</span>
              </span>
            </div>
            <div className="p-3.5 space-y-3">
              <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-border bg-muted/30 cursor-pointer">
                <div>
                  <p className="text-xs font-black text-foreground">
                    👨‍👩‍👧‍👦 兄弟・その他の同伴家族の追加を受け付ける
                  </p>
                  <p className="text-[10px] font-bold text-muted-foreground">
                    名簿外の兄弟・姉妹・幼児・祖父母を区分＋お名前で追加できます
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={allowCompanions}
                  onChange={(e) => setAllowCompanions(e.target.checked)}
                  className="w-4 h-4 accent-teal-600 shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-border bg-muted/30 cursor-pointer">
                <div>
                  <p className="text-xs font-black text-foreground">
                    💰 世帯ごとの会費を自動計算する
                  </p>
                  <p className="text-[10px] font-bold text-muted-foreground">
                    OFFにすると人数区分（大人・小学生・幼児等）のみを集計します
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={useFeeCalculation}
                  onChange={(e) => setUseFeeCalculation(e.target.checked)}
                  className="w-4 h-4 accent-teal-600 shrink-0"
                />
              </label>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black text-foreground">
                    参加区分・単価リスト（お店予約の内訳にも使用）
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setFeeTiers((prev) => [
                        ...prev,
                        {
                          id: makeLocalId("tier"),
                          label: "追加区分",
                          amount: 1000,
                          targetKind: "companion",
                          enabled: true,
                        },
                      ])
                    }
                    className="px-2 py-1 rounded-lg bg-muted hover:bg-muted/80 border border-border text-[10px] font-black text-foreground inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>区分追加</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {feeTiers.map((tier) => (
                    <div
                      key={tier.id}
                      className={cn(
                        "p-2.5 rounded-xl border space-y-2 transition-opacity",
                        tier.enabled
                          ? "border-border bg-card"
                          : "border-border/60 bg-muted/30 opacity-60"
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={tier.enabled}
                          onChange={(e) =>
                            setFeeTiers((prev) =>
                              prev.map((t) =>
                                t.id === tier.id
                                  ? { ...t, enabled: e.target.checked }
                                  : t
                              )
                            )
                          }
                          className="w-4 h-4 accent-teal-600 shrink-0"
                        />
                        <input
                          type="text"
                          value={tier.label}
                          onChange={(e) =>
                            setFeeTiers((prev) =>
                              prev.map((t) =>
                                t.id === tier.id
                                  ? { ...t, label: e.target.value }
                                  : t
                              )
                            )
                          }
                          className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-border bg-card text-[11px] font-black text-foreground"
                        />
                        {useFeeCalculation && (
                          <div className="flex items-center gap-1 shrink-0">
                            <input
                              type="number"
                              min={0}
                              step={100}
                              value={tier.amount}
                              onChange={(e) =>
                                setFeeTiers((prev) =>
                                  prev.map((t) =>
                                    t.id === tier.id
                                      ? {
                                          ...t,
                                          amount: Math.max(
                                            0,
                                            Number(e.target.value) || 0
                                          ),
                                        }
                                      : t
                                  )
                                )
                              }
                              className="w-20 h-8 px-2 rounded-lg border border-border bg-card text-right text-[11px] font-black tabular-nums"
                            />
                            <span className="text-[10px] font-black text-muted-foreground">
                              円
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 pl-6">
                        <LiffSelect
                          value={tier.targetKind}
                          onChange={(v) =>
                            setFeeTiers((prev) =>
                              prev.map((t) =>
                                t.id === tier.id
                                  ? {
                                      ...t,
                                      targetKind:
                                        v as SpecialEventFeeTier["targetKind"],
                                    }
                                  : t
                              )
                            )
                          }
                          options={TIER_TARGET_KIND_OPTIONS}
                          title="対象種別"
                          size="xs"
                          className="flex-1"
                        />
                        {tier.id !== "adult" && tier.id !== "player" && (
                          <button
                            type="button"
                            onClick={() =>
                              setFeeTiers((prev) =>
                                prev.filter((t) => t.id !== tier.id)
                              )
                            }
                            className="p-1 rounded-lg text-muted-foreground hover:text-red-600 cursor-pointer"
                            aria-label="区分を削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
          )}

          {/* 4-survey. 単純アンケート用：集金・金額計算設定 */}
          {isSurveyMode && (
            <div className="rounded-2xl border border-border overflow-hidden bg-card">
              <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-2 border-primary flex items-center justify-between">
                <span className="text-xs font-black flex items-center gap-1.5">
                  <Coins className="w-3.5 h-3.5 text-amber-400" />
                  <span>アンケート集金・オプション金額計算（任意）</span>
                </span>
              </div>
              <div className="p-3.5 space-y-3">
                <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-border bg-muted/30 cursor-pointer">
                  <div>
                    <p className="text-xs font-black text-foreground">
                      💰 集金・金額計算を使う（PayPay対応可）
                    </p>
                    <p className="text-[10px] font-bold text-muted-foreground">
                      グッズ注文・帽子代・参加費などの合算とPayPay送金案内を行います
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={useFeeCalculation}
                    onChange={(e) => setUseFeeCalculation(e.target.checked)}
                    className="w-4 h-4 accent-primary shrink-0"
                  />
                </label>

                {useFeeCalculation && (
                  <div className="p-3 rounded-xl border border-border bg-muted/20 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <label className="text-[11px] font-black text-foreground block">
                          基本金額（1回答あたり・任意・0円可）
                        </label>
                        <p className="text-[10px] font-bold text-muted-foreground">
                          選択肢ごとに料金を変える場合は0円のままでOKです
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <input
                          type="number"
                          min={0}
                          max={1000000}
                          step={100}
                          value={paymentConfig.surveyBaseFeeAmount || ""}
                          onChange={(e) => {
                            const val = Math.max(
                              0,
                              Math.min(
                                1_000_000,
                                Math.floor(Number(e.target.value) || 0)
                              )
                            );
                            setPaymentConfig((prev) => ({
                              ...prev,
                              surveyBaseFeeAmount: val,
                            }));
                          }}
                          placeholder="0"
                          className="w-24 h-8 px-2 rounded-lg border border-border bg-card text-right text-xs font-black tabular-nums"
                        />
                        <span className="text-[11px] font-black text-muted-foreground">
                          円
                        </span>
                      </div>
                    </div>
                    <p className="text-[10px] font-bold text-primary">
                      ※ 各設問（単一選択・複数選択）の選択肢欄に「＋料金（円）」を設定できます
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4b. 集金方法・PayPay設定（行事・有料アンケート共通） */}
          {mode !== "date_poll" && useFeeCalculation && (
            <div className="rounded-2xl border border-border overflow-hidden bg-card">
              <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-2 border-[#FF0033] flex items-center justify-between gap-2">
                <span className="text-xs font-black flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-rose-400" />
                  <span>集金方法・PayPay設定（手数料0円）</span>
                </span>
                {paymentConfig.allowedMethods.includes("paypay") && (
                  <span className="px-2 py-0.5 rounded bg-[#FF0033] text-white text-[10px] font-black shrink-0">
                    PayPay対応
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-3">
                {/* 受付支払方法 */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-black text-foreground block">
                    受け付ける支払い方法（1つ以上選択）
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {SPECIAL_EVENT_PAYMENT_METHODS.map((m) => {
                      const active = paymentConfig.allowedMethods.includes(
                        m.id
                      );
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setPaymentConfig((prev) => {
                              const exists = prev.allowedMethods.includes(
                                m.id
                              );
                              if (exists && prev.allowedMethods.length <= 1) {
                                return prev;
                              }
                              const nextMethods = exists
                                ? prev.allowedMethods.filter((x) => x !== m.id)
                                : [...prev.allowedMethods, m.id];
                              return {
                                ...prev,
                                allowedMethods: nextMethods,
                                paypayEnabled: nextMethods.includes("paypay"),
                              };
                            })
                          }
                          className={cn(
                            "px-3 py-1.5 rounded-xl border text-[11px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer",
                            active
                              ? m.id === "paypay"
                                ? "bg-[#FF0033] text-white border-[#FF0033]"
                                : "bg-[#0f172a] text-white border-[#0f172a]"
                              : "bg-muted/30 text-foreground border-border hover:bg-muted"
                          )}
                        >
                          {active && <Check className="w-3 h-3" />}
                          <span>{m.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 集金（支払申告）の開始タイミング */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-black text-foreground block">
                    集金（支払申告）の開始タイミング
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-muted border border-border">
                    <button
                      type="button"
                      onClick={() =>
                        setPaymentConfig((prev) => ({
                          ...prev,
                          paymentCollectionTiming: "immediate",
                        }))
                      }
                      className={cn(
                        "py-2 px-2 rounded-lg text-[10.5px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                        paymentConfig.paymentCollectionTiming === "immediate"
                          ? "bg-card text-foreground font-black border-2 border-emerald-500 shadow-2xs"
                          : "text-muted-foreground font-bold border border-transparent"
                      )}
                    >
                      <span>⚡ 回答後すぐ支払OK</span>
                      <span className="text-[9px] opacity-80 leading-tight">
                        受付中も締切後も申告可
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPaymentConfig((prev) => ({
                          ...prev,
                          paymentCollectionTiming: "after_deadline",
                        }))
                      }
                      className={cn(
                        "py-2 px-2 rounded-lg text-[10.5px] transition-all cursor-pointer flex flex-col items-center gap-0.5 text-center",
                        paymentConfig.paymentCollectionTiming ===
                          "after_deadline"
                          ? "bg-card text-foreground font-black border-2 border-amber-500 shadow-2xs"
                          : "text-muted-foreground font-bold border border-transparent"
                      )}
                    >
                      <span>🔒 回答締切後に集金開始</span>
                      <span className="text-[9px] opacity-80 leading-tight">
                        締切切替後に支払・申告開放
                      </span>
                    </button>
                  </div>
                </div>

                {/* 集金期間（開始日・支払期限） */}
                <div className="p-2.5 rounded-xl border border-border bg-muted/20 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-black text-foreground">
                        集金期間（任意）
                      </span>
                      {(() => {
                        const periodPreview =
                          formatSpecialEventPaymentPeriodLabel(paymentConfig);
                        if (!periodPreview) return null;
                        return (
                          <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[9.5px] font-black tabular-nums">
                            {periodPreview}
                          </span>
                        );
                      })()}
                    </div>
                    {deadlineDate && (
                      <span className="text-[10px] font-bold text-muted-foreground tabular-nums">
                        （参考：最終回答期限{" "}
                        {formatDateKeyToJaLabel(deadlineDate) || deadlineDate}）
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-muted-foreground block">
                        集金開始日（任意）
                      </label>
                      <input
                        type="date"
                        max={paymentConfig.paymentDueDate || undefined}
                        value={paymentConfig.paymentStartDate || ""}
                        onChange={(e) =>
                          setPaymentConfig((prev) => ({
                            ...prev,
                            paymentStartDate: e.target.value || null,
                          }))
                        }
                        className="w-full h-8 px-2.5 rounded-lg border border-border bg-card text-xs font-bold text-foreground"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-muted-foreground block">
                        お支払い期限（任意）
                      </label>
                      <input
                        type="date"
                        min={paymentConfig.paymentStartDate || undefined}
                        value={paymentConfig.paymentDueDate || ""}
                        onChange={(e) =>
                          setPaymentConfig((prev) => ({
                            ...prev,
                            paymentDueDate: e.target.value || null,
                          }))
                        }
                        className="w-full h-8 px-2.5 rounded-lg border border-border bg-card text-xs font-bold text-foreground"
                      />
                    </div>
                  </div>
                </div>

                {/* PayPay詳細設定 */}
                {paymentConfig.allowedMethods.includes("paypay") && (
                  <div className="rounded-xl border border-[#FF0033]/30 bg-[#FF0033]/[0.04] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-[#FF0033] text-white text-[10px] font-black">
                          PayPay
                        </span>
                        受取先アカウント設定
                      </span>
                      {recentPayPayConfig &&
                        hasPayPayDestinationConfigured(recentPayPayConfig) && (
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentConfig((prev) => ({
                                ...prev,
                                paypayDisplayName:
                                  recentPayPayConfig.paypayDisplayName,
                                paypayId: recentPayPayConfig.paypayId,
                                paypayLinkUrl: recentPayPayConfig.paypayLinkUrl,
                                paypayQrImageUrl:
                                  recentPayPayConfig.paypayQrImageUrl,
                                paymentGuide:
                                  prev.paymentGuide ||
                                  recentPayPayConfig.paymentGuide,
                              }));
                              toast.success("前回のPayPay設定を反映しました");
                            }}
                            className="px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[10.5px] font-black text-primary cursor-pointer"
                          >
                            📋 前回のPayPay設定を反映
                          </button>
                        )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="text-[10.5px] font-black text-foreground block">
                          受取人表示名
                        </label>
                        <input
                          type="text"
                          maxLength={60}
                          value={paymentConfig.paypayDisplayName}
                          onChange={(e) =>
                            setPaymentConfig((prev) => ({
                              ...prev,
                              paypayDisplayName: e.target.value,
                            }))
                          }
                          placeholder="例: 山田 太郎（会計）"
                          className="w-full h-8 px-2.5 rounded-lg border border-border bg-card text-xs font-bold text-foreground"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10.5px] font-black text-foreground block">
                          PayPay ID（推奨）
                        </label>
                        <input
                          type="text"
                          maxLength={60}
                          value={paymentConfig.paypayId}
                          onChange={(e) =>
                            setPaymentConfig((prev) => ({
                              ...prev,
                              paypayId: e.target.value,
                            }))
                          }
                          placeholder="例: taro_yamada_123"
                          className="w-full h-8 px-2.5 rounded-lg border border-border bg-card text-xs font-bold text-foreground"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10.5px] font-black text-foreground block">
                        PayPay 送金・マイコードURL（https://qr.paypay.ne.jp/... 等）
                      </label>
                      <input
                        type="text"
                        maxLength={600}
                        value={paymentConfig.paypayLinkUrl}
                        onChange={(e) =>
                          setPaymentConfig((prev) => ({
                            ...prev,
                            paypayLinkUrl: e.target.value,
                          }))
                        }
                        placeholder="PayPayアプリで発行した共有リンクをそのまま貼り付け"
                        className="w-full h-8 px-2.5 rounded-lg border border-border bg-card text-xs font-bold text-foreground"
                      />
                      {(() => {
                        if (!paymentConfig.paypayLinkUrl.trim()) return null;
                        const linkCheck = validatePayPayLinkUrlInput(
                          paymentConfig.paypayLinkUrl
                        );
                        if (!linkCheck.ok) {
                          return (
                            <p className="text-[10.5px] font-bold text-red-600 dark:text-red-400">
                              ⚠️ {linkCheck.error}
                            </p>
                          );
                        }
                        return (
                          <p className="text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400">
                            ✓ 有効なPayPayリンク（{linkCheck.url}）
                          </p>
                        );
                      })()}
                    </div>

                    {/* QRコード画像アップロード */}
                    <div className="space-y-1.5">
                      <label className="text-[10.5px] font-black text-foreground block">
                        PayPay QRコード画像（任意・マイコードのスクショ等）
                      </label>
                      <input
                        ref={qrFileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={(e) => void handleUploadQrFile(e)}
                        className="hidden"
                      />
                      <div className="flex items-center gap-3 flex-wrap">
                        <button
                          type="button"
                          disabled={uploadingQr}
                          onClick={() => qrFileInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-xs font-black text-foreground inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          {uploadingQr ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {paymentConfig.paypayQrImageUrl
                              ? "QR画像を変更"
                              : "QR画像をアップロード"}
                          </span>
                        </button>

                        {paymentConfig.paypayQrImageUrl && (
                          <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-1.5">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={paymentConfig.paypayQrImageUrl}
                              alt="PayPay QRコードプレビュー"
                              className="w-14 h-14 object-contain rounded bg-white"
                            />
                            <button
                              type="button"
                              onClick={handleRemoveQrImage}
                              className="px-2 py-1 rounded-md text-[10.5px] font-black text-red-600 hover:bg-red-500/10 cursor-pointer"
                            >
                              削除
                            </button>
                          </div>
                        )}
                      </div>
                      {qrUploadError && (
                        <p className="text-[10.5px] font-bold text-red-600 dark:text-red-400">
                          ⚠️ {qrUploadError}
                        </p>
                      )}
                    </div>

                    <div className="flex items-start gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-[10.5px] text-muted-foreground leading-relaxed">
                      <Info className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p>
                          PayPayアプリ下部<strong>「送る」➔「マイコード」</strong>のリンクまたはQR画像をご登録ください（ホーム画面の店舗支払い用QRコードは使用できません）。
                        </p>
                        <p>
                          ※ <strong>ご自身のPayPayアカウントでリンク・QRを開くと、PayPay仕様上「支払いに使えないQRコードです」と表示されます</strong>（動作テストはご家族や他メンバーの別アカウントから行ってください）。
                        </p>
                        <p>
                          ※ チーム内実費精算（個人間送金・手数料0円）向け機能です。受取側は本人確認（eKYC）が必要で、リンク／QRは一定期間で期限切れになる場合があるため PayPay ID の併用登録をおすすめします。
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* 支払い案内メモ */}
                <div className="space-y-1">
                  <label className="text-[11px] font-black text-foreground block">
                    支払い案内メモ（任意）
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={paymentConfig.paymentGuide}
                    onChange={(e) =>
                      setPaymentConfig((prev) => ({
                        ...prev,
                        paymentGuide: e.target.value,
                      }))
                    }
                    placeholder="例: 送金メモに『選手氏名』をご記入のうえ、送金後にイベントカードの「支払済を申告する」を押してください。"
                    className="w-full p-2.5 rounded-xl border border-border bg-card text-xs font-bold text-foreground leading-relaxed resize-y focus:outline-none focus:border-primary"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 5. カスタムアンケート項目 */}
          <div className="rounded-2xl border border-border overflow-hidden bg-card">
            <div
              className={cn(
                "px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-2 flex items-center justify-between",
                isSurveyMode ? "border-primary" : "border-amber-500"
              )}
            >
              <span className="text-xs font-black flex items-center gap-1.5">
                {isSurveyMode ? (
                  <ClipboardList className="w-3.5 h-3.5 text-primary" />
                ) : (
                  <Utensils className="w-3.5 h-3.5 text-amber-400" />
                )}
                <span>
                  {isSurveyMode
                    ? "アンケート設問（1問以上必須・複数追加OK）"
                    : "アンケート設問（任意・複数追加OK）"}
                </span>
              </span>
              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-800 text-amber-300">
                {questions.length}問
              </span>
            </div>

            <div className="p-3.5 space-y-3">
              {/* 定番プリセットチップ */}
              <div className="space-y-1.5">
                <span className="text-[10.5px] font-black text-muted-foreground block">
                  ワンタップでよく使う質問を追加:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(isSurveyMode
                    ? [
                        ...SURVEY_QUESTION_PRESETS.slice(5),
                        ...SURVEY_QUESTION_PRESETS.slice(0, 5),
                      ]
                    : SURVEY_QUESTION_PRESETS
                  ).map((pr) => (
                    <button
                      key={pr.id}
                      type="button"
                      onClick={() => handleAddPresetQuestion(pr.id)}
                      className="px-2.5 py-1 rounded-full border border-border bg-muted/40 hover:bg-muted text-[10.5px] font-black text-foreground active:scale-95 transition-all cursor-pointer"
                    >
                      ＋ {pr.chipLabel}
                    </button>
                  ))}
                </div>
              </div>

              {questions.length > 0 && (
                <div className="space-y-2.5">
                  {questions.map((q, qIdx) => (
                    <div
                      key={q.id}
                      className="p-3 rounded-xl border border-border bg-muted/20 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="px-2 py-0.5 rounded-md bg-[#0f172a] text-white text-[10px] font-black">
                          Q{qIdx + 1}
                        </span>
                        <div className="flex items-center gap-1">
                          <label className="inline-flex items-center gap-1 text-[10px] font-black text-foreground mr-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={q.required}
                              onChange={(e) =>
                                setQuestions((prev) =>
                                  prev.map((item) =>
                                    item.id === q.id
                                      ? { ...item, required: e.target.checked }
                                      : item
                                  )
                                )
                              }
                              className="w-3.5 h-3.5 accent-primary"
                            />
                            <span>{isSurveyMode ? "必須回答" : "出席時は必須"}</span>
                          </label>
                          <button
                            type="button"
                            disabled={qIdx === 0}
                            onClick={() => handleMoveQuestion(qIdx, -1)}
                            className="p-1 rounded-lg border border-border bg-card disabled:opacity-35 cursor-pointer"
                            aria-label="上へ"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={qIdx === questions.length - 1}
                            onClick={() => handleMoveQuestion(qIdx, 1)}
                            className="p-1 rounded-lg border border-border bg-card disabled:opacity-35 cursor-pointer"
                            aria-label="下へ"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setQuestions((prev) =>
                                prev.filter((item) => item.id !== q.id)
                              )
                            }
                            className="p-1 rounded-lg text-muted-foreground hover:text-red-600 cursor-pointer"
                            aria-label="質問を削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <input
                        type="text"
                        value={q.title}
                        onChange={(e) =>
                          setQuestions((prev) =>
                            prev.map((item) =>
                              item.id === q.id
                                ? { ...item, title: e.target.value }
                                : item
                            )
                          )
                        }
                        placeholder={
                          isSurveyMode
                            ? "質問文を入力（例：ご希望のユニフォームサイズ）"
                            : "質問文を入力（例：ご希望のお食事コース）"
                        }
                        className="w-full h-9 px-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground"
                      />

                      <LiffSelect
                        value={q.type}
                        onChange={(val) => {
                          const nextType = val as SpecialEventQuestionType;
                          setQuestions((prev) =>
                            prev.map((item) =>
                              item.id === q.id
                                ? {
                                    ...item,
                                    type: nextType,
                                    options:
                                      nextType === "text"
                                        ? []
                                        : item.options.length > 0
                                        ? item.options
                                        : ["選択肢1", "選択肢2"],
                                    ...(nextType !== "single"
                                      ? {
                                          freeTextOptions: undefined,
                                          freeTextPlaceholder: undefined,
                                          freeTextRequired: undefined,
                                        }
                                      : {}),
                                  }
                                : item
                            )
                          );
                        }}
                        options={QUESTION_TYPE_OPTIONS}
                        title="回答形式を選択"
                        accent="amber"
                        size="sm"
                      />

                      {q.type === "text" ? (
                        <input
                          type="text"
                          value={q.placeholder || ""}
                          onChange={(e) =>
                            setQuestions((prev) =>
                              prev.map((item) =>
                                item.id === q.id
                                  ? { ...item, placeholder: e.target.value }
                                  : item
                              )
                            )
                          }
                          placeholder="入力欄のヒント文（任意）"
                          className="w-full h-8 px-2.5 rounded-lg border border-border bg-card text-[11px] font-bold"
                        />
                      ) : (
                        <div className="space-y-2">
                          <div className="flex flex-wrap gap-1.5">
                            {q.options.map((opt, optIdx) => {
                              const isFreeTextOn =
                                q.type === "single" &&
                                Boolean(q.freeTextOptions?.includes(opt));
                              const currentOptFee = q.optionFees?.[opt] || 0;
                              return (
                                <span
                                  key={`${q.id}_opt_${optIdx}`}
                                  className={cn(
                                    "inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold",
                                    isFreeTextOn
                                      ? "border-amber-500 bg-amber-500/12 text-foreground"
                                      : "border-border bg-card text-foreground"
                                  )}
                                >
                                  <span>{opt}</span>
                                  {mode !== "date_poll" && useFeeCalculation && (
                                    <span className="inline-flex items-center gap-0.5 ml-0.5">
                                      <input
                                        type="number"
                                        min={0}
                                        max={1000000}
                                        step={100}
                                        value={currentOptFee || ""}
                                        onChange={(e) => {
                                          const rawVal = Math.max(
                                            0,
                                            Math.min(
                                              1_000_000,
                                              Math.floor(
                                                Number(e.target.value) || 0
                                              )
                                            )
                                          );
                                          setQuestions((prev) =>
                                            prev.map((item) => {
                                              if (item.id !== q.id) return item;
                                              const nextFees = {
                                                ...(item.optionFees || {}),
                                              };
                                              if (rawVal > 0) {
                                                nextFees[opt] = rawVal;
                                              } else {
                                                delete nextFees[opt];
                                              }
                                              return {
                                                ...item,
                                                optionFees:
                                                  Object.keys(nextFees).length >
                                                  0
                                                    ? nextFees
                                                    : undefined,
                                              };
                                            })
                                          );
                                        }}
                                        placeholder="0"
                                        aria-label={`${opt} の料金`}
                                        className="w-16 h-6 px-1.5 rounded border border-border bg-background text-right text-[10px] font-black tabular-nums focus:outline-none focus:border-primary"
                                      />
                                      <span className="text-[9.5px] font-bold text-muted-foreground">
                                        円
                                      </span>
                                    </span>
                                  )}
                                  {q.type === "single" && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setQuestions((prev) =>
                                          prev.map((item) => {
                                            if (item.id !== q.id) return item;
                                            const current =
                                              item.freeTextOptions || [];
                                            const nextFree = current.includes(
                                              opt
                                            )
                                              ? current.filter((x) => x !== opt)
                                              : [...current, opt];
                                            return {
                                              ...item,
                                              freeTextOptions:
                                                nextFree.length > 0
                                                  ? nextFree
                                                  : undefined,
                                              ...(nextFree.length === 0
                                                ? {
                                                    freeTextPlaceholder:
                                                      undefined,
                                                    freeTextRequired: undefined,
                                                  }
                                                : {}),
                                            };
                                          })
                                        )
                                      }
                                      title="この選択肢を選んだときに自由記載欄を表示する"
                                      className={cn(
                                        "px-1.5 py-0.5 rounded-md text-[9.5px] font-black transition-colors cursor-pointer",
                                        isFreeTextOn
                                          ? "bg-amber-500 text-slate-950"
                                          : "bg-muted text-muted-foreground hover:text-foreground"
                                      )}
                                    >
                                      {isFreeTextOn ? "✏️ 自由記載ON" : "✏️"}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setQuestions((prev) =>
                                        prev.map((item) => {
                                          if (item.id !== q.id) return item;
                                          const nextOptions =
                                            item.options.filter(
                                              (_, i) => i !== optIdx
                                            );
                                          const nextFree = (
                                            item.freeTextOptions || []
                                          ).filter(
                                            (x) =>
                                              x !== opt &&
                                              nextOptions.includes(x)
                                          );
                                          const nextFees = {
                                            ...(item.optionFees || {}),
                                          };
                                          delete nextFees[opt];
                                          return {
                                            ...item,
                                            options: nextOptions,
                                            optionFees:
                                              Object.keys(nextFees).length > 0
                                                ? nextFees
                                                : undefined,
                                            freeTextOptions:
                                              nextFree.length > 0
                                                ? nextFree
                                                : undefined,
                                            ...(nextFree.length === 0
                                              ? {
                                                  freeTextPlaceholder:
                                                    undefined,
                                                  freeTextRequired: undefined,
                                                }
                                              : {}),
                                          };
                                        })
                                      )
                                    }
                                    className="text-muted-foreground hover:text-red-600 cursor-pointer"
                                    aria-label="選択肢を削除"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              );
                            })}
                          </div>

                          {q.type === "single" && (
                            <p className="text-[10px] font-bold text-muted-foreground">
                              ※選択肢の「✏️」をONにすると、その選択時のみ自由記載（テキスト入力）欄が表示されます
                            </p>
                          )}

                          {q.type === "single" &&
                            q.freeTextOptions &&
                            q.freeTextOptions.length > 0 && (
                              <div className="rounded-xl border border-amber-500/35 bg-amber-500/8 p-2.5 space-y-2">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="text-[10.5px] font-black text-amber-800 dark:text-amber-300">
                                    ✏️ 自由記載欄の設定（対象：
                                    {q.freeTextOptions.join(" / ")}）
                                  </span>
                                  <label className="inline-flex items-center gap-1 text-[10px] font-black text-foreground cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(q.freeTextRequired)}
                                      onChange={(e) =>
                                        setQuestions((prev) =>
                                          prev.map((item) =>
                                            item.id === q.id
                                              ? {
                                                  ...item,
                                                  freeTextRequired:
                                                    e.target.checked,
                                                }
                                              : item
                                          )
                                        )
                                      }
                                      className="w-3.5 h-3.5 accent-amber-600"
                                    />
                                    <span>選択時は記載を必須にする</span>
                                  </label>
                                </div>
                                <input
                                  type="text"
                                  maxLength={100}
                                  value={q.freeTextPlaceholder || ""}
                                  onChange={(e) =>
                                    setQuestions((prev) =>
                                      prev.map((item) =>
                                        item.id === q.id
                                          ? {
                                              ...item,
                                              freeTextPlaceholder:
                                                e.target.value,
                                            }
                                          : item
                                      )
                                    )
                                  }
                                  placeholder="自由記載欄のヒント文（例：具体的な内容をご記入ください）"
                                  className="w-full h-8 px-2.5 rounded-lg border border-amber-500/30 bg-card text-[11px] font-bold text-foreground focus:outline-none focus:border-amber-500"
                                />
                              </div>
                            )}

                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={newOptionDrafts[q.id] || ""}
                              onChange={(e) =>
                                setNewOptionDrafts((prev) => ({
                                  ...prev,
                                  [q.id]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  const draft = (
                                    newOptionDrafts[q.id] || ""
                                  ).trim();
                                  if (!draft) return;
                                  setQuestions((prev) =>
                                    prev.map((item) =>
                                      item.id === q.id &&
                                      !item.options.includes(draft)
                                        ? {
                                            ...item,
                                            options: [...item.options, draft],
                                          }
                                        : item
                                    )
                                  );
                                  setNewOptionDrafts((prev) => ({
                                    ...prev,
                                    [q.id]: "",
                                  }));
                                }
                              }}
                              placeholder="新しい選択肢を入力して追加"
                              className="flex-1 h-8 px-2.5 rounded-lg border border-border bg-card text-[11px] font-bold"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const draft = (
                                  newOptionDrafts[q.id] || ""
                                ).trim();
                                if (!draft) return;
                                setQuestions((prev) =>
                                  prev.map((item) =>
                                    item.id === q.id &&
                                    !item.options.includes(draft)
                                      ? {
                                          ...item,
                                          options: [...item.options, draft],
                                        }
                                      : item
                                  )
                                );
                                setNewOptionDrafts((prev) => ({
                                  ...prev,
                                  [q.id]: "",
                                }));
                              }}
                              className="h-8 px-2.5 rounded-lg bg-slate-800 text-white text-[10.5px] font-black shrink-0 cursor-pointer"
                            >
                              追加
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={handleAddCustomQuestion}
                className="w-full py-2 rounded-xl border border-dashed border-border hover:border-amber-500/50 bg-muted/20 hover:bg-muted/40 text-xs font-black text-foreground flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-amber-600" />
                <span>自由な質問枠を追加する</span>
              </button>
            </div>
          </div>

          {/* 6. 削除セクション（編集時かつ権限ありのみ） */}
          {editingEvent && editingEvent.canDelete && onDelete && (
            <div className="rounded-2xl border border-red-500/30 bg-red-500/5 p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-black text-red-600 dark:text-red-400">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {isSurveyMode
                    ? "このアンケート・全回答データの削除"
                    : "このイベント・全回答データの削除"}
                </span>
              </div>
              <label className="flex items-center gap-2 text-[11px] font-bold text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmDeleteChecked}
                  onChange={(e) => setConfirmDeleteChecked(e.target.checked)}
                  className="w-4 h-4 accent-red-600"
                />
                <span>登録済みの回答も含めて削除することに同意する</span>
              </label>
              <button
                type="button"
                disabled={!confirmDeleteChecked || isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="w-full py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {isDeleting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {isSurveyMode
                    ? "このアンケートを完全に削除する"
                    : "このイベントを完全に削除する"}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card space-y-2 shrink-0">
          {!editingEvent && groupTitle.trim().length > 0 && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSubmit(true)}
              className="w-full h-10 rounded-xl border border-primary/40 bg-primary/10 hover:bg-primary/15 disabled:opacity-60 text-primary text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>
                {publishTiming === "draft"
                  ? `下書き保存して同じ「${groupTitle.trim()}」にもう1つ追加`
                  : publishTiming === "scheduled" && publishDate
                  ? `公開予約して同じ「${groupTitle.trim()}」にもう1つ追加`
                  : `公開して同じ「${groupTitle.trim()}」にもう1つ追加する`}
              </span>
            </button>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRequestClose}
              className="px-4 h-11 rounded-xl border border-border bg-card hover:bg-muted text-xs font-black text-foreground cursor-pointer"
            >
              キャンセル
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSubmit(false)}
              className={cn(
                "flex-1 h-11 rounded-xl disabled:opacity-60 text-xs font-black flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors",
                publishTiming === "draft"
                  ? "bg-slate-700 hover:bg-slate-800 text-white"
                  : publishTiming === "scheduled" && publishDate
                  ? "bg-sky-600 hover:bg-sky-700 text-white"
                  : "bg-primary hover:bg-primary/90 text-primary-foreground"
              )}
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>
                {publishTiming === "draft"
                  ? "下書きとして保存する"
                  : publishTiming === "scheduled" && publishDate
                  ? `${formatDateKeyToJaLabel(publishDate) || publishDate} に公開予約する`
                  : editingEvent
                  ? "変更を保存する"
                  : isSurveyMode
                  ? "アンケートを公開する"
                  : "イベントを公開する"}
              </span>
            </button>
          </div>
        </div>
      </div>

      {expandedTextField && (
        <ExpandedEventTextEditorModal
          field={expandedTextField}
          value={
            expandedTextField === "importantNotice"
              ? importantNotice
              : description
          }
          onChange={
            expandedTextField === "importantNotice"
              ? setImportantNotice
              : setDescription
          }
          onClose={() => setExpandedTextField(null)}
        />
      )}
    </div>,
    document.body
  );
}

// ============================================================================
// 2. 家族出欠 ＆ 兄弟・同伴家族追加 ＆ アンケート回答モーダル
// ============================================================================
export interface SubmitHouseholdResponsePayload {
  householdKey: string;
  householdLabel: string;
  memberEntries: SpecialEventMemberAttendance[];
  companions: SpecialEventCompanion[];
  dateVotes: SpecialEventDateVote[];
  surveyAnswers: SpecialEventSurveyAnswers;
  comment: string;
}

interface RespondSpecialEventModalProps {
  isOpen: boolean;
  event: SpecialEventDetailItem | null;
  initialHouseholdKey: string | null;
  myHouseholdKey: string | null;
  canProxyEdit?: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (payload: SubmitHouseholdResponsePayload) => Promise<void>;
}

const RESPONSE_COMMENT_CHIPS = [
  "家族で参加します！",
  "遅れて合流します",
  "途中で早退します",
  "車で行きます",
  "残念ながら欠席します",
] as const;

const SURVEY_COMMENT_CHIPS = [
  "特になし",
  "確認しました！",
  "相談事項があります",
  "お手伝い可能です",
] as const;

export function RespondSpecialEventModal({
  isOpen,
  event,
  initialHouseholdKey,
  myHouseholdKey,
  canProxyEdit = false,
  isSubmitting,
  onClose,
  onSubmit,
}: RespondSpecialEventModalProps) {
  const [mounted, setMounted] = useState(false);
  const [selectedHouseholdKey, setSelectedHouseholdKey] = useState<string>("");
  const [memberEntries, setMemberEntries] = useState<
    SpecialEventMemberAttendance[]
  >([]);
  const [companions, setCompanions] = useState<SpecialEventCompanion[]>([]);
  const [dateVotes, setDateVotes] = useState<SpecialEventDateVote[]>([]);
  const [surveyAnswers, setSurveyAnswers] = useState<SpecialEventSurveyAnswers>(
    {}
  );
  const [comment, setComment] = useState("");

  useEffect(() => {
    setMounted(true);
  }, []);

  const loadHouseholdIntoDraft = (
    ev: SpecialEventDetailItem,
    hhKey: string
  ) => {
    const allowedFamilyKeys =
      ev.myEditableHouseholdKeys && ev.myEditableHouseholdKeys.length > 0
        ? ev.myEditableHouseholdKeys
        : myHouseholdKey
        ? [myHouseholdKey]
        : [];
    const effectiveKey =
      !canProxyEdit && allowedFamilyKeys.length > 0
        ? allowedFamilyKeys.includes(hhKey)
          ? hhKey
          : allowedFamilyKeys[0]
        : hhKey;
    const found =
      ev.households.find((h) => h.householdKey === effectiveKey) ||
      ev.myHouseholdResponse ||
      (canProxyEdit ? ev.households[0] : undefined);
    if (!found) return;

    setSelectedHouseholdKey(found.householdKey);
    setMemberEntries(found.memberEntries.map((m) => ({ ...m })));
    setCompanions(found.companions.map((c) => ({ ...c })));

    if (ev.mode === "date_poll") {
      const voteMap = new Map(found.dateVotes.map((v) => [v.candidateId, v]));
      const defaultHeadcount = Math.max(1, found.memberEntries.length);
      setDateVotes(
        ev.candidateDates.map((cand) => {
          const existing = voteMap.get(cand.id);
          return (
            existing || {
              candidateId: cand.id,
              vote: "ok" as SpecialEventDateVoteMark,
              headcountHint: defaultHeadcount,
            }
          );
        })
      );
    } else {
      setDateVotes(found.dateVotes.map((v) => ({ ...v })));
    }

    const clonedAnswers: SpecialEventSurveyAnswers = {};
    for (const [k, v] of Object.entries(found.surveyAnswers)) {
      clonedAnswers[k] = Array.isArray(v) ? [...v] : v;
    }
    setSurveyAnswers(clonedAnswers);
    setComment(found.comment || "");
  };

  useEffect(() => {
    if (!isOpen || !event) return;
    const allowedFamilyKeys =
      event.myEditableHouseholdKeys && event.myEditableHouseholdKeys.length > 0
        ? event.myEditableHouseholdKeys
        : myHouseholdKey
        ? [myHouseholdKey]
        : [];
    const startKey =
      (!canProxyEdit && allowedFamilyKeys.length > 0
        ? initialHouseholdKey && allowedFamilyKeys.includes(initialHouseholdKey)
          ? initialHouseholdKey
          : event.myHouseholdResponse?.householdKey || allowedFamilyKeys[0]
        : initialHouseholdKey) ||
      event.myHouseholdResponse?.householdKey ||
      myHouseholdKey ||
      event.households[0]?.householdKey ||
      "";
    loadHouseholdIntoDraft(event, startKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, event?.id, initialHouseholdKey, myHouseholdKey, canProxyEdit]);

  const activeTiers = useMemo(
    () => (event ? event.feeTiers.filter((t) => t.enabled) : []),
    [event]
  );

  const companionTierOptions = useMemo<LiffSelectOption[]>(() => {
    if (!event) return [];
    const list = activeTiers.length > 0 ? activeTiers : event.feeTiers;
    return list.map((t) => ({
      value: t.id,
      label: t.label,
      badge: event.useFeeCalculation
        ? t.amount === 0
          ? "無料"
          : `${t.amount.toLocaleString()}円`
        : undefined,
      badgeTone: t.targetKind === "companion" ? "teal" : "slate",
    }));
  }, [activeTiers, event]);

  const myEditableFamilyUnits = useMemo<HouseholdResponseView[]>(() => {
    if (!event) return [];
    const keys =
      event.myEditableHouseholdKeys && event.myEditableHouseholdKeys.length > 0
        ? event.myEditableHouseholdKeys
        : myHouseholdKey
        ? [myHouseholdKey]
        : [];
    const byKey = new Map(event.households.map((h) => [h.householdKey, h]));
    return keys
      .map((k) => byKey.get(k))
      .filter((h): h is HouseholdResponseView => Boolean(h));
  }, [event, myHouseholdKey]);

  const householdSelectOptions = useMemo<LiffSelectOption[]>(() => {
    if (!event) return [];
    const editableKeySet = new Set(
      myEditableFamilyUnits.map((h) => h.householdKey)
    );
    const sourceList =
      !canProxyEdit && editableKeySet.size > 0
        ? event.households.filter((hh) => editableKeySet.has(hh.householdKey))
        : event.households;
    const sorted = [...sourceList].sort(compareHouseholdsByAiueo);
    return sorted.map((hh) => {
      const isMine =
        hh.householdKey === myHouseholdKey ||
        editableKeySet.has(hh.householdKey);
      const roleGroup = hh.memberEntries[0]?.roleGroup;
      const roleTag =
        event.responseUnit !== "household"
          ? roleGroup === "player"
            ? "⚾ 選手"
            : roleGroup === "mother" || roleGroup === "father"
            ? "👪 保護者"
            : "🧢 スタッフ"
          : hh.memberEntries.map((m) => m.name).join("・");
      return {
        value: hh.householdKey,
        label: isMine
          ? `${
              event.responseUnit !== "household" ? "👤" : "🏠"
            } ${hh.householdLabel}${
              hh.householdKey === myHouseholdKey ? "（ご自身）" : "（ご家族）"
            }`
          : hh.householdLabel,
        sublabel: roleTag,
        keywords: hh.sortKana || undefined,
        badge: hh.hasResponded
          ? event.mode === "survey"
            ? "回答済"
            : hh.overallState === "attending"
            ? event.mode === "date_poll"
              ? "回答済"
              : `出席 ${hh.totalHeadcount}名`
            : hh.overallState === "absent"
            ? "欠席"
            : "回答済"
          : hh.isAllOnLeave
          ? "休部中"
          : "未回答",
        badgeTone: hh.hasResponded
          ? hh.overallState === "attending" || event.mode === "survey"
            ? "emerald"
            : "slate"
          : "amber",
      };
    });
  }, [canProxyEdit, event, myEditableFamilyUnits, myHouseholdKey]);

  const liveCalculation = useMemo(() => {
    if (!event) {
      return {
        presentMembers: 0,
        effectiveCompanions: 0,
        totalHeadcount: 0,
        totalFee: 0,
        allMembersAbsent: false,
      };
    }
    const tierPriceMap = new Map(event.feeTiers.map((t) => [t.id, t.amount]));
    const presentList = memberEntries.filter((m) => m.status === "present");
    const allMembersAbsent =
      memberEntries.length > 0 &&
      memberEntries.every((m) => m.status === "absent");
    const effectiveComps = !allMembersAbsent ? companions : [];

    let totalFee = 0;
    if (event.useFeeCalculation && event.mode !== "date_poll") {
      const optionFeeItems = computeSurveyOptionFeeBreakdown(
        event.questions,
        surveyAnswers
      );
      const optionFeeTotal = optionFeeItems.reduce(
        (sum, item) => sum + item.subtotal,
        0
      );
      if (event.mode === "survey") {
        const baseFee =
          sanitizeSpecialEventPaymentConfig(event.paymentConfig)
            .surveyBaseFeeAmount || 0;
        totalFee = baseFee + optionFeeTotal;
      } else {
        for (const m of presentList) {
          totalFee += tierPriceMap.get(m.feeTierId) || 0;
        }
        for (const c of effectiveComps) {
          totalFee += tierPriceMap.get(c.feeTierId) || 0;
        }
        if (!allMembersAbsent) {
          totalFee += optionFeeTotal;
        }
      }
    }

    return {
      presentMembers: presentList.length,
      effectiveCompanions: effectiveComps.length,
      totalHeadcount: presentList.length + effectiveComps.length,
      totalFee,
      allMembersAbsent,
    };
  }, [companions, event, memberEntries, surveyAnswers]);

  if (!mounted || !isOpen || !event) return null;

  const isSurveyMode = event.mode === "survey";
  const isReadOnly = event.status !== "open" && !canProxyEdit;
  const unitMeta = getSpecialEventResponseUnitMeta(event.responseUnit);
  const currentHousehold = event.households.find(
    (h) => h.householdKey === selectedHouseholdKey
  );
  const isCurrentInMyFamily = myEditableFamilyUnits.some(
    (h) => h.householdKey === selectedHouseholdKey
  );

  const handleAddCompanion = (preferredTierId?: string) => {
    const defaultCompanionTier =
      preferredTierId ||
      activeTiers.find((t) => t.targetKind === "companion")?.id ||
      activeTiers[0]?.id ||
      "elementary";

    // 全員未定のまま同伴家族を追加した場合は先頭メンバーを出席にして迷いを防止
    setCompanions((prev) => [
      ...prev,
      {
        id: makeLocalId("comp"),
        name: "",
        relationLabel: "弟",
        feeTierId: defaultCompanionTier,
        dietaryNote: "",
      },
    ]);
  };

  const handleSaveResponse = async () => {
    if (isReadOnly || !selectedHouseholdKey) return;

    if (event.mode === "rsvp") {
      const hasAnyDecision =
        memberEntries.some(
          (m) => m.status === "present" || m.status === "absent"
        ) || companions.length > 0;
      if (!hasAnyDecision) {
        toast.error("メンバーの「出席」または「欠席」を選択してください");
        return;
      }
    }

    const shouldValidateRequiredQuestions =
      event.mode === "survey"
        ? true
        : event.mode === "date_poll"
        ? dateVotes.some((v) => v.vote === "ok" || v.vote === "maybe")
        : liveCalculation.totalHeadcount > 0;

    if (shouldValidateRequiredQuestions) {
      for (const q of event.questions) {
        const ans = surveyAnswers[q.id];
        if (q.required) {
          const isEmpty =
            ans == null ||
            (typeof ans === "string" && !ans.trim()) ||
            (Array.isArray(ans) && ans.length === 0);
          if (isEmpty) {
            toast.error(`必須アンケート「${q.title}」をご回答ください`);
            return;
          }
        }
        if (
          q.type === "single" &&
          q.freeTextRequired &&
          typeof ans === "string" &&
          q.freeTextOptions?.includes(ans)
        ) {
          const ftVal = surveyAnswers[getSurveyFreeTextAnswerKey(q.id)];
          if (typeof ftVal !== "string" || !ftVal.trim()) {
            toast.error(
              `「${q.title}」で「${ans}」を選択した場合、自由記載をご入力ください`
            );
            return;
          }
        }
      }
    }

    // 自由記載対象外の選択肢に切り替えた場合の残留 __text キーを掃除
    const cleanedSurveyAnswers: SpecialEventSurveyAnswers = {};
    for (const [k, v] of Object.entries(surveyAnswers)) {
      if (isSurveyFreeTextAnswerKey(k)) continue;
      cleanedSurveyAnswers[k] = v;
    }
    for (const q of event.questions) {
      if (q.type !== "single" || !q.freeTextOptions?.length) continue;
      const selected = cleanedSurveyAnswers[q.id];
      if (typeof selected === "string" && q.freeTextOptions.includes(selected)) {
        const ftKey = getSurveyFreeTextAnswerKey(q.id);
        const ftVal = surveyAnswers[ftKey];
        if (typeof ftVal === "string" && ftVal.trim()) {
          cleanedSurveyAnswers[ftKey] = ftVal.trim();
        }
      }
    }

    if (event.mode === "survey") {
      const hasAnyAnswer =
        Object.entries(cleanedSurveyAnswers).some(([k, ans]) => {
          if (isSurveyFreeTextAnswerKey(k)) return false;
          return Array.isArray(ans)
            ? ans.length > 0
            : typeof ans === "string" && ans.trim().length > 0;
        }) || comment.trim().length > 0;
      if (!hasAnyAnswer) {
        toast.error("アンケートに1問以上ご回答ください");
        return;
      }
    }

    await onSubmit({
      householdKey: selectedHouseholdKey,
      householdLabel: currentHousehold?.householdLabel || "ご家族",
      memberEntries: isSurveyMode ? [] : memberEntries,
      companions:
        isSurveyMode || liveCalculation.allMembersAbsent ? [] : companions,
      dateVotes: isSurveyMode ? [] : dateVotes,
      surveyAnswers: cleanedSurveyAnswers,
      comment: comment.trim(),
    });
  };

  const roleIcon = (roleGroup: SpecialEventMemberAttendance["roleGroup"]) => {
    if (roleGroup === "player") return "⚾";
    if (roleGroup === "mother") return "👩";
    if (roleGroup === "father") return "👨";
    return "🧢";
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 Dark Cap */}
        <div
          className={cn(
            "px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] flex items-center justify-between gap-2 shrink-0",
            isSurveyMode
              ? "border-primary"
              : event.mode === "date_poll"
              ? "border-amber-500"
              : "border-teal-500"
          )}
        >
          <div className="min-w-0">
            <span className="text-[10px] font-black text-teal-300 block truncate">
              {event.groupTitle ? `📁 ${event.groupTitle} / ` : ""}
              {getSpecialEventCategoryMeta(event.category).icon} {event.title}
            </span>
            <h2 className="text-sm font-black text-white truncate">
              {isSurveyMode
                ? `アンケートを回答（${unitMeta.shortLabel}）`
                : event.mode === "date_poll"
                ? "候補日・アンケートを回答"
                : "家族の出欠・兄弟同伴・アンケート回答"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-4 bg-card">
          {event.status !== "open" && (
            <div
              className={cn(
                "rounded-xl border px-3 py-2.5 flex items-start gap-2 text-[11px] font-bold leading-relaxed",
                isReadOnly
                  ? event.status === "archived"
                    ? "bg-muted text-muted-foreground border-border"
                    : "bg-amber-500/10 border-amber-500/35 text-amber-900 dark:text-amber-200"
                  : "bg-sky-500/10 border-sky-500/35 text-sky-900 dark:text-sky-200"
              )}
            >
              {isReadOnly ? (
                <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              ) : (
                <Shield className="w-3.5 h-3.5 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
              )}
              <span>
                {isReadOnly
                  ? event.status === "archived"
                    ? "📦 このイベントは終了しています（回答内容の確認のみ可能）"
                    : "🔒 回答受付は締め切りました（回答内容の確認のみ可能。変更は幹事へご連絡ください）"
                  : "🛡️ 締切・終了済みのイベントを幹事権限で修正できます"}
              </span>
            </div>
          )}

          {/* 00. 結果非公開（プライバシー保護）の安心案内 */}
          {event.resultsVisibility !== "all" && (
            <div
              className={cn(
                "rounded-xl border px-3 py-2 flex items-start gap-2 text-[11px] font-bold leading-relaxed",
                event.resultsVisibility === "selected_members"
                  ? "bg-rose-500/8 border-rose-500/35 text-rose-800 dark:text-rose-200"
                  : "bg-amber-500/10 border-amber-500/35 text-amber-900 dark:text-amber-200"
              )}
            >
              {event.resultsVisibility === "selected_members" ? (
                <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              ) : (
                <Shield className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              )}
              <span>
                {event.resultsVisibility === "selected_members"
                  ? "ご回答の内容・集計は作成者および指定されたメンバーのみ参照できます（他のメンバーや指定外の管理者には公開されません）。"
                  : "ご回答の内容・集計はチーム管理者・幹事のみ参照できます（他の一般メンバーには公開されません）。"}
              </span>
            </div>
          )}

          {/* 0A. 2段階回答期限バッジ（設定がある場合のみ表示） */}
          {(event.interimDeadlineDateLabel || event.deadlineDateLabel) && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
              {event.interimDeadlineDateLabel && (
                <span className="px-2.5 py-1 rounded-lg bg-sky-500/12 text-sky-800 dark:text-sky-300 border border-sky-500/30 font-black tabular-nums">
                  📌 中間回答期限: {event.interimDeadlineDateLabel} まで
                </span>
              )}
              {event.deadlineDateLabel && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-500/30 font-black tabular-nums">
                  ⏰ 最終回答期限: {event.deadlineDateLabel} まで
                </span>
              )}
            </div>
          )}

          {/* 0B. 注意事項・特記事項（入力がある場合のみ常時強調表示） */}
          <ImportantNoticeBanner notice={event.importantNotice} />

          {/* 0C. 会場・お店サイト ＆ Googleマップ（設定がある場合のみ表示） */}
          {!isSurveyMode &&
            (event.location || event.locationUrl || event.venueSiteUrl) && (
              <SpecialEventLocationMapCard
                location={event.location}
                locationUrl={event.locationUrl}
                venueSiteUrl={event.venueSiteUrl}
                embedMapUrl={event.embedMapUrl}
                collapsible
              />
            )}

          {/* 1A. 個人/選手単位アンケートで自世帯に複数対象者がいる場合のワンタップ切替ピル */}
          {isSurveyMode &&
            event.responseUnit !== "household" &&
            myEditableFamilyUnits.length > 1 && (
              <div className="rounded-2xl border border-primary/30 bg-primary/5 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-foreground">
                    👨‍👩‍👧 ご家庭の回答対象を切替（1人ずつ回答・保存）
                  </span>
                  <span className="text-[10px] font-black text-primary tabular-nums">
                    {event.myRespondedCount}/{event.myEditableCount}名 済
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {myEditableFamilyUnits.map((u) => {
                    const isActive = u.householdKey === selectedHouseholdKey;
                    const rGroup = u.memberEntries[0]?.roleGroup || "player";
                    return (
                      <button
                        key={u.householdKey}
                        type="button"
                        onClick={() =>
                          loadHouseholdIntoDraft(event, u.householdKey)
                        }
                        className={cn(
                          "px-2.5 py-1.5 rounded-xl border text-[11px] font-black inline-flex items-center gap-1 transition-all active:scale-95 cursor-pointer",
                          isActive
                            ? "bg-primary text-primary-foreground border-primary shadow-xs"
                            : "bg-card text-foreground border-border hover:border-primary/50"
                        )}
                      >
                        <span>{roleIcon(rGroup)}</span>
                        <span>{u.householdLabel}</span>
                        <span
                          className={cn(
                            "text-[9.5px] px-1.5 py-0.2 rounded-full",
                            isActive
                              ? "bg-white/20 text-white"
                              : u.hasResponded
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-amber-500/20 text-amber-800 dark:text-amber-300"
                          )}
                        >
                          {u.hasResponded ? "済" : "未"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

          {/* 1B. 回答対象の世帯・メンバーセレクタ（代理入力にも対応） */}
          {householdSelectOptions.length > 1 && (
            <div className="rounded-2xl border border-border bg-muted/30 p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black text-foreground">
                  {isSurveyMode && event.responseUnit !== "household"
                    ? "回答するメンバー（代理入力含む）"
                    : "回答するご家庭・メンバー"}
                </span>
                {!isCurrentInMyFamily && myEditableFamilyUnits.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[9.5px] font-black">
                    代理入力モード
                  </span>
                )}
              </div>
              <LiffSelect
                value={selectedHouseholdKey}
                onChange={(nextKey) => loadHouseholdIntoDraft(event, nextKey)}
                options={householdSelectOptions}
                title="回答対象を選択"
                searchable={householdSelectOptions.length >= 6}
                accent="teal"
                size="sm"
              />
            </div>
          )}

          <fieldset disabled={isReadOnly} className="space-y-4 disabled:opacity-90">
          {/* 2A. 候補日アンケートモード */}
          {event.mode === "date_poll" && (
            <div className="rounded-2xl border border-border overflow-hidden bg-card">
              <div className="px-3.5 py-2 bg-[#0f172a] text-slate-50 border-b-2 border-amber-500 flex items-center justify-between">
                <span className="text-xs font-black">
                  🗳️ 各候補日のご都合を選択してください
                </span>
              </div>
              <div className="p-3 space-y-2.5">
                {event.candidateDates.map((cand) => {
                  const vObj = dateVotes.find((v) => v.candidateId === cand.id);
                  const currentVote = vObj?.vote || "ok";
                  const currentHint =
                    vObj?.headcountHint ?? Math.max(1, memberEntries.length);

                  const setVote = (nextVote: SpecialEventDateVoteMark) => {
                    setDateVotes((prev) => {
                      const exists = prev.some(
                        (item) => item.candidateId === cand.id
                      );
                      if (!exists) {
                        return [
                          ...prev,
                          {
                            candidateId: cand.id,
                            vote: nextVote,
                            headcountHint: currentHint,
                          },
                        ];
                      }
                      return prev.map((item) =>
                        item.candidateId === cand.id
                          ? { ...item, vote: nextVote }
                          : item
                      );
                    });
                  };

                  const setHint = (delta: number) => {
                    const nextVal = Math.max(
                      1,
                      Math.min(15, currentHint + delta)
                    );
                    setDateVotes((prev) =>
                      prev.map((item) =>
                        item.candidateId === cand.id
                          ? { ...item, headcountHint: nextVal }
                          : item
                      )
                    );
                  };

                  return (
                    <div
                      key={cand.id}
                      className="p-3 rounded-xl border border-border bg-muted/20 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="text-xs font-black text-foreground">
                            {formatDateKeyToJaLabel(cand.dateStr) || cand.dateStr}
                          </span>
                          <span className="ml-2 text-[11px] font-bold text-muted-foreground tabular-nums">
                            {buildSpecialEventTimeRangeLabel(
                              cand.startTime,
                              cand.endTime
                            )}
                          </span>
                        </div>
                        {cand.note && (
                          <span className="px-2 py-0.5 rounded-md bg-card border border-border text-[10px] font-bold text-muted-foreground">
                            {cand.note}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            {
                              id: "ok" as const,
                              label: "◯ 参加可",
                              activeClass:
                                "bg-emerald-600 text-white border-emerald-600",
                            },
                            {
                              id: "maybe" as const,
                              label: "△ 調整可",
                              activeClass:
                                "bg-amber-500 text-white border-amber-500",
                            },
                            {
                              id: "ng" as const,
                              label: "× 不可",
                              activeClass:
                                "bg-slate-600 text-white border-slate-600",
                            },
                          ] as const
                        ).map((btn) => (
                          <button
                            key={btn.id}
                            type="button"
                            onClick={() => setVote(btn.id)}
                            className={cn(
                              "h-9 rounded-xl border text-xs font-black transition-all active:scale-95 cursor-pointer",
                              currentVote === btn.id
                                ? btn.activeClass
                                : "bg-card text-foreground border-border hover:bg-muted"
                            )}
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>

                      {currentVote !== "ng" && (
                        <div className="flex items-center justify-between pt-1 text-[11px]">
                          <span className="font-bold text-muted-foreground">
                            参加予定人数（兄弟・家族含む目安）
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setHint(-1)}
                              className="w-7 h-7 rounded-lg border border-border bg-card font-black text-foreground cursor-pointer"
                            >
                              −
                            </button>
                            <span className="w-10 text-center font-black text-foreground tabular-nums">
                              {currentHint}名
                            </span>
                            <button
                              type="button"
                              onClick={() => setHint(1)}
                              className="w-7 h-7 rounded-lg border border-border bg-card font-black text-foreground cursor-pointer"
                            >
                              ＋
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 2B. 本出欠モード：登録メンバーごとの出欠 */}
          {event.mode === "rsvp" && (
            <div className="rounded-2xl border border-border overflow-hidden bg-card">
              <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-2 border-teal-500 flex items-center justify-between gap-2">
                <span className="text-xs font-black">
                  👨‍👩‍👧 登録メンバーの出欠
                </span>
                {memberEntries.length > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setMemberEntries((prev) =>
                          prev.map((m) => ({ ...m, status: "present" }))
                        )
                      }
                      className="px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black cursor-pointer"
                    >
                      全員出席
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setMemberEntries((prev) =>
                          prev.map((m) => ({ ...m, status: "absent" }))
                        )
                      }
                      className="px-2 py-0.5 rounded-md bg-slate-700 hover:bg-slate-600 text-slate-100 text-[10px] font-black cursor-pointer"
                    >
                      全員欠席
                    </button>
                  </div>
                )}
              </div>

              <div className="p-3 space-y-2.5">
                {memberEntries.map((member) => {
                  const key = `${member.entityType}:${member.entityId}`;
                  const setStatus = (st: SpecialEventAttendanceStatus) => {
                    setMemberEntries((prev) =>
                      prev.map((m) =>
                        `${m.entityType}:${m.entityId}` === key
                          ? { ...m, status: st }
                          : m
                      )
                    );
                  };

                  return (
                    <div
                      key={key}
                      className="p-2.5 rounded-xl border border-border bg-muted/20 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                          <span>{roleIcon(member.roleGroup)}</span>
                          <span>{member.name}</span>
                        </span>
                        <div className="flex items-center gap-1">
                          {(
                            [
                              {
                                id: "present" as const,
                                label: "出席",
                                active:
                                  "bg-emerald-600 text-white border-emerald-600",
                              },
                              {
                                id: "absent" as const,
                                label: "欠席",
                                active:
                                  "bg-slate-600 text-white border-slate-600",
                              },
                              {
                                id: "pending" as const,
                                label: "未定",
                                active:
                                  "bg-amber-500 text-white border-amber-500",
                              },
                            ] as const
                          ).map((btn) => (
                            <button
                              key={btn.id}
                              type="button"
                              onClick={() => setStatus(btn.id)}
                              className={cn(
                                "px-3 py-1.5 rounded-xl border text-[11px] font-black transition-all active:scale-95 cursor-pointer",
                                member.status === btn.id
                                  ? btn.active
                                  : "bg-card text-foreground border-border hover:bg-muted"
                              )}
                            >
                              {btn.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {member.status === "present" && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 border-t border-border/60">
                          <LiffSelect
                            value={member.feeTierId}
                            onChange={(val) =>
                              setMemberEntries((prev) =>
                                prev.map((m) =>
                                  `${m.entityType}:${m.entityId}` === key
                                    ? { ...m, feeTierId: val }
                                    : m
                                )
                              )
                            }
                            options={companionTierOptions}
                            title={`${member.name} の参加区分`}
                            size="xs"
                            disabled={isReadOnly}
                          />
                          <input
                            type="text"
                            value={member.note || ""}
                            onChange={(e) =>
                              setMemberEntries((prev) =>
                                prev.map((m) =>
                                  `${m.entityType}:${m.entityId}` === key
                                    ? { ...m, note: e.target.value }
                                    : m
                                )
                              )
                            }
                            placeholder="個別メモ（任意：19時合流など）"
                            className="h-7 px-2 rounded-lg border border-border bg-card text-[11px] font-bold"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. 兄弟・その他の同伴家族セクション */}
          {event.mode === "rsvp" && event.allowCompanions && (
            <div className="rounded-2xl border border-border overflow-hidden bg-card">
              <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-2 border-teal-500 flex items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-black block">
                    🧒 兄弟・その他の同伴家族（名簿外）
                  </span>
                  <span className="text-[9.5px] font-bold text-slate-300 block">
                    ご兄弟・姉妹・幼児・祖父母など1名ずつ区分を選んで追加できます
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-slate-800 text-teal-300 text-[10px] font-black shrink-0">
                  同伴 {companions.length}名
                </span>
              </div>

              <div className="p-3 space-y-2.5">
                {liveCalculation.allMembersAbsent && companions.length > 0 && (
                  <div className="p-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                    ※ 登録メンバー全員が「欠席」のため、保存時に同伴家族はリセットされます。同伴家族と参加される保護者・選手のいずれかを「出席」にしてください。
                  </div>
                )}

                {companions.map((comp, idx) => (
                  <div
                    key={comp.id}
                    className="p-3 rounded-xl border border-teal-500/35 bg-teal-500/5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-teal-600 text-white text-[10px] font-black">
                        同伴ご家族 #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setCompanions((prev) =>
                            prev.filter((c) => c.id !== comp.id)
                          )
                        }
                        className="p-1 rounded-lg text-muted-foreground hover:text-red-600 cursor-pointer"
                        aria-label="同伴家族を削除"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* 続柄チップ */}
                    <div className="flex flex-wrap gap-1">
                      {COMPANION_RELATION_PRESETS.map((rel) => (
                        <button
                          key={rel}
                          type="button"
                          onClick={() =>
                            setCompanions((prev) =>
                              prev.map((c) =>
                                c.id === comp.id
                                  ? { ...c, relationLabel: rel }
                                  : c
                              )
                            )
                          }
                          className={cn(
                            "px-2 py-0.5 rounded-md border text-[10px] font-black cursor-pointer",
                            comp.relationLabel === rel
                              ? "bg-teal-600 text-white border-teal-600"
                              : "bg-card text-foreground border-border hover:bg-muted"
                          )}
                        >
                          {rel}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-muted-foreground block">
                          年齢・料理区分（会費連動）
                        </label>
                        <LiffSelect
                          value={comp.feeTierId}
                          onChange={(val) =>
                            setCompanions((prev) =>
                              prev.map((c) =>
                                c.id === comp.id ? { ...c, feeTierId: val } : c
                              )
                            )
                          }
                          options={companionTierOptions}
                          title="同伴家族の区分を選択"
                          accent="teal"
                          size="sm"
                          disabled={isReadOnly}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-muted-foreground block">
                          お名前（任意・席次や確認用）
                        </label>
                        <input
                          type="text"
                          value={comp.name}
                          onChange={(e) =>
                            setCompanions((prev) =>
                              prev.map((c) =>
                                c.id === comp.id
                                  ? { ...c, name: e.target.value }
                                  : c
                              )
                            )
                          }
                          placeholder="例：次郎 / 花子（空欄でもOK）"
                          className="w-full h-8.5 px-2.5 rounded-xl border border-border bg-card text-xs font-bold text-foreground"
                        />
                      </div>
                    </div>

                    <input
                      type="text"
                      value={comp.dietaryNote || ""}
                      onChange={(e) =>
                        setCompanions((prev) =>
                          prev.map((c) =>
                            c.id === comp.id
                              ? { ...c, dietaryNote: e.target.value }
                              : c
                          )
                        )
                      }
                      placeholder="食事・アレルギー・座席の配慮メモ（任意：子どもイス希望など）"
                      className="w-full h-8 px-2.5 rounded-lg border border-border bg-card text-[11px] font-bold text-foreground"
                    />
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() => handleAddCompanion()}
                  className="w-full py-2.5 rounded-xl border-2 border-dashed border-teal-500/45 bg-teal-500/5 hover:bg-teal-500/10 text-teal-700 dark:text-teal-300 text-xs font-black flex items-center justify-center gap-1.5 active:scale-[0.99] transition-all cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>＋ 兄弟・その他の同伴家族を1名追加</span>
                </button>
              </div>
            </div>
          )}

          {/* 4. アンケート項目 */}
          {event.questions.length > 0 && (
            <div className="rounded-2xl border border-border overflow-hidden bg-card">
              <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-2 border-amber-500 flex items-center justify-between">
                <span className="text-xs font-black">
                  📋 アンケート（{event.questions.length}問）
                </span>
                {liveCalculation.allMembersAbsent && event.mode === "rsvp" && (
                  <span className="text-[10px] font-bold text-slate-300">
                    欠席時は回答省略可
                  </span>
                )}
              </div>

              <div className="p-3.5 space-y-4">
                {event.questions.map((q, qIdx) => {
                  const ans = surveyAnswers[q.id];

                  return (
                    <div key={q.id} className="space-y-2">
                      <div className="flex items-start gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] font-black shrink-0 mt-0.5">
                          Q{qIdx + 1}
                        </span>
                        <p className="text-xs font-black text-foreground leading-snug">
                          {q.title}
                          {q.required && (
                            <span className="ml-1.5 px-1.5 py-0.2 rounded bg-red-500/12 text-red-600 dark:text-red-400 text-[9.5px] font-black">
                              必須
                            </span>
                          )}
                        </p>
                      </div>

                      {q.type === "single" && (
                        <div className="grid grid-cols-1 gap-1.5">
                          {q.options.map((opt) => {
                            const selected = ans === opt;
                            const isFreeTextOption = Boolean(
                              q.freeTextOptions?.includes(opt)
                            );
                            const freeTextKey = getSurveyFreeTextAnswerKey(q.id);
                            const freeTextVal =
                              typeof surveyAnswers[freeTextKey] === "string"
                                ? (surveyAnswers[freeTextKey] as string)
                                : "";
                            return (
                              <div key={opt} className="space-y-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSurveyAnswers((prev) => {
                                      const nextVal = selected ? "" : opt;
                                      const next: SpecialEventSurveyAnswers = {
                                        ...prev,
                                        [q.id]: nextVal,
                                      };
                                      if (
                                        !nextVal ||
                                        !q.freeTextOptions?.includes(nextVal)
                                      ) {
                                        delete next[freeTextKey];
                                      }
                                      return next;
                                    })
                                  }
                                  className={cn(
                                    "w-full p-2.5 rounded-xl border text-left text-xs font-bold flex items-center justify-between gap-2 transition-all cursor-pointer",
                                    selected
                                      ? "border-2 border-primary bg-primary/10 text-foreground font-black"
                                      : "border-border bg-card hover:bg-muted/50 text-foreground"
                                  )}
                                >
                                  <span className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                    <span>{opt}</span>
                                    {event.useFeeCalculation &&
                                      (q.optionFees?.[opt] || 0) > 0 && (
                                        <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-black tabular-nums">
                                          +¥
                                          {(
                                            q.optionFees?.[opt] || 0
                                          ).toLocaleString()}
                                        </span>
                                      )}
                                    {isFreeTextOption && (
                                      <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-[9.5px] font-black">
                                        ✏️ 自由記載あり
                                      </span>
                                    )}
                                  </span>
                                  {selected && (
                                    <Check className="w-4 h-4 text-primary shrink-0" />
                                  )}
                                </button>

                                {selected && isFreeTextOption && (
                                  <div className="ml-2 pl-2.5 border-l-2 border-amber-500 space-y-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10.5px] font-black text-amber-800 dark:text-amber-300">
                                        ✏️ 「{opt}」の詳細・自由記載
                                      </span>
                                      {q.freeTextRequired ? (
                                        <span className="px-1.5 py-0.2 rounded bg-red-500/12 text-red-600 dark:text-red-400 text-[9px] font-black">
                                          必須
                                        </span>
                                      ) : (
                                        <span className="text-[9.5px] font-bold text-muted-foreground">
                                          任意
                                        </span>
                                      )}
                                    </div>
                                    <textarea
                                      rows={2}
                                      maxLength={400}
                                      value={freeTextVal}
                                      onChange={(e) =>
                                        setSurveyAnswers((prev) => ({
                                          ...prev,
                                          [freeTextKey]: e.target.value,
                                        }))
                                      }
                                      placeholder={
                                        q.freeTextPlaceholder ||
                                        "具体的な内容をご記入ください"
                                      }
                                      className="w-full min-h-[64px] p-2.5 rounded-xl border border-amber-500/45 bg-card text-xs font-bold text-foreground leading-relaxed resize-y focus:outline-none focus:border-primary"
                                    />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {q.type === "multiple" && (
                        <div className="grid grid-cols-1 gap-1.5">
                          {q.options.map((opt) => {
                            const currentArr = Array.isArray(ans) ? ans : [];
                            const checked = currentArr.includes(opt);
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => {
                                  const nextArr = checked
                                    ? currentArr.filter((x) => x !== opt)
                                    : [...currentArr, opt];
                                  setSurveyAnswers((prev) => ({
                                    ...prev,
                                    [q.id]: nextArr,
                                  }));
                                }}
                                className={cn(
                                  "p-2.5 rounded-xl border text-left text-xs font-bold flex items-center justify-between gap-2 transition-all cursor-pointer",
                                  checked
                                    ? "border-2 border-primary bg-primary/10 text-foreground font-black"
                                    : "border-border bg-card hover:bg-muted/50 text-foreground"
                                )}
                              >
                                <span className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                  <span>{opt}</span>
                                  {event.useFeeCalculation &&
                                    (q.optionFees?.[opt] || 0) > 0 && (
                                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-black tabular-nums">
                                        +¥
                                        {(q.optionFees?.[opt] || 0).toLocaleString()}
                                      </span>
                                    )}
                                </span>
                                {checked && (
                                  <Check className="w-4 h-4 text-primary shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {q.type === "text" && (
                        <textarea
                          rows={3}
                          value={typeof ans === "string" ? ans : ""}
                          onChange={(e) =>
                            setSurveyAnswers((prev) => ({
                              ...prev,
                              [q.id]: e.target.value,
                            }))
                          }
                          placeholder={
                            q.placeholder || "こちらに入力してください"
                          }
                          className="w-full min-h-[84px] p-2.5 rounded-xl border border-border bg-card text-xs font-bold text-foreground leading-relaxed resize-y focus:outline-none focus:border-primary"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 5. 幹事への連絡メモ */}
          <div className="rounded-2xl border border-border bg-muted/25 p-3.5 space-y-2">
            <label className="text-xs font-black text-foreground block">
              {isSurveyMode
                ? "💬 補足コメント・連絡メモ（任意）"
                : "💬 幹事へのひとこと・連絡メモ（任意）"}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(isSurveyMode ? SURVEY_COMMENT_CHIPS : RESPONSE_COMMENT_CHIPS).map(
                (chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() =>
                      setComment((prev) =>
                        prev.trim() ? `${prev.trim()} / ${chip}` : chip
                      )
                    }
                    className="px-2 py-0.5 rounded-full border border-border bg-card hover:bg-muted text-[10px] font-bold text-foreground cursor-pointer"
                  >
                    ＋ {chip}
                  </button>
                )
              )}
            </div>
            <textarea
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={
                isSurveyMode
                  ? "補足や質問などがあればご記入ください"
                  : "遅刻・早退の予定やメッセージなど"
              }
              className="w-full min-h-[84px] p-2.5 rounded-xl border border-border bg-card text-xs font-bold text-foreground leading-relaxed resize-y focus:outline-none focus:border-primary"
            />
          </div>
          </fieldset>
        </div>

        {/* Sticky Live Summary & Save Footer */}
        <div className="px-4 pt-2.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card space-y-2 shrink-0">
          {event.mode === "rsvp" && (
            <div className="px-3 py-2 rounded-xl bg-[#0f172a] text-slate-50 flex items-center justify-between gap-2 text-xs">
              <div className="font-black">
                <span>参加人数: </span>
                <span className="text-teal-300 text-sm tabular-nums">
                  {liveCalculation.totalHeadcount}名
                </span>
                {liveCalculation.effectiveCompanions > 0 && (
                  <span className="text-[10px] font-bold text-slate-300 ml-1">
                    （登録{liveCalculation.presentMembers}＋同伴
                    {liveCalculation.effectiveCompanions}）
                  </span>
                )}
              </div>
              {event.useFeeCalculation && (
                <div className="font-black tabular-nums flex items-center gap-1.5">
                  {sanitizeSpecialEventPaymentConfig(
                    event.paymentConfig
                  ).allowedMethods.includes("paypay") && (
                    <span className="px-1.5 py-0.5 rounded bg-[#FF0033] text-white text-[9.5px] font-black">
                      PayPay対応
                    </span>
                  )}
                  <span className="text-[10px] text-slate-300">
                    合計金額:
                  </span>
                  <span className="text-amber-300 text-sm">
                    {liveCalculation.totalFee.toLocaleString()}円
                  </span>
                </div>
              )}
            </div>
          )}

          {event.mode === "survey" && event.useFeeCalculation && (
            <div className="px-3 py-2 rounded-xl bg-[#0f172a] text-slate-50 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-black text-slate-100 truncate">
                  お支払い予定額
                </span>
                {sanitizeSpecialEventPaymentConfig(
                  event.paymentConfig
                ).allowedMethods.includes("paypay") && (
                  <span className="px-1.5 py-0.5 rounded bg-[#FF0033] text-white text-[9.5px] font-black shrink-0">
                    PayPay対応
                  </span>
                )}
              </div>
              <span className="text-amber-300 text-sm font-black tabular-nums shrink-0">
                ¥{liveCalculation.totalFee.toLocaleString()}
              </span>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className={cn(
                "px-4 h-11 rounded-xl border border-border bg-card hover:bg-muted text-xs font-black text-foreground cursor-pointer",
                isReadOnly ? "w-full" : ""
              )}
            >
              閉じる
            </button>
            {!isReadOnly && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleSaveResponse()}
                className="flex-1 h-11 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-60 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>回答を保存する</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ============================================================================
// 3. 幹事・全体向け：回答一覧 ＆ 集金チェック ＆ お店予約内訳 ＆ LINE共有/CSVモーダル
// ============================================================================
interface SpecialEventResponsesSummaryModalProps {
  isOpen: boolean;
  event: SpecialEventDetailItem | null;
  teamName: string;
  canEditResponses: boolean;
  initialTab?: "households" | "breakdown" | "share";
  initialShareTemplate?: "announce" | "collection" | "summary";
  onClose: () => void;
  onProxyEditHousehold: (householdKey: string) => void;
  onToggleFeePaid?: (householdKey: string, nextPaid: boolean) => Promise<void>;
  onUpdatePaymentStatus?: (params: {
    eventId: string;
    householdKey: string;
    paymentStatus: SpecialEventPaymentStatus;
    paymentMethod?: SpecialEventPaymentMethod | null;
  }) => Promise<void>;
  onBulkConfirmReported?: (params: {
    eventId: string;
    householdKeys: string[];
  }) => Promise<void>;
  bulkConfirming?: boolean;
}

export function SpecialEventResponsesSummaryModal({
  isOpen,
  event,
  teamName,
  canEditResponses,
  initialTab,
  initialShareTemplate,
  onClose,
  onProxyEditHousehold,
  onToggleFeePaid,
  onUpdatePaymentStatus,
  onBulkConfirmReported,
  bulkConfirming = false,
}: SpecialEventResponsesSummaryModalProps) {
  const { liff, currentTeam } = useLiff();
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<
    "households" | "breakdown" | "share"
  >("households");
  const [hhFilter, setHhFilter] = useState<
    "all" | "attending" | "absent" | "unanswered"
  >("all");
  const [paymentFilter, setPaymentFilter] = useState<
    "all" | "unpaid" | "reported" | "confirmed" | "paypay"
  >("all");
  const [shareTemplateKind, setShareTemplateKind] = useState<
    "announce" | "collection" | "summary"
  >("announce");
  const [includeUnansweredInText, setIncludeUnansweredInText] = useState(false);
  const [includeUnpaidInText, setIncludeUnpaidInText] = useState(false);
  const [includeDetailsInSummary, setIncludeDetailsInSummary] = useState(true);
  const [shareTextDraft, setShareTextDraft] = useState("");
  const [isEditedManually, setIsEditedManually] = useState(false);
  const [isSendingLine, setIsSendingLine] = useState(false);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [directConfirmMethod, setDirectConfirmMethod] =
    useState<SpecialEventPaymentMethod>("cash");
  const [methodPickerKey, setMethodPickerKey] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const generatedShareText = useMemo(() => {
    if (!event) return "";
    const pageUrl = buildShareableLiffPageUrl({
      pathname: "/liff/events",
      queryParams: { id: event.id },
      teamId: currentTeam?.id || event.teamId,
    });
    if (shareTemplateKind === "announce") {
      return buildSpecialEventAnnouncementLineText({
        event,
        teamName,
        pageUrl,
        includeUnansweredList: includeUnansweredInText,
      });
    }
    if (shareTemplateKind === "collection") {
      return buildSpecialEventCollectionLineText({
        event,
        teamName,
        pageUrl,
        includeUnpaidList: includeUnpaidInText,
      });
    }
    return buildSpecialEventSummaryLineText({
      event,
      teamName,
      includeHouseholdDetails: includeDetailsInSummary,
    });
  }, [
    currentTeam?.id,
    event,
    includeDetailsInSummary,
    includeUnansweredInText,
    includeUnpaidInText,
    shareTemplateKind,
    teamName,
  ]);

  useEffect(() => {
    if (!isEditedManually) {
      setShareTextDraft(generatedShareText);
    }
  }, [generatedShareText, isEditedManually]);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab || "households");
    const canCollectionShare = Boolean(
      event?.useFeeCalculation && event?.mode !== "date_poll"
    );
    setShareTemplateKind(
      initialShareTemplate &&
        (initialShareTemplate !== "collection" || canCollectionShare)
        ? initialShareTemplate
        : event?.status === "closed" && canCollectionShare
        ? "collection"
        : "announce"
    );
    setIncludeUnpaidInText(false);
    setHhFilter("all");
    setPaymentFilter("all");
    setIsEditedManually(false);
    setMethodPickerKey(null);
    const cfg = sanitizeSpecialEventPaymentConfig(event?.paymentConfig);
    setDirectConfirmMethod(cfg.allowedMethods[0] || "cash");
  }, [
    isOpen,
    event?.id,
    event?.paymentConfig,
    event?.status,
    event?.useFeeCalculation,
    event?.mode,
    initialTab,
    initialShareTemplate,
  ]);

  if (!mounted || !isOpen || !event) return null;

  const tierLabelById = new Map(event.feeTiers.map((t) => [t.id, t.label]));
  const questionTitleById = new Map(event.questions.map((q) => [q.id, q.title]));
  const paymentConfig = sanitizeSpecialEventPaymentConfig(event.paymentConfig);
  const paypayEnabled = paymentConfig.allowedMethods.includes("paypay");
  const allowedMethodSet = new Set(paymentConfig.allowedMethods);
  const orderedPaymentMethods = [
    ...SPECIAL_EVENT_PAYMENT_METHODS.filter((m) => allowedMethodSet.has(m.id)),
    ...SPECIAL_EVENT_PAYMENT_METHODS.filter((m) => !allowedMethodSet.has(m.id)),
  ];
  const directMethodMeta = getSpecialEventPaymentMethodMeta(directConfirmMethod);
  const reportedKeys = event.households
    .filter(
      (hh) =>
        hh.hasResponded &&
        hh.totalFeeAmount > 0 &&
        hh.paymentStatus === "reported" &&
        (event.mode === "survey" || hh.overallState === "attending")
    )
    .map((hh) => hh.householdKey);

  const handleApplyPaymentStatus = async (
    householdKey: string,
    paymentStatus: SpecialEventPaymentStatus,
    paymentMethod?: SpecialEventPaymentMethod | null
  ) => {
    if (!canEditResponses) return;
    setTogglingKey(householdKey);
    try {
      if (onUpdatePaymentStatus) {
        await onUpdatePaymentStatus({
          eventId: event.id,
          householdKey,
          paymentStatus,
          paymentMethod,
        });
      } else if (onToggleFeePaid) {
        await onToggleFeePaid(householdKey, paymentStatus === "confirmed");
      }
      setMethodPickerKey(null);
    } finally {
      setTogglingKey(null);
    }
  };

  const filteredHouseholds = [...event.households]
    .filter((hh) => {
      if (hhFilter === "attending" && hh.overallState !== "attending") {
        return false;
      }
      if (hhFilter === "absent" && hh.overallState !== "absent") {
        return false;
      }
      if (hhFilter === "unanswered" && (hh.hasResponded || hh.isAllOnLeave)) {
        return false;
      }
      if (
        event.useFeeCalculation &&
        event.mode !== "date_poll" &&
        paymentFilter !== "all"
      ) {
        const isPayable =
          hh.hasResponded &&
          hh.totalFeeAmount > 0 &&
          (event.mode === "survey" || hh.overallState === "attending");
        if (!isPayable) return false;
        if (paymentFilter === "paypay") return hh.paymentMethod === "paypay";
        return hh.paymentStatus === paymentFilter;
      }
      return true;
    })
    .sort(compareHouseholdsByAiueo);

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(shareTextDraft);
      toast.success("LINE連絡文をコピーしました！");
      return;
    } catch {
      // WebView 等で Clipboard API が失敗した場合は textarea フォールバックを実行
    }
    try {
      const textarea = document.createElement("textarea");
      textarea.value = shareTextDraft;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.top = "-9999px";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      if (copied) {
        toast.success("LINE連絡文をコピーしました！");
      } else {
        toast.error("コピーに失敗しました");
      }
    } catch {
      toast.error("コピーに失敗しました");
    }
  };

  const handleSendViaLine = async () => {
    if (!shareTextDraft.trim() || isSendingLine) return;
    setIsSendingLine(true);
    try {
      const outcome = await sharePlainTextViaLine({
        text: shareTextDraft,
        liff,
      });
      if (outcome === "shared") {
        toast.success("LINEで送信しました！");
      }
    } finally {
      setIsSendingLine(false);
    }
  };

  const isSurveyMode = event.mode === "survey";
  const unitMeta = getSpecialEventResponseUnitMeta(event.responseUnit);

  const handleDownloadCsv = () => {
    const csv = buildSpecialEventCsvContent(event);
    const bom = "\uFEFF";
    const blob = new Blob([bom + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeTitle = event.title.replace(/[\\/:*?"<>|]/g, "_");
    a.href = url;
    a.download = isSurveyMode
      ? `${safeTitle}_アンケート集計.csv`
      : `${safeTitle}_出欠・集金一覧.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast.success("CSVファイルをダウンロードしました！");
  };

  if (event.canViewResults === false) {
    return null;
  }

  const visMeta = getSpecialEventResultsVisibilityMeta(event.resultsVisibility);

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 Dark Cap */}
        <div
          className={cn(
            "px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] flex items-center justify-between gap-2 shrink-0",
            event.status === "archived"
              ? "border-slate-500"
              : event.status === "closed"
              ? "border-amber-500"
              : isSurveyMode
              ? "border-primary"
              : "border-teal-500"
          )}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-black text-teal-300 truncate">
                {isSurveyMode
                  ? `📊 アンケート集計（${unitMeta.icon} ${unitMeta.shortLabel}）`
                  : `📊 幹事・集計ダッシュボード（${
                      formatSpecialEventTargetAudienceSummary({
                        mode: event.mode,
                        responseUnit: event.responseUnit,
                        includeStaff: event.includeStaff,
                        includePlayers: event.includePlayers,
                      }).dashboardLabel
                    }）`}
              </span>
              {event.status === "open" ? (
                <span className="px-1.5 py-0.2 rounded bg-emerald-600 text-white text-[9.5px] font-black shrink-0">
                  受付中
                </span>
              ) : event.status === "closed" ? (
                <span className="px-1.5 py-0.2 rounded bg-amber-500 text-slate-950 text-[9.5px] font-black shrink-0">
                  {event.useFeeCalculation && event.mode !== "date_poll"
                    ? "💰 締切・集金中"
                    : "🔒 回答締切"}
                </span>
              ) : event.status === "archived" ? (
                <span className="px-1.5 py-0.2 rounded bg-slate-700 text-slate-200 text-[9.5px] font-black shrink-0">
                  📦 終了
                </span>
              ) : null}
            </div>
            <h2 className="text-sm font-black text-white truncate">
              {event.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 結果参照権限バー（限定公開時のみ表示） */}
        {event.resultsVisibility !== "all" && (
          <div
            className={cn(
              "px-3.5 py-2 border-b text-[10.5px] font-bold flex flex-wrap items-center gap-x-2 gap-y-1 shrink-0",
              event.resultsVisibility === "selected_members"
                ? "bg-rose-500/8 border-rose-500/25 text-rose-800 dark:text-rose-200"
                : "bg-amber-500/10 border-amber-500/25 text-amber-900 dark:text-amber-200"
            )}
          >
            <span className="font-black shrink-0">
              {visMeta.icon} {visMeta.shortLabel}
            </span>
            {event.resultsVisibility === "selected_members" ? (
              <span className="min-w-0 truncate">
                閲覧可: 作成者
                {event.createdByName ? `（${event.createdByName}）` : ""}
                {event.resultViewerNames.length > 0
                  ? `・${event.resultViewerNames.join("・")}`
                  : "のみ"}
              </span>
            ) : (
              <span>作成者およびチーム管理者・幹事のみ閲覧可能</span>
            )}
            {!canEditResponses && (
              <span className="ml-auto px-1.5 py-0.2 rounded bg-card border border-border text-[9.5px] font-black text-muted-foreground shrink-0">
                閲覧専用
              </span>
            )}
          </div>
        )}

        {/* 3タブバー */}
        <div className="px-3 py-2 bg-muted/60 border-b border-border grid grid-cols-3 gap-1 shrink-0">
          {(
            [
              {
                id: "households" as const,
                label: isSurveyMode ? "回答者一覧" : "世帯一覧・集金",
              },
              {
                id: "breakdown" as const,
                label: isSurveyMode ? "設問別集計" : "予約内訳・集計",
              },
              { id: "share" as const, label: "LINE共有・CSV" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "py-1.5 px-2 rounded-xl text-[11px] transition-all cursor-pointer",
                activeTab === tab.id
                  ? "bg-card text-foreground font-black border border-border shadow-xs"
                  : "text-muted-foreground font-bold hover:text-foreground"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-3.5 bg-card">
          {activeTab === "households" && (
            <>
              {/* フィルタピル */}
              <div
                className={cn(
                  "grid gap-1 p-1 rounded-xl bg-muted border border-border",
                  isSurveyMode ? "grid-cols-3" : "grid-cols-4"
                )}
              >
                {(isSurveyMode
                  ? ([
                      {
                        id: "all" as const,
                        label: `全員(${event.households.length})`,
                      },
                      {
                        id: "attending" as const,
                        label: `回答済(${event.summary.respondedHouseholdCount})`,
                      },
                      {
                        id: "unanswered" as const,
                        label: `未回答(${event.summary.unansweredHouseholdCount})`,
                      },
                    ] as const)
                  : ([
                      {
                        id: "all" as const,
                        label: `全員(${event.households.length})`,
                      },
                      {
                        id: "attending" as const,
                        label: `出席(${event.summary.attendingHouseholdCount})`,
                      },
                      {
                        id: "absent" as const,
                        label: `欠席(${event.summary.absentHouseholdCount})`,
                      },
                      {
                        id: "unanswered" as const,
                        label: `未回答(${event.summary.unansweredHouseholdCount})`,
                      },
                    ] as const)
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setHhFilter(f.id)}
                    className={cn(
                      "py-1.5 rounded-lg text-[10.5px] transition-all cursor-pointer",
                      hhFilter === f.id
                        ? "bg-card text-foreground font-black shadow-2xs border border-border"
                        : "text-muted-foreground font-bold"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* 集金ステータスフィルタ＆申告済み一括受領確認バー */}
              {event.useFeeCalculation && event.mode !== "date_poll" && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] font-black text-muted-foreground">
                      支払状況:
                    </span>
                    {(
                      [
                        { id: "all" as const, label: "すべて" },
                        { id: "unpaid" as const, label: "未申告" },
                        {
                          id: "reported" as const,
                          label: `申告済(${reportedKeys.length})`,
                        },
                        {
                          id: "confirmed" as const,
                          label: `受領済(${event.summary.paidHouseholdCount})`,
                        },
                        ...(paypayEnabled
                          ? [{ id: "paypay" as const, label: "PayPay" }]
                          : []),
                      ] as const
                    ).map((pf) => (
                      <button
                        key={pf.id}
                        type="button"
                        onClick={() => setPaymentFilter(pf.id)}
                        className={cn(
                          "px-2.5 py-1 rounded-lg border text-[10.5px] font-black transition-colors cursor-pointer",
                          paymentFilter === pf.id
                            ? pf.id === "paypay"
                              ? "bg-[#FF0033] text-white border-[#FF0033]"
                              : "bg-[#0f172a] text-white border-[#0f172a]"
                            : "bg-card text-foreground border-border hover:bg-muted"
                        )}
                      >
                        {pf.label}
                      </button>
                    ))}
                  </div>

                  {canEditResponses && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10.5px] font-black text-muted-foreground">
                        直接受領の手段:
                      </span>
                      {orderedPaymentMethods.map((m) => {
                        const active = directConfirmMethod === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setDirectConfirmMethod(m.id)}
                            className={cn(
                              "px-2.5 py-1 rounded-lg border text-[10.5px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer",
                              active
                                ? m.id === "paypay"
                                  ? "bg-[#FF0033] text-white border-[#FF0033]"
                                  : "bg-[#0f172a] text-white border-[#0f172a]"
                                : "bg-card text-foreground border-border hover:bg-muted"
                            )}
                          >
                            <span>{m.icon}</span>
                            <span>{m.shortLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {canEditResponses &&
                    onBulkConfirmReported &&
                    reportedKeys.length > 0 && (
                      <div className="rounded-xl border border-amber-500/45 bg-amber-500/10 p-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[11px] font-black text-amber-900 dark:text-amber-200">
                          確認待ちの支払申告が {reportedKeys.length}件 あります
                        </div>
                        <button
                          type="button"
                          disabled={bulkConfirming}
                          onClick={() =>
                            void onBulkConfirmReported({
                              eventId: event.id,
                              householdKeys: reportedKeys,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-[11px] font-black text-white disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {bulkConfirming ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>
                            申告済みを一括で受領確認（{reportedKeys.length}件）
                          </span>
                        </button>
                      </div>
                    )}
                </div>
              )}

              {/* 並び順インジケータ */}
              <div className="flex items-center justify-between px-0.5 text-[10.5px] font-bold text-muted-foreground">
                <span>該当 {filteredHouseholds.length}件</span>
                <span className="px-2 py-0.5 rounded-md bg-muted border border-border text-[10px] font-black text-foreground">
                  あいうえお順
                </span>
              </div>

              {/* 世帯・回答者カード一覧 */}
              <div className="space-y-2.5">
                {filteredHouseholds.map((hh) => {
                  const presentNames = hh.memberEntries.filter(
                    (m) => m.status === "present"
                  );
                  const answeredEntries = Object.entries(hh.surveyAnswers);
                  const individualRoleGroup =
                    event.responseUnit !== "household"
                      ? hh.memberEntries[0]?.roleGroup
                      : null;
                  const showPaymentBlock =
                    event.useFeeCalculation &&
                    event.mode !== "date_poll" &&
                    hh.hasResponded &&
                    hh.totalFeeAmount > 0 &&
                    (event.mode === "survey" || hh.overallState === "attending");
                  const methodMeta = hh.paymentMethod
                    ? getSpecialEventPaymentMethodMeta(hh.paymentMethod)
                    : null;
                  const isUpdatingThis = togglingKey === hh.householdKey;

                  return (
                    <div
                      key={hh.householdKey}
                      className="rounded-2xl border border-border bg-card p-3 space-y-2 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="text-xs font-black text-foreground truncate">
                            {hh.householdLabel}
                          </span>
                          {individualRoleGroup === "player" && (
                            <span className="px-1.5 py-0.5 rounded-md bg-primary/12 text-primary border border-primary/25 text-[9.5px] font-black shrink-0">
                              ⚾ 選手
                            </span>
                          )}
                          {(individualRoleGroup === "mother" ||
                            individualRoleGroup === "father") && (
                            <span className="px-1.5 py-0.5 rounded-md bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/25 text-[9.5px] font-black shrink-0">
                              👪 保護者
                            </span>
                          )}
                          {hh.sortCategory === "staff" && (
                            <span className="px-1.5 py-0.5 rounded-md bg-teal-500/12 text-teal-700 dark:text-teal-300 border border-teal-500/25 text-[9.5px] font-black shrink-0">
                              🧢 スタッフ
                            </span>
                          )}
                          {!hh.hasResponded ? (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[10px] font-black shrink-0">
                              {hh.isAllOnLeave ? "⏸ 休部中" : "未回答"}
                            </span>
                          ) : isSurveyMode ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-black shrink-0">
                              回答済
                            </span>
                          ) : hh.overallState === "attending" ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-black shrink-0">
                              {event.mode === "date_poll"
                                ? "回答済"
                                : `出席 計${hh.totalHeadcount}名`}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-slate-500/12 text-slate-700 dark:text-slate-300 border border-slate-500/30 text-[10px] font-black shrink-0">
                              欠席
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          {showPaymentBlock && (
                            <div className="flex items-center gap-1 flex-wrap">
                              {hh.paymentStatus !== "unpaid" &&
                                (canEditResponses ? (
                                  <button
                                    type="button"
                                    disabled={isUpdatingThis}
                                    onClick={() =>
                                      setMethodPickerKey((prev) =>
                                        prev === hh.householdKey
                                          ? null
                                          : hh.householdKey
                                      )
                                    }
                                    className={cn(
                                      "px-1.5 py-0.5 rounded-md text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer transition-opacity disabled:opacity-50",
                                      methodMeta
                                        ? hh.paymentMethod === "paypay"
                                          ? "bg-[#FF0033] text-white hover:bg-[#E0002B]"
                                          : "bg-muted text-foreground border border-border hover:bg-muted/80"
                                        : "bg-muted/60 text-muted-foreground border border-dashed border-border hover:bg-muted"
                                    )}
                                    title="タップして集金手段を変更"
                                  >
                                    <span>
                                      {methodMeta
                                        ? `${methodMeta.icon} ${methodMeta.shortLabel}`
                                        : "+ 手段設定"}
                                    </span>
                                    <ChevronDown className="w-2.5 h-2.5" />
                                  </button>
                                ) : (
                                  methodMeta && (
                                    <span
                                      className={cn(
                                        "px-1.5 py-0.5 rounded-md text-[10px] font-black",
                                        hh.paymentMethod === "paypay"
                                          ? "bg-[#FF0033] text-white"
                                          : "bg-muted text-foreground border border-border"
                                      )}
                                    >
                                      {methodMeta.shortLabel}
                                    </span>
                                  )
                                ))}

                              {canEditResponses ? (
                                hh.paymentStatus === "reported" ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isUpdatingThis}
                                      onClick={() =>
                                        void handleApplyPaymentStatus(
                                          hh.householdKey,
                                          "confirmed",
                                          hh.paymentMethod || directConfirmMethod
                                        )
                                      }
                                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                                    >
                                      {isUpdatingThis ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <CheckCircle2 className="w-3 h-3" />
                                      )}
                                      <span>
                                        {hh.totalFeeAmount.toLocaleString()}円 受領確認
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isUpdatingThis}
                                      onClick={() =>
                                        void handleApplyPaymentStatus(
                                          hh.householdKey,
                                          "unpaid",
                                          null
                                        )
                                      }
                                      className="px-2 py-1 rounded-lg border border-border bg-muted/40 hover:bg-muted text-[10px] font-black text-foreground disabled:opacity-50 cursor-pointer"
                                      title="申告を取り消して未申告へ戻す"
                                    >
                                      未申告へ
                                    </button>
                                  </>
                                ) : hh.paymentStatus === "confirmed" ? (
                                  <button
                                    type="button"
                                    disabled={isUpdatingThis}
                                    onClick={() =>
                                      void handleApplyPaymentStatus(
                                        hh.householdKey,
                                        hh.paymentReportedAtIso ? "reported" : "unpaid",
                                        hh.paymentReportedAtIso
                                          ? hh.paymentMethod
                                          : null
                                      )
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white border border-emerald-600 text-[10px] font-black inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                                    title="タップで未確認状態へ戻す"
                                  >
                                    <Coins className="w-3 h-3" />
                                    <span>
                                      {hh.totalFeeAmount.toLocaleString()}円 済 ✓
                                    </span>
                                  </button>
                                ) : (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={isUpdatingThis}
                                      onClick={() =>
                                        void handleApplyPaymentStatus(
                                          hh.householdKey,
                                          "confirmed",
                                          directConfirmMethod
                                        )
                                      }
                                      className={cn(
                                        "px-2.5 py-1 rounded-lg border text-[10px] font-black inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer transition-colors",
                                        directConfirmMethod === "paypay"
                                          ? "border-[#FF0033]/40 bg-[#FF0033]/10 hover:bg-[#FF0033]/15 text-[#FF0033] dark:text-rose-300"
                                          : "border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300"
                                      )}
                                      title={`タップで「${directMethodMeta.shortLabel}」として受領済にする`}
                                    >
                                      <Coins className="w-3 h-3" />
                                      <span>
                                        {hh.totalFeeAmount.toLocaleString()}円{" "}
                                        {directMethodMeta.shortLabel}で受領
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isUpdatingThis}
                                      onClick={() =>
                                        setMethodPickerKey((prev) =>
                                          prev === hh.householdKey
                                            ? null
                                            : hh.householdKey
                                        )
                                      }
                                      className="px-1.5 py-1 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                                      aria-label="別の集金手段を選んで受領"
                                      title="別の集金手段を選んで受領"
                                    >
                                      <ChevronDown className="w-3 h-3" />
                                    </button>
                                  </div>
                                )
                              ) : (
                                <span
                                  className={cn(
                                    "px-2 py-0.5 rounded-lg border text-[10px] font-black inline-flex items-center gap-1",
                                    hh.paymentStatus === "confirmed"
                                      ? "bg-emerald-600 text-white border-emerald-600"
                                      : hh.paymentStatus === "reported"
                                      ? "bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/40"
                                      : "bg-muted text-muted-foreground border-border"
                                  )}
                                >
                                  <Coins className="w-3 h-3" />
                                  {hh.totalFeeAmount.toLocaleString()}円{" "}
                                  {hh.paymentStatus === "confirmed"
                                    ? "済"
                                    : hh.paymentStatus === "reported"
                                    ? "申告済"
                                    : "未申告"}
                                </span>
                              )}
                            </div>
                          )}

                          {canEditResponses && (
                            <button
                              type="button"
                              onClick={() =>
                                onProxyEditHousehold(hh.householdKey)
                              }
                              className="px-2 py-1 rounded-lg border border-border bg-muted/40 hover:bg-muted text-[10px] font-black text-foreground inline-flex items-center gap-0.5 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{hh.hasResponded ? "修正" : "代理入力"}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {canEditResponses &&
                        showPaymentBlock &&
                        methodPickerKey === hh.householdKey && (
                          <div className="rounded-xl border border-border bg-muted/35 p-2 flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-black text-muted-foreground mr-0.5">
                              {hh.paymentStatus === "confirmed"
                                ? "集金手段を変更:"
                                : "手段を選んで受領確認:"}
                            </span>
                            {orderedPaymentMethods.map((m) => {
                              const isCurrent = hh.paymentMethod === m.id;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  disabled={isUpdatingThis}
                                  onClick={() =>
                                    void handleApplyPaymentStatus(
                                      hh.householdKey,
                                      "confirmed",
                                      m.id
                                    )
                                  }
                                  className={cn(
                                    "px-2 py-1 rounded-lg border text-[10px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50",
                                    isCurrent
                                      ? m.id === "paypay"
                                        ? "bg-[#FF0033] text-white border-[#FF0033]"
                                        : "bg-[#0f172a] text-white border-[#0f172a]"
                                      : "bg-card text-foreground border-border hover:bg-muted"
                                  )}
                                >
                                  <span>{m.icon}</span>
                                  <span>{m.shortLabel}</span>
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => setMethodPickerKey(null)}
                              className="ml-auto px-2 py-1 rounded-md text-[10px] font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              閉じる
                            </button>
                          </div>
                        )}

                      {showPaymentBlock && hh.payerNote && (
                        <div className="px-2.5 py-1 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[10.5px] font-bold text-amber-900 dark:text-amber-200">
                          💳 支払メモ: {hh.payerNote}
                        </div>
                      )}

                      {event.mode === "rsvp" &&
                        hh.overallState === "attending" && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {presentNames.map((m) => (
                              <span
                                key={`${m.entityType}:${m.entityId}`}
                                className="px-2 py-0.5 rounded-md bg-muted border border-border text-[10.5px] font-bold text-foreground"
                              >
                                {m.name}
                                {m.note ? `（${m.note}）` : ""}
                              </span>
                            ))}
                            {hh.companions.map((c) => (
                              <span
                                key={c.id}
                                className="px-2 py-0.5 rounded-md bg-teal-500/12 text-teal-800 dark:text-teal-200 border border-teal-500/30 text-[10.5px] font-black"
                              >
                                ＋{c.relationLabel}
                                {c.name ? `: ${c.name}` : ""}
                                {" ["}
                                {tierLabelById.get(c.feeTierId) || "同伴"}
                                {"]"}
                                {c.dietaryNote ? ` ⚠️${c.dietaryNote}` : ""}
                              </span>
                            ))}
                          </div>
                        )}

                      {event.mode === "date_poll" && hh.dateVotes.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {event.candidateDates.map((cand) => {
                            const v = hh.dateVotes.find(
                              (x) => x.candidateId === cand.id
                            );
                            if (!v) return null;
                            const mark =
                              v.vote === "ok"
                                ? "◯"
                                : v.vote === "maybe"
                                ? "△"
                                : "×";
                            return (
                              <span
                                key={cand.id}
                                className={cn(
                                  "px-2 py-0.5 rounded-md border text-[10px] font-black",
                                  v.vote === "ok"
                                    ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                    : v.vote === "maybe"
                                    ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35"
                                    : "bg-muted text-muted-foreground border-border"
                                )}
                              >
                                {formatDateKeyToJaLabel(cand.dateStr)} {mark}
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {answeredEntries.length > 0 &&
                        hh.overallState !== "absent" && (
                          <div className="pt-1 border-t border-border/60 space-y-0.5 text-[10.5px]">
                            {answeredEntries.map(([qId, val]) => {
                              const qTitle = questionTitleById.get(qId);
                              if (!qTitle) return null;
                              const qObj = event.questions.find(
                                (item) => item.id === qId
                              );
                              const valStr = qObj
                                ? formatSurveyQuestionAnswerDisplay(
                                    qObj,
                                    hh.surveyAnswers
                                  )
                                : Array.isArray(val)
                                ? val.join(" / ")
                                : val;
                              if (!valStr) return null;
                              return (
                                <p
                                  key={qId}
                                  className="text-muted-foreground font-bold"
                                >
                                  <span className="text-foreground font-black">
                                    {qTitle}:{" "}
                                  </span>
                                  <span>{valStr}</span>
                                </p>
                              );
                            })}
                          </div>
                        )}

                      {hh.comment && (
                        <p className="text-[11px] font-bold text-foreground bg-muted/40 px-2.5 py-1.5 rounded-lg border border-border/60">
                          💬 {hh.comment}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {activeTab === "breakdown" && (
            <div className="space-y-4">
              {/* 1. お店予約・会計サマリー */}
              {event.mode === "rsvp" && (
                <div className="rounded-2xl border border-border overflow-hidden bg-card">
                  <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-2 border-teal-500 flex items-center justify-between">
                    <span className="text-xs font-black">
                      🍽️ 会場予約用・区分別の人数内訳
                    </span>
                    <span className="text-xs font-black text-teal-300 tabular-nums">
                      総計 {event.summary.totalHeadcount}名
                    </span>
                  </div>
                  <div className="divide-y divide-border">
                    {event.summary.tierTotals.map((t) => (
                      <div
                        key={t.tierId}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-black text-foreground truncate">
                            {t.label}
                          </p>
                          {t.companionCount > 0 && t.memberCount > 0 && (
                            <p className="text-[10px] font-bold text-muted-foreground">
                              登録 {t.memberCount}名 ＋ 同伴 {t.companionCount}名
                            </p>
                          )}
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <span className="text-sm font-black text-foreground">
                            {t.totalCount}名
                          </span>
                          {event.useFeeCalculation && (
                            <span className="block text-[10px] font-bold text-muted-foreground">
                              @{t.unitAmount.toLocaleString()}円 ＝{" "}
                              {t.subtotalAmount.toLocaleString()}円
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 1b. 集金・支払い方法サマリー（行事＆有料アンケート共通） */}
              {event.useFeeCalculation && event.mode !== "date_poll" && (
                <div className="rounded-2xl border border-border overflow-hidden bg-card">
                  <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-2 border-emerald-500 flex items-center justify-between gap-2">
                    <span className="text-xs font-black flex items-center gap-1.5">
                      <Coins className="w-3.5 h-3.5 text-emerald-400" />
                      <span>集金進捗・支払方法別サマリー</span>
                    </span>
                    <span className="text-xs font-black text-emerald-300 tabular-nums">
                      予定総額 {event.summary.expectedFeeTotal.toLocaleString()}円
                    </span>
                  </div>
                  <div className="p-3.5 space-y-3">
                    {(() => {
                      const expected = Math.max(0, event.summary.expectedFeeTotal);
                      const confirmed = Math.max(0, event.summary.paidFeeTotal);
                      const reported = Math.max(0, event.summary.reportedFeeTotal);
                      const remaining = Math.max(0, expected - confirmed - reported);
                      const confirmedPct =
                        expected > 0 ? Math.min(100, (confirmed / expected) * 100) : 0;
                      const reportedPct =
                        expected > 0
                          ? Math.min(100 - confirmedPct, (reported / expected) * 100)
                          : 0;
                      return (
                        <>
                          <div className="h-3 w-full rounded-full bg-muted border border-border overflow-hidden flex">
                            {confirmedPct > 0 && (
                              <div
                                className="h-full bg-emerald-600 transition-all"
                                style={{ width: `${confirmedPct}%` }}
                              />
                            )}
                            {reportedPct > 0 && (
                              <div
                                className="h-full bg-amber-500 transition-all"
                                style={{ width: `${reportedPct}%` }}
                              />
                            )}
                          </div>

                          <div className="grid grid-cols-3 gap-2 text-center">
                            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2 py-2">
                              <div className="text-[10px] font-black text-emerald-800 dark:text-emerald-300">
                                受領済 ({event.summary.paidHouseholdCount}件)
                              </div>
                              <div className="text-xs font-black text-foreground tabular-nums mt-0.5">
                                {confirmed.toLocaleString()}円
                              </div>
                            </div>
                            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-2 py-2">
                              <div className="text-[10px] font-black text-amber-800 dark:text-amber-300">
                                申告済 ({event.summary.reportedHouseholdCount}件)
                              </div>
                              <div className="text-xs font-black text-foreground tabular-nums mt-0.5">
                                {reported.toLocaleString()}円
                              </div>
                            </div>
                            <div className="rounded-xl border border-border bg-muted/40 px-2 py-2">
                              <div className="text-[10px] font-black text-muted-foreground">
                                未申告
                              </div>
                              <div className="text-xs font-black text-foreground tabular-nums mt-0.5">
                                {remaining.toLocaleString()}円
                              </div>
                            </div>
                          </div>

                          {(event.summary.paypayConfirmedTotal > 0 ||
                            event.summary.cashConfirmedTotal > 0 ||
                            event.summary.otherConfirmedTotal > 0) && (
                            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-border/60 text-[10.5px] font-bold">
                              {event.summary.paypayConfirmedTotal > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-[#FF0033] px-2 py-0.5 text-white font-black">
                                  PayPay受領済:{" "}
                                  {event.summary.paypayConfirmedTotal.toLocaleString()}
                                  円
                                </span>
                              )}
                              {event.summary.cashConfirmedTotal > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-0.5 text-foreground font-black">
                                  現金受領済:{" "}
                                  {event.summary.cashConfirmedTotal.toLocaleString()}
                                  円
                                </span>
                              )}
                              {event.summary.otherConfirmedTotal > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-0.5 text-foreground font-black">
                                  振込・他受領済:{" "}
                                  {event.summary.otherConfirmedTotal.toLocaleString()}
                                  円
                                </span>
                              )}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* 2. アレルギー・個別配慮メモまとめ */}
              {event.summary.dietaryNotes.length > 0 && (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-3.5 space-y-2">
                  <h4 className="text-xs font-black text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>個別メモ・アレルギー・配慮事項まとめ</span>
                  </h4>
                  <div className="space-y-1.5">
                    {event.summary.dietaryNotes.map((dn, idx) => (
                      <div
                        key={idx}
                        className="p-2 rounded-xl bg-card border border-border text-[11px] font-bold text-foreground"
                      >
                        <span className="font-black">
                          {dn.householdLabel}（{dn.personLabel}）:{" "}
                        </span>
                        <span>{dn.note}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 3. アンケート設問ごとの集計 */}
              {event.summary.questionSummaries.map((qs, idx) => (
                <div
                  key={qs.questionId}
                  className="rounded-2xl border border-border overflow-hidden bg-card"
                >
                  <div className="px-3.5 py-2 bg-muted/50 border-b border-border flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-[#0f172a] text-white text-[10px] font-black">
                      Q{idx + 1}
                    </span>
                    <span className="text-xs font-black text-foreground">
                      {qs.title}
                    </span>
                  </div>
                  <div className="p-3.5 space-y-2.5">
                    {qs.type === "text" ? (
                      qs.textAnswers.length === 0 ? (
                        <p className="text-xs font-bold text-muted-foreground">
                          まだ記述回答はありません
                        </p>
                      ) : (
                        qs.textAnswers.map((ta, tIdx) => (
                          <div
                            key={tIdx}
                            className="p-2.5 rounded-xl bg-muted/30 border border-border text-xs"
                          >
                            <span className="font-black text-foreground">
                              {ta.householdLabel}:{" "}
                            </span>
                            <span className="font-bold text-foreground/90">
                              {ta.text}
                            </span>
                          </div>
                        ))
                      )
                    ) : (
                      qs.optionCounts.map((oc) => {
                        const optFreeTexts = qs.textAnswers.filter(
                          (ta) => ta.option === oc.option && ta.text.trim()
                        );
                        return (
                          <div key={oc.option} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-foreground">
                                {oc.option}
                              </span>
                              <span className="font-black text-primary tabular-nums">
                                {oc.count}件
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-muted overflow-hidden border border-border/60">
                              <div
                                className="h-full bg-primary"
                                style={{
                                  width: `${
                                    event.summary.respondedHouseholdCount > 0
                                      ? Math.min(
                                          100,
                                          Math.round(
                                            (oc.count /
                                              event.summary
                                                .respondedHouseholdCount) *
                                              100
                                          )
                                        )
                                      : 0
                                  }%`,
                                }}
                              />
                            </div>
                            {oc.householdLabels.length > 0 && (
                              <p className="text-[10px] font-bold text-muted-foreground">
                                {oc.householdLabels.join("、")}
                              </p>
                            )}
                            {optFreeTexts.length > 0 && (
                              <div className="mt-1 ml-1 pl-2.5 border-l-2 border-amber-500/60 space-y-1">
                                {optFreeTexts.map((ta, tIdx) => (
                                  <p
                                    key={tIdx}
                                    className="text-[10.5px] font-bold text-foreground/90 leading-snug"
                                  >
                                    <span className="font-black text-amber-800 dark:text-amber-300">
                                      ✏️ {ta.householdLabel}:{" "}
                                    </span>
                                    <span>{ta.text}</span>
                                  </p>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeTab === "share" && (
            <div className="space-y-3">
              {event.resultsVisibility !== "all" && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/8 px-3 py-2 text-[11px] font-bold text-rose-800 dark:text-rose-200 leading-relaxed flex items-start gap-2">
                  <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <span>
                    このアンケートは<strong>{visMeta.label}</strong>設定です。
                    「集計まとめ」や未回答者リストを全体LINEグループへ共有する際は、送信先にご注意ください。
                  </span>
                </div>
              )}
              {(() => {
                const canCollectionShare =
                  event.useFeeCalculation && event.mode !== "date_poll";
                return (
                  <div
                    className={cn(
                      "grid gap-1.5 p-1 rounded-xl bg-muted border border-border",
                      canCollectionShare ? "grid-cols-3" : "grid-cols-2"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShareTemplateKind("announce");
                        setIsEditedManually(false);
                      }}
                      className={cn(
                        "py-2 px-1 rounded-lg text-[11px] cursor-pointer truncate",
                        shareTemplateKind === "announce"
                          ? "bg-card text-foreground font-black border border-border shadow-2xs"
                          : "text-muted-foreground font-bold"
                      )}
                    >
                      {canCollectionShare ? "📢 回答募集" : "📢 募集・リマインド文"}
                    </button>
                    {canCollectionShare && (
                      <button
                        type="button"
                        onClick={() => {
                          setShareTemplateKind("collection");
                          setIsEditedManually(false);
                        }}
                        className={cn(
                          "py-2 px-1 rounded-lg text-[11px] cursor-pointer truncate",
                          shareTemplateKind === "collection"
                            ? "bg-card text-amber-800 dark:text-amber-300 font-black border border-amber-500/40 shadow-2xs"
                            : "text-muted-foreground font-bold"
                        )}
                      >
                        💰 集金案内
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShareTemplateKind("summary");
                        setIsEditedManually(false);
                      }}
                      className={cn(
                        "py-2 px-1 rounded-lg text-[11px] cursor-pointer truncate",
                        shareTemplateKind === "summary"
                          ? "bg-card text-foreground font-black border border-border shadow-2xs"
                          : "text-muted-foreground font-bold"
                      )}
                    >
                      {canCollectionShare
                        ? "📊 集計まとめ"
                        : "📊 幹事・集計サマリー文"}
                    </button>
                  </div>
                );
              })()}

              {shareTemplateKind === "announce" ? (
                <label className="flex items-center justify-between p-2.5 rounded-xl border border-border bg-muted/30 text-xs font-bold cursor-pointer">
                  <span>
                    {isSurveyMode && event.responseUnit !== "household"
                      ? "未回答メンバー名をリマインド記載する"
                      : "未回答の世帯名をリマインド記載する"}
                  </span>
                  <input
                    type="checkbox"
                    checked={includeUnansweredInText}
                    onChange={(e) => {
                      setIncludeUnansweredInText(e.target.checked);
                      setIsEditedManually(false);
                    }}
                    className="w-4 h-4 accent-primary"
                  />
                </label>
              ) : shareTemplateKind === "collection" ? (
                <label className="flex items-center justify-between p-2.5 rounded-xl border border-amber-500/35 bg-amber-500/8 text-xs font-bold cursor-pointer">
                  <span>
                    {isSurveyMode && event.responseUnit !== "household"
                      ? "未申告（未払い）のメンバー名・金額をリマインド記載する"
                      : "未申告（未払い）の世帯名・金額をリマインド記載する"}
                  </span>
                  <input
                    type="checkbox"
                    checked={includeUnpaidInText}
                    onChange={(e) => {
                      setIncludeUnpaidInText(e.target.checked);
                      setIsEditedManually(false);
                    }}
                    className="w-4 h-4 accent-amber-500"
                  />
                </label>
              ) : (
                <label className="flex items-center justify-between p-2.5 rounded-xl border border-border bg-muted/30 text-xs font-bold cursor-pointer">
                  <span>
                    {isSurveyMode
                      ? "回答者ごとの個別回答一覧を含める"
                      : "出席世帯ごとのメンバー・同伴内訳を含める"}
                  </span>
                  <input
                    type="checkbox"
                    checked={includeDetailsInSummary}
                    onChange={(e) => {
                      setIncludeDetailsInSummary(e.target.checked);
                      setIsEditedManually(false);
                    }}
                    className="w-4 h-4 accent-primary"
                  />
                </label>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black text-foreground">
                    送信テキスト（自由に編集できます）
                  </span>
                  {isEditedManually && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditedManually(false);
                        setShareTextDraft(generatedShareText);
                      }}
                      className="text-[10.5px] font-black text-primary inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>初期文面に戻す</span>
                    </button>
                  )}
                </div>
                <textarea
                  rows={10}
                  value={shareTextDraft}
                  onChange={(e) => {
                    setShareTextDraft(e.target.value);
                    setIsEditedManually(true);
                  }}
                  className="w-full p-3 rounded-xl border border-border bg-muted/20 text-xs font-bold text-foreground leading-relaxed focus:outline-none focus:border-primary"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyText()}
                  className="h-10 rounded-xl border border-border bg-card hover:bg-muted text-xs font-black text-foreground flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ClipboardCopy className="w-3.5 h-3.5" />
                  <span>文面をコピー</span>
                </button>
                <button
                  type="button"
                  disabled={isSendingLine}
                  onClick={() => void handleSendViaLine()}
                  className="h-10 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                >
                  {isSendingLine ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>LINEで転送</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleDownloadCsv}
                className="w-full h-10 rounded-xl border border-border bg-muted/40 hover:bg-muted text-xs font-black text-foreground flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-teal-600" />
                <span>
                  {isSurveyMode
                    ? "アンケート回答一覧をCSVダウンロード"
                    : "出欠・同伴・集金一覧をCSVダウンロード"}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 pt-2.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full h-10 rounded-xl border border-border bg-card hover:bg-muted text-xs font-black text-foreground cursor-pointer"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ============================================================================
// 4. 候補日アンケート ➔ 開催日決定＆本出欠モード切替モーダル
// ============================================================================
interface FinalizeCandidateDateModalProps {
  isOpen: boolean;
  event: SpecialEventDetailItem | null;
  isSaving: boolean;
  onClose: () => void;
  onFinalize: (params: {
    eventDate: string;
    startTime: string;
    endTime: string;
    location: string;
    locationUrl: string;
    venueSiteUrl: string;
    interimDeadlineDate: string | null;
    deadlineDate: string | null;
    includeStaff: boolean;
    includePlayers: boolean;
  }) => Promise<void>;
}

export function FinalizeCandidateDateModal({
  isOpen,
  event,
  isSaving,
  onClose,
  onFinalize,
}: FinalizeCandidateDateModalProps) {
  const [mounted, setMounted] = useState(false);
  const [selectedCandId, setSelectedCandId] = useState("");
  const [startTime, setStartTime] = useState("18:00");
  const [endTime, setEndTime] = useState("20:30");
  const [location, setLocation] = useState("");
  const [locationUrl, setLocationUrl] = useState("");
  const [venueSiteUrl, setVenueSiteUrl] = useState("");
  const [interimDeadlineDate, setInterimDeadlineDate] = useState("");
  const [deadlineDate, setDeadlineDate] = useState("");
  const [includeStaff, setIncludeStaff] = useState(true);
  const [includePlayers, setIncludePlayers] = useState(true);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen || !event) return;
    const topCand =
      event.summary.candidateSummaries.find((c) => c.isTopCandidate) ||
      event.summary.candidateSummaries[0];
    if (topCand) {
      setSelectedCandId(topCand.id);
      setStartTime(topCand.startTime || event.startTime || "18:00");
      setEndTime(topCand.endTime || event.endTime || "20:30");
    }
    const initialUrls = resolveInitialEventUrls(event);
    setLocation(event.location || "");
    setLocationUrl(initialUrls.locationUrl);
    setVenueSiteUrl(initialUrls.venueSiteUrl);
    setInterimDeadlineDate(event.interimDeadlineDate || "");
    setDeadlineDate(event.deadlineDate || "");
    setIncludeStaff(event.includeStaff !== false);
    setIncludePlayers(event.includePlayers !== false);
  }, [event, isOpen]);

  if (!mounted || !isOpen || !event) return null;

  const candOptions: LiffSelectOption[] =
    event.summary.candidateSummaries.map((cs) => ({
      value: cs.id,
      label: `${cs.dateLabel} ${buildSpecialEventTimeRangeLabel(
        cs.startTime,
        cs.endTime
      )}`,
      sublabel: `◯ ${cs.okCount}世帯 / △ ${cs.maybeCount}世帯 / 予定計 約${cs.estimatedHeadcount}名`,
      badge: cs.isTopCandidate ? "👑 最多候補" : undefined,
      badgeTone: cs.isTopCandidate ? "amber" : "slate",
    }));

  const selectedCand = event.summary.candidateSummaries.find(
    (c) => c.id === selectedCandId
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[10020] bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[88dvh] sm:max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Crown className="w-4 h-4 text-amber-400 shrink-0" />
            <h2 className="text-sm font-black text-white truncate">
              開催日を決定して本出欠へ切替
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-3.5 bg-card">
          <p className="text-xs font-bold text-muted-foreground leading-relaxed">
            決定した候補日を選ぶと、チームカレンダーに自動反映され、家族・兄弟同伴の本出欠＆会費計算モードに切り替わります。
          </p>

          <div className="space-y-1">
            <label className="text-xs font-black text-foreground block">
              決定する開催日
            </label>
            <LiffSelect
              value={selectedCandId}
              onChange={(val) => {
                setSelectedCandId(val);
                const found = event.summary.candidateSummaries.find(
                  (c) => c.id === val
                );
                if (found) {
                  if (found.startTime) setStartTime(found.startTime);
                  if (found.endTime) setEndTime(found.endTime);
                }
              }}
              options={candOptions}
              title="決定する開催日を選択"
              accent="amber"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                開始時間
              </label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-border bg-card text-xs font-bold"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-black text-foreground block">
                終了時間
              </label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-border bg-card text-xs font-bold"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-black text-foreground block">
              会場・お店名（決まっていれば入力）
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="例：居酒屋 〇〇 駅前店"
              className="w-full h-10 px-3 rounded-xl border border-border bg-card text-xs font-bold"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-black text-foreground flex items-center gap-1">
                <Utensils className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>食べログ・お店／会場サイトURL（任意）</span>
              </label>
              {(() => {
                const rawPreview = normalizeVenueSiteInputUrl(venueSiteUrl);
                if (
                  !rawPreview ||
                  !validateSafeHttpUrl(rawPreview, { allowEmpty: false }).ok
                ) {
                  return null;
                }
                const previewHref = sanitizeSafeExternalHref(rawPreview, "");
                if (!previewHref) return null;
                const label = resolveVenueSiteLabel(previewHref);
                return (
                  <a
                    href={previewHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      "px-2 py-0.5 rounded-md text-white text-[9.5px] font-black inline-flex items-center gap-0.5 shrink-0",
                      label === "Instagram"
                        ? "bg-[#E1306C] hover:bg-[#C1275C]"
                        : "bg-amber-600 hover:bg-amber-700"
                    )}
                  >
                    <span>{label}確認</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                );
              })()}
            </div>
            <input
              type="text"
              inputMode="url"
              value={venueSiteUrl}
              onChange={(e) => setVenueSiteUrl(e.target.value)}
              placeholder="https://tabelog.com/... または お店・施設の公式HP"
              className="w-full h-9 px-2.5 rounded-xl border border-border bg-card text-[11px] font-bold"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-black text-foreground flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-[#1A73E8] shrink-0" />
                <span>Googleマップの地図URL（任意）</span>
              </label>
              <a
                href={
                  location.trim()
                    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                        location.trim()
                      )}`
                    : "https://maps.google.com"
                }
                target="_blank"
                rel="noopener noreferrer"
                className="px-2 py-0.5 rounded-md bg-[#1A73E8] hover:bg-[#1557B0] text-white text-[9.5px] font-black inline-flex items-center gap-0.5 shrink-0"
              >
                <span>Googleマップ検索</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
            <input
              type="text"
              inputMode="url"
              value={locationUrl}
              onChange={(e) => {
                const raw = e.target.value;
                setLocationUrl(
                  raw.trim().startsWith("<iframe")
                    ? normalizeRawMapUrlInput(raw)
                    : raw
                );
              }}
              placeholder="https://maps.app.goo.gl/... または https://www.google.com/maps/..."
              className="w-full h-9 px-2.5 rounded-xl border border-border bg-card text-[11px] font-bold"
            />
            <SpecialEventLocationMapCard
              location={location}
              locationUrl={locationUrl}
              embedMapUrl={
                normalizeRawMapUrlInput(event.locationUrl) ===
                normalizeRawMapUrlInput(locationUrl)
                  ? event.embedMapUrl
                  : undefined
              }
              onMoveToVenueSiteUrl={(movedUrl) => {
                setVenueSiteUrl(movedUrl);
                setLocationUrl("");
                toast.success("食べログ・お店サイトURL欄へ移動しました！");
              }}
              previewOnly
            />
          </div>

          <div className="space-y-2 rounded-xl border border-border bg-muted/25 p-2.5">
            <label className="text-[11px] font-black text-foreground block">
              本出欠の対象メンバー
            </label>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black text-foreground">
                ⚾ 選手（部員）
              </span>
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-muted border border-border shrink-0">
                <button
                  type="button"
                  onClick={() => setIncludePlayers(true)}
                  className={cn(
                    "py-1 px-2.5 rounded-lg text-[11px] transition-all cursor-pointer",
                    includePlayers
                      ? "bg-card text-foreground font-black border border-teal-500 shadow-2xs"
                      : "text-muted-foreground font-bold border border-transparent"
                  )}
                >
                  含める
                </button>
                <button
                  type="button"
                  onClick={() => setIncludePlayers(false)}
                  className={cn(
                    "py-1 px-2.5 rounded-lg text-[11px] transition-all cursor-pointer",
                    !includePlayers
                      ? "bg-card text-foreground font-black border border-indigo-500 shadow-2xs"
                      : "text-muted-foreground font-bold border border-transparent"
                  )}
                >
                  除外する
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/70">
              <span className="text-[11px] font-black text-foreground">
                🧢 スタッフ（監督・指導者）
              </span>
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-muted border border-border shrink-0">
                <button
                  type="button"
                  onClick={() => setIncludeStaff(true)}
                  className={cn(
                    "py-1 px-2.5 rounded-lg text-[11px] transition-all cursor-pointer",
                    includeStaff
                      ? "bg-card text-foreground font-black border border-teal-500 shadow-2xs"
                      : "text-muted-foreground font-bold border border-transparent"
                  )}
                >
                  含める
                </button>
                <button
                  type="button"
                  onClick={() => setIncludeStaff(false)}
                  className={cn(
                    "py-1 px-2.5 rounded-lg text-[11px] transition-all cursor-pointer",
                    !includeStaff
                      ? "bg-card text-foreground font-black border border-sky-500 shadow-2xs"
                      : "text-muted-foreground font-bold border border-transparent"
                  )}
                >
                  除外する
                </button>
              </div>
            </div>
          </div>

          <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2">
            <span className="text-[11px] font-black text-foreground block">
              本出欠の回答期限（任意・2段階設定）
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <label className="text-[10.5px] font-black text-sky-800 dark:text-sky-300">
                    📌 中間回答期限（中間日）
                  </label>
                  {interimDeadlineDate && (
                    <button
                      type="button"
                      onClick={() => setInterimDeadlineDate("")}
                      className="text-[9.5px] font-black text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      クリア
                    </button>
                  )}
                </div>
                <input
                  type="date"
                  value={interimDeadlineDate}
                  max={deadlineDate || undefined}
                  onChange={(e) => setInterimDeadlineDate(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl border border-border bg-card text-[11px] font-bold"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <label className="text-[10.5px] font-black text-amber-800 dark:text-amber-300">
                    ⏰ 最終回答期限（最終日）
                  </label>
                  {deadlineDate && (
                    <button
                      type="button"
                      onClick={() => setDeadlineDate("")}
                      className="text-[9.5px] font-black text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      クリア
                    </button>
                  )}
                </div>
                <input
                  type="date"
                  value={deadlineDate}
                  min={interimDeadlineDate || undefined}
                  onChange={(e) => setDeadlineDate(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl border border-border bg-card text-[11px] font-bold"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 h-11 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
          >
            戻る
          </button>
          <button
            type="button"
            disabled={!selectedCand || isSaving}
            onClick={() => {
              if (!selectedCand) return;
              const normalizedVenueSiteUrl =
                normalizeVenueSiteInputUrl(venueSiteUrl);
              if (
                normalizedVenueSiteUrl &&
                !validateSafeHttpUrl(normalizedVenueSiteUrl, {
                  allowEmpty: false,
                }).ok
              ) {
                toast.error(
                  "食べログ・お店サイトのURLは https:// で始まる正しいWebアドレスを入力してください"
                );
                return;
              }
              if (
                interimDeadlineDate &&
                deadlineDate &&
                interimDeadlineDate > deadlineDate
              ) {
                toast.error(
                  "中間回答期限は、最終回答期限（最終日）と同じか前の日付を設定してください"
                );
                return;
              }
              void onFinalize({
                eventDate: selectedCand.dateStr,
                startTime,
                endTime,
                location: location.trim(),
                locationUrl: normalizeRawMapUrlInput(locationUrl),
                venueSiteUrl: normalizedVenueSiteUrl,
                interimDeadlineDate: interimDeadlineDate || null,
                deadlineDate: deadlineDate || null,
                includeStaff,
                includePlayers,
              });
            }}
            className="flex-1 h-11 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>この日に決定して本出欠を開始</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
