ALTER TABLE `team_special_events` ADD COLUMN `payment_config_json` text;
ALTER TABLE `team_special_event_responses` ADD COLUMN `payment_status` text NOT NULL DEFAULT 'unpaid';
ALTER TABLE `team_special_event_responses` ADD COLUMN `payment_method` text;
ALTER TABLE `team_special_event_responses` ADD COLUMN `payer_note` text;
ALTER TABLE `team_special_event_responses` ADD COLUMN `payment_reported_at` integer;
ALTER TABLE `team_special_event_responses` ADD COLUMN `payment_reported_by_name` text;
ALTER TABLE `team_special_event_responses` ADD COLUMN `payment_confirmed_at` integer;
ALTER TABLE `team_special_event_responses` ADD COLUMN `payment_confirmed_by_name` text;
