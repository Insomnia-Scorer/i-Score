-- 集金・会費台帳イベントのPayPay受取先設定（表示名・PayPay ID・送金リンク・QR画像URL）
ALTER TABLE team_fee_events ADD COLUMN paypay_config_json TEXT;
