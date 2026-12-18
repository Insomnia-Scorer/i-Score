// filepath: src/lib/db-helper.ts
import {
  normalizeLegacyForceOutAtBat,
  repairPlayLogForceOutDescription,
} from "@/lib/liff/scorebook-fielding";
import type { ScorebookV2AtBat } from "@/types/scorebook-v2";

/**
 * ⚡ 高速・ゼロ書き込みロックのスキーマ整合性チェックヘルパー
 * - 毎回直列で `ALTER TABLE` / `CREATE TABLE`（D1プライマリへの書き込みロック）を投げるのを完全廃止。
 * - Isolate ごとに初回1回のみ `d1.batch` で `sqlite_master` と `PRAGMA table_info` を一括読取（1往復・約10ms）し、
 *   万が一不足しているテーブル・カラム・インデックスが存在する場合のみ DDL を実行する（本番稼働中は書き込み0回）。
 */

interface SqliteMasterRow {
  type?: string;
  name?: string;
}

interface PragmaColumnRow {
  name?: string;
}

interface SnapshotRepairRow {
  match_id: string;
  top_at_bats_json: string | null;
  bottom_at_bats_json: string | null;
}

interface DbAtBatRepairRow {
  id: string;
  inning: number;
  is_top: number;
  result: string | null;
}

interface DbPlayLogRepairRow {
  id: string;
  match_id: string;
  at_bat_id: string | null;
  description: string;
}

let isAllSchemaVerified = false;
let schemaVerificationPromise: Promise<void> | null = null;

const REQUIRED_COLUMNS: Record<string, Array<{ name: string; ddl: string }>> = {
  organizations: [
    { name: "google_maps_api_key", ddl: "ALTER TABLE organizations ADD COLUMN google_maps_api_key text" },
    { name: "cover_image_url", ddl: "ALTER TABLE organizations ADD COLUMN cover_image_url text" },
    { name: "profile_json", ddl: "ALTER TABLE organizations ADD COLUMN profile_json text" },
  ],
  events: [
    { name: "needs_lunch", ddl: "ALTER TABLE events ADD COLUMN needs_lunch integer DEFAULT 0" },
    { name: "needs_snack", ddl: "ALTER TABLE events ADD COLUMN needs_snack integer DEFAULT 0" },
    { name: "duty_group", ddl: "ALTER TABLE events ADD COLUMN duty_group text" },
    { name: "target_group", ddl: "ALTER TABLE events ADD COLUMN target_group text" },
    { name: "pm_start_at", ddl: "ALTER TABLE events ADD COLUMN pm_start_at integer" },
    { name: "pm_end_at", ddl: "ALTER TABLE events ADD COLUMN pm_end_at integer" },
    { name: "pm_location", ddl: "ALTER TABLE events ADD COLUMN pm_location text" },
    { name: "activity_groups", ddl: "ALTER TABLE events ADD COLUMN activity_groups text" },
    { name: "am_type", ddl: "ALTER TABLE events ADD COLUMN am_type text" },
    { name: "pm_type", ddl: "ALTER TABLE events ADD COLUMN pm_type text" },
    { name: "important_notice", ddl: "ALTER TABLE events ADD COLUMN important_notice text" },
  ],
  attendances: [
    { name: "selected_group_id", ddl: "ALTER TABLE attendances ADD COLUMN selected_group_id text" },
  ],
  teams: [
    { name: "member_sort_order", ddl: "ALTER TABLE teams ADD COLUMN member_sort_order text" },
    { name: "attendance_status_config", ddl: "ALTER TABLE teams ADD COLUMN attendance_status_config text" },
    { name: "member_sub_labels", ddl: "ALTER TABLE teams ADD COLUMN member_sub_labels text" },
    { name: "scorebook_legend_url", ddl: "ALTER TABLE teams ADD COLUMN scorebook_legend_url text" },
    { name: "scorebook_symbol_rules", ddl: "ALTER TABLE teams ADD COLUMN scorebook_symbol_rules text" },
    { name: "schedule_default_times", ddl: "ALTER TABLE teams ADD COLUMN schedule_default_times text" },
    { name: "schedule_settings", ddl: "ALTER TABLE teams ADD COLUMN schedule_settings text" },
    { name: "score_settings", ddl: "ALTER TABLE teams ADD COLUMN score_settings text" },
    { name: "cheer_songs_json", ddl: "ALTER TABLE teams ADD COLUMN cheer_songs_json text" },
    { name: "weekend_reminder_settings", ddl: "ALTER TABLE teams ADD COLUMN weekend_reminder_settings text" },
    { name: "equipment_sets_json", ddl: "ALTER TABLE teams ADD COLUMN equipment_sets_json text" },
    { name: "hub_ticker_json", ddl: "ALTER TABLE teams ADD COLUMN hub_ticker_json text" },
    { name: "role_permissions_json", ddl: "ALTER TABLE teams ADD COLUMN role_permissions_json text" },
    { name: "umpire_settings_json", ddl: "ALTER TABLE teams ADD COLUMN umpire_settings_json text" },
    { name: "sort_order", ddl: "ALTER TABLE teams ADD COLUMN sort_order integer" },
  ],
  matches: [
    { name: "my_lineup", ddl: "ALTER TABLE matches ADD COLUMN my_lineup text DEFAULT '[]'" },
    { name: "opponent_lineup", ddl: "ALTER TABLE matches ADD COLUMN opponent_lineup text DEFAULT '[]'" },
    { name: "opponent_bench", ddl: "ALTER TABLE matches ADD COLUMN opponent_bench text DEFAULT '[]'" },
    { name: "my_attendance", ddl: "ALTER TABLE matches ADD COLUMN my_attendance text DEFAULT '{}'" },
    { name: "my_hits", ddl: "ALTER TABLE matches ADD COLUMN my_hits integer DEFAULT 0" },
    { name: "opponent_hits", ddl: "ALTER TABLE matches ADD COLUMN opponent_hits integer DEFAULT 0" },
    { name: "my_errors", ddl: "ALTER TABLE matches ADD COLUMN my_errors integer DEFAULT 0" },
    { name: "opponent_errors", ddl: "ALTER TABLE matches ADD COLUMN opponent_errors integer DEFAULT 0" },
    { name: "bench_side", ddl: "ALTER TABLE matches ADD COLUMN bench_side text DEFAULT 'unknown'" },
    { name: "scorebook_validations", ddl: "ALTER TABLE matches ADD COLUMN scorebook_validations text DEFAULT '[]'" },
    { name: "match_day_ops", ddl: "ALTER TABLE matches ADD COLUMN match_day_ops text DEFAULT '{}'" },
  ],
  players: [
    { name: "nickname", ddl: "ALTER TABLE players ADD COLUMN nickname text" },
    { name: "sub_positions", ddl: "ALTER TABLE players ADD COLUMN sub_positions text" },
    { name: "height", ddl: "ALTER TABLE players ADD COLUMN height integer" },
    { name: "weight", ddl: "ALTER TABLE players ADD COLUMN weight integer" },
    { name: "notes", ddl: "ALTER TABLE players ADD COLUMN notes text" },
    { name: "profile_image_url", ddl: "ALTER TABLE players ADD COLUMN profile_image_url text" },
    { name: "condition_status", ddl: "ALTER TABLE players ADD COLUMN condition_status text DEFAULT 'active'" },
    { name: "condition_note", ddl: "ALTER TABLE players ADD COLUMN condition_note text" },
    { name: "profile_details", ddl: "ALTER TABLE players ADD COLUMN profile_details text" },
  ],
  venues: [
    { name: "organization_id", ddl: "ALTER TABLE venues ADD COLUMN organization_id TEXT" },
    { name: "team_id", ddl: "ALTER TABLE venues ADD COLUMN team_id TEXT" },
    { name: "category", ddl: "ALTER TABLE venues ADD COLUMN category TEXT DEFAULT 'stadium'" },
    { name: "parking_info", ddl: "ALTER TABLE venues ADD COLUMN parking_info TEXT" },
    { name: "spike_rule", ddl: "ALTER TABLE venues ADD COLUMN spike_rule TEXT" },
  ],
  tournaments: [
    { name: "organization_id", ddl: "ALTER TABLE tournaments ADD COLUMN organization_id TEXT" },
    { name: "team_id", ddl: "ALTER TABLE tournaments ADD COLUMN team_id TEXT" },
    { name: "pitch_limit_rule", ddl: "ALTER TABLE tournaments ADD COLUMN pitch_limit_rule TEXT" },
  ],
  event_carpools: [
    { name: "return_riders_json", ddl: "ALTER TABLE event_carpools ADD COLUMN return_riders_json text" },
    { name: "custom_equipments_json", ddl: "ALTER TABLE event_carpools ADD COLUMN custom_equipments_json text" },
  ],
  event_carpool_settings: [
    { name: "route_config_json", ddl: "ALTER TABLE event_carpool_settings ADD COLUMN route_config_json text" },
  ],
  team_rules: [
    { name: "is_important", ddl: "ALTER TABLE team_rules ADD COLUMN is_important integer DEFAULT 0" },
    { name: "image_url", ddl: "ALTER TABLE team_rules ADD COLUMN image_url text" },
    { name: "pdf_url", ddl: "ALTER TABLE team_rules ADD COLUMN pdf_url text" },
    { name: "pdf_name", ddl: "ALTER TABLE team_rules ADD COLUMN pdf_name text" },
  ],
  team_links: [
    { name: "is_important", ddl: "ALTER TABLE team_links ADD COLUMN is_important integer DEFAULT 0" },
    { name: "image_url", ddl: "ALTER TABLE team_links ADD COLUMN image_url text" },
    { name: "sub_links", ddl: "ALTER TABLE team_links ADD COLUMN sub_links text" },
  ],
  member_cars: [
    { name: "owner_id2", ddl: "ALTER TABLE member_cars ADD COLUMN owner_id2 text" },
    { name: "color_code", ddl: "ALTER TABLE member_cars ADD COLUMN color_code text" },
    { name: "car_type", ddl: "ALTER TABLE member_cars ADD COLUMN car_type text DEFAULT 'normal'" },
  ],
  match_live_reports: [
    { name: "editor_owner_key", ddl: "ALTER TABLE match_live_reports ADD COLUMN editor_owner_key text" },
  ],
  team_equipments: [
    { name: "default_car_id", ddl: "ALTER TABLE team_equipments ADD COLUMN default_car_id text" },
    { name: "default_member_id", ddl: "ALTER TABLE team_equipments ADD COLUMN default_member_id text" },
  ],
  team_special_events: [
    { name: "important_notice", ddl: "ALTER TABLE team_special_events ADD COLUMN important_notice text" },
    { name: "interim_deadline_date", ddl: "ALTER TABLE team_special_events ADD COLUMN interim_deadline_date text" },
    { name: "include_staff", ddl: "ALTER TABLE team_special_events ADD COLUMN include_staff integer NOT NULL DEFAULT 1" },
    { name: "include_players", ddl: "ALTER TABLE team_special_events ADD COLUMN include_players integer NOT NULL DEFAULT 1" },
    { name: "venue_site_url", ddl: "ALTER TABLE team_special_events ADD COLUMN venue_site_url text" },
    { name: "group_title", ddl: "ALTER TABLE team_special_events ADD COLUMN group_title text" },
    { name: "response_unit", ddl: "ALTER TABLE team_special_events ADD COLUMN response_unit text NOT NULL DEFAULT 'household'" },
    { name: "results_visibility", ddl: "ALTER TABLE team_special_events ADD COLUMN results_visibility text NOT NULL DEFAULT 'all'" },
    { name: "result_viewer_member_ids_json", ddl: "ALTER TABLE team_special_events ADD COLUMN result_viewer_member_ids_json text NOT NULL DEFAULT '[]'" },
    { name: "publish_date", ddl: "ALTER TABLE team_special_events ADD COLUMN publish_date text" },
    { name: "payment_config_json", ddl: "ALTER TABLE team_special_events ADD COLUMN payment_config_json text" },
  ],
  team_special_event_responses: [
    { name: "payment_status", ddl: "ALTER TABLE team_special_event_responses ADD COLUMN payment_status text NOT NULL DEFAULT 'unpaid'" },
    { name: "payment_method", ddl: "ALTER TABLE team_special_event_responses ADD COLUMN payment_method text" },
    { name: "payer_note", ddl: "ALTER TABLE team_special_event_responses ADD COLUMN payer_note text" },
    { name: "payment_reported_at", ddl: "ALTER TABLE team_special_event_responses ADD COLUMN payment_reported_at integer" },
    { name: "payment_reported_by_name", ddl: "ALTER TABLE team_special_event_responses ADD COLUMN payment_reported_by_name text" },
    { name: "payment_confirmed_at", ddl: "ALTER TABLE team_special_event_responses ADD COLUMN payment_confirmed_at integer" },
    { name: "payment_confirmed_by_name", ddl: "ALTER TABLE team_special_event_responses ADD COLUMN payment_confirmed_by_name text" },
  ],
  team_fee_events: [
    { name: "paypay_config_json", ddl: "ALTER TABLE team_fee_events ADD COLUMN paypay_config_json text" },
  ],
  team_umpire_profiles: [
    { name: "member_category", ddl: "ALTER TABLE team_umpire_profiles ADD COLUMN member_category text" },
  ],
  team_members: [
    { name: "is_org_wide", ddl: "ALTER TABLE team_members ADD COLUMN is_org_wide integer NOT NULL DEFAULT 0" },
    { name: "org_member_key", ddl: "ALTER TABLE team_members ADD COLUMN org_member_key text" },
    { name: "is_attendance_target", ddl: "ALTER TABLE team_members ADD COLUMN is_attendance_target integer NOT NULL DEFAULT 1" },
    { name: "attendance_group", ddl: "ALTER TABLE team_members ADD COLUMN attendance_group text" },
  ],
};

const REQUIRED_TABLES: Array<{ name: string; ddl: string }> = [
  {
    name: "team_rules",
    ddl: `CREATE TABLE IF NOT EXISTS team_rules (
      id text PRIMARY KEY NOT NULL,
      organization_id text,
      team_id text,
      title text NOT NULL,
      content text NOT NULL,
      category text NOT NULL DEFAULT 'general',
      scope text NOT NULL DEFAULT 'team',
      priority integer DEFAULT 0,
      is_important integer DEFAULT 0,
      image_url text,
      pdf_url text,
      pdf_name text,
      created_by_id text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "team_links",
    ddl: `CREATE TABLE IF NOT EXISTS team_links (
      id text PRIMARY KEY NOT NULL,
      organization_id text,
      team_id text,
      title text NOT NULL,
      url text NOT NULL,
      description text,
      category text NOT NULL DEFAULT 'other',
      scope text NOT NULL DEFAULT 'team',
      priority integer DEFAULT 0,
      is_important integer DEFAULT 0,
      image_url text,
      sub_links text,
      created_by_id text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "lineup_templates",
    ddl: `CREATE TABLE IF NOT EXISTS lineup_templates (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      name text NOT NULL,
      lineup_data text NOT NULL,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "match_scorebook_snapshots",
    ddl: `CREATE TABLE IF NOT EXISTS match_scorebook_snapshots (
      match_id text PRIMARY KEY NOT NULL,
      top_structure_json text,
      bottom_structure_json text,
      top_at_bats_json text,
      bottom_at_bats_json text,
      top_image_url text,
      bottom_image_url text,
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "match_live_reports",
    ddl: `CREATE TABLE IF NOT EXISTS match_live_reports (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      match_id text,
      report_json text NOT NULL,
      editor_owner_key text,
      updated_by_name text,
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "carpool_live_locations",
    ddl: `CREATE TABLE IF NOT EXISTS carpool_live_locations (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      event_id text NOT NULL,
      carpool_id text NOT NULL,
      direction text NOT NULL DEFAULT 'outbound',
      is_sharing integer NOT NULL DEFAULT 1,
      status text NOT NULL DEFAULT 'moving',
      latitude real,
      longitude real,
      heading real,
      speed_kmh real,
      accuracy_m real,
      sender_user_id text,
      sender_name text,
      updated_at integer NOT NULL
    )`,
  },
  {
    name: "player_condition_periods",
    ddl: `CREATE TABLE IF NOT EXISTS player_condition_periods (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      player_id text NOT NULL,
      status text NOT NULL,
      start_date text NOT NULL,
      end_date text,
      private_note text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "team_role_settings",
    ddl: `CREATE TABLE IF NOT EXISTS team_role_settings (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      role text NOT NULL,
      custom_label text NOT NULL
    )`,
  },
  {
    name: "team_equipments",
    ddl: `CREATE TABLE IF NOT EXISTS team_equipments (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      name text NOT NULL,
      description text,
      is_heavy integer DEFAULT 0,
      quantity integer DEFAULT 1,
      default_car_id text,
      default_member_id text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "event_equipments",
    ddl: `CREATE TABLE IF NOT EXISTS event_equipments (
      id text PRIMARY KEY NOT NULL,
      event_id text NOT NULL,
      equipment_id text NOT NULL,
      carpool_id text,
      responsible_member_id text,
      status text DEFAULT 'pending',
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "related_teams",
    ddl: `CREATE TABLE IF NOT EXISTS related_teams (
      id text PRIMARY KEY NOT NULL,
      organization_id text,
      team_id text,
      name text NOT NULL,
      short_name text,
      league_name text,
      relation_type text NOT NULL DEFAULT 'league_member',
      team_category text,
      area text,
      home_ground text,
      website_url text,
      links_json text,
      description text,
      scope text NOT NULL DEFAULT 'organization',
      is_favorite integer DEFAULT 0,
      priority integer DEFAULT 0,
      created_by_id text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "baseball_board_rooms",
    ddl: `CREATE TABLE IF NOT EXISTS baseball_board_rooms (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      room_code text NOT NULL,
      status text NOT NULL DEFAULT 'waiting',
      total_innings integer NOT NULL DEFAULT 3,
      host_user_id text NOT NULL,
      host_name text NOT NULL,
      host_side text NOT NULL DEFAULT 'away',
      guest_user_id text,
      guest_name text,
      turn_seq integer NOT NULL DEFAULT 1,
      pitch_seq integer NOT NULL DEFAULT 0,
      current_pitch_json text,
      last_play_json text,
      match_state_json text NOT NULL,
      rematch_requested_by text,
      host_last_seen_at integer NOT NULL,
      guest_last_seen_at integer,
      created_at integer NOT NULL,
      updated_at integer NOT NULL
    )`,
  },
  {
    name: "team_special_events",
    ddl: `CREATE TABLE IF NOT EXISTS team_special_events (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      title text NOT NULL,
      group_title text,
      category text NOT NULL DEFAULT 'party',
      mode text NOT NULL DEFAULT 'rsvp',
      response_unit text NOT NULL DEFAULT 'household',
      status text NOT NULL DEFAULT 'open',
      publish_date text,
      event_date text,
      start_time text,
      end_time text,
      location text,
      location_url text,
      venue_site_url text,
      interim_deadline_date text,
      deadline_date text,
      description text,
      important_notice text,
      include_staff integer NOT NULL DEFAULT 1,
      include_players integer NOT NULL DEFAULT 1,
      allow_companions integer NOT NULL DEFAULT 1,
      use_fee_calculation integer NOT NULL DEFAULT 1,
      fee_tiers_json text,
      payment_config_json text,
      candidate_dates_json text,
      questions_json text,
      results_visibility text NOT NULL DEFAULT 'all',
      result_viewer_member_ids_json text NOT NULL DEFAULT '[]',
      created_by_user_id text,
      created_by_name text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "team_special_event_responses",
    ddl: `CREATE TABLE IF NOT EXISTS team_special_event_responses (
      id text PRIMARY KEY NOT NULL,
      special_event_id text NOT NULL,
      team_id text NOT NULL,
      household_key text NOT NULL,
      household_label text NOT NULL,
      member_entries_json text NOT NULL DEFAULT '[]',
      companions_json text NOT NULL DEFAULT '[]',
      date_votes_json text NOT NULL DEFAULT '[]',
      survey_answers_json text NOT NULL DEFAULT '{}',
      comment text,
      fee_paid integer NOT NULL DEFAULT 0,
      payment_status text NOT NULL DEFAULT 'unpaid',
      payment_method text,
      payer_note text,
      payment_reported_at integer,
      payment_reported_by_name text,
      payment_confirmed_at integer,
      payment_confirmed_by_name text,
      updated_by_user_id text,
      updated_by_name text,
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "gallery_albums",
    ddl: `CREATE TABLE IF NOT EXISTS gallery_albums (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      match_id text,
      title text NOT NULL,
      album_date text NOT NULL,
      category text NOT NULL DEFAULT 'match',
      notes text,
      photo_count integer NOT NULL DEFAULT 0,
      web_total_bytes integer NOT NULL DEFAULT 0,
      raw_total_bytes integer NOT NULL DEFAULT 0,
      cover_thumb_url text,
      created_by_user_id text,
      created_by_name text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "gallery_photos",
    ddl: `CREATE TABLE IF NOT EXISTS gallery_photos (
      id text PRIMARY KEY NOT NULL,
      album_id text NOT NULL,
      team_id text NOT NULL,
      file_name text NOT NULL,
      thumb_key text NOT NULL,
      thumb_bytes integer NOT NULL DEFAULT 0,
      web_key text NOT NULL,
      web_bytes integer NOT NULL DEFAULT 0,
      width integer NOT NULL DEFAULT 0,
      height integer NOT NULL DEFAULT 0,
      original_key text,
      original_bytes integer NOT NULL DEFAULT 0,
      original_mime_type text,
      original_expires_at integer,
      uploaded_by_user_id text,
      uploaded_by_name text,
      sort_order integer NOT NULL DEFAULT 0,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "team_umpire_profiles",
    ddl: `CREATE TABLE IF NOT EXISTS team_umpire_profiles (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      member_id text NOT NULL,
      member_name text NOT NULL,
      member_category text,
      certification text NOT NULL DEFAULT 'none',
      can_plate integer NOT NULL DEFAULT 0,
      plate_scope text NOT NULL DEFAULT 'none',
      can_first_third integer NOT NULL DEFAULT 0,
      can_second integer NOT NULL DEFAULT 0,
      can_league_dispatch integer NOT NULL DEFAULT 0,
      experience_years integer,
      owned_gear_json text NOT NULL DEFAULT '[]',
      availability_note text,
      updated_by_user_id text,
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "match_umpire_plans",
    ddl: `CREATE TABLE IF NOT EXISTS match_umpire_plans (
      match_id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      crew_size integer NOT NULL DEFAULT 4,
      arrangement_mode text NOT NULL DEFAULT 'mutual',
      slots_json text NOT NULL DEFAULT '[]',
      ground_rule_memo text,
      updated_by_name text,
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "umpire_dispatch_records",
    ddl: `CREATE TABLE IF NOT EXISTS umpire_dispatch_records (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      dispatch_date text NOT NULL,
      start_time text,
      end_time text,
      dispatch_type text NOT NULL DEFAULT 'league_game',
      status text NOT NULL DEFAULT 'scheduled',
      title text NOT NULL,
      league_or_tournament text,
      venue_name text,
      match_card_text text,
      crew_size integer NOT NULL DEFAULT 4,
      assignments_json text NOT NULL DEFAULT '[]',
      belongings_or_uniform text,
      important_notice text,
      notes text,
      created_by_user_id text,
      created_by_name text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "team_notices",
    ddl: `CREATE TABLE IF NOT EXISTS team_notices (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      title text NOT NULL,
      content text NOT NULL,
      category text NOT NULL DEFAULT 'general',
      is_pinned integer NOT NULL DEFAULT 0,
      pin_until_date text,
      target_scope text NOT NULL DEFAULT 'all',
      target_member_ids_json text NOT NULL DEFAULT '[]',
      require_ack integer NOT NULL DEFAULT 1,
      image_url text,
      pdf_url text,
      pdf_name text,
      created_by_user_id text,
      created_by_name text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "team_notice_reads",
    ddl: `CREATE TABLE IF NOT EXISTS team_notice_reads (
      id text PRIMARY KEY NOT NULL,
      notice_id text NOT NULL,
      team_id text NOT NULL,
      member_id text NOT NULL,
      user_id text,
      reader_name text NOT NULL,
      confirmed_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "team_fee_events",
    ddl: `CREATE TABLE IF NOT EXISTS team_fee_events (
      id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      title text NOT NULL,
      category text NOT NULL DEFAULT 'club_dues',
      default_amount integer NOT NULL DEFAULT 0,
      due_date text,
      allowed_methods_json text NOT NULL DEFAULT '["cash","paypay","bank_transfer"]',
      payment_guide text,
      paypay_config_json text,
      status text NOT NULL DEFAULT 'open',
      created_by_user_id text,
      created_by_name text,
      created_at integer NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "team_fee_records",
    ddl: `CREATE TABLE IF NOT EXISTS team_fee_records (
      id text PRIMARY KEY NOT NULL,
      fee_event_id text NOT NULL,
      team_id text NOT NULL,
      target_type text NOT NULL DEFAULT 'player',
      target_id text NOT NULL,
      target_name text NOT NULL,
      uniform_number text,
      amount integer NOT NULL DEFAULT 0,
      status text NOT NULL DEFAULT 'unpaid',
      payment_method text,
      payer_note text,
      reported_at integer,
      reported_by_user_id text,
      reported_by_name text,
      confirmed_at integer,
      confirmed_by_user_id text,
      confirmed_by_name text,
      admin_note text,
      updated_at integer NOT NULL DEFAULT (strftime('%s', 'now'))
    )`,
  },
  {
    name: "user_active_teams",
    ddl: `CREATE TABLE IF NOT EXISTS user_active_teams (
      user_id text PRIMARY KEY NOT NULL,
      team_id text NOT NULL,
      source text NOT NULL DEFAULT 'liff',
      updated_at integer NOT NULL
    )`,
  },
];

const REQUIRED_INDEXES: Array<{ name: string; ddl: string }> = [
  { name: "idx_gallery_albums_team_date", ddl: "CREATE INDEX IF NOT EXISTS idx_gallery_albums_team_date ON gallery_albums (team_id, album_date)" },
  { name: "idx_gallery_albums_team_match", ddl: "CREATE INDEX IF NOT EXISTS idx_gallery_albums_team_match ON gallery_albums (team_id, match_id)" },
  { name: "idx_gallery_photos_album_sort", ddl: "CREATE INDEX IF NOT EXISTS idx_gallery_photos_album_sort ON gallery_photos (album_id, sort_order, created_at)" },
  { name: "idx_gallery_photos_team_exp", ddl: "CREATE INDEX IF NOT EXISTS idx_gallery_photos_team_exp ON gallery_photos (team_id, original_expires_at)" },
  { name: "idx_team_rules_org_id", ddl: "CREATE INDEX IF NOT EXISTS idx_team_rules_org_id ON team_rules (organization_id)" },
  { name: "idx_team_rules_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_team_rules_team_id ON team_rules (team_id)" },
  { name: "idx_team_links_org_id", ddl: "CREATE INDEX IF NOT EXISTS idx_team_links_org_id ON team_links (organization_id)" },
  { name: "idx_team_links_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_team_links_team_id ON team_links (team_id)" },
  { name: "idx_related_teams_org_id", ddl: "CREATE INDEX IF NOT EXISTS idx_related_teams_org_id ON related_teams (organization_id)" },
  { name: "idx_related_teams_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_related_teams_team_id ON related_teams (team_id)" },
  { name: "idx_lineup_templates_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_lineup_templates_team_id ON lineup_templates (team_id)" },
  { name: "idx_match_live_reports_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_match_live_reports_team_id ON match_live_reports (team_id)" },
  { name: "idx_match_live_reports_match_id", ddl: "CREATE INDEX IF NOT EXISTS idx_match_live_reports_match_id ON match_live_reports (match_id)" },
  { name: "idx_carpool_live_event_dir", ddl: "CREATE INDEX IF NOT EXISTS idx_carpool_live_event_dir ON carpool_live_locations (event_id, direction)" },
  { name: "idx_carpool_live_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_carpool_live_team_id ON carpool_live_locations (team_id)" },
  { name: "idx_player_cond_periods_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_player_cond_periods_team_id ON player_condition_periods (team_id)" },
  { name: "idx_player_cond_periods_player_id", ddl: "CREATE INDEX IF NOT EXISTS idx_player_cond_periods_player_id ON player_condition_periods (player_id)" },
  { name: "team_role_idx", ddl: "CREATE UNIQUE INDEX IF NOT EXISTS team_role_idx ON team_role_settings (team_id, role)" },
  { name: "idx_team_equipments_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_team_equipments_team_id ON team_equipments (team_id)" },
  { name: "idx_event_equipments_event_id", ddl: "CREATE INDEX IF NOT EXISTS idx_event_equipments_event_id ON event_equipments (event_id)" },
  { name: "idx_event_equipments_eq_id", ddl: "CREATE INDEX IF NOT EXISTS idx_event_equipments_eq_id ON event_equipments (equipment_id)" },
  { name: "idx_event_equipments_cp_id", ddl: "CREATE INDEX IF NOT EXISTS idx_event_equipments_cp_id ON event_equipments (carpool_id)" },
  { name: "idx_venues_org_id", ddl: "CREATE INDEX IF NOT EXISTS idx_venues_org_id ON venues (organization_id)" },
  { name: "idx_venues_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_venues_team_id ON venues (team_id)" },
  { name: "idx_tournaments_org_id", ddl: "CREATE INDEX IF NOT EXISTS idx_tournaments_org_id ON tournaments (organization_id)" },
  { name: "idx_tournaments_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_tournaments_team_id ON tournaments (team_id)" },
  { name: "idx_teams_org_id", ddl: "CREATE INDEX IF NOT EXISTS idx_teams_org_id ON teams (organization_id)" },
  { name: "idx_teams_created_by", ddl: "CREATE INDEX IF NOT EXISTS idx_teams_created_by ON teams (created_by)" },
  { name: "idx_baseball_board_rooms_team_status", ddl: "CREATE INDEX IF NOT EXISTS idx_baseball_board_rooms_team_status ON baseball_board_rooms (team_id, status, updated_at)" },
  { name: "idx_baseball_board_rooms_team_code", ddl: "CREATE INDEX IF NOT EXISTS idx_baseball_board_rooms_team_code ON baseball_board_rooms (team_id, room_code)" },
  { name: "idx_special_events_team_status_date", ddl: "CREATE INDEX IF NOT EXISTS idx_special_events_team_status_date ON team_special_events (team_id, status, event_date)" },
  { name: "idx_special_event_resp_uniq", ddl: "CREATE UNIQUE INDEX IF NOT EXISTS idx_special_event_resp_uniq ON team_special_event_responses (special_event_id, household_key)" },
  { name: "idx_special_event_resp_team_ev", ddl: "CREATE INDEX IF NOT EXISTS idx_special_event_resp_team_ev ON team_special_event_responses (team_id, special_event_id)" },
  { name: "idx_umpire_profiles_team_member_uniq", ddl: "CREATE UNIQUE INDEX IF NOT EXISTS idx_umpire_profiles_team_member_uniq ON team_umpire_profiles (team_id, member_id)" },
  { name: "idx_umpire_profiles_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_umpire_profiles_team_id ON team_umpire_profiles (team_id)" },
  { name: "idx_match_umpire_plans_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_match_umpire_plans_team_id ON match_umpire_plans (team_id)" },
  { name: "idx_umpire_dispatches_team_date_status", ddl: "CREATE INDEX IF NOT EXISTS idx_umpire_dispatches_team_date_status ON umpire_dispatch_records (team_id, dispatch_date, status)" },
  { name: "idx_team_notices_team_pinned_created", ddl: "CREATE INDEX IF NOT EXISTS idx_team_notices_team_pinned_created ON team_notices (team_id, is_pinned, created_at)" },
  { name: "idx_team_notice_reads_uniq", ddl: "CREATE UNIQUE INDEX IF NOT EXISTS idx_team_notice_reads_uniq ON team_notice_reads (notice_id, member_id)" },
  { name: "idx_team_notice_reads_team_notice", ddl: "CREATE INDEX IF NOT EXISTS idx_team_notice_reads_team_notice ON team_notice_reads (team_id, notice_id)" },
  { name: "idx_team_fee_events_team_status_due", ddl: "CREATE INDEX IF NOT EXISTS idx_team_fee_events_team_status_due ON team_fee_events (team_id, status, due_date)" },
  { name: "idx_team_fee_records_uniq", ddl: "CREATE UNIQUE INDEX IF NOT EXISTS idx_team_fee_records_uniq ON team_fee_records (fee_event_id, target_type, target_id)" },
  { name: "idx_team_fee_records_team_event", ddl: "CREATE INDEX IF NOT EXISTS idx_team_fee_records_team_event ON team_fee_records (team_id, fee_event_id)" },
  { name: "idx_team_fee_records_team_target", ddl: "CREATE INDEX IF NOT EXISTS idx_team_fee_records_team_target ON team_fee_records (team_id, target_type, target_id)" },
  { name: "idx_session_user_id", ddl: "CREATE INDEX IF NOT EXISTS idx_session_user_id ON session (user_id)" },
  { name: "idx_account_user_id", ddl: "CREATE INDEX IF NOT EXISTS idx_account_user_id ON account (user_id)" },
  { name: "idx_account_account_id", ddl: "CREATE INDEX IF NOT EXISTS idx_account_account_id ON account (account_id)" },
  { name: "idx_verification_identifier", ddl: "CREATE INDEX IF NOT EXISTS idx_verification_identifier ON verification (identifier)" },
  { name: "idx_players_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_players_team_id ON players (team_id)" },
  { name: "idx_players_user_id", ddl: "CREATE INDEX IF NOT EXISTS idx_players_user_id ON players (user_id)" },
  { name: "idx_team_members_team_id", ddl: "CREATE INDEX IF NOT EXISTS idx_team_members_team_id ON team_members (team_id)" },
  { name: "idx_team_members_user_id", ddl: "CREATE INDEX IF NOT EXISTS idx_team_members_user_id ON team_members (user_id)" },
  { name: "idx_team_members_org_key", ddl: "CREATE INDEX IF NOT EXISTS idx_team_members_org_key ON team_members (org_member_key)" },
  { name: "idx_org_members_org_id", ddl: "CREATE INDEX IF NOT EXISTS idx_org_members_org_id ON organization_members (organization_id)" },
  { name: "idx_org_members_user_id", ddl: "CREATE INDEX IF NOT EXISTS idx_org_members_user_id ON organization_members (user_id)" },
  { name: "idx_attendances_user_id", ddl: "CREATE INDEX IF NOT EXISTS idx_attendances_user_id ON attendances (user_id)" },
  { name: "idx_events_team_start_at", ddl: "CREATE INDEX IF NOT EXISTS idx_events_team_start_at ON events (team_id, start_at)" },
  { name: "idx_matches_team_norm_date", ddl: "CREATE INDEX IF NOT EXISTS idx_matches_team_norm_date ON matches (team_id, replace(date, '/', '-') DESC, created_at DESC)" },
];

export async function ensureAllSchemasOnce(d1?: D1Database | null): Promise<void> {
  if (!d1 || isAllSchemaVerified) return;
  if (schemaVerificationPromise) {
    await schemaVerificationPromise;
    return;
  }

  schemaVerificationPromise = (async () => {
    try {
      const tableNames = Object.keys(REQUIRED_COLUMNS);
      if (typeof d1.batch === "function") {
        const readStatements = [
          d1.prepare("SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index')"),
          ...tableNames.map((tbl) => d1.prepare(`PRAGMA table_info(${tbl})`)),
        ];

        const batchResults = await d1.batch(readStatements);
        const masterRows = (batchResults[0]?.results || []) as SqliteMasterRow[];
        const existingTables = new Set<string>();
        const existingIndexes = new Set<string>();

        for (const row of masterRows) {
          if (row.type === "table" && row.name) existingTables.add(row.name);
          if (row.type === "index" && row.name) existingIndexes.add(row.name);
        }

        const missingDdls: string[] = [];

        for (const tbl of REQUIRED_TABLES) {
          if (!existingTables.has(tbl.name)) {
            missingDdls.push(tbl.ddl);
          }
        }

        tableNames.forEach((tblName, idx) => {
          const cols = (batchResults[idx + 1]?.results || []) as PragmaColumnRow[];
          // テーブル自体が新規作成対象なら CREATE TABLE に全カラムが含まれている場合はスキップ、
          // 既存テーブルで不足しているカラムのみ ALTER TABLE を積む
          if (cols.length > 0 || existingTables.has(tblName)) {
            const colSet = new Set(cols.map((c) => c.name).filter(Boolean) as string[]);
            for (const reqCol of REQUIRED_COLUMNS[tblName]) {
              if (!colSet.has(reqCol.name)) {
                missingDdls.push(reqCol.ddl);
              }
            }
          }
        });

        for (const idxDef of REQUIRED_INDEXES) {
          if (!existingIndexes.has(idxDef.name)) {
            missingDdls.push(idxDef.ddl);
          }
        }

        // 本番稼働中は missingDdls.length === 0 のため書き込みクエリは一切発行されない
        for (const ddl of missingDdls) {
          try {
            await d1.prepare(ddl).run().catch(() => {});
          } catch {}
        }

        // 既存保存データの一括修復は D1 上で完了マーカー未作成の初回1回のみ実行（コールドIsolate起動ごとの全件LIKE走査・CPUスパイクを完全防止）
        const FORCE_OUT_REPAIR_SENTINEL_TABLE = "_repair_force_out_v1_done";
        if (!existingTables.has(FORCE_OUT_REPAIR_SENTINEL_TABLE)) {
          const repairedCleanly = await repairLegacyForceOutScorebookData(d1);
          if (repairedCleanly) {
            try {
              await d1
                .prepare(
                  `CREATE TABLE IF NOT EXISTS ${FORCE_OUT_REPAIR_SENTINEL_TABLE} (done integer PRIMARY KEY)`
                )
                .run()
                .catch(() => {});
            } catch {}
          }
        }

        const TENANT_SCOPE_SENTINEL_TABLE = "_repair_venue_tournament_tenant_v1_done";
        if (!existingTables.has(TENANT_SCOPE_SENTINEL_TABLE)) {
          const backfilledCleanly = await backfillLegacyVenueTournamentTenants(d1);
          if (backfilledCleanly) {
            try {
              await d1
                .prepare(
                  `CREATE TABLE IF NOT EXISTS ${TENANT_SCOPE_SENTINEL_TABLE} (done integer PRIMARY KEY)`
                )
                .run()
                .catch(() => {});
            } catch {}
          }
        }
      }
      isAllSchemaVerified = true;
    } catch {
      // 万が一 batch 読取が一時エラーになった場合も現在のリクエストはブロックせず、次回リクエストで再検証可能にする
    } finally {
      schemaVerificationPromise = null;
    }
  })();

  await schemaVerificationPromise;
}

async function backfillLegacyVenueTournamentTenants(d1: D1Database): Promise<boolean> {
  try {
    const [teamsRes, venuesRes, tournamentsRes, matchesRes, eventsRes] =
      await d1.batch([
        d1.prepare("SELECT id, organization_id FROM teams"),
        d1.prepare(
          "SELECT id, name, short_name, category, address, map_url, surface_type, dimensions, parking_info, spike_rule, notes FROM venues WHERE team_id IS NULL AND organization_id IS NULL"
        ),
        d1.prepare(
          "SELECT id, name, category, season, organizer, bracket_url, time_limit, cold_game_rule, tiebreaker_rule, start_date, end_date FROM tournaments WHERE team_id IS NULL AND organization_id IS NULL"
        ),
        d1.prepare(
          "SELECT id, team_id, venue_id, tournament_id FROM matches WHERE venue_id IS NOT NULL OR tournament_id IS NOT NULL"
        ),
        d1.prepare(
          "SELECT team_id, location, pm_location FROM events WHERE location IS NOT NULL OR pm_location IS NOT NULL"
        ),
      ]);

    const teamRows = (teamsRes?.results || []) as Array<{
      id: string;
      organization_id: string | null;
    }>;
    const realTeams = teamRows.filter((t) => t.id && t.id !== "demo-team");
    const teamOrgMap = new Map<string, string | null>();
    const distinctOrgs = new Set<string>();
    for (const t of realTeams) {
      teamOrgMap.set(t.id, t.organization_id || null);
      if (t.organization_id) distinctOrgs.add(t.organization_id);
    }

    const singleFallbackTeam =
      distinctOrgs.size === 1
        ? realTeams.find((t) => t.organization_id && distinctOrgs.has(t.organization_id)) || null
        : realTeams.length === 1
        ? realTeams[0]
        : null;

    const matchRows = (matchesRes?.results || []) as Array<{
      id: string;
      team_id: string;
      venue_id: string | null;
      tournament_id: string | null;
    }>;
    const eventRows = (eventsRes?.results || []) as Array<{
      team_id: string;
      location: string | null;
      pm_location: string | null;
    }>;

    const writeStmts: D1PreparedStatement[] = [];

    // 1. Venues backfill
    const orphanVenues = (venuesRes?.results || []) as Array<{
      id: string;
      name: string;
      short_name: string | null;
      category: string | null;
      address: string | null;
      map_url: string | null;
      surface_type: string | null;
      dimensions: string | null;
      parking_info: string | null;
      spike_rule: string | null;
      notes: string | null;
    }>;

    for (const v of orphanVenues) {
      const refMatches = matchRows.filter((m) => m.venue_id === v.id && m.team_id);
      if (refMatches.length > 0) {
        const groupedByTenant = new Map<
          string,
          { teamId: string; orgId: string | null; matchIds: string[] }
        >();
        for (const m of refMatches) {
          const orgId = teamOrgMap.get(m.team_id) || null;
          const key = orgId ? `org:${orgId}` : `team:${m.team_id}`;
          const existing = groupedByTenant.get(key);
          if (existing) {
            existing.matchIds.push(m.id);
          } else {
            groupedByTenant.set(key, {
              teamId: m.team_id,
              orgId,
              matchIds: [m.id],
            });
          }
        }
        const entries = Array.from(groupedByTenant.values());
        const primary = entries[0];
        if (primary) {
          writeStmts.push(
            d1
              .prepare(
                "UPDATE venues SET team_id = ?, organization_id = ? WHERE id = ?"
              )
              .bind(primary.teamId, primary.orgId, v.id)
          );
        }
        for (let idx = 1; idx < entries.length; idx++) {
          const extra = entries[idx];
          const clonedId = crypto.randomUUID();
          writeStmts.push(
            d1
              .prepare(
                `INSERT INTO venues (id, organization_id, team_id, name, short_name, category, address, map_url, surface_type, dimensions, parking_info, spike_rule, notes)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                clonedId,
                extra.orgId,
                extra.teamId,
                v.name,
                v.short_name,
                v.category,
                v.address,
                v.map_url,
                v.surface_type,
                v.dimensions,
                v.parking_info,
                v.spike_rule,
                v.notes
              )
          );
          for (const mid of extra.matchIds) {
            writeStmts.push(
              d1
                .prepare("UPDATE matches SET venue_id = ? WHERE id = ?")
                .bind(clonedId, mid)
            );
          }
        }
        continue;
      }

      const vName = (v.name || "").trim();
      const vShort = (v.short_name || "").trim();
      const matchedEvent = eventRows.find((ev) => {
        const loc = (ev.location || "").trim();
        const pmLoc = (ev.pm_location || "").trim();
        return (
          (vName && (loc === vName || pmLoc === vName)) ||
          (vShort && (loc === vShort || pmLoc === vShort))
        );
      });
      if (matchedEvent && matchedEvent.team_id) {
        const orgId = teamOrgMap.get(matchedEvent.team_id) || null;
        writeStmts.push(
          d1
            .prepare(
              "UPDATE venues SET team_id = ?, organization_id = ? WHERE id = ?"
            )
            .bind(matchedEvent.team_id, orgId, v.id)
        );
        continue;
      }

      if (singleFallbackTeam) {
        writeStmts.push(
          d1
            .prepare(
              "UPDATE venues SET team_id = ?, organization_id = ? WHERE id = ?"
            )
            .bind(
              singleFallbackTeam.id,
              singleFallbackTeam.organization_id || null,
              v.id
            )
        );
      }
    }

    // 2. Tournaments backfill
    const orphanTournaments = (tournamentsRes?.results || []) as Array<{
      id: string;
      name: string;
      category: string;
      season: string;
      organizer: string | null;
      bracket_url: string | null;
      time_limit: string | null;
      cold_game_rule: string | null;
      tiebreaker_rule: string | null;
      start_date: string | null;
      end_date: string | null;
    }>;

    for (const trn of orphanTournaments) {
      const refMatches = matchRows.filter(
        (m) => m.tournament_id === trn.id && m.team_id
      );
      if (refMatches.length > 0) {
        const groupedByTenant = new Map<
          string,
          { teamId: string; orgId: string | null; matchIds: string[] }
        >();
        for (const m of refMatches) {
          const orgId = teamOrgMap.get(m.team_id) || null;
          const key = orgId ? `org:${orgId}` : `team:${m.team_id}`;
          const existing = groupedByTenant.get(key);
          if (existing) {
            existing.matchIds.push(m.id);
          } else {
            groupedByTenant.set(key, {
              teamId: m.team_id,
              orgId,
              matchIds: [m.id],
            });
          }
        }
        const entries = Array.from(groupedByTenant.values());
        const primary = entries[0];
        if (primary) {
          writeStmts.push(
            d1
              .prepare(
                "UPDATE tournaments SET team_id = ?, organization_id = ? WHERE id = ?"
              )
              .bind(primary.teamId, primary.orgId, trn.id)
          );
        }
        for (let idx = 1; idx < entries.length; idx++) {
          const extra = entries[idx];
          const clonedId = `trn_${crypto.randomUUID().replace(/-/g, "")}`;
          writeStmts.push(
            d1
              .prepare(
                `INSERT INTO tournaments (id, organization_id, team_id, name, category, season, organizer, bracket_url, time_limit, cold_game_rule, tiebreaker_rule, start_date, end_date)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                clonedId,
                extra.orgId,
                extra.teamId,
                trn.name,
                trn.category,
                trn.season,
                trn.organizer,
                trn.bracket_url,
                trn.time_limit,
                trn.cold_game_rule,
                trn.tiebreaker_rule,
                trn.start_date,
                trn.end_date
              )
          );
          for (const mid of extra.matchIds) {
            writeStmts.push(
              d1
                .prepare("UPDATE matches SET tournament_id = ? WHERE id = ?")
                .bind(clonedId, mid)
            );
          }
        }
        continue;
      }

      if (singleFallbackTeam) {
        writeStmts.push(
          d1
            .prepare(
              "UPDATE tournaments SET team_id = ?, organization_id = ? WHERE id = ?"
            )
            .bind(
              singleFallbackTeam.id,
              singleFallbackTeam.organization_id || null,
              trn.id
            )
        );
      }
    }

    for (let i = 0; i < writeStmts.length; i += 50) {
      const chunk = writeStmts.slice(i, i + 50);
      if (chunk.length > 0) {
        await d1.batch(chunk);
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function repairLegacyForceOutScorebookData(d1: D1Database): Promise<boolean> {
  try {
    const [snapQueryRes, standaloneLogRes] = await d1.batch([
      d1.prepare(
        `SELECT match_id, top_at_bats_json, bottom_at_bats_json
         FROM match_scorebook_snapshots
         WHERE top_at_bats_json LIKE '%"fc"%'
            OR bottom_at_bats_json LIKE '%"fc"%'
            OR top_at_bats_json LIKE '%infield_fly%'
            OR bottom_at_bats_json LIKE '%infield_fly%'
            OR top_at_bats_json LIKE '%インフィールド%'
            OR bottom_at_bats_json LIKE '%インフィールド%'
            OR top_at_bats_json LIKE '%"IF"%'
            OR bottom_at_bats_json LIKE '%"IF"%'
            OR top_at_bats_json LIKE '%K-E2%'
            OR bottom_at_bats_json LIKE '%K-E2%'`
      ),
      d1.prepare(
        `SELECT id, match_id, at_bat_id, description
         FROM play_logs
         WHERE ((description LIKE '%野選%' OR description LIKE '%FC%')
                AND description LIKE '%アウト%')
            OR description LIKE '%(K-E2)%'
            OR (description LIKE '%インフィールド%'
                AND (description LIKE '%中インフィールド%'
                  OR description LIKE '%左インフィールド%'
                  OR description LIKE '%右インフィールド%'
                  OR description LIKE '%センターインフィールド%'
                  OR description LIKE '%レフトインフィールド%'
                  OR description LIKE '%ライトインフィールド%'
                  OR description LIKE '%8IF%'
                  OR description LIKE '%7IF%'
                  OR description LIKE '%9IF%'
                  OR description LIKE '%(8)%'
                  OR description LIKE '%(7)%'
                  OR description LIKE '%(9)%'))`
      ),
    ]);

    const snapRows = (snapQueryRes?.results || []) as SnapshotRepairRow[];
    const standaloneLogRows = (standaloneLogRes?.results || []) as DbPlayLogRepairRow[];

    const writeStatements: D1PreparedStatement[] = [];
    const updatedPlayLogIds = new Set<string>();
    const updatedAtBatIds = new Set<string>();

    const normalizeSideArray = (
      rawJson: string | null
    ): { parsed: ScorebookV2AtBat[] | null; changed: boolean } => {
      if (!rawJson) return { parsed: null, changed: false };
      try {
        const arr = JSON.parse(rawJson) as ScorebookV2AtBat[];
        if (!Array.isArray(arr)) return { parsed: null, changed: false };
        let changed = false;
        const nextArr = arr.map((item) => {
          const norm = normalizeLegacyForceOutAtBat(item);
          if (
            norm.resultCode !== item.resultCode ||
            norm.battedDirection !== item.battedDirection ||
            norm.resultLabel !== item.resultLabel
          ) {
            changed = true;
          }
          return norm;
        });
        return { parsed: nextArr, changed };
      } catch {
        return { parsed: null, changed: false };
      }
    };

    for (const row of snapRows) {
      const topNorm = normalizeSideArray(row.top_at_bats_json);
      const botNorm = normalizeSideArray(row.bottom_at_bats_json);
      if (!topNorm.changed && !botNorm.changed) {
        continue;
      }

      const nextTopJson =
        topNorm.changed && topNorm.parsed
          ? JSON.stringify(topNorm.parsed)
          : row.top_at_bats_json;
      const nextBotJson =
        botNorm.changed && botNorm.parsed
          ? JSON.stringify(botNorm.parsed)
          : row.bottom_at_bats_json;

      writeStatements.push(
        d1
          .prepare(
            `UPDATE match_scorebook_snapshots
             SET top_at_bats_json = ?, bottom_at_bats_json = ?
             WHERE match_id = ?`
          )
          .bind(nextTopJson, nextBotJson, row.match_id)
      );

      const [abRes, plRes] = await d1.batch([
        d1
          .prepare(
            `SELECT id, inning, is_top, result
             FROM at_bats
             WHERE match_id = ?
             ORDER BY inning ASC, created_at ASC`
          )
          .bind(row.match_id),
        d1
          .prepare(
            `SELECT id, match_id, at_bat_id, description
             FROM play_logs
             WHERE match_id = ?`
          )
          .bind(row.match_id),
      ]);

      const dbAtBats = (abRes?.results || []) as DbAtBatRepairRow[];
      const dbPlayLogs = (plRes?.results || []) as DbPlayLogRepairRow[];

      const topQueue = new Map<number, ScorebookV2AtBat[]>();
      for (const sAb of topNorm.parsed || []) {
        const q = topQueue.get(sAb.inning) || [];
        q.push(sAb);
        topQueue.set(sAb.inning, q);
      }
      const botQueue = new Map<number, ScorebookV2AtBat[]>();
      for (const sAb of botNorm.parsed || []) {
        const q = botQueue.get(sAb.inning) || [];
        q.push(sAb);
        botQueue.set(sAb.inning, q);
      }

      const topOffsets = new Map<number, number>();
      const botOffsets = new Map<number, number>();
      const snapByDbAtBatId = new Map<string, ScorebookV2AtBat>();

      for (const dbAb of dbAtBats) {
        const isTop = Boolean(dbAb.is_top);
        if (isTop) {
          const idx = topOffsets.get(dbAb.inning) || 0;
          topOffsets.set(dbAb.inning, idx + 1);
          const sAb = topQueue.get(dbAb.inning)?.[idx];
          if (sAb) snapByDbAtBatId.set(dbAb.id, sAb);
        } else {
          const idx = botOffsets.get(dbAb.inning) || 0;
          botOffsets.set(dbAb.inning, idx + 1);
          const sAb = botQueue.get(dbAb.inning)?.[idx];
          if (sAb) snapByDbAtBatId.set(dbAb.id, sAb);
        }

        const matchedSnap = snapByDbAtBatId.get(dbAb.id);
        if (
          matchedSnap &&
          ((dbAb.result === "fc" && matchedSnap.resultCode !== "fc") ||
            (dbAb.result === "flyout" &&
              matchedSnap.resultCode === "infield_fly"))
        ) {
          updatedAtBatIds.add(dbAb.id);
          writeStatements.push(
            d1
              .prepare(`UPDATE at_bats SET result = ? WHERE id = ?`)
              .bind(matchedSnap.resultCode, dbAb.id)
          );
        }
      }

      for (const pl of dbPlayLogs) {
        const matchedSnap = pl.at_bat_id
          ? snapByDbAtBatId.get(pl.at_bat_id)
          : undefined;
        const nextDesc = repairPlayLogForceOutDescription(
          pl.description,
          matchedSnap
        );
        if (nextDesc !== pl.description) {
          updatedPlayLogIds.add(pl.id);
          writeStatements.push(
            d1
              .prepare(`UPDATE play_logs SET description = ? WHERE id = ?`)
              .bind(nextDesc, pl.id)
          );
        }
      }
    }

    for (const pl of standaloneLogRows) {
      if (updatedPlayLogIds.has(pl.id)) continue;
      const nextDesc = repairPlayLogForceOutDescription(pl.description);
      if (nextDesc !== pl.description) {
        updatedPlayLogIds.add(pl.id);
        writeStatements.push(
          d1
            .prepare(`UPDATE play_logs SET description = ? WHERE id = ?`)
            .bind(nextDesc, pl.id)
        );
        if (pl.at_bat_id && !updatedAtBatIds.has(pl.at_bat_id)) {
          updatedAtBatIds.add(pl.at_bat_id);
          if (nextDesc.includes("インフィールド")) {
            writeStatements.push(
              d1
                .prepare(
                  `UPDATE at_bats SET result = 'infield_fly' WHERE id = ? AND result = 'flyout'`
                )
                .bind(pl.at_bat_id)
            );
          } else {
            writeStatements.push(
              d1
                .prepare(
                  `UPDATE at_bats SET result = 'groundout' WHERE id = ? AND result = 'fc'`
                )
                .bind(pl.at_bat_id)
            );
          }
        }
      }
    }

    for (let i = 0; i < writeStatements.length; i += 50) {
      const chunk = writeStatements.slice(i, i + 50);
      if (chunk.length > 0) {
        await d1.batch(chunk);
      }
    }
    return true;
  } catch {
    // 修復処理中に例外が発生しても通常リクエストは一切阻害しない
    return false;
  }
}

export async function ensureEventColumns(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureRulesTable(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureLinksTable(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureMemberOrderColumn(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureStatusConfigColumn(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureMemberSubLabelsColumn(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureMatchLineupColumns(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensurePlayerProfileColumns(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureVenuesColumns(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureLiveReportsTable(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureScheduleDefaultTimesColumn(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensurePlayerConditionPeriodsTable(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

export async function ensureHubTickerColumn(d1?: D1Database | null): Promise<void> {
  await ensureAllSchemasOnce(d1);
}

