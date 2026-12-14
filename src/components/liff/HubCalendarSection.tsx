// filepath: src/components/liff/HubCalendarSection.tsx
"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import {
  Calendar,
  ChevronRight,
  ChevronLeft,
  CalendarDays,
  PartyPopper,
  AlertTriangle,
  Check,
  ClipboardList,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { warmupLiffEndpointForHref } from "@/lib/liff/api-cache";
import { buildCalendarMonthGridDays } from "@/lib/liff/calendar-month-bg";
import { getJapaneseHolidayNameFromDateStr } from "@/lib/liff/japanese-holidays";
import { CalendarMonthPhotoMelt } from "@/components/liff/CalendarMonthPhotoMelt";
import { CalendarSwipeSurface } from "@/components/liff/CalendarSwipeSurface";
import {
  ActivityCardWeatherStrip,
  CalendarDayWeatherBadge,
  CalendarWeatherFooterBar,
  formatWeatherTooltip,
} from "@/components/liff/WeatherBadge";
import type { JmaWeatherApiResponse } from "@/lib/liff/jma-weather";
import {
  parseHubCalendarActivityGroups,
  resolveHubCalendarEventCategory,
  resolveHubCalendarEventDutyLabel,
  type HubCalendarActivityGroupInput,
  type HubCalendarGroupEventType,
  type ParsedHubCalendarActivityGroup,
} from "@/lib/liff/hub-calendar-groups";
import {
  buildDemoSpecialEventsBundle,
  formatSpecialEventMiniCalendarLabels,
  formatSpecialEventNextDeadlineLabel,
  getSpecialEventCategoryMeta,
  getSpecialEventResponseUnitMeta,
  resolveSpecialEventSortDateKey,
  type HubSpecialEventSummary,
} from "@/lib/liff/special-events-schema";

const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"] as const;

interface MiniDateBadgeInfo {
  monthLabel: string;
  dayNum: string;
  weekday: string;
  isRedDay: boolean;
  isBlueDay: boolean;
  hasDate: boolean;
}

function parseMiniDateBadgeInfo(
  dateStr?: string | null,
  fallbackLabel?: string | null
): MiniDateBadgeInfo {
  const raw = (dateStr || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [yStr, mStr, dStr] = raw.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    const dt = new Date(y, m - 1, d);
    if (!Number.isNaN(dt.getTime())) {
      const dow = dt.getDay();
      const isHoliday = Boolean(getJapaneseHolidayNameFromDateStr(raw));
      const isRedDay = dow === 0 || isHoliday;
      const isBlueDay = !isRedDay && dow === 6;
      return {
        monthLabel: `${m}月`,
        dayNum: String(d),
        weekday: WEEKDAYS_JA[dow] || "",
        isRedDay,
        isBlueDay,
        hasDate: true,
      };
    }
  }

  const label = (fallbackLabel || "").trim();
  const matched = label.match(/^(\d{1,2})\/(\d{1,2})(?:\((.)\))?/);
  if (matched) {
    const m = Number(matched[1]);
    const d = Number(matched[2]);
    const dow = matched[3] || "";
    return {
      monthLabel: `${m}月`,
      dayNum: String(d),
      weekday: dow,
      isRedDay: dow === "日" || dow === "祝",
      isBlueDay: dow === "土",
      hasDate: true,
    };
  }

  return {
    monthLabel: "日程",
    dayNum: "未定",
    weekday: "",
    isRedDay: false,
    isBlueDay: false,
    hasDate: false,
  };
}

function isPlaceholderLocation(loc?: string | null): boolean {
  const trimmed = (loc || "").trim();
  if (!trimmed) return true;
  return /^(確認中|未定|調整中|会場調整中|場所未定|グラウンド)$/.test(trimmed);
}

function getCalendarGroupTypeMeta(type: HubCalendarGroupEventType): {
  label: string;
  className: string;
} {
  if (type === "match") {
    return {
      label: "試合",
      className: "bg-primary text-primary-foreground",
    };
  }
  if (type === "camp") {
    return {
      label: "合宿",
      className:
        "bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35",
    };
  }
  if (type === "meeting") {
    return {
      label: "MTG",
      className:
        "bg-indigo-500/12 text-indigo-800 dark:text-indigo-300 border border-indigo-500/30",
    };
  }
  return {
    label: "練習",
    className:
      "bg-teal-500/12 text-teal-800 dark:text-teal-300 border border-teal-500/30",
  };
}

export interface HubCalendarEventInput {
  id: string;
  title?: string;
  dateStr?: string;
  startAt?: string;
  pmStartAt?: string | null;
  hasAm?: boolean;
  hasPm?: boolean;
  eventType?: string;
  amType?: string;
  amTime?: string;
  amLocation?: string;
  pmType?: string;
  pmTime?: string;
  pmLocation?: string | null;
  location?: string;
  targetGroup?: string;
  dutyGroup?: string | null;
  needsLunch?: boolean | number | string;
  needsSnack?: boolean | number | string;
  description?: string;
  memo?: string;
  importantNotice?: string;
  carInfo?: string;
  activityGroups?: HubCalendarActivityGroupInput[] | string | null;
}

interface HubCalendarSectionProps {
  eventsList?: HubCalendarEventInput[];
  specialEvents?: HubSpecialEventSummary[];
  isDemo?: boolean;
  weather?: JmaWeatherApiResponse | null;
  canManageWeather?: boolean;
}

interface ParsedCalendarItem {
  id: string;
  title: string;
  date: string;
  dateStr: string;
  type: "match" | "practice" | "special";
  eventCategory?: HubCalendarGroupEventType;
  specialBadgeLabel?: string;
  specialShortLabel?: string;
  href: string;
  targetGroup: string | null;
  hasAm: boolean;
  amTime: string;
  amLocation: string;
  pmTime: string;
  pmLocation: string;
  hasPm: boolean;
  activityGroups: ParsedHubCalendarActivityGroup[];
  duty?: string;
  needsLunch?: boolean;
  needsSnack?: boolean;
  memo?: string;
  importantNotice?: string;
  carInfo?: string;
  specialHeadcount?: number;
}

export function HubCalendarSection({
  eventsList = [],
  specialEvents = [],
  isDemo = false,
  weather = null,
  canManageWeather = false,
}: HubCalendarSectionProps) {
  const [calendarMonth, setCalendarMonth] = useState<Date>(new Date());
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const weatherByDate = weather?.enabled ? weather.daysByDate : undefined;

  const currentYear = calendarMonth.getFullYear();
  const currentMonth = calendarMonth.getMonth(); // 0-11

  const handlePrevMonth = () => {
    setCalendarMonth(new Date(currentYear, currentMonth - 1, 1));
  };

  const handleNextMonth = () => {
    setCalendarMonth(new Date(currentYear, currentMonth + 1, 1));
  };

  const handleToday = () => {
    const today = new Date();
    setCalendarMonth(today);
    setSelectedDate(today);
  };

  const formatDateString = (date: Date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };

  const selectedDateStr = formatDateString(selectedDate);
  const todayStr = formatDateString(new Date());

  const weekDays = ["日", "月", "火", "水", "木", "金", "土"];

  // チームの全予定リスト（午前・午後データ＋複数活動グループ＋当番班＋確定済みの特別行事含む）
  const allParsedEvents = useMemo<ParsedCalendarItem[]>(() => {
    const baseEvents: ParsedCalendarItem[] =
      eventsList && eventsList.length > 0
        ? eventsList.map((ev) => {
            const d = new Date(ev.startAt || ev.dateStr || "");
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, "0");
            const day = String(d.getDate()).padStart(2, "0");
            const dateStr = ev.dateStr || `${y}-${m}-${day}`;
            const wStr = ["日", "月", "火", "水", "木", "金", "土"][d.getDay()];
            const dateLabel = `${d.getMonth() + 1}/${d.getDate()}(${wStr})`;

            const parsedGroups = parseHubCalendarActivityGroups(
              ev.activityGroups
            );
            const singleGroup =
              parsedGroups.length === 1 ? parsedGroups[0] : null;

            const hasPm = singleGroup
              ? singleGroup.hasPm
              : ev.hasPm !== undefined
              ? ev.hasPm
              : ev.pmType !== "off" &&
                Boolean(ev.pmStartAt || ev.pmLocation || ev.pmTime);
            const hasAm = singleGroup
              ? singleGroup.hasAm
              : ev.hasAm !== undefined
              ? ev.hasAm
              : ev.amType !== "off";

            const eventCategory: HubCalendarGroupEventType = singleGroup
              ? singleGroup.type
              : resolveHubCalendarEventCategory({
                  amType: ev.amType,
                  pmType: ev.pmType,
                  eventType: ev.eventType,
                  hasAm,
                  hasPm,
                });
            const isMatch =
              eventCategory === "match" ||
              parsedGroups.some((g) => g.type === "match");
            const targetGroup =
              singleGroup?.targetGroup ||
              ev.targetGroup ||
              ev.title?.match(/\[(.*?)\]/)?.[1] ||
              null;
            const dutyLabel = resolveHubCalendarEventDutyLabel(
              parsedGroups,
              ev.dutyGroup
            );

            return {
              id: ev.id,
              title: ev.title || (isMatch ? "公式戦・練習試合" : "通常練習"),
              date: dateLabel,
              dateStr,
              type: isMatch ? "match" : "practice",
              eventCategory,
              href: "/liff/schedule",
              targetGroup,
              hasAm,
              amTime: singleGroup
                ? singleGroup.amTime
                : hasAm
                ? ev.amTime || "08:00〜12:00"
                : "",
              amLocation: singleGroup
                ? singleGroup.amLocation
                : hasAm
                ? ev.amLocation || ev.location || "グラウンド"
                : "",
              pmTime: singleGroup
                ? singleGroup.pmTime
                : hasPm
                ? ev.pmTime || "13:00〜17:00"
                : "",
              pmLocation: singleGroup
                ? singleGroup.pmLocation
                : hasPm
                ? ev.pmLocation || ev.amLocation || ev.location || ""
                : "",
              hasPm,
              activityGroups: parsedGroups.length >= 2 ? parsedGroups : [],
              duty: dutyLabel,
              needsLunch:
                ev.needsLunch === true ||
                ev.needsLunch === 1 ||
                ev.needsLunch === "1" ||
                ev.needsLunch === "true",
              needsSnack:
                ev.needsSnack === true ||
                ev.needsSnack === 1 ||
                ev.needsSnack === "1" ||
                ev.needsSnack === "true",
              memo: ev.description || ev.memo || "",
              importantNotice: ev.importantNotice || "",
              carInfo: ev.carInfo,
            };
          })
        : isDemo
        ? [
            {
              id: "demo-today",
              title: "秋季大会 2回戦 vs レッドソックス",
              date: "8/29(土)",
              dateStr: "2026-08-29",
              type: "match",
              eventCategory: "match",
              href: "/liff/schedule",
              targetGroup: "Aチーム",
              hasAm: true,
              amTime: "08:00〜12:00",
              amLocation: "市民第1球場",
              pmTime: "",
              pmLocation: "",
              hasPm: false,
              activityGroups: [],
              duty: "1班",
              needsLunch: true,
              needsSnack: true,
              memo: "公式戦ユニフォーム持参、8:00グラウンド集合",
              importantNotice: "球場駐車場は各チーム4台までの制限あり（乗り合わせ厳守・金属スパイク禁止）",
              carInfo: "7:30 集合・配車調整済",
            },
            {
              id: "demo-next",
              title: "全日通常練習 & 守備連携強化",
              date: "8/30(日)",
              dateStr: "2026-08-30",
              type: "practice",
              eventCategory: "practice",
              href: "/liff/schedule",
              targetGroup: "全体",
              hasAm: true,
              amTime: "08:00〜12:00",
              amLocation: "大師河原第3G",
              pmTime: "13:00〜17:00",
              pmLocation: "大師河原第3G",
              hasPm: true,
              activityGroups: [],
              duty: "2班",
              needsLunch: true,
              needsSnack: false,
              memo: "終日練習のためお弁当持参。水分多めに持参してください。",
              carInfo: undefined,
            },
            {
              id: "demo-future",
              title: "練習試合 ＆ チーム別活動",
              date: "9/5(土)",
              dateStr: "2026-09-05",
              type: "match",
              eventCategory: "match",
              href: "/liff/schedule",
              targetGroup: "Aチーム",
              hasAm: true,
              amTime: "09:00〜13:00",
              amLocation: "等々力球場",
              pmTime: "14:00〜17:00",
              pmLocation: "等々力第2G",
              hasPm: true,
              activityGroups: parseHubCalendarActivityGroups([
                {
                  id: "demo-future-grp-1",
                  name: "Aチーム組",
                  targetGroup: "Aチーム",
                  hasAm: true,
                  amType: "match",
                  amTime: "09:00〜13:00",
                  amLocation: "等々力球場",
                  hasPm: true,
                  pmType: "practice",
                  pmTime: "14:00〜17:00",
                  pmLocation: "等々力第2G",
                  dutyGroup: "3班",
                },
                {
                  id: "demo-future-grp-2",
                  name: "Bチーム組",
                  targetGroup: "Bチーム",
                  hasAm: true,
                  amType: "practice",
                  amTime: "09:00〜12:00",
                  amLocation: "学校グラウンド",
                  hasPm: false,
                  pmType: "off",
                },
              ]),
              duty: "3班",
            },
          ]
        : [];

    const effectiveSpecialForDots =
      specialEvents && specialEvents.length > 0
        ? specialEvents
        : isDemo
        ? buildDemoSpecialEventsBundle().hubSummaries
        : [];

    const specialParsed: ParsedCalendarItem[] = effectiveSpecialForDots
      .filter(
        (sp) =>
          sp.mode === "rsvp" &&
          sp.eventDate &&
          sp.status !== "archived" &&
          sp.status !== "draft"
      )
      .map((sp) => {
        const cat = getSpecialEventCategoryMeta(sp.category);
        return {
          id: `spev_${sp.id}`,
          title: sp.title,
          date: sp.eventDateLabel || sp.eventDate!,
          dateStr: sp.eventDate!,
          type: "special" as const,
          specialBadgeLabel: `${cat.icon} ${cat.shortLabel}`,
          specialShortLabel: cat.shortLabel,
          href: `/liff/events?id=${encodeURIComponent(sp.id)}`,
          targetGroup: null,
          hasAm: true,
          amTime: sp.timeRangeLabel,
          amLocation: sp.location || "会場調整中",
          pmTime: "",
          pmLocation: "",
          hasPm: false,
          activityGroups: [],
          importantNotice: sp.importantNotice || "",
          specialHeadcount: sp.totalHeadcount,
        };
      });

    return [...baseEvents, ...specialParsed].sort((a, b) =>
      a.dateStr.localeCompare(b.dateStr)
    );
  }, [eventsList, specialEvents, isDemo]);

  // 当日予定と選択日予定（カレンダー日付タップ時は通常予定＋確定済行事を両方表示）
  const todayCalendarEvents = allParsedEvents.filter((e) => e.dateStr === todayStr);
  const selectedDateEvents =
    selectedDateStr !== todayStr
      ? allParsedEvents.filter((e) => e.dateStr === selectedDateStr)
      : [];

  // 📅 今後の活動予定（通常の練習・試合等のみで最大5件）
  const regularOnlyEvents = useMemo(
    () => allParsedEvents.filter((e) => e.type !== "special"),
    [allParsedEvents]
  );
  const futureCalendarEvents = regularOnlyEvents
    .filter((e) => e.dateStr !== todayStr && e.dateStr >= todayStr)
    .slice(0, 5);
  const upcomingEvents =
    futureCalendarEvents.length > 0
      ? futureCalendarEvents
      : regularOnlyEvents.slice(0, 5);

  // 🎉 行事・アンケート（今後の活動予定とは別枠で最大5件）
  const upcomingSpecialEvents = useMemo<HubSpecialEventSummary[]>(() => {
    const source =
      specialEvents && specialEvents.length > 0
        ? specialEvents
        : isDemo
        ? buildDemoSpecialEventsBundle().hubSummaries
        : [];

    const active = source.filter((sp) => {
      if (sp.status === "archived" || sp.status === "draft") return false;
      if (
        sp.mode === "rsvp" &&
        sp.eventDate &&
        sp.eventDate < todayStr &&
        sp.status !== "open" &&
        !(sp.status === "closed" && sp.useFeeCalculation)
      ) {
        return false;
      }
      return true;
    });

    return [...active]
      .sort((a, b) => {
        const aUnans =
          a.status === "open" && a.isMyHouseholdTarget !== false && !a.myResponded;
        const bUnans =
          b.status === "open" && b.isMyHouseholdTarget !== false && !b.myResponded;
        const aUnpaidClosed =
          a.status === "closed" &&
          a.useFeeCalculation &&
          a.mode !== "date_poll" &&
          a.isMyHouseholdTarget !== false &&
          (a.myFeeAmount ?? 0) > 0 &&
          a.myPaymentStatus === "unpaid";
        const bUnpaidClosed =
          b.status === "closed" &&
          b.useFeeCalculation &&
          b.mode !== "date_poll" &&
          b.isMyHouseholdTarget !== false &&
          (b.myFeeAmount ?? 0) > 0 &&
          b.myPaymentStatus === "unpaid";
        const aRank = aUnans ? 0 : aUnpaidClosed ? 1 : a.status === "open" ? 2 : 3;
        const bRank = bUnans ? 0 : bUnpaidClosed ? 1 : b.status === "open" ? 2 : 3;
        if (aRank !== bRank) return aRank - bRank;
        const aDate = resolveSpecialEventSortDateKey(a);
        const bDate = resolveSpecialEventSortDateKey(b);
        return aDate.localeCompare(bDate);
      })
      .slice(0, 5);
  }, [isDemo, specialEvents, todayStr]);

  const unansweredSpecialCount = useMemo(
    () =>
      upcomingSpecialEvents.filter(
        (sp) =>
          sp.status === "open" &&
          sp.isMyHouseholdTarget !== false &&
          !sp.myResponded
      ).length,
    [upcomingSpecialEvents]
  );

  const unpaidSpecialCount = useMemo(
    () =>
      upcomingSpecialEvents.filter(
        (sp) =>
          sp.status === "closed" &&
          sp.useFeeCalculation &&
          sp.mode !== "date_poll" &&
          sp.isMyHouseholdTarget !== false &&
          (sp.myFeeAmount ?? 0) > 0 &&
          sp.myPaymentStatus === "unpaid"
      ).length,
    [upcomingSpecialEvents]
  );

  const getDateFlags = (dStr: string) => {
    const items = allParsedEvents.filter((e) => e.dateStr === dStr);
    return {
      hasRegular: items.some((i) => i.type !== "special"),
      hasSpecial: items.some((i) => i.type === "special"),
    };
  };

  // 案B：2段ミニ日付ブロック × 午前/午後3列グリッド整列（複数グループ ＆ タイトル右端の当番班表示対応）
  const renderCalendarEventRow = (
    ev: ParsedCalendarItem,
    variant: "today" | "selected" | "upcoming"
  ) => {
    const dateInfo = parseMiniDateBadgeInfo(ev.dateStr, ev.date);
    const isTodayRow = variant === "today";
    const isSelectedRow = variant === "selected";
    const isMultiGroup = ev.type !== "special" && ev.activityGroups.length >= 2;
    const singleTypeMeta = getCalendarGroupTypeMeta(
      ev.eventCategory || (ev.type === "match" ? "match" : "practice")
    );
    const amLocationText = (ev.amLocation || "").trim() || "確認中";
    const pmLocationText = (ev.pmLocation || ev.amLocation || "").trim() || "確認中";
    const noticeText = (ev.importantNotice || "").trim().replace(/\s+/g, " ");
    const rowForecast = ev.dateStr ? weatherByDate?.[ev.dateStr] : undefined;

    const calBoxClass = isTodayRow
      ? "border-primary/40 bg-primary/8"
      : dateInfo.isRedDay
      ? "border-rose-500/35 bg-rose-500/5 dark:bg-rose-500/10"
      : dateInfo.isBlueDay
      ? "border-blue-500/35 bg-blue-500/5 dark:bg-blue-500/10"
      : "border-border bg-muted/40";

    const calTopClass = isTodayRow
      ? "bg-primary text-primary-foreground"
      : dateInfo.isRedDay
      ? "bg-rose-600 text-white"
      : dateInfo.isBlueDay
      ? "bg-blue-600 text-white"
      : "bg-slate-800 dark:bg-slate-700 text-white";

    const calDayClass = isTodayRow
      ? "text-primary"
      : dateInfo.isRedDay
      ? "text-rose-700 dark:text-rose-300"
      : dateInfo.isBlueDay
      ? "text-blue-700 dark:text-blue-300"
      : "text-foreground";

    return (
      <Link
        key={`${variant}_${ev.id}`}
        href={ev.href}
        onPointerDown={() => warmupLiffEndpointForHref(ev.href)}
        className={cn(
          "block px-3 py-2.5 transition-colors group space-y-1.5",
          isTodayRow &&
            (ev.type === "special"
              ? "bg-amber-500/6 hover:bg-amber-500/12 border-l-4 border-l-amber-500"
              : "bg-primary/5 hover:bg-primary/10 border-l-4 border-l-primary"),
          isSelectedRow &&
            (ev.type === "special"
              ? "bg-amber-500/5 hover:bg-amber-500/10 border-l-4 border-l-amber-500"
              : "bg-sky-500/5 hover:bg-sky-500/10 border-l-4 border-l-sky-500"),
          !isTodayRow &&
            !isSelectedRow &&
            "bg-card hover:bg-muted/45 active:bg-muted/70"
        )}
      >
        <div className="flex items-start gap-2.5">
          {/* 左：46px 2段ミニカレンダーブロック（土日祝色分け） */}
          <div
            className={cn(
              "w-[46px] min-w-[46px] max-w-[46px] shrink-0 rounded-lg border overflow-hidden text-center mt-0.5",
              calBoxClass
            )}
          >
            <div
              className={cn(
                "py-[2px] text-[9.5px] font-black leading-none truncate px-0.5",
                calTopClass
              )}
            >
              {isTodayRow ? "本日" : dateInfo.monthLabel}
            </div>
            <div
              className={cn(
                "py-[4px] text-[12px] font-black leading-none tabular-nums truncate px-0.5",
                calDayClass
              )}
            >
              {dateInfo.hasDate ? (
                <>
                  {dateInfo.dayNum}
                  {dateInfo.weekday && (
                    <span className="text-[10px]">({dateInfo.weekday})</span>
                  )}
                </>
              ) : (
                dateInfo.dayNum
              )}
            </div>
          </div>

          {/* 中央：タイトル ＆ 午前/午後3列グリッド整列ボックス（複数グループ時はグループ別一覧） */}
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              {!isMultiGroup && (
                <>
                  <span
                    className={cn(
                      "px-1.5 py-[1px] rounded text-[10px] font-black leading-tight shrink-0",
                      ev.type === "special"
                        ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35"
                        : singleTypeMeta.className
                    )}
                  >
                    {ev.type === "special"
                      ? ev.specialShortLabel || "行事"
                      : singleTypeMeta.label}
                  </span>
                  {ev.targetGroup && ev.targetGroup !== "全体" && (
                    <span className="px-1.5 py-[1px] rounded bg-primary/10 text-primary border border-primary/25 text-[9.5px] font-black leading-tight shrink-0">
                      {ev.targetGroup}
                    </span>
                  )}
                </>
              )}
              <h4 className="text-[13px] font-black text-foreground group-hover:text-primary transition-colors truncate flex-1 min-w-0">
                {ev.title}
              </h4>
              {ev.type !== "special" && ev.duty && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[9.5px] font-black leading-tight shrink-0">
                  <ClipboardList className="w-2.5 h-2.5 shrink-0" />
                  <span>当番: {ev.duty}</span>
                </span>
              )}
            </div>

            {rowForecast && (
              <ActivityCardWeatherStrip
                forecast={rowForecast}
                areaLabel={weather?.areaLabel}
                variant="pill"
              />
            )}

            {isMultiGroup ? (
              <div className="rounded-lg bg-muted/45 border border-border/80 divide-y divide-border/80 overflow-hidden">
                {ev.activityGroups.map((grp) => {
                  const grpTypeMeta = getCalendarGroupTypeMeta(grp.type);
                  const grpAmLoc = (grp.amLocation || "").trim() || "確認中";
                  const grpPmLoc =
                    (grp.pmLocation || grp.amLocation || "").trim() || "確認中";

                  return (
                    <div
                      key={grp.id}
                      className="px-2.5 py-1.5 space-y-1 text-[11px] font-bold"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={cn(
                            "px-1.5 py-[1px] rounded text-[9.5px] font-black leading-tight shrink-0",
                            grpTypeMeta.className
                          )}
                        >
                          {grpTypeMeta.label}
                        </span>
                        <span className="text-[11px] font-black text-foreground truncate">
                          {grp.name}
                        </span>
                        {grp.showTargetBadge && grp.targetGroup && (
                          <span className="px-1.5 py-[1px] rounded bg-primary/10 text-primary border border-primary/25 text-[9.5px] font-black leading-tight shrink-0">
                            {grp.targetGroup}
                          </span>
                        )}
                      </div>

                      {grp.hasAm && (
                        <div className="grid grid-cols-[28px_82px_1fr] items-center gap-1.5">
                          <span className="text-sky-700 dark:text-sky-400 font-black text-[10.5px] leading-none">
                            午前
                          </span>
                          <span className="text-muted-foreground tabular-nums text-[11px] leading-none truncate">
                            {grp.amTime}
                          </span>
                          <span
                            className={cn(
                              "truncate leading-tight",
                              isPlaceholderLocation(grpAmLoc)
                                ? "text-muted-foreground font-bold"
                                : "text-foreground font-black"
                            )}
                          >
                            {grpAmLoc}
                          </span>
                        </div>
                      )}

                      {grp.hasPm && (
                        <div
                          className={cn(
                            "grid grid-cols-[28px_82px_1fr] items-center gap-1.5",
                            grp.hasAm && "pt-0.5"
                          )}
                        >
                          <span className="text-indigo-700 dark:text-indigo-400 font-black text-[10.5px] leading-none">
                            午後
                          </span>
                          <span className="text-muted-foreground tabular-nums text-[11px] leading-none truncate">
                            {grp.pmTime || "13:00〜17:00"}
                          </span>
                          <span
                            className={cn(
                              "truncate leading-tight",
                              isPlaceholderLocation(grpPmLoc)
                                ? "text-muted-foreground font-bold"
                                : "text-foreground font-black"
                            )}
                          >
                            {grpPmLoc}
                          </span>
                        </div>
                      )}

                      {!grp.hasAm && !grp.hasPm && (
                        <div className="grid grid-cols-[28px_82px_1fr] items-center gap-1.5">
                          <span className="text-muted-foreground font-black text-[10.5px] leading-none">
                            時間
                          </span>
                          <span className="text-muted-foreground tabular-nums text-[11px] leading-none truncate">
                            時間調整中
                          </span>
                          <span className="text-muted-foreground font-bold truncate leading-tight">
                            確認中
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-lg bg-muted/45 border border-border/80 px-2.5 py-1.5 space-y-1 text-[11px] font-bold">
                {(ev.type === "special" || ev.hasAm || !ev.hasPm) && (
                  <div className="grid grid-cols-[28px_82px_1fr] items-center gap-1.5">
                    <span
                      className={cn(
                        "font-black text-[10.5px] leading-none",
                        ev.type === "special"
                          ? "text-amber-700 dark:text-amber-300"
                          : "text-sky-700 dark:text-sky-400"
                      )}
                    >
                      {ev.type === "special" ? "時間" : "午前"}
                    </span>
                    <span className="text-muted-foreground tabular-nums text-[11px] leading-none truncate">
                      {ev.amTime || "時間調整中"}
                    </span>
                    <span
                      className={cn(
                        "truncate leading-tight",
                        isPlaceholderLocation(amLocationText)
                          ? "text-muted-foreground font-bold"
                          : "text-foreground font-black"
                      )}
                    >
                      {amLocationText}
                    </span>
                  </div>
                )}

                {ev.hasPm && (
                  <div
                    className={cn(
                      "grid grid-cols-[28px_82px_1fr] items-center gap-1.5",
                      (ev.type === "special" || ev.hasAm) &&
                        "pt-1 border-t border-border/70"
                    )}
                  >
                    <span className="text-indigo-700 dark:text-indigo-400 font-black text-[10.5px] leading-none">
                      午後
                    </span>
                    <span className="text-muted-foreground tabular-nums text-[11px] leading-none truncate">
                      {ev.pmTime || "13:00〜17:00"}
                    </span>
                    <span
                      className={cn(
                        "truncate leading-tight",
                        isPlaceholderLocation(pmLocationText)
                          ? "text-muted-foreground font-bold"
                          : "text-foreground font-black"
                      )}
                    >
                      {pmLocationText}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0 mt-3" />
        </div>

        {noticeText && (
          <div className="ml-[56px] flex items-center gap-1 text-[10.5px] font-bold text-rose-700 dark:text-rose-300 min-w-0">
            <AlertTriangle className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" />
            <span className="truncate">{noticeText}</span>
          </div>
        )}
      </Link>
    );
  };

  return (
    <div className="space-y-2.5">
      {/* セクションヘッダー */}
      <div className="flex items-center justify-between px-1">
        <h3 className="text-xs font-black text-foreground flex items-center gap-1.5">
          <span className="w-5 h-5 rounded-md bg-teal-500/12 text-teal-600 dark:text-teal-400 flex items-center justify-center">
            <CalendarDays className="w-3.5 h-3.5" />
          </span>
          <span>チームカレンダー</span>
        </h3>
        <Link
          href="/liff/schedule"
          className="text-[11px] font-black text-primary hover:underline flex items-center gap-0.5"
        >
          <span>全予定を見る</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {/* カレンダー本体カード（A-3 上帯ダークキャップ × 純白グリッド） */}
      <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
        {/* ━━ 1. A-3 カレンダーダークヘッダー（年月切り替え & 今日ボタン） ━━ */}
        <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg bg-teal-500 text-slate-950 flex items-center justify-center font-black">
              <Calendar className="w-3.5 h-3.5" />
            </span>
            <span className="text-xs sm:text-sm font-black text-white tabular-nums">
              {currentYear}年 {currentMonth + 1}月
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white active:scale-95 transition-all cursor-pointer"
              title="前月"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white active:scale-95 transition-all cursor-pointer"
              title="翌月"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleToday}
              className="px-2.5 py-0.5 text-[10px] font-black rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 active:scale-95 transition-all ml-0.5 cursor-pointer"
            >
              今日
            </button>
          </div>
        </div>

        <CalendarSwipeSurface
          year={currentYear}
          monthIndex={currentMonth}
          onPrevMonth={handlePrevMonth}
          onNextMonth={handleNextMonth}
        >
          {(pane) => {
            const paneDays = buildCalendarMonthGridDays(
              pane.year,
              pane.monthIndex
            );
            return (
              <>
                <CalendarMonthPhotoMelt
                  month={pane.monthNumber}
                  variant="default"
                  eager
                />

                <div className="relative z-10 px-3.5 pb-2.5 pt-[47.5%] space-y-2.5">
                  {/* ━━ 2. 曜日ヘッダー ━━ */}
                  <div className="grid grid-cols-7 text-center text-[10px] font-black text-foreground uppercase pb-0.5 border-b border-border/60">
                    {weekDays.map((day, idx) => (
                      <span
                        key={day}
                        className={cn(
                          idx === 0 && "text-red-600 dark:text-red-400",
                          idx === 6 && "text-blue-600 dark:text-blue-400"
                        )}
                      >
                        {day}
                      </span>
                    ))}
                  </div>

                  {/* ━━ 3. 日付グリッド (42マス) ━━ */}
                  <div className="grid grid-cols-7 gap-0.5">
                    {paneDays.map((day, idx) => {
                      const dayStr = day.dateStr;
                      const isSelected = selectedDateStr === dayStr;
                      const isToday = todayStr === dayStr;
                      const flags = getDateFlags(dayStr);
                      const dayForecast = weatherByDate?.[dayStr];
                      const weatherTitle = dayForecast
                        ? formatWeatherTooltip(dayForecast, weather?.areaLabel)
                        : "";
                      const cellTitle =
                        [day.holidayName, weatherTitle]
                          .filter(Boolean)
                          .join(" / ") || undefined;

                      const dayOfWeek = day.date.getDay();
                      const isRedDay = dayOfWeek === 0 || day.isHoliday;
                      const isBlueDay = !isRedDay && dayOfWeek === 6;

                      return (
                        <button
                          key={idx}
                          type="button"
                          title={cellTitle}
                          onClick={() => setSelectedDate(day.date)}
                          className={cn(
                            "relative min-h-[42px] sm:min-h-[46px] flex flex-col items-center justify-between rounded-lg transition-all active:scale-95 cursor-pointer border border-transparent select-none py-1",
                            !day.isCurrentMonth && "text-muted-foreground/30",
                            day.isCurrentMonth && "hover:bg-muted/60",
                            day.isCurrentMonth && isRedDay && "text-red-500",
                            day.isCurrentMonth && isBlueDay && "text-blue-500",
                            isToday &&
                              !isSelected &&
                              cn(
                                "bg-primary/10 border-primary/30 font-black",
                                isRedDay
                                  ? "text-red-500"
                                  : isBlueDay
                                  ? "text-blue-500"
                                  : "text-primary"
                              ),
                            isSelected &&
                              "bg-primary text-primary-foreground hover:bg-primary border-primary font-black shadow-xs"
                          )}
                        >
                          <span className="text-[11px] font-black tabular-nums leading-none">
                            {day.date.getDate()}
                          </span>

                          {dayForecast ? (
                            <CalendarDayWeatherBadge
                              forecast={dayForecast}
                              isSelected={isSelected}
                              isCurrentMonth={day.isCurrentMonth}
                            />
                          ) : null}

                          {/* 試合・練習・特別行事のインジケータードット */}
                          <span className="h-[5px] flex items-center gap-0.5 justify-center">
                            {flags.hasRegular && (
                              <span
                                className={cn(
                                  "h-1 w-1 rounded-full",
                                  isSelected
                                    ? "bg-primary-foreground"
                                    : "bg-primary"
                                )}
                              />
                            )}
                            {flags.hasSpecial && (
                              <span
                                className={cn(
                                  "h-1.5 w-1.5 rounded-full",
                                  isSelected
                                    ? "bg-amber-300"
                                    : "bg-amber-500"
                                )}
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            );
          }}
        </CalendarSwipeSurface>

        <CalendarWeatherFooterBar
          weather={weather}
          canManageWeather={canManageWeather}
        />

        {/* ━━ 4. 予定一覧（案B：2段ミニ日付 × 午前/午後3列整列 ＆ 行事・アンケート段組整理） ━━ */}
        <div className="border-t border-border bg-card">
          {/* 🔴 【当日の活動予定】 */}
          {todayCalendarEvents.length > 0 && (
            <div className="border-b border-border">
              <div className="px-3 py-2 bg-primary/10 border-b border-primary/25 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-primary ring-2 ring-primary/25 shrink-0" />
                <span className="text-[11.5px] font-black text-primary">
                  本日（{todayCalendarEvents[0].date}）の活動予定
                </span>
              </div>
              <div className="divide-y divide-border bg-card">
                {todayCalendarEvents.map((ev) =>
                  renderCalendarEventRow(ev, "today")
                )}
              </div>
            </div>
          )}

          {/* 🔍 【選択した日の活動予定】（本日以外の日付をタップした場合に表示） */}
          {selectedDateEvents.length > 0 && (
            <div className="border-b border-border">
              <div className="px-3 py-2 bg-sky-500/10 border-b border-sky-500/25 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-sky-600 shrink-0" />
                <span className="text-[11.5px] font-black text-sky-800 dark:text-sky-300">
                  {selectedDate.getMonth() + 1}月{selectedDate.getDate()}日の予定
                </span>
              </div>
              <div className="divide-y divide-border bg-card">
                {selectedDateEvents.map((ev) =>
                  renderCalendarEventRow(ev, "selected")
                )}
              </div>
            </div>
          )}

          {/* 📅 【直近の活動予定 / 今後の活動予定】 */}
          <div className="border-b border-border">
            <div className="px-3 py-2 bg-muted/55 border-b border-border flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-black text-foreground flex items-center gap-1.5 min-w-0">
                <CalendarDays className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                <span className="truncate">
                  {todayCalendarEvents.length > 0
                    ? "今後の活動予定"
                    : "直近の活動予定"}
                </span>
              </span>
              <Link
                href="/liff/schedule"
                onPointerDown={() => warmupLiffEndpointForHref("/liff/schedule")}
                className="text-[11px] font-black text-primary hover:underline flex items-center gap-0.5 shrink-0"
              >
                <span>全予定カレンダー</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {upcomingEvents.length === 0 ? (
              <Link
                href="/liff/schedule"
                onPointerDown={() => warmupLiffEndpointForHref("/liff/schedule")}
                className="flex items-center justify-between gap-2 px-3 py-3 bg-card hover:bg-muted/45 transition-colors"
              >
                <span className="text-[11.5px] font-bold text-muted-foreground truncate">
                  直近の活動予定はまだ登録されていません
                </span>
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </Link>
            ) : (
              <div className="divide-y divide-border bg-card">
                {upcomingEvents.map((ev) =>
                  renderCalendarEventRow(ev, "upcoming")
                )}
              </div>
            )}
          </div>

          {/* 🎉 【行事・アンケート（別枠・最大5件）】 */}
          <div>
            <div className="px-3 py-2 bg-muted/55 border-b border-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <PartyPopper className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="text-[11.5px] font-black text-foreground truncate">
                  行事・アンケート
                </span>
                {unansweredSpecialCount > 0 && (
                  <span className="inline-flex items-center justify-center h-5 px-2 rounded-full bg-amber-500 text-slate-950 border border-amber-400 text-[10.5px] font-black leading-none shrink-0 tabular-nums">
                    未回答 {unansweredSpecialCount}
                  </span>
                )}
                {unpaidSpecialCount > 0 && (
                  <span className="inline-flex items-center justify-center h-5 px-2 rounded-full bg-amber-500 text-slate-950 border border-amber-400 text-[10.5px] font-black leading-none shrink-0 tabular-nums">
                    要支払 {unpaidSpecialCount}
                  </span>
                )}
              </div>
              <Link
                href="/liff/events"
                onPointerDown={() => warmupLiffEndpointForHref("/liff/events")}
                className="text-[11px] font-black text-primary hover:underline flex items-center gap-0.5 shrink-0"
              >
                <span>行事・アンケート一覧</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {upcomingSpecialEvents.length === 0 ? (
              <Link
                href="/liff/events"
                onPointerDown={() => warmupLiffEndpointForHref("/liff/events")}
                className="flex items-center justify-between gap-2 px-3 py-3 bg-card hover:bg-muted/45 transition-colors"
              >
                <span className="text-[11.5px] font-bold text-muted-foreground truncate">
                  忘年会・卒団式・日程調整・各種アンケートの作成・確認はこちら
                </span>
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </Link>
            ) : (
              <div className="divide-y divide-border bg-card">
                {upcomingSpecialEvents.map((sp) => {
                  const unitMeta = getSpecialEventResponseUnitMeta(
                    sp.responseUnit
                  );
                  const isPoll = sp.mode === "date_poll";
                  const isSurvey = sp.mode === "survey";
                  const canViewResults = sp.canViewResults !== false;
                  const myEditableCount =
                    sp.myEditableCount ??
                    (sp.isMyHouseholdTarget === false ? 0 : 1);
                  const myRespondedCount =
                    sp.myRespondedCount ?? (sp.myResponded ? 1 : 0);
                  const isPartialMyFamily =
                    isSurvey &&
                    myEditableCount > 1 &&
                    myRespondedCount > 0 &&
                    myRespondedCount < myEditableCount;
                  const isClosedCollection =
                    sp.status === "closed" &&
                    sp.useFeeCalculation &&
                    sp.mode !== "date_poll";
                  const isUnpaidInCollection =
                    isClosedCollection &&
                    sp.isMyHouseholdTarget !== false &&
                    (sp.myFeeAmount ?? 0) > 0 &&
                    sp.myPaymentStatus === "unpaid";
                  const isNeedsMyAction =
                    (sp.status === "open" &&
                      sp.isMyHouseholdTarget !== false &&
                      (!sp.myResponded || isPartialMyFamily)) ||
                    isUnpaidInCollection;
                  const isPositiveStatus =
                    !isNeedsMyAction &&
                    ((sp.status === "open" &&
                      sp.isMyHouseholdTarget !== false &&
                      (isSurvey || isPoll || sp.myOverallState === "attending")) ||
                      (isClosedCollection && sp.myPaymentStatus === "confirmed"));

                  const statusLabel =
                    isClosedCollection
                      ? (sp.myFeeAmount ?? 0) > 0 &&
                        sp.isMyHouseholdTarget !== false
                        ? sp.myPaymentStatus === "confirmed"
                          ? "支払済"
                          : sp.myPaymentStatus === "reported"
                          ? "申告済"
                          : "要支払"
                        : "締切・集金中"
                      : sp.status !== "open"
                      ? "締切済"
                      : sp.isMyHouseholdTarget === false
                      ? "対象外"
                      : isPartialMyFamily
                      ? `回答 ${myRespondedCount}/${myEditableCount}`
                      : !sp.myResponded
                      ? "未回答"
                      : isSurvey || isPoll
                      ? "回答済"
                      : sp.myOverallState === "attending"
                      ? `出席 ${sp.myHeadcount}名`
                      : "欠席";

                  const nextDeadline = formatSpecialEventNextDeadlineLabel(
                    sp,
                    todayStr
                  );
                  const noticeText = (sp.importantNotice || "")
                    .trim()
                    .replace(/\s+/g, " ");

                  // 左 46px 2段ミニブロック（文字切れなし・土日祝色分け）
                  let badgeTop = "";
                  let badgeBottom: React.ReactNode = "";
                  let badgeBoxClass = "border-border bg-muted/40";
                  let badgeTopClass =
                    "bg-slate-800 dark:bg-slate-700 text-white";
                  let badgeBottomClass = "text-foreground";

                  if (isSurvey) {
                    badgeTop = "調査";
                    badgeBottom =
                      unitMeta.id === "individual"
                        ? "個人別"
                        : unitMeta.id === "player"
                        ? "選手別"
                        : "世帯別";
                    badgeBoxClass =
                      "border-indigo-500/35 bg-indigo-500/8 dark:bg-indigo-500/12";
                    badgeTopClass = "bg-indigo-600 text-white";
                    badgeBottomClass = "text-indigo-800 dark:text-indigo-200";
                  } else if (isPoll) {
                    const pollCal = formatSpecialEventMiniCalendarLabels(sp);
                    badgeTop = pollCal.top;
                    badgeBottom = pollCal.bottom;
                    badgeBoxClass =
                      "border-amber-500/35 bg-amber-500/8 dark:bg-amber-500/12";
                    badgeTopClass = "bg-amber-500 text-slate-950";
                    badgeBottomClass = "text-amber-800 dark:text-amber-200";
                  } else {
                    const spDateInfo = parseMiniDateBadgeInfo(
                      sp.eventDate,
                      sp.eventDateLabel
                    );
                    badgeTop = spDateInfo.monthLabel;
                    badgeBottom = spDateInfo.hasDate ? (
                      <>
                        {spDateInfo.dayNum}
                        {spDateInfo.weekday && (
                          <span className="text-[10px]">
                            ({spDateInfo.weekday})
                          </span>
                        )}
                      </>
                    ) : (
                      spDateInfo.dayNum
                    );
                    badgeBoxClass = spDateInfo.isRedDay
                      ? "border-rose-500/35 bg-rose-500/5 dark:bg-rose-500/10"
                      : spDateInfo.isBlueDay
                      ? "border-blue-500/35 bg-blue-500/5 dark:bg-blue-500/10"
                      : "border-amber-500/35 bg-amber-500/8 dark:bg-amber-500/12";
                    badgeTopClass = spDateInfo.isRedDay
                      ? "bg-rose-600 text-white"
                      : spDateInfo.isBlueDay
                      ? "bg-blue-600 text-white"
                      : "bg-slate-800 dark:bg-slate-700 text-white";
                    badgeBottomClass = spDateInfo.isRedDay
                      ? "text-rose-700 dark:text-rose-300"
                      : spDateInfo.isBlueDay
                      ? "text-blue-700 dark:text-blue-300"
                      : "text-foreground";
                  }

                  const rsvpSummaryLeft = [
                    sp.timeRangeLabel,
                    sp.location || "会場調整中",
                  ]
                    .filter(Boolean)
                    .join("・");

                  return (
                    <Link
                      key={sp.id}
                      href={`/liff/events?id=${encodeURIComponent(sp.id)}`}
                      onPointerDown={() =>
                        warmupLiffEndpointForHref("/liff/events")
                      }
                      className={cn(
                        "block px-3 py-2.5 transition-colors group space-y-1.5",
                        isNeedsMyAction
                          ? "bg-amber-500/8 hover:bg-amber-500/14 active:bg-amber-500/20"
                          : "bg-card hover:bg-muted/45 active:bg-muted/70"
                      )}
                    >
                      <div className="flex items-center gap-2.5">
                        {/* 左：46px 2段ミニブロック */}
                        <div
                          className={cn(
                            "w-[46px] min-w-[46px] max-w-[46px] shrink-0 rounded-lg border overflow-hidden text-center",
                            badgeBoxClass
                          )}
                        >
                          <div
                            className={cn(
                              "py-[2px] text-[9.5px] font-black leading-none truncate px-0.5",
                              badgeTopClass
                            )}
                          >
                            {badgeTop}
                          </div>
                          <div
                            className={cn(
                              "py-[4px] text-[11px] font-black leading-none tabular-nums truncate px-0.5",
                              badgeBottomClass
                            )}
                          >
                            {badgeBottom}
                          </div>
                        </div>

                        {/* 中央：1行目タイトル＋回答バッジ、2行目メタ情報を左右整列 */}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <h4 className="text-[12.5px] font-black text-foreground group-hover:text-primary transition-colors truncate">
                              {sp.title}
                            </h4>
                            <span
                              className={cn(
                                "inline-flex items-center justify-center gap-0.5 h-5 px-2 rounded-full text-[10.5px] font-black leading-none shrink-0 border",
                                isNeedsMyAction
                                  ? "bg-amber-500 text-slate-950 border-amber-400"
                                  : isPositiveStatus
                                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35"
                                  : "bg-muted text-muted-foreground border-border"
                              )}
                            >
                              {isPositiveStatus && (
                                <Check className="w-2.5 h-2.5 shrink-0 stroke-[3]" />
                              )}
                              <span>{statusLabel}</span>
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px] font-bold min-w-0">
                            {isSurvey ? (
                              <>
                                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                  {sp.groupTitle && (
                                    <span className="px-1.5 py-[1px] rounded bg-indigo-500/12 text-indigo-800 dark:text-indigo-300 border border-indigo-500/30 text-[9.5px] font-black shrink-0 max-w-[96px] truncate">
                                      {sp.groupTitle}
                                    </span>
                                  )}
                                  {!canViewResults ? (
                                    <span className="text-rose-700 dark:text-rose-300 font-black truncate">
                                      🔒 結果非公開
                                      {sp.questionCount
                                        ? `・全${sp.questionCount}問`
                                        : ""}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground truncate tabular-nums">
                                      回答 {sp.respondedHouseholdCount}/
                                      {sp.activeTargetHouseholdCount}
                                      {unitMeta.countSuffix}
                                      {sp.questionCount
                                        ? `・全${sp.questionCount}問`
                                        : ""}
                                    </span>
                                  )}
                                </div>
                                {sp.status === "open" && nextDeadline && (
                                  <span className="shrink-0 text-amber-700 dark:text-amber-300 text-[10.5px] font-black tabular-nums">
                                    〆{nextDeadline}
                                  </span>
                                )}
                              </>
                            ) : isPoll ? (
                              <>
                                <span
                                  className={cn(
                                    "truncate tabular-nums",
                                    !canViewResults
                                      ? "text-rose-700 dark:text-rose-300 font-black"
                                      : "text-muted-foreground"
                                  )}
                                >
                                  {!canViewResults
                                    ? "🔒 集計非公開"
                                    : `候補日投票・回答 ${sp.respondedHouseholdCount}/${sp.activeTargetHouseholdCount}世帯`}
                                </span>
                                {sp.status === "open" && nextDeadline && (
                                  <span className="shrink-0 text-amber-700 dark:text-amber-300 text-[10.5px] font-black tabular-nums">
                                    〆{nextDeadline}
                                  </span>
                                )}
                              </>
                            ) : (
                              <>
                                <span className="text-foreground/85 truncate tabular-nums">
                                  {rsvpSummaryLeft}
                                </span>
                                {canViewResults ? (
                                  <span className="shrink-0 text-teal-700 dark:text-teal-300 font-black tabular-nums">
                                    計{sp.totalHeadcount}名
                                  </span>
                                ) : (
                                  <span className="shrink-0 text-rose-700 dark:text-rose-300 font-black">
                                    🔒 非公開
                                  </span>
                                )}
                              </>
                            )}
                          </div>

                          {!isSurvey &&
                            !isPoll &&
                            sp.status === "open" &&
                            isNeedsMyAction &&
                            nextDeadline && (
                              <p className="text-[10.5px] font-black text-amber-700 dark:text-amber-300 tabular-nums truncate">
                                ⏰ 回答期限：{nextDeadline} まで
                              </p>
                            )}
                          {isUnpaidInCollection && (
                            <p className="text-[10.5px] font-black text-amber-700 dark:text-amber-300 tabular-nums truncate">
                              💰{" "}
                              {sp.paymentPeriodLabel
                                ? `集金期間：${sp.paymentPeriodLabel}（¥${(sp.myFeeAmount ?? 0).toLocaleString()}）`
                                : `¥${(sp.myFeeAmount ?? 0).toLocaleString()} お支払い待ち`}
                            </p>
                          )}
                        </div>

                        <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0" />
                      </div>

                      {noticeText && (
                        <div className="ml-[56px] flex items-center gap-1 text-[10.5px] font-bold text-rose-700 dark:text-rose-300 min-w-0">
                          <AlertTriangle className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" />
                          <span className="truncate">{noticeText}</span>
                        </div>
                      )}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
