window.__ModuleLoader__.load({
  id: 'dsh-wb2api-console',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;

    const inputStyle = {
      width: '100%', boxSizing: 'border-box', padding: '7px 10px', borderRadius: 6,
      border: '1px solid var(--border-color, rgba(127,127,127,.35))',
      background: 'var(--input-bg, transparent)', color: 'inherit', fontFamily: 'inherit',
    };

    const NS = 'dsh-wb2api-console';
    const CONSOLE_URL = 'http://127.0.0.1:3012/panel/';
    const HOMEPAGE_URL = 'https://github.com/Patrick-mufeng/workbuddy-free';
    const API_BASE = '/api/wb2api-console/v2';
    const STATUS_ROUTE = API_BASE + '/status';
    const KEY_ROUTE = API_BASE + '/key';
    const CONFIG_ROUTE = API_BASE + '/config';
    // /catalog returns normalized ids (with the cn:/global: prefix) that match
    // the provider catalog exactly; /models is the raw panel API (bare ids).
    const MODELS_ROUTE = API_BASE + '/catalog';
    const REFRESH_ROUTE = API_BASE + '/catalog/refresh';

    const css = `
.wb2c-root{display:flex;flex-direction:column;height:100%;box-sizing:border-box;padding:24px 28px;overflow:auto;color:var(--text-primary,inherit);font-family:inherit}
.wb2c-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:20px;flex-wrap:wrap}
.wb2c-title{font-size:20px;font-weight:600;line-height:1.3}
.wb2c-sub{font-size:13px;opacity:.65;margin-top:4px}
.wb2c-btn{appearance:none;border:1px solid var(--border-color,rgba(127,127,127,.35));background:var(--button-bg,rgba(127,127,127,.1));color:inherit;border-radius:8px;padding:8px 14px;font-size:13px;cursor:pointer;transition:background .15s,transform .1s}
.wb2c-btn:hover{background:var(--button-hover-bg,rgba(127,127,127,.2))}
.wb2c-btn:active{transform:translateY(1px)}
.wb2c-btn.primary{background:var(--accent-bg,#2f6fed);border-color:transparent;color:#fff}
.wb2c-btn.primary:hover{opacity:.9}
.wb2c-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin-bottom:22px}
.wb2c-card{border:1px solid var(--border-color,rgba(127,127,127,.25));border-radius:12px;padding:16px 18px;background:var(--card-bg,rgba(127,127,127,.05))}
.wb2c-k{font-size:12px;opacity:.6;margin-bottom:8px}
.wb2c-v{font-size:26px;font-weight:650;line-height:1.1}
.wb2c-v.sm{font-size:18px}
.wb2c-ok{color:#2ea043}
.wb2c-warn{color:#d29922}
.wb2c-err{color:#f85149}
.wb2c-section{margin-top:8px}
.wb2c-section h3{font-size:14px;font-weight:600;margin:0 0 12px;opacity:.85}
.wb2c-row{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border-color,rgba(127,127,127,.15));font-size:13px;flex-wrap:wrap}
.wb2c-tag{border-radius:999px;padding:2px 9px;font-size:11px;border:1px solid var(--border-color,rgba(127,127,127,.35))}
.wb2c-note{font-size:12px;opacity:.6;line-height:1.6;margin-top:18px}
.wb2c-spin{display:inline-block;width:14px;height:14px;border:2px solid rgba(127,127,127,.3);border-top-color:var(--accent-color,#2f6fed);border-radius:50%;animation:wb2c-spin .8s linear infinite;vertical-align:middle}
@keyframes wb2c-spin{to{transform:rotate(360deg)}}
`;

    function fmtNum(n) {
      if (typeof n !== 'number') return String(n ?? '-');
      if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
      if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
      return String(n);
    }

    // Turn a raw fetch error into a short, actionable hint based on its code.
    function errorHint(err) {
      const s = String(err || '');
      let code = '';
      const m = s.match(/"code"\s*:\s*"([^"]+)"/);
      if (m) code = m[1];
      if (code === 'gateway_unreachable') return '网关地址不可达：检查插件配置里的 baseURL 是否正确、wb2api.exe 是否在运行。';
      if (code === 'not_configured') return '尚未配置网关：请在插件配置卡片里填写 API Key。';
      if (code === '401' || /HTTP 401/.test(s)) return '网关鉴权失败：配置里的 API Key 不对，请重新填写。';
      if (code === '502' || /HTTP 502/.test(s)) return '代理无法连接网关：检查网关地址与端口。';
      if (/fetch failed|Failed to fetch|NetworkError/i.test(s)) return '网络连接失败：检查 DSH 与网关之间的网络。';
      return '请检查网关配置（地址、API Key）以及 wb2api.exe 是否正常运行。';
    }

    // An account is healthy when it is neither disabled nor cooling nor
    // breaker-tripped. Mirror the gateway's own `healthy` signal when present.
    function accountHealthy(a) {
      if (!a) return false;
      if (a.disabled || a.cooling) return false;
      if (a.breaker_until && Date.parse(a.breaker_until) > Date.now()) return false;
      if (a.until && Date.parse(a.until) > Date.now()) return false;
      return true;
    }

    // Turn a gateway account reason into a short, actionable hint. The raw
    // value is kept for the title attribute so the exact upstream text is
    // still available on hover.
    function accountReason(a) {
      const raw = typeof (a && (a.disabled_reason || a.reason)) === 'string'
        ? String(a.disabled_reason || a.reason).trim()
        : '';
      if (!raw) return { raw: '', text: '' };
      if (/12153|refresh token revoked/i.test(raw)) {
        return { raw, text: '凭证被吊销（12153），需在网关重新登录账号' };
      }
      if (/11140|request illegal/i.test(raw)) {
        return { raw, text: '账号级风控（11140），需申诉或换号' };
      }
      if (/积分不足|402/.test(raw)) {
        return { raw, text: '余额不足，需签到' };
      }
      if (/429|soft_rate/i.test(raw)) {
        return { raw, text: '限流冷却中，会自动恢复' };
      }
      return { raw, text: raw.length > 64 ? raw.slice(0, 64) + '…' : raw };
    }

    // Status level for the sidebar dot. Severity: offline(red) > err(orange)
    // > warn(yellow) > ok(green) > idle(grey).
    //   offline -> gateway unreachable / probe failed (most severe: nothing works)
    //   err     -> no healthy account / empty pool (all accounts down)
    //   warn    -> at least one healthy, at least one abnormal (least severe)
    //   ok      -> every account healthy
    //   idle    -> not loaded yet
    function statusLevel(status, error) {
      if (error) return 'offline';
      if (!status) return 'idle';
      const accounts = Array.isArray(status.accounts) ? status.accounts : [];
      if (accounts.length === 0) return 'err';
      const healthyCount = accounts.filter(accountHealthy).length;
      if (healthyCount === accounts.length) return 'ok';
      if (healthyCount === 0) return 'err';
      return 'warn';
    }

    // DSH semantic theme tokens (each has a light and dark value) with plain
    // colour fallbacks for profiles that do not publish them.
    const DOT_COLOR = {
      ok: 'var(--dsw-alias-state-success-primary, #2ea043)',
      // Fixed hues: severity red > orange > yellow, independent of theme tokens.
      warn: '#ffd43b',    // yellow: partial accounts abnormal (least severe)
      err: '#f76707',     // orange: all accounts down / empty pool
      offline: '#f85149', // red: gateway unreachable (most severe)
      idle: 'var(--dsw-alias-state-idle-primary, #8b949e)',
    };

    // A tiny external store shared by the panel and the sidebar trailing dot,
    // so there is only one poller for the whole plugin.
    // Debounce: a single failed probe keeps the last stable state; only after
    // FAIL_THRESHOLD consecutive failures do we flip to the offline (red)
    // state. This avoids the dot flickering on transient network hiccups or
    // when the gateway is briefly busy. A successful probe resets immediately.
    const FAIL_THRESHOLD = 2;
    function createStatusStore() {
      let state = { status: null, error: '', loading: true, last: null, failures: 0 };
      let consecutiveFailures = 0;
      const listeners = new Set();
      const emit = () => { for (const fn of listeners) { try { fn(); } catch {} } };
      let timer = null;
      const refresh = async () => {
        try {
          const res = await fetch(STATUS_ROUTE, { headers: { accept: 'application/json' }, cache: 'no-store' });
          if (!res.ok) {
            const txt = (await res.text()).slice(0, 120);
            throw new Error('HTTP ' + res.status + (txt ? ' · ' + txt : ''));
          }
          const body = await res.json();
          if (body && body.ok === false && body.error) throw new Error(body.error.message || body.error.code || 'gateway error');
          consecutiveFailures = 0;
          state = { status: body, error: '', loading: false, last: new Date(), failures: 0 };
        } catch (e) {
          consecutiveFailures += 1;
          const msg = String((e && e.message) || e);
          if (consecutiveFailures >= FAIL_THRESHOLD) {
            // Confirmed offline: surface the error so the dot turns red.
            state = { status: null, error: msg, loading: false, last: new Date(), failures: consecutiveFailures };
          } else {
            // First failure: keep the previous stable state, just note the retry.
            state = { ...state, loading: false, last: new Date(), failures: consecutiveFailures };
          }
        }
        emit();
      };
      return {
        subscribe(fn) { listeners.add(fn); fn(); return () => listeners.delete(fn); },
        getSnapshot() { return state; },
        start() { if (timer === null) { refresh(); timer = setInterval(refresh, 15000); } return () => { if (timer !== null) { clearInterval(timer); timer = null; } }; },
        refresh,
      };
    }

    // Keep a few leading and trailing chars visible, mask the middle.
    function maskKey(key) {
      if (typeof key !== 'string' || key.length === 0) return '';
      if (key.length <= 12) return key.slice(0, 3) + '••••' + key.slice(-3);
      return key.slice(0, 8) + '••••••••••••' + key.slice(-6);
    }

    async function copyText(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {}
      // Fallback for non-secure contexts (http on a non-localhost host).
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch { return false; }
    }

    // ---- Plugin configuration card via DSH's official configForms ----
    // Row id now equals the package name, so configForms namespace matches the
    // row config and the Host's volatile Config fields see saved values live.
    const SETTINGS_ENTRY_ID = 'dsh-wb2api-console';

    function buildSettingsCard(ctx, openConfig) {
      let primitives, formsSvc, scope;
      try {
        primitives = require('@deepseek-ai/dsh-client-ui-primitives');
        formsSvc = ctx.get('configForms');
        scope = formsSvc && typeof formsSvc.get === 'function' ? formsSvc.get(SETTINGS_ENTRY_ID) : undefined;
      } catch (e) {
        console.warn('[wb2api-console] configForms unavailable:', String((e && e.message) || e));
        return null;
      }
      if (!primitives || !primitives.SettingsFormModel || !scope) return null;

      const { SettingsFormModel, settingsTextField } = primitives;
      const DEFAULT_BASE = 'http://127.0.0.1:3012';
      const baseField = settingsTextField('baseURL');
      const baseFormat = baseField.format;
      // Show the effective default as the field's actual text so a fresh user
      // sees a concrete address rather than guessing what a placeholder means.
      // Because plan() compares staged text against this same format, an
      // untouched field still stages no write.
      baseField.format = (value) => {
        const text = typeof baseFormat === 'function'
          ? baseFormat(value)
          : (value === undefined || value === null ? '' : String(value));
        return text || DEFAULT_BASE;
      };
      const keyField = settingsTextField('apiKey');
      // Secret fields go through spec.write(value) instead of the normal
      // scope.mutate path. Write the key into the row config ourselves so the
      // UI never echoes it, while the Host's volatile Config still reads it.
      keyField.write = async (value) => {
        const snap = typeof scope.getSnapshot === 'function' ? scope.getSnapshot() : null;
        const revision = snap && snap.revision;
        // SettingsFormModel.save() folds this boolean into its `failed` state;
        // returning it keeps a successful secret write from looking failed.
        return await scope.mutate([{ op: 'set', path: ['apiKey'], value }], revision);
      };
      const form = new SettingsFormModel(scope, [baseField, keyField], [keyField]);
      const store = form.bind(() => ({
        ...form.shell(),
        baseURL: form.field('baseURL'),
        apiKey: form.field('apiKey'),
      }));
      const actions = form.actions();

      function SettingsCard(props) {
        const useCard = props.useSettingsCard || ((sel) => sel(store.getSnapshot()));
        const state = useCard((s) => s);
        const edit = typeof props.edit === 'function' ? props.edit : actions.edit;
        const isSummary = props.view === 'summary';

        // Live model catalog + current selection, read from the Host.
        const [allModels, setAllModels] = useState([]);
        const [selected, setSelected] = useState([]);
        const [nameOverrides, setNameOverrides] = useState({});
        const [hasKey, setHasKey] = useState(false);
        const [modelsState, setModelsState] = useState('loading'); // loading | unconfigured | empty | ready | error
        const [modelError, setModelError] = useState('');
        const [modelSaved, setModelSaved] = useState(false);
        const [dragId, setDragId] = useState(null);
        const [dropTarget, setDropTarget] = useState(null);
        const [connectionSaving, setConnectionSaving] = useState(false);
        const [catalogBusy, setCatalogBusy] = useState(false);
        const [modelSaving, setModelSaving] = useState(false);
        const [connectionSaved, setConnectionSaved] = useState(false);
        const [formError, setFormError] = useState('');
        const [modelSaveError, setModelSaveError] = useState('');
        const alive = useRef(true);
        const baselineSelectedRef = useRef([]);
        const baselineNamesRef = useRef({});
        const savedConfigRef = useRef({ enabled: [], names: {} });
        const catalogLoadedRef = useRef(false);
        const selectedRef = useRef([]);
        const nameOverridesRef = useRef({});
        const allModelsRef = useRef([]);
        const modelFlashTimer = useRef(null);
        const connectionFlashTimer = useRef(null);
        // Fresh values for async handlers that outlive this render closure.
        selectedRef.current = selected;
        nameOverridesRef.current = nameOverrides;
        allModelsRef.current = allModels;

        const cleanNamesOf = (overrides) => {
          const out = {};
          for (const [id, value] of Object.entries(overrides || {})) {
            if (typeof value === 'string' && value.trim()) out[id] = value.trim();
          }
          return out;
        };
        const sameNames = (a, b) => {
          const ak = Object.keys(a || {});
          const bk = Object.keys(b || {});
          if (ak.length !== bk.length) return false;
          for (const k of ak) {
            if (!b || !Object.prototype.hasOwnProperty.call(b, k) || b[k] !== a[k]) return false;
          }
          return true;
        };
        const sameArray = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
        const catalogErrorMessage = (error) => {
          const err = error || {};
          const code = typeof err.code === 'string' ? err.code : '';
          if (code === 'not_configured') return '请先填写并保存 API Key。';
          if (code === 'http_401') return 'API Key 无效或未通过网关验证（HTTP 401），请检查后重新保存并拉取。';
          if (code === 'http_404') return '网关地址可能不正确（HTTP 404），请检查 baseURL。';
          if (code === 'empty_catalog') return '网关没有返回可用模型，请检查网关控制台。';
          if (code === 'gateway_unreachable') return '无法连接网关，请确认 wb2api 正在运行且网关地址正确。';
          if (code === 'provider_unavailable') return '模型 provider 尚未就绪，请稍后重试或重启插件。';
          const status = err.status || (code.startsWith('http_') ? code.slice(5) : '');
          if (status) {
            return '拉取模型失败（HTTP ' + status + '）'
              + (err.message && err.message !== ('HTTP ' + status) ? '：' + err.message : '');
          }
          return '拉取模型失败：' + (err.message || code || '未知错误');
        };

        // POST the catalog refresh endpoint. After a connection save the Host
        // may still be committing the volatile refs, so a not_configured reply
        // is retried briefly instead of surfacing a false error.
        const requestCatalog = async () => {
          let last = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            let res;
            try {
              res = await fetch(REFRESH_ROUTE, { method: 'POST', headers: { accept: 'application/json' }, cache: 'no-store' });
            } catch (e) {
              return { ok: false, error: { code: 'gateway_unreachable', message: String((e && e.message) || e) } };
            }
            let body = null;
            try { body = await res.json(); } catch {}
            if (!res.ok) {
              const statusCode = res.status === 401 ? 'http_401' : res.status === 404 ? 'http_404' : 'http_error';
              return { ok: false, error: { code: statusCode, status: res.status, message: 'HTTP ' + res.status } };
            }
            if (body && body.ok === true && Array.isArray(body.models)) {
              if (body.models.length === 0) return { ok: false, error: { code: 'empty_catalog', message: '网关没有返回可用模型' } };
              return body;
            }
            last = (body && body.error && typeof body.error === 'object')
              ? { ok: false, error: body.error }
              : { ok: false, error: { code: 'invalid_response', message: '网关返回了意外的响应' } };
            if (last.error.code === 'not_configured' && attempt < 2) {
              await new Promise((resolve) => setTimeout(resolve, 250));
              continue;
            }
            return last;
          }
          return last || { ok: false, error: { code: 'gateway_unreachable', message: '未知错误' } };
        };

        // Normalize bare legacy ids to the first matching prefixed route when
        // that route is currently advertised, while KEEPING ids that are not
        // in the current catalog. A transiently missing selected model must
        // survive catalog shrink + recovery untouched.
        const reconcileSelection = (ids, models) => {
          const PREFIX_RE = /^[a-z]+:/i;
          const out = [];
          const seen = new Set();
          for (const id of ids || []) {
            if (typeof id !== 'string' || id.length === 0) continue;
            let norm = id;
            if (!PREFIX_RE.test(id)) {
              const hit = models.find(m => m.id.replace(PREFIX_RE, '') === id);
              if (hit) norm = hit.id;
            }
            if (!seen.has(norm)) {
              seen.add(norm);
              out.push(norm);
            }
          }
          return out;
        };

        const initFromSaved = (models, enabledSeed, namesSeed) => {
          const enabled = Array.isArray(enabledSeed) ? enabledSeed : [];
          const savedNames = (namesSeed && typeof namesSeed === 'object' && !Array.isArray(namesSeed)) ? namesSeed : {};
          // Empty selection means "all" — show every box checked. Otherwise
          // keep the saved ids in their saved order; currently unavailable ids
          // stay in the selection and simply don't render until they return.
          const resolved = reconcileSelection(enabled, models);
          const nextSelected = enabled.length === 0 ? models.map(m => m.id) : resolved;
          const clean = cleanNamesOf(savedNames);
          setSelected(nextSelected);
          selectedRef.current = nextSelected;
          setNameOverrides(clean);
          nameOverridesRef.current = clean;
          baselineSelectedRef.current = nextSelected.slice();
          baselineNamesRef.current = { ...clean };
        };

        const loadCatalog = async ({
          initial = false,
          enabledSeed = savedConfigRef.current.enabled,
          namesSeed = savedConfigRef.current.names,
        } = {}) => {
          if (!alive.current) return false;
          setCatalogBusy(true);
          if (initial || !catalogLoadedRef.current) setModelsState('loading');
          const result = await requestCatalog();
          if (!alive.current) return false;
          try {
            if (result && result.ok === true) {
              const models = result.models
                .filter(m => m && typeof m.id === 'string' && m.id.length > 0)
                .map(m => ({ id: m.id, name: typeof m.name === 'string' && m.name ? m.name : m.id }));
              if (models.length === 0) {
                setModelError(catalogErrorMessage({ code: 'empty_catalog' }));
                setModelsState((!catalogLoadedRef.current || allModelsRef.current.length === 0) ? 'error' : 'ready');
                return false;
              }
              setAllModels(models);
              allModelsRef.current = models;
              setHasKey(true);
              setModelError('');
              if (initial || !catalogLoadedRef.current) {
                initFromSaved(models, enabledSeed, namesSeed);
              } else {
                // Keep every selected id (including ones the gateway has
                // temporarily stopped advertising); only resolve legacy bare
                // ids and dedupe. Apply the same reconciliation to the
                // baseline so catalog churn alone never makes the card dirty.
                const cur = reconcileSelection(selectedRef.current, models);
                const base = reconcileSelection(baselineSelectedRef.current, models);
                selectedRef.current = cur;
                setSelected(cur);
                baselineSelectedRef.current = base;
              }
              catalogLoadedRef.current = true;
              setModelsState('ready');
              return true;
            }
            const err = (result && result.error) || { code: 'gateway_unreachable', message: '请求失败' };
            setModelError(catalogErrorMessage(err));
            if (!catalogLoadedRef.current || allModelsRef.current.length === 0) setModelsState('error');
            else setModelsState('ready');
            return false;
          } finally {
            if (alive.current) setCatalogBusy(false);
          }
        };

        useEffect(() => {
          if (isSummary) return;
          alive.current = true;
          (async () => {
            try {
              const [cfgRes, catalogRes] = await Promise.all([
                fetch(CONFIG_ROUTE, { headers: { accept: 'application/json' }, cache: 'no-store' }),
                fetch(MODELS_ROUTE, { headers: { accept: 'application/json' }, cache: 'no-store' }),
              ]);
              if (!alive.current) return;
              if (!cfgRes.ok) throw new Error('HTTP ' + cfgRes.status);
              const cfg = await cfgRes.json();
              if (!alive.current) return;
              const enabled = Array.isArray(cfg.enabledModels) ? cfg.enabledModels : [];
              const savedNames = (cfg.modelNames && typeof cfg.modelNames === 'object' && !Array.isArray(cfg.modelNames))
                ? cfg.modelNames : {};
              savedConfigRef.current = { enabled: enabled.slice(), names: { ...savedNames } };
              const cfgHasKey = cfg.hasKey === true;
              setHasKey(cfgHasKey);
              if (!cfgHasKey) {
                setAllModels([]);
                allModelsRef.current = [];
                setNameOverrides(savedNames);
                nameOverridesRef.current = savedNames;
                const clean = cleanNamesOf(savedNames);
                baselineSelectedRef.current = [];
                baselineNamesRef.current = { ...clean };
                catalogLoadedRef.current = false;
                setSelected([]);
                selectedRef.current = [];
                setModelsState('unconfigured');
                return;
              }
              if (!catalogRes.ok) throw new Error('HTTP ' + catalogRes.status);
              const catalogBody = await catalogRes.json();
              if (!alive.current) return;
              const cached = (catalogBody && Array.isArray(catalogBody.models)) ? catalogBody.models : [];
              const models = cached
                .filter(m => m && typeof m.id === 'string' && m.id.length > 0)
                .map(m => ({ id: m.id, name: typeof m.name === 'string' && m.name ? m.name : m.id }));
              if (models.length === 0) {
                // Opening the page never hits the gateway. Prompt the user to
                // use "重新拉取模型" when the Host has no cached catalog yet.
                setAllModels([]);
                allModelsRef.current = [];
                catalogLoadedRef.current = false;
                setSelected([]);
                selectedRef.current = [];
                setNameOverrides(savedNames);
                nameOverridesRef.current = savedNames;
                const clean = cleanNamesOf(savedNames);
                baselineSelectedRef.current = [];
                baselineNamesRef.current = { ...clean };
                setModelsState('empty');
                return;
              }
              setAllModels(models);
              allModelsRef.current = models;
              initFromSaved(models, enabled, savedNames);
              catalogLoadedRef.current = true;
              setModelsState('ready');
            } catch (e) {
              if (!alive.current) return;
              setModelsState('error');
              setModelError('读取插件配置或模型缓存失败：' + String((e && e.message) || e));
            }
          })();
          return () => {
            alive.current = false;
            if (modelFlashTimer.current) clearTimeout(modelFlashTimer.current);
            if (connectionFlashTimer.current) clearTimeout(connectionFlashTimer.current);
          };
        }, [isSummary]);

        const showConnectionFlash = () => {
          setConnectionSaved(true);
          if (connectionFlashTimer.current) clearTimeout(connectionFlashTimer.current);
          connectionFlashTimer.current = setTimeout(() => { if (alive.current) setConnectionSaved(false); }, 2000);
        };

        // Top connection action: save staged baseURL / apiKey, then fetch the
        // gateway catalog. When connection fields are clean it only refetches.
        const saveConnectionAndFetch = async () => {
          if (connectionSaving || catalogBusy || modelSaving) return;
          const current = store.getSnapshot();
          if (!current || current.available === false || current.writable === false) return;
          const dirtyFields = !!current.dirty;
          const keyDraft = (current.apiKey && typeof current.apiKey.text === 'string') ? current.apiKey.text.trim() : '';
          const canUseKey = hasKey || keyDraft.length > 0;
          if (!dirtyFields) {
            if (!hasKey) return;
            if (!catalogLoadedRef.current) setModelsState('loading');
            await loadCatalog({ initial: !catalogLoadedRef.current });
            return;
          }
          if (!canUseKey) return;
          setConnectionSaving(true);
          setFormError('');
          try {
            await form.save();
            if (!alive.current) return;
            const after = store.getSnapshot();
            if (!after || after.failed || after.dirty) {
              setFormError('保存连接信息失败，请检查后重试');
              return;
            }
            if (keyDraft.length > 0) setHasKey(true);
            const ok = await loadCatalog({ initial: !catalogLoadedRef.current });
            if (!alive.current) return;
            if (ok) showConnectionFlash();
          } catch (e) {
            if (alive.current) setFormError('保存连接信息失败：' + String((e && e.message) || e));
          } finally {
            if (alive.current) setConnectionSaving(false);
          }
        };

        const saveModels = async () => {
          if (modelsState !== 'ready' || modelSaving || connectionSaving || catalogBusy) return;
          const latestForm = store.getSnapshot();
          if (!latestForm || latestForm.available === false || latestForm.writable === false) return;
          if (latestForm.dirty) {
            setModelSaveError('网关连接有未保存更改，请先点击上方「保存并拉取模型」');
            return;
          }
          const ids = selectedRef.current.slice();
          const cleanNames = cleanNamesOf(nameOverridesRef.current);
          if (sameArray(ids, baselineSelectedRef.current) && sameNames(cleanNames, baselineNamesRef.current)) return;
          setModelSaving(true);
          setModelSaveError('');
          try {
            const snap = typeof scope.getSnapshot === 'function' ? scope.getSnapshot() : null;
            const accepted = await scope.mutate([
              { op: 'set', path: ['enabledModels'], value: ids },
              { op: 'set', path: ['modelNames'], value: cleanNames },
            ], snap && snap.revision);
            if (!alive.current) return;
            if (accepted === false) throw new Error('配置写入被拒绝（可能已被其他窗口修改）');
            baselineSelectedRef.current = ids.slice();
            selectedRef.current = ids.slice();
            baselineNamesRef.current = { ...cleanNames };
            nameOverridesRef.current = cleanNames;
            setNameOverrides(cleanNames);
            setModelSaved(true);
            if (modelFlashTimer.current) clearTimeout(modelFlashTimer.current);
            modelFlashTimer.current = setTimeout(() => { if (alive.current) setModelSaved(false); }, 2000);
          } catch (e) {
            if (alive.current) setModelSaveError('保存模型设置失败：' + String((e && e.message) || e));
          } finally {
            if (alive.current) setModelSaving(false);
          }
        };

        const discardAll = () => {
          if (connectionSaving || catalogBusy || modelSaving) return;
          actions.discard();
          const baseSel = baselineSelectedRef.current.slice();
          selectedRef.current = baseSel;
          setSelected(baseSel);
          const baseNames = { ...baselineNamesRef.current };
          nameOverridesRef.current = baseNames;
          setNameOverrides(baseNames);
          setFormError('');
          setModelSaveError('');
          setModelSaved(false);
          setConnectionSaved(false);
        };
        const toggleModel = (id) => setSelected((cur) => cur.includes(id) ? cur.filter(x => x !== id) : cur.concat([id]));
        // Drop a dragged enabled model before/after another enabled model in
        // `selected`; that array order is exactly the selector display order.
        const reorderSelected = (draggedId, targetId, after) => setSelected((cur) => {
          if (draggedId === targetId) return cur;
          const from = cur.indexOf(draggedId);
          if (from < 0) return cur;
          const next = cur.slice();
          next.splice(from, 1);
          const target = next.indexOf(targetId);
          if (target < 0) return cur;
          next.splice(after ? target + 1 : target, 0, draggedId);
          return next;
        });
        const displayNameOf = (m) => {
          const custom = nameOverrides[m.id];
          return typeof custom === 'string' && custom.trim() ? custom.trim() : m.name;
        };

        if (isSummary) {
          const b = state && state.baseURL && state.baseURL.text;
          const k = state && state.apiKey && state.apiKey.overridden;
          return h('span', null, '网关：' + (b || 'http://127.0.0.1:3012') + ' · Key：' + (k ? '已设置' : '未设置'));
        }
        const formDisabled = !state || state.available === false || state.writable === false || state.saving;
        const fieldsDisabled = formDisabled || connectionSaving || catalogBusy;
        const cleanNames = cleanNamesOf(nameOverrides);
        const connectionDirty = !!(state && state.dirty);
        const modelDirty = modelsState === 'ready'
          && (!sameArray(selected, baselineSelectedRef.current) || !sameNames(cleanNames, baselineNamesRef.current));
        const anyDirty = connectionDirty || modelDirty;

        const keyDraft = (state && state.apiKey && typeof state.apiKey.text === 'string') ? state.apiKey.text.trim() : '';
        const hasUsableKey = hasKey || keyDraft.length > 0;
        const topBusy = connectionSaving || catalogBusy;
        const needsConnectionSave = connectionDirty || (!hasKey && !catalogLoadedRef.current);
        const topLabel = connectionSaving ? '保存并拉取中…'
          : catalogBusy ? '拉取中…'
          : needsConnectionSave ? '保存并拉取模型'
          : '重新拉取模型';
        const topDisabled = !state || state.available === false || state.writable === false || state.invalid === true
          || topBusy || modelSaving || !hasUsableKey;
        const topButtonClass = 'wb2c-btn' + (needsConnectionSave ? ' primary' : '');
        const bottomBusy = connectionSaving || catalogBusy || modelSaving || (state && state.saving === true);
        const modelSaveDisabled = bottomBusy || !state || state.available === false || state.writable === false
          || modelsState !== 'ready' || !modelDirty || connectionDirty;
        const discardDisabled = bottomBusy || !state || state.available === false || state.writable === false || !anyDirty;
        const statusText = modelSaved ? '已保存并生效 ✓'
          : connectionDirty ? '● 网关连接有未保存更改'
          : modelDirty ? '● 有未保存的模型更改'
          : connectionSaved ? '已保存并生效 ✓'
          : modelsState === 'empty' ? '模型目录尚未加载'
          : '所有更改已保存';
        const field = (spec, label, secret) => h('label', { key: spec, style: { display: 'block', margin: '12px 0' } },
          h('div', { style: { fontSize: 13, opacity: .8, marginBottom: 4 } }, label),
          h('input', {
            type: secret ? 'password' : 'text',
            value: (state && state[spec] && state[spec].text) || '',
            placeholder: secret ? '粘贴 wb2api 网关密钥 sk-…（留空不变）' : 'http://127.0.0.1:3012',
            disabled: fieldsDisabled,
            onChange: (e) => edit(spec, e.target.value),
            style: inputStyle,
          })
        );

        const byId = new Map(allModels.map(m => [m.id, m]));
        const enabledList = selected.map(id => byId.get(id)).filter(Boolean);
        const enabledSet = new Set(selected);
        const unselectedList = allModels.filter(m => !enabledSet.has(m.id));
        const allIds = new Set(allModels.map(m => m.id));
        // Selected ids the gateway currently does not advertise. They stay in
        // `selected` (hidden but retained) so a recovered catalog brings them
        // straight back without needing to re-pick or reload the page.
        const staleIds = selected.filter(id => !allIds.has(id));

        const renderModelRow = (m, orderIndex) => {
          const isEnabled = orderIndex >= 0;
          const dragging = isEnabled && dragId === m.id;
          const overHere = isEnabled && dropTarget && dropTarget.id === m.id;
          const dropIndicator = overHere
            ? (dropTarget.after ? 'inset 0 -2px 0 0 var(--accent-color, #2f6fed)' : 'inset 0 2px 0 0 var(--accent-color, #2f6fed)')
            : undefined;
          const dragHandlers = isEnabled ? {
            onDragOver: (e) => {
              if (dragId === null) return;
              e.preventDefault();
              try { e.dataTransfer.dropEffect = 'move'; } catch {}
              const rect = e.currentTarget.getBoundingClientRect();
              const after = e.clientY > rect.top + rect.height / 2;
              setDropTarget((cur) => {
                if (cur && cur.id === m.id && cur.after === after) return cur;
                return { id: m.id, after };
              });
            },
            onDrop: (e) => {
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              const after = e.clientY > rect.top + rect.height / 2;
              if (dragId !== null) reorderSelected(dragId, m.id, after);
              setDragId(null);
              setDropTarget(null);
            },
          } : {};
          return h('div', {
            key: m.id,
            'data-wb2c-row': m.id,
            ...dragHandlers,
            style: {
              display: 'flex', alignItems: 'center', gap: 8,
              padding: isEnabled ? '4px 6px' : '3px 6px',
              marginBottom: isEnabled ? 3 : 0,
              fontSize: 13,
              ...(isEnabled ? { borderRadius: 6, background: 'rgba(127,127,127,.08)' } : {}),
              ...(dragging ? { opacity: .45 } : {}),
              ...(dropIndicator ? { boxShadow: dropIndicator } : {}),
            },
          },
            isEnabled ? h('span', {
              draggable: true,
              title: '按住拖动调整顺序',
              'aria-label': '拖动调整顺序',
              onDragStart: (e) => {
                setDragId(m.id);
                setDropTarget(null);
                try {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', m.id);
                  const row = e.currentTarget.closest('[data-wb2c-row]');
                  if (row && e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(row, 24, 16);
                } catch {}
              },
              onDragEnd: () => { setDragId(null); setDropTarget(null); },
              style: {
                cursor: 'grab', userSelect: 'none', flex: '0 0 auto',
                padding: '0 2px', opacity: dragging ? .9 : .55, fontSize: 14, lineHeight: 1, letterSpacing: '-2px',
              },
            }, '⋮⋮') : null,
            isEnabled ? h('span', {
              title: '模型选择器中的顺序',
              style: { width: 20, flex: '0 0 20px', textAlign: 'right', fontSize: 12, fontWeight: 600, opacity: .75, fontVariantNumeric: 'tabular-nums' },
            }, String(orderIndex + 1)) : null,
            h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: '1 1 auto', minWidth: 0 } },
              h('input', { type: 'checkbox', checked: isEnabled, onChange: () => toggleModel(m.id) }),
              h('span', null, displayNameOf(m) + ' · '),
              h('code', { style: { fontSize: 12, opacity: .85 } }, m.id)
            ),
            h('input', {
              type: 'text',
              value: typeof nameOverrides[m.id] === 'string' ? nameOverrides[m.id] : '',
              placeholder: m.name,
              title: '自定义显示名，留空使用默认名',
              'aria-label': m.name + ' 的显示名',
              onChange: (e) => setNameOverrides((cur) => ({ ...cur, [m.id]: e.target.value })),
              style: { ...inputStyle, width: 170, flex: '0 0 170px', padding: '4px 8px', fontSize: 12 },
            })
          );
        };
        const sectionLabel = (text) => h('div', { style: { fontSize: 12, fontWeight: 600, opacity: .7, padding: '6px 0 4px' } }, text);

        const warningStyle = {
          fontSize: 12, lineHeight: 1.5, marginBottom: 10, padding: '8px 10px',
          borderRadius: 6, background: 'var(--dsw-alias-state-warning-fill, rgba(210,153,34,.12))',
          color: 'var(--dsw-alias-state-warning-text, #d29922)',
        };
        const modelSection = h('div', { key: 'models', style: { marginTop: 18, borderTop: '1px solid var(--border-color,rgba(127,127,127,.25))', paddingTop: 12 } },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
            h('div', { style: { fontSize: 14, fontWeight: 600 } }, '模型与顺序'),
            h('span', { style: { fontSize: 12, opacity: .6 } }, catalogBusy && allModels.length > 0 ? '正在拉取模型目录…'
              : modelsState === 'ready' ? '修改后点击底部「保存模型设置」' : '')
          ),
          h('div', { style: { fontSize: 12, opacity: .6, marginBottom: 10 } }, '只勾选需要的模型；不勾选（全选）则使用网关全部模型。每行右侧可填自定义显示名，留空使用默认名。已启用的模型列在上方，按住行首 ⋮⋮ 手柄拖动调整顺序（即模型选择器里的顺序），保存后生效。'),
          modelsState === 'unconfigured' ? h('div', { style: { fontSize: 12, opacity: .75, lineHeight: 1.7, padding: '8px 0' } }, '填写并保存网关地址与 API Key 后，会自动拉取可用模型。')
          : modelsState === 'loading' && allModels.length === 0 ? h('div', { className: 'wb2c-note' }, catalogBusy ? '正在拉取网关模型列表…' : '正在读取插件配置…')
          : modelsState === 'empty' ? h('div', { style: { padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border-color,rgba(127,127,127,.25))' } },
              h('div', { style: { fontSize: 12, opacity: .78, lineHeight: 1.6 } }, '模型目录尚未加载。'),
              h('div', { style: { fontSize: 12, opacity: .65, marginTop: 4, lineHeight: 1.6 } }, '点击上方「重新拉取模型」从网关获取可用模型。')
            )
          : (modelsState === 'error' || allModels.length === 0) ? h('div', { style: { padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border-color,rgba(127,127,127,.25))' } },
              h('div', { className: 'wb2c-err', style: { fontSize: 12, lineHeight: 1.6 } }, modelError || '模型列表尚未加载。'),
              h('div', { style: { fontSize: 12, opacity: .65, marginTop: 6, lineHeight: 1.6 } }, '修改连接信息后点击上方「保存并拉取模型」；连接已保存时点击「重新拉取模型」重试。')
            )
          : h('div', null,
              modelError ? h('div', { style: warningStyle }, '模型列表刷新失败：' + modelError + '（下方保留上次的可用模型）') : null,
              staleIds.length > 0 ? h('div', { style: warningStyle },
                h('div', null, '以下已选模型当前未被网关返回，已保留在已选中；恢复返回后会自动重新启用：' + staleIds.join('、')),
                h('button', {
                  className: 'wb2c-btn',
                  title: '从已选列表移除这些暂不可用的模型（点底部「保存模型设置」后持久化）',
                  style: { marginTop: 6, padding: '4px 10px', fontSize: 12 },
                  onClick: () => setSelected((cur) => cur.filter((id) => allIds.has(id))),
                }, '清除失效项')
              ) : null,
              h('div', { style: { display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' } },
                h('button', {
                  className: 'wb2c-btn',
                  title: '把其余模型追加到已启用列表末尾，不打乱已有顺序',
                  onClick: () => setSelected((cur) => {
                    const have = new Set(cur);
                    return cur.concat(allModels.filter(m => !have.has(m.id)).map(m => m.id));
                  }),
                }, '全选'),
                h('button', { className: 'wb2c-btn', onClick: () => setSelected([]) }, '全不选'),
                h('button', {
                  className: 'wb2c-btn',
                  title: '只把已启用模型按网关目录顺序排列',
                  onClick: () => setSelected((cur) => {
                    const has = new Set(cur);
                    const available = allModels.map(m => m.id).filter(id => has.has(id));
                    const availableSet = new Set(available);
                    // Never drop temporarily unavailable selected ids; keep
                    // them after the ordered available ones.
                    return available.concat(cur.filter(id => !availableSet.has(id)));
                  }),
                }, '按网关顺序'),
                h('span', { style: { fontSize: 12, opacity: .6, alignSelf: 'center' } },
                  '已选 ' + enabledList.length + ' / ' + allModels.length
                  + (staleIds.length > 0 ? '（另有 ' + staleIds.length + ' 个已选暂不可用）' : ''))
              ),
              sectionLabel('已启用（' + enabledList.length + '）· 拖动行首 ⋮⋮ 调整顺序（即模型选择器中的显示顺序）'),
              h('div', { style: { maxHeight: 240, overflowY: 'auto', border: '1px solid var(--border-color,rgba(127,127,127,.25))', borderRadius: 8, padding: '4px 8px 6px' } },
                enabledList.length > 0
                  ? enabledList.map((m, i) => renderModelRow(m, i))
                  : h('div', { style: { fontSize: 12, opacity: .65, padding: '2px 6px 6px' } },
                      selected.length > 0
                        ? '当前没有可用的已选模型；上方失效项会保留，网关恢复后自动重新启用。'
                        : '尚未启用任何模型。保存后将按默认行为使用网关全部模型。')
              ),
              unselectedList.length > 0 ? h('div', { style: { marginTop: 10 } },
                sectionLabel('未启用（' + unselectedList.length + '）'),
                h('div', { style: { maxHeight: 360, overflowY: 'auto', border: '1px solid var(--border-color,rgba(127,127,127,.25))', borderRadius: 8, padding: '4px 8px 6px' } },
                  unselectedList.map(m => renderModelRow(m, -1))
                )
              ) : null
            )
        );

        return h('div', null,
          h('h3', { style: { fontSize: 15, fontWeight: 600, margin: '0 0 6px' } }, '网关配置'),
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, margin: '12px 0 4px', flexWrap: 'wrap' } },
            h('div', { style: { fontSize: 13, fontWeight: 600 } }, '网关连接'),
            h('button', {
              className: topButtonClass,
              disabled: topDisabled,
              title: connectionDirty ? '保存网关连接并拉取可用模型' : '重新从网关拉取可用模型',
              onClick: saveConnectionAndFetch,
            }, topLabel)
          ),
          field('baseURL', '网关地址（baseURL）', false),
          field('apiKey', 'API Key（apiKey）', true),
          h('div', { style: { fontSize: 12, opacity: .6, lineHeight: 1.6, marginTop: 2 } }, hasKey
            ? '修改地址或 Key 后点击「保存并拉取模型」；无改动时按钮为「重新拉取模型」。'
            : '填写网关地址和 API Key 后点击「保存并拉取模型」。'),
          formError ? h('div', { className: 'wb2c-err', style: { fontSize: 12, marginTop: 8 } }, formError) : null,
          modelSection,
          connectionDirty ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-state-warning-text, #d29922)', marginTop: 10 } }, '网关连接有未保存更改，请先点击上方「保存并拉取模型」。') : null,
          modelSaveError ? h('div', { className: 'wb2c-err', style: { fontSize: 12, marginTop: 8 } }, modelSaveError) : null,
          h('div', { style: { marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--border-color,rgba(127,127,127,.25))', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('span', { style: { fontSize: 12, opacity: .68, marginRight: 'auto' } }, statusText),
            h('button', { className: 'wb2c-btn', disabled: discardDisabled, onClick: discardAll }, '放弃更改'),
            h('button', { className: 'wb2c-btn primary', disabled: modelSaveDisabled, onClick: saveModels }, modelSaving ? '保存中…' : (modelSaved ? '已保存 ✓' : '保存模型设置'))
          )
        );
      }

      // Hint shown inside the WorkBuddy provider card on the Models page.
      // The Models editor treats our runtime-registered provider as an unknown
      // adapter family and shows a generic "edit cordis.patch.yml" message;
      // this corrects it and offers a direct jump to our config card.
      function WorkbuddyCardHint(props = {}) {
        const provider = props.provider;
        if (!provider || provider.provider !== 'workbuddy') return null;
        return h('div', {
          style: {
            margin: '6px 0 10px', padding: '10px 12px', borderRadius: 8,
            border: '1px solid var(--dsw-alias-state-info-border, var(--border-color, rgba(127,127,127,.3)))',
            background: 'var(--dsw-alias-state-info-fill, rgba(127,127,127,.06))',
            fontSize: 13, lineHeight: 1.55,
          },
        },
          h('div', null, 'WorkBuddy 的地址、API Key 和启用的模型在插件配置卡片中修改，不在此处编辑。'),
          h('button', {
            className: 'wb2c-btn',
            style: { marginTop: 8 },
            onClick: openConfig,
            title: '打开 WorkBuddy 网关控制台插件的配置卡片',
          }, '打开配置 ↗')
        );
      }

      return {
        register() {
          const offs = [];
          const slotsToRegister = [
            ['plugins.bundle.config', SETTINGS_ENTRY_ID],
            ['plugins.row.config', SETTINGS_ENTRY_ID + '#' + SETTINGS_ENTRY_ID],
          ];
          for (const [slot, key] of slotsToRegister) {
            try {
              offs.push(ctx.slots.inject(slot, () => ctx.slots.register({
                name: slot, key, locale: NS,
                inject: () => ({ hooks: { settingsCard: store }, ...actions }),
              }, SettingsCard)));
            } catch (e) { console.warn('[wb2api-console] ' + slot + ' failed:', String((e && e.message) || e)); }
          }
          // Correct the misleading hint on our provider's Models-page card.
          try {
            offs.push(ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
              name: 'settings.models.provider-card', key: SETTINGS_ENTRY_ID, locale: NS,
              inject: () => ({}),
            }, WorkbuddyCardHint)));
          } catch (e) { console.warn('[wb2api-console] provider-card hint failed:', String((e && e.message) || e)); }
          return () => { for (const off of offs) { try { off?.(); } catch {} } try { form.dispose?.(); } catch {} };
        },
      };
    }

    function Panel({ openConsole, store, openConfig }) {
      const [snap, setSnap] = useState(() => store.getSnapshot());
      const [apiKey, setApiKey] = useState('');
      const [keyLoaded, setKeyLoaded] = useState(false);
      const [effectiveBase, setEffectiveBase] = useState(CONSOLE_URL.replace(/\/panel\/?$/, ''));
      const [copied, setCopied] = useState(false);
      const alive = useRef(true);

      useEffect(() => store.subscribe(() => { if (alive.current) setSnap(store.getSnapshot()); }), [store]);

      const data = snap.status;
      const error = snap.error;
      const loading = snap.loading;
      const last = snap.last;
      const load = store.refresh;

      useEffect(() => {
        fetch(KEY_ROUTE, { headers: { accept: 'application/json' }, cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((body) => {
            if (!alive.current) return;
            setKeyLoaded(true);
            if (!body) return;
            if (typeof body.key === 'string') setApiKey(body.key);
            if (typeof body.baseURL === 'string' && body.baseURL) setEffectiveBase(body.baseURL.replace(/\/+$/, ''));
          })
          .catch(() => { if (alive.current) setKeyLoaded(true); });
      }, []);

      const handleCopy = async () => {
        if (!apiKey) return;
        const ok = await copyText(apiKey);
        if (alive.current) {
          setCopied(ok ? 'ok' : 'fail');
          setTimeout(() => { if (alive.current) setCopied(false); }, 1800);
        }
      };

      const accounts = (data && Array.isArray(data.accounts)) ? data.accounts : [];
      const sum = (pick) => accounts.reduce((a, x) => a + (pick(x) || 0), 0);
      const totalCredits = sum((x) => x.credits);
      const totalRequests = sum((x) => x.token_usage && x.token_usage.request_count);
      const totalTokens = sum((x) => x.token_usage && x.token_usage.total_tokens);
      const healthy = data ? data.healthy : 0;

      return h('div', { className: 'wb2c-root' },
        h('style', null, css),
        h('div', { className: 'wb2c-head' },
          h('div', null,
            h('div', { className: 'wb2c-title' }, 'WorkBuddy 网关'),
            h('div', { className: 'wb2c-sub' },
              'wb2api 本地控制台 · ' + effectiveBase + ' · ',
              h('a', {
                href: HOMEPAGE_URL,
                target: '_blank',
                rel: 'noopener,noreferrer',
                title: '打开 wb2api (workbuddy-free) 项目主页',
                style: { color: 'var(--accent-color, #2f6fed)', textDecoration: 'none', cursor: 'pointer' },
              }, '项目主页 ↗')
            )
          ),
          h('div', { style: { display: 'flex', gap: 8 } },
            h('button', { className: 'wb2c-btn', onClick: load, title: '刷新' }, loading ? h('span', { className: 'wb2c-spin' }) : '刷新'),
            openConfig ? h('button', { className: 'wb2c-btn', onClick: openConfig, title: '打开本插件详情页，可修改网关地址和 API Key' }, '配置 ↗') : null,
            h('button', { className: 'wb2c-btn primary', onClick: () => openConsole(effectiveBase + '/panel/') }, '打开完整控制台 ↗')
          )
        ),
        error ? h('div', { className: 'wb2c-card', style: { marginBottom: 16 } },
          h('div', { className: 'wb2c-k wb2c-err' }, '连接失败'),
          h('div', { className: 'wb2c-v sm' }, error),
          h('div', { className: 'wb2c-note' }, errorHint(error))
        ) : null,
        h('div', { className: 'wb2c-grid' },
          h('div', { className: 'wb2c-card' },
            h('div', { className: 'wb2c-k' }, '网关状态'),
            h('div', {
              className: 'wb2c-v ' + (error ? 'wb2c-err' : (healthy > 0 ? 'wb2c-ok' : 'wb2c-warn')),
              style: { fontSize: (error || healthy === 0) ? 20 : undefined },
            },
              error ? '未连接' : (loading && !data ? '连接中…' : (healthy > 0 ? '运行中' : '无账号'))
            )
          ),
          h('div', { className: 'wb2c-card' },
            h('div', { className: 'wb2c-k' }, '账号余额（积分）'),
            h('div', { className: 'wb2c-v' }, fmtNum(totalCredits))
          ),
          h('div', { className: 'wb2c-card' },
            h('div', { className: 'wb2c-k' }, '累计请求（全部账号）'),
            h('div', { className: 'wb2c-v' }, fmtNum(totalRequests))
          ),
          h('div', { className: 'wb2c-card' },
            h('div', { className: 'wb2c-k' }, '累计 Token（全部账号）'),
            h('div', { className: 'wb2c-v' }, fmtNum(totalTokens))
          )
        ),
        h('div', { className: 'wb2c-section' },
          h('h3', null, '账号'),
          accounts.length === 0
            ? h('div', { className: 'wb2c-note' }, error ? '无法获取账号列表（网关未连接）。' : (loading && !data ? '正在读取账号…' : '暂无账号，请在完整控制台中添加。'))
            : accounts.map((a) => h('div', { className: 'wb2c-row', key: a.uid },
                h('span', { style: { fontWeight: 600 } }, a.nickname || a.uid.slice(0, 8)),
                h('span', { className: 'wb2c-tag' }, a.realm || '-'),
                (() => {
                  const reason = accountReason(a);
                  const label = a.disabled ? '已禁用' : (a.cooling ? '冷却中' : '健康');
                  return h('span', {
                    className: 'wb2c-tag ' + (a.disabled ? 'wb2c-err' : (a.cooling ? 'wb2c-warn' : 'wb2c-ok')),
                    title: reason.raw || undefined,
                    style: { maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                  }, label + (reason.text ? ' · ' + reason.text : ''));
                })(),
                h('span', null, '积分 ' + fmtNum(a.credits)),
                h('span', null, '请求 ' + fmtNum(a.token_usage && a.token_usage.request_count)),
                h('span', null, 'Token ' + fmtNum(a.token_usage && a.token_usage.total_tokens)),
                h('span', null, '即将到期 ' + fmtNum(a.credits_expiring)),
                a.token_usage && a.token_usage.last_model
                  ? h('span', { style: { opacity: .6, marginLeft: 'auto' } }, '最近：' + a.token_usage.last_model)
                  : null
              ))
        ),
        h('div', { className: 'wb2c-section' },
          h('h3', null, '网关密钥'),
          h('div', { className: 'wb2c-row' },
            h('code', {
              style: {
                fontFamily: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
                fontSize: 13, letterSpacing: '.3px',
                userSelect: apiKey ? 'all' : 'none',
                opacity: (keyLoaded && !apiKey) ? 0.6 : 1,
              },
              title: apiKey ? '已隐藏中间字符，复制可获取完整密钥' : '',
            }, !keyLoaded ? '加载中…' : (!apiKey ? '未配置' : maskKey(apiKey))),
            !keyLoaded || apiKey ? h('button', {
              className: 'wb2c-btn',
              style: { marginLeft: 'auto', minWidth: 72 },
              onClick: handleCopy,
              disabled: !apiKey,
            }, copied === 'ok' ? '已复制 ✓' : (copied === 'fail' ? '复制失败' : '复制')) : h('span', {
              style: { marginLeft: 'auto', fontSize: 12, opacity: .6 },
            }, '请点右上角「配置」填写 API Key'),
            copied === 'fail' ? h('span', { className: 'wb2c-err', style: { fontSize: 12 } }, '请手动选中复制') : null
          )
        ),
        h('div', { className: 'wb2c-note' },
          '此面板为轻量概览，完整管理（账号池、签到、模型列表、用量统计、配置）请点右上角在系统浏览器中打开。',
          last ? '  最后刷新 ' + last.toLocaleTimeString() : ''
        )
      );
    }

    const PANEL_KEY = 'wb2api-console';

    return {
      inject: ['slots'],
      apply(ctx) {
        const t = (key) => ({ nav: 'WorkBuddy 网关', title: 'WorkBuddy 网关' })[key] || key;

        const openConsole = (url) => {
          window.open(url || CONSOLE_URL, '_blank', 'noopener,noreferrer');
        };

        const openConfig = () => {
          // The Models page is a modal (data-shortcut-modal="settings"), not a
          // main panel. closeTopModal() asks the foreground registered modal to
          // close itself through its own onClose — the same path as its X button.
          try {
            const primitives = require('@deepseek-ai/dsh-client-ui-primitives');
            if (primitives && typeof primitives.closeTopModal === 'function') {
              primitives.closeTopModal(document);
            }
          } catch {}
          // Also clear any main panel that may be open underneath.
          try {
            const layout = ctx.get('layout');
            if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(null);
          } catch {}
          try {
            const nav = ctx.get('pluginNavigation');
            if (nav && typeof nav.openBundle === 'function') { nav.openBundle(SETTINGS_ENTRY_ID); return; }
          } catch {}
          try {
            const layout = ctx.get('layout');
            if (layout && typeof layout.selectPanel === 'function') layout.selectPanel('plugins');
          } catch {}
        };

        const store = createStatusStore();
        const stopPolling = store.start();
        ctx.effect(() => () => { stopPolling(); }, NS + ': stop status polling');

        // Register the plugin's configuration card on the Plugins detail page.
        try {
          const card = buildSettingsCard(ctx, openConfig);
          if (card) ctx.effect(card.register, NS + ': config card');
        } catch (e) { console.warn('[wb2api-console] settings card skipped:', String((e && e.message) || e)); }

        const offs = [];
        offs.push(ctx.slots.register({
          name: 'main', key: PANEL_KEY, locale: NS,
          inject: () => ({ openConsole, store, openConfig }),
        }, (props = {}) => h(Panel, {
          openConsole: props.openConsole || openConsole,
          store: props.store || store,
          openConfig: props.openConfig || openConfig,
        })));
        // Status dot at the trailing edge of the sidebar menu row.
        function statusTip(snap) {
          const level = statusLevel(snap.status, snap.error);
          const accounts = (snap.status && Array.isArray(snap.status.accounts)) ? snap.status.accounts : [];
          const healthyCount = accounts.filter(accountHealthy).length;
          const badCount = accounts.length - healthyCount;
          const firstReason = accounts.length > 0
            ? accountReason(accounts.find(a => !accountHealthy(a))).text
            : '';
          const reasonSuffix = firstReason ? ' · ' + firstReason : '';
          if (level === 'offline') return '网关状态：无法连接（连续 ' + (snap.failures || 0) + ' 次探测失败）' + (snap.error ? ' · ' + snap.error : '');
          if (snap.loading && !snap.status) return '网关状态：连接中…';
          if (level === 'ok') return '网关状态：全部正常（' + healthyCount + ' 个账号）';
          if (level === 'warn') return '网关状态：' + healthyCount + ' 正常 / ' + badCount + ' 异常' + reasonSuffix;
          if (level === 'err') return '网关状态：无可用账号（' + badCount + ' 个异常）' + reasonSuffix;
          return 'WorkBuddy 网关';
        }

        // Draw the gateway glyph with a status badge on its top-right corner,
        // plus a custom hover tooltip. The badge lives in the glyph slot rather
        // than the trailing slot because the shell's trailing area overlaps the
        // unpin button on hovered pinned rows.
        function IconWithStatus({ statusStore, size, tipOf }) {
          const [snap, setSnap] = useState(() => statusStore.getSnapshot());
          const [hover, setHover] = useState(false);
          useEffect(() => statusStore.subscribe(() => setSnap(statusStore.getSnapshot())), [statusStore]);
          const level = statusLevel(snap.status, snap.error);
          const s = size || 20;
          const badge = Math.max(5, Math.round(s * 0.36));
          return h('span', {
            style: { position: 'relative', display: 'inline-flex', width: s, height: s, flex: '0 0 auto' },
            onMouseEnter: () => setHover(true),
            onMouseLeave: () => setHover(false),
          },
            h('svg', {
              width: s, height: s, viewBox: '0 0 24 24',
              fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7,
              'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true,
              style: { display: 'block' },
            },
              // router body
              h('rect', { x: 3, y: 11, width: 18, height: 8, rx: 2 }),
              // two antennas
              h('path', { d: 'M7 11V6' }),
              h('path', { d: 'M17 11V6' }),
              h('circle', { cx: 7, cy: 5, r: 1, fill: 'currentColor', stroke: 'none' }),
              h('circle', { cx: 17, cy: 5, r: 1, fill: 'currentColor', stroke: 'none' }),
              // front ports / LEDs
              h('path', { d: 'M6.5 15h.01' }),
              h('path', { d: 'M10 15h.01' }),
              h('path', { d: 'M13.5 15h5' })
            ),
            h('span', {
              'aria-hidden': true,
              style: {
                position: 'absolute', top: -1, right: -1, width: badge, height: badge,
                borderRadius: '50%', background: DOT_COLOR[level],
                border: '1.5px solid var(--dsw-specific-sidebar-fill, transparent)',
                boxShadow: 'none',
                transition: 'background .3s',
              },
            }),
            hover ? h('span', {
              role: 'tooltip',
              style: {
                position: 'absolute', top: '50%', left: 'calc(100% + 10px)', transform: 'translateY(-50%)',
                whiteSpace: 'nowrap', maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis',
                padding: '6px 10px', borderRadius: 6, fontSize: 12, lineHeight: 1.4,
                background: 'var(--tooltip-bg, #2b2b2b)', color: 'var(--tooltip-fg, #e6e6e6)',
                border: '1px solid var(--border-color, rgba(127,127,127,.3))',
                boxShadow: '0 4px 14px rgba(0,0,0,.35)', zIndex: 99999, pointerEvents: 'none',
              },
            }, tipOf(snap)) : null
          );
        }

        offs.push(ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_KEY, order: 20,
          label: () => t('nav'), locale: NS,
          inject: () => ({ statusStore: store }),
        }, (owner = {}) => h(IconWithStatus, {
          size: owner.size || 20,
          statusStore: owner.statusStore || store,
          tipOf: statusTip,
        })));
        ctx.effect(() => () => { for (const off of offs) { try { off?.(); } catch {} } }, NS + ': dispose slots');
      },
    };
  },
});
