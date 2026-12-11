-- Enable foreign key constraints
PRAGMA foreign_keys = ON;

-- 1. Coins Table (Caches CoinGecko /coins/markets data)
CREATE TABLE IF NOT EXISTS coins (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  name TEXT NOT NULL,
  image TEXT,
  current_price REAL,
  market_cap REAL,
  market_cap_rank INTEGER,
  total_volume REAL,
  price_change_pct_24h REAL,
  circulating_supply REAL,
  total_supply REAL,
  max_supply REAL,
  sparkline_7d TEXT,
  updated_at INTEGER
);

-- 2. Watchlist Table (Tracks user's saved coins)
CREATE TABLE IF NOT EXISTS watchlist (
  coin_id TEXT PRIMARY KEY,
  added_at INTEGER NOT NULL,
  FOREIGN KEY (coin_id) REFERENCES coins(id) ON DELETE CASCADE
);

-- 3. Global Stats Table (Single-row cache for /global data)
CREATE TABLE IF NOT EXISTS global_stats (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  total_market_cap_usd REAL,
  total_volume_24h_usd REAL,
  btc_dominance REAL,
  eth_dominance REAL,
  active_cryptocurrencies INTEGER,
  market_cap_change_24h REAL,
  updated_at INTEGER
);

-- =========================================================================
-- SEED MOCK DATA (Top 5 Cryptocurrencies + Global Stats + Sample Watchlist)
-- =========================================================================

INSERT OR REPLACE INTO coins (
  id, symbol, name, image, current_price, market_cap, market_cap_rank,
  total_volume, price_change_pct_24h, circulating_supply, total_supply, max_supply,
  sparkline_7d, updated_at
) VALUES
(
  'bitcoin', 'btc', 'Bitcoin',
  'https://assets.coingecko.com/coins/images/1/large/bitcoin.png',
  92450.00, 1825000000000, 1, 45200000000, 3.45,
  19780000, 21000000, 21000000,
  '[89200, 90100, 89800, 91200, 91900, 92100, 92450]',
  strftime('%s', 'now') * 1000
),
(
  'ethereum', 'eth', 'Ethereum',
  'https://assets.coingecko.com/coins/images/279/large/ethereum.png',
  3320.50, 400100000000, 2, 22100000000, 1.82,
  120400000, 120400000, NULL,
  '[3210, 3240, 3200, 3280, 3310, 3295, 3320.5]',
  strftime('%s', 'now') * 1000
),
(
  'tether', 'usdt', 'Tether',
  'https://assets.coingecko.com/coins/images/325/large/Tether.png',
  1.00, 138000000000, 3, 68500000000, 0.02,
  138000000000, 141000000000, NULL,
  '[1.00, 0.999, 1.001, 1.00, 1.00, 0.999, 1.00]',
  strftime('%s', 'now') * 1000
),
(
  'solana', 'sol', 'Solana',
  'https://assets.coingecko.com/coins/images/4128/large/solana.png',
  215.80, 102400000000, 4, 6800000000, -2.14,
  474500000, 588000000, NULL,
  '[222.0, 220.5, 219.0, 214.2, 216.8, 217.1, 215.8]',
  strftime('%s', 'now') * 1000
),
(
  'binancecoin', 'bnb', 'BNB',
  'https://assets.coingecko.com/coins/images/825/large/bnb-icon2_2x.png',
  645.20, 93800000000, 5, 1950000000, 0.95,
  145400000, 145400000, 200000000,
  '[635.0, 638.2, 640.0, 641.5, 644.0, 643.8, 645.2]',
  strftime('%s', 'now') * 1000
);

-- Seed Global Market Stats
INSERT OR REPLACE INTO global_stats (
  id, total_market_cap_usd, total_volume_24h_usd, btc_dominance, eth_dominance,
  active_cryptocurrencies, market_cap_change_24h, updated_at
) VALUES (
  1, 3150000000000, 165000000000, 57.93, 12.70, 14850, 2.34,
  strftime('%s', 'now') * 1000
);

-- Pre-populate Watchlist with Bitcoin and Solana for immediate testing
INSERT OR REPLACE INTO watchlist (coin_id, added_at) VALUES
('bitcoin', strftime('%s', 'now') * 1000),
('solana', (strftime('%s', 'now') - 3600) * 1000);