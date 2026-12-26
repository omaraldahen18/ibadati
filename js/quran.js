/* ==========================================================================
   تطبيق «عبادتي» — محرك المصحف الشريف (604 صفحات بالرسم العثماني)
   - تخزين IndexedDB للقراءة أوفلاين + زر تنزيل المصحف كاملاً
   - وضع الصفحتين المتقابلتين (أفقياً / آيباد) مطابق لترتيب المصحف المدني
   - التسميع بالصوت (Web Speech API) مع تلوين الكلمة الحالية بالأخضر ونسبة الدقة
   - وضع الحفظ (إخفاء الكلمات مع بقاء أرقام الآيات وإظهار الكلمات بالتلاوة أو اللمس)
   ========================================================================== */

(function () {
  const DB_NAME = 'ibadati_quran_db';
  const DB_VERSION = 1;
  const STORE_NAME = 'pages';
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (!('indexedDB' in window)) return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await openDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function idbPut(key, value) {
    const db = await openDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function idbPutMany(entries) {
    const db = await openDB();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const [k, v] of entries) {
          store.put(v, k);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async function idbCount() {
    const db = await openDB();
    if (!db) return 0;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).count();
        req.onsuccess = () => resolve(req.result || 0);
        req.onerror = () => resolve(0);
      } catch {
        resolve(0);
      }
    });
  }

  const memCache = new Map();

  // Strip Basmalah prepended to ayah 1 of surahs other than Al-Fatihah (1) and At-Tawbah (9)
  const BISMILLAH_RE = /^\ufeff?\s*بِسْمِ\s+ٱللَّهِ\s+ٱلرَّحْمَٰنِ\s+ٱلرَّحِيمِ\s*/;

  function stripLeadingBasmalah(ayah) {
    const txt = (ayah.text || '').replace(/^\ufeff/, '').trim();
    if (ayah.surah.number !== 1 && ayah.surah.number !== 9 && ayah.numberInSurah === 1) {
      return txt.replace(BISMILLAH_RE, '').trim();
    }
    return txt;
  }

  function normalizeArabic(str) {
    return (str || '')
      .replace(/^\ufeff/, '')
      .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[ٱأإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[^\u0621-\u064A\s]/g, '')
      .trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const al = a.length, bl = b.length;
    if (!al) return bl;
    if (!bl) return al;
    const dp = new Array(bl + 1);
    for (let j = 0; j <= bl; j++) dp[j] = j;
    for (let i = 1; i <= al; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= bl; j++) {
        const tmp = dp[j];
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
        prev = tmp;
      }
    }
    return dp[bl];
  }

  function wordsMatch(spoken, target) {
    const s = normalizeArabic(spoken);
    const t = normalizeArabic(target);
    if (!s || !t) return false;
    if (s === t) return true;
    // Handle common missing alif in Quran Uthmani orthography (e.g. الرحمن / العالمين)
    const sNoA = s.replace(/ا/g, '');
    const tNoA = t.replace(/ا/g, '');
    if (sNoA && sNoA === tNoA) return true;
    const maxLen = Math.max(s.length, t.length);
    const dist = levenshtein(s, t);
    if (maxLen <= 3) return dist === 0;
    if (maxLen <= 5) return dist <= 1;
    return dist <= 2;
  }

  function getSpreadPages(page, spreadEnabled) {
    const p = Math.max(1, Math.min(604, Number(page) || 1));
    const isWide = window.innerWidth >= 768;
    if (!spreadEnabled || !isWide) return [p];
    // Real Arabic Madani Mushaf: p1 cover solo, p604 solo, even page on right & odd on left
    if (p === 1 || p === 604) return [p];
    const right = p % 2 === 0 ? p : p - 1;
    const left = right + 1;
    return left <= 603 ? [right, left] : [right];
  }

  // ----- Voice Recitation Engine -----
  const Reciter = {
    recognition: null,
    active: false,
    words: [],        // [{ norm, el, raw }]
    cursor: -1,
    matched: 0,
    attempted: 0,
    lastResultLen: 0,
    onUpdate: null,
    onStatus: null,

    isSupported() {
      return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    },

    setWordList(wordElements) {
      this.words = wordElements.map(el => ({
        el,
        raw: el.textContent || '',
        norm: normalizeArabic(el.textContent || '')
      }));
      this.cursor = -1;
      this.matched = 0;
      this.attempted = 0;
      this.lastResultLen = 0;
    },

    highlightIndex(idx) {
      if (idx < 0 || idx >= this.words.length) return;
      this.words.forEach((w, i) => {
        w.el.classList.toggle('recite-current', i === idx);
        if (i <= idx) {
          w.el.classList.remove('hidden-word');
          w.el.classList.add('revealed-word');
        }
      });
      this.cursor = idx;
      const el = this.words[idx].el;
      const rect = el.getBoundingClientRect();
      if (rect.top < 70 || rect.bottom > window.innerHeight - 130) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },

    getStats() {
      const accuracy = this.attempted > 0 ? Math.round((this.matched / this.attempted) * 100) : 0;
      return {
        matched: this.matched,
        attempted: this.attempted,
        total: this.words.length,
        accuracy: Math.min(100, accuracy),
        cursor: this.cursor
      };
    },

    processSpokenChunk(text) {
      const tokens = text.split(/\s+/).map(normalizeArabic).filter(Boolean);
      if (!tokens.length || !this.words.length) return;

      for (const tok of tokens) {
        // Search a forward window from cursor+1 (lookahead up to 6 words)
        const start = Math.max(0, this.cursor + 1);
        const end = Math.min(this.words.length, start + 7);
        let found = -1;
        for (let i = start; i < end; i++) {
          if (wordsMatch(tok, this.words[i].norm)) {
            found = i;
            break;
          }
        }
        // Also allow matching current word again lightly
        if (found === -1 && this.cursor >= 0 && wordsMatch(tok, this.words[this.cursor].norm)) {
          continue;
        }
        this.attempted++;
        if (found !== -1) {
          this.matched++;
          this.highlightIndex(found);
        }
      }
      if (this.onUpdate) this.onUpdate(this.getStats());
    },

    start({ onUpdate, onStatus, onError }) {
      if (!this.isSupported()) {
        if (onError) onError('unsupported');
        return false;
      }
      this.stop(true);
      this.onUpdate = onUpdate;
      this.onStatus = onStatus;
      this.matched = 0;
      this.attempted = 0;
      this.cursor = -1;

      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      const rec = new SR();
      rec.lang = 'ar-SA';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 2;

      let processedFinalCount = 0;
      let lastInterimSeen = '';

      rec.onstart = () => {
        this.active = true;
        if (this.onStatus) this.onStatus('listening');
      };

      rec.onresult = (event) => {
        // Process newly finalized chunks & interim delta conservatively
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const transcript = (res[0]?.transcript || '').trim();
          if (!transcript) continue;
          if (res.isFinal) {
            if (i >= processedFinalCount) {
              this.processSpokenChunk(transcript);
              processedFinalCount = i + 1;
              lastInterimSeen = '';
            }
          } else {
            // Only inspect the newest tail word so interim updates feel live
            const parts = transcript.split(/\s+/);
            const tail = parts[parts.length - 1];
            if (tail && tail !== lastInterimSeen) {
              lastInterimSeen = tail;
              const start = Math.max(0, this.cursor + 1);
              const end = Math.min(this.words.length, start + 4);
              for (let k = start; k < end; k++) {
                if (wordsMatch(tail, this.words[k].norm)) {
                  this.attempted++;
                  this.matched++;
                  this.highlightIndex(k);
                  if (this.onUpdate) this.onUpdate(this.getStats());
                  break;
                }
              }
            }
          }
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          this.active = false;
          if (onError) onError('denied');
        } else if (ev.error === 'no-speech' && this.active) {
          // silently keep going
        } else {
          if (onError) onError(ev.error || 'unknown');
        }
      };

      rec.onend = () => {
        if (this.active) {
          try { rec.start(); } catch { this.active = false; if (this.onStatus) this.onStatus('stopped'); }
        } else {
          if (this.onStatus) this.onStatus('stopped');
        }
      };

      this.recognition = rec;
      try {
        rec.start();
        return true;
      } catch {
        this.active = false;
        if (onError) onError('denied');
        return false;
      }
    },

    stop(silent = false) {
      const wasActive = this.active;
      const stats = this.getStats();
      this.active = false;
      if (this.recognition) {
        try { this.recognition.stop(); } catch { /* ignore */ }
        this.recognition = null;
      }
      if (!silent && this.onStatus) this.onStatus('stopped');
      return { wasActive, stats };
    }
  };

  window.QuranEngine = {
    Reciter,
    getSpreadPages,
    stripLeadingBasmalah,

    async getPageAyahs(page) {
      const p = Math.max(1, Math.min(604, Number(page) || 1));
      if (memCache.has(p)) return memCache.get(p);

      // Bundled offline fallback pages (instant)
      if (window.QURAN_OFFLINE_PAGES && window.QURAN_OFFLINE_PAGES[String(p)]) {
        const data = window.QURAN_OFFLINE_PAGES[String(p)];
        memCache.set(p, data);
        return data;
      }

      // IndexedDB cache
      const cached = await idbGet(p);
      if (cached && Array.isArray(cached) && cached.length) {
        memCache.set(p, cached);
        return cached;
      }

      // Fetch from AlQuran Cloud API (Uthmani Madani 604 pages)
      const res = await fetch(`https://api.alquran.cloud/v1/page/${p}/quran-uthmani`);
      if (!res.ok) throw new Error('Network error');
      const json = await res.json();
      const ayahs = (json?.data?.ayahs || []).map(a => ({
        number: a.number,
        text: (a.text || '').replace(/^\ufeff/, ''),
        numberInSurah: a.numberInSurah,
        juz: a.juz,
        page: a.page,
        sajda: Boolean(a.sajda),
        surah: {
          number: a.surah.number,
          name: a.surah.name,
          englishName: a.surah.englishName,
          revelationType: a.surah.revelationType,
          numberOfAyahs: a.surah.numberOfAyahs
        }
      }));
      if (!ayahs.length) throw new Error('Empty page');
      memCache.set(p, ayahs);
      idbPut(p, ayahs);
      return ayahs;
    },

    async getCachedCount() {
      const dbCount = await idbCount();
      return Math.max(dbCount, 3);
    },

    async downloadFullQuran(onProgress) {
      if (onProgress) onProgress(10);
      const res = await fetch('https://api.alquran.cloud/v1/quran/quran-uthmani');
      if (!res.ok) throw new Error('Download failed');
      if (onProgress) onProgress(55);
      const json = await res.json();
      const surahs = json?.data?.surahs || [];
      const pagesMap = new Map();
      for (const s of surahs) {
        for (const a of s.ayahs) {
          const p = a.page;
          if (!pagesMap.has(p)) pagesMap.set(p, []);
          pagesMap.get(p).push({
            number: a.number,
            text: (a.text || '').replace(/^\ufeff/, ''),
            numberInSurah: a.numberInSurah,
            juz: a.juz,
            page: a.page,
            sajda: Boolean(a.sajda),
            surah: {
              number: s.number,
              name: s.name,
              englishName: s.englishName,
              revelationType: s.revelationType,
              numberOfAyahs: s.ayahs.length
            }
          });
        }
      }
      if (onProgress) onProgress(80);
      const entries = [];
      for (const [p, ayahs] of pagesMap.entries()) {
        memCache.set(p, ayahs);
        entries.push([p, ayahs]);
      }
      const ok = await idbPutMany(entries);
      if (onProgress) onProgress(100);
      return ok ? pagesMap.size : 0;
    },

    getSurahInfoByPage(page) {
      const list = window.QURAN_SURAHS || [];
      let current = list[0];
      for (const s of list) {
        if (s.p <= page) current = s;
        else break;
      }
      return current;
    },

    getJuzByPage(page) {
      const juzPages = window.QURAN_JUZ_PAGES || [];
      let juz = 1;
      for (let i = 0; i < juzPages.length; i++) {
        if (juzPages[i] <= page) juz = i + 1;
        else break;
      }
      return juz;
    }
  };
})();
