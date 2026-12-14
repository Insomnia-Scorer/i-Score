// filepath: src/components/liff/SpecialEventPayPayPanel.tsx
"use client";

import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Maximize2,
  QrCode,
  Undo2,
  Wallet,
  X,
} from "lucide-react";
import { QrCodeSvg } from "@/components/common/QrCodeSvg";
import { useLiff } from "@/components/liff/LiffProvider";
import { openExternalUrlInDefaultBrowser } from "@/lib/liff/external-link";
import {
  buildPayPayTransferMemoSuggestion,
  getSpecialEventPaymentMethodMeta,
  hasPayPayDestinationConfigured,
  resolveSpecialEventPaymentCollectionState,
  sanitizeSpecialEventPaymentConfig,
  type HouseholdResponseView,
  type SpecialEventDetailItem,
  type SpecialEventPaymentMethod,
} from "@/lib/liff/special-events-schema";

export interface SpecialEventPayPayPanelProps {
  event: SpecialEventDetailItem;
  targets: HouseholdResponseView[];
  submittingKey?: string | null;
  onReportPayment: (params: {
    eventId: string;
    householdKey: string;
    action: "report" | "cancel";
    paymentMethod?: SpecialEventPaymentMethod;
    payerNote?: string;
  }) => Promise<void>;
}

function formatPaymentDateTimeShort(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(
    2,
    "0"
  )}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function SpecialEventPayPayPanel({
  event,
  targets,
  submittingKey = null,
  onReportPayment,
}: SpecialEventPayPayPanelProps) {
  const { liff } = useLiff();
  const payableTargets = useMemo(
    () => targets.filter((t) => t.hasResponded && t.totalFeeAmount > 0),
    [targets]
  );

  const paymentConfig = useMemo(
    () => sanitizeSpecialEventPaymentConfig(event.paymentConfig),
    [event.paymentConfig]
  );

  const collectionEval = useMemo(
    () =>
      resolveSpecialEventPaymentCollectionState({
        status: event.status,
        publishState: event.publishState,
        mode: event.mode,
        useFeeCalculation: event.useFeeCalculation,
        paymentConfig,
      }),
    [
      event.mode,
      event.publishState,
      event.status,
      event.useFeeCalculation,
      paymentConfig,
    ]
  );

  const paypayEnabled = paymentConfig.allowedMethods.includes("paypay");
  const hasPayPayDest = hasPayPayDestinationConfigured(paymentConfig);
  const hasAnyUnpaid = payableTargets.some((t) => t.paymentStatus === "unpaid");

  const defaultMethod: SpecialEventPaymentMethod = paypayEnabled
    ? "paypay"
    : paymentConfig.allowedMethods[0] || "cash";

  const [selectedMethodByKey, setSelectedMethodByKey] = useState<
    Record<string, SpecialEventPaymentMethod>
  >({});
  const [noteByKey, setNoteByKey] = useState<Record<string, string>>({});
  const [showPayPayDetailsWhenDone, setShowPayPayDetailsWhenDone] =
    useState(false);
  const [showGeneratedLinkQr, setShowGeneratedLinkQr] = useState(false);
  const [qrZoomOpen, setQrZoomOpen] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  if (!event.useFeeCalculation || payableTargets.length === 0) {
    return null;
  }

  const totalAmount = payableTargets.reduce(
    (sum, t) => sum + Math.max(0, t.totalFeeAmount),
    0
  );
  const unpaidTotal = payableTargets
    .filter((t) => t.paymentStatus === "unpaid")
    .reduce((sum, t) => sum + Math.max(0, t.totalFeeAmount), 0);
  const copyAmountValue = unpaidTotal > 0 ? unpaidTotal : totalAmount;

  const memoHouseholdLabel =
    payableTargets.length === 1
      ? payableTargets[0].householdLabel
      : `${payableTargets[0].householdLabel} 他`;
  const suggestedMemo = buildPayPayTransferMemoSuggestion({
    eventTitle: event.title,
    householdLabel: memoHouseholdLabel,
  });

  const periodBadgePrefix =
    paymentConfig.paymentStartDate && paymentConfig.paymentDueDate
      ? "集金期間"
      : paymentConfig.paymentStartDate
      ? "集金開始"
      : "期限";
  const canShowPayPaySendControls =
    paypayEnabled && collectionEval.canMemberReportPayment;
  const showPayPaySection =
    canShowPayPaySendControls && (hasAnyUnpaid || showPayPayDetailsWhenDone);

  const handleCopyText = async (fieldId: string, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
      } else if (typeof document !== "undefined") {
        const ta = document.createElement("textarea");
        ta.value = clean;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopiedField(fieldId);
      setTimeout(() => {
        setCopiedField((prev) => (prev === fieldId ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard denial in restricted WebViews
    }
  };

  const isTargetSubmitting = (householdKey: string) =>
    Boolean(
      submittingKey &&
        (submittingKey === householdKey ||
          submittingKey === `${event.id}:${householdKey}`)
    );

  return (
    <div
      className="mt-3 rounded-xl border border-border bg-card overflow-hidden"
      onClick={(e) => e.stopPropagation()}
    >
      {/* ヘッダーバー（A-3 ソリッド設計） */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 border-b border-border px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <Wallet className="w-4 h-4 text-primary shrink-0" />
          <span className="text-xs font-bold text-foreground">
            お支払い・集金状況
          </span>
          {collectionEval.isPostDeadlineCollection && (
            <span className="inline-flex items-center rounded-md bg-amber-500 px-1.5 py-0.5 text-[10px] font-black text-slate-950 shrink-0">
              集金期間中
            </span>
          )}
          {paypayEnabled && (
            <span className="inline-flex items-center rounded-md bg-[#FF0033] px-1.5 py-0.5 text-[10px] font-bold text-white shrink-0">
              PayPay対応
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {collectionEval.collectionPeriodLabel && (
            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[10px] font-semibold text-muted-foreground tabular-nums">
              <Calendar className="w-3 h-3" />
              {periodBadgePrefix}: {collectionEval.collectionPeriodLabel}
            </span>
          )}
          <span className="text-sm font-extrabold text-foreground tabular-nums">
            ¥{totalAmount.toLocaleString()}
          </span>
        </div>
      </div>

      <div className="p-3 space-y-3">
        {/* PayPay 送金案内ブロック */}
        {canShowPayPaySendControls && !hasAnyUnpaid && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              PayPay送金案内は申告・確認後に折りたたんでいます
            </span>
            <button
              type="button"
              onClick={() => setShowPayPayDetailsWhenDone((prev) => !prev)}
              className="text-[11px] font-bold text-primary hover:underline shrink-0"
            >
              {showPayPayDetailsWhenDone
                ? "PayPay送金情報を隠す"
                : "PayPay送金情報を表示"}
            </button>
          </div>
        )}

        {showPayPaySection && (
          <div className="rounded-xl border border-[#FF0033]/25 bg-[#FF0033]/[0.04] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center rounded-md bg-[#FF0033] px-2 py-0.5 text-[11px] font-bold text-white">
                  PayPay 送金（手数料0円）
                </span>
                {paymentConfig.paypayDisplayName && (
                  <span className="text-xs font-bold text-foreground">
                    受取先: {paymentConfig.paypayDisplayName}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-semibold text-muted-foreground">
                1. 送金 → 2. 下の「支払済を申告」
              </span>
            </div>

            {!hasPayPayDest && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  PayPayの受取先（ID / 送金リンク / QR画像）は幹事の案内または連絡にてご確認ください。
                </span>
              </div>
            )}

            {/* 1タップコピー用チップ */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  handleCopyText("amount", String(copyAmountValue))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-muted transition-colors"
              >
                {copiedField === "amount" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                )}
                <span>
                  金額をコピー: ¥{copyAmountValue.toLocaleString()}
                </span>
              </button>

              {paymentConfig.paypayId && (
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText("paypayId", paymentConfig.paypayId)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-muted transition-colors"
                >
                  {copiedField === "paypayId" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                  )}
                  <span>PayPay ID: {paymentConfig.paypayId}</span>
                </button>
              )}

              {suggestedMemo && (
                <button
                  type="button"
                  onClick={() => handleCopyText("memo", suggestedMemo)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-muted transition-colors max-w-full"
                >
                  {copiedField === "memo" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  )}
                  <span className="truncate">
                    送金メモ例: {suggestedMemo}
                  </span>
                </button>
              )}
            </div>

            {/* 請求・Myコードリンクボタン＆生成QR */}
            {paymentConfig.paypayLinkUrl && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void openExternalUrlInDefaultBrowser(
                        paymentConfig.paypayLinkUrl,
                        { liff, preserveExactQuery: true }
                      )
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FF0033] hover:bg-[#E0002B] px-3.5 py-2 text-xs font-bold text-white transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    PayPayで送金画面を開く
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowGeneratedLinkQr((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    {showGeneratedLinkQr
                      ? "リンクQRを閉じる"
                      : "リンクQRを表示（別端末で読み取り）"}
                  </button>
                </div>

                {showGeneratedLinkQr && (
                  <div className="flex flex-col items-center gap-1.5 rounded-xl border border-border bg-white p-3 w-fit">
                    <QrCodeSvg
                      value={paymentConfig.paypayLinkUrl}
                      size={172}
                      alt="PayPay送金リンクQR"
                    />
                    <span className="text-[10px] font-semibold text-slate-600">
                      別端末のPayPayアプリでスキャンして送金できます
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* アップロード済みMyコードQR画像 */}
            {paymentConfig.paypayQrImageUrl && (
              <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-2.5">
                <button
                  type="button"
                  onClick={() => setQrZoomOpen(true)}
                  className="shrink-0 rounded-lg border border-border bg-white p-1 hover:border-[#FF0033] transition-colors"
                  aria-label="PayPay QRコードを拡大表示"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={paymentConfig.paypayQrImageUrl}
                    alt="PayPay QRコード"
                    className="w-20 h-20 object-contain"
                  />
                </button>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-xs font-bold text-foreground">
                    PayPay マイコード / QR画像
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    拡大画像を保存して、PayPayアプリ「スキャン」右下の写真アイコンから読み込むこともできます。
                  </p>
                  <button
                    type="button"
                    onClick={() => setQrZoomOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 hover:bg-muted px-2.5 py-1 text-[11px] font-bold text-foreground transition-colors"
                  >
                    <Maximize2 className="w-3 h-3" />
                    タップして拡大表示
                  </button>
                </div>
              </div>
            )}

            {hasPayPayDest && (
              <p className="text-[10.5px] text-muted-foreground leading-relaxed">
                ※ ご自身の受取リンク・QRを同じPayPayアカウントで開くと、PayPay仕様上「支払いに使えないQRコードです」と表示されます（別アカウントの端末から開くと送金できます）。期限切れ等で開けない場合は上のPayPay IDをコピーして送金してください。
              </p>
            )}
          </div>
        )}

        {/* 支払い案内メモ（PayPay以外の振込・現金案内も含め常に表示） */}
        {paymentConfig.paymentGuide && (
          <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-foreground">
            <Info className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
            <p className="whitespace-pre-wrap leading-relaxed">
              {paymentConfig.paymentGuide}
            </p>
          </div>
        )}

        {/* 世帯・メンバーごとの3状態支払いステータス＆申告フォーム */}
        <div className="space-y-2">
          {payableTargets.map((target) => {
            const submitting = isTargetSubmitting(target.householdKey);
            const selectedMethod =
              selectedMethodByKey[target.householdKey] || defaultMethod;
            const noteVal = noteByKey[target.householdKey] ?? "";
            const breakdownText =
              target.tierBreakdown.length > 0
                ? target.tierBreakdown
                    .map(
                      (b) =>
                        `${b.label}${
                          b.count > 1 ? `×${b.count}` : ""
                        }: ¥${b.subtotal.toLocaleString()}`
                    )
                    .join(" / ")
                : "";

            if (target.paymentStatus === "confirmed") {
              const methodMeta = target.paymentMethod
                ? getSpecialEventPaymentMethodMeta(target.paymentMethod)
                : null;
              const confirmedLabel = formatPaymentDateTimeShort(
                target.paymentConfirmedAtIso
              );
              return (
                <div
                  key={target.householdKey}
                  className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="text-xs font-bold text-foreground">
                        {target.householdLabel}
                      </span>
                      <span className="inline-flex items-center rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                        受領確認済
                      </span>
                      {methodMeta && (
                        <span className="inline-flex items-center rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                          {methodMeta.shortLabel}
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-extrabold text-foreground tabular-nums">
                      ¥{target.totalFeeAmount.toLocaleString()}
                    </span>
                  </div>
                  {(confirmedLabel ||
                    target.paymentConfirmedByName ||
                    target.payerNote ||
                    breakdownText) && (
                    <div className="text-[11px] text-muted-foreground space-y-0.5 pl-5">
                      {breakdownText && <div>内訳: {breakdownText}</div>}
                      {target.payerNote && <div>メモ: {target.payerNote}</div>}
                      {(confirmedLabel || target.paymentConfirmedByName) && (
                        <div>
                          確認: {confirmedLabel}
                          {target.paymentConfirmedByName
                            ? `（${target.paymentConfirmedByName}）`
                            : ""}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            }

            if (target.paymentStatus === "reported") {
              const methodMeta = target.paymentMethod
                ? getSpecialEventPaymentMethodMeta(target.paymentMethod)
                : null;
              const reportedLabel = formatPaymentDateTimeShort(
                target.paymentReportedAtIso
              );
              return (
                <div
                  key={target.householdKey}
                  className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="text-xs font-bold text-foreground">
                        {target.householdLabel}
                      </span>
                      <span className="inline-flex items-center rounded-md bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white">
                        支払済を申告済（確認待ち）
                      </span>
                      {methodMeta && (
                        <span className="inline-flex items-center rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                          {methodMeta.shortLabel}
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-extrabold text-foreground tabular-nums">
                      ¥{target.totalFeeAmount.toLocaleString()}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pl-5">
                    <div className="text-[11px] text-muted-foreground space-y-0.5">
                      {breakdownText && (
                        <div>内訳: {breakdownText}</div>
                      )}
                      {target.payerNote && <div>メモ: {target.payerNote}</div>}
                      {reportedLabel && <div>申告日時: {reportedLabel}</div>}
                    </div>

                    {event.status !== "archived" && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() =>
                          void onReportPayment({
                            eventId: event.id,
                            householdKey: target.householdKey,
                            action: "cancel",
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-card hover:bg-muted px-2.5 py-1 text-[11px] font-semibold text-foreground disabled:opacity-50 transition-colors"
                      >
                        {submitting ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Undo2 className="w-3 h-3" />
                        )}
                        申告を取り消す
                      </button>
                    )}
                  </div>
                </div>
              );
            }

            // 未申告 ("unpaid")
            return (
              <div
                key={target.householdKey}
                className="rounded-lg border border-border bg-muted/20 p-2.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-foreground">
                        {target.householdLabel}
                      </span>
                      <span className="inline-flex items-center rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">
                        未申告
                      </span>
                    </div>
                    {breakdownText && (
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        内訳: {breakdownText}
                      </div>
                    )}
                  </div>
                  <span className="text-sm font-extrabold text-foreground tabular-nums shrink-0">
                    ¥{target.totalFeeAmount.toLocaleString()}
                  </span>
                </div>

                {collectionEval.phase === "ended" ? (
                  <div className="text-[11px] font-bold text-muted-foreground">
                    終了済みのため支払申告はできません。
                  </div>
                ) : collectionEval.isWaitingForDeadline ? (
                  <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 p-2.5 space-y-1">
                    <div className="text-[11.5px] font-black text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                      <span>
                        回答締切後の「集金期間」にお支払い受付を開始します
                      </span>
                    </div>
                    <div className="text-[11px] font-bold text-sky-900/90 dark:text-sky-200/90 pl-5 space-y-0.5">
                      <div>
                        お支払い予定額: ¥{target.totalFeeAmount.toLocaleString()}
                        {collectionEval.collectionPeriodLabel
                          ? `（${periodBadgePrefix}: ${collectionEval.collectionPeriodLabel}）`
                          : ""}
                      </div>
                      <div className="text-muted-foreground">
                        締切後にこちらへPayPay送金ボタンと「支払済を申告する」が表示されます。
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-muted-foreground mr-0.5">
                        支払方法:
                      </span>
                      {paymentConfig.allowedMethods.map((methodKey) => {
                        const meta =
                          getSpecialEventPaymentMethodMeta(methodKey);
                        const active = selectedMethod === methodKey;
                        const activeClass =
                          methodKey === "paypay"
                            ? "border-[#FF0033] bg-[#FF0033] text-white"
                            : "border-primary bg-primary text-primary-foreground";
                        return (
                          <button
                            key={methodKey}
                            type="button"
                            onClick={() =>
                              setSelectedMethodByKey((prev) => ({
                                ...prev,
                                [target.householdKey]: methodKey,
                              }))
                            }
                            className={`inline-flex items-center rounded-md border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                              active
                                ? activeClass
                                : "border-border bg-card text-foreground hover:bg-muted"
                            }`}
                          >
                            {meta.shortLabel}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={noteVal}
                        maxLength={120}
                        onChange={(e) =>
                          setNoteByKey((prev) => ({
                            ...prev,
                            [target.householdKey]: e.target.value,
                          }))
                        }
                        placeholder="メモ（任意: 例 PayPay送金済 / 〇〇太郎分）"
                        className="flex-1 min-w-0 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() =>
                          void onReportPayment({
                            eventId: event.id,
                            householdKey: target.householdKey,
                            action: "report",
                            paymentMethod: selectedMethod,
                            payerNote: noteVal.trim(),
                          })
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0f172a] hover:bg-[#1e293b] dark:bg-primary dark:hover:bg-primary/90 px-3.5 py-2 text-xs font-bold text-white dark:text-primary-foreground disabled:opacity-50 transition-colors shrink-0"
                      >
                        {submitting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        支払済を申告する
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* PayPay QRコード拡大モーダル（createPortal、透過ぼかし不使用） */}
      {qrZoomOpen &&
        paymentConfig.paypayQrImageUrl &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[10050] flex items-center justify-center bg-black/85 p-4"
            onClick={() => setQrZoomOpen(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-border bg-card overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between bg-[#0f172a] px-4 py-3 text-white">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded bg-[#FF0033] px-1.5 py-0.5 text-[10px] font-bold text-white">
                    PayPay
                  </span>
                  <span className="text-sm font-bold">
                    受取QRコード拡大表示
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setQrZoomOpen(false)}
                  className="rounded-lg p-1 text-white/80 hover:bg-white/10 hover:text-white"
                  aria-label="閉じる"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 flex flex-col items-center gap-3">
                <div className="rounded-xl border border-border bg-white p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={paymentConfig.paypayQrImageUrl}
                    alt="PayPay QRコード拡大画像"
                    className="w-64 h-64 object-contain"
                  />
                </div>
                <div className="text-center space-y-1">
                  {paymentConfig.paypayDisplayName && (
                    <div className="text-sm font-bold text-foreground">
                      受取人: {paymentConfig.paypayDisplayName}
                    </div>
                  )}
                  <div className="text-xs font-bold text-foreground tabular-nums">
                    お支払い金額: ¥{copyAmountValue.toLocaleString()}
                  </div>
                  {paymentConfig.paypayId && (
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText("modal-id", paymentConfig.paypayId)
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
                    >
                      {copiedField === "modal-id" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                      )}
                      PayPay IDをコピー: {paymentConfig.paypayId}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setQrZoomOpen(false)}
                  className="w-full rounded-xl border border-border bg-muted/40 hover:bg-muted py-2 text-xs font-bold text-foreground transition-colors"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
