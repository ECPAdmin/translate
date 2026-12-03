require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { Translate } = require('@google-cloud/translate').v2;

const app = express();
app.use(express.json({ limit: '1mb' }));

const dbPath = process.env.DB_PATH || 'translations.db';
const db = new Database(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS sites (
    id TEXT PRIMARY KEY,
    allowed_origin TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS translations (
    site_id TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    source_text TEXT NOT NULL,
    target_lang TEXT NOT NULL,
    translated_text TEXT NOT NULL,
    is_manual INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (site_id, source_hash, target_lang)
  );
`);

// Replace with your website's actual URL (no trailing slash)
db.prepare(`INSERT OR IGNORE INTO sites (id, allowed_origin) VALUES (?, ?)`)
  .run('site_main', 'https://www.venezuelaenergyweek.com');

const translate = new Translate({ key: process.env.GOOGLE_API_KEY });

app.use(express.static('public'));

app.use('/api/translate', cors((req, callback) => {
  const origin = req.header('Origin');
  const site = db.prepare('SELECT id FROM sites WHERE allowed_origin = ?').get(origin);
  const isLocal = origin && origin.startsWith('http://localhost');
  callback(null, { origin: Boolean(site || isLocal) });
}));

const hashText = (text) => crypto.createHash('sha256').update(text).digest('hex');

app.post('/api/translate', async (req, res) => {
  try {
    const { siteId, targetLang, texts } = req.body;
    if (!siteId || !targetLang || !Array.isArray(texts)) {
      return res.status(400).json({ error: 'Invalid payload' });
    }

    const uniqueTexts = [...new Set(texts.map(t => t.trim()).filter(Boolean))];
    const result = {};
    const missing = [];

    const lookupStmt = db.prepare(`
      SELECT translated_text FROM translations
      WHERE site_id = ? AND source_hash = ? AND target_lang = ?
    `);

    for (const text of uniqueTexts) {
      const cached = lookupStmt.get(siteId, hashText(text), targetLang);
      if (cached) {
        result[text] = cached.translated_text;
      } else {
        missing.push(text);
      }
    }

    if (missing.length > 0) {
      const [translations] = await translate.translate(missing, targetLang);
      const translatedArray = Array.isArray(translations) ? translations : [translations];

      const insertStmt = db.prepare(`
        INSERT OR IGNORE INTO translations
        (site_id, source_hash, source_text, target_lang, translated_text)
        VALUES (?, ?, ?, ?, ?)
      `);

      const saveBatch = db.transaction((items) => {
        for (const item of items) {
          insertStmt.run(siteId, hashText(item.src), item.src, targetLang, item.dst);
        }
      });

      const toSave = missing.map((src, idx) => {
        const dst = translatedArray[idx];
        result[src] = dst;
        return { src, dst };
      });

      saveBatch(toSave);
    }

    res.json({ translations: result });
  } catch (err) {
    console.error('Translation error:', err);
    res.status(500).json({ error: 'Translation failed' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`Translation server running on port ${PORT}`));
