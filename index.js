/**
 * Host half of dsh-wb2api-console.
 *
 * Same-origin proxy routes let the DSH panel read the local wb2api gateway
 * without cross-origin requests. Configuration comes from the official DSH
 * configForms / row config path: baseURL and apiKey are volatile Config fields
 * so the client form can update them in place, and we read them live with
 * config.field.get() on every proxied request. No key is baked into code.
 */

import z from '@deepseek-ai/schemastery';

export const Config = z.object({
  baseURL: z.string().loose().volatile(),
  apiKey: z.string().loose().volatile(),
  // Model ids the user wants registered. Empty/absent means "all models".
  enabledModels: z.array(z.string()).loose().volatile(),
  // Per-model display-name overrides: { "<model id>": "<name>" }. Absent or
  // blank entries fall back to the automatically generated display name.
  modelNames: z.dict(z.string()).loose().volatile(),
}).loose();

export const inject = ['webServer', 'credentials'];

const DEFAULT_BASE = 'http://127.0.0.1:3012';

// Minimum catalog used only until the gateway model list is fetched, or when
// the gateway is unreachable. The live catalog comes from /v1/models.
const FALLBACK_MODELS = [
  { id: 'cn:hy4flash-free', name: 'Hy4 flash（免费额度）', contextWindow: 960000, maxTokens: 64000, input: ['text', 'image'], reasoningEfforts: { high: 'high' } },
  { id: 'cn:hy4flash', name: 'Hy4 flash（积分）', contextWindow: 960000, maxTokens: 64000, input: ['text', 'image'], reasoningEfforts: { high: 'high' } },
  { id: 'cn:hy4std', name: 'Hy4', contextWindow: 960000, maxTokens: 64000, input: ['text', 'image'], reasoningEfforts: { high: 'high' } },
  { id: 'cn:deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', contextWindow: 1000000, maxTokens: 64000, input: ['text'], reasoningEfforts: { low: 'low', high: 'high', max: 'max' } },
];

const MODEL_REFRESH_MS = 10 * 60 * 1000;

const MODEL_EFFORT_MAP = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

const PREFIX_RE = /^[a-z]+:/i;

// Display names that differ from what the gateway reports (or disambiguate two
// models the gateway gives the same name). Keyed by the id without its realm.
const DISPLAY_ALIASES = {
  'hy4flash-free': 'Hy4 flash（免费额度）',
  'hy4flash': 'Hy4 flash（积分）',
  'hy4std': 'Hy4',
};

// Canonical casing for brand / product tokens when deriving or normalizing a
// display name. Keys are lower-case tokens as they appear in model ids.
const NAME_TOKEN_CASE = {
  deepseek: 'DeepSeek',
  minimax: 'MiniMax',
  glm: 'GLM',
  gpt: 'GPT',
  kimi: 'Kimi',
  mimo: 'MiMo',
  gemini: 'Gemini',
  step: 'Step',
  hy4: 'Hy4',
  auto: 'Auto',
  preview: 'Preview',
  highspeed: 'Highspeed',
  flash: 'Flash',
  pro: 'Pro',
  sol: 'Sol',
  terra: 'Terra',
  astra: 'Astra',
  luna: 'Luna',
  default: 'Default',
  model: 'Model',
  deep: 'Deep',
  space: 'Space',
  bunny: 'Bunny',
};

// Normalize a name that already comes from the gateway (e.g. "Deepseek-...").
function normalizeDisplayName(name) {
  if (typeof name !== 'string') return '';
  return name.trim().split('-').map((token) => {
    return NAME_TOKEN_CASE[token.toLowerCase()] || token;
  }).join('-');
}

// Build a display name from a bare model id when neither the gateway nor the
// panel API gave one (e.g. "glm-5.4" -> "GLM-5.4").
function prettifyModelName(baseId) {
  return baseId.split('-').map((token) => {
    const canonical = NAME_TOKEN_CASE[token.toLowerCase()];
    if (canonical) return canonical;
    return token.charAt(0).toUpperCase() + token.slice(1);
  }).join('-');
}

/**
 * The default display name for one gateway model id.
 * Precedence: explicit alias -> gateway-provided name -> panel API name ->
 * prettified id. A `global:` model gets a realm suffix so it stays
 * distinguishable from a `cn:` model with the same base id.
 */
function defaultModelName(id, gatewayName, panelNames) {
  const bare = id.replace(PREFIX_RE, '');
  let name = DISPLAY_ALIASES[bare];
  if (!name) {
    if (typeof gatewayName === 'string' && gatewayName.trim() && gatewayName.trim() !== id) {
      name = normalizeDisplayName(gatewayName);
    } else if (panelNames && typeof panelNames.get === 'function') {
      const fromPanel = panelNames.get(bare);
      if (typeof fromPanel === 'string' && fromPanel.trim()) name = normalizeDisplayName(fromPanel);
    }
  }
  if (!name) name = prettifyModelName(bare);
  if (/^global:/i.test(id)) name += '（Global）';
  return name;
}

// Optional friendly-name lookup from the gateway's panel API. Failure here
// never blocks the catalog: the derived name is used instead.
async function fetchPanelNames(baseURL, key) {
  const names = new Map();
  try {
    const res = await fetch(baseURL + '/panel/api/models', {
      headers: { Authorization: 'Bearer ' + key, accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return names;
    const payload = await res.json();
    const rows = payload && Array.isArray(payload.models) ? payload.models : [];
    for (const row of rows) {
      if (!row || typeof row.id !== 'string' || typeof row.name !== 'string') continue;
      const bare = row.id.replace(PREFIX_RE, '');
      const name = row.name.trim();
      if (bare && name) names.set(bare, name);
    }
  } catch {}
  return names;
}

async function fetchGatewayCatalog(baseURL, key) {
  const res = await fetch(baseURL + '/v1/models', {
    headers: { Authorization: 'Bearer ' + key, accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const payload = await res.json();
  const panelNames = await fetchPanelNames(baseURL, key);
  return parseGatewayModels(payload, panelNames);
}

// Resolve the configured ids against the catalog, in the ORDER the ids are
// configured (the enabledModels array is both the whitelist and the display
// order). A prefixed id ("cn:x") matches only that exact route; a legacy bare
// id ("x") matches the FIRST model with that suffix, never every
// cn:/global: route sharing it.
function matchEnabledModels(allModels, enabled) {
  const ordered = [];
  const seen = new Set();
  for (const wanted of enabled) {
    if (typeof wanted !== 'string' || wanted.length === 0) continue;
    let id = null;
    if (PREFIX_RE.test(wanted)) {
      if (allModels.some(m => m.id === wanted)) id = wanted;
    } else {
      const hit = allModels.find(m => m.id.replace(PREFIX_RE, '') === wanted);
      if (hit) id = hit.id;
    }
    if (id !== null && !seen.has(id)) {
      const model = allModels.find(m => m.id === id);
      if (model) { ordered.push(model); seen.add(id); }
    }
  }
  return ordered;
}

function buildProfile(baseURL, models) {
  return {
    displayName: 'WorkBuddy（免费额度/积分）',
    apiKeyEnv: 'WB2API_KEY',
    api: 'openai-completions',
    baseURL: baseURL + '/v1',
    models,
  };
}

function mapGatewayModel(raw, panelNames) {
  if (!raw || typeof raw.id !== 'string' || raw.id.length === 0) return null;
  const id = raw.id;
  const contextWindow = Number.isInteger(raw.context_length) && raw.context_length > 0
    ? raw.context_length
    : (Number.isInteger(raw.max_allowed_size) && raw.max_allowed_size > 0 ? raw.max_allowed_size : 1000000);
  const maxTokens = Number.isInteger(raw.max_output_tokens) && raw.max_output_tokens > 0
    ? raw.max_output_tokens
    : 128000;
  const model = {
    id,
    name: defaultModelName(id, raw.name, panelNames),
    contextWindow,
    maxTokens,
    input: raw.supports_images === true ? ['text', 'image'] : ['text'],
  };
  if (Array.isArray(raw.supported_efforts)) {
    const efforts = {};
    for (const effort of raw.supported_efforts) {
      if (typeof effort === 'string' && MODEL_EFFORT_MAP.has(effort)) efforts[effort] = effort;
    }
    if (Object.keys(efforts).length > 0) model.reasoningEfforts = efforts;
  }
  return model;
}

function parseGatewayModels(payload, panelNames) {
  const rows = payload && Array.isArray(payload.data)
    ? payload.data
    : (payload && Array.isArray(payload.models) ? payload.models : []);
  const seen = new Set();
  const models = [];
  for (const raw of rows) {
    const mapped = mapGatewayModel(raw, panelNames);
    if (!mapped || seen.has(mapped.id)) continue;
    seen.add(mapped.id);
    models.push(mapped);
  }
  return models;
}

function sendJson(res, code, body) {
  try {
    res.statusCode = code;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(JSON.stringify(body));
  } catch {}
}

// Live config accessors: volatile fields update in place, so read them on
// every request instead of freezing them at apply time.
export function apply(ctx, config) {
  const web = ctx.webServer || ctx.get('webServer');
  if (!web || typeof web.register !== 'function') {
    ctx.logger?.warn?.('wb2api-console: webServer unavailable, routes NOT registered');
    return;
  }

  const cfgVal = (field, fallback) => {
    try {
      const v = config && config[field] && typeof config[field].get === 'function' ? config[field].get() : config && config[field];
      return v === undefined || v === null || v === '' ? fallback : String(v);
    } catch { return fallback; }
  };
  const currentBase = () => cfgVal('baseURL', DEFAULT_BASE).replace(/\/+$/, '') || DEFAULT_BASE;
  const currentKey = () => cfgVal('apiKey', '');
  const currentEnabled = () => {
    try {
      const v = config && config.enabledModels && typeof config.enabledModels.get === 'function'
        ? config.enabledModels.get() : config && config.enabledModels;
      return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
    } catch { return []; }
  };
  // Whitelist filter. Empty selection means "all models" for backward
  // compatibility. If every selected id is gone from the gateway, fall back to
  // the full catalog instead of leaving the provider with no models.
  const filterModels = (allModels) => {
    const enabled = currentEnabled();
    if (enabled.length === 0) return allModels;
    const picked = matchEnabledModels(allModels, enabled);
    return picked.length === 0 ? allModels : picked;
  };
  const currentModelNames = () => {
    try {
      const v = config && config.modelNames && typeof config.modelNames.get === 'function'
        ? config.modelNames.get() : config && config.modelNames;
      const out = {};
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [id, name] of Object.entries(v)) {
          if (typeof name === 'string' && name.trim()) out[id] = name.trim();
        }
      }
      return out;
    } catch { return {}; }
  };
  // Return copies with the user's per-model name (if any) applied; the stored
  // catalog keeps its automatically generated names.
  const applyModelNames = (models) => {
    const overrides = currentModelNames();
    return models.map((m) => {
      const custom = overrides[m.id];
      return custom ? { ...m, name: custom } : m;
    });
  };
  const buildModelsForProvider = (models) => applyModelNames(filterModels(models));

  // Keep DSH's WB2API_KEY credential in sync with the plugin's apiKey, so the
  // llm-pi-ai provider (which can only use apiKeyEnv) can authenticate. This
  // lets the user configure the key once, in this plugin's config card.
  const creds = ctx.credentials || ctx.get('credentials');
  let lastPushedKey = null;
  const syncCredential = async () => {
    const key = currentKey();
    if (!key || key === lastPushedKey || !creds || typeof creds.set !== 'function') return;
    try {
      await creds.set('WB2API_KEY', key);
      lastPushedKey = key;
      ctx.logger?.info?.('wb2api-console: WB2API_KEY credential synced');
    } catch (e) {
      ctx.logger?.warn?.('wb2api-console: credential sync failed: ' + String(e && e.message || e));
    }
  };
  void syncCredential();

  // Auto-register a workbuddy provider through llm-pi-ai's public
  // `piAiProviders` service — the official plugin-to-provider contribution
  // path. This avoids configEditor entirely (which cannot be called from
  // within apply because of nested HMR transactions). The registration is
  // owned by our fiber and disposed automatically when the plugin unloads.
  let providerRegistration = null;
  // Tell model-selection consumers (the composer/model menus) that this
  // provider's advertised models or display metadata changed, so they reload
  // instead of keeping their cached catalog. The pi-ai registry does not emit
  // this for a runtime profile replace.
  const notifyModelsChanged = () => {
    try { ctx.emit('llm/models-updated', 'workbuddy'); } catch (e) {
      ctx.logger?.warn?.('wb2api-console: llm/models-updated emit failed: ' + String((e && e.message) || e));
    }
  };
  try {
    const piProviders = ctx.get('piAiProviders');
    if (piProviders && typeof piProviders.register === 'function') {
      providerRegistration = piProviders.register('workbuddy', buildProfile(currentBase(), buildModelsForProvider(FALLBACK_MODELS)));
      notifyModelsChanged();
      ctx.logger?.info?.('wb2api-console: workbuddy provider registered via piAiProviders');
    } else {
      ctx.logger?.warn?.('wb2api-console: piAiProviders service unavailable, provider not registered');
    }
  } catch (e) {
    ctx.logger?.warn?.('wb2api-console: provider register failed: ' + String(e && e.message || e));
  }
  const replaceProviderProfile = (baseURL, models) => {
    if (!providerRegistration || typeof providerRegistration.replace !== 'function') return;
    try {
      providerRegistration.replace(buildProfile(baseURL, models));
      notifyModelsChanged();
    } catch (e) {
      ctx.logger?.warn?.('wb2api-console: provider profile update failed: ' + String((e && e.message) || e));
    }
  };

  // Pull the live model catalog from the gateway so the model selector shows
  // everything WorkBuddy exposes, not just the small startup fallback list.
  let refreshGeneration = 0;
  // Last successfully parsed gateway catalog (ids are the exact provider ids,
  // e.g. "cn:hy4flash-free"). Used by the catalog route so the config card
  // shows/selects the same ids the provider actually registers.
  let lastCatalog = [];
  let retryTimer = null;
  const clearRetry = () => { if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null; } };
  const scheduleRetry = () => {
    if (retryTimer !== null) return;
    retryTimer = setTimeout(() => { retryTimer = null; void refreshProviderModels(); }, 3000);
  };
  const catalogErrorResult = (e) => {
    const message = String((e && e.message) || e || 'unknown error');
    if (message === 'empty model catalog') return { code: 'empty_catalog', message };
    const statusMatch = /^HTTP (\d+)/.exec(message);
    if (statusMatch) {
      const status = Number(statusMatch[1]);
      return { code: 'http_' + status, status, message };
    }
    return { code: 'gateway_unreachable', message };
  };
  const catalogSuccessResult = (models) => ({
    ok: true,
    total: models.length,
    models: models.map(m => ({ id: m.id, name: m.name })),
  });
  const refreshProviderModels = async () => {
    if (!providerRegistration || typeof providerRegistration.replace !== 'function') {
      return { ok: false, error: { code: 'provider_unavailable', message: '模型 provider 尚未注册' } };
    }
    const generation = ++refreshGeneration;
    const baseURL = currentBase();
    const key = currentKey();
    if (!key) {
      // Still update baseURL when config changed but no key is configured.
      const use = lastCatalog.length > 0 ? lastCatalog : FALLBACK_MODELS;
      replaceProviderProfile(baseURL, buildModelsForProvider(use));
      return { ok: false, error: { code: 'not_configured', message: '尚未配置 API Key' } };
    }
    try {
      const models = await fetchGatewayCatalog(baseURL, key);
      if (models.length === 0) throw new Error('empty model catalog');
      if (generation !== refreshGeneration) {
        return lastCatalog.length > 0
          ? catalogSuccessResult(lastCatalog)
          : { ok: false, error: { code: 'superseded', message: '刷新已被新的请求取代' } };
      }
      lastCatalog = models;
      clearRetry();
      const applied = buildModelsForProvider(models);
      replaceProviderProfile(baseURL, applied);
      ctx.logger?.info?.('wb2api-console: workbuddy models refreshed (' + models.length + ' total, ' + applied.length + ' enabled)');
      return catalogSuccessResult(lastCatalog);
    } catch (e) {
      // Keep the last working catalog; only fall back to the hard-coded list
      // when we have never successfully read the gateway. A short retry
      // recovers from a gateway that was briefly starting up.
      const error = catalogErrorResult(e);
      if (generation !== refreshGeneration) {
        return lastCatalog.length > 0 ? catalogSuccessResult(lastCatalog) : { ok: false, error };
      }
      const use = lastCatalog.length > 0 ? lastCatalog : FALLBACK_MODELS;
      replaceProviderProfile(baseURL, buildModelsForProvider(use));
      if (lastCatalog.length === 0) scheduleRetry();
      ctx.logger?.warn?.('wb2api-console: model catalog refresh failed: ' + String((e && e.message) || e));
      return { ok: false, error };
    }
  };
  // Rebuild from the cached catalog without hitting the gateway. Used when a
  // display-name override changes, so a rename applies immediately.
  const rebuildProviderFromCatalog = () => {
    if (!providerRegistration || typeof providerRegistration.replace !== 'function') return;
    const use = lastCatalog.length > 0 ? lastCatalog : FALLBACK_MODELS;
    replaceProviderProfile(currentBase(), buildModelsForProvider(use));
  };
  void refreshProviderModels();

  // DSH's Volatile config refs only expose get(); in-place config edits are
  // announced by the Loader through this event after every ref has already
  // been updated. (`.subscribe` does not exist on a Volatile field.)
  // Only connection fields need a gateway request; model-selection / display
  // name edits rebuild from the cached catalog and notify consumers without
  // any network access.
  ctx.on('loader/volatile-update', (paths) => {
    const changed = new Set((Array.isArray(paths) ? paths : [])
      .map((p) => (Array.isArray(p) ? p[0] : p))
      .filter((k) => typeof k === 'string'));
    void syncCredential();
    rebuildProviderFromCatalog();
    if (changed.size === 0 || changed.has('baseURL') || changed.has('apiKey')) {
      void refreshProviderModels();
    }
  });

  // Periodically re-read the gateway catalog so newly added models appear
  // without a plugin restart.
  ctx.effect(() => {
    const timer = setInterval(() => { void refreshProviderModels(); }, MODEL_REFRESH_MS);
    return () => clearInterval(timer);
  }, 'wb2api-console: model catalog timer');

  const proxy = (upstreamPath) => async (req, res) => {
    const baseURL = currentBase();
    const key = currentKey();
    if (!key) {
      sendJson(res, 503, { ok: false, error: { code: 'not_configured', message: '请先在插件配置卡片中填写 wb2api 的 API Key（apiKey）' } });
      return;
    }
    try {
      const upstream = await fetch(baseURL + upstreamPath, {
        headers: { Authorization: 'Bearer ' + key, accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      const text = await upstream.text();
      res.statusCode = upstream.status;
      res.setHeader('content-type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.end(text);
    } catch (err) {
      sendJson(res, 502, { ok: false, error: { code: 'gateway_unreachable', message: String((err && err.message) || err) } });
    }
  };

  const disposers = [];
  // Route paths carry a /v2 segment: a prior failed activation left stale
  // registrations in the running webServer table, and register() rejects a
  // duplicate path. A fresh path set avoids the stale entries without a
  // process restart.
  disposers.push(web.register({
    kind: 'exact', path: '/api/wb2api-console/v2/key',
    handler: (req, res) => sendJson(res, 200, { key: currentKey(), baseURL: currentBase() }),
  }));
  disposers.push(web.register({
    kind: 'exact', path: '/api/wb2api-console/v2/config',
    handler: (req, res) => sendJson(res, 200, {
      enabledModels: currentEnabled(),
      modelNames: currentModelNames(),
      hasKey: currentKey().length > 0,
    }),
  }));
  disposers.push(web.register({
    kind: 'exact', path: '/api/wb2api-console/v2/catalog/refresh',
    handler: async (req, res) => {
      let result;
      try {
        result = await refreshProviderModels();
      } catch (e) {
        result = { ok: false, error: catalogErrorResult(e) };
      }
      sendJson(res, 200, result);
    },
  }));
  disposers.push(web.register({
    kind: 'exact', path: '/api/wb2api-console/v2/catalog',
    // Cache read only: opening the config card must not trigger a gateway
    // request. Explicit refresh goes through /v2/catalog/refresh.
    handler: (req, res) => {
      sendJson(res, 200, { models: lastCatalog.map(m => ({ id: m.id, name: m.name })) });
    },
  }));
  for (const [path, upstream] of [
    ['/api/wb2api-console/v2/status', '/status'],
    ['/api/wb2api-console/v2/stats', '/panel/api/stats'],
    ['/api/wb2api-console/v2/models', '/panel/api/models'],
  ]) {
    disposers.push(web.register({ kind: 'exact', path, handler: proxy(upstream) }));
  }
  ctx.effect(() => () => {
    clearRetry();
    for (const off of disposers) { try { off?.(); } catch {} }
  }, 'wb2api-console: dispose routes');
}
