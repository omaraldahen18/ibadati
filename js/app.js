/* ==========================================================================
   تطبيق «عبادتي» — الواجهة والتفاعلات الكاملة
   الأقسام: الرئيسية | القرآن | سجلّي | الإعدادات
   ========================================================================== */

(function () {
  let activeTab = 'home';
  let todayTimes = null;
  let lastAutoRefreshKey = '';
  let lastNotifiedKey = '';
  let countdownTimer = null;

  // History view state
  const nowInit = new Date();
  let histYear = nowInit.getFullYear();
  let histMonth = nowInit.getMonth();
  let selectedHistDateKey = window.fmtDateKey(nowInit);

  // Quran view state
  let currentQuranPage = window.Store.settings.lastPage || 1;
  let memorizeMode = false;
  let recitationActive = false;
  let recitationErrorMsg = '';
  let currentWordElements = [];
  let cachedQuranPagesCount = 3;
  let downloadingQuran = false;

  // Shortcuts
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const lang = () => window.Store.settings.lang || 'ar';
  const t = (key) => (window.I18N[lang()] && window.I18N[lang()][key] !== undefined ? window.I18N[lang()][key] : key);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const THEME_META_COLORS = {
    emerald: { light: '#0B6B52', dark: '#0A1310' },
    gold:    { light: '#996A22', dark: '#13100B' },
    blue:    { light: '#145B7A', dark: '#091116' },
    burgundy:{ light: '#7B2E3E', dark: '#140C0E' },
    olive:   { light: '#4A6634', dark: '#0E120B' }
  };

  let toastTimer = null;
  function showToast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function applyThemeAndLang() {
    const s = window.Store.settings;
    const html = document.documentElement;
    html.setAttribute('lang', s.lang);
    html.setAttribute('dir', s.lang === 'ar' ? 'rtl' : 'ltr');
    html.setAttribute('data-theme', s.theme || 'emerald');
    html.setAttribute('data-mode', s.mode || 'light');
    html.style.setProperty('--quran-font-size', `${s.quranFontSize || 30}px`);

    const tc = (THEME_META_COLORS[s.theme] || THEME_META_COLORS.emerald)[s.mode || 'light'];
    const meta = $('#metaThemeColor');
    if (meta) meta.setAttribute('content', tc);
    document.title = s.lang === 'ar' ? 'عبادتي — متابعة العبادات والقرآن الكريم' : 'Ibadati — Daily Worship & Quran';

    // Update bottom nav labels
    $$('[data-i18n]').forEach(el => {
      const k = el.getAttribute('data-i18n');
      if (k) el.textContent = t(k);
    });
  }

  function getCityDisplay() {
    const s = window.Store.settings;
    return lang() === 'ar' ? (s.cityNameAr || s.cityNameEn || t('customCity')) : (s.cityNameEn || s.cityNameAr || t('customCity'));
  }

  function getPrayerCacheKey(date) {
    const s = window.Store.settings;
    return `${window.fmtDateKey(date)}|${s.cityId}|${s.lat.toFixed(2)},${s.lng.toFixed(2)}|${s.method}`;
  }

  function loadPrayerTimesSync(date = new Date()) {
    const s = window.Store.settings;
    const cache = window.Store.getPrayerCache(getPrayerCacheKey(date));
    if (cache?.base) {
      todayTimes = window.PrayerEngine.applyOffsets(cache.base, s.offsets);
      return { source: 'cache', updatedAt: cache.updatedAt };
    }
    todayTimes = window.PrayerEngine.getTimesOffline(date, s);
    return { source: 'offline', updatedAt: null };
  }

  function getTimesForDate(date) {
    const s = window.Store.settings;
    const cache = window.Store.getPrayerCache(getPrayerCacheKey(date));
    if (cache?.base) return window.PrayerEngine.applyOffsets(cache.base, s.offsets);
    return window.PrayerEngine.getTimesOffline(date, s);
  }

  const isAndroidApp = () => !!window.AndroidBridge;

  // Push everything the Android home-screen widgets need to native storage.
  // No-op on the web (no AndroidBridge), so the PWA keeps working as before.
  let widgetPushTimer = null;
  function pushWidgetData() {
    try {
      if (!window.AndroidBridge || typeof window.AndroidBridge.updateWidgetData !== 'function') return;
      const s = window.Store.settings;
      const now = new Date();
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const stats = window.Store.getDayStats(window.fmtDateKey(now));
      const hijri = (d) => {
        try {
          return new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
        } catch { return ''; }
      };
      const payload = {
        dateKey: window.fmtDateKey(now),
        tomorrowDateKey: window.fmtDateKey(tomorrow),
        today: getTimesForDate(now),
        tomorrow: getTimesForDate(tomorrow),
        city: getCityDisplay(),
        lang: s.lang || 'ar',
        iqamah: { fajr: 20, dhuhr: 15, asr: 15, maghrib: 10, isha: 15, ...(s.iqamah || {}) },
        notifications: {
          enabled: !!s.notificationsEnabled,
          lang: s.lang || 'ar',
          perPrayer: s.prayerNotifications || {}
        },
        progress: { done: stats.done, total: stats.total, pct: stats.pct, streak: window.Store.getStreak() },
        lastPage: s.lastPage || 1,
        hijri: hijri(now),
        hijriTomorrow: hijri(tomorrow),
        updatedAt: Date.now()
      };
      window.AndroidBridge.updateWidgetData(JSON.stringify(payload));
    } catch { /* widgets are best-effort; never break the app */ }
  }
  function scheduleWidgetPush() {
    clearTimeout(widgetPushTimer);
    widgetPushTimer = setTimeout(pushWidgetData, 300);
  }

  async function refreshPrayerTimes(forceToast = false) {
    const date = new Date();
    const s = window.Store.settings;
    const key = getPrayerCacheKey(date);
    const offline = window.PrayerEngine.getTimesOffline(date, s);
    todayTimes = offline;
    if (activeTab === 'home') renderHome();

    const onlineBase = await window.PrayerEngine.fetchOnlineBaseTimes(date, s);
    if (onlineBase) {
      window.Store.setPrayerCache(key, onlineBase);
      todayTimes = window.PrayerEngine.applyOffsets(onlineBase, s.offsets);
    } else {
      window.Store.setPrayerCache(key, window.PrayerEngine.getTimesOffline(date, { ...s, offsets: {} }));
    }
    lastAutoRefreshKey = key;
    if (activeTab === 'home') renderHome();
    scheduleWidgetPush();
    if (forceToast) showToast(t('timesUpdated'));
  }

  function checkScheduledRefreshAndAlerts() {
    const now = new Date();
    const todayKey = window.fmtDateKey(now);

    // Scheduled auto-refresh around 04:30 Riyadh time (UTC+3)
    const utcH = now.getUTCHours();
    const utcM = now.getUTCMinutes();
    const riyadhH = (utcH + 3) % 24;
    const currentCacheKey = getPrayerCacheKey(now);
    if (currentCacheKey !== lastAutoRefreshKey && (riyadhH > 4 || (riyadhH === 4 && utcM >= 30))) {
      loadPrayerTimesSync(now);
      refreshPrayerTimes(false);
    }

    if (!todayTimes) return;
    const next = window.PrayerEngine.getNextPrayer(todayTimes, now);

    // Update live countdown in DOM without re-rendering full Home tab
    const cdEl = $('#liveCountdown');
    if (cdEl) cdEl.textContent = window.PrayerEngine.formatCountdown(next.diffSecs);
    const nextNameEl = $('#liveNextName');
    if (nextNameEl) nextNameEl.textContent = t(next.key);
    const nextTimeEl = $('#liveNextTime');
    if (nextTimeEl) nextTimeEl.textContent = window.PrayerEngine.formatTime(next.mins, lang());

    // Highlight next prayer chip dynamically
    $$('.prayer-chip').forEach(chip => {
      chip.classList.toggle('next', chip.dataset.prayerKey === next.key);
    });

    // Prayer alerts. On Android the native scheduler owns them (AlarmManager,
    // fires even with the app closed), so JS must not duplicate them here.
    // On the web, per-prayer adhan + iqamah alerts fire while the page is open.
    const s = window.Store.settings;
    if (!isAndroidApp() && s.notificationsEnabled
        && 'Notification' in window && Notification.permission === 'granted') {
      const per = s.prayerNotifications || {};
      const iq = { fajr: 20, dhuhr: 15, asr: 15, maghrib: 10, isha: 15, ...(s.iqamah || {}) };
      for (const pk of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) {
        const cfg = per[pk] || {};
        const adhanMins = todayTimes[pk];
        if (typeof adhanMins !== 'number') continue;
        const events = [
          { kind: 'adhan', enabled: cfg.adhanEnabled !== false,
            before: Math.max(0, Math.min(60, Number(cfg.adhanBeforeMin) || 0)),
            atMins: adhanMins },
          { kind: 'iqamah', enabled: cfg.iqamahEnabled !== false,
            before: Math.max(0, Math.min(60, Number(cfg.iqamahBeforeMin) || 0)),
            atMins: adhanMins + (Number(iq[pk]) || 0) }
        ];
        for (const ev of events) {
          if (!ev.enabled) continue;
          const fire = new Date(now.getFullYear(), now.getMonth(), now.getDate(),
            Math.floor((ev.atMins - ev.before) / 60), (ev.atMins - ev.before) % 60, 0);
          if (Math.abs(now - fire) >= 2000) continue;
          const nk = `${todayKey}_${pk}_${ev.kind}_${ev.before}`;
          if (lastNotifiedKey === nk) continue;
          lastNotifiedKey = nk;
          const pName = t(pk);
          const body = lang() === 'ar'
            ? (ev.kind === 'adhan'
              ? (ev.before > 0 ? `${pName} بعد ${ev.before} دقيقة` : `حان وقت أذان ${pName}`)
              : (ev.before > 0 ? `إقامة ${pName} بعد ${ev.before} دقائق` : `حان وقت إقامة ${pName}`))
            : (ev.kind === 'adhan'
              ? (ev.before > 0 ? `${pName} in ${ev.before} min` : `It is time for ${pName} adhan`)
              : (ev.before > 0 ? `${pName} iqamah in ${ev.before} min` : `It is time for ${pName} iqamah`));
          try {
            new Notification(t('appName'), { body, icon: './icons/icon-192.png' });
          } catch { /* ignore */ }
        }
      }
    }
  }

  // ----- Modal Helper -----
  function openModal(html) {
    const bd = $('#modalBackdrop');
    const sheet = $('#modalSheet');
    sheet.innerHTML = html;
    bd.classList.add('open');
    bd.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    const bd = $('#modalBackdrop');
    bd.classList.remove('open');
    bd.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  // SVG Icons
  const IC = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
    rotate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    bookmarkFill: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.9 10.9 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
    chevLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    chevRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="3"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>'
  };

  /* ========================================================================
     TAB 1: HOME (الرئيسية)
     ======================================================================== */
  function renderHome() {
    const el = $('#tab-home');
    if (!el) return;
    const s = window.Store.settings;
    const now = new Date();
    const todayKey = window.fmtDateKey(now);
    const l = lang();

    if (!todayTimes) loadPrayerTimesSync(now);
    const next = window.PrayerEngine.getNextPrayer(todayTimes, now);
    const stats = window.Store.getDayStats(todayKey);
    const streak = window.Store.getStreak();
    const allHabits = window.Store.getAllHabitsForDay();
    const prayers = allHabits.filter(h => h.type === 'prayer');
    const extras = allHabits.filter(h => h.type !== 'prayer');

    const greeting = s.name ? `${t('greetingWithName')} ${esc(s.name)}` : t('greetingDefault');
    const prayerStripKeys = s.showSunrise ? ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'] : ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
    const cacheObj = window.Store.getPrayerCache(getPrayerCacheKey(now));
    const updatedStr = cacheObj?.updatedAt
      ? new Date(cacheObj.updatedAt).toLocaleTimeString(l === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', { hour: '2-digit', minute: '2-digit' })
      : '';

    const r = 40;
    const circ = 2 * Math.PI * r;
    const offset = circ - (stats.pct / 100) * circ;
    const progressHeadline = stats.pct === 100 ? t('allDone') : (stats.done > 0 ? t('greatJob') : t('keepGoing'));

    el.innerHTML = `
      <header class="page-header">
        <div class="brand-mark">
          <img src="./icons/icon-192.png" alt="${esc(t('appName'))}">
          <div>
            <h1 class="page-title">${esc(t('appName'))}</h1>
            <p class="page-subtitle">${greeting}</p>
          </div>
        </div>
        <button type="button" class="icon-btn" id="homeThemeQuickBtn" aria-label="${esc(t('modeLabel'))}">
          ${s.mode === 'dark'
            ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
            : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'}
        </button>
      </header>

      <!-- Prayer Times Hero Card -->
      <div class="hero-prayer">
        <div class="hero-top">
          <div>
            <p class="date-hijri">${esc(window.fmtHijri(now, l))}</p>
            <p class="date-gregorian">${esc(window.fmtGregorian(now, l))}</p>
          </div>
          <button type="button" class="city-pill" id="homeCityBtn">
            ${IC.pin}
            <span>${esc(getCityDisplay())}</span>
          </button>
        </div>

        <div class="next-prayer-row">
          <div>
            <span class="next-label">${esc(t('nextPrayer'))}</span>
            <p class="next-name">
              <span id="liveNextName">${esc(t(next.key))}</span>
              <span class="next-time-text tabular" id="liveNextTime">${esc(window.PrayerEngine.formatTime(next.mins, l))}</span>
            </p>
          </div>
          <div class="countdown-box">
            <span class="next-label">${esc(t('remaining'))}</span>
            <span class="countdown-value tabular" id="liveCountdown">${window.PrayerEngine.formatCountdown(next.diffSecs)}</span>
          </div>
        </div>

        <div class="prayer-strip" style="grid-template-columns: repeat(${prayerStripKeys.length === 5 ? 5 : 6}, 1fr);">
          ${prayerStripKeys.map(pk => {
            const pHabit = prayers.find(p => p.key === pk);
            const done = pHabit ? window.Store.getEntry(todayKey, pHabit.id).completed : false;
            return `
              <div class="prayer-chip ${next.key === pk ? 'next' : ''} ${done ? 'done' : ''}" data-prayer-key="${pk}">
                <span class="prayer-chip-name">${esc(t(pk))}</span>
                <span class="prayer-chip-time tabular">${window.PrayerEngine.formatTime(todayTimes[pk], l).replace(/\s?(ص|م|AM|PM)/g, '')}</span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="hero-footer">
          <span>${esc(t('methods')[s.method] || s.method)}${updatedStr ? ` · ${esc(t('updatedAt'))} ${updatedStr}` : ''}</span>
          <button type="button" class="hero-refresh-btn" id="homeRefreshBtn">
            ${IC.refresh}
            <span>${esc(t('refreshTimes'))}</span>
          </button>
        </div>
      </div>

      <!-- Today Progress Ring Card -->
      <div class="card">
        <div class="progress-summary">
          <div class="ring-wrap">
            <svg class="ring-svg" viewBox="0 0 100 100">
              <circle class="ring-track" cx="50" cy="50" r="${r}"></circle>
              <circle class="ring-fill ${stats.pct === 100 ? 'complete' : ''}" cx="50" cy="50" r="${r}"
                stroke-dasharray="${circ}" stroke-dashoffset="${offset}"></circle>
            </svg>
            <div class="ring-label">
              <span class="ring-pct tabular">${stats.pct}%</span>
              <span class="ring-caption">${esc(t('todayProgress'))}</span>
            </div>
          </div>
          <div class="progress-info">
            <h3>${esc(progressHeadline)}</h3>
            <p class="tabular">${stats.done} ${esc(t('ofCompleted'))} ${stats.total} ${esc(t('completedWord'))}</p>
            <div class="progress-meta-row">
              <span class="badge badge-accent tabular">🔥 ${streak} ${esc(t('streakLabel'))}</span>
              <span class="badge badge-primary">✓ ${esc(t('savedOnDevice'))}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Fixed 5 Prayers -->
      <div class="section-label">
        <span>${esc(t('dailyPrayersTitle'))}</span>
        <span class="badge">${esc(t('fixedBadge'))}</span>
      </div>
      <div class="habit-list">
        ${prayers.map(p => renderHabitRow(p, todayKey, true)).join('')}
      </div>

      <!-- Extra Custom / Suggested Habits -->
      <div class="section-label" style="margin-top: 20px;">
        <span>${esc(t('extraHabitsTitle'))}</span>
        <button type="button" class="btn btn-soft btn-sm" id="addHabitBtn">
          ${IC.plus}
          <span>${esc(t('addHabit'))}</span>
        </button>
      </div>
      <div class="habit-list">
        ${extras.length
          ? extras.map(h => renderHabitRow(h, todayKey, false)).join('')
          : `<div class="card empty-state">${esc(t('noExtraHabits'))}</div>`
        }
      </div>
    `;

    // Bind Home events
    $('#homeThemeQuickBtn')?.addEventListener('click', () => {
      window.Store.updateSettings({ mode: window.Store.settings.mode === 'dark' ? 'light' : 'dark' });
      applyThemeAndLang();
      renderHome();
    });
    $('#homeCityBtn')?.addEventListener('click', () => switchTab('settings'));
    $('#homeRefreshBtn')?.addEventListener('click', () => refreshPrayerTimes(true));
    $('#addHabitBtn')?.addEventListener('click', () => openAddHabitModal());

    bindHabitRowEvents(el, todayKey, () => renderHome());
  }

  function renderHabitRow(habit, dateKey, isFixedPrayer, readOnlyActions = false) {
    const l = lang();
    const entry = window.Store.getEntry(dateKey, habit.id);
    const target = Math.max(1, Number(habit.target) || 1);
    const count = Math.min(target, entry.count || (entry.completed ? target : 0));
    const pct = Math.round((count / target) * 100);
    const name = window.Store.getHabitDisplayName(habit, l);
    const timeHint = isFixedPrayer && todayTimes && todayTimes[habit.key] !== undefined && dateKey === window.fmtDateKey(new Date())
      ? window.PrayerEngine.formatTime(todayTimes[habit.key], l)
      : '';

    return `
      <div class="habit-item ${entry.completed ? 'completed' : ''}" data-habit-id="${esc(habit.id)}">
        <button type="button" class="habit-check" data-action="toggle" aria-label="${esc(name)}">
          ${IC.check}
        </button>
        <div class="habit-body" data-action="toggle">
          <p class="habit-name">${esc(name)}</p>
          <div class="habit-meta">
            ${timeHint ? `<span class="tabular">${esc(timeHint)}</span>` : ''}
            ${target > 1 ? `<span class="tabular">${count} / ${target}</span>` : `<span>${entry.completed ? esc(t('completedWord')) : esc(t('tapToComplete'))}</span>`}
          </div>
          ${target > 1 ? `<div class="counter-bar"><div class="counter-bar-fill" style="width:${pct}%"></div></div>` : ''}
        </div>
        <div class="habit-actions">
          ${target > 1 ? `
            <button type="button" class="tap-counter-btn tabular ${entry.completed ? 'done' : ''}" data-action="inc">
              ${entry.completed ? '✓ ' : '+1 · '}${count}/${target}
            </button>
            ${count > 0 ? `<button type="button" class="mini-icon-btn" data-action="reset" title="${esc(t('resetCount'))}">${IC.rotate}</button>` : ''}
          ` : ''}
          ${!isFixedPrayer && !readOnlyActions ? `
            <button type="button" class="mini-icon-btn" data-action="edit" aria-label="${esc(t('editHabit'))}">${IC.edit}</button>
            <button type="button" class="mini-icon-btn danger" data-action="delete" aria-label="${esc(t('deleteHabit'))}">${IC.trash}</button>
          ` : ''}
        </div>
      </div>
    `;
  }

  function bindHabitRowEvents(container, dateKey, rerender) {
    const all = window.Store.getAllHabitsForDay();
    $$('.habit-item', container).forEach(row => {
      const id = row.dataset.habitId;
      const habit = all.find(h => h.id === id);
      if (!habit) return;

      row.querySelectorAll('[data-action="toggle"]').forEach(btn => {
        btn.addEventListener('click', () => {
          window.Store.toggleHabit(dateKey, habit);
          if (navigator.vibrate) try { navigator.vibrate(10); } catch {}
          rerender();
        });
      });

      row.querySelector('[data-action="inc"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.Store.incrementHabit(dateKey, habit);
        if (navigator.vibrate) try { navigator.vibrate(12); } catch {}
        rerender();
      });

      row.querySelector('[data-action="reset"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.Store.resetHabitCount(dateKey, habit.id);
        rerender();
      });

      row.querySelector('[data-action="edit"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        openEditHabitModal(habit);
      });

      row.querySelector('[data-action="delete"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm(t('confirmDeleteHabit'))) {
          window.Store.deleteHabit(habit.id);
          rerender();
        }
      });
    });
  }

  function openAddHabitModal() {
    const l = lang();
    const existingIds = new Set(window.Store.state.habits.map(h => h.id));
    openModal(`
      <div class="modal-header">
        <h2 class="modal-title">${esc(t('addHabit'))}</h2>
        <button type="button" class="icon-btn" id="modalCloseBtn">${IC.close}</button>
      </div>
      <div class="field">
        <label>${esc(t('suggestionsTitle'))}</label>
        <div class="suggestions-grid">
          ${window.HABIT_SUGGESTIONS.map(sug => `
            <button type="button" class="suggestion-chip ${existingIds.has(sug.id) ? 'added' : ''}" data-sug-id="${sug.id}">
              <span>+ ${esc(l === 'ar' ? sug.ar : sug.en)}</span>
              ${sug.target > 1 ? `<span class="badge tabular">${sug.target}</span>` : ''}
            </button>
          `).join('')}
        </div>
      </div>
      <div class="divider"></div>
      <form id="manualHabitForm">
        <p style="font-size:0.86rem;font-weight:700;margin:0 0 10px;">${esc(t('manualAddTitle'))}</p>
        <div class="field">
          <label for="habitNameInput">${esc(t('habitNameLabel'))}</label>
          <input id="habitNameInput" class="input" type="text" required maxlength="80" placeholder="${esc(t('habitNamePlaceholder'))}">
        </div>
        <div class="field">
          <label for="habitTargetInput">${esc(t('habitTargetLabel'))}</label>
          <input id="habitTargetInput" class="input tabular" type="number" min="1" max="9999" value="1">
        </div>
        <div style="display:flex;gap:8px;margin-top:16px;">
          <button type="submit" class="btn btn-primary btn-block">${esc(t('save'))}</button>
          <button type="button" class="btn btn-outline" id="modalCancelBtn">${esc(t('cancel'))}</button>
        </div>
      </form>
    `);

    $('#modalCloseBtn')?.addEventListener('click', closeModal);
    $('#modalCancelBtn')?.addEventListener('click', closeModal);

    $$('[data-sug-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sug = window.HABIT_SUGGESTIONS.find(x => x.id === btn.dataset.sugId);
        if (!sug) return;
        window.Store.addHabit({
          id: sug.id,
          nameAr: sug.ar,
          nameEn: sug.en,
          target: sug.target,
          type: 'suggested'
        });
        btn.classList.add('added');
        renderHome();
      });
    });

    $('#manualHabitForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#habitNameInput').value.trim();
      const target = Math.max(1, Number($('#habitTargetInput').value) || 1);
      if (!name) return;
      window.Store.addHabit({ nameAr: name, nameEn: name, target, type: 'custom' });
      closeModal();
      renderHome();
    });
  }

  function openEditHabitModal(habit) {
    const l = lang();
    const currentName = window.Store.getHabitDisplayName(habit, l);
    openModal(`
      <div class="modal-header">
        <h2 class="modal-title">${esc(t('editHabit'))}</h2>
        <button type="button" class="icon-btn" id="modalCloseBtn">${IC.close}</button>
      </div>
      <form id="editHabitForm">
        <div class="field">
          <label for="editHabitName">${esc(t('habitNameLabel'))}</label>
          <input id="editHabitName" class="input" type="text" required maxlength="80" value="${esc(currentName)}">
        </div>
        <div class="field">
          <label for="editHabitTarget">${esc(t('habitTargetLabel'))}</label>
          <input id="editHabitTarget" class="input tabular" type="number" min="1" max="9999" value="${habit.target || 1}">
        </div>
        <div style="display:flex;gap:8px;margin-top:16px;">
          <button type="submit" class="btn btn-primary btn-block">${esc(t('save'))}</button>
          <button type="button" class="btn btn-outline" id="modalCancelBtn">${esc(t('cancel'))}</button>
        </div>
      </form>
    `);
    $('#modalCloseBtn')?.addEventListener('click', closeModal);
    $('#modalCancelBtn')?.addEventListener('click', closeModal);
    $('#editHabitForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#editHabitName').value.trim();
      const target = Math.max(1, Number($('#editHabitTarget').value) || 1);
      if (!name) return;
      window.Store.updateHabit(habit.id, { name, target });
      closeModal();
      renderHome();
    });
  }

  /* ========================================================================
     TAB 2: QURAN (المصحف الشريف 604 صفحة + التسميع + وضع الحفظ)
     ======================================================================== */
  async function renderQuran() {
    const el = $('#tab-quran');
    if (!el) return;
    const s = window.Store.settings;
    const l = lang();

    const pages = window.QuranEngine.getSpreadPages(currentQuranPage, s.twoPageSpread);
    const hasTwo = pages.length === 2;
    const surahInfo = window.QuranEngine.getSurahInfoByPage(pages[0]);
    const juzNum = window.QuranEngine.getJuzByPage(pages[0]);
    const bookmarked = window.Store.isBookmarked(currentQuranPage);

    $('#appShell').classList.toggle('wide-mushaf', hasTwo);

    el.innerHTML = `
      <div class="quran-topbar">
        <div class="quran-info-pills">
          <button type="button" class="quran-pill-btn" id="qIndexBtn">
            ${IC.list}
            <span>${esc(t('indexBtn'))}</span>
          </button>
          <button type="button" class="quran-pill-btn" id="qJumpPageBtn">
            <span class="tabular">${esc(t('pageWord'))} ${hasTwo ? `${pages[0]}–${pages[1]}` : pages[0]} / 604</span>
          </button>
          <span class="badge badge-accent tabular">${esc(t('juzWord'))} ${juzNum}</span>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="icon-btn ${bookmarked ? 'active' : ''}" id="qBookmarkBtn" aria-label="${esc(t('bookmarkAdd'))}">
            ${bookmarked ? IC.bookmarkFill : IC.bookmark}
          </button>
        </div>
      </div>

      <div class="quran-action-bar">
        <button type="button" class="quran-mode-btn ${recitationActive ? 'listening' : ''}" id="qReciteBtn">
          ${IC.mic}
          <span>${esc(recitationActive ? t('reciteStop') : t('reciteStart'))}</span>
        </button>
        <button type="button" class="quran-mode-btn ${memorizeMode ? 'active' : ''}" id="qMemorizeBtn">
          ${memorizeMode ? IC.eye : IC.eyeOff}
          <span>${esc(t('memorizeMode'))}</span>
        </button>
        <span style="margin-inline-start:auto;font-size:0.78rem;color:var(--text-muted);font-weight:600;">
          ${esc(l === 'ar' ? surahInfo.ar : surahInfo.en)}
        </span>
      </div>

      <div class="recite-status-bar ${recitationActive ? 'visible' : ''} ${recitationErrorMsg ? 'visible warn' : ''}" id="reciteStatusBar">
        <span id="reciteStatusText">
          ${recitationErrorMsg
            ? esc(recitationErrorMsg)
            : `<span class="recite-dot"></span>${esc(t('listeningNow'))}`
          }
        </span>
        <span class="badge badge-success tabular" id="reciteAccuracyBadge" style="${recitationErrorMsg ? 'display:none' : ''}">
          ${esc(t('accuracy'))}: 0%
        </span>
      </div>

      ${memorizeMode && !recitationActive && !recitationErrorMsg
        ? `<div class="recite-status-bar visible" style="background:var(--accent-soft);border-color:rgba(197,155,56,0.35);">
             <span>${esc(t('memorizeHint'))}</span>
           </div>`
        : ''
      }

      <div class="mushaf-spread ${s.twoPageSpread ? 'spread-enabled' : ''} ${hasTwo ? 'has-two' : ''}" id="mushafSpread">
        <div class="mushaf-page">
          <div class="quran-loading"><div class="spinner"></div><span>${esc(t('loadingPage'))}</span></div>
        </div>
      </div>

      <div class="quran-nav-row">
        <button type="button" class="btn btn-outline btn-sm" id="qNextPageBtn" ${Math.max(...pages) >= 604 ? 'disabled style="opacity:0.4"' : ''}>
          ${l === 'ar' ? IC.chevRight : IC.chevLeft}
          <span>${esc(t('nextPage'))}</span>
        </button>
        <span class="badge tabular">${esc(t('lastPageLabel'))}: ${currentQuranPage}</span>
        <button type="button" class="btn btn-outline btn-sm" id="qPrevPageBtn" ${Math.min(...pages) <= 1 ? 'disabled style="opacity:0.4"' : ''}>
          <span>${esc(t('prevPage'))}</span>
          ${l === 'ar' ? IC.chevLeft : IC.chevRight}
        </button>
      </div>

      <div class="honest-note">
        ${IC.info}
        <div>
          <p style="margin:0 0 6px;">${esc(t('reciteHonestNote'))}</p>
          <p style="margin:0;font-size:0.76rem;opacity:0.85;">${esc(t('tapFollowHint'))}</p>
        </div>
      </div>
    `;

    // Events
    $('#qIndexBtn')?.addEventListener('click', () => openQuranIndexModal('surahs'));
    $('#qJumpPageBtn')?.addEventListener('click', () => openQuranIndexModal('surahs', true));
    $('#qBookmarkBtn')?.addEventListener('click', () => {
      const added = window.Store.toggleBookmark(currentQuranPage, surahInfo.ar, surahInfo.n);
      showToast(added ? t('bookmarkSaved') : t('bookmarkRemoved'));
      renderQuran();
    });
    $('#qMemorizeBtn')?.addEventListener('click', () => {
      memorizeMode = !memorizeMode;
      renderQuran();
    });
    $('#qReciteBtn')?.addEventListener('click', toggleRecitation);

    $('#qNextPageBtn')?.addEventListener('click', () => turnQuranPage(hasTwo ? 2 : 1));
    $('#qPrevPageBtn')?.addEventListener('click', () => turnQuranPage(hasTwo ? -2 : -1));

    // Touch swipe for book-like page flipping
    const spreadEl = $('#mushafSpread');
    let touchStartX = null;
    let touchStartY = null;
    spreadEl?.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });
    spreadEl?.addEventListener('touchend', (e) => {
      if (touchStartX === null || touchStartY === null) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      touchStartX = touchStartY = null;
      if (Math.abs(dx) > 65 && Math.abs(dy) < 50) {
        // In Arabic RTL book: swipe right (dx > 0) turns to NEXT page
        if (dx > 0) turnQuranPage(hasTwo ? 2 : 1);
        else turnQuranPage(hasTwo ? -2 : -1);
      }
    }, { passive: true });

    // Load actual pages
    await loadAndMountMushafPages(pages);
  }

  function turnQuranPage(delta) {
    if (recitationActive) stopRecitationAndSave();
    recitationErrorMsg = '';
    let next = currentQuranPage + delta;
    next = Math.max(1, Math.min(604, next));
    if (next === currentQuranPage) return;
    currentQuranPage = next;
    window.Store.updateSettings({ lastPage: currentQuranPage });
    renderQuran();
  }

  async function loadAndMountMushafPages(pages) {
    const spreadEl = $('#mushafSpread');
    if (!spreadEl) return;
    try {
      const results = await Promise.all(pages.map(p => window.QuranEngine.getPageAyahs(p)));
      // Bail if user navigated away while loading
      if (!$('#mushafSpread')) return;
      spreadEl.innerHTML = results.map((ayahs, idx) => buildMushafPageHTML(pages[idx], ayahs)).join('');

      // Collect word elements for recitation & tap-to-reveal
      currentWordElements = $$('.q-word', spreadEl);
      window.QuranEngine.Reciter.setWordList(currentWordElements);

      currentWordElements.forEach((wordEl, idx) => {
        wordEl.addEventListener('click', () => {
          if (memorizeMode && wordEl.classList.contains('hidden-word')) {
            wordEl.classList.remove('hidden-word');
            wordEl.classList.add('revealed-word');
          }
          // Manual tap-to-follow highlight
          window.QuranEngine.Reciter.highlightIndex(idx);
        });
      });
    } catch {
      if (!$('#mushafSpread')) return;
      spreadEl.innerHTML = `
        <div class="mushaf-page">
          <div class="quran-loading">
            <p style="text-align:center;max-width:340px;">${esc(t('loadError'))}</p>
            <button type="button" class="btn btn-primary btn-sm" id="qRetryBtn">${esc(t('retry'))}</button>
          </div>
        </div>
      `;
      $('#qRetryBtn')?.addEventListener('click', () => loadAndMountMushafPages(pages));
    }
  }

  function buildMushafPageHTML(pageNum, ayahs) {
    if (!ayahs || !ayahs.length) return '';
    const first = ayahs[0];
    const juz = first.juz;
    const headerSurah = first.surah.name;
    const isFatihah = pageNum === 1;

    let bodyHTML = '';
    let lastSurah = null;

    for (const a of ayahs) {
      if (a.surah.number !== lastSurah) {
        if (a.numberInSurah === 1) {
          bodyHTML += `<div class="surah-banner">${esc(a.surah.name)}</div>`;
          if (a.surah.number !== 1 && a.surah.number !== 9) {
            bodyHTML += `<div class="bismillah-line">بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ</div>`;
          }
        }
        lastSurah = a.surah.number;
      }
      const cleanText = window.QuranEngine.stripLeadingBasmalah(a);
      const words = cleanText.split(/\s+/).filter(Boolean);
      const wordSpans = words.map(w =>
        `<span class="q-word ${memorizeMode ? 'hidden-word' : ''}">${esc(w)}</span>`
      ).join(' ');
      bodyHTML += `${wordSpans} <span class="ayah-end">${window.toArabicDigits(a.numberInSurah)}</span> `;
    }

    return `
      <article class="mushaf-page ${memorizeMode ? 'memorize-mode' : ''}" data-page="${pageNum}">
        <div class="mushaf-page-frame">
          <div class="mushaf-header">
            <span>${esc(t('juzWord'))} ${window.toArabicDigits(juz)}</span>
            <span>${esc(headerSurah)}</span>
          </div>
          <div class="mushaf-text ${isFatihah ? 'fatihah-page' : ''}">${bodyHTML}</div>
          <div class="mushaf-footer">
            <span class="page-num-pill tabular">${window.toArabicDigits(pageNum)}</span>
          </div>
        </div>
      </article>
    `;
  }

  function updateReciteUI() {
    const btn = $('#qReciteBtn');
    if (btn) {
      btn.classList.toggle('listening', recitationActive);
      const span = btn.querySelector('span');
      if (span) span.textContent = recitationActive ? t('reciteStop') : t('reciteStart');
    }
    const bar = $('#reciteStatusBar');
    const txt = $('#reciteStatusText');
    const badge = $('#reciteAccuracyBadge');
    if (bar && txt) {
      bar.classList.toggle('visible', recitationActive || !!recitationErrorMsg);
      bar.classList.toggle('warn', !!recitationErrorMsg);
      txt.innerHTML = recitationErrorMsg
        ? esc(recitationErrorMsg)
        : `<span class="recite-dot"></span>${esc(t('listeningNow'))}`;
    }
    if (badge) {
      badge.style.display = recitationErrorMsg ? 'none' : 'inline-flex';
    }
  }

  function toggleRecitation() {
    if (recitationActive) {
      stopRecitationAndSave();
      return;
    }
    recitationErrorMsg = '';
    const started = window.QuranEngine.Reciter.start({
      onStatus: (status) => {
        recitationActive = (status === 'listening');
        updateReciteUI();
      },
      onUpdate: (stats) => {
        const badge = $('#reciteAccuracyBadge');
        if (badge) {
          badge.style.display = 'inline-flex';
          badge.textContent = `${t('accuracy')}: ${stats.accuracy}% · ${stats.matched} ${t('wordsMatched')}`;
        }
      },
      onError: (err) => {
        recitationActive = false;
        recitationErrorMsg = (err === 'unsupported') ? t('micNotSupported') : t('micDenied');
        updateReciteUI();
      }
    });
    if (started) {
      recitationActive = true;
      updateReciteUI();
    }
  }

  function stopRecitationAndSave() {
    const { wasActive, stats } = window.QuranEngine.Reciter.stop(false);
    recitationActive = false;
    if (wasActive && stats.attempted > 0) {
      const info = window.QuranEngine.getSurahInfoByPage(currentQuranPage);
      window.Store.addRecitationSession({
        page: currentQuranPage,
        surahName: info ? info.ar : `${t('pageWord')} ${currentQuranPage}`,
        accuracy: stats.accuracy,
        matched: stats.matched,
        total: stats.total
      });
      showToast(`${t('sessionSaved')} (${stats.accuracy}%)`);
    }
    updateReciteUI();
  }

  function openQuranIndexModal(subTab = 'surahs', focusPageInput = false) {
    const l = lang();
    const surahs = window.QURAN_SURAHS || [];
    const juzPages = window.QURAN_JUZ_PAGES || [];
    const bookmarks = window.Store.state.bookmarks || [];

    const draw = (tab, query = '') => {
      let body = '';
      if (tab === 'surahs') {
        const filtered = surahs.filter(s => {
          if (!query) return true;
          const q = query.trim().toLowerCase();
          return s.ar.includes(q) || s.en.toLowerCase().includes(q) || String(s.n) === q;
        });
        body = `
          <div class="field" style="margin-top:10px;">
            <input id="surahSearchInput" class="input" type="search" value="${esc(query)}" placeholder="${l === 'ar' ? 'ابحث باسم السورة أو رقمها…' : 'Search surah name or number…'}">
          </div>
          <div style="max-height:46dvh;overflow-y:auto;">
            ${filtered.map(s => `
              <button type="button" class="surah-list-item" data-jump-page="${s.p}">
                <div style="display:flex;align-items:center;gap:10px;">
                  <span class="surah-num-badge tabular">${s.n}</span>
                  <div>
                    <div style="font-weight:700;font-size:0.95rem;">${esc(l === 'ar' ? s.ar : s.en)}</div>
                    <div style="font-size:0.75rem;color:var(--text-muted);">${esc(s.r === 'Meccan' ? t('meccan') : t('medinan'))} · ${s.a} ${esc(t('ayahsCount'))}</div>
                  </div>
                </div>
                <span class="badge tabular">${esc(t('pageWord'))} ${s.p}</span>
              </button>
            `).join('')}
          </div>
        `;
      } else if (tab === 'juz') {
        body = `
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px;max-height:48dvh;overflow-y:auto;">
            ${juzPages.map((p, idx) => `
              <button type="button" class="btn btn-outline btn-sm" style="flex-direction:column;padding:10px 6px;" data-jump-page="${p}">
                <span class="tabular" style="font-weight:700;">${esc(t('juzWord'))} ${idx + 1}</span>
                <span class="tabular" style="font-size:0.72rem;color:var(--text-muted);">${esc(t('pageWord'))} ${p}</span>
              </button>
            `).join('')}
          </div>
        `;
      } else {
        body = bookmarks.length
          ? `<div style="margin-top:12px;max-height:48dvh;overflow-y:auto;">
              ${bookmarks.map(bm => `
                <div class="surah-list-item">
                  <button type="button" style="flex:1;text-align:start;" data-jump-page="${bm.page}">
                    <div style="font-weight:700;">${esc(bm.surahName)}</div>
                    <div style="font-size:0.76rem;color:var(--text-muted);" class="tabular">${esc(t('pageWord'))} ${bm.page}</div>
                  </button>
                  <button type="button" class="mini-icon-btn danger" data-del-bm="${bm.page}">${IC.trash}</button>
                </div>
              `).join('')}
            </div>`
          : `<div class="empty-state">${esc(t('noBookmarks'))}</div>`;
      }

      openModal(`
        <div class="modal-header">
          <h2 class="modal-title">${esc(t('indexBtn'))}</h2>
          <button type="button" class="icon-btn" id="modalCloseBtn">${IC.close}</button>
        </div>
        <form id="jumpPageForm" style="display:flex;gap:8px;margin-bottom:12px;">
          <input id="jumpPageInput" class="input tabular" type="number" min="1" max="604" value="${currentQuranPage}" placeholder="${esc(t('goToPageLabel'))}">
          <button type="submit" class="btn btn-primary btn-sm">${esc(t('goBtn'))}</button>
        </form>
        <div class="segmented" style="width:100%;">
          <button type="button" class="seg-btn ${tab === 'surahs' ? 'active' : ''}" data-idx-tab="surahs">${esc(t('surahsTab'))}</button>
          <button type="button" class="seg-btn ${tab === 'juz' ? 'active' : ''}" data-idx-tab="juz">${esc(t('juzTab'))}</button>
          <button type="button" class="seg-btn ${tab === 'bookmarks' ? 'active' : ''}" data-idx-tab="bookmarks">${esc(t('bookmarksTab'))} (${bookmarks.length})</button>
        </div>
        ${body}
      `);

      $('#modalCloseBtn')?.addEventListener('click', closeModal);
      $('#jumpPageForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const p = Math.max(1, Math.min(604, Number($('#jumpPageInput').value) || 1));
        currentQuranPage = p;
        window.Store.updateSettings({ lastPage: p });
        closeModal();
        renderQuran();
      });
      $$('[data-idx-tab]').forEach(b => b.addEventListener('click', () => draw(b.dataset.idxTab, '')));
      $$('[data-jump-page]').forEach(b => b.addEventListener('click', () => {
        const p = Number(b.dataset.jumpPage) || 1;
        currentQuranPage = p;
        window.Store.updateSettings({ lastPage: p });
        closeModal();
        renderQuran();
      }));
      $$('[data-del-bm]').forEach(b => b.addEventListener('click', () => {
        window.Store.toggleBookmark(Number(b.dataset.delBm));
        draw('bookmarks');
      }));
      $('#surahSearchInput')?.addEventListener('input', (e) => {
        const val = e.target.value;
        draw('surahs', val);
        const inp = $('#surahSearchInput');
        if (inp) { inp.focus(); inp.setSelectionRange(val.length, val.length); }
      });
      if (focusPageInput) {
        setTimeout(() => { $('#jumpPageInput')?.select(); }, 60);
        focusPageInput = false;
      }
    };

    draw(subTab, '');
  }

  /* ========================================================================
     TAB 3: HISTORY (سجلّي)
     ======================================================================== */
  function renderHistory() {
    const el = $('#tab-history');
    if (!el) return;
    const l = lang();
    const todayKey = window.fmtDateKey(new Date());

    // Compute 30-day average
    let sumPct = 0;
    const dTemp = new Date();
    for (let i = 0; i < 30; i++) {
      sumPct += window.Store.getDayStats(window.fmtDateKey(dTemp)).pct;
      dTemp.setDate(dTemp.getDate() - 1);
    }
    const avg30 = Math.round(sumPct / 30);
    const streak = window.Store.getStreak();
    const sessions = window.Store.state.recitation_sessions || [];

    // Calendar grid for (histYear, histMonth)
    const firstOfMonth = new Date(histYear, histMonth, 1);
    const daysInMonth = new Date(histYear, histMonth + 1, 0).getDate();
    const startDow = firstOfMonth.getDay(); // 0 = Sun
    const monthTitle = new Intl.DateTimeFormat(l === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US', { month: 'long', year: 'numeric' }).format(firstOfMonth);

    let cells = '';
    for (let i = 0; i < startDow; i++) cells += `<div class="cal-day empty"></div>`;
    for (let day = 1; day <= daysInMonth; day++) {
      const dt = new Date(histYear, histMonth, day);
      const key = window.fmtDateKey(dt);
      const st = window.Store.getDayStats(key);
      const isFuture = key > todayKey;
      const cls = st.pct >= 80 ? 'pct-high' : (st.pct >= 40 ? 'pct-mid' : (st.pct > 0 ? 'pct-low' : ''));
      cells += `
        <button type="button" class="cal-day ${cls} ${isFuture ? 'future' : ''} ${key === selectedHistDateKey ? 'selected' : ''}" data-cal-key="${key}">
          <span class="tabular">${day}</span>
          ${st.done > 0 ? `<span class="cal-day-pct tabular">${st.pct}%</span>` : ''}
        </button>
      `;
    }

    const selDate = window.parseDateKey(selectedHistDateKey);
    const selStats = window.Store.getDayStats(selectedHistDateKey);
    const allHabits = window.Store.getAllHabitsForDay();
    const selLabel = selectedHistDateKey === todayKey
      ? `${t('todayWord')} · ${window.fmtGregorian(selDate, l)}`
      : window.fmtGregorian(selDate, l);

    el.innerHTML = `
      <header class="page-header">
        <div>
          <h1 class="page-title">${esc(t('navHistory'))}</h1>
          <p class="page-subtitle">${esc(t('historySubtitle'))}</p>
        </div>
      </header>

      <div class="stats-grid">
        <div class="stat-tile">
          <div class="stat-value tabular">${avg30}%</div>
          <div class="stat-label">${esc(t('statAvg'))}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-value tabular">${streak}</div>
          <div class="stat-label">${esc(t('statStreak'))}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-value tabular">${sessions.length}</div>
          <div class="stat-label">${esc(t('statSessions'))}</div>
        </div>
      </div>

      <div class="card">
        <div class="month-nav">
          <button type="button" class="icon-btn" id="calPrevBtn">${l === 'ar' ? IC.chevRight : IC.chevLeft}</button>
          <h2 class="card-title">${esc(monthTitle)}</h2>
          <button type="button" class="icon-btn" id="calNextBtn">${l === 'ar' ? IC.chevLeft : IC.chevRight}</button>
        </div>
        <div class="calendar-grid">
          ${window.I18N[l].dows.map(d => `<div class="cal-dow">${esc(d)}</div>`).join('')}
          ${cells}
        </div>
      </div>

      <div class="card" id="histDayEditor">
        <div class="card-header">
          <div>
            <h2 class="card-title">${esc(t('dayDetailsTitle'))}</h2>
            <p class="card-subtitle">${esc(selLabel)}</p>
          </div>
          <span class="badge badge-primary tabular" style="font-size:0.86rem;padding:6px 12px;">
            ${selStats.pct}% (${selStats.done}/${selStats.total})
          </span>
        </div>
        <p style="font-size:0.78rem;color:var(--text-muted);margin:0 0 12px;">${esc(t('editDayHint'))}</p>
        <div class="habit-list">
          ${allHabits.map(h => renderHabitRow(h, selectedHistDateKey, h.type === 'prayer', true)).join('')}
        </div>
      </div>

      <div class="card">
        <h2 class="card-title" style="margin-bottom:12px;">${esc(t('recitationHistoryTitle'))}</h2>
        ${sessions.length
          ? sessions.slice(0, 15).map(rec => `
              <div class="history-list-item">
                <div>
                  <div style="font-weight:700;font-size:0.9rem;">${esc(rec.surahName)} · <span class="tabular">${esc(t('pageWord'))} ${rec.page}</span></div>
                  <div style="font-size:0.75rem;color:var(--text-muted);">${new Date(rec.date).toLocaleString(l === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })}</div>
                </div>
                <span class="badge badge-success tabular">${rec.accuracy}%</span>
              </div>
            `).join('')
          : `<div class="empty-state">${esc(t('noRecitationSessions'))}</div>`
        }
      </div>
    `;

    $('#calPrevBtn')?.addEventListener('click', () => {
      histMonth--;
      if (histMonth < 0) { histMonth = 11; histYear--; }
      renderHistory();
    });
    $('#calNextBtn')?.addEventListener('click', () => {
      histMonth++;
      if (histMonth > 11) { histMonth = 0; histYear++; }
      renderHistory();
    });
    $$('[data-cal-key]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedHistDateKey = btn.dataset.calKey;
        renderHistory();
        $('#histDayEditor')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });

    bindHabitRowEvents($('#histDayEditor'), selectedHistDateKey, () => renderHistory());
  }

  /* ========================================================================
     TAB 4: SETTINGS (الإعدادات)
     ======================================================================== */
  function renderSettings() {
    const el = $('#tab-settings');
    if (!el) return;
    const s = window.Store.settings;
    const l = lang();

    const themeList = [
      { key: 'emerald', color: '#0B6B52' },
      { key: 'gold', color: '#996A22' },
      { key: 'blue', color: '#145B7A' },
      { key: 'burgundy', color: '#7B2E3E' },
      { key: 'olive', color: '#4A6634' }
    ];

    el.innerHTML = `
      <header class="page-header">
        <div>
          <h1 class="page-title">${esc(t('navSettings'))}</h1>
          <p class="page-subtitle">${esc(t('settingsSubtitle'))}</p>
        </div>
      </header>

      <!-- Account & Backup -->
      <div class="settings-group-title">${esc(t('grpAccount'))}</div>
      <div class="settings-group">
        <div class="setting-row vertical">
          <div>
            <div class="setting-label">${esc(t('nameLabel'))}</div>
          </div>
          <input id="setDisplayName" class="input" type="text" maxlength="40" value="${esc(s.name)}" placeholder="${esc(t('namePlaceholder'))}">
        </div>
        <div id="supabaseAccount"></div>
        <div class="setting-row vertical">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-soft btn-sm" id="exportBackupBtn">${IC.download}<span>${esc(t('backupExport'))}</span></button>
            <button type="button" class="btn btn-outline btn-sm" id="importBackupBtn">${IC.upload}<span>${esc(t('backupImport'))}</span></button>
            <input type="file" id="importBackupFile" accept="application/json" class="sr-only">
          </div>
          <div class="honest-note" style="margin-top:4px;">${IC.info}<span>${esc(t('honestStorageNote'))}</span></div>
        </div>
      </div>

      <!-- Appearance & Themes -->
      <div class="settings-group-title">${esc(t('grpAppearance'))}</div>
      <div class="settings-group">
        <div class="setting-row vertical">
          <div class="setting-label">${esc(t('themeLabel'))}</div>
          <div class="theme-grid">
            ${themeList.map(th => `
              <button type="button" class="theme-swatch ${s.theme === th.key ? 'active' : ''}" data-theme-pick="${th.key}">
                <span class="swatch-dot" style="background:${th.color}"></span>
                <span>${esc(t('themes')[th.key])}</span>
              </button>
            `).join('')}
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-label">${esc(t('modeLabel'))}</div>
          <div class="segmented">
            <button type="button" class="seg-btn ${s.mode === 'light' ? 'active' : ''}" data-mode-pick="light">${esc(t('modeLight'))}</button>
            <button type="button" class="seg-btn ${s.mode === 'dark' ? 'active' : ''}" data-mode-pick="dark">${esc(t('modeDark'))}</button>
          </div>
        </div>
        <div class="setting-row vertical">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="setting-label">${esc(t('quranFontSizeLabel'))}</span>
            <span class="badge badge-primary tabular" id="fontSizeVal">${s.quranFontSize || 30}px</span>
          </div>
          <input type="range" min="20" max="44" step="1" value="${s.quranFontSize || 30}" class="range-input" id="setFontSizeRange">
          <div class="font-preview">بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ</div>
        </div>
      </div>

      <!-- Language -->
      <div class="settings-group-title">${esc(t('grpLanguage'))}</div>
      <div class="settings-group">
        <div class="setting-row">
          <div class="setting-label">${esc(t('langLabel'))}</div>
          <div class="segmented">
            <button type="button" class="seg-btn ${s.lang === 'ar' ? 'active' : ''}" data-lang-pick="ar">${esc(t('langAr'))}</button>
            <button type="button" class="seg-btn ${s.lang === 'en' ? 'active' : ''}" data-lang-pick="en">${esc(t('langEn'))}</button>
          </div>
        </div>
      </div>

      <!-- Prayer Times -->
      <div class="settings-group-title">${esc(t('grpPrayer'))}</div>
      <div class="settings-group">
        <div class="setting-row vertical">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="setting-label">${esc(t('cityLabel'))}</span>
            <button type="button" class="btn btn-soft btn-sm" id="useGpsBtn">${IC.pin}<span>${esc(t('useGpsBtn'))}</span></button>
          </div>
          <select id="setCitySelect" class="select">
            ${s.cityId === 'custom' ? `<option value="custom" selected>${esc(getCityDisplay())} (${s.lat.toFixed(2)}, ${s.lng.toFixed(2)})</option>` : ''}
            ${window.PRAYER_CITIES.map(c => `<option value="${c.id}" ${s.cityId === c.id ? 'selected' : ''}>${esc(l === 'ar' ? c.ar : c.en)}</option>`).join('')}
          </select>
        </div>
        <div class="setting-row vertical">
          <span class="setting-label">${esc(t('methodLabel'))}</span>
          <select id="setMethodSelect" class="select">
            ${Object.keys(window.PRAYER_METHODS).map(mk => `<option value="${mk}" ${s.method === mk ? 'selected' : ''}>${esc(t('methods')[mk])}</option>`).join('')}
          </select>
        </div>
        <div class="setting-row">
          <div class="setting-label">${esc(t('showSunriseLabel'))}</div>
          <button type="button" class="switch ${s.showSunrise ? 'on' : ''}" id="switchSunrise" role="switch" aria-checked="${s.showSunrise}"></button>
        </div>
        <div class="setting-row vertical">
          <span class="setting-label">${esc(t('offsetsLabel'))}</span>
          <div class="offset-grid">
            ${['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'].map(pk => {
              const v = Number(s.offsets?.[pk] || 0);
              return `
                <div class="offset-item">
                  <span>${esc(t(pk))}</span>
                  <div class="stepper">
                    <button type="button" data-off-key="${pk}" data-off-d="-1">−</button>
                    <span class="tabular">${v > 0 ? '+' + v : v}</span>
                    <button type="button" data-off-key="${pk}" data-off-d="1">+</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          <p class="setting-desc" style="margin-top:4px;">${esc(t('autoRefreshNote'))}</p>
        </div>
      </div>

      <!-- Iqamah (used by Android home-screen widgets) -->
      <div class="settings-group" style="margin-top:-6px;">
        <div class="setting-row vertical">
          <span class="setting-label">${esc(t('iqamahLabel'))}</span>
          <div class="offset-grid">
            ${['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].map(pk => {
              const v = Number(s.iqamah?.[pk] ?? { fajr: 20, dhuhr: 15, asr: 15, maghrib: 10, isha: 15 }[pk]);
              return `
                <div class="offset-item">
                  <span>${esc(t(pk))}</span>
                  <div class="stepper">
                    <button type="button" data-iqamah-key="${pk}" data-iqamah-d="-1">−</button>
                    <span class="tabular">${v}</span>
                    <button type="button" data-iqamah-key="${pk}" data-iqamah-d="1">+</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          <p class="setting-desc" style="margin-top:4px;">${esc(t('iqamahDesc'))}</p>
        </div>
      </div>

      <!-- Notifications -->
      <div class="settings-group-title">${esc(t('grpNotifications'))}</div>
      <div class="settings-group">
        <div class="setting-row">
          <div class="setting-label">${esc(t('notifEnableLabel'))}</div>
          <button type="button" class="switch ${s.notificationsEnabled ? 'on' : ''}" id="switchNotif" role="switch" aria-checked="${s.notificationsEnabled}"></button>
        </div>
        <div class="setting-row vertical">
          <p class="setting-desc" style="margin:0 0 8px;">${esc(t('notifPerPrayerDesc'))}</p>
          ${['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].map(pk => {
            const cfg = (s.prayerNotifications || {})[pk] || {};
            const row = (kind, labelKey, enabled, before) => `
              <div class="notif-prayer-row ${enabled ? '' : 'disabled'}">
                <span>${esc(t(labelKey))}</span>
                <span class="notif-prayer-controls">
                  <span class="stepper">
                    <button type="button" data-notif-step="${pk}:${kind}:-1" aria-label="-">−</button>
                    <span class="tabular notif-min-label">${before > 0 ? `${esc(t('notifBeforeWord'))} ${before} ${esc(t('minutesWord'))}` : esc(t('notifAtTimeWord'))}</span>
                    <button type="button" data-notif-step="${pk}:${kind}:1" aria-label="+">+</button>
                  </span>
                  <button type="button" class="switch ${enabled ? 'on' : ''}" data-notif-toggle="${pk}:${kind}" role="switch" aria-checked="${!!enabled}"></button>
                </span>
              </div>`;
            return `
            <div class="notif-prayer">
              <div class="notif-prayer-name">${esc(t(pk))}</div>
              ${row('adhan', 'notifAdhanLabel', cfg.adhanEnabled !== false, Number(cfg.adhanBeforeMin) || 0)}
              ${row('iqamah', 'notifIqamahLabel', cfg.iqamahEnabled !== false, Number(cfg.iqamahBeforeMin) || 0)}
            </div>`;
          }).join('')}
          ${isAndroidApp() && window.AndroidBridge?.exactAlarmStatus?.() === 'denied' ? `
          <div class="honest-note" style="margin-top:4px;">${IC.info}<span>${esc(t('notifExactAlarmNote'))}</span></div>
          <button type="button" class="btn btn-soft btn-sm" id="exactAlarmBtn" style="align-self:flex-start;margin-top:6px;">${IC.bell}<span>${esc(t('notifExactAlarmBtn'))}</span></button>` : ''}
        </div>
        <div class="setting-row vertical">
          <button type="button" class="btn btn-soft btn-sm" id="testNotifBtn" style="align-self:flex-start;">${IC.bell}<span>${esc(t('notifTestBtn'))}</span></button>
          <div class="honest-note" style="margin-top:4px;">${IC.info}<span>${esc(t(isAndroidApp() ? 'notifHonestNoteAndroid' : 'notifHonestNote'))}</span></div>
        </div>
      </div>

      <!-- Quran Settings -->
      <div class="settings-group-title">${esc(t('grpQuran'))}</div>
      <div class="settings-group">
        <div class="setting-row">
          <div>
            <div class="setting-label">${esc(t('twoPageLabel'))}</div>
            <div class="setting-desc">${esc(t('twoPageDesc'))}</div>
          </div>
          <button type="button" class="switch ${s.twoPageSpread ? 'on' : ''}" id="switchSpread" role="switch" aria-checked="${s.twoPageSpread}"></button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">${esc(t('offlineQuranLabel'))}</div>
            <div class="setting-desc tabular" id="offlineQuranStatus">
              ${cachedQuranPagesCount >= 604 ? esc(t('quranAlreadyOffline')) : `${cachedQuranPagesCount} / 604 ${esc(t('pageWord'))}`}
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="downloadQuranBtn" ${downloadingQuran || cachedQuranPagesCount >= 604 ? 'disabled style="opacity:0.6"' : ''}>
            ${IC.download}
            <span>${downloadingQuran ? esc(t('downloadingQuran')) : (cachedQuranPagesCount >= 604 ? '✓' : esc(t('downloadOfflineBtn')))}</span>
          </button>
        </div>
      </div>

      ${isAndroidApp() ? '' : `
      <!-- Add to iPhone Home Screen (web only; removed in Android app) -->
      <div class="settings-group-title">${esc(t('grpInstall'))}</div>
      <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div style="flex:1;min-width:200px;">
          <h3 style="margin:0 0 4px;font-size:0.96rem;">${esc(t('installCardTitle'))}</h3>
          <p style="margin:0;font-size:0.8rem;color:var(--text-secondary);">${esc(t('installCardDesc'))}</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="showInstallGuideBtn">${IC.phone}<span>${esc(t('showGuideBtn'))}</span></button>
      </div>`}
    `;

    // Supabase account & cross-device sync (optional; local-only until configured)
    window.SupabaseSync?.mount($('#supabaseAccount'), { t, esc, lang: l, toast: showToast });

    // Bind Settings Events
    $('#setDisplayName')?.addEventListener('input', (e) => {
      window.Store.updateSettings({ name: e.target.value });
    });

    $$('[data-theme-pick]').forEach(btn => btn.addEventListener('click', () => {
      window.Store.updateSettings({ theme: btn.dataset.themePick });
      applyThemeAndLang();
      renderSettings();
    }));

    $$('[data-mode-pick]').forEach(btn => btn.addEventListener('click', () => {
      window.Store.updateSettings({ mode: btn.dataset.modePick });
      applyThemeAndLang();
      renderSettings();
    }));

    $$('[data-lang-pick]').forEach(btn => btn.addEventListener('click', () => {
      window.Store.updateSettings({ lang: btn.dataset.langPick });
      applyThemeAndLang();
      renderSettings();
    }));

    $('#setFontSizeRange')?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      window.Store.updateSettings({ quranFontSize: val });
      document.documentElement.style.setProperty('--quran-font-size', `${val}px`);
      const badge = $('#fontSizeVal');
      if (badge) badge.textContent = `${val}px`;
    });

    $('#setCitySelect')?.addEventListener('change', (e) => {
      const city = window.PRAYER_CITIES.find(c => c.id === e.target.value);
      if (!city) return;
      window.Store.updateSettings({
        cityId: city.id,
        cityNameAr: city.ar,
        cityNameEn: city.en,
        lat: city.lat,
        lng: city.lng,
        tz: city.tz
      });
      loadPrayerTimesSync();
      refreshPrayerTimes(true);
    });

    $('#useGpsBtn')?.addEventListener('click', () => {
      if (!navigator.geolocation) return showToast(t('gpsError'));
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          window.Store.updateSettings({
            cityId: 'custom',
            cityNameAr: 'موقعي الحالي',
            cityNameEn: 'My Location',
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            tz: -new Date().getTimezoneOffset() / 60
          });
          loadPrayerTimesSync();
          refreshPrayerTimes(false);
          showToast(t('gpsSuccess'));
          renderSettings();
        },
        () => showToast(t('gpsError')),
        { timeout: 8000 }
      );
    });

    $('#setMethodSelect')?.addEventListener('change', (e) => {
      window.Store.updateSettings({ method: e.target.value });
      loadPrayerTimesSync();
      refreshPrayerTimes(true);
    });

    $('#switchSunrise')?.addEventListener('click', () => {
      window.Store.updateSettings({ showSunrise: !window.Store.settings.showSunrise });
      renderSettings();
    });

    $$('[data-off-key]').forEach(btn => btn.addEventListener('click', () => {
      const pk = btn.dataset.offKey;
      const delta = Number(btn.dataset.offD);
      const curOffsets = { ...(window.Store.settings.offsets || {}) };
      curOffsets[pk] = Math.max(-60, Math.min(60, (Number(curOffsets[pk]) || 0) + delta));
      window.Store.updateSettings({ offsets: curOffsets });
      loadPrayerTimesSync();
      renderSettings();
    }));

    $$('[data-iqamah-key]').forEach(btn => btn.addEventListener('click', () => {
      const pk = btn.dataset.iqamahKey;
      const delta = Number(btn.dataset.iqamahD);
      const cur = { fajr: 20, dhuhr: 15, asr: 15, maghrib: 10, isha: 15, ...(window.Store.settings.iqamah || {}) };
      cur[pk] = Math.max(0, Math.min(90, (Number(cur[pk]) || 0) + delta));
      window.Store.updateSettings({ iqamah: cur });
      renderSettings();
    }));

    $('#switchNotif')?.addEventListener('click', async () => {
      const nextVal = !window.Store.settings.notificationsEnabled;
      if (nextVal && 'Notification' in window) {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          showToast(t('notifDenied'));
          return;
        }
        showToast(t('notifEnabled'));
      }
      window.Store.updateSettings({ notificationsEnabled: nextVal });
      renderSettings();
    });

    const patchPrayerNotif = (pk, kind, patch) => {
      const cur = JSON.parse(JSON.stringify(window.Store.settings.prayerNotifications || {}));
      cur[pk] = { adhanEnabled: true, adhanBeforeMin: 10, iqamahEnabled: true, iqamahBeforeMin: 0, ...(cur[pk] || {}) };
      Object.assign(cur[pk], patch);
      window.Store.updateSettings({ prayerNotifications: cur });
      renderSettings();
    };
    $$('[data-notif-toggle]').forEach(btn => btn.addEventListener('click', async () => {
      const [pk, kind] = btn.dataset.notifToggle.split(':');
      const cfg = (window.Store.settings.prayerNotifications || {})[pk] || {};
      const field = kind === 'adhan' ? 'adhanEnabled' : 'iqamahEnabled';
      const nextVal = cfg[field] === false;
      if (nextVal && !window.Store.settings.notificationsEnabled && 'Notification' in window) {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') { showToast(t('notifDenied')); return; }
        window.Store.updateSettings({ notificationsEnabled: true });
      }
      patchPrayerNotif(pk, kind, { [field]: nextVal });
    }));
    $$('[data-notif-step]').forEach(btn => btn.addEventListener('click', () => {
      const [pk, kind, d] = btn.dataset.notifStep.split(':');
      const cfg = (window.Store.settings.prayerNotifications || {})[pk] || {};
      const field = kind === 'adhan' ? 'adhanBeforeMin' : 'iqamahBeforeMin';
      const next = Math.max(0, Math.min(60, (Number(cfg[field]) || 0) + Number(d)));
      patchPrayerNotif(pk, kind, { [field]: next });
    }));
    $('#exactAlarmBtn')?.addEventListener('click', () => {
      try { window.AndroidBridge?.openExactAlarmSettings?.(); } catch { /* ignore */ }
    });

    $('#testNotifBtn')?.addEventListener('click', async () => {
      if ('Notification' in window) {
        if (Notification.permission === 'default') await Notification.requestPermission();
        if (Notification.permission === 'granted') {
          new Notification(t('appName'), { body: t('notifTestBody'), icon: './icons/icon-192.png' });
          return;
        }
      }
      showToast(t('notifTestBody'));
    });

    $('#switchSpread')?.addEventListener('click', () => {
      window.Store.updateSettings({ twoPageSpread: !window.Store.settings.twoPageSpread });
      renderSettings();
    });

    $('#downloadQuranBtn')?.addEventListener('click', async () => {
      if (downloadingQuran) return;
      downloadingQuran = true;
      renderSettings();
      try {
        const count = await window.QuranEngine.downloadFullQuran((pct) => {
          const st = $('#offlineQuranStatus');
          if (st) st.textContent = `${t('downloadingQuran')} ${pct}%`;
        });
        cachedQuranPagesCount = count || 604;
        showToast(t('quranDownloaded'));
      } catch {
        showToast(t('loadError'));
      } finally {
        downloadingQuran = false;
        renderSettings();
      }
    });

    $('#exportBackupBtn')?.addEventListener('click', () => {
      const data = window.Store.exportBackup();
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ibadati-backup-${window.fmtDateKey(new Date())}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(t('backupDone'));
    });

    $('#importBackupBtn')?.addEventListener('click', () => $('#importBackupFile')?.click());
    $('#importBackupFile')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          window.Store.importBackup(String(reader.result));
          applyThemeAndLang();
          loadPrayerTimesSync();
          showToast(t('backupRestored'));
          renderSettings();
        } catch {
          showToast(t('backupError'));
        }
      };
      reader.readAsText(file);
    });

    $('#showInstallGuideBtn')?.addEventListener('click', openInstallGuideModal);
  }

  function openInstallGuideModal() {
    openModal(`
      <div class="modal-header">
        <h2 class="modal-title">${esc(t('installCardTitle'))}</h2>
        <button type="button" class="icon-btn" id="modalCloseBtn">${IC.close}</button>
      </div>
      ${window.I18N[lang()].installSteps.map((st, i) => `
        <div class="install-step">
          <span class="install-step-num tabular">${i + 1}</span>
          <div style="font-size:0.9rem;line-height:1.6;">${st}</div>
        </div>
      `).join('')}
      <div class="honest-note">${IC.info}<span>${esc(t('installNote'))}</span></div>
      <button type="button" class="btn btn-primary btn-block" id="modalOkBtn" style="margin-top:14px;">${esc(t('close'))}</button>
    `);
    $('#modalCloseBtn')?.addEventListener('click', closeModal);
    $('#modalOkBtn')?.addEventListener('click', closeModal);
  }

  /* ========================================================================
     Tab Navigation & Lifecycle
     ======================================================================== */
  function switchTab(tab) {
    if (activeTab === 'quran' && tab !== 'quran' && recitationActive) {
      stopRecitationAndSave();
    }
    activeTab = tab;
    $$('.tab-btn').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tab));
    $$('.tab-panel').forEach(panel => panel.classList.toggle('active', panel.id === `tab-${tab}`));
    $('#appShell').classList.toggle('wide-mushaf', tab === 'quran' && window.Store.settings.twoPageSpread && window.innerWidth >= 768);

    if (tab === 'home') renderHome();
    else if (tab === 'quran') renderQuran();
    else if (tab === 'history') renderHistory();
    else if (tab === 'settings') {
      window.QuranEngine.getCachedCount().then(c => {
        cachedQuranPagesCount = c;
        const st = $('#offlineQuranStatus');
        if (st && activeTab === 'settings') {
          st.textContent = c >= 604 ? t('quranAlreadyOffline') : `${c} / 604 ${t('pageWord')}`;
        }
      });
      renderSettings();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function init() {
    applyThemeAndLang();
    loadPrayerTimesSync();
    renderHome();

    // Register bottom nav tabs
    $$('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Close modal when clicking backdrop
    $('#modalBackdrop')?.addEventListener('click', (e) => {
      if (e.target === $('#modalBackdrop')) closeModal();
    });

    // Update two-page spread smoothly on resize/orientation change
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (activeTab === 'quran') renderQuran();
      }, 180);
    });

    // When newer cloud data arrives, refresh theme, times and the open tab
    window.addEventListener('ibadati:cloud-applied', () => {
      currentQuranPage = window.Store.settings.lastPage || 1;
      applyThemeAndLang();
      loadPrayerTimesSync();
      if (activeTab === 'home') renderHome();
      else if (activeTab === 'quran') renderQuran();
      else if (activeTab === 'history') renderHistory();
      else if (activeTab === 'settings') renderSettings();
    });

    // Keep Android home-screen widgets in sync with any local change
    // (habits, settings incl. iqamah, last Quran page, prayer cache).
    window.addEventListener('ibadati:state-changed', scheduleWidgetPush);
    window.addEventListener('ibadati:cloud-applied', scheduleWidgetPush);
    // Deep link from a widget tap (native bridge dispatches this event).
    window.addEventListener('ibadati:open-tab', (e) => {
      const tab = e.detail;
      if (['home', 'quran', 'history', 'settings'].includes(tab)) switchTab(tab);
    });
    scheduleWidgetPush();

    // Start live prayer countdown + auto refresh check
    countdownTimer = setInterval(checkScheduledRefreshAndAlerts, 1000);

    // Silent background online prayer time sync
    refreshPrayerTimes(false);

    // Register Service Worker for offline PWA
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
