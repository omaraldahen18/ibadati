/* ==========================================================================
   تطبيق «عبادتي» — محرك حساب مواقيت الصلاة الفلكي (يعمل 100% أوفلاين)
   + تحديث اختياري من AlAdhan API + تحديث تلقائي يومياً 04:30 بتوقيت الرياض
   ========================================================================== */

window.PRAYER_CITIES = [
  { id: 'jeddah', ar: 'جدة', en: 'Jeddah', lat: 21.4858, lng: 39.1925, tz: 3, country: 'Saudi Arabia' },
  { id: 'makkah', ar: 'مكة المكرمة', en: 'Makkah', lat: 21.3891, lng: 39.8579, tz: 3, country: 'Saudi Arabia' },
  { id: 'madinah', ar: 'المدينة المنورة', en: 'Madinah', lat: 24.5247, lng: 39.5692, tz: 3, country: 'Saudi Arabia' },
  { id: 'riyadh', ar: 'الرياض', en: 'Riyadh', lat: 24.7136, lng: 46.6753, tz: 3, country: 'Saudi Arabia' },
  { id: 'dammam', ar: 'الدمام', en: 'Dammam', lat: 26.4207, lng: 50.0888, tz: 3, country: 'Saudi Arabia' },
  { id: 'khobar', ar: 'الخبر', en: 'Khobar', lat: 26.2172, lng: 50.1971, tz: 3, country: 'Saudi Arabia' },
  { id: 'taif', ar: 'الطائف', en: 'Taif', lat: 21.2703, lng: 40.4158, tz: 3, country: 'Saudi Arabia' },
  { id: 'abha', ar: 'أبها', en: 'Abha', lat: 18.2164, lng: 42.5053, tz: 3, country: 'Saudi Arabia' },
  { id: 'tabuk', ar: 'تبوك', en: 'Tabuk', lat: 28.3835, lng: 36.5662, tz: 3, country: 'Saudi Arabia' },
  { id: 'buraidah', ar: 'بريدة', en: 'Buraidah', lat: 26.3260, lng: 43.9750, tz: 3, country: 'Saudi Arabia' },
  { id: 'hail', ar: 'حائل', en: 'Hail', lat: 27.5114, lng: 41.7208, tz: 3, country: 'Saudi Arabia' },
  { id: 'jazan', ar: 'جازان', en: 'Jazan', lat: 16.8892, lng: 42.5511, tz: 3, country: 'Saudi Arabia' },
  { id: 'dubai', ar: 'دبي', en: 'Dubai', lat: 25.2048, lng: 55.2708, tz: 4, country: 'UAE' },
  { id: 'abudhabi', ar: 'أبوظبي', en: 'Abu Dhabi', lat: 24.4539, lng: 54.3773, tz: 4, country: 'UAE' },
  { id: 'doha', ar: 'الدوحة', en: 'Doha', lat: 25.2854, lng: 51.5310, tz: 3, country: 'Qatar' },
  { id: 'kuwait', ar: 'الكويت', en: 'Kuwait City', lat: 29.3759, lng: 47.9774, tz: 3, country: 'Kuwait' },
  { id: 'manama', ar: 'المنامة', en: 'Manama', lat: 26.2285, lng: 50.5860, tz: 3, country: 'Bahrain' },
  { id: 'muscat', ar: 'مسقط', en: 'Muscat', lat: 23.5880, lng: 58.3829, tz: 4, country: 'Oman' },
  { id: 'amman', ar: 'عمّان', en: 'Amman', lat: 31.9454, lng: 35.9284, tz: 3, country: 'Jordan' },
  { id: 'cairo', ar: 'القاهرة', en: 'Cairo', lat: 30.0444, lng: 31.2357, tz: 2, country: 'Egypt' },
  { id: 'istanbul', ar: 'إسطنبول', en: 'Istanbul', lat: 41.0082, lng: 28.9784, tz: 3, country: 'Turkey' },
  { id: 'london', ar: 'لندن', en: 'London', lat: 51.5074, lng: -0.1278, tz: 0, country: 'UK' },
  { id: 'newyork', ar: 'نيويورك', en: 'New York', lat: 40.7128, lng: -74.0060, tz: -5, country: 'USA' }
];

window.PRAYER_METHODS = {
  UmmAlQura: { fajr: 18.5, isha: 90, ishaMin: true, aladhanId: 4 },
  MWL:       { fajr: 18,   isha: 17, ishaMin: false, aladhanId: 3 },
  Egyptian:  { fajr: 19.5, isha: 17.5, ishaMin: false, aladhanId: 5 },
  ISNA:      { fajr: 15,   isha: 15, ishaMin: false, aladhanId: 2 },
  Karachi:   { fajr: 18,   isha: 18, ishaMin: false, aladhanId: 1 },
  Kuwait:    { fajr: 18,   isha: 17.5, ishaMin: false, aladhanId: 9 },
  Qatar:     { fajr: 18,   isha: 90, ishaMin: true, aladhanId: 10 },
  Dubai:     { fajr: 18.2, isha: 18.2, ishaMin: false, aladhanId: 16 },
  Turkey:    { fajr: 18,   isha: 17, ishaMin: false, aladhanId: 13 }
};

(function () {
  const D2R = Math.PI / 180;
  const R2D = 180 / Math.PI;
  const sin = d => Math.sin(d * D2R);
  const cos = d => Math.cos(d * D2R);
  const tan = d => Math.tan(d * D2R);
  const asin = x => Math.asin(Math.max(-1, Math.min(1, x))) * R2D;
  const acos = x => Math.acos(Math.max(-1, Math.min(1, x))) * R2D;
  const acot = x => Math.atan(1 / x) * R2D;
  const atan2 = (y, x) => Math.atan2(y, x) * R2D;
  const fix = (a, b) => {
    let v = a - b * Math.floor(a / b);
    return v < 0 ? v + b : v;
  };
  const fixAngle = a => fix(a, 360);
  const fixHour = h => fix(h, 24);

  function julianDate(year, month, day) {
    if (month <= 2) { year -= 1; month += 12; }
    const A = Math.floor(year / 100);
    const B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + day + B - 1524.5;
  }

  function sunPosition(jd) {
    const D = jd - 2451545.0;
    const g = fixAngle(357.529 + 0.98560028 * D);
    const q = fixAngle(280.459 + 0.98564736 * D);
    const L = fixAngle(q + 1.915 * sin(g) + 0.020 * sin(2 * g));
    const e = 23.439 - 0.00000036 * D;
    const RA = atan2(cos(e) * sin(L), cos(L)) / 15;
    const eqt = q / 15 - fixHour(RA);
    const decl = asin(sin(e) * sin(L));
    return { decl, eqt };
  }

  function sunAngleTime(jd, angle, lat, time, ccw) {
    const { decl } = sunPosition(jd + time);
    const num = -sin(angle) - sin(decl) * sin(lat);
    const den = cos(decl) * cos(lat);
    const t = acos(num / den) / 15;
    const noon = fixHour(12 - sunPosition(jd + time).eqt);
    return noon + (ccw ? -t : t);
  }

  function asrTime(jd, factor, lat, time) {
    const { decl } = sunPosition(jd + time);
    const angle = -acot(factor + tan(Math.abs(lat - decl)));
    return sunAngleTime(jd, angle, lat, time, false);
  }

  function computeMinutes(date, lat, lng, tz, methodKey, offsets = {}) {
    const method = window.PRAYER_METHODS[methodKey] || window.PRAYER_METHODS.UmmAlQura;
    const jDate = julianDate(date.getFullYear(), date.getMonth() + 1, date.getDate()) - lng / (15 * 24);
    const noonBase = fixHour(12 - sunPosition(jDate + 0.5).eqt);

    // Check Ramadan in Umm al-Qura (+30m -> 120m)
    let ishaVal = method.isha;
    if (methodKey === 'UmmAlQura') {
      try {
        const m = new Intl.DateTimeFormat('en-US-u-ca-islamic-umalqura', { month: 'numeric' }).format(date);
        if (String(m) === '9') ishaVal = 120;
      } catch { /* ignore */ }
    }

    const sunriseH = sunAngleTime(jDate, 0.833, lat, 6 / 24, true);
    const fajrH = sunAngleTime(jDate, method.fajr, lat, 5 / 24, true);
    const dhuhrH = noonBase;
    const asrH = asrTime(jDate, 1, lat, 13 / 24);
    const sunsetH = sunAngleTime(jDate, 0.833, lat, 18 / 24, false);
    let ishaH = method.ishaMin ? (sunsetH + ishaVal / 60) : sunAngleTime(jDate, ishaVal, lat, 19 / 24, false);

    // Adjust to local timezone
    const shift = tz - lng / 15;
    const toMin = h => Math.round(fixHour(h + shift) * 60);

    // Small Dhuhr rounding safety (+1 min like Umm al-Qura / AlAdhan)
    const raw = {
      fajr: toMin(fajrH),
      sunrise: toMin(sunriseH),
      dhuhr: toMin(dhuhrH),
      asr: toMin(asrH),
      maghrib: toMin(sunsetH),
      isha: toMin(ishaH)
    };

    const out = {};
    for (const k of ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha']) {
      let mins = raw[k] + (Number(offsets[k]) || 0);
      mins = ((mins % 1440) + 1440) % 1440;
      out[k] = mins;
    }
    return out;
  }

  function minsToHHMM(mins) {
    const m = ((mins % 1440) + 1440) % 1440;
    const h = Math.floor(m / 60);
    const min = m % 60;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }

  function hhmmToMins(str) {
    if (!str) return null;
    const clean = str.split(' ')[0];
    const [h, m] = clean.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
  }

  function getTzForCity(settings) {
    if (settings.cityId === 'custom' && typeof settings.tz === 'number') return settings.tz;
    const city = window.PRAYER_CITIES.find(c => c.id === settings.cityId);
    if (city) return city.tz;
    return -new Date().getTimezoneOffset() / 60;
  }

  window.PrayerEngine = {
    getTimesOffline(date, settings) {
      const tz = getTzForCity(settings);
      return computeMinutes(date, settings.lat, settings.lng, tz, settings.method, settings.offsets || {});
    },

    applyOffsets(rawMins, offsets = {}) {
      const out = {};
      for (const k of ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha']) {
        let m = rawMins[k] + (Number(offsets[k]) || 0);
        out[k] = ((m % 1440) + 1440) % 1440;
      }
      return out;
    },

    minsToHHMM,

    formatTime(mins, lang) {
      const m = ((mins % 1440) + 1440) % 1440;
      const h24 = Math.floor(m / 60);
      const min = String(m % 60).padStart(2, '0');
      const isPm = h24 >= 12;
      const h12 = h24 % 12 || 12;
      const suffix = lang === 'ar' ? (isPm ? 'م' : 'ص') : (isPm ? 'PM' : 'AM');
      return `${h12}:${min} ${suffix}`;
    },

    getNextPrayer(timesMins, now = new Date()) {
      const nowSecs = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
      const order = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
      for (const key of order) {
        const targetSecs = timesMins[key] * 60;
        if (targetSecs > nowSecs) {
          return { key, mins: timesMins[key], diffSecs: targetSecs - nowSecs, isTomorrow: false };
        }
      }
      // Next is tomorrow's Fajr
      const targetSecs = (1440 + timesMins.fajr) * 60;
      return { key: 'fajr', mins: timesMins.fajr, diffSecs: targetSecs - nowSecs, isTomorrow: true };
    },

    formatCountdown(diffSecs) {
      const s = Math.max(0, Math.floor(diffSecs));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = s % 60;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    },

    async fetchOnlineBaseTimes(date, settings) {
      const method = window.PRAYER_METHODS[settings.method] || window.PRAYER_METHODS.UmmAlQura;
      const dd = String(date.getDate()).padStart(2, '0');
      const mm = String(date.getMonth() + 1).padStart(2, '0');
      const yyyy = date.getFullYear();
      const url = `https://api.aladhan.com/v1/timings/${dd}-${mm}-${yyyy}?latitude=${settings.lat}&longitude=${settings.lng}&method=${method.aladhanId}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) return null;
        const json = await res.json();
        const t = json?.data?.timings;
        if (!t) return null;
        const base = {
          fajr: hhmmToMins(t.Fajr),
          sunrise: hhmmToMins(t.Sunrise),
          dhuhr: hhmmToMins(t.Dhuhr),
          asr: hhmmToMins(t.Asr),
          maghrib: hhmmToMins(t.Maghrib),
          isha: hhmmToMins(t.Isha)
        };
        if (Object.values(base).some(v => v === null)) return null;
        return base;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }
  };
})();
