// filepath: src/components/liff/FeePayPayCard.tsx
"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Maximize2,
  QrCode,
  X,
} from "lucide-react";
import { QrCodeSvg } from "@/components/common/QrCodeSvg";
import { useLiff } from "@/components/liff/LiffProvider";
import { openExternalUrlInDefaultBrowser } from "@/lib/liff/external-link";
import {
  buildPayPayTransferMemoSuggestion,
  hasFeePayPayDestinationConfigured,
  sanitizeFeePayPayConfig,
  type FeeEventDetailItem,
} from "@/lib/liff/fee-ledger-schema";

export interface FeePayPayCardProps {
  event: FeeEventDetailItem;
}

export function FeePayPayCard({ event }: FeePayPayCardProps) {
  const { liff } = useLiff();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const paypayEnabled = event.allowedMethods.includes("paypay");
  const paypayConfig = useMemo(
    () => sanitizeFeePayPayConfig(event.paypayConfig),
    [event.paypayConfig]
  );
  const hasPayPayDest = hasFeePayPayDestinationConfigured(paypayConfig);

  const unpaidMyTargets = useMemo(
    () => event.myTargetRecords.filter((r) => r.status === "unpaid"),
    [event.myTargetRecords]
  );
  const defaultExpanded =
    event.status === "open" && unpaidMyTargets.length > 0;

  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [showGeneratedLinkQr, setShowGeneratedLinkQr] = useState(false);
  const [qrZoomOpen, setQrZoomOpen] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded, event.id]);

  if (!paypayEnabled || !hasPayPayDest) {
    return null;
  }

  const unpaidTotal = unpaidMyTargets.reduce(
    (sum, r) => sum + Math.max(0, r.amount),
    0
  );
  const myTotal = event.myTargetRecords.reduce(
    (sum, r) => sum + Math.max(0, r.amount),
    0
  );
  const copyAmountValue =
    unpaidTotal > 0 ? unpaidTotal : myTotal > 0 ? myTotal : event.defaultAmount;

  const memoTargetLabel =
    unpaidMyTargets.length === 1
      ? unpaidMyTargets[0].targetName
      : unpaidMyTargets.length > 1
      ? `${unpaidMyTargets[0].targetName} 他`
      : event.myTargetRecords.length === 1
      ? event.myTargetRecords[0].targetName
      : event.myTargetRecords.length > 1
      ? `${event.myTargetRecords[0].targetName} 他`
      : "";

  const suggestedMemo = buildPayPayTransferMemoSuggestion({
    eventTitle: event.title,
    householdLabel: memoTargetLabel,
  });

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

  return (
    <div
      className="rounded-xl border border-[#FF0033]/25 bg-[#FF0033]/[0.04] p-3 space-y-2.5"
      onClick={(e) => e.stopPropagation()}
    >
      {/* ヘッダー行（未納対象がない時はコンパクト1行折りたたみ対応） */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="inline-flex items-center rounded-md bg-[#FF0033] px-2 py-0.5 text-[11px] font-black text-white shrink-0">
            PayPay 送金（手数料0円）
          </span>
          {paypayConfig.paypayDisplayName && (
            <span className="text-xs font-bold text-foreground truncate">
              受取先: {paypayConfig.paypayDisplayName}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-card hover:bg-muted px-2 py-1 text-[10.5px] font-bold text-foreground transition-colors cursor-pointer shrink-0"
        >
          <span>{expanded ? "送金情報を隠す" : "送金情報を表示"}</span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {expanded && (
        <div className="space-y-2.5">
          {event.myTargetRecords.length > 0 && unpaidMyTargets.length > 0 && (
            <p className="text-[10.5px] font-bold text-muted-foreground">
              手順：1. 下のボタンまたは PayPay ID で送金 → 2. 送金後すぐ下の「支払済を申告」をタップ
            </p>
          )}

          {/* 1タップコピー用チップ */}
          <div className="flex flex-wrap gap-1.5">
            {copyAmountValue > 0 && (
              <button
                type="button"
                onClick={() =>
                  handleCopyText("amount", String(copyAmountValue))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer"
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
            )}

            {paypayConfig.paypayId && (
              <button
                type="button"
                onClick={() =>
                  handleCopyText("paypayId", paypayConfig.paypayId)
                }
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer"
              >
                {copiedField === "paypayId" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                )}
                <span>PayPay ID: {paypayConfig.paypayId}</span>
              </button>
            )}

            {suggestedMemo && (
              <button
                type="button"
                onClick={() => handleCopyText("memo", suggestedMemo)}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-muted transition-colors max-w-full cursor-pointer"
              >
                {copiedField === "memo" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                )}
                <span className="truncate">送金メモ例: {suggestedMemo}</span>
              </button>
            )}
          </div>

          {/* 送金リンクボタン＆自動生成QR */}
          {paypayConfig.paypayLinkUrl && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void openExternalUrlInDefaultBrowser(
                      paypayConfig.paypayLinkUrl,
                      { liff, preserveExactQuery: true }
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FF0033] hover:bg-[#E0002B] px-3.5 py-2 text-xs font-bold text-white transition-colors cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  PayPayで送金画面を開く
                </button>

                <button
                  type="button"
                  onClick={() => setShowGeneratedLinkQr((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer"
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
                    value={paypayConfig.paypayLinkUrl}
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

          {/* アップロード済みマイコードQR画像 */}
          {paypayConfig.paypayQrImageUrl && (
            <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-2.5">
              <button
                type="button"
                onClick={() => setQrZoomOpen(true)}
                className="shrink-0 rounded-lg border border-border bg-white p-1 hover:border-[#FF0033] transition-colors cursor-pointer"
                aria-label="PayPay QRコードを拡大表示"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={paypayConfig.paypayQrImageUrl}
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
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 hover:bg-muted px-2.5 py-1 text-[11px] font-bold text-foreground transition-colors cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" />
                  タップして拡大表示
                </button>
              </div>
            </div>
          )}

          <p className="text-[10.5px] text-muted-foreground leading-relaxed">
            ※ ご自身の受取リンク・QRを同じPayPayアカウントで開くと、PayPay仕様上「支払いに使えないQRコードです」と表示されます（別アカウントの端末から開くと送金できます）。期限切れ等で開けない場合は上のPayPay IDをコピーして送金してください。
          </p>
        </div>
      )}

      {/* QRコード拡大表示モーダル（createPortal z-[10050]） */}
      {mounted &&
        qrZoomOpen &&
        paypayConfig.paypayQrImageUrl &&
        createPortal(
          <div
            className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-950/75 p-4"
            onClick={() => setQrZoomOpen(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-border bg-card shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between bg-[#0f172a] border-b-[3px] border-[#FF0033] px-4 py-3 text-white">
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
                  className="rounded-lg p-1 text-white/80 hover:bg-white/10 hover:text-white cursor-pointer"
                  aria-label="閉じる"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 flex flex-col items-center gap-3">
                <div className="rounded-xl border border-border bg-white p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={paypayConfig.paypayQrImageUrl}
                    alt="PayPay QRコード拡大画像"
                    className="w-64 h-64 object-contain"
                  />
                </div>
                <div className="text-center space-y-1">
                  {paypayConfig.paypayDisplayName && (
                    <div className="text-sm font-bold text-foreground">
                      受取人: {paypayConfig.paypayDisplayName}
                    </div>
                  )}
                  {copyAmountValue > 0 && (
                    <div className="text-xs font-bold text-foreground tabular-nums">
                      お支払い金額: ¥{copyAmountValue.toLocaleString()}
                    </div>
                  )}
                  {paypayConfig.paypayId && (
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText("modal-id", paypayConfig.paypayId)
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted cursor-pointer"
                    >
                      {copiedField === "modal-id" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                      )}
                      PayPay IDをコピー: {paypayConfig.paypayId}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setQrZoomOpen(false)}
                  className="w-full rounded-xl border border-border bg-muted/40 hover:bg-muted py-2 text-xs font-bold text-foreground transition-colors cursor-pointer"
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
