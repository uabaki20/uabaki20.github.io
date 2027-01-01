import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '..', 'yevmiye-kurlar.json');
const TROY_OUNCE_GRAMS = 31.1034768;

const BINANCE_KLINES_BASE = 'https://api.binance.com/api/v3/klines';
const TRUNCGIL_TODAY_URL = 'https://finans.truncgil.com/today.json';
const FRANKFURTER_LATEST_URL = 'https://api.frankfurter.app/latest';

async function fetchJson(url, params = null, timeoutMs = 12000) {
  const fullUrl = params ? `${url}?${new URLSearchParams(params).toString()}` : url;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(fullUrl, {
      signal: ctrl.signal,
      headers: { 'Accept': 'application/json', 'User-Agent': 'YevmiyePlus-RatesBot/1.0' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function parseTrMoneyField(rawVal) {
  if (typeof rawVal === 'number') return isFinite(rawVal) ? rawVal : 0;
  let s = String(rawVal == null ? '' : rawVal).trim().replace(/[^\d.,-]/g, '');
  if (!s) return 0;
  if (s.includes('.') && s.includes(',')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const v = parseFloat(s);
  return isFinite(v) && v > 0 ? v : 0;
}

function extractTruncgilRate(doc, candidateKeys) {
  if (!doc || typeof doc !== 'object') return 0;
  for (const k of candidateKeys) {
    const row = doc[k];
    if (row && typeof row === 'object') {
      const sell = parseTrMoneyField(row['Satış'] ?? row['Satis'] ?? row.Selling ?? row.selling ?? row.satis);
      const buy = parseTrMoneyField(row['Alış'] ?? row['Alis'] ?? row.Buying ?? row.buying ?? row.alis);
      if (sell > 0 && buy > 0) return round2((sell + buy) / 2);
      if (sell > 0) return round2(sell);
      if (buy > 0) return round2(buy);
    }
  }
  return 0;
}

function toIsoDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

async function main() {
  const [paxgKlines, tryKlines, eurKlines, gbpKlines] = await Promise.all([
    fetchJson(BINANCE_KLINES_BASE, { symbol: 'PAXGUSDT', interval: '1d', limit: '365' }),
    fetchJson(BINANCE_KLINES_BASE, { symbol: 'USDTTRY', interval: '1d', limit: '365' }),
    fetchJson(BINANCE_KLINES_BASE, { symbol: 'EURUSDT', interval: '1d', limit: '365' }),
    fetchJson(BINANCE_KLINES_BASE, { symbol: 'GBPUSDT', interval: '1d', limit: '365' })
  ]);

  let truncDoc = null;
  try {
    truncDoc = await fetchJson(TRUNCGIL_TODAY_URL, null, 8000);
  } catch (_e) {}

  let frankUsdTry = 0;
  try {
    const fk = await fetchJson(FRANKFURTER_LATEST_URL, { from: 'USD', to: 'TRY,EUR,GBP' }, 8000);
    if (fk && fk.rates && fk.rates.TRY > 10) frankUsdTry = Number(fk.rates.TRY);
  } catch (_e) {}

  const mapByDate = (klines) => {
    const m = new Map();
    for (const k of (Array.isArray(klines) ? klines : [])) {
      if (Array.isArray(k) && k.length >= 5) {
        const dt = toIsoDate(Number(k[0]));
        const close = parseFloat(k[4]);
        if (close > 0) m.set(dt, close);
      }
    }
    return m;
  };

  const paxgMap = mapByDate(paxgKlines);
  const tryMap = mapByDate(tryKlines);
  const eurMap = mapByDate(eurKlines);
  const gbpMap = mapByDate(gbpKlines);

  const dates = [];
  const gram24Arr = [];
  const usdArr = [];
  const eurArr = [];
  const gbpArr = [];
  const onsArr = [];

  let lastEurUsd = 1.05;
  let lastGbpUsd = 1.26;
  const sortedDates = Array.from(paxgMap.keys()).filter(d => tryMap.has(d)).sort();
  for (const dt of sortedDates) {
    const onsUsd = paxgMap.get(dt);
    const usdTry = tryMap.get(dt);
    if (eurMap.has(dt)) lastEurUsd = eurMap.get(dt);
    if (gbpMap.has(dt)) lastGbpUsd = gbpMap.get(dt);
    const gramTry = (onsUsd * usdTry) / TROY_OUNCE_GRAMS;
    dates.push(dt);
    onsArr.push(round2(onsUsd));
    usdArr.push(round2(usdTry));
    eurArr.push(round2(usdTry * lastEurUsd));
    gbpArr.push(round2(usdTry * lastGbpUsd));
    gram24Arr.push(round2(gramTry));
  }

  const spotOns = onsArr[onsArr.length - 1] || 0;
  const spotUsd = usdArr[usdArr.length - 1] || frankUsdTry;
  const spotGram24 = round2((spotOns * spotUsd) / TROY_OUNCE_GRAMS);

  const trGram24 = extractTruncgilRate(truncDoc, ['gram-altin', 'GRA', 'Gram Altın']);
  const trGram22 = extractTruncgilRate(truncDoc, ['22-ayar-bilezik', 'Bilezik']);
  const trCeyrek = extractTruncgilRate(truncDoc, ['ceyrek-altin', 'CEYREKALTIN', 'Çeyrek Altın']);
  const trYarim = extractTruncgilRate(truncDoc, ['yarim-altin', 'YARIMALTIN', 'Yarım Altın']);
  const trTam = extractTruncgilRate(truncDoc, ['tam-altin', 'TAMALTIN', 'Tam Altın']);
  const trCumhuriyet = extractTruncgilRate(truncDoc, ['cumhuriyet-altini', 'CUMHURIYETALTINI', 'Cumhuriyet Altını']);
  const trGumus = extractTruncgilRate(truncDoc, ['gumus', 'GUMUS', 'Gümüş']);
  const trUsd = extractTruncgilRate(truncDoc, ['USD', 'ABD Doları']);
  const trEur = extractTruncgilRate(truncDoc, ['EUR', 'Euro']);
  const trGbp = extractTruncgilRate(truncDoc, ['GBP', 'İngiliz Sterlini']);

  const liveGram24 = trGram24 > 500 ? trGram24 : spotGram24;
  const liveUsd = trUsd > 10 ? trUsd : round2(spotUsd);
  const liveEur = trEur > 10 ? trEur : (eurArr[eurArr.length - 1] || round2(liveUsd * lastEurUsd));
  const liveGbp = trGbp > 10 ? trGbp : (gbpArr[gbpArr.length - 1] || round2(liveUsd * lastGbpUsd));
  const liveCeyrek = trCeyrek > 800 ? trCeyrek : round2(liveGram24 * 1.635);

  if (!(liveGram24 > 500 && liveUsd > 10)) {
    throw new Error('Geçersiz kur verisi algılandı.');
  }

  if (dates.length > 0) {
    gram24Arr[gram24Arr.length - 1] = liveGram24;
    usdArr[usdArr.length - 1] = liveUsd;
    eurArr[eurArr.length - 1] = liveEur;
    gbpArr[gbpArr.length - 1] = liveGbp;
  }

  const doc = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    source: trGram24 > 500 ? 'serbest_piyasa_spot' : 'spot_paxg_try',
    rates: {
      gram_24: liveGram24,
      gram_22: trGram22 > 400 ? trGram22 : round2(liveGram24 * 0.916),
      ceyrek: liveCeyrek,
      yarim: trYarim > 1500 ? trYarim : round2(liveCeyrek * 2),
      tam: trTam > 3000 ? trTam : round2(liveCeyrek * 4),
      cumhuriyet: trCumhuriyet > 3000 ? trCumhuriyet : round2(liveGram24 * 6.72),
      gumus: trGumus > 5 ? trGumus : round2(liveGram24 / 84.5),
      usd: liveUsd,
      eur: liveEur,
      gbp: liveGbp,
      ons_usd: round2(spotOns)
    },
    history: {
      dates,
      gram_24: gram24Arr,
      usd: usdArr,
      eur: eurArr,
      gbp: gbpArr,
      ons_usd: onsArr
    }
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(doc) + '\n', 'utf8');
  console.log(`OK: ${dates.length} gunluk grafik | Gram 24K=${liveGram24} TL | Ceyrek=${liveCeyrek} TL | USD=${liveUsd} TL | EUR=${liveEur} TL`);
}

main().catch((err) => {
  console.error('update-kurlar error:', err.message);
  process.exit(1);
});
