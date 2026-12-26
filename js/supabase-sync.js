/* ==========================================================================
   تطبيق «عبادتي» — حساب Supabase والمزامنة بين الأجهزة (اختياري)

   إعداد عمر:
   1) أنشئ مشروعاً مجانياً في https://supabase.com
   2) نفّذ كود SQL الموجود في ملف SUPABASE.md
   3) الصق رابط المشروع ومفتاح anon العام هنا بدل النصين المؤقتين أدناه

   تنبيه أمني مهم:
   - مفتاح anon / publishable مفتاح عام مخصص للمتصفح، وحماية البيانات تتم
     بسياسات Row Level Security (RLS) في قاعدة البيانات.
   - لا تضع مفتاح service_role هنا أبداً؛ فهو مفتاح سري يتجاوز RLS.
   ========================================================================== */

const SUPABASE_URL = 'https://agvothtemgysztvodngx.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_h89LU95DjzK4DwLN6DXetA_-3qxRoL4';

(function () {
  const META_LOCAL_UPDATED_AT = 'ibadati_local_updated_at';
  const META_LAST_SYNCED_AT = 'ibadati_last_synced_at';
  const PUSH_DEBOUNCE_MS = 1200;

  let client = null;
  let user = null;
  let status = 'setup'; // setup | signedOut | syncing | synced | offline | error | recovery
  let statusDetail = '';
  let recoveryMode = false;
  let busy = false;
  let applyingCloud = false;
  let pushTimer = null;
  let syncInFlight = null;
  let pushQueued = false;
  let mountEl = null;
  let mountCtx = null;
  let rememberedEmail = '';

  const isConfigured = () =>
    /^https:\/\/[^\s]+\.[^\s]+$/.test(SUPABASE_URL) &&
    !SUPABASE_URL.includes('YOUR_') &&
    SUPABASE_ANON_KEY.length > 20 &&
    !SUPABASE_ANON_KEY.includes('YOUR_');

  function readMeta(key) {
    try { return localStorage.getItem(key) || ''; } catch { return ''; }
  }

  function writeMeta(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch { /* التخزين المحلي غير متاح؛ تبقى البيانات في الذاكرة */ }
  }

  const localUpdatedAt = () => readMeta(META_LOCAL_UPDATED_AT);
  const lastSyncedAt = () => readMeta(META_LAST_SYNCED_AT);
  const timeValue = (iso) => {
    const n = Date.parse(iso || '');
    return Number.isFinite(n) ? n : 0;
  };

  function setStatus(next, detail = '') {
    status = next;
    statusDetail = detail || '';
    render();
  }

  function toast(message) {
    if (mountCtx && typeof mountCtx.toast === 'function') mountCtx.toast(message);
  }

  function t(key) {
    if (mountCtx && typeof mountCtx.t === 'function') return mountCtx.t(key);
    const lang = window.Store?.settings?.lang || 'ar';
    return window.I18N?.[lang]?.[key] || key;
  }

  function esc(value) {
    if (mountCtx && typeof mountCtx.esc === 'function') return mountCtx.esc(value);
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function redirectUrl() {
    return `${window.location.origin}${window.location.pathname}`;
  }

  function ensureClient() {
    if (!isConfigured()) return null;
    if (client) return client;
    if (!window.supabase || typeof window.supabase.createClient !== 'function') return null;
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'ibadati-supabase-auth'
      }
    });
    return client;
  }

  async function pushNow() {
    if (!user || !ensureClient()) return false;
    if (syncInFlight) {
      pushQueued = true;
      return syncInFlight;
    }

    const run = (async () => {
      setStatus('syncing');
      const updatedAt = new Date(Math.max(Date.now(), timeValue(localUpdatedAt()))).toISOString();
      const { error } = await client
        .from('user_data')
        .upsert(
          { user_id: user.id, data: window.Store.exportState(), updated_at: updatedAt },
          { onConflict: 'user_id' }
        );
      if (error) throw error;
      writeMeta(META_LOCAL_UPDATED_AT, updatedAt);
      writeMeta(META_LAST_SYNCED_AT, updatedAt);
      setStatus('synced');
      return true;
    })();

    syncInFlight = run;
    try {
      return await run;
    } catch (error) {
      setStatus(navigator.onLine === false ? 'offline' : 'error', error?.message || '');
      return false;
    } finally {
      syncInFlight = null;
      if (pushQueued) {
        pushQueued = false;
        schedulePush(250);
      }
    }
  }

  function schedulePush(delay = PUSH_DEBOUNCE_MS) {
    if (!user) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushNow(); }, delay);
  }

  async function pullAndReconcile() {
    if (!user || !ensureClient()) return false;
    if (syncInFlight) return syncInFlight;

    const run = (async () => {
      setStatus('syncing');
      const { data: row, error } = await client
        .from('user_data')
        .select('data, updated_at')
        .eq('user_id', user.id)
        .maybeSingle();
      if (error) throw error;

      if (!row) {
        // أول تسجيل دخول: ارفع بيانات هذا الجهاز كما هي.
        syncInFlight = null;
        return pushNow();
      }

      const cloudTime = timeValue(row.updated_at);
      const localTime = timeValue(localUpdatedAt());

      if (cloudTime > localTime) {
        applyingCloud = true;
        try {
          window.Store.replaceState(row.data);
        } finally {
          applyingCloud = false;
        }
        writeMeta(META_LOCAL_UPDATED_AT, row.updated_at);
        writeMeta(META_LAST_SYNCED_AT, row.updated_at);
        setStatus('synced');
        window.dispatchEvent(new CustomEvent('ibadati:cloud-applied'));
        return true;
      }

      if (localTime > cloudTime) {
        syncInFlight = null;
        return pushNow();
      }

      writeMeta(META_LAST_SYNCED_AT, row.updated_at);
      setStatus('synced');
      return true;
    })();

    syncInFlight = run;
    try {
      return await run;
    } catch (error) {
      // لا نمسح أي بيانات محلية عند فشل المزامنة؛ تبقى كما هي على الجهاز.
      setStatus(navigator.onLine === false ? 'offline' : 'error', error?.message || '');
      return false;
    } finally {
      if (syncInFlight === run) syncInFlight = null;
    }
  }

  function statusText() {
    switch (status) {
      case 'setup': return t('syncSetupNeeded');
      case 'syncing': return t('syncSyncing');
      case 'synced': return t('syncSynced');
      case 'offline': return t('syncOffline');
      case 'error': return t('syncError');
      case 'recovery': return t('syncRecoveryMode');
      default: return user ? t('syncSynced') : t('syncSignedOut');
    }
  }

  function lastSyncedText() {
    const iso = lastSyncedAt();
    if (!iso) return '';
    try {
      const lang = mountCtx?.lang || window.Store?.settings?.lang || 'ar';
      const formatted = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US', {
        dateStyle: 'medium', timeStyle: 'short'
      }).format(new Date(iso));
      return `${t('syncLastSynced')}: ${formatted}`;
    } catch {
      return '';
    }
  }

  function render() {
    if (!mountEl || !document.body.contains(mountEl)) return;

    const emailInput = mountEl.querySelector('#sbEmail');
    if (emailInput && emailInput.value) rememberedEmail = emailInput.value;
    const passwordInput = mountEl.querySelector('#sbPassword');
    const rememberedPassword = passwordInput ? passwordInput.value : '';

    const configured = isConfigured();
    const dotClass = status === 'synced' ? 'is-synced'
      : status === 'syncing' ? 'is-syncing'
      : (status === 'error' || status === 'offline') ? 'is-error'
      : 'is-idle';

    let body = '';
    if (!configured) {
      body = `
        <div class="account-sync-form">
          <input id="sbEmail" class="input" type="email" autocomplete="email" dir="ltr"
                 placeholder="${esc(t('syncEmailPlaceholder'))}" disabled>
          <input id="sbPassword" class="input" type="password" autocomplete="current-password" dir="ltr"
                 placeholder="${esc(t('syncPasswordPlaceholder'))}" disabled>
          <div class="account-sync-actions">
            <button type="button" class="btn btn-primary btn-sm" disabled>${esc(t('syncSignIn'))}</button>
            <button type="button" class="btn btn-outline btn-sm" disabled>${esc(t('syncSignUp'))}</button>
          </div>
          <p class="setting-desc">${esc(t('syncSetupHint'))}</p>
        </div>`;
    } else if (user && recoveryMode) {
      body = `
        <div class="account-sync-form">
          <div class="setting-desc" dir="ltr">${esc(user.email || '')}</div>
          <input id="sbPassword" class="input" type="password" autocomplete="new-password" dir="ltr"
                 placeholder="${esc(t('syncNewPasswordPlaceholder'))}" value="${esc(rememberedPassword)}">
          <div class="account-sync-actions">
            <button type="button" class="btn btn-primary btn-sm" id="sbUpdatePasswordBtn" ${busy ? 'disabled' : ''}>${esc(t('syncSaveNewPassword'))}</button>
          </div>
        </div>`;
    } else if (user) {
      const last = lastSyncedText();
      body = `
        <div class="account-sync-form">
          <div class="setting-desc" dir="ltr">${esc(user.email || '')}</div>
          ${last ? `<div class="setting-desc">${esc(last)}</div>` : ''}
          <div class="account-sync-actions">
            <button type="button" class="btn btn-soft btn-sm" id="sbSyncNowBtn" ${busy ? 'disabled' : ''}>${esc(t('syncNow'))}</button>
            <button type="button" class="btn btn-outline btn-sm" id="sbSignOutBtn" ${busy ? 'disabled' : ''}>${esc(t('syncSignOut'))}</button>
          </div>
        </div>`;
    } else {
      body = `
        <div class="account-sync-form">
          <input id="sbEmail" class="input" type="email" autocomplete="email" dir="ltr"
                 placeholder="${esc(t('syncEmailPlaceholder'))}" value="${esc(rememberedEmail)}">
          <input id="sbPassword" class="input" type="password" autocomplete="current-password" dir="ltr"
                 placeholder="${esc(t('syncPasswordPlaceholder'))}" value="${esc(rememberedPassword)}">
          <div class="account-sync-actions">
            <button type="button" class="btn btn-primary btn-sm" id="sbSignInBtn" ${busy ? 'disabled' : ''}>${esc(t('syncSignIn'))}</button>
            <button type="button" class="btn btn-outline btn-sm" id="sbSignUpBtn" ${busy ? 'disabled' : ''}>${esc(t('syncSignUp'))}</button>
            <button type="button" class="btn btn-link btn-sm" id="sbResetBtn" ${busy ? 'disabled' : ''}>${esc(t('syncForgotPassword'))}</button>
          </div>
          <p class="setting-desc">${esc(t('syncAccountHint'))}</p>
        </div>`;
    }

    mountEl.innerHTML = `
      <div class="setting-row">
        <div>
          <div class="setting-label">${esc(t('syncAccountLabel'))}</div>
          <div class="setting-desc">${esc(statusDetail || t('syncAccountDesc'))}</div>
        </div>
        <span class="sync-status-badge"><span class="sync-status-dot ${dotClass}"></span>${esc(statusText())}</span>
      </div>
      <div class="setting-row vertical">${body}</div>`;

    bindEvents();
  }

  function readCredentials() {
    const email = (mountEl?.querySelector('#sbEmail')?.value || '').trim();
    const password = mountEl?.querySelector('#sbPassword')?.value || '';
    rememberedEmail = email;
    return { email, password };
  }

  async function withBusy(fn) {
    if (busy) return;
    busy = true;
    render();
    try {
      await fn();
    } catch (error) {
      setStatus(navigator.onLine === false ? 'offline' : 'error', error?.message || '');
      toast(error?.message || t('syncError'));
    } finally {
      busy = false;
      render();
    }
  }

  function bindEvents() {
    mountEl.querySelector('#sbEmail')?.addEventListener('input', (e) => {
      rememberedEmail = e.target.value;
    });

    mountEl.querySelector('#sbSignInBtn')?.addEventListener('click', () => withBusy(async () => {
      const { email, password } = readCredentials();
      if (!email || !password) return toast(t('syncEnterEmailPassword'));
      const { data, error } = await ensureClient().auth.signInWithPassword({ email, password });
      if (error) throw error;
      user = data.user || data.session?.user || null;
      toast(t('syncSignedIn'));
      await pullAndReconcile();
    }));

    mountEl.querySelector('#sbSignUpBtn')?.addEventListener('click', () => withBusy(async () => {
      const { email, password } = readCredentials();
      if (!email || !password) return toast(t('syncEnterEmailPassword'));
      const { data, error } = await ensureClient().auth.signUp({
        email,
        password,
        options: { emailRedirectTo: redirectUrl() }
      });
      if (error) throw error;
      // دون جلسة (تأكيد بريد مطلوب) لا نُظهر واجهة المسجّل دخوله.
      user = data.session?.user || null;
      if (data.session && user) {
        toast(t('syncSignedIn'));
        await pullAndReconcile();
      } else {
        setStatus('signedOut');
        toast(t('syncConfirmEmail'));
      }
    }));

    mountEl.querySelector('#sbResetBtn')?.addEventListener('click', () => withBusy(async () => {
      const { email } = readCredentials();
      if (!email) return toast(t('syncEnterEmail'));
      const { error } = await ensureClient().auth.resetPasswordForEmail(email, {
        redirectTo: redirectUrl()
      });
      if (error) throw error;
      toast(t('syncResetSent'));
    }));

    mountEl.querySelector('#sbUpdatePasswordBtn')?.addEventListener('click', () => withBusy(async () => {
      const password = mountEl.querySelector('#sbPassword')?.value || '';
      if (!password) return toast(t('syncEnterEmailPassword'));
      const { error } = await ensureClient().auth.updateUser({ password });
      if (error) throw error;
      recoveryMode = false;
      toast(t('syncPasswordUpdated'));
      await pullAndReconcile();
    }));

    mountEl.querySelector('#sbSyncNowBtn')?.addEventListener('click', () => withBusy(async () => {
      await pullAndReconcile();
    }));

    mountEl.querySelector('#sbSignOutBtn')?.addEventListener('click', () => withBusy(async () => {
      // حاول رفع آخر تغييرات قبل الخروج، ولا تحذف البيانات المحلية أبداً.
      await pushNow();
      const { error } = await ensureClient().auth.signOut();
      if (error) throw error;
      user = null;
      recoveryMode = false;
      setStatus('signedOut');
      toast(t('syncSignedOutToast'));
    }));
  }

  async function initAuth() {
    if (!isConfigured()) {
      setStatus('setup');
      return;
    }
    if (!ensureClient()) {
      // مكتبة CDN لم تصل (غالباً دون اتصال)؛ التطبيق المحلي يعمل كالمعتاد.
      setStatus('offline');
      return;
    }

    client.auth.onAuthStateChange((event, session) => {
      user = session?.user || null;
      if (event === 'PASSWORD_RECOVERY') {
        recoveryMode = true;
        setStatus('recovery');
        return;
      }
      if (!user) {
        recoveryMode = false;
        if (status !== 'setup') setStatus('signedOut');
        return;
      }
      render();
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
        // تأجيل بسيط حتى لا نتعارض مع قفل جلسة Supabase الداخلي.
        setTimeout(() => { pullAndReconcile(); }, 0);
      }
    });

    try {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      user = data.session?.user || null;
      if (user) {
        render();
        await pullAndReconcile();
      } else {
        setStatus('signedOut');
      }
    } catch (error) {
      setStatus(navigator.onLine === false ? 'offline' : 'error', error?.message || '');
    }
  }

  // أي تغيير محلي يُختم بوقته ويُرفع بعد توقف قصير عن الكتابة.
  window.addEventListener('ibadati:state-changed', () => {
    if (applyingCloud) return;
    writeMeta(META_LOCAL_UPDATED_AT, new Date().toISOString());
    if (user) {
      setStatus('syncing');
      schedulePush();
    }
  });

  window.addEventListener('focus', () => { if (user) pullAndReconcile(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && user) pullAndReconcile();
  });
  window.addEventListener('online', () => { if (user) pullAndReconcile(); });
  window.addEventListener('offline', () => { if (user) setStatus('offline'); });

  window.SupabaseSync = {
    mount(el, ctx) {
      mountEl = el;
      mountCtx = ctx || {};
      render();
    },
    getStatus() { return status; },
    isConfigured,
    syncNow: () => pullAndReconcile()
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAuth);
  } else {
    initAuth();
  }
})();
