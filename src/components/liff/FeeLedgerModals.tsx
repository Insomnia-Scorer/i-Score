// filepath: src/components/liff/FeeLedgerModals.tsx
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  AlertCircle,
  Check,
  Coins,
  Info,
  Loader2,
  Lock,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  LiffSelect,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import {
  DEFAULT_FEE_PAYPAY_CONFIG,
  FEE_CATEGORY_SELECT_OPTIONS,
  FEE_PAYMENT_METHODS,
  FEE_PAYMENT_METHOD_SELECT_OPTIONS,
  FEE_QUICK_TEMPLATES,
  formatYen,
  hasFeePayPayDestinationConfigured,
  normalizeFeeCategory,
  normalizeFeeEventStatus,
  normalizeFeePaymentMethod,
  normalizeFeeRecordStatus,
  sanitizeFeeAmount,
  sanitizeFeePayPayConfig,
  validatePayPayLinkUrlInput,
  type FeeEventCategory,
  type FeeEventDetailItem,
  type FeeEventStatus,
  type FeePayPayConfig,
  type FeePaymentMethod,
  type FeeRecordDetailItem,
  type FeeRecordStatus,
  type FeeTargetCandidate,
} from "@/lib/liff/fee-ledger-schema";
import { cn } from "@/lib/utils";

export interface UpsertFeeEventFormPayload {
  title: string;
  category: FeeEventCategory;
  defaultAmount: number;
  dueDate: string | null;
  allowedMethods: FeePaymentMethod[];
  paymentGuide: string;
  paypayConfig: FeePayPayConfig;
  status: FeeEventStatus;
  targets: Array<{
    targetKey: string;
    amount: number;
  }>;
}

const EVENT_STATUS_OPTIONS: ReadonlyArray<LiffSelectOption> = [
  {
    value: "open",
    label: "🟢 集金中（申告受付中）",
    sublabel: "保護者からの1タップ支払申告を受け付けます",
    badge: "受付中",
    badgeTone: "emerald",
  },
  {
    value: "closed",
    label: "✅ 完了・締切済",
    sublabel: "集金完了として過去タブへ整理します",
    badge: "完了",
    badgeTone: "slate",
  },
  {
    value: "archived",
    label: "📦 アーカイブ（非表示）",
    sublabel: "通常一覧から隠して記録のみ保管します",
  },
];

const RECORD_STATUS_OPTIONS: ReadonlyArray<LiffSelectOption> = [
  {
    value: "confirmed",
    label: "✅ 受領確認済",
    sublabel: "会計・管理者が入金・現金を確認済み",
    badge: "受領済",
    badgeTone: "emerald",
  },
  {
    value: "reported",
    label: "🔔 支払申告済（確認待ち）",
    sublabel: "保護者から支払申告あり・未消込",
    badge: "確認待ち",
    badgeTone: "amber",
  },
  {
    value: "unpaid",
    label: "⚪ 未納（未申告）",
    sublabel: "まだ支払申告・受領がない状態に戻す",
    badge: "未納",
    badgeTone: "slate",
  },
];

const AMOUNT_PRESET_CHIPS = [1000, 2000, 3000, 5000, 10000] as const;

function computeDefaultDueDateIso(daysAhead = 14): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(d.getDate()).padStart(2, "0")}`;
}

// =========================================================
// 1. 集金イベント 作成・編集モーダル (A-3 ソリッド・createPortal z-[9999])
// =========================================================
export function CreateOrEditFeeEventModal(props: {
  isOpen: boolean;
  teamId?: string;
  editingEvent: FeeEventDetailItem | null;
  candidates: readonly FeeTargetCandidate[];
  recentPayPayConfig?: FeePayPayConfig | null;
  onClose: () => void;
  onSubmit: (payload: UpsertFeeEventFormPayload) => Promise<void>;
  onDelete?: (feeEventId: string) => Promise<void>;
}) {
  const {
    isOpen,
    teamId,
    editingEvent,
    candidates,
    recentPayPayConfig = null,
    onClose,
    onSubmit,
    onDelete,
  } = props;

  const effectiveTeamId = (teamId || "demo-team").trim() || "demo-team";

  const [mounted, setMounted] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<FeeEventCategory>("club_dues");
  const [defaultAmountInput, setDefaultAmountInput] = useState("3000");
  const [dueDate, setDueDate] = useState("");
  const [allowedMethods, setAllowedMethods] = useState<FeePaymentMethod[]>([
    "cash",
    "paypay",
    "bank_transfer",
  ]);
  const [paymentGuide, setPaymentGuide] = useState("");
  const [paypayConfig, setPaypayConfig] = useState<FeePayPayConfig>(() => ({
    ...DEFAULT_FEE_PAYPAY_CONFIG,
  }));
  const [status, setStatus] = useState<FeeEventStatus>("open");

  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [customAmountsMap, setCustomAmountsMap] = useState<
    Record<string, string>
  >({});
  const [targetTab, setTargetTab] = useState<"player" | "member">("player");
  const [searchQuery, setSearchQuery] = useState("");

  const [uploadingQr, setUploadingQr] = useState(false);
  const [qrUploadError, setQrUploadError] = useState<string | null>(null);
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);
  const sessionUploadedQrUrlsRef = useRef<Set<string>>(new Set());
  const savedSuccessfullyRef = useRef<boolean>(false);

  const [isSaving, setIsSaving] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const cleanupUnsavedQrUrls = (urls: readonly string[]) => {
    if (effectiveTeamId === "demo-team") return;
    const expectedPrefix = `/api/images/fees/${effectiveTeamId}/`;
    const initialSavedQr =
      sanitizeFeePayPayConfig(editingEvent?.paypayConfig).paypayQrImageUrl || "";
    const targets = urls.filter(
      (u) => u && u !== initialSavedQr && u.startsWith(expectedPrefix)
    );
    for (const url of targets) {
      void fetch("/api/liff/fees/upload-qr", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId: effectiveTeamId, url }),
        keepalive: true,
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

    if (file.size > 5 * 1024 * 1024) {
      const msg = "QRコード画像は5MB以下のファイルを選択してください";
      setQrUploadError(msg);
      toast.error(msg);
      return;
    }

    setUploadingQr(true);
    setQrUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("teamId", effectiveTeamId);
      const res = await fetch("/api/liff/fees/upload-qr", {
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

      const prevUrl = paypayConfig.paypayQrImageUrl;
      if (
        prevUrl &&
        prevUrl !== data.url &&
        sessionUploadedQrUrlsRef.current.has(prevUrl)
      ) {
        sessionUploadedQrUrlsRef.current.delete(prevUrl);
        cleanupUnsavedQrUrls([prevUrl]);
      }

      const initialSavedQr =
        sanitizeFeePayPayConfig(editingEvent?.paypayConfig).paypayQrImageUrl ||
        "";
      if (data.url !== initialSavedQr && data.url !== "/liff-logo.png") {
        sessionUploadedQrUrlsRef.current.add(data.url);
      }
      setPaypayConfig((prev) => ({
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
    const currentUrl = paypayConfig.paypayQrImageUrl;
    if (currentUrl && sessionUploadedQrUrlsRef.current.has(currentUrl)) {
      sessionUploadedQrUrlsRef.current.delete(currentUrl);
      cleanupUnsavedQrUrls([currentUrl]);
    }
    setPaypayConfig((prev) => ({
      ...prev,
      paypayQrImageUrl: "",
    }));
  };

  useEffect(() => {
    setMounted(true);
    return () => {
      if (!savedSuccessfullyRef.current && sessionUploadedQrUrlsRef.current.size > 0) {
        const tempUrls = Array.from(sessionUploadedQrUrlsRef.current);
        sessionUploadedQrUrlsRef.current.clear();
        const expectedPrefix = `/api/images/fees/${effectiveTeamId}/`;
        if (effectiveTeamId !== "demo-team") {
          for (const url of tempUrls) {
            if (!url || !url.startsWith(expectedPrefix)) continue;
            void fetch("/api/liff/fees/upload-qr", {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ teamId: effectiveTeamId, url }),
              keepalive: true,
            }).catch(() => {});
          }
        }
      }
    };
  }, [effectiveTeamId]);

  const mergedCandidates = useMemo(() => {
    if (!editingEvent) return candidates;
    const knownKeys = new Set(candidates.map((c) => c.targetKey));
    const extras: FeeTargetCandidate[] = [];
    for (const r of editingEvent.records) {
      if (knownKeys.has(r.targetKey)) continue;
      knownKeys.add(r.targetKey);
      extras.push({
        targetKey: r.targetKey,
        targetType: r.targetType,
        targetId: r.targetId,
        name: r.targetName,
        uniformNumber: r.uniformNumber,
        subLabel:
          r.parentNames.length > 0
            ? `保護者：${r.parentNames.join("・")}`
            : "登録済対象",
        parentNames: r.parentNames,
        isOnLeave: false,
        isMyTarget: r.isMyTarget,
      });
    }
    return extras.length > 0 ? [...candidates, ...extras] : candidates;
  }, [candidates, editingEvent]);

  const playerCandidates = useMemo(
    () => mergedCandidates.filter((c) => c.targetType === "player"),
    [mergedCandidates]
  );
  const memberCandidates = useMemo(
    () => mergedCandidates.filter((c) => c.targetType === "member"),
    [mergedCandidates]
  );

  useEffect(() => {
    if (!isOpen) return;
    sessionUploadedQrUrlsRef.current.clear();
    savedSuccessfullyRef.current = false;
    setUploadingQr(false);
    setQrUploadError(null);
    setErrorMessage(null);
    setIsConfirmingDelete(false);
    setSearchQuery("");

    if (editingEvent) {
      setTitle(editingEvent.title);
      setCategory(editingEvent.category);
      setDefaultAmountInput(String(editingEvent.defaultAmount));
      setDueDate(editingEvent.dueDate || "");
      setAllowedMethods(
        editingEvent.allowedMethods.length > 0
          ? editingEvent.allowedMethods
          : ["cash", "paypay"]
      );
      setPaymentGuide(editingEvent.paymentGuide || "");
      setPaypayConfig(sanitizeFeePayPayConfig(editingEvent.paypayConfig));
      setStatus(editingEvent.status);

      const keys = editingEvent.records.map((r) => r.targetKey);
      setSelectedKeys(keys);
      const customMap: Record<string, string> = {};
      for (const r of editingEvent.records) {
        if (
          r.status === "confirmed" ||
          r.amount !== editingEvent.defaultAmount
        ) {
          customMap[r.targetKey] = String(r.amount);
        }
      }
      setCustomAmountsMap(customMap);
      const hasMemberRec = editingEvent.records.some(
        (r) => r.targetType === "member"
      );
      const hasPlayerRec = editingEvent.records.some(
        (r) => r.targetType === "player"
      );
      setTargetTab(!hasPlayerRec && hasMemberRec ? "member" : "player");
    } else {
      setTitle("");
      setCategory("club_dues");
      setDefaultAmountInput("3000");
      setDueDate(computeDefaultDueDateIso(14));
      setAllowedMethods(["cash", "paypay", "bank_transfer"]);
      setPaymentGuide("");
      setPaypayConfig({ ...DEFAULT_FEE_PAYPAY_CONFIG });
      setStatus("open");
      setCustomAmountsMap({});

      if (playerCandidates.length > 0) {
        setTargetTab("player");
        setSelectedKeys(
          playerCandidates
            .filter((p) => !p.isOnLeave)
            .map((p) => p.targetKey)
        );
      } else {
        setTargetTab("member");
        setSelectedKeys(
          memberCandidates
            .filter((m) => !m.isOnLeave)
            .map((m) => m.targetKey)
        );
      }
    }
  }, [editingEvent, isOpen, memberCandidates, playerCandidates]);

  // 編集時、既に申告済・受領済のレコードはロックして誤除外を防止
  const lockedRecordStatusByKey = useMemo(() => {
    const map = new Map<string, FeeRecordStatus>();
    if (!editingEvent) return map;
    for (const r of editingEvent.records) {
      if (r.status !== "unpaid") {
        map.set(r.targetKey, r.status);
      }
    }
    return map;
  }, [editingEvent]);

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  const visibleCandidates = useMemo(() => {
    const base = targetTab === "player" ? playerCandidates : memberCandidates;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.uniformNumber && c.uniformNumber.toLowerCase().includes(q)) ||
        c.subLabel.toLowerCase().includes(q)
    );
  }, [memberCandidates, playerCandidates, searchQuery, targetTab]);

  if (!mounted || !isOpen) return null;

  const parsedDefaultAmount = sanitizeFeeAmount(defaultAmountInput, 0);

  const applyTemplate = (tplId: string) => {
    const tpl = FEE_QUICK_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    const monthNum = new Date().getMonth() + 1;
    const resolvedTitle =
      tpl.id === "monthly_dues" ? `${monthNum}${tpl.title}` : tpl.title;
    setTitle(resolvedTitle);
    setCategory(tpl.category);
    setDefaultAmountInput(String(tpl.defaultAmount));
    setAllowedMethods([...tpl.allowedMethods]);
    if (!paymentGuide.trim()) {
      setPaymentGuide(tpl.paymentGuide);
    }
  };

  const toggleMethod = (method: FeePaymentMethod) => {
    setAllowedMethods((prev) => {
      if (prev.includes(method)) {
        return prev.length > 1 ? prev.filter((m) => m !== method) : prev;
      }
      return [...prev, method];
    });
  };

  const toggleTargetKey = (key: string) => {
    if (lockedRecordStatusByKey.has(key)) return;
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectAllActiveInCurrentTab = () => {
    const tabList = targetTab === "player" ? playerCandidates : memberCandidates;
    const activeKeys = tabList
      .filter((c) => !c.isOnLeave)
      .map((c) => c.targetKey);
    setSelectedKeys((prev) => Array.from(new Set([...prev, ...activeKeys])));
  };

  const clearUnlockedInCurrentTab = () => {
    const tabKeySet = new Set(
      (targetTab === "player" ? playerCandidates : memberCandidates).map(
        (c) => c.targetKey
      )
    );
    setSelectedKeys((prev) =>
      prev.filter((k) => !tabKeySet.has(k) || lockedRecordStatusByKey.has(k))
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMessage("集金項目名を入力してください");
      return;
    }
    if (selectedKeys.length === 0) {
      setErrorMessage("集金対象のメンバーを1名以上選択してください");
      return;
    }

    let normalizedPayPayConfig = sanitizeFeePayPayConfig(paypayConfig);
    if (allowedMethods.includes("paypay") && paypayConfig.paypayLinkUrl.trim()) {
      const linkCheck = validatePayPayLinkUrlInput(paypayConfig.paypayLinkUrl);
      if (!linkCheck.ok) {
        setErrorMessage(linkCheck.error);
        return;
      }
      normalizedPayPayConfig = sanitizeFeePayPayConfig({
        ...paypayConfig,
        paypayLinkUrl: linkCheck.url,
      });
    }

    try {
      setIsSaving(true);
      setErrorMessage(null);
      const targets = selectedKeys.map((k) => {
        const customRaw = customAmountsMap[k];
        const amt =
          customRaw !== undefined && customRaw.trim() !== ""
            ? sanitizeFeeAmount(customRaw, parsedDefaultAmount)
            : parsedDefaultAmount;
        return { targetKey: k, amount: amt };
      });

      await onSubmit({
        title: title.trim(),
        category,
        defaultAmount: parsedDefaultAmount,
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null,
        allowedMethods,
        paymentGuide: paymentGuide.trim(),
        paypayConfig: normalizedPayPayConfig,
        status,
        targets,
      });

      savedSuccessfullyRef.current = true;
      const keepQr = normalizedPayPayConfig.paypayQrImageUrl;
      const leftover = Array.from(sessionUploadedQrUrlsRef.current).filter(
        (u) => u && u !== keepQr
      );
      sessionUploadedQrUrlsRef.current.clear();
      if (leftover.length > 0) {
        cleanupUnsavedQrUrls(leftover);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "集金イベントの保存に失敗しました"
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingEvent || !onDelete) return;
    try {
      setIsDeleting(true);
      await onDelete(editingEvent.id);
      savedSuccessfullyRef.current = true;
      sessionUploadedQrUrlsRef.current.clear();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "削除に失敗しました");
    } finally {
      setIsDeleting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={handleRequestClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col animate-in slide-in-from-bottom-4 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 上帯ダークキャップ */}
        <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-xl bg-slate-800 border border-slate-700 text-teal-400 flex items-center justify-center shrink-0">
              <Coins className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-white truncate">
                {editingEvent ? "集金イベントを編集" : "新しい集金イベントを作成"}
              </h2>
              <p className="text-[10.5px] font-bold text-slate-300 truncate">
                決済手数料0円・1タップ支払申告＆受領チェック台帳
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRequestClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* スクロールフォーム */}
        <form
          id="fee-event-upsert-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4 bg-card"
        >
          {errorMessage && (
            <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/35 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* 手数料ゼロ安心案内 */}
          <div className="p-2.5 rounded-xl border border-teal-500/30 bg-teal-500/8 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
            <p className="text-[11px] font-bold text-foreground leading-snug">
              アプリ内決済（手数料）は一切挟みません。いつもの現金集金袋・PayPay・銀行振込での支払申告と受領消込を正確に管理します。
            </p>
          </div>

          {/* 新規作成時：1タップひな形 */}
          {!editingEvent && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-black text-muted-foreground block">
                定番ひな形（1タップ入力）
              </span>
              <div className="flex flex-wrap gap-1.5">
                {FEE_QUICK_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl.id)}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-muted/50 hover:bg-muted text-[11px] font-black text-foreground cursor-pointer"
                  >
                    {tpl.chipLabel}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* カテゴリ ＆ ステータス（編集時） */}
          <div
            className={cn(
              "grid gap-3",
              editingEvent ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"
            )}
          >
            <div className="space-y-1">
              <label className="text-xs font-black text-foreground block">
                集金カテゴリ
              </label>
              <LiffSelect
                value={category}
                onChange={(val) => setCategory(normalizeFeeCategory(val))}
                options={FEE_CATEGORY_SELECT_OPTIONS}
                title="集金カテゴリを選択"
                accent="teal"
                size="sm"
                className="w-full"
              />
            </div>

            {editingEvent && (
              <div className="space-y-1">
                <label className="text-xs font-black text-foreground block">
                  受付ステータス
                </label>
                <LiffSelect
                  value={status}
                  onChange={(val) => setStatus(normalizeFeeEventStatus(val))}
                  options={EVENT_STATUS_OPTIONS}
                  title="集金イベントのステータスを選択"
                  accent="teal"
                  size="sm"
                  className="w-full"
                />
              </div>
            )}
          </div>

          {/* 項目名 */}
          <div className="space-y-1">
            <label className="text-xs font-black text-foreground block">
              集金項目名 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={100}
              placeholder="例：12月分 部費・父母会費 ／ 春季合宿 宿泊代"
              className="w-full h-10 px-3 rounded-xl border border-border bg-background text-sm font-bold text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              required
            />
          </div>

          {/* 基本金額 ＆ 支払期限 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-black text-foreground block">
                1名あたり基本金額（円） <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={1000000}
                step={100}
                value={defaultAmountInput}
                onChange={(e) => setDefaultAmountInput(e.target.value)}
                placeholder="3000"
                className="w-full h-10 px-3 rounded-xl border border-border bg-background text-sm font-black text-foreground tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/30"
                required
              />
              <div className="flex flex-wrap gap-1">
                {AMOUNT_PRESET_CHIPS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setDefaultAmountInput(String(amt))}
                    className={cn(
                      "px-2 py-0.5 rounded-md border text-[10px] font-black tabular-nums cursor-pointer",
                      parsedDefaultAmount === amt
                        ? "bg-teal-600 border-teal-600 text-white"
                        : "bg-muted/50 border-border text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {formatYen(amt)}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-black text-foreground">
                  支払期限（任意）
                </label>
                {dueDate && (
                  <button
                    type="button"
                    onClick={() => setDueDate("")}
                    className="text-[10.5px] font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    クリア
                  </button>
                )}
              </div>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-border bg-background text-sm font-bold text-foreground"
              />
            </div>
          </div>

          {/* 受付する支払方法チップ ＆ 案内メモ */}
          <div className="space-y-2">
            <label className="text-xs font-black text-foreground block">
              案内する支払方法（複数選択可）
            </label>
            <div className="flex flex-wrap gap-1.5">
              {FEE_PAYMENT_METHODS.map((m) => {
                const active = allowedMethods.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => toggleMethod(m.id)}
                    className={cn(
                      "px-2.5 py-1.5 rounded-xl border text-[11px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer",
                      active
                        ? m.id === "paypay"
                          ? "bg-[#FF0033] border-[#FF0033] text-white"
                          : "bg-teal-600 border-teal-600 text-white"
                        : "bg-card border-border text-muted-foreground hover:bg-muted"
                    )}
                  >
                    <span>{m.icon}</span>
                    <span>{m.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {allowedMethods.includes("paypay") && (
              <div className="rounded-xl border border-[#FF0033]/30 bg-[#FF0033]/[0.04] p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-[#FF0033] text-white text-[10px] font-black">
                      PayPay
                    </span>
                    受取先アカウント設定
                  </span>
                  {recentPayPayConfig &&
                    hasFeePayPayDestinationConfigured(recentPayPayConfig) && (
                      <button
                        type="button"
                        onClick={() => {
                          setPaypayConfig({
                            paypayDisplayName:
                              recentPayPayConfig.paypayDisplayName,
                            paypayId: recentPayPayConfig.paypayId,
                            paypayLinkUrl: recentPayPayConfig.paypayLinkUrl,
                            paypayQrImageUrl:
                              recentPayPayConfig.paypayQrImageUrl,
                          });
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
                      value={paypayConfig.paypayDisplayName}
                      onChange={(e) =>
                        setPaypayConfig((prev) => ({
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
                      value={paypayConfig.paypayId}
                      onChange={(e) =>
                        setPaypayConfig((prev) => ({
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
                    value={paypayConfig.paypayLinkUrl}
                    onChange={(e) =>
                      setPaypayConfig((prev) => ({
                        ...prev,
                        paypayLinkUrl: e.target.value,
                      }))
                    }
                    placeholder="PayPayアプリで発行した共有リンクをそのまま貼り付け"
                    className="w-full h-8 px-2.5 rounded-lg border border-border bg-card text-xs font-bold text-foreground"
                  />
                  {(() => {
                    if (!paypayConfig.paypayLinkUrl.trim()) return null;
                    const linkCheck = validatePayPayLinkUrlInput(
                      paypayConfig.paypayLinkUrl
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
                        {paypayConfig.paypayQrImageUrl
                          ? "QR画像を変更"
                          : "QR画像をアップロード"}
                      </span>
                    </button>

                    {paypayConfig.paypayQrImageUrl && (
                      <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-1.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={paypayConfig.paypayQrImageUrl}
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

            <textarea
              value={paymentGuide}
              onChange={(e) => setPaymentGuide(e.target.value)}
              rows={2}
              maxLength={2000}
              placeholder="提出先・PayPay送金先・振込口座などの案内メモ（任意）"
              className="w-full p-2.5 rounded-xl border border-border bg-background text-xs font-medium text-foreground placeholder:text-muted-foreground resize-y focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          {/* 対象メンバー選択 ＆ 個別金額調整 */}
          <div className="rounded-xl border border-border bg-muted/35 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-teal-600" />
                <span className="text-xs font-black text-foreground">
                  対象メンバー選択（{selectedKeys.length}名）
                </span>
              </div>

              {Object.keys(customAmountsMap).some(
                (k) => lockedRecordStatusByKey.get(k) !== "confirmed"
              ) && (
                <button
                  type="button"
                  onClick={() =>
                    setCustomAmountsMap((prev) => {
                      const next: Record<string, string> = {};
                      for (const [k, val] of Object.entries(prev)) {
                        if (lockedRecordStatusByKey.get(k) === "confirmed") {
                          next[k] = val;
                        }
                      }
                      return next;
                    })
                  }
                  className="text-[10.5px] font-black text-primary hover:underline cursor-pointer"
                >
                  全員を基本金額({formatYen(parsedDefaultAmount)})に揃える
                </button>
              )}
            </div>

            {/* 選手 / 大人メンバー 切替タブ */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-muted border border-border">
              <button
                type="button"
                onClick={() => setTargetTab("player")}
                className={cn(
                  "py-1.5 px-2 rounded-lg text-[11px] font-black transition-colors cursor-pointer",
                  targetTab === "player"
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                ⚾ 在籍選手 ({playerCandidates.length})
              </button>
              <button
                type="button"
                onClick={() => setTargetTab("member")}
                className={cn(
                  "py-1.5 px-2 rounded-lg text-[11px] font-black transition-colors cursor-pointer",
                  targetTab === "member"
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                🧢 大人・スタッフ ({memberCandidates.length})
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="名前・背番号で検索..."
                  className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-border bg-card text-xs font-bold text-foreground focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={selectAllActiveInCurrentTab}
                  className="h-8 px-2.5 rounded-lg border border-border bg-card hover:bg-muted text-[10.5px] font-black text-foreground cursor-pointer"
                >
                  全員選択
                </button>
                <button
                  type="button"
                  onClick={clearUnlockedInCurrentTab}
                  className="h-8 px-2 rounded-lg border border-border bg-card hover:bg-muted text-[10.5px] font-bold text-muted-foreground cursor-pointer"
                >
                  解除
                </button>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto divide-y divide-border rounded-xl border border-border bg-card">
              {visibleCandidates.length === 0 ? (
                <p className="p-4 text-center text-xs font-bold text-muted-foreground">
                  該当するメンバーがいません
                </p>
              ) : (
                visibleCandidates.map((cand) => {
                  const checked = selectedSet.has(cand.targetKey);
                  const lockedStatus = lockedRecordStatusByKey.get(
                    cand.targetKey
                  );
                  const customVal = customAmountsMap[cand.targetKey];

                  return (
                    <div
                      key={cand.targetKey}
                      className={cn(
                        "px-3 py-2 flex items-center justify-between gap-2",
                        checked ? "bg-teal-500/6" : "hover:bg-muted/35"
                      )}
                    >
                      <button
                        type="button"
                        disabled={Boolean(lockedStatus)}
                        onClick={() => toggleTargetKey(cand.targetKey)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer disabled:cursor-not-allowed"
                      >
                        <span
                          className={cn(
                            "w-5 h-5 rounded-md border flex items-center justify-center shrink-0",
                            checked
                              ? "bg-teal-600 border-teal-600 text-white"
                              : "border-border bg-card"
                          )}
                        >
                          {lockedStatus ? (
                            <Lock className="w-3 h-3" />
                          ) : (
                            checked && <Check className="w-3.5 h-3.5" />
                          )}
                        </span>

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {cand.uniformNumber && (
                              <span className="px-1.5 py-0.2 rounded bg-slate-800 text-white text-[10px] font-black tabular-nums">
                                #{cand.uniformNumber}
                              </span>
                            )}
                            <span className="text-xs font-black text-foreground truncate">
                              {cand.name}
                            </span>
                            {cand.isOnLeave && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[9.5px] font-black">
                                休部中
                              </span>
                            )}
                            {lockedStatus && (
                              <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[9.5px] font-black">
                                {lockedStatus === "confirmed"
                                  ? "受領済"
                                  : "申告済"}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] font-bold text-muted-foreground truncate">
                            {cand.subLabel}
                          </p>
                        </div>
                      </button>

                      {checked && (
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[10px] font-bold text-muted-foreground">
                            ¥
                          </span>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={1000000}
                            step={100}
                            disabled={lockedStatus === "confirmed"}
                            value={
                              customVal !== undefined
                                ? customVal
                                : String(parsedDefaultAmount)
                            }
                            onChange={(e) => {
                              const v = e.target.value;
                              setCustomAmountsMap((prev) => ({
                                ...prev,
                                [cand.targetKey]: v,
                              }));
                            }}
                            aria-label={`${cand.name}の集金金額`}
                            className="w-20 h-7 px-2 rounded-lg border border-border bg-background text-right text-xs font-black text-foreground tabular-nums disabled:opacity-60 disabled:bg-muted disabled:cursor-not-allowed"
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 編集時のみ：削除 */}
          {editingEvent && onDelete && (
            <div className="pt-2 border-t border-border">
              {!isConfirmingDelete ? (
                <button
                  type="button"
                  onClick={() => setIsConfirmingDelete(true)}
                  className="w-full h-9 rounded-xl border border-rose-500/35 bg-rose-500/8 hover:bg-rose-500/15 text-rose-600 dark:text-rose-400 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>この集金イベントを削除する</span>
                </button>
              ) : (
                <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 space-y-2">
                  <p className="text-xs font-black text-rose-700 dark:text-rose-300">
                    この集金イベントと全員の申告・受領記録を完全に削除しますか？
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsConfirmingDelete(false)}
                      className="flex-1 h-9 rounded-lg border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleDelete}
                      className="flex-1 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {isDeleting && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>削除する</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </form>

        {/* フッター */}
        <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRequestClose}
            className="h-11 px-4 rounded-xl border border-border bg-muted/50 hover:bg-muted text-xs font-black text-foreground cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="submit"
            form="fee-event-upsert-form"
            disabled={isSaving}
            className="flex-1 h-11 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
          >
            {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {editingEvent
                ? "変更を保存する"
                : `集金台帳を作成する（${selectedKeys.length}名）`}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// =========================================================
// 2. 個別明細 ステータス・金額・会計メモ編集モーダル (createPortal z-[9999])
// =========================================================
export function FeeRecordAdminEditModal(props: {
  eventTitle: string;
  record: FeeRecordDetailItem | null;
  onClose: () => void;
  onSave: (params: {
    recordId: string;
    nextStatus: FeeRecordStatus;
    paymentMethod: FeePaymentMethod;
    amount: number;
    adminNote: string;
  }) => Promise<void>;
}) {
  const { eventTitle, record, onClose, onSave } = props;
  const [mounted, setMounted] = useState(false);
  const [nextStatus, setNextStatus] = useState<FeeRecordStatus>("confirmed");
  const [method, setMethod] = useState<FeePaymentMethod>("cash");
  const [amountInput, setAmountInput] = useState("0");
  const [adminNote, setAdminNote] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!record) return;
    setNextStatus(record.status);
    setMethod(record.paymentMethod || "cash");
    setAmountInput(String(record.amount));
    setAdminNote(record.adminNote || "");
  }, [record]);

  if (!mounted || !record) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await onSave({
        recordId: record.id,
        nextStatus,
        paymentMethod: method,
        amount: sanitizeFeeAmount(amountInput, record.amount),
        adminNote: adminNote.trim(),
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[88dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col animate-in slide-in-from-bottom-4 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-black text-white truncate">
              {record.uniformNumber ? `#${record.uniformNumber} ` : ""}
              {record.targetName} の集金明細管理
            </h2>
            <p className="text-[10.5px] font-bold text-slate-300 truncate">
              {eventTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          id="fee-record-admin-form"
          onSubmit={handleSave}
          className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3.5 bg-card"
        >
          {record.payerNote && (
            <div className="p-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 text-xs">
              <span className="font-black text-amber-800 dark:text-amber-300 block">
                保護者申告メモ（{record.reportedByName || "保護者"}）
              </span>
              <span className="font-bold text-foreground mt-0.5 block">
                {record.payerNote}
              </span>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-black text-foreground block">
              受領・支払ステータス
            </label>
            <LiffSelect
              value={nextStatus}
              onChange={(val) => setNextStatus(normalizeFeeRecordStatus(val))}
              options={RECORD_STATUS_OPTIONS}
              title="受領ステータスを選択"
              accent="teal"
              size="sm"
              className="w-full"
            />
          </div>

          {nextStatus !== "unpaid" && (
            <div className="space-y-1">
              <label className="text-xs font-black text-foreground block">
                支払方法
              </label>
              <LiffSelect
                value={method}
                onChange={(val) => setMethod(normalizeFeePaymentMethod(val))}
                options={FEE_PAYMENT_METHOD_SELECT_OPTIONS}
                title="支払方法を選択"
                accent="teal"
                size="sm"
                className="w-full"
              />
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-black text-foreground block">
              個別集金金額（円）
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={1000000}
              step={100}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-border bg-background text-sm font-black text-foreground tabular-nums"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-black text-foreground block">
              会計・管理者メモ（任意）
            </label>
            <input
              type="text"
              value={adminNote}
              onChange={(e) => setAdminNote(e.target.value)}
              maxLength={240}
              placeholder="例：領収書No.15発行済 ／ 兄弟割引適用"
              className="w-full h-10 px-3 rounded-xl border border-border bg-background text-xs font-bold text-foreground"
            />
          </div>
        </form>

        <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl border border-border bg-muted/50 hover:bg-muted text-xs font-black text-foreground cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="submit"
            form="fee-record-admin-form"
            disabled={isSaving}
            className="flex-1 h-10 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>保存する</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
