/* ==========================================================================
   تطبيق «عبادتي» — إدارة الحالة والحفظ التلقائي والنسخ الاحتياطي
   مطابق لنموذج البيانات في المواصفات:
   settings, habits, habit_logs, bookmarks, recitation_sessions, prayer_cache
   ========================================================================== */

window.FIXED_PRAYERS = [
  { id: 'prayer_fajr', key: 'fajr', ar: 'صلاة الفجر', en: 'Fajr Prayer', type: 'prayer', target: 1, order: 1 },
  { id: 'prayer_dhuhr', key: 'dhuhr', ar: 'صلاة الظهر', en: 'Dhuhr Prayer', type: 'prayer', target: 1, order: 2 },
  { id: 'prayer_asr', key: 'asr', ar: 'صلاة العصر', en: 'Asr Prayer', type: 'prayer', target: 1, order: 3 },
  { id: 'prayer_maghrib', key: 'maghrib', ar: 'صلاة المغرب', en: 'Maghrib Prayer', type: 'prayer', target: 1, order: 4 },
  { id: 'prayer_isha', key: 'isha', ar: 'صلاة العشاء', en: 'Isha Prayer', type: 'prayer', target: 1, order: 5 }
];

window.HABIT_SUGGESTIONS = [
  { id: 'sug_morning', ar: 'أذكار الصباح', en: 'Morning Adhkar', target: 1 },
  { id: 'sug_evening', ar: 'أذكار المساء', en: 'Evening Adhkar', target: 1 },
  { id: 'sug_sleep', ar: 'أذكار النوم', en: 'Sleep Adhkar', target: 1 },
  { id: 'sug_duha', ar: 'صلاة الضحى', en: 'Duha Prayer', target: 1 },
  { id: 'sug_witr', ar: 'صلاة الوتر', en: 'Witr Prayer', target: 1 },
  { id: 'sug_qiyam', ar: 'قيام الليل', en: 'Night Prayer (Qiyam)', target: 1 },
  { id: 'sug_rawatib', ar: 'السنن الرواتب', en: 'Sunnah Rawatib', target: 12 },
  { id: 'sug_quran_read', ar: 'قراءة ورد من القرآن', en: 'Daily Quran Wird', target: 1 },
  { id: 'sug_quran_mem', ar: 'حفظ آيات جديدة', en: 'Memorize New Ayahs', target: 1 },
  { id: 'sug_quran_rev', ar: 'مراجعة المحفوظ', en: 'Review Memorized Quran', target: 1 },
  { id: 'sug_istighfar', ar: 'الاستغفار', en: 'Istighfar', target: 100 },
  { id: 'sug_salawat', ar: 'الصلاة على النبي ﷺ', en: 'Salawat upon Prophet ﷺ', target: 100 },
  { id: 'sug_tasbih', ar: 'التسبيح والتحميد والتكبير', en: 'Tasbih, Tahmid & Takbir', target: 33 },
  { id: 'sug_fasting', ar: 'صيام الاثنين والخميس', en: 'Mon/Thu Fasting', target: 1 },
  { id: 'sug_charity', ar: 'صدقة اليوم', en: 'Daily Charity', target: 1 },
  { id: 'sug_kinship', ar: 'صلة الرحم', en: 'Family Ties', target: 1 },
  { id: 'sug_parents', ar: 'بر الوالدين', en: 'Honoring Parents', target: 1 }
];

(function () {
  const STORAGE_KEY = 'ibadati_app_state_v1';
  const PRAYER_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
  const clampMin = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(60, Math.round(n))) : fallback;
  };
  // تنبيه مستقل لكل صلاة: أذان وإقامة، لكل منهما تفعيل ودقائق قبل الموعد.
  // الترحيل: دقائق التنبيه العام القديم تصبح قيمة الأذان لكل صلاة،
  // والإقامة مفعّلة افتراضياً عند وقتها (0 دقيقة قبلها).
  function normalizePrayerNotifications(raw, legacyBeforeMin) {
    const legacy = clampMin(legacyBeforeMin, 10);
    const out = {};
    for (const k of PRAYER_KEYS) {
      const r = raw && typeof raw === 'object' ? raw[k] : null;
      out[k] = {
        adhanEnabled: r?.adhanEnabled !== false,
        adhanBeforeMin: clampMin(r?.adhanBeforeMin, legacy),
        iqamahEnabled: r?.iqamahEnabled !== false,
        iqamahBeforeMin: clampMin(r?.iqamahBeforeMin, 0)
      };
    }
    return out;
  }

  function defaultState() {
    return {
      settings: {
        name: '',
        lang: 'ar',
        theme: 'emerald',
        mode: 'light',
        cityId: 'jeddah',
        cityNameAr: 'جدة',
        cityNameEn: 'Jeddah',
        lat: 21.4858,
        lng: 39.1925,
        tz: 3,
        method: 'UmmAlQura',
        offsets: { fajr: 0, sunrise: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
        iqamah: { fajr: 20, dhuhr: 15, asr: 15, maghrib: 10, isha: 15 },
        showSunrise: true,
        notificationsEnabled: false,
        notifyBeforeMin: 10,
        prayerNotifications: normalizePrayerNotifications(null, 10),
        quranFontSize: 30,
        twoPageSpread: true,
        lastPage: 1
      },
      // Default setup matching spec section 2.3: 5 prayers + morning/evening/sleep adhkar = 8 habits
      habits: [
        { id: 'sug_morning', nameAr: 'أذكار الصباح', nameEn: 'Morning Adhkar', type: 'suggested', target: 1, order: 10, active: true },
        { id: 'sug_evening', nameAr: 'أذكار المساء', nameEn: 'Evening Adhkar', type: 'suggested', target: 1, order: 11, active: true },
        { id: 'sug_sleep', nameAr: 'أذكار النوم', nameEn: 'Sleep Adhkar', type: 'suggested', target: 1, order: 12, active: true }
      ],
      // { 'YYYY-MM-DD': { [habitId]: { completed: boolean, count: number } } }
      habit_logs: {},
      // [{ id, page, surahName, surahNumber, note, createdAt }]
      bookmarks: [],
      // [{ id, date, page, surahName, accuracy, matched, total }]
      recitation_sessions: [],
      // { 'date|cityId|method': { base: {...}, updatedAt: ISO } }
      prayer_cache: {}
    };
  }

  function normalizeState(parsed) {
    const base = defaultState();
    const d = parsed && typeof parsed === 'object' ? parsed : {};
    // أذكار الصباح والمساء: تأشير إتمام واحد مثل الصلوات، لا عدّاد.
    // ترحيل البيانات القديمة: الهدف 1، وأي يوم سُجّل فيه عدّ > 0 يبقى منجزاً.
    const habits = (Array.isArray(d.habits) ? d.habits : base.habits).map(h =>
      (h && (h.id === 'sug_morning' || h.id === 'sug_evening')) ? { ...h, target: 1 } : h);
    const habitLogs = d.habit_logs && typeof d.habit_logs === 'object' ? d.habit_logs : {};
    for (const day of Object.values(habitLogs)) {
      if (!day || typeof day !== 'object') continue;
      for (const id of ['sug_morning', 'sug_evening']) {
        const e = day[id];
        if (e && ((e.count || 0) > 0 || e.completed)) day[id] = { completed: true, count: 1 };
      }
    }
    const rawSettings = d.settings && typeof d.settings === 'object' ? d.settings : {};
    const iqamah = {};
    for (const k of PRAYER_KEYS) {
      const n = Number(rawSettings.iqamah?.[k]);
      iqamah[k] = Number.isFinite(n)
        ? Math.max(0, Math.min(90, Math.round(n)))
        : base.settings.iqamah[k];
    }
    return {
      settings: {
        ...base.settings,
        ...rawSettings,
        offsets: { ...base.settings.offsets, ...(rawSettings.offsets || {}) },
        iqamah,
        prayerNotifications: normalizePrayerNotifications(
          rawSettings.prayerNotifications, rawSettings.notifyBeforeMin)
      },
      habits,
      habit_logs: habitLogs,
      bookmarks: Array.isArray(d.bookmarks) ? d.bookmarks : [],
      recitation_sessions: Array.isArray(d.recitation_sessions) ? d.recitation_sessions : [],
      prayer_cache: d.prayer_cache && typeof d.prayer_cache === 'object' ? d.prayer_cache : {}
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      return normalizeState(JSON.parse(raw));
    } catch {
      return defaultState();
    }
  }

  let state = load();

  function persist(notify = true) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Storage full/failed:', e);
    }
    if (notify) {
      // تستمع وحدة Supabase لهذا الحدث لختم وقت التغيير وجدولة الرفع.
      window.dispatchEvent(new CustomEvent('ibadati:state-changed'));
    }
  }

  window.Store = {
    get state() { return state; },
    get settings() { return state.settings; },

    save() { persist(); },

    updateSettings(patch) {
      state.settings = { ...state.settings, ...patch };
      persist();
    },

    getAllHabitsForDay() {
      const extras = state.habits.filter(h => h.active !== false).sort((a, b) => (a.order || 0) - (b.order || 0));
      return [...window.FIXED_PRAYERS, ...extras];
    },

    getHabitDisplayName(habit, lang) {
      if (habit.type === 'prayer') return lang === 'ar' ? habit.ar : habit.en;
      if (lang === 'ar') return habit.nameAr || habit.name || habit.nameEn || '';
      return habit.nameEn || habit.name || habit.nameAr || '';
    },

    getDayLog(dateKey) {
      return state.habit_logs[dateKey] || {};
    },

    getEntry(dateKey, habitId) {
      return (state.habit_logs[dateKey] && state.habit_logs[dateKey][habitId]) || { completed: false, count: 0 };
    },

    toggleHabit(dateKey, habit) {
      if (!state.habit_logs[dateKey]) state.habit_logs[dateKey] = {};
      const cur = this.getEntry(dateKey, habit.id);
      const target = Math.max(1, Number(habit.target) || 1);
      const nextDone = !cur.completed;
      state.habit_logs[dateKey][habit.id] = {
        completed: nextDone,
        count: nextDone ? target : 0
      };
      persist();
      return state.habit_logs[dateKey][habit.id];
    },

    incrementHabit(dateKey, habit) {
      if (!state.habit_logs[dateKey]) state.habit_logs[dateKey] = {};
      const cur = this.getEntry(dateKey, habit.id);
      const target = Math.max(1, Number(habit.target) || 1);
      let nextCount = (cur.count || 0) + 1;
      let nextDone = nextCount >= target;
      if (cur.count >= target) {
        // stay completed or cap neatly
        nextCount = target;
        nextDone = true;
      }
      state.habit_logs[dateKey][habit.id] = { completed: nextDone, count: nextCount };
      persist();
      return state.habit_logs[dateKey][habit.id];
    },

    resetHabitCount(dateKey, habitId) {
      if (!state.habit_logs[dateKey]) return;
      state.habit_logs[dateKey][habitId] = { completed: false, count: 0 };
      persist();
    },

    getDayStats(dateKey) {
      const list = this.getAllHabitsForDay();
      const total = list.length;
      if (!total) return { done: 0, total: 0, pct: 0 };
      let done = 0;
      for (const h of list) {
        if (this.getEntry(dateKey, h.id).completed) done++;
      }
      return { done, total, pct: Math.round((done / total) * 100) };
    },

    getStreak() {
      let streak = 0;
      const d = new Date();
      // If today has 0 done, check starting from yesterday so streak isn't prematurely broken
      const todayKey = window.fmtDateKey(d);
      if (this.getDayStats(todayKey).done === 0) {
        d.setDate(d.getDate() - 1);
      }
      for (let i = 0; i < 365; i++) {
        const key = window.fmtDateKey(d);
        if (this.getDayStats(key).done > 0) {
          streak++;
          d.setDate(d.getDate() - 1);
        } else {
          break;
        }
      }
      return streak;
    },

    addHabit({ id, nameAr, nameEn, target, type }) {
      const newId = id || ('h_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
      if (state.habits.some(h => h.id === newId)) return null;
      const habit = {
        id: newId,
        nameAr: (nameAr || nameEn || '').trim(),
        nameEn: (nameEn || nameAr || '').trim(),
        type: type || 'custom',
        target: (newId === 'sug_morning' || newId === 'sug_evening') ? 1 : Math.max(1, Math.min(9999, Number(target) || 1)),
        order: Date.now(),
        active: true
      };
      state.habits.push(habit);
      persist();
      return habit;
    },

    updateHabit(id, { name, target }) {
      const h = state.habits.find(x => x.id === id);
      if (!h) return;
      if (state.settings.lang === 'ar') {
        h.nameAr = name.trim();
        if (!h.nameEn || h.type === 'custom') h.nameEn = name.trim();
      } else {
        h.nameEn = name.trim();
        if (!h.nameAr || h.type === 'custom') h.nameAr = name.trim();
      }
      h.target = (id === 'sug_morning' || id === 'sug_evening') ? 1 : Math.max(1, Math.min(9999, Number(target) || 1));
      persist();
    },

    deleteHabit(id) {
      if (id.startsWith('prayer_')) return; // Fixed 5 prayers cannot be deleted
      state.habits = state.habits.filter(h => h.id !== id);
      persist();
    },

    toggleBookmark(page, surahName, surahNumber) {
      const idx = state.bookmarks.findIndex(b => b.page === page);
      if (idx >= 0) {
        state.bookmarks.splice(idx, 1);
        persist();
        return false;
      }
      state.bookmarks.unshift({
        id: 'bm_' + Date.now(),
        page,
        surahName,
        surahNumber,
        createdAt: new Date().toISOString()
      });
      persist();
      return true;
    },

    isBookmarked(page) {
      return state.bookmarks.some(b => b.page === page);
    },

    addRecitationSession({ page, surahName, accuracy, matched, total }) {
      state.recitation_sessions.unshift({
        id: 'rec_' + Date.now(),
        date: new Date().toISOString(),
        page,
        surahName,
        accuracy,
        matched,
        total
      });
      if (state.recitation_sessions.length > 100) {
        state.recitation_sessions.length = 100;
      }
      persist();
    },

    setPrayerCache(key, baseTimes) {
      state.prayer_cache[key] = { base: baseTimes, updatedAt: new Date().toISOString() };
      // Prune old cache keys (> 20)
      const keys = Object.keys(state.prayer_cache);
      if (keys.length > 20) {
        keys.slice(0, keys.length - 20).forEach(k => delete state.prayer_cache[k]);
      }
      persist();
    },

    getPrayerCache(key) {
      return state.prayer_cache[key] || null;
    },

    // نسخة عميقة من كامل الحالة للمزامنة السحابية
    exportState() {
      return JSON.parse(JSON.stringify(state));
    },

    // استبدال الحالة ببيانات قادمة من السحابة دون إطلاق حدث تغيير محلي
    replaceState(data) {
      if (!data || typeof data !== 'object' || !data.settings) {
        throw new Error('Invalid state');
      }
      state = normalizeState(data);
      persist(false);
    },

    exportBackup() {
      return JSON.stringify({ app: 'ibadati', version: 1, exportedAt: new Date().toISOString(), data: state }, null, 2);
    },

    importBackup(jsonText) {
      const parsed = JSON.parse(jsonText);
      const d = parsed?.data || parsed;
      if (!d || typeof d !== 'object' || !d.settings) {
        throw new Error('Invalid backup');
      }
      state = normalizeState(d);
      persist();
    }
  };
})();
