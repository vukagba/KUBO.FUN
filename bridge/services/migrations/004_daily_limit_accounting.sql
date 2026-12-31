-- Step 18 proposal: atomic UTC-day aggregate caps. Review only; NOT applied.
CREATE TABLE IF NOT EXISTS bridge_daily_limit_reservations (
  fingerprint TEXT PRIMARY KEY,
  route TEXT NOT NULL,
  window_start DATE NOT NULL,
  amount NUMERIC(78,0) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bridge_daily_limit_totals (
  route TEXT NOT NULL,
  window_start DATE NOT NULL,
  amount NUMERIC(78,0) NOT NULL CHECK (amount >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (route, window_start)
);

CREATE INDEX IF NOT EXISTS bridge_daily_limit_window_idx
  ON bridge_daily_limit_totals (window_start);
