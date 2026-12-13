// filepath: src/app/liff/fees/page.tsx
"use client";

import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Copy,
  Download,
  HandCoins,
  Loader2,
  Pencil,
  Plus,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Undo2,
  X,
} from "lucide-react";
import { LiffHeader } from "@/components/liff/LiffHeader";
import { LiffPageHeader } from "@/components/liff/LiffPageHeader";
import { LiffDataLoadErrorCard } from "@/components/liff/LiffDataLoadErrorCard";
import {
  LiffSelect,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import { EmptyState } from "@/components/layout/EmptyState";
import {
  useLiff,
  useLiffPermissions,
  useScoreTeamDisplayName,
} from "@/components/liff/LiffProvider";
import {
  LIFF_CACHE_INVALIDATED_EVENT,
  fetchLiffJsonSWR,
  invalidateLiffApiCache,
  peekLiffApiCache,
} from "@/lib/liff/api-cache";
import { LIFF_WEBVIEW_RESUMED_EVENT } from "@/lib/liff/runtime-recovery";
import {
  buildLineMiniAppTargets,
  getCachedLineMiniAppConfig,
} from "@/lib/line-miniapp";

const LineTextShareModal = dynamic(
  () =>
    import("@/components/liff/LineTextShareModal").then(
      (m) => m.LineTextShareModal
    ),
  { ssr: false }
);
import {
  FEE_CATEGORY_SELECT_OPTIONS,
  FEE_PAYMENT_METHODS,
  buildDemoFeeLedgerBundle,
  buildFeeEventLineShareText,
  buildFeeLedgerCsvContent,
  computeFeeEventSummary,
  formatDueDateJaLabel,
  formatJstShortTimestamp,
  formatYen,
  getFeeCategoryMeta,
  getFeePaymentMethodMeta,
  hasFeePayPayDestinationConfigured,
  parseFeeTargetKey,
  sanitizeFeePayPayConfig,
  type FeeEventDetailItem,
  type FeePaymentMethod,
  type FeeRecordDetailItem,
  type FeeRecordStatus,
  type FeeTargetCandidate,
} from "@/lib/liff/fee-ledger-schema";
import { FeePayPayCard } from "@/components/liff/FeePayPayCard";
import type { UpsertFeeEventFormPayload } from "@/components/liff/FeeLedgerModals";
import { cn } from "@/lib/utils";

const CreateOrEditFeeEventModal = dynamic(
  () =>
    import("@/components/liff/FeeLedgerModals").then(
      (m) => m.CreateOrEditFeeEventModal
    ),
  { ssr: false }
);

const FeeRecordAdminEditModal = dynamic(
  () =>
    import("@/components/liff/FeeLedgerModals").then(
      (m) => m.FeeRecordAdminEditModal
    ),
  { ssr: false }
);

interface FeesApiResponse {
  success: boolean;
  isDemo?: boolean;
  error?: string;
  canManageFees?: boolean;
  myDisplayName?: string;
  candidates?: FeeTargetCandidate[];
  events?: FeeEventDetailItem[];
}

type LedgerRowFilter = "all" | "reported" | "unpaid" | "confirmed";

const CATEGORY_FILTER_OPTIONS: ReadonlyArray<LiffSelectOption> = [
  { value: "all", label: "すべてのカテゴリ" },
  ...FEE_CATEGORY_SELECT_OPTIONS,
];

function buildFeesEndpoint(teamId: string, userName: string): string {
  const qs = new URLSearchParams({ teamId });
  if (userName) qs.set("userName", userName);
  return `/api/liff/fees?${qs.toString()}`;
}

function getTodayIsoLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(now.getDate()).padStart(2, "0")}`;
}

function recomputeEventAfterRecordsChange(
  ev: FeeEventDetailItem,
  nextRecords: FeeRecordDetailItem[],
  todayKey: string
): FeeEventDetailItem {
  const statusRank: Record<FeeRecordStatus, number> = {
    reported: 0,
    unpaid: 1,
    confirmed: 2,
  };
  const sorted = [...nextRecords].sort((a, b) => {
    const rDiff = statusRank[a.status] - statusRank[b.status];
    if (rDiff !== 0) return rDiff;
    const aNum = a.uniformNumber ? Number(a.uniformNumber) : NaN;
    const bNum = b.uniformNumber ? Number(b.uniformNumber) : NaN;
    if (Number.isFinite(aNum) && Number.isFinite(bNum) && aNum !== bNum) {
      return aNum - bNum;
    }
    return a.targetName.localeCompare(b.targetName, "ja");
  });

  return {
    ...ev,
    records: sorted,
    myTargetRecords: sorted.filter((r) => r.isMyTarget),
    summary: computeFeeEventSummary(sorted, ev.status, ev.dueDate, todayKey),
  };
}

function LiffFeesContent() {
  const searchParams = useSearchParams();
  const focusEventId = searchParams.get("id") || "";
  const { currentTeam, profile, isDemo, liff } = useLiff();
  const {
    canEditSchedule,
    canManagePlayers,
    canManageOps,
    canManageTeam,
    canMutate,
    isDemoMode,
  } = useLiffPermissions();
  const { scoreTeamName } = useScoreTeamDisplayName("チーム");

  const callerName = useMemo(() => {
    if (profile?.displayName) return profile.displayName;
    if (typeof window !== "undefined") {
      return localStorage.getItem("iscore_user_name") || "";
    }
    return "";
  }, [profile?.displayName]);

  const effectiveTeamId = useMemo(() => {
    if (currentTeam?.id) return currentTeam.id;
    if (typeof window !== "undefined") {
      return localStorage.getItem("iscore_selectedTeamId") || "demo-team";
    }
    return "demo-team";
  }, [currentTeam?.id]);

  const initialCache = useMemo(() => {
    if (typeof window === "undefined") return null;
    return peekLiffApiCache<FeesApiResponse>(
      buildFeesEndpoint(effectiveTeamId, callerName)
    );
  }, [callerName, effectiveTeamId]);

  const [events, setEvents] = useState<FeeEventDetailItem[]>(
    () => initialCache?.events ?? []
  );
  const [candidates, setCandidates] = useState<FeeTargetCandidate[]>(
    () => initialCache?.candidates ?? []
  );
  const [myDisplayName, setMyDisplayName] = useState<string>(
    () => initialCache?.myDisplayName || callerName || "保護者"
  );
  const [serverCanManage, setServerCanManage] = useState<boolean>(
    () => Boolean(initialCache?.canManageFees)
  );
  const [isLoading, setIsLoading] = useState<boolean>(() => !initialCache);
  const [loadError, setLoadError] = useState<boolean>(false);

  const [eventTab, setEventTab] = useState<"open" | "pending_confirm" | "closed">(
    "open"
  );
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [showArchived, setShowArchived] = useState<boolean>(false);

  // 各集金イベントごとの台帳展開・行フィルター状態
  const [expandedEventIds, setExpandedEventIds] = useState<
    Record<string, boolean>
  >({});
  const [rowFilterByEvent, setRowFilterByEvent] = useState<
    Record<string, LedgerRowFilter>
  >({});

  // 保護者申告用の支払方法・メモ入力ステート（recordId 単位）
  const [draftMethodByRecord, setDraftMethodByRecord] = useState<
    Record<string, FeePaymentMethod>
  >({});
  const [draftNoteByRecord, setDraftNoteByRecord] = useState<
    Record<string, string>
  >({});

  const [busyRecordId, setBusyRecordId] = useState<string | null>(null);
  const [busyBatchEventId, setBusyBatchEventId] = useState<string | null>(null);
  const [directMethodByEvent, setDirectMethodByEvent] = useState<
    Record<string, FeePaymentMethod>
  >({});
  const [methodPickerRecordId, setMethodPickerRecordId] = useState<
    string | null
  >(null);

  const [isCreateOrEditOpen, setIsCreateOrEditOpen] = useState<boolean>(false);
  const [editingEvent, setEditingEvent] = useState<FeeEventDetailItem | null>(
    null
  );
  const [editingRecordTarget, setEditingRecordTarget] = useState<{
    eventId: string;
    eventTitle: string;
    record: FeeRecordDetailItem;
  } | null>(null);
  const [shareModalEvent, setShareModalEvent] =
    useState<FeeEventDetailItem | null>(null);
  const [shareMode, setShareMode] = useState<"announce" | "reminder">(
    "announce"
  );
  const [shareIncludeNames, setShareIncludeNames] = useState<boolean>(false);
  const [mounted, setMounted] = useState(false);

  const hasDataRef = useRef<boolean>(Boolean(initialCache));
  const prevTeamIdRef = useRef<string>(effectiveTeamId);
  const scrolledFocusIdRef = useRef<string>("");

  useEffect(() => {
    setMounted(true);
  }, []);

  const canManageFees =
    isDemo ||
    isDemoMode ||
    serverCanManage ||
    canManageTeam ||
    canManageOps ||
    canManagePlayers ||
    canEditSchedule;

  const canReport = isDemo || isDemoMode || canMutate || canManageFees;

  const recentPayPayConfig = useMemo(() => {
    for (const ev of events) {
      const cfg = sanitizeFeePayPayConfig(ev.paypayConfig);
      if (hasFeePayPayDestinationConfigured(cfg)) {
        return cfg;
      }
    }
    return null;
  }, [events]);

  const applyPayload = useCallback((data: FeesApiResponse) => {
    if (!data || data.success === false) {
      if (!hasDataRef.current) setLoadError(true);
      setIsLoading(false);
      return;
    }
    setLoadError(false);
    setEvents(Array.isArray(data.events) ? data.events : []);
    setCandidates(Array.isArray(data.candidates) ? data.candidates : []);
    if (data.myDisplayName) setMyDisplayName(data.myDisplayName);
    if (typeof data.canManageFees === "boolean") {
      setServerCanManage(data.canManageFees);
    }
    hasDataRef.current = true;
    setIsLoading(false);
  }, []);

  const loadFees = useCallback(
    async (forceRefresh = false) => {
      if (!effectiveTeamId) return;
      if (effectiveTeamId === "demo-team" || isDemo) {
        const demo = buildDemoFeeLedgerBundle(getTodayIsoLocal());
        setEvents((prev) =>
          prev.length > 0 && !forceRefresh ? prev : demo.events
        );
        setCandidates(demo.candidates);
        setMyDisplayName(demo.myDisplayName);
        setServerCanManage(true);
        hasDataRef.current = true;
        setLoadError(false);
        setIsLoading(false);
        return;
      }

      const endpoint = buildFeesEndpoint(effectiveTeamId, callerName);
      const cached = !forceRefresh
        ? peekLiffApiCache<FeesApiResponse>(endpoint)
        : null;
      if (cached && cached.success !== false) {
        applyPayload(cached);
      } else if (!hasDataRef.current) {
        setIsLoading(true);
      }

      try {
        const fresh = await fetchLiffJsonSWR<FeesApiResponse>(endpoint, {
          forceRefresh,
          onRevalidate: (revalidated) => applyPayload(revalidated),
        });
        applyPayload(fresh);
      } catch (err) {
        console.error("[LiffFeesPage] load error:", err);
        if (!hasDataRef.current) {
          setLoadError(true);
        }
        setIsLoading(false);
      }
    },
    [applyPayload, callerName, effectiveTeamId, isDemo]
  );

  useEffect(() => {
    if (prevTeamIdRef.current !== effectiveTeamId) {
      prevTeamIdRef.current = effectiveTeamId;
      const nextCached = peekLiffApiCache<FeesApiResponse>(
        buildFeesEndpoint(effectiveTeamId, callerName)
      );
      if (!nextCached) {
        setEvents([]);
        setCandidates([]);
        hasDataRef.current = false;
        setLoadError(false);
      }
    }
    void loadFees(false);
  }, [callerName, effectiveTeamId, loadFees]);

  useEffect(() => {
    const onRefresh = () => {
      if (effectiveTeamId !== "demo-team" && !isDemo) {
        void loadFees(true);
      }
    };
    window.addEventListener(LIFF_CACHE_INVALIDATED_EVENT, onRefresh);
    window.addEventListener(LIFF_WEBVIEW_RESUMED_EVENT, onRefresh);
    window.addEventListener("online", onRefresh);
    return () => {
      window.removeEventListener(LIFF_CACHE_INVALIDATED_EVENT, onRefresh);
      window.removeEventListener(LIFF_WEBVIEW_RESUMED_EVENT, onRefresh);
      window.removeEventListener("online", onRefresh);
    };
  }, [effectiveTeamId, isDemo, loadFees]);

  useEffect(() => {
    if (!focusEventId || events.length === 0) return;
    if (scrolledFocusIdRef.current === focusEventId) return;
    const el = document.getElementById(`fee-card-${focusEventId}`);
    if (el) {
      scrolledFocusIdRef.current = focusEventId;
      setExpandedEventIds((prev) => ({ ...prev, [focusEventId]: true }));
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }, [events, focusEventId]);

  const openEventsCount = useMemo(
    () => events.filter((e) => e.status === "open").length,
    [events]
  );

  const pendingConfirmEventsCount = useMemo(
    () =>
      events.filter(
        (e) => e.status !== "archived" && e.summary.reportedCount > 0
      ).length,
    [events]
  );

  const closedEventsCount = useMemo(
    () => events.filter((e) => e.status === "closed").length,
    [events]
  );

  const archivedEventsCount = useMemo(
    () => events.filter((e) => e.status === "archived").length,
    [events]
  );

  const totalPendingConfirmRecords = useMemo(
    () =>
      events
        .filter((e) => e.status === "open")
        .reduce((acc, e) => acc + e.summary.reportedCount, 0),
    [events]
  );

  const myUnpaidRecordsCount = useMemo(
    () =>
      events
        .filter((e) => e.status === "open")
        .reduce(
          (acc, e) =>
            acc + e.myTargetRecords.filter((r) => r.status === "unpaid").length,
          0
        ),
    [events]
  );

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (ev.status === "archived") {
        if (!(eventTab === "closed" && showArchived)) return false;
      } else {
        if (eventTab === "open" && ev.status !== "open") return false;
        if (eventTab === "pending_confirm" && ev.summary.reportedCount === 0) {
          return false;
        }
        if (eventTab === "closed" && ev.status !== "closed") return false;
      }
      if (categoryFilter !== "all" && ev.category !== categoryFilter) {
        return false;
      }
      return true;
    });
  }, [categoryFilter, eventTab, events, showArchived]);

  // 1タップ 保護者・本人の「支払済」申告（または取消）
  const handleParentReport = async (params: {
    event: FeeEventDetailItem;
    record: FeeRecordDetailItem;
    cancel?: boolean;
  }) => {
    const { event, record, cancel = false } = params;
    if (!canReport || busyRecordId === record.id || event.status !== "open") {
      return;
    }

    const chosenMethod =
      draftMethodByRecord[record.id] ||
      record.paymentMethod ||
      event.allowedMethods[0] ||
      "cash";
    const chosenNote = (draftNoteByRecord[record.id] ?? record.payerNote ?? "").trim();
    const methodMeta = getFeePaymentMethodMeta(chosenMethod);
    const nowSec = Math.floor(Date.now() / 1000);
    const nowLabel = formatJstShortTimestamp(nowSec);
    const todayKey = getTodayIsoLocal();

    const prevSnapshot = events;
    setEvents((curr) =>
      curr.map((ev) => {
        if (ev.id !== event.id) return ev;
        const nextRecs = ev.records.map((r) =>
          r.id === record.id
            ? cancel
              ? {
                  ...r,
                  status: "unpaid" as const,
                  paymentMethod: null,
                  paymentMethodLabel: "",
                  paymentMethodIcon: "",
                  payerNote: "",
                  reportedAtSec: 0,
                  reportedAtLabel: "",
                  reportedByName: null,
                }
              : {
                  ...r,
                  status: "reported" as const,
                  paymentMethod: chosenMethod,
                  paymentMethodLabel: methodMeta.shortLabel,
                  paymentMethodIcon: methodMeta.icon,
                  payerNote: chosenNote,
                  reportedAtSec: nowSec,
                  reportedAtLabel: nowLabel,
                  reportedByName: myDisplayName || callerName || "保護者",
                }
            : r
        );
        return recomputeEventAfterRecordsChange(ev, nextRecs, todayKey);
      })
    );

    if (effectiveTeamId === "demo-team" || isDemo) {
      toast.success(
        cancel
          ? "支払申告を取り消しました"
          : `「支払済（${methodMeta.shortLabel}）」を申告しました！`
      );
      return;
    }

    setBusyRecordId(record.id);
    try {
      const res = await fetch(
        `/api/liff/fees/${encodeURIComponent(event.id)}/report`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: effectiveTeamId,
            recordId: record.id,
            cancel,
            paymentMethod: chosenMethod,
            payerNote: chosenNote,
            userName: callerName || myDisplayName,
          }),
        }
      );
      const data = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "支払申告の保存に失敗しました");
      }
      invalidateLiffApiCache();
      toast.success(
        cancel
          ? "支払申告を取り消しました"
          : `「支払済（${methodMeta.shortLabel}）」を申告しました！`
      );
      void loadFees(true);
    } catch (err) {
      setEvents(prevSnapshot);
      toast.error(
        err instanceof Error ? err.message : "支払申告の保存に失敗しました"
      );
    } finally {
      setBusyRecordId(null);
    }
  };

  // 1タップ 管理者・会計担当の「受領確認」（個別消込・直接受領・差戻し）
  const handleAdminConfirmRecord = async (params: {
    eventId: string;
    recordId: string;
    nextStatus: FeeRecordStatus;
    paymentMethod?: FeePaymentMethod;
    amount?: number;
    adminNote?: string;
  }) => {
    if (!canManageFees) return;
    const { eventId, recordId, nextStatus, paymentMethod, amount, adminNote } =
      params;

    const nowSec = Math.floor(Date.now() / 1000);
    const nowLabel = formatJstShortTimestamp(nowSec);
    const todayKey = getTodayIsoLocal();
    const prevSnapshot = events;

    const currentEv = events.find((e) => e.id === eventId);
    const currentRec = currentEv?.records.find((r) => r.id === recordId);
    const wasAlreadyConfirmed = currentRec?.status === "confirmed";
    const resolvedMethod =
      nextStatus === "unpaid"
        ? null
        : paymentMethod || currentRec?.paymentMethod || "cash";
    const resolvedMethodLabel = resolvedMethod
      ? getFeePaymentMethodMeta(resolvedMethod).shortLabel
      : "";

    setMethodPickerRecordId(null);

    setEvents((curr) =>
      curr.map((ev) => {
        if (ev.id !== eventId) return ev;
        const nextRecs = ev.records.map((r) => {
          if (r.id !== recordId) return r;
          const keepConfirmedMeta =
            nextStatus === "confirmed" && r.status === "confirmed";
          const effMethod = paymentMethod || r.paymentMethod || "cash";
          const mMeta = getFeePaymentMethodMeta(effMethod);
          return {
            ...r,
            amount: amount !== undefined ? amount : r.amount,
            adminNote: adminNote !== undefined ? adminNote : r.adminNote,
            status: nextStatus,
            paymentMethod: nextStatus === "unpaid" ? null : effMethod,
            paymentMethodLabel: nextStatus === "unpaid" ? "" : mMeta.shortLabel,
            paymentMethodIcon: nextStatus === "unpaid" ? "" : mMeta.icon,
            reportedAtSec:
              nextStatus === "unpaid"
                ? 0
                : nextStatus === "reported"
                ? r.reportedAtSec || nowSec
                : r.reportedAtSec,
            reportedAtLabel:
              nextStatus === "unpaid"
                ? ""
                : nextStatus === "reported"
                ? r.reportedAtLabel || nowLabel
                : r.reportedAtLabel,
            confirmedAtSec:
              nextStatus === "confirmed"
                ? keepConfirmedMeta
                  ? r.confirmedAtSec || nowSec
                  : nowSec
                : 0,
            confirmedAtLabel:
              nextStatus === "confirmed"
                ? keepConfirmedMeta
                  ? r.confirmedAtLabel || nowLabel
                  : nowLabel
                : "",
            confirmedByName:
              nextStatus === "confirmed"
                ? keepConfirmedMeta
                  ? r.confirmedByName ||
                    myDisplayName ||
                    callerName ||
                    "会計担当"
                  : myDisplayName || callerName || "会計担当"
                : null,
          };
        });
        return recomputeEventAfterRecordsChange(ev, nextRecs, todayKey);
      })
    );

    const successToastText =
      nextStatus === "confirmed"
        ? wasAlreadyConfirmed && resolvedMethodLabel
          ? `集金手段を「${resolvedMethodLabel}」に更新しました`
          : resolvedMethodLabel
          ? `受領確認（${resolvedMethodLabel}）を記録しました！`
          : "受領確認を記録しました！"
        : "明細ステータスを更新しました";

    if (effectiveTeamId === "demo-team" || isDemo) {
      toast.success(successToastText);
      return;
    }

    setBusyRecordId(recordId);
    try {
      const res = await fetch(
        `/api/liff/fees/${encodeURIComponent(eventId)}/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: effectiveTeamId,
            recordId,
            nextStatus,
            paymentMethod,
            amount,
            adminNote,
            userName: callerName || myDisplayName,
          }),
        }
      );
      const data = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "受領確認の保存に失敗しました");
      }
      invalidateLiffApiCache();
      toast.success(successToastText);
      void loadFees(true);
    } catch (err) {
      setEvents(prevSnapshot);
      toast.error(
        err instanceof Error ? err.message : "受領確認の保存に失敗しました"
      );
    } finally {
      setBusyRecordId(null);
    }
  };

  // 1タップ 申告済レコード一括受領確認
  const handleBatchConfirmReported = async (event: FeeEventDetailItem) => {
    if (!canManageFees || event.summary.reportedCount === 0) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const nowLabel = formatJstShortTimestamp(nowSec);
    const todayKey = getTodayIsoLocal();
    const count = event.summary.reportedCount;

    const prevSnapshot = events;
    setEvents((curr) =>
      curr.map((ev) => {
        if (ev.id !== event.id) return ev;
        const nextRecs = ev.records.map((r) => {
          if (r.status !== "reported") return r;
          const effMethod = r.paymentMethod || "cash";
          const mMeta = getFeePaymentMethodMeta(effMethod);
          return {
            ...r,
            status: "confirmed" as const,
            paymentMethod: effMethod,
            paymentMethodLabel: r.paymentMethodLabel || mMeta.shortLabel,
            paymentMethodIcon: r.paymentMethodIcon || mMeta.icon,
            confirmedAtSec: nowSec,
            confirmedAtLabel: nowLabel,
            confirmedByName: myDisplayName || callerName || "会計担当",
          };
        });
        return recomputeEventAfterRecordsChange(ev, nextRecs, todayKey);
      })
    );

    if (effectiveTeamId === "demo-team" || isDemo) {
      toast.success(`申告済 ${count}件を一括で受領確認しました！`);
      return;
    }

    setBusyBatchEventId(event.id);
    try {
      const res = await fetch(
        `/api/liff/fees/${encodeURIComponent(event.id)}/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: effectiveTeamId,
            confirmAllReported: true,
            userName: callerName || myDisplayName,
          }),
        }
      );
      const data = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "一括受領確認に失敗しました");
      }
      invalidateLiffApiCache();
      toast.success(`申告済 ${count}件を一括で受領確認しました！`);
      void loadFees(true);
    } catch (err) {
      setEvents(prevSnapshot);
      toast.error(
        err instanceof Error ? err.message : "一括受領確認に失敗しました"
      );
    } finally {
      setBusyBatchEventId(null);
    }
  };

  // 集金イベント新規作成・編集
  const handleUpsertFeeEvent = async (payload: UpsertFeeEventFormPayload) => {
    const todayKey = getTodayIsoLocal();

    if (effectiveTeamId === "demo-team" || isDemo) {
      const catMeta = getFeeCategoryMeta(payload.category);
      const candMap = new Map(candidates.map((c) => [c.targetKey, c]));

      if (editingEvent) {
        const existingRecByKey = new Map(
          editingEvent.records.map((r) => [r.targetKey, r])
        );
        const nextRecs: FeeRecordDetailItem[] = payload.targets.map((t, idx) => {
          const ex = existingRecByKey.get(t.targetKey);
          if (ex) {
            return {
              ...ex,
              amount: ex.status === "confirmed" ? ex.amount : t.amount,
            };
          }
          const cand = candMap.get(t.targetKey);
          const parsed = parseFeeTargetKey(t.targetKey);
          return {
            id: `demo-fr-${Date.now()}-${idx}`,
            feeEventId: editingEvent.id,
            targetKey: t.targetKey,
            targetType: parsed?.targetType || "player",
            targetId: parsed?.targetId || t.targetKey,
            targetName: cand?.name || "メンバー",
            uniformNumber: cand?.uniformNumber || null,
            parentNames: cand?.parentNames || [],
            amount: t.amount,
            status: "unpaid",
            paymentMethod: null,
            paymentMethodLabel: "",
            paymentMethodIcon: "",
            payerNote: "",
            reportedAtSec: 0,
            reportedAtLabel: "",
            reportedByName: null,
            confirmedAtSec: 0,
            confirmedAtLabel: "",
            confirmedByName: null,
            adminNote: "",
            isMyTarget: Boolean(cand?.isMyTarget),
          };
        });

        setEvents((curr) =>
          curr.map((ev) =>
            ev.id === editingEvent.id
              ? recomputeEventAfterRecordsChange(
                  {
                    ...ev,
                    title: payload.title,
                    category: payload.category,
                    categoryLabel: catMeta.label,
                    categoryShortLabel: catMeta.shortLabel,
                    categoryIcon: catMeta.icon,
                    defaultAmount: payload.defaultAmount,
                    dueDate: payload.dueDate,
                    dueDateLabel: formatDueDateJaLabel(payload.dueDate),
                    allowedMethods: payload.allowedMethods,
                    paymentGuide: payload.paymentGuide,
                    paypayConfig: sanitizeFeePayPayConfig(payload.paypayConfig),
                    status: payload.status,
                  },
                  nextRecs,
                  todayKey
                )
              : ev
          )
        );
        toast.success("集金イベントを更新しました（体験デモ）");
      } else {
        const newEventId = `demo-fee-${Date.now()}`;
        const recs: FeeRecordDetailItem[] = payload.targets.map((t, idx) => {
          const cand = candMap.get(t.targetKey);
          const parsed = parseFeeTargetKey(t.targetKey);
          return {
            id: `demo-fr-${Date.now()}-${idx}`,
            feeEventId: newEventId,
            targetKey: t.targetKey,
            targetType: parsed?.targetType || "player",
            targetId: parsed?.targetId || t.targetKey,
            targetName: cand?.name || "メンバー",
            uniformNumber: cand?.uniformNumber || null,
            parentNames: cand?.parentNames || [],
            amount: t.amount,
            status: "unpaid",
            paymentMethod: null,
            paymentMethodLabel: "",
            paymentMethodIcon: "",
            payerNote: "",
            reportedAtSec: 0,
            reportedAtLabel: "",
            reportedByName: null,
            confirmedAtSec: 0,
            confirmedAtLabel: "",
            confirmedByName: null,
            adminNote: "",
            isMyTarget: Boolean(cand?.isMyTarget),
          };
        });
        const newEv: FeeEventDetailItem = recomputeEventAfterRecordsChange(
          {
            id: newEventId,
            teamId: "demo-team",
            title: payload.title,
            category: payload.category,
            categoryLabel: catMeta.label,
            categoryShortLabel: catMeta.shortLabel,
            categoryIcon: catMeta.icon,
            defaultAmount: payload.defaultAmount,
            dueDate: payload.dueDate,
            dueDateLabel: formatDueDateJaLabel(payload.dueDate),
            allowedMethods: payload.allowedMethods,
            paymentGuide: payload.paymentGuide,
            paypayConfig: sanitizeFeePayPayConfig(payload.paypayConfig),
            status: payload.status,
            createdByUserId: "demo-user",
            createdByName: myDisplayName || "会計担当",
            createdAtSec: Math.floor(Date.now() / 1000),
            records: recs,
            myTargetRecords: [],
            summary: computeFeeEventSummary(
              recs,
              payload.status,
              payload.dueDate,
              todayKey
            ),
          },
          recs,
          todayKey
        );
        setEvents((curr) => [newEv, ...curr]);
        toast.success("集金イベントを作成しました！（体験デモ）");
      }

      setIsCreateOrEditOpen(false);
      setEditingEvent(null);
      return;
    }

    const url = editingEvent
      ? `/api/liff/fees/${encodeURIComponent(editingEvent.id)}`
      : "/api/liff/fees";
    const method = editingEvent ? "PUT" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        teamId: effectiveTeamId,
        ...payload,
        authorName: callerName || myDisplayName,
      }),
    });
    const data = (await res.json()) as { success: boolean; error?: string };
    if (!res.ok || !data.success) {
      throw new Error(data.error || "集金イベントの保存に失敗しました");
    }

    invalidateLiffApiCache();
    setIsCreateOrEditOpen(false);
    setEditingEvent(null);
    toast.success(
      editingEvent ? "集金イベントを更新しました" : "集金イベントを作成しました！"
    );
    await loadFees(true);
  };

  // 集金イベント削除
  const handleDeleteFeeEvent = async (feeEventId: string) => {
    if (effectiveTeamId === "demo-team" || isDemo) {
      setEvents((curr) => curr.filter((e) => e.id !== feeEventId));
      setIsCreateOrEditOpen(false);
      setEditingEvent(null);
      toast.success("集金イベントを削除しました（体験デモ）");
      return;
    }

    const res = await fetch(
      `/api/liff/fees/${encodeURIComponent(
        feeEventId
      )}?teamId=${encodeURIComponent(effectiveTeamId)}`,
      { method: "DELETE" }
    );
    const data = (await res.json()) as { success: boolean; error?: string };
    if (!res.ok || !data.success) {
      throw new Error(data.error || "削除に失敗しました");
    }
    invalidateLiffApiCache();
    setIsCreateOrEditOpen(false);
    setEditingEvent(null);
    toast.success("集金イベントを削除しました");
    await loadFees(true);
  };

  // CSV出力
  const handleDownloadCsv = (event: FeeEventDetailItem) => {
    try {
      const csv = buildFeeLedgerCsvContent(event);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeTitle = event.title
        .replace(/[\\/:*?"<>|\s]+/g, "_")
        .slice(0, 40);
      a.href = blobUrl;
      a.download = `集金台帳_${safeTitle || "data"}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      toast.success("CSVファイルを出力しました");
    } catch {
      toast.error("CSV出力に失敗しました");
    }
  };

  const shareModalPresets = useMemo(() => {
    if (!shareModalEvent) return [];
    const targets = buildLineMiniAppTargets({
      config: getCachedLineMiniAppConfig(),
      subPath: "/fees",
    });
    return [
      {
        id: "announce",
        label: "💴 集金のご案内",
        text: buildFeeEventLineShareText(shareModalEvent, {
          mode: "announce",
          includeUnpaidNames: false,
          teamName: scoreTeamName,
          appUrl: targets.qrTargetUrl,
        }),
      },
      {
        id: "reminder",
        label: "🔔 未申告リマインド",
        text: buildFeeEventLineShareText(shareModalEvent, {
          mode: "reminder",
          includeUnpaidNames: shareIncludeNames,
          teamName: scoreTeamName,
          appUrl: targets.qrTargetUrl,
        }),
      },
    ];
  }, [scoreTeamName, shareIncludeNames, shareModalEvent]);

  return (
    <div className="flex flex-col flex-1">
      <LiffHeader
        shareData={{
          title: `${scoreTeamName} 集金・会費台帳`,
          text: "部費・遠征費・合宿費・用品代の支払申告・受領確認台帳",
        }}
      />

      <div className="p-4 space-y-4">
        <LiffPageHeader
          title="集金・会費台帳"
          subtitle="決済手数料0円｜1タップ支払申告 ＆ 受領確認台帳"
          icon={<Coins className="w-5 h-5 text-teal-600" />}
          shareData={{
            title: `${scoreTeamName} 集金・会費台帳`,
            text: "部費・遠征費・用品代の支払申告はこちらから行えます",
          }}
          rightElement={
            canManageFees ? (
              <button
                type="button"
                onClick={() => {
                  setEditingEvent(null);
                  setIsCreateOrEditOpen(true);
                }}
                className="h-9 px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 active:scale-95 text-white text-xs font-black flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>集金作成</span>
              </button>
            ) : undefined
          }
        />

        {/* 上部ステータス概要バナー（手数料ゼロ明記 ＋ 本人/会計向けバッジ） */}
        <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
          <div className="px-3.5 py-2 bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <ShieldCheck className="w-4 h-4 text-teal-400 shrink-0" />
              <span className="text-xs font-black text-white truncate">
                アプリ内決済なし・手数料0円の集金消込台帳
              </span>
            </div>
            {canManageFees && totalPendingConfirmRecords > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-black shrink-0">
                確認待ち {totalPendingConfirmRecords}件
              </span>
            )}
          </div>

          <div className="p-3 bg-card space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-xl border border-border bg-muted/35">
                <span className="text-[10px] font-bold text-muted-foreground block">
                  ご家庭・ご本人の未申告
                </span>
                <span
                  className={cn(
                    "text-sm font-black mt-0.5 block tabular-nums",
                    myUnpaidRecordsCount > 0
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-emerald-700 dark:text-emerald-400"
                  )}
                >
                  {myUnpaidRecordsCount > 0
                    ? `未申告 ${myUnpaidRecordsCount}件`
                    : "未申告なし ✓"}
                </span>
              </div>

              <div className="p-2.5 rounded-xl border border-border bg-muted/35">
                <span className="text-[10px] font-bold text-muted-foreground block">
                  進行中の集金項目
                </span>
                <span className="text-sm font-black text-foreground mt-0.5 block tabular-nums">
                  {openEventsCount}件
                  {totalPendingConfirmRecords > 0
                    ? `（確認待ち ${totalPendingConfirmRecords}名）`
                    : ""}
                </span>
              </div>
            </div>

            {/* フィルタータブ ＆ カテゴリ */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-muted border border-border">
              <button
                type="button"
                onClick={() => setEventTab("open")}
                className={cn(
                  "py-1.5 px-2 rounded-lg text-[11px] font-black transition-colors cursor-pointer",
                  eventTab === "open"
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                集金中 ({openEventsCount})
              </button>
              <button
                type="button"
                onClick={() => setEventTab("pending_confirm")}
                className={cn(
                  "py-1.5 px-2 rounded-lg text-[11px] font-black transition-colors cursor-pointer",
                  eventTab === "pending_confirm"
                    ? "bg-card text-amber-700 dark:text-amber-300 shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                🔔 確認待ち ({pendingConfirmEventsCount})
              </button>
              <button
                type="button"
                onClick={() => setEventTab("closed")}
                className={cn(
                  "py-1.5 px-2 rounded-lg text-[11px] font-black transition-colors cursor-pointer",
                  eventTab === "closed"
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                完了・過去 ({closedEventsCount})
              </button>
            </div>

            <LiffSelect
              value={categoryFilter}
              onChange={(val) => setCategoryFilter(val)}
              options={CATEGORY_FILTER_OPTIONS}
              title="集金カテゴリで絞り込み"
              accent="teal"
              size="sm"
              className="w-full sm:w-auto"
            />
          </div>

          {eventTab === "closed" && (
            <div className="flex items-center justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowArchived((prev) => !prev)}
                className={cn(
                  "px-2.5 py-1 rounded-lg border text-[11px] font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer",
                  showArchived
                    ? "bg-[#0f172a] border-[#0f172a] text-amber-300 dark:bg-teal-600 dark:border-teal-600 dark:text-white"
                    : "bg-muted/50 border-border text-muted-foreground hover:text-foreground"
                )}
              >
                <span>📦 アーカイブ済みを表示</span>
                {archivedEventsCount > 0 && (
                  <span className="tabular-nums">({archivedEventsCount})</span>
                )}
              </button>
            </div>
          )}
        </section>

        {/* メインリスト */}
        {loadError && events.length === 0 ? (
          <LiffDataLoadErrorCard
            title="集金チェック台帳の読み込みに失敗しました"
            onRetry={() => void loadFees(true)}
          />
        ) : isLoading && events.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-10 flex flex-col items-center justify-center gap-2 shadow-xs">
            <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
            <p className="text-xs font-bold text-muted-foreground">
              集金台帳を読み込んでいます...
            </p>
          </div>
        ) : filteredEvents.length === 0 ? (
          <EmptyState
            icon={Coins}
            title={
              events.length === 0
                ? "集金イベントはまだありません"
                : "該当する集金イベントがありません"
            }
            description={
              events.length === 0
                ? "部費・遠征費・合宿費・用品代の集金チェック台帳を作成できます"
                : "タブまたはカテゴリ条件を切り替えてください"
            }
            action={
              events.length === 0 && canManageFees ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingEvent(null);
                    setIsCreateOrEditOpen(true);
                  }}
                  className="h-10 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>最初の集金台帳を作成する</span>
                </button>
              ) : events.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setEventTab("open");
                    setCategoryFilter("all");
                    setShowArchived(false);
                  }}
                  className="h-9 px-4 rounded-xl border border-border bg-muted/60 hover:bg-muted text-xs font-black text-foreground cursor-pointer"
                >
                  絞り込みをリセット
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-4">
            {filteredEvents.map((event) => {
              const catMeta = getFeeCategoryMeta(event.category);
              const isLedgerExpanded =
                expandedEventIds[event.id] ??
                (canManageFees || event.myTargetRecords.length === 0);
              const activeRowFilter = rowFilterByEvent[event.id] || "all";
              const visibleRecords = event.records.filter((r) =>
                activeRowFilter === "all" ? true : r.status === activeRowFilter
              );
              const isBatchBusy = busyBatchEventId === event.id;
              const directMethod: FeePaymentMethod =
                directMethodByEvent[event.id] ||
                event.allowedMethods[0] ||
                "cash";
              const directMethodMeta = getFeePaymentMethodMeta(directMethod);
              const orderedFeeMethods = [
                ...FEE_PAYMENT_METHODS.filter((m) =>
                  event.allowedMethods.includes(m.id)
                ),
                ...FEE_PAYMENT_METHODS.filter(
                  (m) => !event.allowedMethods.includes(m.id)
                ),
              ];
              const directSelectorMethods = FEE_PAYMENT_METHODS.filter(
                (m) => event.allowedMethods.includes(m.id) || m.id === "other"
              );

              return (
                <article
                  key={event.id}
                  id={`fee-card-${event.id}`}
                  className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden scroll-mt-16"
                >
                  {/* A-3 上帯ダークキャップ */}
                  <div
                    className={cn(
                      "px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] flex items-center justify-between gap-2",
                      event.summary.isOverdue
                        ? "border-rose-500"
                        : "border-teal-500"
                    )}
                  >
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-100 text-[10.5px] font-black shrink-0">
                        {catMeta.icon} {catMeta.shortLabel}
                      </span>
                      {event.allowedMethods.includes("paypay") &&
                        hasFeePayPayDestinationConfigured(
                          event.paypayConfig
                        ) && (
                          <span className="px-2 py-0.5 rounded-md bg-[#FF0033] text-white text-[10px] font-black shrink-0">
                            PayPay対応
                          </span>
                        )}
                      {event.status === "archived" ? (
                        <span className="px-2 py-0.5 rounded-full bg-slate-700 text-amber-200 text-[10px] font-black">
                          📦 アーカイブ済
                        </span>
                      ) : event.status === "closed" ? (
                        <span className="px-2 py-0.5 rounded-full bg-slate-700 text-slate-200 text-[10px] font-black">
                          完了・締切済
                        </span>
                      ) : event.summary.isOverdue ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          <span>期限超過</span>
                        </span>
                      ) : event.summary.reportedCount > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-black">
                          確認待ち {event.summary.reportedCount}名
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {event.dueDateLabel && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-800 text-amber-300 text-[10.5px] font-black tabular-nums">
                          期限 {event.dueDateLabel}
                        </span>
                      )}
                      {canManageFees && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEvent(event);
                            setIsCreateOrEditOpen(true);
                          }}
                          className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
                          aria-label="集金イベントを編集"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* カードボディ */}
                  <div className="p-4 space-y-3.5 bg-card">
                    {/* タイトル ＆ 基本金額 */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-base font-black text-foreground leading-snug">
                          {event.title}
                        </h3>
                        <p className="text-[11px] font-bold text-muted-foreground mt-0.5">
                          支払方法：
                          {event.allowedMethods
                            .map((m) => getFeePaymentMethodMeta(m).shortLabel)
                            .join("・")}
                        </p>
                      </div>

                      <div className="px-3 py-1.5 rounded-xl bg-teal-500/12 border border-teal-500/30 text-right shrink-0">
                        <span className="text-[9.5px] font-black text-teal-700 dark:text-teal-300 block leading-none">
                          基本金額
                        </span>
                        <span className="text-base font-black text-teal-800 dark:text-teal-200 tabular-nums leading-tight">
                          {formatYen(event.defaultAmount)}
                        </span>
                      </div>
                    </div>

                    {/* 案内メモ */}
                    {event.paymentGuide && (
                      <div className="p-2.5 rounded-xl border border-border bg-muted/35 text-xs font-medium text-foreground whitespace-pre-wrap leading-relaxed">
                        {event.paymentGuide}
                      </div>
                    )}

                    {/* 集金進捗バー（ソリッド2色バー：エメラルド＝受領済、アンバー＝申告済確認待ち） */}
                    <div className="rounded-xl border border-border bg-muted/25 p-3 space-y-2">
                      <div className="flex items-baseline justify-between gap-2 flex-wrap">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-[11px] font-black text-muted-foreground">
                            受領確認済
                          </span>
                          <span className="text-base font-black text-emerald-700 dark:text-emerald-400 tabular-nums">
                            {formatYen(event.summary.confirmedTotalYen)}
                          </span>
                          <span className="text-xs font-bold text-muted-foreground tabular-nums">
                            / {formatYen(event.summary.expectedTotalYen)}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 text-[10.5px] font-black tabular-nums">
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                            受領済 {event.summary.confirmedCount}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300">
                            確認待ち {event.summary.reportedCount}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                            未納 {event.summary.unpaidCount}
                          </span>
                        </div>
                      </div>

                      <div className="h-2.5 w-full rounded-full bg-muted border border-border overflow-hidden flex">
                        {event.summary.confirmedPct > 0 && (
                          <div
                            className="h-full bg-emerald-600 transition-all duration-300"
                            style={{ width: `${event.summary.confirmedPct}%` }}
                          />
                        )}
                        {event.summary.reportedPct > 0 && (
                          <div
                            className="h-full bg-amber-500 transition-all duration-300"
                            style={{ width: `${event.summary.reportedPct}%` }}
                          />
                        )}
                      </div>
                    </div>

                    {/* 📱 PayPay送金案内カード（設定時のみ表示） */}
                    <FeePayPayCard event={event} />

                    {/* 🏠 ご家庭・ご本人の1タップ「支払済」申告エリア */}
                    {event.myTargetRecords.length > 0 && (
                      <div className="rounded-xl border-2 border-teal-500/45 bg-teal-500/6 p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-teal-800 dark:text-teal-300 flex items-center gap-1.5">
                            <HandCoins className="w-4 h-4" />
                            <span>ご家庭・ご本人の支払申告</span>
                          </span>
                          <span className="text-[10px] font-bold text-muted-foreground">
                            1タップで会計担当へ通知
                          </span>
                        </div>

                        <div className="space-y-2.5">
                          {event.myTargetRecords.map((myRec) => {
                            const selectedMethod =
                              draftMethodByRecord[myRec.id] ||
                              myRec.paymentMethod ||
                              (event.allowedMethods.includes("paypay") &&
                              hasFeePayPayDestinationConfigured(
                                event.paypayConfig
                              )
                                ? "paypay"
                                : event.allowedMethods[0] || "cash");
                            const memoValue =
                              draftNoteByRecord[myRec.id] ??
                              myRec.payerNote ??
                              "";
                            const isBusy = busyRecordId === myRec.id;

                            return (
                              <div
                                key={myRec.id}
                                className="rounded-xl border border-border bg-card p-3 space-y-2.5 shadow-2xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {myRec.uniformNumber && (
                                      <span className="px-1.5 py-0.5 rounded bg-[#0f172a] text-white text-[10.5px] font-black tabular-nums shrink-0">
                                        #{myRec.uniformNumber}
                                      </span>
                                    )}
                                    <span className="text-sm font-black text-foreground truncate">
                                      {myRec.targetName}
                                    </span>
                                  </div>
                                  <span className="text-sm font-black text-foreground tabular-nums shrink-0">
                                    {formatYen(myRec.amount)}
                                  </span>
                                </div>

                                {myRec.status === "confirmed" ? (
                                  <div className="p-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/35 flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300 text-xs font-black">
                                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                                      <span>
                                        {myRec.paymentMethodLabel
                                          ? `受領確認済（${myRec.paymentMethodLabel}）`
                                          : "受領確認済"}
                                      </span>
                                    </div>
                                    {myRec.confirmedAtLabel && (
                                      <span className="text-[10px] font-bold text-muted-foreground tabular-nums">
                                        {myRec.confirmedAtLabel}{" "}
                                        {myRec.confirmedByName
                                          ? `・${myRec.confirmedByName}`
                                          : ""}
                                      </span>
                                    )}
                                  </div>
                                ) : myRec.status === "reported" ? (
                                  <div className="space-y-2">
                                    <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-between gap-2 flex-wrap">
                                      <div className="min-w-0">
                                        <span className="text-xs font-black text-amber-900 dark:text-amber-200 flex items-center gap-1">
                                          <Clock className="w-3.5 h-3.5 shrink-0" />
                                          <span>
                                            {myRec.paymentMethodLabel
                                              ? `支払申告済（${
                                                  myRec.paymentMethodIcon
                                                    ? `${myRec.paymentMethodIcon} `
                                                    : ""
                                                }${myRec.paymentMethodLabel}）— 会計確認待ち`
                                              : "支払申告済 — 会計確認待ち"}
                                          </span>
                                        </span>
                                        {myRec.payerNote && (
                                          <p className="text-[11px] font-bold text-muted-foreground mt-0.5">
                                            メモ：{myRec.payerNote}
                                          </p>
                                        )}
                                      </div>

                                      <div className="flex items-center gap-1.5 shrink-0">
                                        {canManageFees && (
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              void handleAdminConfirmRecord({
                                                eventId: event.id,
                                                recordId: myRec.id,
                                                nextStatus: "confirmed",
                                              })
                                            }
                                            className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                                          >
                                            <Check className="w-3.5 h-3.5" />
                                            <span>受領確認</span>
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          disabled={
                                            isBusy || event.status !== "open"
                                          }
                                          onClick={() =>
                                            void handleParentReport({
                                              event,
                                              record: myRec,
                                              cancel: true,
                                            })
                                          }
                                          className="h-8 px-2.5 rounded-lg border border-border bg-card hover:bg-muted text-[10.5px] font-bold text-muted-foreground inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                        >
                                          <Undo2 className="w-3 h-3" />
                                          <span>申告取消</span>
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-2">
                                    {/* 1タップ支払方法選択ピル */}
                                    <div className="flex flex-wrap gap-1.5">
                                      {FEE_PAYMENT_METHODS.filter(
                                        (m) =>
                                          event.allowedMethods.includes(m.id) ||
                                          m.id === "other"
                                      ).map((m) => {
                                        const active = selectedMethod === m.id;
                                        return (
                                          <button
                                            key={m.id}
                                            type="button"
                                            onClick={() =>
                                              setDraftMethodByRecord((prev) => ({
                                                ...prev,
                                                [myRec.id]: m.id,
                                              }))
                                            }
                                            className={cn(
                                              "px-2.5 py-1 rounded-lg border text-[11px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer",
                                              active
                                                ? m.id === "paypay"
                                                  ? "bg-[#FF0033] border-[#FF0033] text-white"
                                                  : "bg-[#0f172a] border-[#0f172a] text-white dark:bg-teal-600 dark:border-teal-600"
                                                : "bg-muted/50 border-border text-foreground hover:bg-muted"
                                            )}
                                          >
                                            <span>{m.icon}</span>
                                            <span>{m.shortLabel}</span>
                                          </button>
                                        );
                                      })}
                                    </div>

                                    <input
                                      type="text"
                                      value={memoValue}
                                      onChange={(e) =>
                                        setDraftNoteByRecord((prev) => ({
                                          ...prev,
                                          [myRec.id]: e.target.value,
                                        }))
                                      }
                                      maxLength={140}
                                      placeholder="ひとことメモ（任意：PayPay送金名義・土曜集金袋提出など）"
                                      className="w-full h-9 px-3 rounded-lg border border-border bg-background text-xs font-bold text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                                    />

                                    <button
                                      type="button"
                                      disabled={
                                        !canReport ||
                                        isBusy ||
                                        event.status !== "open"
                                      }
                                      onClick={() =>
                                        void handleParentReport({
                                          event,
                                          record: myRec,
                                          cancel: false,
                                        })
                                      }
                                      className="w-full h-10 rounded-xl bg-teal-600 hover:bg-teal-700 active:scale-[0.99] text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                                    >
                                      {isBusy ? (
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                      ) : (
                                        <Check className="w-4 h-4" />
                                      )}
                                      <span>
                                        支払済を申告する（
                                        {
                                          getFeePaymentMethodMeta(selectedMethod)
                                            .shortLabel
                                        }
                                        ）
                                      </span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* 📋 全対象メンバー 未納・受領管理台帳 */}
                    <div className="rounded-xl border border-border overflow-hidden bg-card">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedEventIds((prev) => ({
                            ...prev,
                            [event.id]: !isLedgerExpanded,
                          }))
                        }
                        className="w-full px-3.5 py-2.5 bg-muted/50 hover:bg-muted flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span className="text-xs font-black text-foreground">
                          対象メンバー受領台帳（{event.summary.targetCount}名）
                        </span>
                        <span className="text-[11px] font-black text-primary inline-flex items-center gap-1">
                          <span>{isLedgerExpanded ? "閉じる" : "一覧を開く"}</span>
                          {isLedgerExpanded ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </span>
                      </button>

                      {isLedgerExpanded && (
                        <div className="divide-y divide-border">
                          {/* 台帳内フィルター ＆ 一括受領確認ボタン */}
                          <div className="p-2.5 bg-card space-y-2">
                            <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-muted border border-border">
                              <button
                                type="button"
                                onClick={() =>
                                  setRowFilterByEvent((prev) => ({
                                    ...prev,
                                    [event.id]: "all",
                                  }))
                                }
                                className={cn(
                                  "py-1 px-1.5 rounded-lg text-[10.5px] font-black cursor-pointer",
                                  activeRowFilter === "all"
                                    ? "bg-card text-foreground shadow-2xs"
                                    : "text-muted-foreground"
                                )}
                              >
                                全員({event.summary.targetCount})
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setRowFilterByEvent((prev) => ({
                                    ...prev,
                                    [event.id]: "reported",
                                  }))
                                }
                                className={cn(
                                  "py-1 px-1.5 rounded-lg text-[10.5px] font-black cursor-pointer",
                                  activeRowFilter === "reported"
                                    ? "bg-card text-amber-700 dark:text-amber-300 shadow-2xs"
                                    : "text-muted-foreground"
                                )}
                              >
                                確認待({event.summary.reportedCount})
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setRowFilterByEvent((prev) => ({
                                    ...prev,
                                    [event.id]: "unpaid",
                                  }))
                                }
                                className={cn(
                                  "py-1 px-1.5 rounded-lg text-[10.5px] font-black cursor-pointer",
                                  activeRowFilter === "unpaid"
                                    ? "bg-card text-rose-600 dark:text-rose-400 shadow-2xs"
                                    : "text-muted-foreground"
                                )}
                              >
                                未納({event.summary.unpaidCount})
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setRowFilterByEvent((prev) => ({
                                    ...prev,
                                    [event.id]: "confirmed",
                                  }))
                                }
                                className={cn(
                                  "py-1 px-1.5 rounded-lg text-[10.5px] font-black cursor-pointer",
                                  activeRowFilter === "confirmed"
                                    ? "bg-card text-emerald-700 dark:text-emerald-400 shadow-2xs"
                                    : "text-muted-foreground"
                                )}
                              >
                                受領済({event.summary.confirmedCount})
                              </button>
                            </div>

                            {canManageFees && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                <span className="text-[10.5px] font-black text-muted-foreground">
                                  直接受領の手段:
                                </span>
                                {directSelectorMethods.map((m) => {
                                  const active = directMethod === m.id;
                                  return (
                                    <button
                                      key={m.id}
                                      type="button"
                                      onClick={() =>
                                        setDirectMethodByEvent((prev) => ({
                                          ...prev,
                                          [event.id]: m.id,
                                        }))
                                      }
                                      className={cn(
                                        "px-2.5 py-1 rounded-lg border text-[10.5px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer",
                                        active
                                          ? m.id === "paypay"
                                            ? "bg-[#FF0033] border-[#FF0033] text-white"
                                            : "bg-[#0f172a] border-[#0f172a] text-white dark:bg-teal-600 dark:border-teal-600"
                                          : "bg-card border-border text-foreground hover:bg-muted"
                                      )}
                                    >
                                      <span>{m.icon}</span>
                                      <span>{m.shortLabel}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {canManageFees && event.summary.reportedCount > 0 && (
                              <button
                                type="button"
                                disabled={isBatchBusy}
                                onClick={() =>
                                  void handleBatchConfirmReported(event)
                                }
                                className="w-full h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                              >
                                {isBatchBusy ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <CheckCheck className="w-4 h-4" />
                                )}
                                <span>
                                  支払申告済（{event.summary.reportedCount}
                                  件）を一括で受領確認する
                                </span>
                              </button>
                            )}
                          </div>

                          {visibleRecords.length === 0 ? (
                            <p className="p-5 text-center text-xs font-bold text-muted-foreground">
                              該当する明細はありません
                            </p>
                          ) : (
                            visibleRecords.map((rec) => {
                              const isRowBusy = busyRecordId === rec.id;
                              const isPickerOpen =
                                canManageFees && methodPickerRecordId === rec.id;

                              return (
                                <div
                                  key={rec.id}
                                  className={cn(
                                    "px-3.5 py-2.5 space-y-2",
                                    rec.status === "reported"
                                      ? "bg-amber-500/8"
                                      : ""
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        {rec.uniformNumber && (
                                          <span className="px-1.5 py-0.2 rounded bg-slate-800 text-white text-[10px] font-black tabular-nums">
                                            #{rec.uniformNumber}
                                          </span>
                                        )}
                                        <span className="text-xs font-black text-foreground truncate">
                                          {rec.targetName}
                                        </span>
                                        <span className="text-xs font-black text-muted-foreground tabular-nums">
                                          {formatYen(rec.amount)}
                                        </span>
                                        <span
                                          className={cn(
                                            "px-1.5 py-0.2 rounded-full text-[9.5px] font-black border",
                                            rec.status === "confirmed"
                                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35"
                                              : rec.status === "reported"
                                              ? "bg-amber-500 text-slate-950 border-amber-500"
                                              : "bg-muted text-muted-foreground border-border"
                                          )}
                                        >
                                          {rec.status === "confirmed"
                                            ? "受領済"
                                            : rec.status === "reported"
                                            ? "確認待ち"
                                            : "未納"}
                                        </span>
                                      </div>

                                      {((canManageFees &&
                                        rec.status !== "unpaid") ||
                                        rec.paymentMethodLabel ||
                                        rec.payerNote ||
                                        rec.adminNote ||
                                        rec.confirmedAtLabel) && (
                                        <div className="text-[10.5px] font-bold text-muted-foreground space-y-0.5 pt-0.5">
                                          {((canManageFees &&
                                            rec.status !== "unpaid") ||
                                            rec.paymentMethodLabel ||
                                            rec.payerNote) && (
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              {canManageFees &&
                                              rec.status !== "unpaid" ? (
                                                <button
                                                  type="button"
                                                  disabled={isRowBusy}
                                                  onClick={() =>
                                                    setMethodPickerRecordId(
                                                      (prev) =>
                                                        prev === rec.id
                                                          ? null
                                                          : rec.id
                                                    )
                                                  }
                                                  className={cn(
                                                    "px-1.5 py-0.5 rounded-md text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer transition-opacity disabled:opacity-50 shrink-0",
                                                    rec.paymentMethodLabel
                                                      ? rec.paymentMethod ===
                                                        "paypay"
                                                        ? "bg-[#FF0033] text-white hover:bg-[#E0002B]"
                                                        : "bg-muted text-foreground border border-border hover:bg-muted/80"
                                                      : "bg-muted/60 text-muted-foreground border border-dashed border-border hover:bg-muted"
                                                  )}
                                                  title="タップして集金手段を変更"
                                                >
                                                  <span>
                                                    {rec.paymentMethodLabel
                                                      ? `${rec.paymentMethodIcon} ${rec.paymentMethodLabel}`
                                                      : "+ 手段設定"}
                                                  </span>
                                                  <ChevronDown className="w-2.5 h-2.5" />
                                                </button>
                                              ) : (
                                                rec.paymentMethodLabel && (
                                                  <span className="shrink-0">
                                                    {rec.paymentMethodIcon}{" "}
                                                    {rec.paymentMethodLabel}
                                                  </span>
                                                )
                                              )}
                                              {(rec.payerNote ||
                                                (rec.reportedAtLabel &&
                                                  rec.status ===
                                                    "reported")) && (
                                                <span className="truncate">
                                                  {rec.payerNote || ""}
                                                  {rec.reportedAtLabel &&
                                                  rec.status === "reported"
                                                    ? `（${rec.reportedAtLabel}）`
                                                    : ""}
                                                </span>
                                              )}
                                            </div>
                                          )}
                                          {rec.status === "confirmed" &&
                                            rec.confirmedAtLabel && (
                                              <p className="text-[10px] text-emerald-700 dark:text-emerald-400 tabular-nums">
                                                ✓ {rec.confirmedAtLabel}{" "}
                                                {rec.confirmedByName
                                                  ? `${rec.confirmedByName}確認`
                                                  : "受領確認"}
                                              </p>
                                            )}
                                          {rec.adminNote && (
                                            <p className="text-[10px] text-foreground">
                                              会計メモ：{rec.adminNote}
                                            </p>
                                          )}
                                        </div>
                                      )}
                                    </div>

                                    {/* 右側：管理者・会計担当用 1タップ受領ボタン ＆ 詳細編集 */}
                                    {canManageFees && (
                                      <div className="flex items-center gap-1 shrink-0">
                                        {rec.status === "reported" && (
                                          <button
                                            type="button"
                                            disabled={isRowBusy}
                                            onClick={() =>
                                              void handleAdminConfirmRecord({
                                                eventId: event.id,
                                                recordId: rec.id,
                                                nextStatus: "confirmed",
                                                paymentMethod:
                                                  rec.paymentMethod ||
                                                  directMethod,
                                              })
                                            }
                                            className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black inline-flex items-center gap-1 shadow-2xs cursor-pointer disabled:opacity-50"
                                          >
                                            {isRowBusy ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                              <Check className="w-3.5 h-3.5" />
                                            )}
                                            <span>受領確認</span>
                                          </button>
                                        )}

                                        {rec.status === "unpaid" && (
                                          <div className="inline-flex items-center gap-1">
                                            <button
                                              type="button"
                                              disabled={isRowBusy}
                                              onClick={() =>
                                                void handleAdminConfirmRecord({
                                                  eventId: event.id,
                                                  recordId: rec.id,
                                                  nextStatus: "confirmed",
                                                  paymentMethod: directMethod,
                                                })
                                              }
                                              className={cn(
                                                "h-8 px-2.5 rounded-lg border text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors",
                                                directMethod === "paypay"
                                                  ? "border-[#FF0033]/40 bg-[#FF0033]/10 hover:bg-[#FF0033]/15 text-[#FF0033] dark:text-rose-300"
                                                  : "border-border bg-muted/60 hover:bg-muted text-foreground"
                                              )}
                                              title={`タップで「${directMethodMeta.shortLabel}」として受領済にする`}
                                            >
                                              <span>
                                                {directMethodMeta.icon}{" "}
                                                {directMethodMeta.shortLabel}
                                                受領
                                              </span>
                                            </button>
                                            <button
                                              type="button"
                                              disabled={isRowBusy}
                                              onClick={() =>
                                                setMethodPickerRecordId((prev) =>
                                                  prev === rec.id
                                                    ? null
                                                    : rec.id
                                                )
                                              }
                                              className="w-7 h-8 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer disabled:opacity-50"
                                              aria-label="別の集金手段を選んで受領"
                                              title="別の集金手段を選んで受領"
                                            >
                                              <ChevronDown className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        )}

                                        <button
                                          type="button"
                                          onClick={() =>
                                            setEditingRecordTarget({
                                              eventId: event.id,
                                              eventTitle: event.title,
                                              record: rec,
                                            })
                                          }
                                          className="w-8 h-8 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer"
                                          aria-label={`${rec.targetName}の明細設定`}
                                        >
                                          <SlidersHorizontal className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  {isPickerOpen && (
                                    <div className="rounded-xl border border-border bg-muted/35 p-2 flex flex-wrap items-center gap-1.5">
                                      <span className="text-[10px] font-black text-muted-foreground mr-0.5">
                                        {rec.status === "confirmed"
                                          ? "集金手段を変更:"
                                          : "手段を選んで受領確認:"}
                                      </span>
                                      {orderedFeeMethods.map((m) => {
                                        const isCurrent =
                                          rec.paymentMethod === m.id;
                                        return (
                                          <button
                                            key={m.id}
                                            type="button"
                                            disabled={isRowBusy}
                                            onClick={() =>
                                              void handleAdminConfirmRecord({
                                                eventId: event.id,
                                                recordId: rec.id,
                                                nextStatus: "confirmed",
                                                paymentMethod: m.id,
                                              })
                                            }
                                            className={cn(
                                              "px-2 py-1 rounded-lg border text-[10px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50",
                                              isCurrent
                                                ? m.id === "paypay"
                                                  ? "bg-[#FF0033] text-white border-[#FF0033]"
                                                  : "bg-[#0f172a] text-white border-[#0f172a] dark:bg-teal-600 dark:border-teal-600"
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
                                        onClick={() =>
                                          setMethodPickerRecordId(null)
                                        }
                                        className="ml-auto px-2 py-1 rounded-md text-[10px] font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                                      >
                                        閉じる
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>

                    {/* 下部アクションバー（CSV出力 ＆ LINE案内/リマインド共有） */}
                    <div className="pt-1 flex items-center justify-end gap-2 flex-wrap">
                      {canManageFees && (
                        <button
                          type="button"
                          onClick={() => handleDownloadCsv(event)}
                          className="h-8 px-3 rounded-lg border border-border bg-muted/50 hover:bg-muted text-[11px] font-black text-foreground inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>CSV台帳</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setShareModalEvent(event);
                          setShareMode(
                            event.summary.unpaidCount > 0 &&
                              event.summary.confirmedCount > 0
                              ? "reminder"
                              : "announce"
                          );
                          setShareIncludeNames(false);
                        }}
                        className="h-8 px-3 rounded-lg bg-[#06C755] hover:bg-[#05b34c] text-white text-[11px] font-black inline-flex items-center gap-1 shadow-2xs cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>LINEで案内・連絡</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* ボトムナビ干渉防止スペーサー */}
        <div
          className="h-8 w-full shrink-0 pointer-events-none select-none"
          aria-hidden="true"
        />
      </div>

      {/* 集金イベント 作成・編集モーダル */}
      {isCreateOrEditOpen && (
        <CreateOrEditFeeEventModal
          isOpen={isCreateOrEditOpen}
          teamId={effectiveTeamId}
          editingEvent={editingEvent}
          candidates={candidates}
          recentPayPayConfig={recentPayPayConfig}
          onClose={() => {
            setIsCreateOrEditOpen(false);
            setEditingEvent(null);
          }}
          onSubmit={handleUpsertFeeEvent}
          onDelete={handleDeleteFeeEvent}
        />
      )}

      {/* 個別明細 管理モーダル */}
      {editingRecordTarget && (
        <FeeRecordAdminEditModal
          eventTitle={editingRecordTarget.eventTitle}
          record={editingRecordTarget.record}
          onClose={() => setEditingRecordTarget(null)}
          onSave={async (p) => {
            await handleAdminConfirmRecord({
              eventId: editingRecordTarget.eventId,
              recordId: p.recordId,
              nextStatus: p.nextStatus,
              paymentMethod: p.paymentMethod,
              amount: p.amount,
              adminNote: p.adminNote,
            });
          }}
        />
      )}

      {/* LINE案内・リマインド文面作成・自由編集・コピー・転送モーダル */}
      {shareModalEvent && (
        <LineTextShareModal
          isOpen={Boolean(shareModalEvent)}
          onClose={() => setShareModalEvent(null)}
          title="集金案内・リマインド文の作成・共有"
          subtitle={shareModalEvent.title}
          accent="teal"
          contextKey={`fee:${shareModalEvent.id}`}
          initialText={shareModalPresets[0]?.text || ""}
          presets={shareModalPresets}
          activePresetId={shareMode}
          onSelectPreset={(id) =>
            setShareMode(id === "reminder" ? "reminder" : "announce")
          }
          toggleOptions={
            shareMode === "reminder" && canManageFees
              ? [
                  {
                    id: "include-unpaid-names",
                    active: shareIncludeNames,
                    activeLabel: "✓ 未申告メンバー名あり",
                    inactiveLabel: "＋ 未申告メンバー名を記載",
                    onToggle: () => setShareIncludeNames((prev) => !prev),
                  },
                ]
              : undefined
          }
          liff={liff}
          copySuccessMessage="集金連絡文をクリップボードにコピーしました！"
          lineSuccessMessage="LINEへ集金連絡文を送信しました！"
        />
      )}
    </div>
  );
}

export default function LiffFeesPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col flex-1 p-6 items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
        </div>
      }
    >
      <LiffFeesContent />
    </Suspense>
  );
}
