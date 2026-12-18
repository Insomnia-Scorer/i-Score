-- 車両ごとの自由入力（手入力）積載道具JSON
ALTER TABLE event_carpools ADD COLUMN custom_equipments_json TEXT;
