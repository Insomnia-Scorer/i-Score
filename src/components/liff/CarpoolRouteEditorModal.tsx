// filepath: src/components/liff/CarpoolRouteEditorModal.tsx
"use client";

import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { invalidateLiffApiCache } from "@/lib/liff/api-cache";
import { CarpoolRouteEditorFields } from "@/components/liff/CarpoolRouteEditorFields";
import {
  createEmptyCarpoolRouteConfig,
  sanitizeCarpoolRouteConfig,
  type CarpoolRouteConfig,
} from "@/lib/liff/carpool-route";
import type { SimpleCarpoolContextResponse } from "@/api/liff/carpool-simple";
import { Check, Loader2, Route, X } from "lucide-react";

export interface SavedCarpoolRouteResult {
  eventId: string;
  destination: string;
  notes: string;
  routeConfig: CarpoolRouteConfig;
  isDemo: boolean;
}

interface CarpoolRouteEditorModalProps {
  isOpen: boolean;
  teamId: string;
  eventId: string;
  initialDestination?: string;
  initialGatherLocation?: string;
  initialNotes?: string;
  initialRouteConfig?: CarpoolRouteConfig;
  onClose: () => void;
  onSaved: (result: SavedCarpoolRouteResult) => void;
}

export function CarpoolRouteEditorModal({
  isOpen,
  teamId,
  eventId,
  initialDestination = "",
  initialGatherLocation = "",
  initialNotes = "",
  initialRouteConfig,
  onClose,
  onSaved,
}: CarpoolRouteEditorModalProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [homeGround, setHomeGround] = useState("");
  const [venues, setVenues] = useState<Array<{ id: string; name: string }>>([]);
  const [eventSummary, setEventSummary] = useState<{
    title: string;
    dateLabel: string;
    timeLabel: string;
  }>({ title: "", dateLabel: "", timeLabel: "" });

  const [destinationInput, setDestinationInput] = useState(initialDestination);
  const [notesInput, setNotesInput] = useState(initialNotes);
  const [routeConfig, setRouteConfig] = useState<CarpoolRouteConfig>(() =>
    initialRouteConfig
      ? sanitizeCarpoolRouteConfig(initialRouteConfig)
      : {
          ...createEmptyCarpoolRouteConfig(),
          departureLocation: initialGatherLocation,
        }
  );

  const loadRouteContext = useCallback(async () => {
    if (!eventId) return;
    setIsLoading(true);
    try {
      const qs = new URLSearchParams({
        teamId: teamId || "demo-team",
        eventId,
      });
      const res = await fetch(
        `/api/liff/carpool-simple/context?${qs.toString()}`,
        {
          headers: { "x-iscore-bypass-cache": "1" },
        }
      );
      const data = (await res.json()) as SimpleCarpoolContextResponse;
      if (!res.ok || !data.success) {
        toast.error("ルート設定の読み込みに失敗しました");
        return;
      }

      setHomeGround(data.homeGround || "");
      setVenues(data.venues || []);

      const evMeta =
        data.events.find((e) => e.id === eventId) || data.events[0] || null;
      setEventSummary({
        title: evMeta?.title || "",
        dateLabel: evMeta?.dateLabel || "",
        timeLabel: evMeta?.timeLabel || "",
      });

      const isDemoTeam = !teamId || teamId === "demo-team";
      if (isDemoTeam && initialRouteConfig) {
        setRouteConfig(sanitizeCarpoolRouteConfig(initialRouteConfig));
        setDestinationInput(initialDestination);
        setNotesInput(initialNotes);
        return;
      }

      setDestinationInput(evMeta ? evMeta.location : initialDestination);
      setNotesInput(evMeta ? evMeta.notes : initialNotes);

      const nextRoute = sanitizeCarpoolRouteConfig(data.routeConfig);
      if (
        !data.hasSavedRouteConfig &&
        !nextRoute.departureLocation &&
        data.suggestedDepartureLocation
      ) {
        nextRoute.departureLocation = data.suggestedDepartureLocation;
      }
      setRouteConfig(nextRoute);
    } catch {
      toast.error("通信エラーが発生しました");
    } finally {
      setIsLoading(false);
    }
  }, [
    teamId,
    eventId,
    initialDestination,
    initialNotes,
    initialRouteConfig,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    setDestinationInput(initialDestination);
    setNotesInput(initialNotes);
    setRouteConfig(
      initialRouteConfig
        ? sanitizeCarpoolRouteConfig(initialRouteConfig)
        : {
            ...createEmptyCarpoolRouteConfig(),
            departureLocation: initialGatherLocation,
          }
    );
    void loadRouteContext();
  }, [
    isOpen,
    initialDestination,
    initialGatherLocation,
    initialNotes,
    initialRouteConfig,
    loadRouteContext,
  ]);

  const handleSave = useCallback(async () => {
    if (!eventId) {
      toast.error("対象の予定が見つかりません");
      return;
    }
    setIsSaving(true);
    try {
      const sanitizedRoute = sanitizeCarpoolRouteConfig(routeConfig);
      const res = await fetch("/api/liff/carpool-simple/route", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: teamId || "demo-team",
          eventId,
          destination: destinationInput.trim(),
          notes: notesInput.trim(),
          routeConfig: sanitizedRoute,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        isDemo?: boolean;
        eventId?: string;
        destination?: string;
        notes?: string;
        routeConfig?: CarpoolRouteConfig;
        error?: string;
      };
      if (!res.ok || !json.success) {
        toast.error(json.error || "ルートの保存に失敗しました");
        return;
      }

      invalidateLiffApiCache("/api/liff/carpool", { clearLastKnownGood: true });
      invalidateLiffApiCache("/api/liff/carpool-convoy", {
        clearLastKnownGood: true,
      });
      invalidateLiffApiCache("/api/liff/match-ops-context", {
        clearLastKnownGood: true,
      });
      invalidateLiffApiCache("/api/liff/matches", { clearLastKnownGood: true });

      toast.success("出発地・ルートを保存しました！");
      onSaved({
        eventId: json.eventId || eventId,
        destination: json.destination ?? destinationInput.trim(),
        notes: json.notes ?? notesInput.trim(),
        routeConfig: json.routeConfig ?? sanitizedRoute,
        isDemo: Boolean(json.isDemo),
      });
    } catch {
      toast.error("通信エラーにより保存できませんでした");
    } finally {
      setIsSaving(false);
    }
  }, [teamId, eventId, destinationInput, notesInput, routeConfig, onSaved]);

  if (!isOpen || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-[#eef2f6] dark:bg-background text-foreground shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 上帯ダークキャップ */}
        <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-teal-500 text-slate-950 flex items-center justify-center shrink-0">
              <Route className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-white truncate">
                出発地・ルートの編集
              </h2>
              <p className="text-[11px] font-bold text-slate-300 truncate">
                {eventSummary.title
                  ? `${eventSummary.dateLabel} ${eventSummary.title}`
                  : "集合場所・経由地・目的地・復路ルートを設定"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* スクロールボディ */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          {isLoading ? (
            <div className="py-14 flex flex-col items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
              <span className="text-xs font-bold">
                ルート設定と施設マスタを読み込み中...
              </span>
            </div>
          ) : (
            <>
              <section className="rounded-2xl border border-border bg-card p-3.5 shadow-2xs space-y-3">
                <CarpoolRouteEditorFields
                  routeConfig={routeConfig}
                  onChangeRouteConfig={setRouteConfig}
                  destination={destinationInput}
                  onChangeDestination={setDestinationInput}
                  homeGround={homeGround}
                  venues={venues}
                  defaultTimeLabel={eventSummary.timeLabel}
                />

                <div className="pt-2 border-t border-border space-y-1">
                  <label className="block text-[11px] font-black text-muted-foreground">
                    連絡メモ（任意・注意事項欄に表示）
                  </label>
                  <input
                    type="text"
                    value={notesInput}
                    onChange={(e) => setNotesInput(e.target.value)}
                    placeholder="例: 7:45正門前集合 / 第2駐車場へ駐車"
                    className="w-full h-9 px-3 rounded-xl border border-border bg-background text-foreground text-xs font-bold"
                  />
                </div>
              </section>
            </>
          )}
        </div>

        {/* 最下部フッター（Safe Area 完全対応） */}
        <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl border border-border bg-muted text-foreground text-xs font-black cursor-pointer"
          >
            キャンセル
          </button>

          <button
            type="button"
            disabled={isLoading || isSaving}
            onClick={() => void handleSave()}
            className="h-10 px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer transition-colors"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>ルートを保存</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
