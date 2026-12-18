-- イベント配車の出発地・経由地・復路解散場所・ルートメモ設定JSON
ALTER TABLE event_carpool_settings ADD COLUMN route_config_json TEXT;
