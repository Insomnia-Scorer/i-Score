// filepath: src/app/liff/events/page.tsx
"use client";

import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Coins,
  Crown,
  Edit3,
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  MapPin,
  PartyPopper,
  Plus,
  Send,
  Shield,
  Users,
  Utensils,
  X,
} from "lucide-react";
import { LiffHeader } from "@/components/liff/LiffHeader";
import { LiffPageHeader } from "@/components/liff/LiffPageHeader";
import { LiffDataLoadErrorCard } from "@/components/liff/LiffDataLoadErrorCard";
import { ImportantNoticeBanner } from "@/components/liff/ImportantNoticeBanner";
import { SpecialEventLocationMapCard } from "@/components/liff/SpecialEventMapEmbed";
import { useTeamGrounds } from "@/components/liff/LiffLocationPicker";
import { EmptyState } from "@/components/layout/EmptyState";
import { buildGoogleMapsEmbedFromUrl } from "@/lib/google-maps";
import { buildShareableLiffPageUrl } from "@/lib/liff/liff-client";
import {
  useLiff,
  useLiffPermissions,
  useScoreTeamDisplayName,
} from "@/components/liff/LiffProvider";
import {
  LIFF_CACHE_INVALIDATED_EVENT,
  fetchLiffJsonSWR,
  normalizeClientFetchErrorMessage,
  peekLiffApiCache,
  readJsonResponseSafely,
  type SafeJsonResponseResult,
} from "@/lib/liff/api-cache";
import { LIFF_WEBVIEW_RESUMED_EVENT } from "@/lib/liff/runtime-recovery";
import {
  buildDemoSpecialEventsBundle,
  buildSpecialEventGroupAnnouncementLineText,
  buildSpecialEventHouseholdsAndSummary,
  buildSpecialEventTimeRangeLabel,
  compareHouseholdsByAiueo,
  formatDateKeyToJaLabel,
  formatSpecialEventTargetAudienceSummary,
  getSpecialEventCategoryMeta,
  getSpecialEventPaymentMethodMeta,
  getSpecialEventResponseUnitMeta,
  getSpecialEventResultsVisibilityMeta,
  groupSpecialEventsForDisplay,
  hasPayPayDestinationConfigured,
  resolveHouseholdSortKana,
  resolveSpecialEventPaymentCollectionState,
  resolveSpecialEventPublishState,
  sanitizeSpecialEventPaymentConfig,
  type RawSpecialEventResponseRow,
  type SpecialEventDetailItem,
  type SpecialEventMode,
  type SpecialEventPaymentConfig,
  type SpecialEventPaymentMethod,
  type SpecialEventPaymentStatus,
  type SpecialEventResponseUnit,
  type SpecialEventStatus,
  type SpecialEventViewerCandidate,
  type TeamHouseholdUnit,
} from "@/lib/liff/special-events-schema";
import { SpecialEventPayPayPanel } from "@/components/liff/SpecialEventPayPayPanel";
import type {
  SubmitHouseholdResponsePayload,
  UpsertSpecialEventPayload,
} from "@/components/liff/SpecialEventModals";
import { cn } from "@/lib/utils";

const CreateOrEditSpecialEventModal = dynamic(
  () =>
    import("@/components/liff/SpecialEventModals").then(
      (m) => m.CreateOrEditSpecialEventModal
    ),
  { ssr: false }
);
const RespondSpecialEventModal = dynamic(
  () =>
    import("@/components/liff/SpecialEventModals").then(
      (m) => m.RespondSpecialEventModal
    ),
  { ssr: false }
);
const SpecialEventResponsesSummaryModal = dynamic(
  () =>
    import("@/components/liff/SpecialEventModals").then(
      (m) => m.SpecialEventResponsesSummaryModal
    ),
  { ssr: false }
);
const FinalizeCandidateDateModal = dynamic(
  () =>
    import("@/components/liff/SpecialEventModals").then(
      (m) => m.FinalizeCandidateDateModal
    ),
  { ssr: false }
);
const LineTextShareModal = dynamic(
  () =>
    import("@/components/liff/LineTextShareModal").then(
      (m) => m.LineTextShareModal
    ),
  { ssr: false }
);

interface SpecialEventsApiResponse {
  success: boolean;
  isDemo?: boolean;
  error?: string;
  myHouseholdKey?: string | null;
  myMemberId?: string | null;
  viewerCandidates?: SpecialEventViewerCandidate[];
  events?: SpecialEventDetailItem[];
}

function buildSpecialEventsUrl(teamId: string, userName: string): string {
  const qs = new URLSearchParams({ teamId });
  if (userName) qs.set("userName", userName);
  return `/api/liff/special-events?${qs.toString()}`;
}

interface SpecialEventMutationBaseResponse {
  success?: boolean;
  isDemo?: boolean;
  error?: string;
  errorCode?: string;
}

function formatSpecialEventApiFailureMessage(
  parsed: SafeJsonResponseResult<SpecialEventMutationBaseResponse>,
  fallbackMessage: string
): string {
  const apiError = parsed.data?.error?.trim();
  if (apiError) {
    if (parsed.status >= 500 && parsed.data?.errorCode) {
      return `${apiError}（${parsed.data.errorCode}）`;
    }
    return apiError;
  }
  if (parsed.parseError) {
    if (!parsed.ok && parsed.status > 0) {
      return `サーバー応答の取得に失敗しました（HTTP ${parsed.status}）。少し待ってからもう一度お試しください`;
    }
    return `応答データの読み取りに失敗しました（HTTP ${parsed.status || 0}）。画面を再読み込みしてお試しください`;
  }
  if (!parsed.ok && parsed.status > 0) {
    return `${fallbackMessage}（HTTP ${parsed.status}）`;
  }
  return fallbackMessage;
}

function buildDemoUnitsForMode(
  responseUnit: SpecialEventResponseUnit,
  includeStaff: boolean,
  includePlayers = true
): {
  units: TeamHouseholdUnit[];
  excludedStaffKeys: string[];
  excludedPlayerKeys: string[];
  myEditableKeys: string[];
} {
  const demoFullHouseholds = buildDemoSpecialEventsBundle().events[0].households;
  const baseHouseholds: TeamHouseholdUnit[] = demoFullHouseholds.map((hh) => ({
    householdKey: hh.householdKey,
    householdLabel: hh.householdLabel,
    sortKana: hh.sortKana,
    sortCategory: hh.sortCategory,
    isAllOnLeave: hh.isAllOnLeave,
    members: hh.memberEntries.map((m) => ({
      entityType: m.entityType,
      entityId: m.entityId,
      name: m.name,
      roleGroup: m.roleGroup,
      defaultFeeTierId: m.entityType === "player" ? "player" : "adult",
    })),
  }));

  if (responseUnit === "household") {
    const filteredHouseholds = includePlayers
      ? baseHouseholds
      : baseHouseholds
          .map((hh) => ({
            ...hh,
            members: hh.members.filter((m) => m.entityType !== "player"),
          }))
          .filter((hh) => hh.members.length > 0);
    const excludedPlayerKeys = includePlayers
      ? []
      : baseHouseholds
          .filter((hh) => hh.members.every((m) => m.entityType === "player"))
          .map((hh) => hh.householdKey);
    return {
      units: filteredHouseholds,
      excludedStaffKeys: baseHouseholds
        .filter((u) => u.sortCategory === "staff")
        .map((u) => u.householdKey),
      excludedPlayerKeys,
      myEditableKeys: filteredHouseholds.some(
        (u) => u.householdKey === "hh_p_demo_1"
      )
        ? ["hh_p_demo_1"]
        : [],
    };
  }

  const effIncludeStaff = responseUnit === "player" ? false : includeStaff;
  const effIncludePlayers = responseUnit === "player" ? true : includePlayers;
  const units: TeamHouseholdUnit[] = [];
  const excludedStaffKeys: string[] = [];
  const excludedPlayerKeys: string[] = [];
  const myEditableKeys: string[] = [];

  for (const hh of baseHouseholds) {
    const isYamada = hh.householdKey === "hh_p_demo_1";
    if (hh.sortCategory === "staff" && !effIncludeStaff) {
      for (const m of hh.members) {
        excludedStaffKeys.push(
          m.entityType === "player" ? `ind_p_${m.entityId}` : `ind_m_${m.entityId}`
        );
      }
      continue;
    }
    for (const m of hh.members) {
      if (responseUnit === "player" && m.entityType !== "player") continue;
      if (!effIncludePlayers && m.entityType === "player") {
        excludedPlayerKeys.push(`ind_p_${m.entityId}`);
        continue;
      }
      const key =
        m.entityType === "player" ? `ind_p_${m.entityId}` : `ind_m_${m.entityId}`;
      units.push({
        householdKey: key,
        householdLabel: m.name,
        sortKana: resolveHouseholdSortKana({ householdLabel: m.name }),
        sortCategory: hh.sortCategory,
        isAllOnLeave: false,
        members: [m],
      });
      if (isYamada) {
        myEditableKeys.push(key);
      }
    }
  }
  units.sort(compareHouseholdsByAiueo);
  return { units, excludedStaffKeys, excludedPlayerKeys, myEditableKeys };
}

function rebuildClientEventFromHouseholds(
  ev: SpecialEventDetailItem,
  nextResponseRows:
    | RawSpecialEventResponseRow
    | ReadonlyArray<RawSpecialEventResponseRow>,
  myHouseholdKey: string | null
): SpecialEventDetailItem {
  const overrideRows = Array.isArray(nextResponseRows)
    ? nextResponseRows
    : [nextResponseRows];
  const overrideKeySet = new Set(overrideRows.map((r) => r.householdKey));

  const units: TeamHouseholdUnit[] = ev.households.map((hh) => ({
    householdKey: hh.householdKey,
    householdLabel: hh.householdLabel,
    sortKana: hh.sortKana,
    sortCategory: hh.sortCategory,
    isAllOnLeave: hh.isAllOnLeave,
    members: hh.memberEntries.map((m) => ({
      entityType: m.entityType,
      entityId: m.entityId,
      name: m.name,
      roleGroup: m.roleGroup,
      defaultFeeTierId: m.entityType === "player" ? "player" : "adult",
    })),
  }));

  const existingRows: RawSpecialEventResponseRow[] = ev.households
    .filter(
      (hh) => hh.hasResponded && !overrideKeySet.has(hh.householdKey)
    )
    .map((hh) => ({
      id: hh.responseId || `resp_${hh.householdKey}`,
      specialEventId: ev.id,
      householdKey: hh.householdKey,
      householdLabel: hh.householdLabel,
      memberEntriesJson: JSON.stringify(hh.memberEntries),
      companionsJson: JSON.stringify(hh.companions),
      dateVotesJson: JSON.stringify(hh.dateVotes),
      surveyAnswersJson: JSON.stringify(hh.surveyAnswers),
      comment: hh.comment,
      feePaid: hh.feePaid,
      paymentStatus: hh.paymentStatus,
      paymentMethod: hh.paymentMethod,
      payerNote: hh.payerNote,
      paymentReportedAt: hh.paymentReportedAtIso,
      paymentReportedByName: hh.paymentReportedByName,
      paymentConfirmedAt: hh.paymentConfirmedAtIso,
      paymentConfirmedByName: hh.paymentConfirmedByName,
      updatedByUserId: null,
      updatedByName: hh.updatedByName,
      updatedAt: hh.updatedAtIso,
    }));

  const built = buildSpecialEventHouseholdsAndSummary({
    units,
    responseRows: [...existingRows, ...overrideRows],
    mode: ev.mode,
    includeStaff: ev.includeStaff,
    includePlayers: ev.includePlayers !== false,
    allowCompanions: ev.allowCompanions,
    useFeeCalculation: ev.useFeeCalculation,
    feeTiers: ev.feeTiers,
    candidateDates: ev.candidateDates,
    questions: ev.questions,
    paymentConfig: ev.paymentConfig,
  });

  const editableKeys =
    ev.myEditableHouseholdKeys && ev.myEditableHouseholdKeys.length > 0
      ? ev.myEditableHouseholdKeys
      : myHouseholdKey
      ? [myHouseholdKey]
      : [];
  const byKey = new Map(built.households.map((h) => [h.householdKey, h]));
  const myEditableResponses = editableKeys
    .map((k) => byKey.get(k))
    .filter((h): h is NonNullable<typeof h> => Boolean(h));
  const myRespondedCount = myEditableResponses.filter(
    (h) => h.hasResponded
  ).length;
  const myEditableCount = myEditableResponses.length;
  const nextMyResp =
    myEditableResponses.find((h) => !h.hasResponded) ||
    (myHouseholdKey ? byKey.get(myHouseholdKey) || null : null) ||
    myEditableResponses[0] ||
    ev.myHouseholdResponse;

  return {
    ...ev,
    households: built.households,
    summary: built.summary,
    myHouseholdResponse: nextMyResp,
    myEditableHouseholdKeys: editableKeys.filter((k) => byKey.has(k)),
    myEditableCount,
    myRespondedCount,
    isMyHouseholdTarget: myEditableCount > 0 || Boolean(nextMyResp),
  };
}

function LiffSpecialEventsContent() {
  const searchParams = useSearchParams();
  const focusEventId = searchParams.get("id") || "";
  const shouldOpenNew = searchParams.get("new") === "1";
  const requestedNewMode = searchParams.get("mode");

  const { liff, currentTeam, profile, isDemo } = useLiff();
  const {
    canMutate,
    canEditSchedule,
    canManagePlayers,
    canManageOps,
    canManageTeam,
    isDemoMode,
  } = useLiffPermissions();
  const { scoreTeamName } = useScoreTeamDisplayName("チーム");

  const activeTeamId = useMemo(() => {
    if (currentTeam?.id) return currentTeam.id;
    if (typeof window !== "undefined") {
      return localStorage.getItem("iscore_selectedTeamId") || "demo-team";
    }
    return "demo-team";
  }, [currentTeam?.id]);

  const activeUserName = useMemo(() => {
    if (profile?.displayName) return profile.displayName;
    if (typeof window !== "undefined") {
      return localStorage.getItem("iscore_user_name") || "";
    }
    return "";
  }, [profile?.displayName]);

  const { grounds } = useTeamGrounds(activeTeamId);

  const initialEndpoint = buildSpecialEventsUrl(activeTeamId, activeUserName);
  const initialCached = useMemo(
    () => peekLiffApiCache<SpecialEventsApiResponse>(initialEndpoint),
    [initialEndpoint]
  );

  const [events, setEvents] = useState<SpecialEventDetailItem[]>(() =>
    Array.isArray(initialCached?.events) ? initialCached!.events! : []
  );
  const [myHouseholdKey, setMyHouseholdKey] = useState<string | null>(
    () => initialCached?.myHouseholdKey ?? null
  );
  const [myMemberId, setMyMemberId] = useState<string | null>(
    () => initialCached?.myMemberId ?? null
  );
  const [viewerCandidates, setViewerCandidates] = useState<
    SpecialEventViewerCandidate[]
  >(() =>
    Array.isArray(initialCached?.viewerCandidates)
      ? initialCached!.viewerCandidates!
      : []
  );
  const [isLoading, setIsLoading] = useState<boolean>(!initialCached);
  const [hasLoaded, setHasLoaded] = useState<boolean>(Boolean(initialCached));
  const [loadError, setLoadError] = useState<boolean>(false);

  const [tabFilter, setTabFilter] = useState<
    "open" | "closed" | "archived" | "unpublished" | "all"
  >("open");
  const [quickUpdatingEventId, setQuickUpdatingEventId] = useState<string | null>(
    null
  );
  const [confirmArchiveEventId, setConfirmArchiveEventId] = useState<
    string | null
  >(null);
  const [reportingPaymentKey, setReportingPaymentKey] = useState<string | null>(
    null
  );
  const [bulkConfirmingEventId, setBulkConfirmingEventId] = useState<
    string | null
  >(null);
  const [expandedSurveyMap, setExpandedSurveyMap] = useState<
    Record<string, boolean>
  >({});

  const recentPayPayConfig = useMemo<SpecialEventPaymentConfig | null>(() => {
    for (const ev of events) {
      const cfg = sanitizeSpecialEventPaymentConfig(ev.paymentConfig);
      if (hasPayPayDestinationConfigured(cfg)) {
        return cfg;
      }
    }
    return null;
  }, [events]);

  // モーダル制御ステート
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingEvent, setEditingEvent] =
    useState<SpecialEventDetailItem | null>(null);
  const [editorInitialMode, setEditorInitialMode] =
    useState<SpecialEventMode>("rsvp");
  const [editorInitialGroupTitle, setEditorInitialGroupTitle] = useState<
    string | null
  >(null);
  const [isSavingEvent, setIsSavingEvent] = useState(false);

  // くくり（グループ）一括LINE案内 ＆ 名称変更ステート
  const [sharingGroupTitle, setSharingGroupTitle] = useState<string | null>(
    null
  );
  const [renamingGroupTitle, setRenamingGroupTitle] = useState<string | null>(
    null
  );
  const [renameGroupDraft, setRenameGroupDraft] = useState("");
  const [isRenamingGroup, setIsRenamingGroup] = useState(false);

  const [respondingEventId, setRespondingEventId] = useState<string | null>(
    null
  );
  const [respondingHouseholdKey, setRespondingHouseholdKey] = useState<
    string | null
  >(null);
  const [isSubmittingResponse, setIsSubmittingResponse] = useState(false);

  const [summaryModalEventId, setSummaryModalEventId] = useState<string | null>(
    null
  );
  const [summaryModalInitialTab, setSummaryModalInitialTab] = useState<
    "households" | "breakdown" | "share"
  >("households");
  const [summaryModalInitialShareTemplate, setSummaryModalInitialShareTemplate] =
    useState<"announce" | "collection" | "summary" | undefined>(undefined);
  const [finalizingEventId, setFinalizingEventId] = useState<string | null>(
    null
  );

  const hasLoadedRef = useRef<boolean>(Boolean(initialCached));
  const prevTeamIdRef = useRef<string>(activeTeamId);
  const didAutoFocusRef = useRef<string>("");
  const didAutoInitTabRef = useRef<boolean>(false);
  const suppressInvalidationReloadUntilRef = useRef<number>(0);

  const effectiveCanEdit =
    canEditSchedule ||
    canManagePlayers ||
    canManageOps ||
    canManageTeam ||
    isDemoMode ||
    isDemo;
  const effectiveCanRespond = canMutate || isDemoMode || isDemo;

  const applyApiData = useCallback((data: SpecialEventsApiResponse) => {
    if (!data || data.success === false) {
      if (!hasLoadedRef.current) {
        setLoadError(true);
      }
      setIsLoading(false);
      return;
    }
    setLoadError(false);
    setEvents(Array.isArray(data.events) ? data.events : []);
    setMyHouseholdKey(data.myHouseholdKey ?? null);
    setMyMemberId(data.myMemberId ?? null);
    setViewerCandidates(
      Array.isArray(data.viewerCandidates) ? data.viewerCandidates : []
    );
    hasLoadedRef.current = true;
    setHasLoaded(true);
    setIsLoading(false);
  }, []);

  const loadEvents = useCallback(
    async (forceRefresh = false) => {
      const endpoint = buildSpecialEventsUrl(activeTeamId, activeUserName);
      const cached = !forceRefresh
        ? peekLiffApiCache<SpecialEventsApiResponse>(endpoint)
        : null;
      if (cached && cached.success !== false) {
        applyApiData(cached);
      } else if (!hasLoadedRef.current) {
        setIsLoading(true);
      }

      try {
        const fresh = await fetchLiffJsonSWR<SpecialEventsApiResponse>(
          endpoint,
          {
            forceRefresh,
            onRevalidate: (next) => applyApiData(next),
          }
        );
        applyApiData(fresh);
      } catch (err) {
        console.error("Failed to load special events:", err);
        if (!hasLoadedRef.current) {
          setLoadError(true);
        }
        setIsLoading(false);
      }
    },
    [activeTeamId, activeUserName, applyApiData]
  );

  useEffect(() => {
    if (prevTeamIdRef.current !== activeTeamId) {
      prevTeamIdRef.current = activeTeamId;
      didAutoInitTabRef.current = false;
      setConfirmArchiveEventId(null);
      const cached = peekLiffApiCache<SpecialEventsApiResponse>(
        buildSpecialEventsUrl(activeTeamId, activeUserName)
      );
      if (!cached) {
        setEvents([]);
        setMyHouseholdKey(null);
        hasLoadedRef.current = false;
        setHasLoaded(false);
        setLoadError(false);
      }
    }
    void loadEvents(false);
  }, [activeTeamId, activeUserName, loadEvents]);

  useEffect(() => {
    const onResume = () => {
      if (!hasLoadedRef.current || loadError) {
        void loadEvents(true);
      } else if (activeTeamId !== "demo-team" && !isDemo) {
        void loadEvents(false);
      }
    };
    const onCacheInvalidated = () => {
      if (Date.now() < suppressInvalidationReloadUntilRef.current) {
        return;
      }
      if (activeTeamId !== "demo-team" && !isDemo) {
        void loadEvents(true);
      }
    };
    window.addEventListener("online", onResume);
    window.addEventListener(LIFF_WEBVIEW_RESUMED_EVENT, onResume);
    window.addEventListener(LIFF_CACHE_INVALIDATED_EVENT, onCacheInvalidated);
    return () => {
      window.removeEventListener("online", onResume);
      window.removeEventListener(LIFF_WEBVIEW_RESUMED_EVENT, onResume);
      window.removeEventListener(
        LIFF_CACHE_INVALIDATED_EVENT,
        onCacheInvalidated
      );
    };
  }, [activeTeamId, isDemo, loadError, loadEvents]);

  useEffect(() => {
    if (shouldOpenNew && effectiveCanEdit) {
      setEditingEvent(null);
      const nextMode: SpecialEventMode =
        requestedNewMode === "survey"
          ? "survey"
          : requestedNewMode === "date_poll"
          ? "date_poll"
          : "rsvp";
      setEditorInitialMode(nextMode);
      setEditorInitialGroupTitle(null);
      setIsEditorOpen(true);
    }
  }, [effectiveCanEdit, requestedNewMode, shouldOpenNew]);

  useEffect(() => {
    if (
      !focusEventId ||
      events.length === 0 ||
      didAutoFocusRef.current === focusEventId
    ) {
      return;
    }
    const target = events.find((e) => e.id === focusEventId);
    if (!target) return;
    didAutoFocusRef.current = focusEventId;
    if (
      target.status === "draft" ||
      target.publishState === "draft" ||
      target.publishState === "scheduled"
    ) {
      setTabFilter("unpublished");
    } else if (target.status === "closed") {
      setTabFilter("closed");
    } else if (target.status === "archived") {
      setTabFilter("archived");
    } else {
      setTabFilter("open");
    }
    requestAnimationFrame(() => {
      const el = document.getElementById(`spev-card-${focusEventId}`);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [events, focusEventId]);

  const openEventsCount = useMemo(
    () =>
      events.filter(
        (e) => e.status === "open" && e.publishState === "published"
      ).length,
    [events]
  );
  const unpublishedEventsCount = useMemo(
    () =>
      events.filter(
        (e) =>
          e.status === "draft" ||
          e.publishState === "draft" ||
          e.publishState === "scheduled"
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
  const myUnpaidClosedCount = useMemo(
    () =>
      events.filter((ev) => {
        if (
          ev.status !== "closed" ||
          !ev.useFeeCalculation ||
          ev.mode === "date_poll"
        ) {
          return false;
        }
        const myResp = ev.myHouseholdResponse;
        const editableSet = new Set(
          ev.myEditableHouseholdKeys && ev.myEditableHouseholdKeys.length > 0
            ? ev.myEditableHouseholdKeys
            : myResp
            ? [myResp.householdKey]
            : []
        );
        return ev.households.some(
          (hh) =>
            editableSet.has(hh.householdKey) &&
            hh.hasResponded &&
            hh.totalFeeAmount > 0 &&
            hh.paymentStatus === "unpaid" &&
            (ev.mode === "survey" || hh.overallState === "attending")
        );
      }).length,
    [events]
  );

  useEffect(() => {
    if (!hasLoaded || didAutoInitTabRef.current || focusEventId) return;
    if (events.length === 0) return;
    didAutoInitTabRef.current = true;
    if (openEventsCount === 0 && closedEventsCount > 0) {
      setTabFilter("closed");
    }
  }, [
    closedEventsCount,
    events.length,
    focusEventId,
    hasLoaded,
    openEventsCount,
  ]);

  const displayedEvents = useMemo(() => {
    if (tabFilter === "open") {
      return events.filter(
        (e) => e.status === "open" && e.publishState === "published"
      );
    }
    if (tabFilter === "unpublished") {
      return events.filter(
        (e) =>
          e.status === "draft" ||
          e.publishState === "draft" ||
          e.publishState === "scheduled"
      );
    }
    if (tabFilter === "closed") {
      return events.filter((e) => e.status === "closed");
    }
    if (tabFilter === "archived") {
      return events.filter((e) => e.status === "archived");
    }
    return events;
  }, [events, tabFilter]);

  const existingGroupTitles = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const ev of events) {
      const g = (ev.groupTitle || "").trim();
      if (g && !seen.has(g)) {
        seen.add(g);
        list.push(g);
      }
    }
    return list;
  }, [events]);

  const displayBlocks = useMemo(
    () => groupSpecialEventsForDisplay(displayedEvents),
    [displayedEvents]
  );

  const sharingGroupEvents = useMemo(() => {
    if (!sharingGroupTitle) return [];
    return events.filter(
      (ev) =>
        (ev.groupTitle || "").trim() === sharingGroupTitle &&
        ev.publishState === "published" &&
        ev.status !== "draft"
    );
  }, [events, sharingGroupTitle]);

  const openCreateModal = useCallback(
    (mode: SpecialEventMode = "rsvp", groupTitle: string | null = null) => {
      setEditingEvent(null);
      setEditorInitialMode(mode);
      setEditorInitialGroupTitle(groupTitle);
      setIsEditorOpen(true);
    },
    []
  );

  const respondingEvent = useMemo(
    () => events.find((e) => e.id === respondingEventId) || null,
    [events, respondingEventId]
  );
  const summaryModalEvent = useMemo(
    () => events.find((e) => e.id === summaryModalEventId) || null,
    [events, summaryModalEventId]
  );
  const finalizingEvent = useMemo(
    () => events.find((e) => e.id === finalizingEventId) || null,
    [events, finalizingEventId]
  );

  // くくり（グループ名）の一括名称変更・解除
  const handleRenameGroup = async (
    oldGroupTitle: string,
    newGroupTitleRaw: string
  ) => {
    const newGroupTitle = newGroupTitleRaw.trim().slice(0, 60) || null;
    if (newGroupTitle === oldGroupTitle) {
      setRenamingGroupTitle(null);
      return;
    }
    setIsRenamingGroup(true);
    try {
      suppressInvalidationReloadUntilRef.current = Date.now() + 3_000;
      const res = await fetch("/api/liff/special-events/group-rename", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: activeTeamId,
          oldGroupTitle,
          newGroupTitle,
        }),
      });
      const parsed =
        await readJsonResponseSafely<SpecialEventMutationBaseResponse>(res);
      const json = parsed.data;
      if (!parsed.ok || !json?.success) {
        toast.error(
          formatSpecialEventApiFailureMessage(
            parsed,
            "くくり名の変更に失敗しました"
          )
        );
        return;
      }

      if (json.isDemo || activeTeamId === "demo-team") {
        setEvents((prev) =>
          prev.map((ev) =>
            (ev.groupTitle || "").trim() === oldGroupTitle
              ? { ...ev, groupTitle: newGroupTitle }
              : ev
          )
        );
      } else {
        await loadEvents(true);
      }
      setRenamingGroupTitle(null);
      toast.success(
        newGroupTitle
          ? `くくり名を「${newGroupTitle}」に変更しました`
          : "くくりを解除して単独表示に戻しました"
      );
    } catch (err) {
      console.error("[SpecialEvents] handleRenameGroup failed:", err);
      toast.error(normalizeClientFetchErrorMessage(err));
    } finally {
      setIsRenamingGroup(false);
    }
  };

  // 新規作成・編集の保存
  const handleSaveEvent = async (
    payload: UpsertSpecialEventPayload,
    options?: { addAnotherInGroup?: boolean }
  ): Promise<boolean> => {
    setIsSavingEvent(true);
    try {
      const isEditing = Boolean(editingEvent);
      const url = isEditing
        ? `/api/liff/special-events/${encodeURIComponent(editingEvent!.id)}`
        : "/api/liff/special-events";
      const method = isEditing ? "PUT" : "POST";

      suppressInvalidationReloadUntilRef.current = Date.now() + 3_000;
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: activeTeamId,
          createdByName: activeUserName || undefined,
          ...payload,
        }),
      });
      const parsed = await readJsonResponseSafely<
        SpecialEventMutationBaseResponse & {
          id?: string;
          locationUrl?: string;
          venueSiteUrl?: string;
          embedMapUrl?: string;
        }
      >(res);
      const json = parsed.data;

      if (!parsed.ok || !json?.success) {
        toast.error(
          formatSpecialEventApiFailureMessage(parsed, "保存に失敗しました")
        );
        return false;
      }

      if (json.isDemo || activeTeamId === "demo-team") {
        const resolvedLocUrl = json.locationUrl ?? payload.locationUrl;
        const resolvedVenueSiteUrl = json.venueSiteUrl ?? payload.venueSiteUrl;
        const resolvedEmbedUrl =
          json.embedMapUrl ??
          (buildGoogleMapsEmbedFromUrl(resolvedLocUrl) || undefined);
        const demoUnitsInfo = buildDemoUnitsForMode(
          payload.responseUnit,
          payload.includeStaff,
          payload.includePlayers
        );

        if (isEditing && editingEvent) {
          setEvents((prev) =>
            prev.map((ev) => {
              if (ev.id !== editingEvent.id) return ev;
              const existingRows: RawSpecialEventResponseRow[] = ev.households
                .filter((hh) => hh.hasResponded)
                .map((hh) => ({
                  id: hh.responseId || `resp_${hh.householdKey}`,
                  specialEventId: ev.id,
                  householdKey: hh.householdKey,
                  householdLabel: hh.householdLabel,
                  memberEntriesJson: JSON.stringify(hh.memberEntries),
                  companionsJson: JSON.stringify(hh.companions),
                  dateVotesJson: JSON.stringify(hh.dateVotes),
                  surveyAnswersJson: JSON.stringify(hh.surveyAnswers),
                  comment: hh.comment,
                  feePaid: hh.feePaid,
                  paymentStatus: hh.paymentStatus,
                  paymentMethod: hh.paymentMethod,
                  payerNote: hh.payerNote,
                  paymentReportedAt: hh.paymentReportedAtIso,
                  paymentReportedByName: hh.paymentReportedByName,
                  paymentConfirmedAt: hh.paymentConfirmedAtIso,
                  paymentConfirmedByName: hh.paymentConfirmedByName,
                  updatedByUserId: null,
                  updatedByName: hh.updatedByName,
                  updatedAt: hh.updatedAtIso,
                }));
              const normalizedPaymentCfg = sanitizeSpecialEventPaymentConfig(
                payload.paymentConfig
              );
              const rebuilt = buildSpecialEventHouseholdsAndSummary({
                units: demoUnitsInfo.units,
                responseRows: existingRows,
                mode: payload.mode,
                includeStaff: payload.includeStaff,
                includePlayers: payload.includePlayers,
                excludedStaffHouseholdKeys: demoUnitsInfo.excludedStaffKeys,
                excludedPlayerHouseholdKeys: demoUnitsInfo.excludedPlayerKeys,
                allowCompanions: payload.allowCompanions,
                useFeeCalculation: payload.useFeeCalculation,
                feeTiers: payload.feeTiers,
                candidateDates: payload.candidateDates,
                questions: payload.questions,
                paymentConfig: normalizedPaymentCfg,
              });
              const byKey = new Map(
                rebuilt.households.map((h) => [h.householdKey, h])
              );
              const myEditableResponses = demoUnitsInfo.myEditableKeys
                .map((k) => byKey.get(k))
                .filter((h): h is NonNullable<typeof h> => Boolean(h));
              const nextMyResp =
                myEditableResponses.find((h) => !h.hasResponded) ||
                myEditableResponses[0] ||
                null;
              const demoViewerIds =
                payload.resultsVisibility === "selected_members"
                  ? payload.resultViewerMemberIds
                  : [];
              const demoViewerNames = demoViewerIds
                .map(
                  (mid) =>
                    viewerCandidates.find((c) => c.memberId === mid)?.name ||
                    ""
                )
                .filter(Boolean);
              const nowParts = new Intl.DateTimeFormat("ja-JP", {
                timeZone: "Asia/Tokyo",
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
              }).formatToParts(new Date());
              const nowJstKey = `${nowParts.find((p) => p.type === "year")?.value || "2026"}-${
                nowParts.find((p) => p.type === "month")?.value || "01"
              }-${nowParts.find((p) => p.type === "day")?.value || "01"}`;
              const demoPubEval = resolveSpecialEventPublishState(
                { status: payload.status, publishDate: payload.publishDate },
                nowJstKey
              );
              return {
                ...ev,
                ...payload,
                paymentConfig: normalizedPaymentCfg,
                publishDate: payload.publishDate || null,
                publishDateLabel: formatDateKeyToJaLabel(payload.publishDate),
                publishState: demoPubEval.publishState,
                resultViewerMemberIds: demoViewerIds,
                resultViewerNames: demoViewerNames,
                resultViewerCount: demoViewerIds.length,
                canViewResults: true,
                canManageThisEvent: true,
                locationUrl: resolvedLocUrl,
                venueSiteUrl: resolvedVenueSiteUrl,
                embedMapUrl: resolvedEmbedUrl,
                eventDateLabel: formatDateKeyToJaLabel(payload.eventDate),
                timeRangeLabel:
                  payload.mode === "survey"
                    ? ""
                    : buildSpecialEventTimeRangeLabel(
                        payload.startTime,
                        payload.endTime
                      ),
                interimDeadlineDateLabel: formatDateKeyToJaLabel(
                  payload.interimDeadlineDate
                ),
                deadlineDateLabel: formatDateKeyToJaLabel(payload.deadlineDate),
                households: rebuilt.households,
                summary: rebuilt.summary,
                isMyHouseholdTarget: myEditableResponses.length > 0,
                myHouseholdResponse: nextMyResp,
                myEditableHouseholdKeys: demoUnitsInfo.myEditableKeys.filter((k) =>
                  byKey.has(k)
                ),
                myEditableCount: myEditableResponses.length,
                myRespondedCount: myEditableResponses.filter(
                  (h) => h.hasResponded
                ).length,
              };
            })
          );
        } else {
          const newId = json.id || `demo-spev-${Date.now()}`;
          const normalizedPaymentCfg = sanitizeSpecialEventPaymentConfig(
            payload.paymentConfig
          );
          const built = buildSpecialEventHouseholdsAndSummary({
            units: demoUnitsInfo.units,
            responseRows: [],
            mode: payload.mode,
            includeStaff: payload.includeStaff,
            includePlayers: payload.includePlayers,
            excludedStaffHouseholdKeys: demoUnitsInfo.excludedStaffKeys,
            excludedPlayerHouseholdKeys: demoUnitsInfo.excludedPlayerKeys,
            allowCompanions: payload.allowCompanions,
            useFeeCalculation: payload.useFeeCalculation,
            feeTiers: payload.feeTiers,
            candidateDates: payload.candidateDates,
            questions: payload.questions,
            paymentConfig: normalizedPaymentCfg,
          });
          const byKey = new Map(
            built.households.map((h) => [h.householdKey, h])
          );
          const myEditableResponses = demoUnitsInfo.myEditableKeys
            .map((k) => byKey.get(k))
            .filter((h): h is NonNullable<typeof h> => Boolean(h));
          const nextMyResp = myEditableResponses[0] || null;
          const demoViewerIds =
            payload.resultsVisibility === "selected_members"
              ? payload.resultViewerMemberIds
              : [];
          const demoViewerNames = demoViewerIds
            .map(
              (mid) =>
                viewerCandidates.find((c) => c.memberId === mid)?.name || ""
            )
            .filter(Boolean);
          const nowParts = new Intl.DateTimeFormat("ja-JP", {
            timeZone: "Asia/Tokyo",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).formatToParts(new Date());
          const nowJstKey = `${nowParts.find((p) => p.type === "year")?.value || "2026"}-${
            nowParts.find((p) => p.type === "month")?.value || "01"
          }-${nowParts.find((p) => p.type === "day")?.value || "01"}`;
          const demoPubEval = resolveSpecialEventPublishState(
            { status: payload.status, publishDate: payload.publishDate },
            nowJstKey
          );
          const created: SpecialEventDetailItem = {
            id: newId,
            teamId: activeTeamId,
            ...payload,
            paymentConfig: normalizedPaymentCfg,
            publishDate: payload.publishDate || null,
            publishDateLabel: formatDateKeyToJaLabel(payload.publishDate),
            publishState: demoPubEval.publishState,
            resultViewerMemberIds: demoViewerIds,
            resultViewerNames: demoViewerNames,
            resultViewerCount: demoViewerIds.length,
            canViewResults: true,
            canManageThisEvent: true,
            locationUrl: resolvedLocUrl,
            venueSiteUrl: resolvedVenueSiteUrl,
            embedMapUrl: resolvedEmbedUrl,
            eventDateLabel: formatDateKeyToJaLabel(payload.eventDate),
            timeRangeLabel:
              payload.mode === "survey"
                ? ""
                : buildSpecialEventTimeRangeLabel(
                    payload.startTime,
                    payload.endTime
                  ),
            interimDeadlineDateLabel: formatDateKeyToJaLabel(
              payload.interimDeadlineDate
            ),
            deadlineDateLabel: formatDateKeyToJaLabel(payload.deadlineDate),
            createdByUserId: "demo-user",
            createdByName: activeUserName || "幹事",
            canDelete: true,
            isMyHouseholdTarget: myEditableResponses.length > 0,
            myHouseholdResponse: nextMyResp,
            myEditableHouseholdKeys: demoUnitsInfo.myEditableKeys.filter((k) =>
              byKey.has(k)
            ),
            myEditableCount: myEditableResponses.length,
            myRespondedCount: 0,
            households: built.households,
            summary: built.summary,
          };
          setEvents((prev) => [created, ...prev]);
        }
      } else {
        await loadEvents(true);
      }

      const savedNowParts = new Intl.DateTimeFormat("ja-JP", {
        timeZone: "Asia/Tokyo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date());
      const savedNowKey = `${savedNowParts.find((p) => p.type === "year")?.value || "2026"}-${
        savedNowParts.find((p) => p.type === "month")?.value || "01"
      }-${savedNowParts.find((p) => p.type === "day")?.value || "01"}`;
      const savedPubEval = resolveSpecialEventPublishState(
        { status: payload.status, publishDate: payload.publishDate },
        savedNowKey
      );
      if (
        savedPubEval.publishState === "draft" ||
        savedPubEval.publishState === "scheduled"
      ) {
        setTabFilter("unpublished");
      } else if (payload.status === "closed") {
        setTabFilter("closed");
      } else if (payload.status === "archived") {
        setTabFilter("archived");
      } else if (payload.status === "open" && tabFilter !== "all") {
        setTabFilter("open");
      }

      if (options?.addAnotherInGroup && !isEditing) {
        toast.success(
          savedPubEval.publishState === "draft"
            ? `下書き保存しました！続けて同じ「${payload.groupTitle || "くくり"}」のアンケートを作成できます`
            : savedPubEval.publishState === "scheduled"
            ? `公開予約しました！続けて同じ「${payload.groupTitle || "くくり"}」のアンケートを作成できます`
            : `公開しました！続けて同じ「${payload.groupTitle || "くくり"}」のアンケートを作成できます`
        );
      } else {
        setIsEditorOpen(false);
        setEditingEvent(null);
        toast.success(
          savedPubEval.publishState === "draft"
            ? "下書きとして保存しました（管理者・作成者のみ表示）"
            : savedPubEval.publishState === "scheduled"
            ? `${
                formatDateKeyToJaLabel(payload.publishDate) || payload.publishDate
              } に公開予約しました！`
            : isEditing
            ? payload.mode === "survey"
              ? "アンケート内容を更新しました！"
              : "イベント内容を更新しました！"
            : payload.mode === "survey"
            ? "新しいアンケートを公開しました！"
            : "新しいイベントを公開しました！"
        );
      }
      return true;
    } catch (err) {
      console.error("[SpecialEvents] handleSaveEvent failed:", err);
      toast.error(normalizeClientFetchErrorMessage(err));
      return false;
    } finally {
      setIsSavingEvent(false);
    }
  };

  // ワンタップステータス切替（公開 / 回答締切・集金期間へ / 回答受付再開 / 終了）
  const handleQuickStatusChange = async (
    ev: SpecialEventDetailItem,
    nextStatus: SpecialEventStatus,
    options?: { clearPublishDate?: boolean }
  ) => {
    setQuickUpdatingEventId(ev.id);
    setConfirmArchiveEventId(null);
    try {
      const nextPublishDate = options?.clearPublishDate
        ? null
        : ev.publishDate;

      suppressInvalidationReloadUntilRef.current = Date.now() + 3_000;
      const res = await fetch(
        `/api/liff/special-events/${encodeURIComponent(ev.id)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            title: ev.title,
            status: nextStatus,
            publishDate: nextPublishDate,
          }),
        }
      );
      const parsed =
        await readJsonResponseSafely<SpecialEventMutationBaseResponse>(res);
      const json = parsed.data;
      if (!parsed.ok || !json?.success) {
        toast.error(
          formatSpecialEventApiFailureMessage(
            parsed,
            "ステータスの変更に失敗しました"
          )
        );
        if (options?.clearPublishDate && nextStatus === "open") {
          setEditingEvent(ev);
          setEditorInitialMode(ev.mode);
          setEditorInitialGroupTitle(ev.groupTitle);
          setIsEditorOpen(true);
        }
        return;
      }

      if (json.isDemo || activeTeamId === "demo-team") {
        const nowParts = new Intl.DateTimeFormat("ja-JP", {
          timeZone: "Asia/Tokyo",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).formatToParts(new Date());
        const nowKey = `${nowParts.find((p) => p.type === "year")?.value || "2026"}-${
          nowParts.find((p) => p.type === "month")?.value || "01"
        }-${nowParts.find((p) => p.type === "day")?.value || "01"}`;
        const nextPubEval = resolveSpecialEventPublishState(
          { status: nextStatus, publishDate: nextPublishDate },
          nowKey
        );
        setEvents((prev) =>
          prev.map((item) => {
            if (item.id !== ev.id) return item;
            return {
              ...item,
              status: nextStatus,
              publishDate: nextPublishDate,
              publishDateLabel: formatDateKeyToJaLabel(nextPublishDate),
              publishState: nextPubEval.publishState,
            };
          })
        );
      } else {
        await loadEvents(true);
      }

      if (nextStatus === "open") {
        if (tabFilter !== "all") setTabFilter("open");
        toast.success(
          ev.status === "closed" || ev.status === "archived"
            ? `「${ev.title}」の回答受付を再開しました！`
            : `「${ev.title}」をチーム全員へ公開しました！`
        );
      } else if (nextStatus === "closed") {
        if (tabFilter !== "all") setTabFilter("closed");
        toast.success(
          ev.useFeeCalculation && ev.mode !== "date_poll"
            ? `「${ev.title}」の回答を締切り、集金期間に切り替えました！`
            : `「${ev.title}」の回答受付を締め切りました`
        );
      } else if (nextStatus === "archived") {
        if (tabFilter !== "all") setTabFilter("archived");
        toast.success(`「${ev.title}」を終了にしました`);
      } else {
        setTabFilter("unpublished");
        toast.success(`「${ev.title}」を下書き（非公開）に戻しました`);
      }
    } catch (err) {
      console.error("[SpecialEvents] handleQuickStatusChange failed:", err);
      toast.error(normalizeClientFetchErrorMessage(err));
    } finally {
      setQuickUpdatingEventId(null);
    }
  };

  const requestArchiveEvent = (ev: SpecialEventDetailItem) => {
    const remaining =
      ev.useFeeCalculation && ev.mode !== "date_poll"
        ? Math.max(0, ev.summary.expectedFeeTotal - ev.summary.paidFeeTotal)
        : 0;
    if (remaining > 0) {
      setConfirmArchiveEventId(ev.id);
      return;
    }
    void handleQuickStatusChange(ev, "archived");
  };

  // イベント削除
  const handleDeleteEvent = async (eventId: string) => {
    try {
      suppressInvalidationReloadUntilRef.current = Date.now() + 3_000;
      const res = await fetch(
        `/api/liff/special-events/${encodeURIComponent(
          eventId
        )}?teamId=${encodeURIComponent(activeTeamId)}`,
        { method: "DELETE" }
      );
      const parsed =
        await readJsonResponseSafely<SpecialEventMutationBaseResponse>(res);
      const json = parsed.data;
      if (!parsed.ok || !json?.success) {
        toast.error(
          formatSpecialEventApiFailureMessage(parsed, "削除に失敗しました")
        );
        return;
      }

      if (json.isDemo || activeTeamId === "demo-team") {
        setEvents((prev) => prev.filter((e) => e.id !== eventId));
      } else {
        await loadEvents(true);
      }
      setIsEditorOpen(false);
      setEditingEvent(null);
      toast.success("イベントを削除しました");
    } catch (err) {
      console.error("[SpecialEvents] handleDeleteEvent failed:", err);
      toast.error(normalizeClientFetchErrorMessage(err));
    }
  };

  // 家族出欠・同伴・アンケートの回答保存
  const handleSubmitHouseholdResponse = async (
    payload: SubmitHouseholdResponsePayload
  ) => {
    if (!respondingEvent) return;
    setIsSubmittingResponse(true);
    try {
      suppressInvalidationReloadUntilRef.current = Date.now() + 3_000;
      const res = await fetch(
        `/api/liff/special-events/${encodeURIComponent(
          respondingEvent.id
        )}/respond`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            updatedByName: activeUserName || undefined,
            ...payload,
          }),
        }
      );
      const parsed =
        await readJsonResponseSafely<SpecialEventMutationBaseResponse>(res);
      const json = parsed.data;
      if (!parsed.ok || !json?.success) {
        toast.error(
          formatSpecialEventApiFailureMessage(
            parsed,
            "回答の保存に失敗しました"
          )
        );
        return;
      }

      const prevHh = respondingEvent.households.find(
        (h) => h.householdKey === payload.householdKey
      );
      const optimisticRow: RawSpecialEventResponseRow = {
        id: prevHh?.responseId || `resp_${payload.householdKey}`,
        specialEventId: respondingEvent.id,
        householdKey: payload.householdKey,
        householdLabel: payload.householdLabel,
        memberEntriesJson: JSON.stringify(payload.memberEntries),
        companionsJson: JSON.stringify(payload.companions),
        dateVotesJson: JSON.stringify(payload.dateVotes),
        surveyAnswersJson: JSON.stringify(payload.surveyAnswers),
        comment: payload.comment,
        feePaid: prevHh?.feePaid || false,
        paymentStatus: prevHh?.paymentStatus || "unpaid",
        paymentMethod: prevHh?.paymentMethod || null,
        payerNote: prevHh?.payerNote || "",
        paymentReportedAt: prevHh?.paymentReportedAtIso || null,
        paymentReportedByName: prevHh?.paymentReportedByName || null,
        paymentConfirmedAt: prevHh?.paymentConfirmedAtIso || null,
        paymentConfirmedByName: prevHh?.paymentConfirmedByName || null,
        updatedByUserId: null,
        updatedByName: activeUserName || "メンバー",
        updatedAt: new Date().toISOString(),
      };

      const optimisticEvent = rebuildClientEventFromHouseholds(
        respondingEvent,
        optimisticRow,
        myHouseholdKey
      );
      const updatedHh = optimisticEvent.households.find(
        (h) => h.householdKey === payload.householdKey
      );

      setEvents((prev) =>
        prev.map((ev) =>
          ev.id === respondingEvent.id
            ? rebuildClientEventFromHouseholds(ev, optimisticRow, myHouseholdKey)
            : ev
        )
      );

      setRespondingEventId(null);
      setRespondingHouseholdKey(null);
      if (
        respondingEvent.useFeeCalculation &&
        respondingEvent.mode !== "date_poll" &&
        (updatedHh?.totalFeeAmount || 0) > 0 &&
        updatedHh?.paymentStatus === "unpaid"
      ) {
        const respCollectionEval = resolveSpecialEventPaymentCollectionState({
          status: respondingEvent.status,
          publishState: respondingEvent.publishState,
          mode: respondingEvent.mode,
          useFeeCalculation: respondingEvent.useFeeCalculation,
          paymentConfig: respondingEvent.paymentConfig,
        });
        toast.success(
          respCollectionEval.isWaitingForDeadline
            ? `${payload.householdLabel}の回答を保存しました。回答締切後の集金期間にお支払いください`
            : `${payload.householdLabel}の回答を保存しました。カード内のPayPay/集金パネルから支払い申告できます`
        );
      } else {
        toast.success(`${payload.householdLabel}の回答を保存しました！`);
      }

      if (!json.isDemo && activeTeamId !== "demo-team") {
        await loadEvents(true);
      }
    } catch (err) {
      console.error("[SpecialEvents] handleSubmitHouseholdResponse failed:", err);
      toast.error(normalizeClientFetchErrorMessage(err));
    } finally {
      setIsSubmittingResponse(false);
    }
  };

  // 保護者・回答者による支払済申告・取消
  const handleReportPayment = async (params: {
    eventId: string;
    householdKey: string;
    action: "report" | "cancel";
    paymentMethod?: SpecialEventPaymentMethod;
    payerNote?: string;
  }) => {
    const submitKey = `${params.eventId}:${params.householdKey}`;
    setReportingPaymentKey(submitKey);
    try {
      suppressInvalidationReloadUntilRef.current = Date.now() + 3_000;
      const res = await fetch(
        `/api/liff/special-events/${encodeURIComponent(
          params.eventId
        )}/report-payment`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            householdKey: params.householdKey,
            action: params.action,
            paymentMethod: params.paymentMethod,
            payerNote: params.payerNote,
            reportedByName: activeUserName || undefined,
          }),
        }
      );
      const parsed = await readJsonResponseSafely<
        SpecialEventMutationBaseResponse & {
          paymentStatus?: SpecialEventPaymentStatus;
          feePaid?: boolean;
          paymentMethod?: SpecialEventPaymentMethod | null;
          payerNote?: string;
          paymentReportedAt?: string | null;
          paymentReportedByName?: string | null;
        }
      >(res);
      const json = parsed.data;
      if (!parsed.ok || !json?.success) {
        toast.error(
          formatSpecialEventApiFailureMessage(
            parsed,
            "支払申告の保存に失敗しました"
          )
        );
        return;
      }

      const nextStatus: SpecialEventPaymentStatus =
        json.paymentStatus ||
        (params.action === "cancel" ? "unpaid" : "reported");
      const nextMethod: SpecialEventPaymentMethod | null =
        params.action === "cancel"
          ? null
          : json.paymentMethod ?? params.paymentMethod ?? "paypay";
      const nextNote =
        params.action === "cancel"
          ? ""
          : json.payerNote ?? (params.payerNote || "");
      const nextReportedAt =
        params.action === "cancel"
          ? null
          : json.paymentReportedAt || new Date().toISOString();
      const nextReportedBy =
        params.action === "cancel"
          ? null
          : json.paymentReportedByName || activeUserName || "保護者";

      setEvents((prev) =>
        prev.map((ev) => {
          if (ev.id !== params.eventId) return ev;
          const targetHh = ev.households.find(
            (h) => h.householdKey === params.householdKey
          );
          if (!targetHh) return ev;
          return rebuildClientEventFromHouseholds(
            ev,
            {
              id: targetHh.responseId || `resp_${params.householdKey}`,
              specialEventId: ev.id,
              householdKey: params.householdKey,
              householdLabel: targetHh.householdLabel,
              memberEntriesJson: JSON.stringify(targetHh.memberEntries),
              companionsJson: JSON.stringify(targetHh.companions),
              dateVotesJson: JSON.stringify(targetHh.dateVotes),
              surveyAnswersJson: JSON.stringify(targetHh.surveyAnswers),
              comment: targetHh.comment,
              feePaid: false,
              paymentStatus: nextStatus,
              paymentMethod: nextMethod,
              payerNote: nextNote,
              paymentReportedAt: nextReportedAt,
              paymentReportedByName: nextReportedBy,
              paymentConfirmedAt: null,
              paymentConfirmedByName: null,
              updatedByUserId: null,
              updatedByName: targetHh.updatedByName,
              updatedAt: new Date().toISOString(),
            },
            myHouseholdKey
          );
        })
      );

      toast.success(
        params.action === "cancel"
          ? "支払申告を取り消しました"
          : "支払済を申告しました！"
      );

      if (!json.isDemo && activeTeamId !== "demo-team") {
        await loadEvents(true);
      }
    } catch (err) {
      console.error("[SpecialEvents] handleReportPayment failed:", err);
      toast.error(normalizeClientFetchErrorMessage(err));
    } finally {
      setReportingPaymentKey(null);
    }
  };

  // 幹事・会計による3状態集金ステータス更新
  const handleUpdatePaymentStatus = async (params: {
    eventId: string;
    householdKey: string;
    paymentStatus: SpecialEventPaymentStatus;
    paymentMethod?: SpecialEventPaymentMethod | null;
  }) => {
    const nextFeePaid = params.paymentStatus === "confirmed";
    const currentEv = events.find((e) => e.id === params.eventId);
    const prevTargetHh = currentEv?.households.find(
      (h) => h.householdKey === params.householdKey
    );
    const wasAlreadyConfirmed = prevTargetHh?.paymentStatus === "confirmed";

    try {
      suppressInvalidationReloadUntilRef.current = Date.now() + 3_000;
      const res = await fetch(
        `/api/liff/special-events/${encodeURIComponent(
          params.eventId
        )}/fee-paid`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            householdKey: params.householdKey,
            feePaid: nextFeePaid,
            paymentStatus: params.paymentStatus,
            paymentMethod: params.paymentMethod,
            confirmedByName: activeUserName || undefined,
          }),
        }
      );
      const parsed = await readJsonResponseSafely<
        SpecialEventMutationBaseResponse & {
          paymentStatus?: SpecialEventPaymentStatus;
          feePaid?: boolean;
          paymentMethod?: SpecialEventPaymentMethod | null;
          payerNote?: string;
          paymentConfirmedAt?: string | null;
          paymentConfirmedByName?: string | null;
        }
      >(res);
      const json = parsed.data;
      if (!parsed.ok || !json?.success) {
        toast.error(
          formatSpecialEventApiFailureMessage(
            parsed,
            "集金状態の更新に失敗しました"
          )
        );
        return;
      }

      const resolvedStatus: SpecialEventPaymentStatus =
        json.paymentStatus || params.paymentStatus;
      setEvents((prev) =>
        prev.map((ev) => {
          if (ev.id !== params.eventId) return ev;
          const targetHh = ev.households.find(
            (h) => h.householdKey === params.householdKey
          );
          if (!targetHh) return ev;
          const isUnpaid = resolvedStatus === "unpaid";
          const isConfirmed = resolvedStatus === "confirmed";
          return rebuildClientEventFromHouseholds(
            ev,
            {
              id: targetHh.responseId || `resp_${params.householdKey}`,
              specialEventId: ev.id,
              householdKey: params.householdKey,
              householdLabel: targetHh.householdLabel,
              memberEntriesJson: JSON.stringify(targetHh.memberEntries),
              companionsJson: JSON.stringify(targetHh.companions),
              dateVotesJson: JSON.stringify(targetHh.dateVotes),
              surveyAnswersJson: JSON.stringify(targetHh.surveyAnswers),
              comment: targetHh.comment,
              feePaid: isConfirmed,
              paymentStatus: resolvedStatus,
              paymentMethod: isUnpaid
                ? null
                : json.paymentMethod !== undefined
                ? json.paymentMethod
                : targetHh.paymentMethod,
              payerNote: isUnpaid
                ? ""
                : json.payerNote !== undefined
                ? json.payerNote
                : targetHh.payerNote,
              paymentReportedAt: isUnpaid
                ? null
                : targetHh.paymentReportedAtIso,
              paymentReportedByName: isUnpaid
                ? null
                : targetHh.paymentReportedByName,
              paymentConfirmedAt: isConfirmed
                ? wasAlreadyConfirmed
                  ? targetHh.paymentConfirmedAtIso ||
                    json.paymentConfirmedAt ||
                    new Date().toISOString()
                  : json.paymentConfirmedAt || new Date().toISOString()
                : null,
              paymentConfirmedByName: isConfirmed
                ? wasAlreadyConfirmed
                  ? targetHh.paymentConfirmedByName ||
                    json.paymentConfirmedByName ||
                    activeUserName ||
                    "幹事"
                  : json.paymentConfirmedByName || activeUserName || "幹事"
                : null,
              updatedByUserId: null,
              updatedByName: targetHh.updatedByName,
              updatedAt: new Date().toISOString(),
            },
            myHouseholdKey
          );
        })
      );

      const finalMethod =
        json.paymentMethod !== undefined
          ? json.paymentMethod
          : params.paymentMethod ?? prevTargetHh?.paymentMethod ?? null;
      const methodLabel = finalMethod
        ? getSpecialEventPaymentMethodMeta(finalMethod).shortLabel
        : "";

      toast.success(
        resolvedStatus === "confirmed"
          ? wasAlreadyConfirmed && methodLabel
            ? `集金手段を「${methodLabel}」に更新しました！`
            : methodLabel
            ? `受領確認（${methodLabel}）を完了しました！`
            : "受領確認を完了しました！"
          : resolvedStatus === "reported"
          ? "確認待ち（申告済）に戻しました"
          : "未申告へ戻しました"
      );

      if (!json.isDemo && activeTeamId !== "demo-team") {
        await loadEvents(true);
      }
    } catch (err) {
      console.error("[SpecialEvents] handleUpdatePaymentStatus failed:", err);
      toast.error(normalizeClientFetchErrorMessage(err));
    }
  };

  // 幹事・会計による申告済み一括受領確認
  const handleBulkConfirmReported = async (params: {
    eventId: string;
    householdKeys: string[];
  }) => {
    if (params.householdKeys.length === 0) return;
    setBulkConfirmingEventId(params.eventId);
    try {
      suppressInvalidationReloadUntilRef.current = Date.now() + 3_000;
      const res = await fetch(
        `/api/liff/special-events/${encodeURIComponent(
          params.eventId
        )}/fee-paid`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            householdKeys: params.householdKeys,
            paymentStatus: "confirmed",
            confirmedByName: activeUserName || undefined,
          }),
        }
      );
      const parsed = await readJsonResponseSafely<
        SpecialEventMutationBaseResponse & {
          householdKeys?: string[];
          updatedCount?: number;
          paymentConfirmedAt?: string | null;
          paymentConfirmedByName?: string | null;
        }
      >(res);
      const json = parsed.data;
      if (!parsed.ok || !json?.success) {
        toast.error(
          formatSpecialEventApiFailureMessage(
            parsed,
            "一括受領確認に失敗しました"
          )
        );
        return;
      }

      const confirmedKeys = new Set(
        json.householdKeys && json.householdKeys.length > 0
          ? json.householdKeys
          : params.householdKeys
      );
      const confirmedAtIso =
        json.paymentConfirmedAt || new Date().toISOString();
      const confirmedBy =
        json.paymentConfirmedByName || activeUserName || "幹事";

      setEvents((prev) =>
        prev.map((ev) => {
          if (ev.id !== params.eventId) return ev;
          const overrideRows: RawSpecialEventResponseRow[] = ev.households
            .filter(
              (h) => h.hasResponded && confirmedKeys.has(h.householdKey)
            )
            .map((h) => ({
              id: h.responseId || `resp_${h.householdKey}`,
              specialEventId: ev.id,
              householdKey: h.householdKey,
              householdLabel: h.householdLabel,
              memberEntriesJson: JSON.stringify(h.memberEntries),
              companionsJson: JSON.stringify(h.companions),
              dateVotesJson: JSON.stringify(h.dateVotes),
              surveyAnswersJson: JSON.stringify(h.surveyAnswers),
              comment: h.comment,
              feePaid: true,
              paymentStatus: "confirmed",
              paymentMethod: h.paymentMethod,
              payerNote: h.payerNote,
              paymentReportedAt: h.paymentReportedAtIso,
              paymentReportedByName: h.paymentReportedByName,
              paymentConfirmedAt: confirmedAtIso,
              paymentConfirmedByName: confirmedBy,
              updatedByUserId: null,
              updatedByName: h.updatedByName,
              updatedAt: new Date().toISOString(),
            }));
          if (overrideRows.length === 0) return ev;
          return rebuildClientEventFromHouseholds(
            ev,
            overrideRows,
            myHouseholdKey
          );
        })
      );

      const count = json.updatedCount ?? confirmedKeys.size;
      toast.success(`${count}件の受領を一括確認しました！`);

      if (!json.isDemo && activeTeamId !== "demo-team") {
        await loadEvents(true);
      }
    } catch (err) {
      console.error("[SpecialEvents] handleBulkConfirmReported failed:", err);
      toast.error(normalizeClientFetchErrorMessage(err));
    } finally {
      setBulkConfirmingEventId(null);
    }
  };

  // 集金済チェック切替（後方互換ラッパー）
  const handleToggleFeePaid = async (
    eventId: string,
    householdKey: string,
    nextPaid: boolean
  ) => {
    await handleUpdatePaymentStatus({
      eventId,
      householdKey,
      paymentStatus: nextPaid ? "confirmed" : "unpaid",
    });
  };

  const todayJstKey = useMemo(() => {
    const parts = new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value || "2026";
    const m = parts.find((p) => p.type === "month")?.value || "01";
    const d = parts.find((p) => p.type === "day")?.value || "01";
    return `${y}-${m}-${d}`;
  }, []);

  // 候補日決定 ➔ 本出欠モードへ切替
  const handleFinalizeCandidateDate = async (params: {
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
  }) => {
    if (!finalizingEvent) return;
    setIsSavingEvent(true);
    try {
      const cleanTitle = finalizingEvent.title
        .replace(/\s*(?:開催日|日程調整)?アンケート\s*$/, "")
        .trim();

      suppressInvalidationReloadUntilRef.current = Date.now() + 3_000;
      const res = await fetch(
        `/api/liff/special-events/${encodeURIComponent(finalizingEvent.id)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            title: cleanTitle || finalizingEvent.title,
            mode: "rsvp",
            status: "open",
            eventDate: params.eventDate,
            startTime: params.startTime,
            endTime: params.endTime,
            location: params.location,
            locationUrl: params.locationUrl,
            venueSiteUrl: params.venueSiteUrl,
            interimDeadlineDate: params.interimDeadlineDate,
            deadlineDate: params.deadlineDate,
            includeStaff: params.includeStaff,
            includePlayers: params.includePlayers,
          }),
        }
      );
      const parsed = await readJsonResponseSafely<
        SpecialEventMutationBaseResponse & {
          locationUrl?: string;
          venueSiteUrl?: string;
          embedMapUrl?: string;
        }
      >(res);
      const json = parsed.data;
      if (!parsed.ok || !json?.success) {
        toast.error(
          formatSpecialEventApiFailureMessage(
            parsed,
            "本出欠への切替に失敗しました"
          )
        );
        return;
      }

      if (json.isDemo || activeTeamId === "demo-team") {
        const resolvedLocUrl = json.locationUrl ?? params.locationUrl;
        const resolvedVenueSiteUrl = json.venueSiteUrl ?? params.venueSiteUrl;
        const resolvedEmbedUrl =
          json.embedMapUrl ??
          (buildGoogleMapsEmbedFromUrl(resolvedLocUrl) || undefined);
        const demoUnitsInfo = buildDemoUnitsForMode(
          "household",
          params.includeStaff,
          params.includePlayers
        );

        setEvents((prev) =>
          prev.map((ev) => {
            if (ev.id !== finalizingEvent.id) return ev;
            const built = buildSpecialEventHouseholdsAndSummary({
              units: demoUnitsInfo.units,
              responseRows: [],
              mode: "rsvp",
              includeStaff: params.includeStaff,
              includePlayers: params.includePlayers,
              excludedStaffHouseholdKeys: demoUnitsInfo.excludedStaffKeys,
              excludedPlayerHouseholdKeys: demoUnitsInfo.excludedPlayerKeys,
              allowCompanions: ev.allowCompanions,
              useFeeCalculation: ev.useFeeCalculation,
              feeTiers: ev.feeTiers,
              candidateDates: ev.candidateDates,
              questions: ev.questions,
            });
            const nextMyResp = myHouseholdKey
              ? built.households.find(
                  (h) => h.householdKey === myHouseholdKey
                ) || null
              : null;
            return {
              ...ev,
              title: cleanTitle || ev.title,
              mode: "rsvp",
              status: "open",
              eventDate: params.eventDate,
              eventDateLabel: formatDateKeyToJaLabel(params.eventDate),
              startTime: params.startTime,
              endTime: params.endTime,
              timeRangeLabel: buildSpecialEventTimeRangeLabel(
                params.startTime,
                params.endTime
              ),
              location: params.location,
              locationUrl: resolvedLocUrl,
              venueSiteUrl: resolvedVenueSiteUrl,
              embedMapUrl: resolvedEmbedUrl,
              interimDeadlineDate: params.interimDeadlineDate,
              interimDeadlineDateLabel: formatDateKeyToJaLabel(
                params.interimDeadlineDate
              ),
              deadlineDate: params.deadlineDate,
              deadlineDateLabel: formatDateKeyToJaLabel(params.deadlineDate),
              includeStaff: params.includeStaff,
              includePlayers: params.includePlayers,
              responseUnit: "household",
              households: built.households,
              summary: built.summary,
              isMyHouseholdTarget: Boolean(nextMyResp),
              myHouseholdResponse: nextMyResp,
              myEditableHouseholdKeys: nextMyResp
                ? [nextMyResp.householdKey]
                : [],
              myEditableCount: nextMyResp ? 1 : 0,
              myRespondedCount: nextMyResp?.hasResponded ? 1 : 0,
            };
          })
        );
      } else {
        await loadEvents(true);
      }

      setFinalizingEventId(null);
      toast.success(
        "開催日を確定し、本出欠・同伴家族募集へ切り替えました！（カレンダーにも反映されました）"
      );
    } catch (err) {
      console.error("[SpecialEvents] handleFinalizeCandidateDate failed:", err);
      toast.error(normalizeClientFetchErrorMessage(err));
    } finally {
      setIsSavingEvent(false);
    }
  };

  const renderEventCard = (
    ev: SpecialEventDetailItem,
    evIdx: number,
    options?: { inGroup?: boolean; indexInGroup?: number }
  ) => {
    const inGroup = Boolean(options?.inGroup);
    const cat = getSpecialEventCategoryMeta(ev.category);
    const unitMeta = getSpecialEventResponseUnitMeta(ev.responseUnit);
    const visMeta = getSpecialEventResultsVisibilityMeta(ev.resultsVisibility);
    const canViewResults = ev.canViewResults !== false;
    const canManageThis = ev.canManageThisEvent ?? effectiveCanEdit;
    const isSurvey = ev.mode === "survey";
    const isPoll = ev.mode === "date_poll";
    const isDraft = ev.status === "draft" || ev.publishState === "draft";
    const isScheduled = !isDraft && ev.publishState === "scheduled";
    const isUnpublished = isDraft || isScheduled;
    const isQuickUpdating = quickUpdatingEventId === ev.id;
    const myResp = ev.myHouseholdResponse;
    const myEditableCount = ev.myEditableCount ?? (ev.isMyHouseholdTarget ? 1 : 0);
    const myRespondedCount =
      ev.myRespondedCount ?? (myResp?.hasResponded ? 1 : 0);
    const isAllMyDone =
      myEditableCount > 1
        ? myRespondedCount >= myEditableCount
        : Boolean(myResp?.hasResponded);
    const isSurveyExpanded = Boolean(expandedSurveyMap[ev.id]);
    const isFocused = focusEventId === ev.id;
    const paymentCfg = sanitizeSpecialEventPaymentConfig(ev.paymentConfig);
    const collectionEval = resolveSpecialEventPaymentCollectionState({
      status: ev.status,
      publishState: ev.publishState,
      mode: ev.mode,
      useFeeCalculation: ev.useFeeCalculation,
      paymentConfig: paymentCfg,
    });
    const isFeeEvent = ev.useFeeCalculation && !isPoll;
    const isDeadlinePassedWhileOpen =
      !isUnpublished &&
      ev.status === "open" &&
      Boolean(ev.deadlineDate && ev.deadlineDate < todayJstKey);
    const editableSetForCard = new Set(
      ev.myEditableHouseholdKeys && ev.myEditableHouseholdKeys.length > 0
        ? ev.myEditableHouseholdKeys
        : myResp
        ? [myResp.householdKey]
        : []
    );
    const myPayableTargets =
      isFeeEvent && !isUnpublished
        ? ev.households.filter(
            (hh) =>
              editableSetForCard.has(hh.householdKey) &&
              hh.hasResponded &&
              hh.totalFeeAmount > 0 &&
              (isSurvey || hh.overallState === "attending")
          )
        : [];
    const myUnpaidFeeSum = myPayableTargets
      .filter((hh) => hh.paymentStatus === "unpaid")
      .reduce((sum, hh) => sum + Math.max(0, hh.totalFeeAmount), 0);
    const myHasUnpaid = myUnpaidFeeSum > 0;
    const myHasReported = myPayableTargets.some(
      (hh) => hh.paymentStatus === "reported"
    );
    const isConfirmingArchiveThis = confirmArchiveEventId === ev.id;
    const uncollectedAmount = isFeeEvent
      ? Math.max(0, ev.summary.expectedFeeTotal - ev.summary.paidFeeTotal)
      : 0;
    const responseRatio =
      canViewResults && ev.summary.activeTargetHouseholdCount > 0
        ? Math.min(
            100,
            Math.round(
              (ev.summary.respondedHouseholdCount /
                ev.summary.activeTargetHouseholdCount) *
                100
            )
          )
        : 0;

    return (
      <article
        key={ev.id}
        id={`spev-card-${ev.id}`}
        className={cn(
          "bg-card overflow-hidden",
          inGroup
            ? "rounded-xl border shadow-2xs"
            : "rounded-2xl border shadow-xs",
          isFocused ? "border-2 border-teal-500" : "border-border"
        )}
      >
        {/* ━━ A-3 上帯ダークキャップ（くくり内サブカード時はすっきり帯） ━━ */}
        <div
          className={cn(
            inGroup
              ? "px-3.5 py-2.5 bg-slate-900 text-slate-50 border-b-[3px] space-y-1.5"
              : "px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] space-y-1.5",
            isDraft
              ? "border-slate-500"
              : isScheduled
              ? "border-sky-500"
              : ev.status === "archived"
              ? "border-slate-600"
              : ev.status === "closed"
              ? "border-amber-500"
              : isSurvey
              ? "border-primary"
              : isPoll
              ? "border-amber-500"
              : "border-teal-500"
          )}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {inGroup && options?.indexInGroup !== undefined && (
                <span className="px-1.5 py-0.5 rounded-md bg-primary text-primary-foreground text-[10px] font-black tabular-nums">
                  #{options.indexInGroup}
                </span>
              )}
              {isSurvey ? (
                <>
                  <span className="px-2 py-0.5 rounded-md bg-primary/20 border border-primary/40 text-[10px] font-black text-blue-100">
                    📋 単純アンケート
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[10px] font-black text-slate-100">
                    {unitMeta.icon} {unitMeta.shortLabel}
                  </span>
                </>
              ) : (
                <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[10px] font-black text-white">
                  {cat.icon} {cat.label}
                </span>
              )}
              {isPoll && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500 text-slate-950 text-[10px] font-black">
                  🗳️ 日程調整
                </span>
              )}
              {(() => {
                const targetMeta = formatSpecialEventTargetAudienceSummary({
                  mode: ev.mode,
                  responseUnit: ev.responseUnit,
                  includeStaff: ev.includeStaff,
                  includePlayers: ev.includePlayers,
                });
                if (
                  !targetMeta.compactBadgeLabel ||
                  (isSurvey && ev.responseUnit === "player")
                ) {
                  return null;
                }
                return (
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-md border text-[10px] font-black",
                      targetMeta.tone === "parents_only" ||
                        targetMeta.tone === "parents_and_staff"
                        ? "bg-indigo-500/20 border-indigo-400/40 text-indigo-200"
                        : "bg-sky-500/20 border-sky-400/40 text-sky-200"
                    )}
                  >
                    {targetMeta.compactBadgeLabel}
                  </span>
                );
              })()}
              {ev.resultsVisibility !== "all" && (
                <span
                  className={cn(
                    "px-2 py-0.5 rounded-md text-[10px] font-black border",
                    ev.resultsVisibility === "selected_members"
                      ? "bg-rose-500/20 border-rose-400/40 text-rose-200"
                      : "bg-amber-500/20 border-amber-400/40 text-amber-200"
                  )}
                >
                  {visMeta.icon} {visMeta.shortLabel}
                </span>
              )}
              {isFeeEvent &&
                (paymentCfg.allowedMethods.includes("paypay") ? (
                  <span className="px-2 py-0.5 rounded-md bg-[#FF0033] text-white text-[10px] font-black">
                    📱 PayPay対応
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md bg-slate-700 text-amber-300 border border-amber-400/40 text-[10px] font-black">
                    💰 集金あり
                  </span>
                ))}
              {isDraft ? (
                <span className="px-2 py-0.5 rounded-md bg-slate-600 text-white text-[10px] font-black">
                  📝 下書き（非公開）
                </span>
              ) : isScheduled ? (
                <span className="px-2 py-0.5 rounded-md bg-sky-500 text-slate-950 text-[10px] font-black tabular-nums">
                  🗓️ 公開予約 {ev.publishDateLabel || ev.publishDate}〜
                </span>
              ) : ev.status === "open" ? (
                <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-black">
                  受付中
                </span>
              ) : ev.status === "closed" ? (
                <span className="px-2 py-0.5 rounded-md bg-amber-500 text-slate-950 text-[10px] font-black">
                  {isFeeEvent ? "💰 締切・集金中" : "🔒 回答締切"}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-md bg-slate-700 text-slate-200 text-[10px] font-black">
                  📦 終了
                </span>
              )}
            </div>

            {/* 自分の世帯・家族の回答／支払いステータスバッジ（公開済みのみ） */}
            {isUnpublished ? (
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black border bg-slate-800 text-slate-300 border-slate-700">
                🔒 管理者・作成者のみ表示
              </span>
            ) : ev.status === "closed" &&
              isFeeEvent &&
              myPayableTargets.length > 0 ? (
              <span
                className={cn(
                  "px-2.5 py-0.5 rounded-full text-[10px] font-black border tabular-nums",
                  myHasUnpaid
                    ? "bg-amber-500 text-slate-950 border-amber-400"
                    : myHasReported
                    ? "bg-sky-500/20 text-sky-200 border-sky-400/40"
                    : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                )}
              >
                {myHasUnpaid
                  ? `💰 要支払 ¥${myUnpaidFeeSum.toLocaleString()}`
                  : myHasReported
                  ? "⏳ 支払申告済"
                  : "✅ 支払確認済"}
              </span>
            ) : ev.isMyHouseholdTarget && myResp ? (
              <span
                className={cn(
                  "px-2.5 py-0.5 rounded-full text-[10px] font-black border",
                  !isAllMyDone
                    ? "bg-amber-500 text-slate-950 border-amber-400"
                    : isSurvey || myResp.overallState === "attending"
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                )}
              >
                {myEditableCount > 1
                  ? isAllMyDone
                    ? `✅ 回答済（${myRespondedCount}/${myEditableCount}名）`
                    : myRespondedCount > 0
                    ? `⚡ 回答 ${myRespondedCount}/${myEditableCount}名`
                    : `⚡ 未回答（${myEditableCount}名）`
                  : !myResp.hasResponded
                  ? "⚡ 未回答"
                  : isSurvey
                  ? `✅ 回答済（${myResp.householdLabel}）${
                      ev.useFeeCalculation && myResp.totalFeeAmount > 0
                        ? ` / ${myResp.totalFeeAmount.toLocaleString()}円`
                        : ""
                    }`
                  : myResp.overallState === "attending"
                  ? isPoll
                    ? `✅ 回答済（${myResp.householdLabel}）`
                    : `✅ 出席 ${myResp.totalHeadcount}名${
                        ev.useFeeCalculation
                          ? ` / ${myResp.totalFeeAmount.toLocaleString()}円`
                          : ""
                      }`
                  : "回答済（欠席）"}
              </span>
            ) : (() => {
              const targetMeta = formatSpecialEventTargetAudienceSummary({
                mode: ev.mode,
                responseUnit: ev.responseUnit,
                includeStaff: ev.includeStaff,
                includePlayers: ev.includePlayers,
              });
              if (targetMeta.tone === "all") return null;
              return (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black border bg-slate-800 text-slate-300 border-slate-700">
                  {targetMeta.nonTargetBadgeLabel}
                </span>
              );
            })()}
          </div>

          <div className="flex items-start justify-between gap-2">
            <h2 className="text-sm sm:text-base font-black text-white leading-snug">
              {ev.title}
            </h2>
            {canManageThis && (
              <button
                type="button"
                onClick={() => {
                  setEditingEvent(ev);
                  setEditorInitialMode(ev.mode);
                  setEditorInitialGroupTitle(ev.groupTitle);
                  setIsEditorOpen(true);
                }}
                className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[10px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Edit3 className="w-3 h-3" />
                <span>編集</span>
              </button>
            )}
          </div>
        </div>

        {/* ━━ ボディ ━━ */}
        <div className={cn("space-y-3 bg-card", inGroup ? "p-3.5" : "p-4")}>
          {/* 下書き・公開予約中の管理バナー（管理者・作成者のみ） */}
          {isUnpublished && (
            <div
              className={cn(
                "rounded-xl border p-3 space-y-2",
                isDraft
                  ? "bg-muted/50 border-border"
                  : "bg-sky-500/8 border-sky-500/35"
              )}
            >
              <div className="space-y-0.5">
                <p
                  className={cn(
                    "text-xs font-black",
                    isDraft
                      ? "text-foreground"
                      : "text-sky-800 dark:text-sky-300"
                  )}
                >
                  {isDraft
                    ? "📝 下書きモード（メンバー非公開）"
                    : `🗓️ 公開予約中：${ev.publishDateLabel || ev.publishDate} 0:00 に自動公開`}
                </p>
                <p className="text-[10.5px] font-bold text-muted-foreground leading-relaxed">
                  {isDraft
                    ? "現在は管理者・作成者のみ表示されています。内容を確認のうえ、準備ができたら公開してください。"
                    : "公開開始日になるまでは管理者・作成者のみ表示されます。予定より早く公開したい場合は「今すぐ公開する」から切り替えられます。"}
                </p>
              </div>
              {canManageThis && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={isQuickUpdating}
                    onClick={() =>
                      void handleQuickStatusChange(ev, "open", {
                        clearPublishDate: true,
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 disabled:opacity-60 text-primary-foreground text-[11px] font-black inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                  >
                    {isQuickUpdating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <span>🚀</span>
                    )}
                    <span>今すぐ公開する</span>
                  </button>
                  {isScheduled && (
                    <button
                      type="button"
                      disabled={isQuickUpdating}
                      onClick={() => void handleQuickStatusChange(ev, "draft")}
                      className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-60 text-foreground text-[11px] font-black cursor-pointer"
                    >
                      下書きに戻す
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 公開中で回答期限経過時の締切切替ガイド（管理者・作成者のみ） */}
          {isDeadlinePassedWhileOpen && canManageThis && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
              <div className="space-y-0.5">
                <p className="text-xs font-black text-amber-900 dark:text-amber-200">
                  ⏰ 最終回答期限（{ev.deadlineDateLabel || ev.deadlineDate}）が経過しました
                </p>
                <p className="text-[10.5px] font-bold text-amber-900/85 dark:text-amber-200/85 leading-relaxed">
                  {isFeeEvent
                    ? "回答がそろったら「回答を締切る（集金期間へ）」を押して、集金期間に切り替えられます。"
                    : "回答がそろったら「回答を締切る」へ切り替えられます。"}
                </p>
              </div>
              <button
                type="button"
                disabled={isQuickUpdating}
                onClick={() => void handleQuickStatusChange(ev, "closed")}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-slate-950 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer shadow-2xs"
              >
                {isQuickUpdating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Lock className="w-3.5 h-3.5" />
                )}
                <span>
                  {isFeeEvent
                    ? "回答を締切る（集金期間へ）"
                    : "回答を締切る"}
                </span>
              </button>
            </div>
          )}

          {/* 締切・集金期間中バナー */}
          {!isUnpublished && ev.status === "closed" && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/8 p-3 space-y-2">
              <div className="space-y-0.5">
                <p className="text-xs font-black text-amber-900 dark:text-amber-200">
                  {isFeeEvent
                    ? "💰 回答締切済・集金期間中"
                    : "🔒 回答受付は締め切りました"}
                </p>
                <p className="text-[10.5px] font-bold text-muted-foreground leading-relaxed tabular-nums">
                  {isFeeEvent
                    ? collectionEval.collectionPeriodLabel
                      ? `集金期間: ${collectionEval.collectionPeriodLabel} ／ ご参加・お申し込みの方は下のパネルからPayPay送金・支払申告してください`
                      : "ご参加・お申し込みの方は下のパネルからPayPay送金・支払申告してください（回答内容の変更は幹事へご連絡ください）"
                    : "一般メンバーの回答変更をロックしています（修正が必要な場合は幹事へご連絡ください）"}
                </p>
              </div>

              {canManageThis && (
                isConfirmingArchiveThis ? (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 space-y-2">
                    <p className="text-[11px] font-black text-rose-800 dark:text-rose-200 tabular-nums">
                      ⚠️ 未受領が ¥{uncollectedAmount.toLocaleString()} 残っています。終了にしますか？
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isQuickUpdating}
                        onClick={() => void handleQuickStatusChange(ev, "archived")}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-[11px] font-black cursor-pointer"
                      >
                        終了を確定
                      </button>
                      <button
                        type="button"
                        disabled={isQuickUpdating}
                        onClick={() => setConfirmArchiveEventId(null)}
                        className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-[11px] font-black cursor-pointer"
                      >
                        戻る
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={isQuickUpdating}
                      onClick={() => requestArchiveEvent(ev)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0f172a] hover:bg-slate-800 disabled:opacity-60 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>📦</span>
                      <span>
                        {isFeeEvent ? "集金完了・終了にする" : "終了にする"}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isQuickUpdating}
                      onClick={() => void handleQuickStatusChange(ev, "open")}
                      className="px-2.5 py-1.5 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-60 text-foreground text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>🔓</span>
                      <span>回答受付を再開</span>
                    </button>
                    {isFeeEvent && canViewResults && (
                      <button
                        type="button"
                        onClick={() => {
                          setSummaryModalInitialTab("share");
                          setSummaryModalInitialShareTemplate("collection");
                          setSummaryModalEventId(ev.id);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#06C755] hover:bg-[#05b34c] text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        <span>集金リマインドをLINE送信</span>
                      </button>
                    )}
                  </div>
                )
              )}
            </div>
          )}

          {/* 終了済みバナー */}
          {!isUnpublished && ev.status === "archived" && (
            <div className="rounded-xl border border-border bg-muted/45 p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-xs font-black text-foreground">
                  📦 この行事・アンケートは終了しました
                </p>
                <p className="text-[10.5px] font-bold text-muted-foreground">
                  {isFeeEvent
                    ? "行事・集金ともに完了しています。"
                    : "過去の履歴として保存されています。"}
                </p>
              </div>
              {canManageThis && (
                <button
                  type="button"
                  disabled={isQuickUpdating}
                  onClick={() => void handleQuickStatusChange(ev, "closed")}
                  className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-60 text-foreground text-[11px] font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <span>↩️</span>
                  <span>
                    {isFeeEvent ? "締切・集金中へ戻す" : "締切済へ戻す"}
                  </span>
                </button>
              )}
            </div>
          )}
          {/* 日時・会場＆Googleマップ（単純アンケート時は非表示） */}
          {ev.mode === "rsvp" ? (
            <div className="space-y-2 text-xs">
              <div className="p-2.5 rounded-xl bg-muted/35 border border-border flex items-center gap-2">
                <Calendar className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-muted-foreground block">
                    開催日時
                  </span>
                  <span className="font-black text-foreground">
                    {ev.eventDateLabel || ev.eventDate || "日程調整中"}{" "}
                    {ev.timeRangeLabel}
                  </span>
                </div>
              </div>

              <SpecialEventLocationMapCard
                location={ev.location}
                locationUrl={ev.locationUrl}
                venueSiteUrl={ev.venueSiteUrl}
                embedMapUrl={ev.embedMapUrl}
                eager={evIdx === 0 || isFocused}
              />
            </div>
          ) : ev.mode === "date_poll" ? (
            /* 候補日ランキング表示 ＋ 会場予定マップ */
            <div className="space-y-2.5">
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-foreground flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-amber-600" />
                    <span>
                      {canViewResults ? "候補日の回答状況" : "候補日一覧"}
                    </span>
                  </span>
                  {canManageThis &&
                    ev.summary.candidateSummaries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFinalizingEventId(ev.id)}
                        className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-[10px] font-black inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Crown className="w-3 h-3" />
                        <span>開催日を決定して本出欠へ</span>
                      </button>
                    )}
                </div>

                <div className="space-y-1.5">
                  {ev.summary.candidateSummaries.map((cs) => (
                    <div
                      key={cs.id}
                      className={cn(
                        "p-2.5 rounded-xl border bg-card flex items-center justify-between gap-2",
                        canViewResults && cs.isTopCandidate
                          ? "border-amber-500 shadow-2xs"
                          : "border-border"
                      )}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {canViewResults && cs.isTopCandidate && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-500 text-slate-950 text-[9.5px] font-black">
                              👑 最多
                            </span>
                          )}
                          <span className="text-xs font-black text-foreground">
                            {cs.dateLabel}
                          </span>
                          <span className="text-[10.5px] font-bold text-muted-foreground tabular-nums">
                            {buildSpecialEventTimeRangeLabel(
                              cs.startTime,
                              cs.endTime
                            )}
                          </span>
                        </div>
                        {cs.note && (
                          <p className="text-[10px] font-bold text-muted-foreground mt-0.5">
                            {cs.note}
                          </p>
                        )}
                      </div>
                      {canViewResults ? (
                        <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-black tabular-nums">
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                            ◯{cs.okCount}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300">
                            △{cs.maybeCount}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                            ×{cs.ngCount}
                          </span>
                        </div>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-muted border border-border text-[10px] font-bold text-muted-foreground shrink-0">
                          🔒 集計非公開
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {(ev.location || ev.locationUrl || ev.venueSiteUrl) && (
                <SpecialEventLocationMapCard
                  location={ev.location}
                  locationUrl={ev.locationUrl}
                  venueSiteUrl={ev.venueSiteUrl}
                  embedMapUrl={ev.embedMapUrl}
                  locationLabel="会場予定・お店"
                  eager={evIdx === 0 || isFocused}
                />
              )}
            </div>
          ) : null}

          {/* 対象範囲・2段階回答期限（中間・最終日）＆ 会費チップ */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            {(() => {
              const targetMeta = formatSpecialEventTargetAudienceSummary({
                mode: ev.mode,
                responseUnit: ev.responseUnit,
                includeStaff: ev.includeStaff,
                includePlayers: ev.includePlayers,
              });
              return (
                <span
                  className={cn(
                    "px-2.5 py-1 rounded-lg border font-black",
                    targetMeta.tone === "player_only"
                      ? "bg-primary/10 text-primary border-primary/30"
                      : targetMeta.tone === "parents_only" ||
                        targetMeta.tone === "parents_and_staff"
                      ? "bg-indigo-500/12 text-indigo-800 dark:text-indigo-300 border-indigo-500/30"
                      : targetMeta.tone === "family_only"
                      ? "bg-sky-500/12 text-sky-800 dark:text-sky-300 border-sky-500/30"
                      : "bg-teal-500/10 text-teal-800 dark:text-teal-300 border-teal-500/30"
                  )}
                >
                  {targetMeta.icon} 対象: {targetMeta.fullLabel}
                </span>
              );
            })()}
            {ev.interimDeadlineDateLabel && (
              <span
                className={cn(
                  "px-2.5 py-1 rounded-lg border tabular-nums",
                  ev.interimDeadlineDate &&
                    ev.interimDeadlineDate < todayJstKey &&
                    ev.deadlineDateLabel
                    ? "bg-muted text-muted-foreground border-border font-bold"
                    : "bg-sky-500/12 text-sky-800 dark:text-sky-300 border border-sky-500/30 font-black"
                )}
              >
                {ev.interimDeadlineDate &&
                ev.interimDeadlineDate < todayJstKey &&
                ev.deadlineDateLabel
                  ? `📌 中間期限: ${ev.interimDeadlineDateLabel}（経過）`
                  : `📌 中間回答期限: ${ev.interimDeadlineDateLabel} まで`}
              </span>
            )}
            {ev.deadlineDateLabel && (
              <span className="px-2.5 py-1 rounded-lg bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-500/30 font-black tabular-nums">
                ⏰ 最終回答期限: {ev.deadlineDateLabel} まで
              </span>
            )}
            {isFeeEvent && collectionEval.collectionPeriodLabel ? (
              <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 font-black tabular-nums">
                💰{" "}
                {paymentCfg.paymentStartDate && paymentCfg.paymentDueDate
                  ? "集金期間"
                  : paymentCfg.paymentStartDate
                  ? "集金開始"
                  : "支払期限"}
                : {collectionEval.collectionPeriodLabel}
              </span>
            ) : isFeeEvent &&
              paymentCfg.paymentCollectionTiming === "after_deadline" ? (
              <span className="px-2.5 py-1 rounded-lg bg-sky-500/12 text-sky-800 dark:text-sky-300 border border-sky-500/30 font-black">
                💰 締切後に集金開始
              </span>
            ) : null}
            {ev.mode === "rsvp" &&
              ev.useFeeCalculation &&
              ev.feeTiers
                .filter((t) => t.enabled)
                .map((t) => (
                  <span
                    key={t.id}
                    className="px-2 py-1 rounded-lg bg-muted/50 border border-border font-bold text-foreground"
                  >
                    {t.label}:{" "}
                    <strong className="font-black">
                      {t.amount === 0
                        ? "無料"
                        : `${t.amount.toLocaleString()}円`}
                    </strong>
                  </span>
                ))}
          </div>

          {/* ⚠️ 注意事項・特記事項（入力時のみ常時強調表示） */}
          <ImportantNoticeBanner notice={ev.importantNotice} />

          {/* 📝 ご案内・連絡事項 */}
          {ev.description && (
            <div className="p-3 rounded-xl bg-muted/30 border border-border space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-black text-muted-foreground">
                <FileText className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                <span>ご案内・連絡事項</span>
              </div>
              <p className="text-xs font-bold text-foreground/90 whitespace-pre-wrap leading-relaxed">
                {ev.description}
              </p>
            </div>
          )}

          {/* 🔒 結果非公開時（参照権限がないメンバー向け）のプライバシー案内パネル */}
          {!canViewResults && (
            <div
              className={cn(
                "rounded-xl border p-3 flex items-start gap-2.5 text-xs",
                ev.resultsVisibility === "selected_members"
                  ? "bg-rose-500/8 border-rose-500/30 text-rose-800 dark:text-rose-200"
                  : "bg-amber-500/8 border-amber-500/30 text-amber-900 dark:text-amber-200"
              )}
            >
              {ev.resultsVisibility === "selected_members" ? (
                <Lock className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              ) : (
                <Shield className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5 min-w-0">
                <p className="font-black">
                  {ev.resultsVisibility === "selected_members"
                    ? "結果・集計は作成者と指定メンバーのみ閲覧可"
                    : "結果・集計は管理者・幹事のみ閲覧可"}
                </p>
                <p className="text-[11px] font-bold opacity-90 leading-relaxed">
                  プライバシー保護のため、他メンバーの回答内容や集計結果は非公開です。
                  {isSurvey && ev.questions.length > 0
                    ? `（全${ev.questions.length}問・ご自身の回答入力・修正は下のボタンから行えます）`
                    : "（ご自身の回答入力・修正は下のボタンから行えます）"}
                </p>
              </div>
            </div>
          )}

          {/* 単純アンケート進捗サマリーバー（閲覧権限あり時のみ表示） */}
          {canViewResults && isSurvey && (
            <div className="rounded-xl border border-border bg-muted/25 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-black text-foreground flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-primary" />
                  <span>
                    回答進捗:{" "}
                    <strong className="text-primary tabular-nums">
                      {ev.summary.respondedHouseholdCount} /{" "}
                      {ev.summary.activeTargetHouseholdCount}{" "}
                      {unitMeta.countSuffix}
                    </strong>
                  </span>
                </span>
                <span className="text-[10.5px] font-black text-muted-foreground tabular-nums">
                  {responseRatio}% ・ 全{ev.questions.length}問
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-muted border border-border overflow-hidden">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${responseRatio}%` }}
                />
              </div>
              {ev.useFeeCalculation && (
                <div className="pt-1 border-t border-border/60 flex flex-wrap items-center justify-between gap-2 text-[11px] font-black">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Coins className="w-3.5 h-3.5 text-amber-600" />
                    <span>集金予定総額 / 受領済</span>
                  </span>
                  <span className="text-foreground tabular-nums flex items-center gap-1.5 flex-wrap">
                    <span>
                      {ev.summary.expectedFeeTotal.toLocaleString()}円
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-400">
                      （済 {ev.summary.paidFeeTotal.toLocaleString()}円）
                    </span>
                    {canManageThis && ev.summary.reportedHouseholdCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40 text-[10px]">
                        確認待ち {ev.summary.reportedHouseholdCount}件
                      </span>
                    )}
                  </span>
                </div>
              )}
              {ev.resultsVisibility === "selected_members" && (
                <p className="text-[10px] font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1">
                  <Lock className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    閲覧可: 作成者
                    {ev.createdByName ? `（${ev.createdByName}）` : ""}
                    {ev.resultViewerNames.length > 0
                      ? `・${ev.resultViewerNames.join("・")}`
                      : "のみ"}
                  </span>
                </p>
              )}
            </div>
          )}

          {/* リアルタイム人数＆区分内訳サマリー（本出欠モード・閲覧権限あり時のみ） */}
          {canViewResults && ev.mode === "rsvp" && (
            <div className="rounded-xl border border-border bg-muted/25 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <span className="text-xs font-black text-foreground">
                    現在の参加予定:
                  </span>
                  <span className="text-base font-black text-teal-700 dark:text-teal-300 tabular-nums">
                    計 {ev.summary.totalHeadcount}名
                  </span>
                  {ev.summary.companionCount > 0 && (
                    <span className="text-[10.5px] font-bold text-muted-foreground">
                      （うち兄弟・同伴家族 {ev.summary.companionCount}名）
                    </span>
                  )}
                </div>
                <span className="text-[10.5px] font-black text-muted-foreground tabular-nums">
                  回答 {ev.summary.respondedHouseholdCount}/
                  {ev.summary.activeTargetHouseholdCount} 世帯
                </span>
              </div>

              {/* 区分別バッジ */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {ev.summary.tierTotals.map((t) => (
                  <div
                    key={t.tierId}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-card flex items-center justify-between gap-1 text-[11px]"
                  >
                    <span className="font-bold text-muted-foreground truncate">
                      {t.label}
                    </span>
                    <span className="font-black text-foreground shrink-0 tabular-nums">
                      {t.totalCount}名
                    </span>
                  </div>
                ))}
              </div>

              {ev.useFeeCalculation && (
                <div className="pt-1 border-t border-border/60 flex flex-wrap items-center justify-between gap-2 text-[11px] font-black">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Coins className="w-3.5 h-3.5 text-amber-600" />
                    <span>会費予定総額 / 集金済</span>
                  </span>
                  <span className="text-foreground tabular-nums flex items-center gap-1.5 flex-wrap">
                    <span>
                      {ev.summary.expectedFeeTotal.toLocaleString()}円
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-400">
                      （済 {ev.summary.paidFeeTotal.toLocaleString()}円）
                    </span>
                    {canManageThis && ev.summary.reportedHouseholdCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40 text-[10px]">
                        確認待ち {ev.summary.reportedHouseholdCount}件
                      </span>
                    )}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* アンケート簡易プレビュー折りたたみ（閲覧権限あり時のみ） */}
          {canViewResults && ev.summary.questionSummaries.length > 0 && (
            <div className="rounded-xl border border-border bg-card overflow-hidden">
              <button
                type="button"
                onClick={() =>
                  setExpandedSurveyMap((prev) => ({
                    ...prev,
                    [ev.id]: !prev[ev.id],
                  }))
                }
                className="w-full px-3 py-2 bg-muted/35 hover:bg-muted/60 flex items-center justify-between text-xs font-black text-foreground cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {isSurvey ? (
                    <ClipboardList className="w-3.5 h-3.5 text-primary" />
                  ) : (
                    <Utensils className="w-3.5 h-3.5 text-amber-600" />
                  )}
                  <span>
                    アンケート集計を見る（
                    {ev.summary.questionSummaries.length}問）
                  </span>
                </span>
                {isSurveyExpanded ? (
                  <ChevronUp className="w-4 h-4 text-muted-foreground" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-muted-foreground" />
                )}
              </button>

              {isSurveyExpanded && (
                <div className="p-3 space-y-2.5 border-t border-border">
                  {ev.summary.questionSummaries.map((qs) => (
                    <div key={qs.questionId} className="space-y-1">
                      <p className="text-[11px] font-black text-foreground">
                        ・{qs.title}
                      </p>
                      {qs.type === "text" ? (
                        <p className="text-[10.5px] font-bold text-muted-foreground pl-3">
                          記述回答: {qs.textAnswers.length}件
                        </p>
                      ) : (
                        <div className="space-y-1.5 pl-3">
                          <div className="flex flex-wrap gap-1.5">
                            {qs.optionCounts.map((oc) => (
                              <span
                                key={oc.option}
                                className="px-2 py-0.5 rounded-md bg-muted border border-border text-[10.5px] font-bold text-foreground"
                              >
                                {oc.option}:{" "}
                                <strong className="font-black text-primary">
                                  {oc.count}
                                </strong>
                              </span>
                            ))}
                          </div>
                          {qs.textAnswers.length > 0 && (
                            <div className="pl-2 border-l-2 border-amber-500/60 space-y-0.5">
                              {qs.textAnswers.map((ta, tIdx) => (
                                <p
                                  key={tIdx}
                                  className="text-[10px] font-bold text-muted-foreground leading-snug"
                                >
                                  <span className="font-black text-amber-800 dark:text-amber-300">
                                    ✏️ {ta.householdLabel}
                                    {ta.option ? `（${ta.option}）` : ""}:{" "}
                                  </span>
                                  <span className="text-foreground">
                                    {ta.text}
                                  </span>
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* メインアクションボタン */}
          {isUnpublished ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={!canManageThis}
                onClick={() => {
                  setEditingEvent(ev);
                  setEditorInitialMode(ev.mode);
                  setEditorInitialGroupTitle(ev.groupTitle);
                  setIsEditorOpen(true);
                }}
                className="h-11 px-4 rounded-xl border border-border bg-card hover:bg-muted active:scale-[0.99] disabled:opacity-50 text-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
              >
                <Edit3 className="w-4 h-4 text-primary" />
                <span>内容を編集・公開設定を変更</span>
              </button>
              <button
                type="button"
                disabled={!canManageThis || isQuickUpdating}
                onClick={() =>
                  void handleQuickStatusChange(ev, "open", {
                    clearPublishDate: true,
                  })
                }
                className="h-11 px-4 rounded-xl bg-primary hover:bg-primary/90 active:scale-[0.99] disabled:opacity-50 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
              >
                {isQuickUpdating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>今すぐチーム全員へ公開する</span>
              </button>
            </div>
          ) : (
            (() => {
              const isLockedForViewer = ev.status !== "open" && !canManageThis;
              const canViewLockedOwnAnswer =
                isLockedForViewer &&
                ev.isMyHouseholdTarget &&
                (isAllMyDone || myRespondedCount > 0);
              const isRespondDisabled =
                !effectiveCanRespond ||
                ev.households.length === 0 ||
                (ev.status === "open"
                  ? !ev.isMyHouseholdTarget && !canManageThis
                  : !canManageThis && !canViewLockedOwnAnswer);

              const respondButtonLabel =
                ev.status !== "open"
                  ? canManageThis
                    ? "代理入力・回答修正（幹事）"
                    : !ev.isMyHouseholdTarget
                    ? isSurvey && ev.responseUnit === "player"
                      ? "在籍選手のみ対象"
                      : "選手・保護者ご家庭のみ対象"
                    : canViewLockedOwnAnswer
                    ? ev.status === "archived"
                      ? "自分の回答を確認する（終了）"
                      : "自分の回答を確認する（締切済）"
                    : ev.status === "archived"
                    ? "受付終了"
                    : "回答受付は締切りました"
                  : !ev.isMyHouseholdTarget
                  ? canManageThis
                    ? isSurvey && ev.responseUnit !== "household"
                      ? "代理入力（メンバーを選択）"
                      : "代理入力（世帯を選択）"
                    : isSurvey && ev.responseUnit === "player"
                    ? "在籍選手のみ対象"
                    : "選手・保護者ご家庭のみ対象"
                  : isAllMyDone
                  ? "回答を確認・変更する"
                  : myEditableCount > 1 && myRespondedCount > 0
                  ? `続きを回答する（残${myEditableCount - myRespondedCount}名）`
                  : isSurvey
                  ? "アンケートに回答する"
                  : isPoll
                  ? "候補日・アンケートを回答"
                  : "出欠・同伴・アンケートを回答";

              return (
                <div className="space-y-2 pt-1">
                  <div
                    className={cn(
                      "grid gap-2",
                      canViewResults ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"
                    )}
                  >
                    <button
                      type="button"
                      disabled={isRespondDisabled}
                      onClick={() => {
                        setRespondingEventId(ev.id);
                        setRespondingHouseholdKey(
                          myResp?.householdKey ||
                            ev.myEditableHouseholdKeys?.[0] ||
                            ev.households[0]?.householdKey ||
                            myHouseholdKey
                        );
                      }}
                      className={cn(
                        "h-11 px-4 rounded-xl active:scale-[0.99] disabled:opacity-50 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer",
                        ev.status !== "open" && !canManageThis
                          ? "border border-border bg-muted/60 hover:bg-muted text-foreground shadow-2xs"
                          : "bg-primary hover:bg-primary/90 text-primary-foreground shadow-xs"
                      )}
                    >
                      {ev.status !== "open" && !canManageThis ? (
                        <Lock className="w-4 h-4 text-muted-foreground shrink-0" />
                      ) : canManageThis && ev.status !== "open" ? (
                        <Edit3 className="w-4 h-4 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      )}
                      <span>{respondButtonLabel}</span>
                    </button>

                    {canViewResults && (
                      <button
                        type="button"
                        onClick={() => {
                          setSummaryModalInitialTab("households");
                          setSummaryModalInitialShareTemplate(undefined);
                          setSummaryModalEventId(ev.id);
                        }}
                        className="h-11 px-4 rounded-xl border border-border bg-card hover:bg-muted active:scale-[0.99] text-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
                      >
                        <ClipboardList className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                        <span>
                          {isSurvey && !ev.useFeeCalculation
                            ? "回答一覧・集計・LINE共有"
                            : "回答一覧・集金・LINE共有"}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* 受付中の管理者向けワンタップ切替行（締切・集金期間へ / 終了へ） */}
                  {ev.status === "open" &&
                    canManageThis &&
                    (isConfirmingArchiveThis ? (
                      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 space-y-2">
                        <p className="text-[11px] font-black text-rose-800 dark:text-rose-200 tabular-nums">
                          ⚠️ 未受領が ¥{uncollectedAmount.toLocaleString()} 残っています。終了にしますか？
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isQuickUpdating}
                            onClick={() =>
                              void handleQuickStatusChange(ev, "archived")
                            }
                            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-[11px] font-black cursor-pointer"
                          >
                            終了を確定
                          </button>
                          <button
                            type="button"
                            disabled={isQuickUpdating}
                            onClick={() => setConfirmArchiveEventId(null)}
                            className="px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-[11px] font-black cursor-pointer"
                          >
                            戻る
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                        <button
                          type="button"
                          disabled={isQuickUpdating}
                          onClick={() =>
                            void handleQuickStatusChange(ev, "closed")
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-60 text-amber-900 dark:text-amber-200 text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>{isFeeEvent ? "💰" : "🔒"}</span>
                          <span>
                            {isFeeEvent
                              ? "回答締切・集金期間へ"
                              : "回答を締切る"}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isQuickUpdating}
                          onClick={() => requestArchiveEvent(ev)}
                          className="px-2.5 py-1.5 rounded-lg border border-border bg-muted/50 hover:bg-muted disabled:opacity-60 text-muted-foreground text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>📦</span>
                          <span>終了にする</span>
                        </button>
                      </div>
                    ))}
                </div>
              );
            })()
          )}

          {myPayableTargets.length > 0 && (
            <SpecialEventPayPayPanel
              event={ev}
              targets={myPayableTargets}
              submittingKey={reportingPaymentKey}
              onReportPayment={handleReportPayment}
            />
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="flex flex-col flex-1">
      <LiffHeader />

      <div className="p-4 space-y-4">
        <LiffPageHeader
          title="行事・アンケート"
          subtitle="忘年会・卒団式・日程調整・単純アンケート"
          icon={
            <span className="w-8 h-8 rounded-xl bg-teal-500/12 text-teal-600 dark:text-teal-400 border border-teal-500/25 flex items-center justify-center">
              <PartyPopper className="w-4 h-4" />
            </span>
          }
          shareData={{
            title: `${scoreTeamName} 行事・アンケート`,
            text: "忘年会・卒団式・チーム行事の出欠やアンケート回答はこちらから！",
          }}
          rightElement={
            effectiveCanEdit ? (
              <button
                type="button"
                onClick={() => openCreateModal("rsvp", null)}
                className="px-3 py-2 rounded-2xl bg-primary hover:bg-primary/90 active:scale-95 text-primary-foreground text-xs font-black inline-flex items-center gap-1 shadow-xs cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>新規作成</span>
              </button>
            ) : undefined
          }
        />

        {/* クイック作成バー（管理者・編集権限メンバー向け：行事 / 単純アンケートを1タップ起動） */}
        {effectiveCanEdit && (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => openCreateModal("survey", null)}
              className="h-10 px-3 rounded-2xl border border-primary/40 bg-card hover:bg-primary/5 active:scale-[0.99] text-primary text-xs font-black flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
            >
              <ClipboardList className="w-4 h-4 shrink-0" />
              <span>単純アンケート作成</span>
            </button>
            <button
              type="button"
              onClick={() => openCreateModal("rsvp", null)}
              className="h-10 px-3 rounded-2xl border border-teal-500/40 bg-card hover:bg-teal-500/5 active:scale-[0.99] text-teal-700 dark:text-teal-300 text-xs font-black flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
            >
              <PartyPopper className="w-4 h-4 shrink-0" />
              <span>行事・日程調整を作成</span>
            </button>
          </div>
        )}

        {/* 通常練習予定への相互案内バー */}
        <div className="rounded-2xl border border-border bg-card px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-2xs">
          <p className="text-[11px] font-bold text-muted-foreground">
            通常の練習・試合スケジュールとは別枠で出欠・アンケート（複数くくり対応）を集計できます
          </p>
          <Link
            href="/liff/schedule"
            className="px-2.5 py-1 rounded-xl border border-border bg-muted/40 hover:bg-muted text-[10.5px] font-black text-foreground shrink-0"
          >
            通常予定へ
          </Link>
        </div>

        {/* フィルタタブ（受付中 / 締切・集金 / 終了 / 下書き・予約 / すべて） */}
        {events.length > 0 && (
          <div className="flex items-center gap-1 p-1 rounded-2xl bg-muted border border-border overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setTabFilter("open");
                setConfirmArchiveEventId(null);
              }}
              className={cn(
                "flex-1 min-w-fit whitespace-nowrap py-2 px-2 rounded-xl text-[11px] sm:text-xs transition-all cursor-pointer tabular-nums",
                tabFilter === "open"
                  ? "bg-card text-foreground font-black border border-border shadow-xs"
                  : "text-muted-foreground font-bold"
              )}
            >
              受付中 ({openEventsCount})
            </button>
            <button
              type="button"
              onClick={() => {
                setTabFilter("closed");
                setConfirmArchiveEventId(null);
              }}
              className={cn(
                "flex-1 min-w-fit whitespace-nowrap py-2 px-2 rounded-xl text-[11px] sm:text-xs transition-all cursor-pointer inline-flex items-center justify-center gap-1 tabular-nums",
                tabFilter === "closed"
                  ? "bg-card text-amber-800 dark:text-amber-300 font-black border border-amber-500/45 shadow-xs"
                  : myUnpaidClosedCount > 0
                  ? "text-amber-800 dark:text-amber-300 font-black"
                  : "text-muted-foreground font-bold"
              )}
            >
              <span>締切・集金 ({closedEventsCount})</span>
              {myUnpaidClosedCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setTabFilter("archived");
                setConfirmArchiveEventId(null);
              }}
              className={cn(
                "flex-1 min-w-fit whitespace-nowrap py-2 px-2 rounded-xl text-[11px] sm:text-xs transition-all cursor-pointer tabular-nums",
                tabFilter === "archived"
                  ? "bg-card text-foreground font-black border border-border shadow-xs"
                  : "text-muted-foreground font-bold"
              )}
            >
              終了 ({archivedEventsCount})
            </button>
            {unpublishedEventsCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setTabFilter("unpublished");
                  setConfirmArchiveEventId(null);
                }}
                className={cn(
                  "flex-1 min-w-fit whitespace-nowrap py-2 px-2 rounded-xl text-[11px] sm:text-xs transition-all cursor-pointer tabular-nums",
                  tabFilter === "unpublished"
                    ? "bg-card text-sky-700 dark:text-sky-300 font-black border border-sky-500/40 shadow-xs"
                    : "text-muted-foreground font-bold"
                )}
              >
                下書き・予約 ({unpublishedEventsCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setTabFilter("all");
                setConfirmArchiveEventId(null);
              }}
              className={cn(
                "flex-1 min-w-fit whitespace-nowrap py-2 px-2 rounded-xl text-[11px] sm:text-xs transition-all cursor-pointer tabular-nums",
                tabFilter === "all"
                  ? "bg-card text-foreground font-black border border-border shadow-xs"
                  : "text-muted-foreground font-bold"
              )}
            >
              すべて ({events.length})
            </button>
          </div>
        )}

        {/* 読み込み・エラー・空状態・イベント／くくり一覧 */}
        {!hasLoaded && loadError ? (
          <LiffDataLoadErrorCard
            title="行事・アンケートを読み込めませんでした"
            onRetry={() => void loadEvents(true)}
            isRetrying={isLoading}
          />
        ) : isLoading && !hasLoaded ? (
          <div className="rounded-2xl border border-border bg-card p-8 flex flex-col items-center justify-center gap-2">
            <Loader2 className="w-6 h-6 text-primary animate-spin" />
            <span className="text-xs font-bold text-muted-foreground">
              行事・アンケートを読み込み中...
            </span>
          </div>
        ) : displayBlocks.length === 0 ? (
          <EmptyState
            icon={PartyPopper}
            title={
              events.length === 0
                ? "登録されている行事・アンケートはありません"
                : tabFilter === "open"
                ? "現在受付中の行事・アンケートはありません"
                : tabFilter === "closed"
                ? "締切・集金期間中の行事・アンケートはありません"
                : tabFilter === "archived"
                ? "終了した行事・アンケートはありません"
                : tabFilter === "unpublished"
                ? "下書き・公開予約中の行事・アンケートはありません"
                : "該当する行事・アンケートはありません"
            }
            description={
              events.length === 0
                ? "忘年会・卒団式・開催日調整のほか、世帯単位や選手・個人ごとの単純アンケート（複数くくりまとめ対応）もかんたんに作成・集計できます。"
                : tabFilter === "closed"
                ? "受付中のイベントを「回答を締切る（集金期間へ）」にするとこちらに表示され、メンバーの回答を変更ロックしたままPayPay集金を続けられます。"
                : "下のボタンから他のタブを表示したり、新しい行事・アンケートを作成できます。"
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {events.length > 0 && tabFilter !== "closed" && closedEventsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setTabFilter("closed")}
                    className="px-4 py-2.5 rounded-xl border border-amber-500/45 bg-amber-500/12 hover:bg-amber-500/20 text-amber-900 dark:text-amber-200 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>💰</span>
                    <span>締切・集金 ({closedEventsCount}件) を見る</span>
                  </button>
                )}
                {events.length > 0 && tabFilter !== "open" && openEventsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setTabFilter("open")}
                    className="px-4 py-2.5 rounded-xl border border-emerald-500/45 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>受付中 ({openEventsCount}件) を見る</span>
                  </button>
                )}
                {events.length > 0 && tabFilter !== "archived" && archivedEventsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setTabFilter("archived")}
                    className="px-4 py-2.5 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>📦</span>
                    <span>終了 ({archivedEventsCount}件) を見る</span>
                  </button>
                )}
                {effectiveCanEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => openCreateModal("survey", null)}
                      className="px-4 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                    >
                      <ClipboardList className="w-4 h-4" />
                      <span>単純アンケートを作成</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openCreateModal("rsvp", null)}
                      className="px-4 py-2.5 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-black inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>行事を作成</span>
                    </button>
                  </>
                )}
              </div>
            }
          />
        ) : (
          <div className="space-y-4">
            {displayBlocks.map((block, blockIdx) => {
              if (block.kind === "single") {
                return renderEventCard(block.event, blockIdx, {
                  inGroup: false,
                });
              }

              const isRenamingThis = renamingGroupTitle === block.groupTitle;

              return (
                <section
                  key={`group:${block.groupTitle}`}
                  className="rounded-2xl border-2 border-primary/35 bg-card shadow-xs overflow-hidden"
                >
                  {/* ━━ くくり（グループ）親ヘッダー A-3 上帯ダークキャップ ━━ */}
                  <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md bg-primary text-primary-foreground text-[10px] font-black inline-flex items-center gap-1">
                          <FolderOpen className="w-3 h-3" />
                          <span>くくり（{block.events.length}件）</span>
                        </span>
                        {block.unansweredByMeCount > 0 ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-black">
                            ⚡ 未回答 {block.unansweredByMeCount}件
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-black">
                            ✅ すべて回答済
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSharingGroupTitle(block.groupTitle)}
                          className="px-2.5 py-1 rounded-lg bg-[#06C755] hover:bg-[#05b34c] text-white text-[10px] font-black inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          <span>一括LINE案内</span>
                        </button>
                        {effectiveCanEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                openCreateModal("survey", block.groupTitle)
                              }
                              className="px-2.5 py-1 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-[10px] font-black inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>追加</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (isRenamingThis) {
                                  setRenamingGroupTitle(null);
                                } else {
                                  setRenamingGroupTitle(block.groupTitle);
                                  setRenameGroupDraft(block.groupTitle);
                                }
                              }}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer"
                              aria-label="くくり名を変更"
                              title="くくり名を変更・解除"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <h2 className="text-base font-black text-white leading-snug">
                      {block.groupTitle}
                    </h2>

                    {/* インラインくくり名変更バー */}
                    {isRenamingThis && (
                      <div className="pt-1.5 border-t border-slate-800 flex items-center gap-1.5">
                        <input
                          type="text"
                          maxLength={60}
                          value={renameGroupDraft}
                          onChange={(e) => setRenameGroupDraft(e.target.value)}
                          placeholder="新しいくくり名（空欄で解除）"
                          className="flex-1 h-8.5 px-2.5 rounded-lg bg-slate-900 border border-slate-600 text-xs font-bold text-white focus:outline-none focus:border-primary"
                        />
                        <button
                          type="button"
                          disabled={isRenamingGroup}
                          onClick={() =>
                            void handleRenameGroup(
                              block.groupTitle,
                              renameGroupDraft
                            )
                          }
                          className="h-8.5 px-3 rounded-lg bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground text-[11px] font-black shrink-0 cursor-pointer"
                        >
                          {isRenamingGroup ? "保存中" : "変更"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingGroupTitle(null)}
                          className="h-8.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                          aria-label="キャンセル"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 複数件あるときのクイック目次チップ */}
                  {block.events.length >= 2 && (
                    <div className="px-3 py-2 bg-card border-b border-border flex items-center gap-1.5 overflow-x-auto">
                      {block.events.map((childEv, idx) => {
                        const childDone =
                          childEv.myEditableCount > 1
                            ? childEv.myRespondedCount >= childEv.myEditableCount
                            : Boolean(childEv.myHouseholdResponse?.hasResponded);
                        return (
                          <button
                            key={childEv.id}
                            type="button"
                            onClick={() => {
                              const el = document.getElementById(
                                `spev-card-${childEv.id}`
                              );
                              el?.scrollIntoView({
                                behavior: "smooth",
                                block: "start",
                              });
                            }}
                            className="px-2.5 py-1 rounded-full border border-border bg-muted/40 hover:bg-muted text-[10.5px] font-black text-foreground inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <span className="text-primary">#{idx + 1}</span>
                            <span className="max-w-[140px] truncate">
                              {childEv.title}
                            </span>
                            {childEv.status === "draft" ||
                            childEv.publishState === "draft" ? (
                              <span className="px-1 rounded text-[9px] font-black bg-slate-500/20 text-muted-foreground">
                                下書き
                              </span>
                            ) : childEv.publishState === "scheduled" ? (
                              <span className="px-1 rounded text-[9px] font-black bg-sky-500/15 text-sky-700 dark:text-sky-300">
                                予約
                              </span>
                            ) : childEv.status === "closed" ? (
                              <span className="px-1 rounded text-[9px] font-black bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                {childEv.useFeeCalculation &&
                                childEv.mode !== "date_poll"
                                  ? "集金中"
                                  : "締切"}
                              </span>
                            ) : childEv.status === "archived" ? (
                              <span className="px-1 rounded text-[9px] font-black bg-slate-500/15 text-muted-foreground">
                                終了
                              </span>
                            ) : (
                              childEv.status === "open" &&
                              childEv.isMyHouseholdTarget && (
                                <span
                                  className={cn(
                                    "px-1 rounded text-[9px] font-black",
                                    childDone
                                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                      : "bg-amber-500 text-slate-950"
                                  )}
                                >
                                  {childDone ? "済" : "未"}
                                </span>
                              )
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* スレートトレイ内の子アンケート・行事カード群 */}
                  <div className="p-3 space-y-3 bg-muted/35">
                    {block.events.map((childEv, childIdx) =>
                      renderEventCard(childEv, blockIdx * 10 + childIdx, {
                        inGroup: true,
                        indexInGroup: childIdx + 1,
                      })
                    )}

                    {effectiveCanEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          openCreateModal("survey", block.groupTitle)
                        }
                        className="w-full py-2.5 rounded-xl border-2 border-dashed border-primary/35 bg-card hover:bg-primary/5 text-primary text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>
                          「{block.groupTitle}」にアンケートをもう1つ追加
                        </span>
                      </button>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        <div
          className="h-8 w-full shrink-0 pointer-events-none select-none"
          aria-hidden="true"
        />
      </div>

      {/* 各種モーダル */}
      {isEditorOpen && (
        <CreateOrEditSpecialEventModal
          isOpen={isEditorOpen}
          editingEvent={editingEvent}
          initialMode={editorInitialMode}
          initialGroupTitle={editorInitialGroupTitle}
          existingGroupTitles={existingGroupTitles}
          viewerCandidates={viewerCandidates}
          myMemberId={myMemberId}
          teamId={activeTeamId}
          recentPayPayConfig={recentPayPayConfig}
          grounds={grounds}
          isSaving={isSavingEvent}
          onClose={() => {
            setIsEditorOpen(false);
            setEditingEvent(null);
            setEditorInitialGroupTitle(null);
          }}
          onSave={handleSaveEvent}
          onDelete={handleDeleteEvent}
        />
      )}

      {respondingEvent && (
        <RespondSpecialEventModal
          isOpen={Boolean(respondingEvent)}
          event={respondingEvent}
          initialHouseholdKey={respondingHouseholdKey}
          myHouseholdKey={myHouseholdKey}
          canProxyEdit={
            respondingEvent.canManageThisEvent ?? effectiveCanEdit
          }
          isSubmitting={isSubmittingResponse}
          onClose={() => {
            setRespondingEventId(null);
            setRespondingHouseholdKey(null);
          }}
          onSubmit={handleSubmitHouseholdResponse}
        />
      )}

      {summaryModalEvent && summaryModalEvent.canViewResults !== false && (
        <SpecialEventResponsesSummaryModal
          isOpen={Boolean(summaryModalEvent)}
          event={summaryModalEvent}
          teamName={scoreTeamName}
          canEditResponses={
            summaryModalEvent.canManageThisEvent ?? effectiveCanEdit
          }
          initialTab={summaryModalInitialTab}
          initialShareTemplate={summaryModalInitialShareTemplate}
          onClose={() => {
            setSummaryModalEventId(null);
            setSummaryModalInitialTab("households");
            setSummaryModalInitialShareTemplate(undefined);
          }}
          onProxyEditHousehold={(hhKey) => {
            const targetEvId = summaryModalEvent.id;
            setSummaryModalEventId(null);
            setRespondingEventId(targetEvId);
            setRespondingHouseholdKey(hhKey);
          }}
          onToggleFeePaid={(hhKey, nextPaid) =>
            handleToggleFeePaid(summaryModalEvent.id, hhKey, nextPaid)
          }
          onUpdatePaymentStatus={handleUpdatePaymentStatus}
          onBulkConfirmReported={handleBulkConfirmReported}
          bulkConfirming={bulkConfirmingEventId === summaryModalEvent.id}
        />
      )}

      {finalizingEvent && (
        <FinalizeCandidateDateModal
          isOpen={Boolean(finalizingEvent)}
          event={finalizingEvent}
          isSaving={isSavingEvent}
          onClose={() => setFinalizingEventId(null)}
          onFinalize={handleFinalizeCandidateDate}
        />
      )}

      {sharingGroupTitle && sharingGroupEvents.length > 0 && (
        <LineTextShareModal
          isOpen={Boolean(sharingGroupTitle)}
          onClose={() => setSharingGroupTitle(null)}
          title="くくり一括LINE案内"
          subtitle={`「${sharingGroupTitle}」内の${sharingGroupEvents.length}件をまとめて送信`}
          badgeText="複数アンケート一括"
          accent="primary"
          contextKey={`spev-group:${sharingGroupTitle}:${sharingGroupEvents.length}`}
          initialText={buildSpecialEventGroupAnnouncementLineText({
            groupTitle: sharingGroupTitle,
            events: sharingGroupEvents,
            teamName: scoreTeamName,
          })}
          shareUrl={buildShareableLiffPageUrl({
            pathname: "/liff/events",
            queryParams: { id: sharingGroupEvents[0]?.id || "" },
            teamId: currentTeam?.id || activeTeamId,
          })}
          shareUrlChipLabel="アンケート画面URL"
          shareUrlPrefix="📲 まとめて回答・確認はこちら:"
          defaultIncludeUrl
          liff={liff}
        />
      )}
    </div>
  );
}

export default function LiffSpecialEventsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col flex-1">
          <LiffHeader />
          <div className="p-8 flex items-center justify-center">
            <Loader2 className="w-6 h-6 text-primary animate-spin" />
          </div>
        </div>
      }
    >
      <LiffSpecialEventsContent />
    </Suspense>
  );
}
