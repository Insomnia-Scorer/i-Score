// filepath: src/components/liff/CarpoolRouteEditorFields.tsx
"use client";

import React, { useMemo, useState } from "react";
import {
  MAX_CARPOOL_ROUTE_WAYPOINTS,
  type CarpoolRouteConfig,
  type CarpoolRouteStop,
} from "@/lib/liff/carpool-route";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Clock,
  Flag,
  MapPin,
  Plus,
  RefreshCw,
  Route,
  Trash2,
} from "lucide-react";

export interface CarpoolRouteEditorFieldsProps {
  routeConfig: CarpoolRouteConfig;
  onChangeRouteConfig: (
    updater: (prev: CarpoolRouteConfig) => CarpoolRouteConfig
  ) => void;
  destination: string;
  onChangeDestination: (val: string) => void;
  homeGround?: string;
  venues?: Array<{ id: string; name: string }>;
  defaultTimeLabel?: string;
  hideGatherTimeInput?: boolean;
}

function makeStopId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

function moveItem<T>(arr: readonly T[], fromIdx: number, toIdx: number): T[] {
  if (toIdx < 0 || toIdx >= arr.length || fromIdx === toIdx) return [...arr];
  const next = [...arr];
  const [item] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, item);
  return next;
}

export function CarpoolRouteEditorFields({
  routeConfig,
  onChangeRouteConfig,
  destination,
  onChangeDestination,
  homeGround = "",
  venues = [],
  defaultTimeLabel = "",
  hideGatherTimeInput = false,
}: CarpoolRouteEditorFieldsProps) {
  const [showOutboundVenuePicker, setShowOutboundVenuePicker] = useState(false);

  const cleanHomeGround = homeGround.trim();
  const dedupedVenues = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string }> = [];
    for (const v of venues) {
      const cleanName = (v.name || "").trim();
      if (!cleanName) continue;
      const key = cleanName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ id: v.id, name: cleanName });
    }
    return list;
  }, [venues]);

  const nonHomeVenues = useMemo(() => {
    if (!cleanHomeGround) return dedupedVenues;
    const homeLower = cleanHomeGround.toLowerCase();
    return dedupedVenues.filter((v) => v.name.toLowerCase() !== homeLower);
  }, [dedupedVenues, cleanHomeGround]);

  const hasHomeGroundInVenues = useMemo(() => {
    if (!cleanHomeGround) return false;
    const homeLower = cleanHomeGround.toLowerCase();
    return dedupedVenues.some((v) => v.name.toLowerCase() === homeLower);
  }, [dedupedVenues, cleanHomeGround]);

  const outboundStops = routeConfig.outboundWaypoints;
  const returnStops = routeConfig.returnWaypoints;
  const cleanDep = routeConfig.departureLocation.trim();
  const cleanDest = destination.trim();

  const updateOutboundStop = (
    idx: number,
    patch: Partial<CarpoolRouteStop>
  ) => {
    onChangeRouteConfig((prev) => ({
      ...prev,
      outboundWaypoints: prev.outboundWaypoints.map((st, i) =>
        i === idx ? { ...st, ...patch } : st
      ),
    }));
  };

  const updateReturnStop = (
    idx: number,
    patch: Partial<CarpoolRouteStop>
  ) => {
    onChangeRouteConfig((prev) => ({
      ...prev,
      returnWaypoints: prev.returnWaypoints.map((st, i) =>
        i === idx ? { ...st, ...patch } : st
      ),
    }));
  };

  const handleAddOutboundStop = (initialName = "") => {
    if (outboundStops.length >= MAX_CARPOOL_ROUTE_WAYPOINTS) return;
    onChangeRouteConfig((prev) => {
      if (prev.outboundWaypoints.length >= MAX_CARPOOL_ROUTE_WAYPOINTS) {
        return prev;
      }
      return {
        ...prev,
        outboundWaypoints: [
          ...prev.outboundWaypoints,
          { id: makeStopId("wp"), name: initialName },
        ],
      };
    });
  };

  const handleAddReturnStop = (initialName = "") => {
    if (returnStops.length >= MAX_CARPOOL_ROUTE_WAYPOINTS) return;
    onChangeRouteConfig((prev) => {
      if (prev.returnWaypoints.length >= MAX_CARPOOL_ROUTE_WAYPOINTS) {
        return prev;
      }
      return {
        ...prev,
        returnWaypoints: [
          ...prev.returnWaypoints,
          { id: makeStopId("rwp"), name: initialName },
        ],
      };
    });
  };

  const handleSwapDepartureAndDestination = () => {
    const prevDep = routeConfig.departureLocation;
    const prevDest = destination;
    onChangeRouteConfig((prev) => ({
      ...prev,
      departureLocation: prevDest,
    }));
    onChangeDestination(prevDep);
  };

  const suggestedTimeLabel = defaultTimeLabel.trim()
    ? `${defaultTimeLabel.trim()} 集合`
    : "";

  const timePickerValue = useMemo(() => {
    const m = routeConfig.gatherTimeText.match(/(\d{1,2}):(\d{2})/);
    if (!m) return "";
    return `${m[1].padStart(2, "0")}:${m[2]}`;
  }, [routeConfig.gatherTimeText]);

  return (
    <div className="space-y-3 text-xs">
      {/* 現在のルートプレビューバー */}
      <div className="p-2.5 rounded-xl bg-muted border border-border flex items-center gap-1.5 flex-wrap">
        <span className="px-2 py-0.5 rounded-md bg-teal-600 text-white text-[10.5px] font-black shrink-0 inline-flex items-center gap-1">
          <Route className="w-3 h-3" />
          <span>往路</span>
        </span>
        <span
          className={`px-2 py-0.5 rounded-md text-[11px] font-black truncate max-w-[140px] ${
            cleanDep
              ? "bg-card text-foreground border border-border"
              : "bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-500/35"
          }`}
        >
          {cleanDep || "出発地未設定"}
        </span>
        {outboundStops.length > 0 && (
          <>
            <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-500/35 text-[10.5px] font-black shrink-0">
              経由{outboundStops.length}件
            </span>
          </>
        )}
        <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        <span
          className={`px-2 py-0.5 rounded-md text-[11px] font-black truncate max-w-[140px] ${
            cleanDest
              ? "bg-card text-foreground border border-border"
              : "bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-500/35"
          }`}
        >
          {cleanDest || "目的地未設定"}
        </span>
      </div>

      {/* 集合・出発時刻 */}
      {!hideGatherTimeInput && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label className="flex items-center gap-1 text-[11px] font-black text-muted-foreground">
              <Clock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>集合・出発時刻（任意）</span>
            </label>
            {suggestedTimeLabel &&
              routeConfig.gatherTimeText.trim() !== suggestedTimeLabel && (
                <button
                  type="button"
                  onClick={() =>
                    onChangeRouteConfig((prev) => ({
                      ...prev,
                      gatherTimeText: suggestedTimeLabel,
                    }))
                  }
                  className="px-2 py-0.5 rounded-md bg-sky-500/12 hover:bg-sky-500/20 text-sky-800 dark:text-sky-300 border border-sky-500/30 text-[10.5px] font-black cursor-pointer"
                >
                  予定時刻({suggestedTimeLabel})を反映
                </button>
              )}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={routeConfig.gatherTimeText}
              maxLength={40}
              onChange={(e) => {
                const val = e.target.value;
                onChangeRouteConfig((prev) => ({
                  ...prev,
                  gatherTimeText: val,
                }));
              }}
              placeholder={
                suggestedTimeLabel
                  ? `例: ${suggestedTimeLabel} / 08:00 出発`
                  : "例: 07:45 集合 / 08:00 出発"
              }
              className="flex-1 min-w-0 h-9 px-3 rounded-xl border border-border bg-background text-foreground text-xs font-bold"
            />
            <input
              type="time"
              aria-label="時刻を選択"
              value={timePickerValue}
              onChange={(e) => {
                const t = e.target.value;
                if (!t) return;
                onChangeRouteConfig((prev) => ({
                  ...prev,
                  gatherTimeText: `${t} 集合`,
                }));
              }}
              className="w-[104px] h-9 px-2 rounded-xl border border-border bg-background text-foreground text-xs font-bold shrink-0"
            />
          </div>
        </div>
      )}

      {/* 出発地（集合場所） */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 text-[11px] font-black text-foreground">
            <span className="px-1.5 py-0.5 rounded bg-teal-600 text-white text-[10px] font-black">
              出発
            </span>
            <MapPin className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span>出発地（集合場所）</span>
          </label>
          {cleanDep && (
            <button
              type="button"
              onClick={() =>
                onChangeRouteConfig((prev) => ({
                  ...prev,
                  departureLocation: "",
                }))
              }
              className="px-2 py-0.5 rounded-md border border-border bg-muted hover:bg-muted/80 text-muted-foreground text-[10.5px] font-black cursor-pointer"
            >
              現地集合（クリア）
            </button>
          )}
        </div>
        <input
          type="text"
          value={routeConfig.departureLocation}
          maxLength={80}
          onChange={(e) => {
            const val = e.target.value;
            onChangeRouteConfig((prev) => ({
              ...prev,
              departureLocation: val,
            }));
          }}
          placeholder="例: 〇〇小学校 正門前 / △△駅南口"
          className="w-full h-9 px-3 rounded-xl border border-border bg-background text-foreground text-xs font-bold"
        />
        {(cleanHomeGround || nonHomeVenues.length > 0) && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {cleanHomeGround && (
              <button
                type="button"
                onClick={() =>
                  onChangeRouteConfig((prev) => ({
                    ...prev,
                    departureLocation: cleanHomeGround,
                  }))
                }
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 cursor-pointer ${
                  cleanDep === cleanHomeGround
                    ? "bg-teal-600 text-white border-teal-600 font-black"
                    : "bg-muted text-foreground border-border hover:bg-muted/80"
                }`}
              >
                🏠 {cleanHomeGround}
              </button>
            )}
            {nonHomeVenues.slice(0, 8).map((v) => (
              <button
                key={`dep-${v.id}`}
                type="button"
                onClick={() =>
                  onChangeRouteConfig((prev) => ({
                    ...prev,
                    departureLocation: v.name,
                  }))
                }
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 cursor-pointer ${
                  cleanDep === v.name
                    ? "bg-teal-600 text-white border-teal-600 font-black"
                    : "bg-muted text-foreground border-border hover:bg-muted/80"
                }`}
              >
                {v.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 経由地（途中合流・休憩など・任意） */}
      <div className="pl-3 border-l-2 border-teal-600/40 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-black text-muted-foreground">
            経由地（途中合流・休憩など・任意）
          </span>
          {outboundStops.length > 0 && (
            <span className="text-[10.5px] font-black text-amber-700 dark:text-amber-300 tabular-nums">
              {outboundStops.length}/{MAX_CARPOOL_ROUTE_WAYPOINTS}
            </span>
          )}
        </div>

        {outboundStops.map((stop, idx) => (
          <div
            key={stop.id}
            className="p-2.5 rounded-xl border border-border bg-muted/50 space-y-2"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-black tabular-nums">
                経由{idx + 1}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() =>
                    onChangeRouteConfig((prev) => ({
                      ...prev,
                      outboundWaypoints: moveItem(
                        prev.outboundWaypoints,
                        idx,
                        idx - 1
                      ),
                    }))
                  }
                  title="上へ移動"
                  className="w-7 h-7 rounded-lg border border-border bg-card text-foreground flex items-center justify-center disabled:opacity-35 cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === outboundStops.length - 1}
                  onClick={() =>
                    onChangeRouteConfig((prev) => ({
                      ...prev,
                      outboundWaypoints: moveItem(
                        prev.outboundWaypoints,
                        idx,
                        idx + 1
                      ),
                    }))
                  }
                  title="下へ移動"
                  className="w-7 h-7 rounded-lg border border-border bg-card text-foreground flex items-center justify-center disabled:opacity-35 cursor-pointer"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeRouteConfig((prev) => ({
                      ...prev,
                      outboundWaypoints: prev.outboundWaypoints.filter(
                        (_, i) => i !== idx
                      ),
                    }))
                  }
                  title="経由地を削除"
                  className="w-7 h-7 rounded-lg border border-border bg-card hover:bg-red-600 hover:text-white text-muted-foreground flex items-center justify-center cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <input
              type="text"
              value={stop.name}
              maxLength={80}
              onChange={(e) =>
                updateOutboundStop(idx, { name: e.target.value })
              }
              placeholder="例: 〇〇IC / △△コンビニ前 / 〇〇駅"
              className="w-full h-9 px-3 rounded-xl border border-border bg-card text-foreground text-xs font-bold"
            />

            <div className="grid grid-cols-12 gap-1.5">
              <input
                type="text"
                value={stop.time || ""}
                maxLength={30}
                onChange={(e) =>
                  updateOutboundStop(idx, { time: e.target.value })
                }
                placeholder="通過時刻 (例: 08:15)"
                className="col-span-5 h-8 px-2.5 rounded-lg border border-border bg-card text-foreground text-[11px] font-bold"
              />
              <input
                type="text"
                value={stop.note || ""}
                maxLength={80}
                onChange={(e) =>
                  updateOutboundStop(idx, { note: e.target.value })
                }
                placeholder="メモ (例: 2号車合流・休憩)"
                className="col-span-7 h-8 px-2.5 rounded-lg border border-border bg-card text-foreground text-[11px] font-bold"
              />
            </div>
          </div>
        ))}

        {outboundStops.length < MAX_CARPOOL_ROUTE_WAYPOINTS && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => handleAddOutboundStop("")}
                className="h-8 px-3 rounded-xl border border-dashed border-teal-600/50 bg-card hover:bg-teal-500/10 text-teal-700 dark:text-teal-300 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>経由地を追加</span>
              </button>
              {dedupedVenues.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowOutboundVenuePicker((v) => !v)}
                  className="h-8 px-2.5 rounded-xl border border-border bg-muted hover:bg-muted/80 text-foreground text-[11px] font-bold cursor-pointer"
                >
                  {showOutboundVenuePicker
                    ? "施設候補を閉じる"
                    : "登録施設から追加"}
                </button>
              )}
            </div>
            {showOutboundVenuePicker && dedupedVenues.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                {dedupedVenues.slice(0, 8).map((v) => (
                  <button
                    key={`wp-v-${v.id}`}
                    type="button"
                    onClick={() => {
                      handleAddOutboundStop(v.name);
                      setShowOutboundVenuePicker(false);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    ＋ {v.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 目的地（球場・グラウンド） */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className="flex items-center gap-1.5 text-[11px] font-black text-foreground">
            <span className="px-1.5 py-0.5 rounded bg-primary text-primary-foreground text-[10px] font-black">
              到着
            </span>
            <Flag className="w-3.5 h-3.5 text-primary" />
            <span>目的地（球場・グラウンド名）</span>
          </label>
          <button
            type="button"
            onClick={handleSwapDepartureAndDestination}
            className="px-2 py-0.5 rounded-md border border-border bg-muted hover:bg-muted/80 text-foreground text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
          >
            <ArrowUpDown className="w-3 h-3 text-teal-600" />
            <span>出発地と目的地を入替</span>
          </button>
        </div>
        <input
          type="text"
          value={destination}
          maxLength={80}
          onChange={(e) => onChangeDestination(e.target.value)}
          placeholder="例: 〇〇市民球場"
          className="w-full h-9 px-3 rounded-xl border border-border bg-background text-foreground text-xs font-bold"
        />
        {(dedupedVenues.length > 0 || cleanHomeGround) && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {dedupedVenues.slice(0, 8).map((v) => (
              <button
                key={`dest-${v.id}`}
                type="button"
                onClick={() => onChangeDestination(v.name)}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 cursor-pointer ${
                  cleanDest === v.name
                    ? "bg-teal-600 text-white border-teal-600 font-black"
                    : "bg-muted text-foreground border-border hover:bg-muted/80"
                }`}
              >
                {v.name}
              </button>
            ))}
            {cleanHomeGround && !hasHomeGroundInVenues && (
              <button
                type="button"
                onClick={() => onChangeDestination(cleanHomeGround)}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 cursor-pointer ${
                  cleanDest === cleanHomeGround
                    ? "bg-teal-600 text-white border-teal-600 font-black"
                    : "bg-muted text-foreground border-border hover:bg-muted/80"
                }`}
              >
                🏠 {cleanHomeGround}
              </button>
            )}
          </div>
        )}
      </div>

      {/* 帰り便（復路）ルート設定 */}
      <div className="rounded-xl border border-border bg-muted/40 overflow-hidden">
        <button
          type="button"
          onClick={() =>
            onChangeRouteConfig((prev) => ({
              ...prev,
              hasReturnRouteOverride: !prev.hasReturnRouteOverride,
            }))
          }
          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-muted/70 transition-colors"
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-foreground min-w-0">
            <RefreshCw
              className={`w-3.5 h-3.5 shrink-0 ${
                routeConfig.hasReturnRouteOverride
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-muted-foreground"
              }`}
            />
            <span className="truncate">帰り便（復路）のルートを個別設定</span>
          </span>
          <span
            className={`px-2 py-0.5 rounded text-[10px] font-black shrink-0 ${
              routeConfig.hasReturnRouteOverride
                ? "bg-amber-500 text-slate-950"
                : "bg-card text-muted-foreground border border-border"
            }`}
          >
            {routeConfig.hasReturnRouteOverride ? "個別設定ON" : "往路の逆ルート"}
          </span>
        </button>

        {!routeConfig.hasReturnRouteOverride ? (
          <div className="px-3 pb-2.5 text-[11px] font-bold text-muted-foreground">
            帰り便は「{cleanDest || "目的地"}
            {outboundStops.length > 0 ? " ➔ 経由地(逆順)" : ""} ➔{" "}
            {cleanDep || "出発地と同じ場所"}」で自動案内されます。
          </div>
        ) : (
          <div className="p-3 pt-2 border-t border-border space-y-2.5 bg-card">
            <div className="space-y-1.5">
              <label className="block text-[11px] font-black text-muted-foreground">
                解散場所（帰り便の到着地）
              </label>
              <input
                type="text"
                value={routeConfig.returnDestination}
                maxLength={80}
                onChange={(e) => {
                  const val = e.target.value;
                  onChangeRouteConfig((prev) => ({
                    ...prev,
                    returnDestination: val,
                  }));
                }}
                placeholder="空欄なら出発地と同じ"
                className="w-full h-9 px-3 rounded-xl border border-border bg-background text-foreground text-xs font-bold"
              />
              {(cleanDep || cleanHomeGround || nonHomeVenues.length > 0) && (
                <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                  {cleanDep && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeRouteConfig((prev) => ({
                          ...prev,
                          returnDestination: cleanDep,
                        }))
                      }
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 cursor-pointer ${
                        routeConfig.returnDestination.trim() === cleanDep
                          ? "bg-amber-500 text-slate-950 border-amber-500 font-black"
                          : "bg-muted text-foreground border-border hover:bg-muted/80"
                      }`}
                    >
                      出発地と同じ
                    </button>
                  )}
                  {cleanHomeGround && cleanHomeGround !== cleanDep && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeRouteConfig((prev) => ({
                          ...prev,
                          returnDestination: cleanHomeGround,
                        }))
                      }
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 cursor-pointer ${
                        routeConfig.returnDestination.trim() === cleanHomeGround
                          ? "bg-amber-500 text-slate-950 border-amber-500 font-black"
                          : "bg-muted text-foreground border-border hover:bg-muted/80"
                      }`}
                    >
                      🏠 {cleanHomeGround}
                    </button>
                  )}
                  {nonHomeVenues.slice(0, 6).map((v) => (
                    <button
                      key={`ret-dest-${v.id}`}
                      type="button"
                      onClick={() =>
                        onChangeRouteConfig((prev) => ({
                          ...prev,
                          returnDestination: v.name,
                        }))
                      }
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 cursor-pointer ${
                        routeConfig.returnDestination.trim() === v.name
                          ? "bg-amber-500 text-slate-950 border-amber-500 font-black"
                          : "bg-muted text-foreground border-border hover:bg-muted/80"
                      }`}
                    >
                      {v.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-black text-muted-foreground">
                帰り便の出発目安時刻（任意）
              </label>
              <input
                type="text"
                value={routeConfig.returnDepartureTimeText}
                maxLength={40}
                onChange={(e) => {
                  const val = e.target.value;
                  onChangeRouteConfig((prev) => ({
                    ...prev,
                    returnDepartureTimeText: val,
                  }));
                }}
                placeholder="例: 16:30 出発予定"
                className="w-full h-9 px-3 rounded-xl border border-border bg-background text-foreground text-xs font-bold"
              />
            </div>

            <div className="space-y-2 pt-1 border-t border-border">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-black text-muted-foreground">
                  帰り便の経由地（任意）
                </span>
                {outboundStops.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeRouteConfig((prev) => ({
                        ...prev,
                        returnWaypoints: [...prev.outboundWaypoints]
                          .reverse()
                          .map((st, idx) => ({
                            ...st,
                            id: makeStopId(`rwp${idx}`),
                          })),
                      }))
                    }
                    className="px-2 py-0.5 rounded-md bg-muted hover:bg-muted/80 border border-border text-[10.5px] font-black text-foreground cursor-pointer"
                  >
                    往路の逆順をコピー
                  </button>
                )}
              </div>

              {returnStops.map((stop, idx) => (
                <div
                  key={stop.id}
                  className="p-2.5 rounded-xl border border-border bg-muted/50 space-y-2"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-black tabular-nums">
                      復路経由{idx + 1}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() =>
                          onChangeRouteConfig((prev) => ({
                            ...prev,
                            returnWaypoints: moveItem(
                              prev.returnWaypoints,
                              idx,
                              idx - 1
                            ),
                          }))
                        }
                        title="上へ移動"
                        className="w-7 h-7 rounded-lg border border-border bg-card text-foreground flex items-center justify-center disabled:opacity-35 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === returnStops.length - 1}
                        onClick={() =>
                          onChangeRouteConfig((prev) => ({
                            ...prev,
                            returnWaypoints: moveItem(
                              prev.returnWaypoints,
                              idx,
                              idx + 1
                            ),
                          }))
                        }
                        title="下へ移動"
                        className="w-7 h-7 rounded-lg border border-border bg-card text-foreground flex items-center justify-center disabled:opacity-35 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeRouteConfig((prev) => ({
                            ...prev,
                            returnWaypoints: prev.returnWaypoints.filter(
                              (_, i) => i !== idx
                            ),
                          }))
                        }
                        title="経由地を削除"
                        className="w-7 h-7 rounded-lg border border-border bg-card hover:bg-red-600 hover:text-white text-muted-foreground flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={stop.name}
                    maxLength={80}
                    onChange={(e) =>
                      updateReturnStop(idx, { name: e.target.value })
                    }
                    placeholder="例: 〇〇駅 / △△公園前"
                    className="w-full h-9 px-3 rounded-xl border border-border bg-card text-foreground text-xs font-bold"
                  />

                  <div className="grid grid-cols-12 gap-1.5">
                    <input
                      type="text"
                      value={stop.time || ""}
                      maxLength={30}
                      onChange={(e) =>
                        updateReturnStop(idx, { time: e.target.value })
                      }
                      placeholder="通過目安時刻"
                      className="col-span-5 h-8 px-2.5 rounded-lg border border-border bg-card text-foreground text-[11px] font-bold"
                    />
                    <input
                      type="text"
                      value={stop.note || ""}
                      maxLength={80}
                      onChange={(e) =>
                        updateReturnStop(idx, { note: e.target.value })
                      }
                      placeholder="メモ (例: 解散・降車)"
                      className="col-span-7 h-8 px-2.5 rounded-lg border border-border bg-card text-foreground text-[11px] font-bold"
                    />
                  </div>
                </div>
              ))}

              {returnStops.length < MAX_CARPOOL_ROUTE_WAYPOINTS && (
                <button
                  type="button"
                  onClick={() => handleAddReturnStop("")}
                  className="h-8 px-3 rounded-xl border border-dashed border-amber-600/50 bg-background hover:bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>帰り便の経由地を追加</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ルートメモ・利用道路 */}
      <div className="space-y-1">
        <label className="block text-[11px] font-black text-muted-foreground">
          ルートメモ・利用道路（任意）
        </label>
        <input
          type="text"
          value={routeConfig.routeMemo}
          maxLength={300}
          onChange={(e) => {
            const val = e.target.value;
            onChangeRouteConfig((prev) => ({
              ...prev,
              routeMemo: val,
            }));
          }}
          placeholder="例: 国道1号〜〇〇IC経由 / 現地直行組は第2駐車場集合"
          className="w-full h-9 px-3 rounded-xl border border-border bg-background text-foreground text-xs font-bold"
        />
      </div>
    </div>
  );
}
