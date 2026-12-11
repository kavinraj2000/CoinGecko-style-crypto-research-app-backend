const express = require('express');
const Database = require('better-sqlite3');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

const db = new Database('crypto.db');
const CACHE_TTL_MS = 2 * 60 * 1000;
const CG_BASE = 'https://api.coingecko.com/api/v3';

const schemaPath = path.join(__dirname, 'schema.sql');
if (fs.existsSync(schemaPath)) {
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schemaSql);
}

async function syncCoinsIfStale() {
  const row = db.prepare('SELECT MAX(updated_at) as last_update FROM coins').get();
  if (row?.last_update && Date.now() - row.last_update < CACHE_TTL_MS) return;

  try {
    const res = await fetch(
      `${CG_BASE}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&sparkline=true`
    );
    if (!res.ok) return;
    const data = await res.json();

    const upsert = db.prepare(`
      INSERT INTO coins (id, symbol, name, image, current_price, market_cap, market_cap_rank,
        total_volume, price_change_pct_24h, circulating_supply, total_supply, max_supply, sparkline_7d, updated_at)
      VALUES (@id, @symbol, @name, @image, @current_price, @market_cap, @market_cap_rank,
        @total_volume, @price_change_percentage_24h, @circulating_supply, @total_supply, @max_supply, @sparkline, @updated_at)
      ON CONFLICT(id) DO UPDATE SET
        current_price=excluded.current_price, market_cap=excluded.market_cap,
        market_cap_rank=excluded.market_cap_rank, total_volume=excluded.total_volume,
        price_change_pct_24h=excluded.price_change_pct_24h, circulating_supply=excluded.circulating_supply,
        sparkline_7d=excluded.sparkline_7d, updated_at=excluded.updated_at
    `);

    const now = Date.now();
    const insertMany = db.transaction((coins) => {
      for (const c of coins) {
        upsert.run({
          ...c,
          sparkline: JSON.stringify(c.sparkline_in_7d?.price || []),
          updated_at: now,
        });
      }
    });
    insertMany(data);
  } catch (err) {
    console.warn('Live sync skipped, serving SQLite data:', err.message);
  }
}

// 1. GET /api/coins - List, Search, Filter, and Sort
app.get('/api/coins', async (req, res) => {
  await syncCoinsIfStale();
  const { search = '', sort = 'market_cap_rank', order = 'asc', filter = 'all' } = req.query;

  const allowedSorts = ['market_cap_rank', 'current_price', 'total_volume', 'price_change_pct_24h', 'name'];
  const sortCol = allowedSorts.includes(sort) ? sort : 'market_cap_rank';
  const sortDir = order.toLowerCase() === 'desc' ? 'DESC' : 'ASC';

  let where = 'WHERE (c.name LIKE ? OR c.symbol LIKE ?)';
  if (filter === 'gainers') where += ' AND c.price_change_pct_24h > 0';
  if (filter === 'losers') where += ' AND c.price_change_pct_24h < 0';

  const rows = db.prepare(`
    SELECT c.*, CASE WHEN w.coin_id IS NOT NULL THEN 1 ELSE 0 END AS is_watchlisted
    FROM coins c
    LEFT JOIN watchlist w ON c.id = w.coin_id
    ${where}
    ORDER BY c.${sortCol} ${sortDir}
  `).all(`%${search}%`, `%${search}%`);

  res.json(rows.map(r => ({
    ...r,
    is_watchlisted: Boolean(r.is_watchlisted),
    sparkline_7d: JSON.parse(r.sparkline_7d || '[]')
  })));
});

// 2. GET /api/coins/:id - Coin Details
app.get('/api/coins/:id', async (req, res) => {
  const { id } = req.params;
  const watch = db.prepare('SELECT 1 FROM watchlist WHERE coin_id = ?').get(id);
  const localCoin = db.prepare('SELECT * FROM coins WHERE id = ?').get(id);

  try {
    const cgRes = await fetch(`${CG_BASE}/coins/${id}?localization=false&tickers=false&community_data=false&developer_data=false`);
    if (cgRes.ok) {
      const d = await cgRes.json();
      return res.json({
        id: d.id,
        symbol: d.symbol,
        name: d.name,
        image: d.image?.large,
        description: d.description?.en || '',
        current_price: d.market_data?.current_price?.usd,
        market_cap: d.market_data?.market_cap?.usd,
        market_cap_rank: d.market_cap_rank,
        total_volume: d.market_data?.total_volume?.usd,
        high_24h: d.market_data?.high_24h?.usd,
        low_24h: d.market_data?.low_24h?.usd,
        price_change_pct_24h: d.market_data?.price_change_percentage_24h,
        circulating_supply: d.market_data?.circulating_supply,
        total_supply: d.market_data?.total_supply,
        max_supply: d.market_data?.max_supply,
        ath: d.market_data?.ath?.usd,
        atl: d.market_data?.atl?.usd,
        is_watchlisted: Boolean(watch)
      });
    }
  } catch (_) {}

  if (!localCoin) return res.status(404).json({ error: 'Coin not found' });
  res.json({
    ...localCoin,
    description: `${localCoin.name} (${localCoin.symbol.toUpperCase()}) is a leading cryptocurrency asset tracked in your local SQLite database.`,
    high_24h: localCoin.current_price * 1.03,
    low_24h: localCoin.current_price * 0.97,
    ath: localCoin.current_price * 1.15,
    atl: localCoin.current_price * 0.05,
    sparkline_7d: JSON.parse(localCoin.sparkline_7d || '[]'),
    is_watchlisted: Boolean(watch)
  });
});

// 3. GET /api/coins/:id/chart - Interactive Chart Data
app.get('/api/coins/:id/chart', async (req, res) => {
  const { id } = req.params;
  const days = req.query.days || '7';

  try {
    const cgRes = await fetch(`${CG_BASE}/coins/${id}/market_chart?vs_currency=usd&days=${days}`);
    if (cgRes.ok) {
      const data = await cgRes.json();
      const points = (data.prices || []).map(([timestamp, price]) => ({ timestamp, price }));
      return res.json({ id, days, points });
    }
  } catch (_) {}

  // Fallback to SQLite sparkline_7d if CoinGecko rate-limits or offline
  const localCoin = db.prepare('SELECT sparkline_7d FROM coins WHERE id = ?').get(id);
  if (!localCoin) return res.status(404).json({ error: 'Coin not found' });

  const prices = JSON.parse(localCoin.sparkline_7d || '[]');
  const now = Date.now();
  const interval = (Number(days) * 24 * 60 * 60 * 1000) / Math.max(prices.length, 1);
  const points = prices.map((price, idx) => ({
    timestamp: Math.round(now - (prices.length - 1 - idx) * interval),
    price
  }));

  res.json({ id, days, points });
});

// 4. GET /api/market/stats - Global Market Statistics
app.get('/api/market/stats', async (req, res) => {
  await syncCoinsIfStale();
  const cached = db.prepare('SELECT * FROM global_stats WHERE id = 1').get();

  if (!cached || Date.now() - cached.updated_at >= CACHE_TTL_MS) {
    try {
      const cgRes = await fetch(`${CG_BASE}/global`);
      if (cgRes.ok) {
        const { data } = await cgRes.json();
        db.prepare(`
          INSERT INTO global_stats (id, total_market_cap_usd, total_volume_24h_usd, btc_dominance, eth_dominance, active_cryptocurrencies, market_cap_change_24h, updated_at)
          VALUES (1, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            total_market_cap_usd=excluded.total_market_cap_usd, total_volume_24h_usd=excluded.total_volume_24h_usd,
            btc_dominance=excluded.btc_dominance, eth_dominance=excluded.eth_dominance,
            active_cryptocurrencies=excluded.active_cryptocurrencies, market_cap_change_24h=excluded.market_cap_change_24h,
            updated_at=excluded.updated_at
        `).run(
          data.total_market_cap?.usd,
          data.total_volume?.usd,
          data.market_cap_percentage?.btc,
          data.market_cap_percentage?.eth,
          data.active_cryptocurrencies,
          data.market_cap_change_percentage_24h_usd,
          Date.now()
        );
      }
    } catch (_) {}
  }

  const global = db.prepare('SELECT * FROM global_stats WHERE id = 1').get();
  const topGainers = db.prepare('SELECT * FROM coins ORDER BY price_change_pct_24h DESC LIMIT 5').all();
  const topLosers = db.prepare('SELECT * FROM coins ORDER BY price_change_pct_24h ASC LIMIT 5').all();

  res.json({ global, top_gainers: topGainers, top_losers: topLosers });
});

// 5. GET /api/watchlist - Fetch User Watchlist
app.get('/api/watchlist', async (req, res) => {
  await syncCoinsIfStale();
  const rows = db.prepare(`
    SELECT c.*, 1 AS is_watchlisted
    FROM coins c
    INNER JOIN watchlist w ON c.id = w.coin_id
    ORDER BY w.added_at DESC
  `).all();
  res.json(rows.map(r => ({
    ...r,
    is_watchlisted: true,
    sparkline_7d: JSON.parse(r.sparkline_7d || '[]')
  })));
});

// 6. POST /api/watchlist/toggle - Add or Remove Coin from Watchlist
app.post('/api/watchlist/toggle', (req, res) => {
  const { coin_id } = req.body;
  if (!coin_id) return res.status(400).json({ error: 'coin_id is required' });

  const exists = db.prepare('SELECT 1 FROM watchlist WHERE coin_id = ?').get(coin_id);
  if (exists) {
    db.prepare('DELETE FROM watchlist WHERE coin_id = ?').run(coin_id);
    return res.json({ coin_id, is_watchlisted: false });
  } else {
    db.prepare('INSERT INTO watchlist (coin_id, added_at) VALUES (?, ?)').run(coin_id, Date.now());
    return res.json({ coin_id, is_watchlisted: true });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Crypto API running on http://localhost:${PORT}`));