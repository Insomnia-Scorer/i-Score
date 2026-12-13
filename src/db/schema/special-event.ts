// filepath: src/db/schema/special-event.ts
import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { teams } from "./team";

// ==========================================
// 🎉 チーム特別イベント・アンケート（忘年会・卒団式・親子レク・日程調整等）
// ※通常の練習・試合スケジュール (`events` / `attendances`) とは完全分離
// ==========================================
export const teamSpecialEvents = sqliteTable(
  "team_special_events",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    groupTitle: text("group_title"), // 📁 複数アンケート・行事を束ねる「くくり（グループ／テーマ）」名（任意）
    category: text("category").notNull().default("party"), // 'party' | 'ceremony' | 'recreation' | 'meeting' | 'survey' | 'other'
    mode: text("mode").notNull().default("rsvp"), // 'rsvp' (出欠・同伴家族・会費・アンケート) | 'date_poll' (候補日アンケート) | 'survey' (単純アンケート)
    responseUnit: text("response_unit").notNull().default("household"), // 'household' (世帯単位) | 'individual' (個人単位) | 'player' (選手単位)
    status: text("status").notNull().default("open"), // 'draft' | 'open' | 'closed' | 'archived'
    publishDate: text("publish_date"), // 'YYYY-MM-DD' (公開予約日・未設定/nullは即時公開)
    eventDate: text("event_date"), // 'YYYY-MM-DD' (開催日確定時・チームカレンダー連動用)
    startTime: text("start_time"), // 'HH:mm'
    endTime: text("end_time"), // 'HH:mm'
    location: text("location"),
    locationUrl: text("location_url"), // Googleマップの地図URL
    venueSiteUrl: text("venue_site_url"), // 食べログ・ホットペッパー・お店/会場の公式HP等のURL
    interimDeadlineDate: text("interim_deadline_date"), // 'YYYY-MM-DD' (中間回答期限・一次集計日)
    deadlineDate: text("deadline_date"), // 'YYYY-MM-DD' (最終回答期限・最終日)
    description: text("description"),
    importantNotice: text("important_notice"), // ⚠️ 注意事項・特記事項（任意・常時強調表示）
    includeStaff: integer("include_staff", { mode: "boolean" })
      .notNull()
      .default(true), // 🧢 スタッフ（監督・専任コーチ等）を集計対象に含めるか
    includePlayers: integer("include_players", { mode: "boolean" })
      .notNull()
      .default(true), // ⚾ 選手（部員）を集計・出欠対象に含めるか
    allowCompanions: integer("allow_companions", { mode: "boolean" })
      .notNull()
      .default(true),
    useFeeCalculation: integer("use_fee_calculation", { mode: "boolean" })
      .notNull()
      .default(true),
    feeTiersJson: text("fee_tiers_json"), // JSON: SpecialEventFeeTier[]
    paymentConfigJson: text("payment_config_json"), // JSON: SpecialEventPaymentConfig
    candidateDatesJson: text("candidate_dates_json"), // JSON: SpecialEventCandidateDate[]
    questionsJson: text("questions_json"), // JSON: SpecialEventQuestion[]
    resultsVisibility: text("results_visibility").notNull().default("all"), // 'all' | 'managers_only' | 'selected_members'
    resultViewerMemberIdsJson: text("result_viewer_member_ids_json")
      .notNull()
      .default("[]"), // JSON: string[] (team_members.id)
    createdByUserId: text("created_by_user_id"),
    createdByName: text("created_by_name"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => ({
    teamStatusDateIdx: index("idx_special_events_team_status_date").on(
      table.teamId,
      table.status,
      table.eventDate
    ),
  })
);

// ==========================================
// 👨‍👩‍👧‍👦 特別イベント 世帯・メンバー単位の回答テーブル（同伴家族・アンケート・集金状況込み）
// ==========================================
export const teamSpecialEventResponses = sqliteTable(
  "team_special_event_responses",
  {
    id: text("id").primaryKey(),
    specialEventId: text("special_event_id")
      .notNull()
      .references(() => teamSpecialEvents.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    householdKey: text("household_key").notNull(), // 世帯または個人識別キー (例: 'hh_p_xxx', 'hh_m_xxx')
    householdLabel: text("household_label").notNull(), // 例: '山田 家', '佐藤 監督'
    memberEntriesJson: text("member_entries_json").notNull().default("[]"), // JSON: SpecialEventMemberAttendance[]
    companionsJson: text("companions_json").notNull().default("[]"), // JSON: SpecialEventCompanion[] (兄弟・名簿外家族)
    dateVotesJson: text("date_votes_json").notNull().default("[]"), // JSON: SpecialEventDateVote[]
    surveyAnswersJson: text("survey_answers_json").notNull().default("{}"), // JSON: Record<questionId, string | string[]>
    comment: text("comment"),
    feePaid: integer("fee_paid", { mode: "boolean" }).notNull().default(false),
    paymentStatus: text("payment_status").notNull().default("unpaid"), // 'unpaid' | 'reported' | 'confirmed'
    paymentMethod: text("payment_method"), // 'cash' | 'paypay' | 'bank_transfer' | 'other'
    payerNote: text("payer_note"),
    paymentReportedAt: integer("payment_reported_at", { mode: "timestamp" }),
    paymentReportedByName: text("payment_reported_by_name"),
    paymentConfirmedAt: integer("payment_confirmed_at", { mode: "timestamp" }),
    paymentConfirmedByName: text("payment_confirmed_by_name"),
    updatedByUserId: text("updated_by_user_id"),
    updatedByName: text("updated_by_name"),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => ({
    eventHouseholdUniq: uniqueIndex("idx_special_event_resp_uniq").on(
      table.specialEventId,
      table.householdKey
    ),
    teamEventIdx: index("idx_special_event_resp_team_ev").on(
      table.teamId,
      table.specialEventId
    ),
  })
);
