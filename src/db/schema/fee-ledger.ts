// filepath: src/db/schema/fee-ledger.ts
import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { teams } from "./team";

// ==========================================
// 1. 集金イベント台帳テーブル (team_fee_events)
// アプリ内決済・手数料を挟まないチーム内集金管理
// ==========================================
export const teamFeeEvents = sqliteTable(
  "team_fee_events",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    // 'club_dues' | 'expedition' | 'camp' | 'gear' | 'tournament' | 'other'
    category: text("category").notNull().default("club_dues"),
    defaultAmount: integer("default_amount").notNull().default(0),
    // YYYY-MM-DD (任意)
    dueDate: text("due_date"),
    // JSON string[]: ['cash', 'paypay', 'bank_transfer', 'line_pay', 'other']
    allowedMethodsJson: text("allowed_methods_json")
      .notNull()
      .default('["cash","paypay","bank_transfer"]'),
    // 振込先・PayPay送金先・集金袋提出先などの案内メモ
    paymentGuide: text("payment_guide"),
    // JSON FeePayPayConfig: PayPay受取人表示名・ID・送金リンク・QR画像URL
    paypayConfigJson: text("paypay_config_json"),
    // 'open' | 'closed' | 'archived'
    status: text("status").notNull().default("open"),
    createdByUserId: text("created_by_user_id"),
    createdByName: text("created_by_name"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => [
    index("idx_team_fee_events_team_status_due").on(
      table.teamId,
      table.status,
      table.dueDate
    ),
  ]
);

// ==========================================
// 2. 集金対象メンバー別 申告・受領明細テーブル (team_fee_records)
// ==========================================
export const teamFeeRecords = sqliteTable(
  "team_fee_records",
  {
    id: text("id").primaryKey(),
    feeEventId: text("fee_event_id")
      .notNull()
      .references(() => teamFeeEvents.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    // 'player' | 'member'
    targetType: text("target_type").notNull().default("player"),
    targetId: text("target_id").notNull(),
    targetName: text("target_name").notNull(),
    uniformNumber: text("uniform_number"),
    amount: integer("amount").notNull().default(0),
    // 'unpaid' | 'reported' | 'confirmed'
    status: text("status").notNull().default("unpaid"),
    // 'cash' | 'paypay' | 'bank_transfer' | 'line_pay' | 'other'
    paymentMethod: text("payment_method"),
    payerNote: text("payer_note"),
    reportedAt: integer("reported_at", { mode: "timestamp" }),
    reportedByUserId: text("reported_by_user_id"),
    reportedByName: text("reported_by_name"),
    confirmedAt: integer("confirmed_at", { mode: "timestamp" }),
    confirmedByUserId: text("confirmed_by_user_id"),
    confirmedByName: text("confirmed_by_name"),
    adminNote: text("admin_note"),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => [
    uniqueIndex("idx_team_fee_records_uniq").on(
      table.feeEventId,
      table.targetType,
      table.targetId
    ),
    index("idx_team_fee_records_team_event").on(table.teamId, table.feeEventId),
    index("idx_team_fee_records_team_target").on(
      table.teamId,
      table.targetType,
      table.targetId
    ),
  ]
);
