const express = require('express');
const { Pool } = require('pg');
const path = require('path');

const app = express();
app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const url = process.env.DATABASE_URL;
const pool = new Pool({
  connectionString: url,
  ssl: url && /render\.com/.test(url) ? { rejectUnauthorized: false } : false
});

pool.query(`CREATE TABLE IF NOT EXISTS announcements (
  id SERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT DEFAULT '', ts BIGINT NOT NULL)`)
  .catch(e => console.error('DB xətası:', e.message));

// Sinif məlumatı: bunu real cədvəllə əvəz edin
const CLASS_INFO = `7q sinfi. Dərs cədvəli (nümunə):
Bazar ertəsi: Azərbaycan dili, Riyaziyyat, İngilis dili, Biologiya, Bədən tərbiyəsi, Musiqi
Çərşənbə axşamı: Riyaziyyat, Tarix, Coğrafiya, Azərbaycan dili, Rus dili, Bədən tərbiyəsi
Çərşənbə: Fizika, Azərbaycan dili, Riyaziyyat, Tarix, Təsviri incəsənət, Rus dili
Cümə axşamı: İngilis dili, Riyaziyyat, Kimya, Fizika, Ədəbiyyat, Coğrafiya
Cümə: Ədəbiyyat, Biologiya, İnformatika, Riyaziyyat, Texnologiya, Sinif saatı`;

const isAdmin = req => !!process.env.ADMIN_PASSWORD && req.get('x-admin-password') === process.env.ADMIN_PASSWORD;

app.get('/api/announcements', async (req, res) => {
  try {
    const r = await pool.query('SELECT id, title, body, ts FROM announcements ORDER BY ts DESC LIMIT 30');
    res.json(r.rows);
  } catch (e) { res.status(500).json([]); }
});

app.get('/api/admin-check', (req, res) => res.status(isAdmin(req) ? 200 : 401).json({ ok: isAdmin(req) }));

app.post('/api/announcements', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).end();
  const title = String(req.body.title || '').trim().slice(0, 80);
  const body = String(req.body.body || '').trim().slice(0, 300);
  if (!title) return res.status(400).end();
  await pool.query('INSERT INTO announcements (title, body, ts) VALUES ($1,$2,$3)', [title, body, Date.now()]);
  res.json({ ok: true });
});

app.delete('/api/announcements/:id', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).end();
  await pool.query('DELETE FROM announcements WHERE id=$1', [parseInt(req.params.id, 10) || 0]);
  res.json({ ok: true });
});

// Sadə sürət limiti: IP başına dəqiqədə 8 sual
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 8;
}

app.post('/api/ask', async (req, res) => {
  if (limited(req.ip)) return res.status(429).json({ text: 'Çox sual verdiniz, bir az gözləyin.' });
  const q = String(req.body.question || '').trim().slice(0, 300);
  if (!q) return res.status(400).json({ text: 'Sual boşdur.' });
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ text: 'Köməkçi hələ qurulmayıb.' });
  try {
    const r = await pool.query('SELECT title, body FROM announcements ORDER BY ts DESC LIMIT 10');
    const ann = r.rows.map(a => `${a.title}: ${a.body}`).join('\n') || 'yoxdur';
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': process.env.GEMINI_API_KEY
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `Sən 7q sinfinin sayt köməkçisisən. Yalnız Azərbaycan dilində, qısa və mehriban cavab ver. Sənin bildiyin məlumat yalnız dərs cədvəli və elanlardır. Yalnız aşağıdakı məlumata əsaslan, bilmədiyin şeyi uydurma və sinif rəhbərinə müraciət etməyi tövsiyə et. Sinif və məktəblə əlaqəsi olmayan suallara cavab vermə.\n${CLASS_INFO}\nElanlar:\n${ann}` }] },
        contents: [{ role: 'user', parts: [{ text: q }] }],
        generationConfig: { maxOutputTokens: 1000, thinkingConfig: { thinkingBudget: 0 } }
      })
    });
    const data = await resp.json();
    const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    const text = parts.map(p => p.text || '').join('').trim();
    if (!text) console.error('Gemini xətası:', resp.status, JSON.stringify(data).slice(0, 500));
    res.json({ text: text || 'İndi cavab verə bilmədim.' });
  } catch (e) {
    console.error(e.message);
    res.status(500).json({ text: 'İndi cavab verə bilmədim. Bir az sonra yoxlayın.' });
  }
});

app.listen(process.env.PORT || 3000, () => console.log('İşləyir'));
