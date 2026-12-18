/* ================= SANGO FORGE: 1:1 ANTIGRAVITY + CHATGPT/CODEX FRONTIER IDE & RUST AST GRAPH ================= */
let forgeStateData = null;
let forgeSessionsData = null;
let forgeModelsData = null;
let forgeTranscriptData = null;
let forgeReviewData = null;
let forgeUsageData = null;
let forgeCatalogData = null;
let forgeGraphData = null;

let forgeEventSource = null;
let forgePollTimer = 0;
let forgeSseConnected = false;
let forgeFetching = false;
let forgeShowKilled = false;
let forgeTriageOpen = false;
let forgeSpawnOpen = false;
let forgeSkillsOpen = false;
let forgeModelMenuOpen = false;
let forgeUsagePopOpen = false;
let forgeSelectedAgent = '';
let forgeHoverAgent = '';
let forgeTriageFilter = 'open';
let forgeWbTab = 'swarm'; // 'swarm' | 'review' | 'tasks' | 'graph'
let forgeGraphMode = 'ast'; // 'ast' | 'atlas'
let forgeAstSelectedId = '';
let forgeAstQuery = '';
let forgeAstCodeOpen = false;

let forgeAttachedCtx = null;
let forgePendingAttachments = []; // [{ name, path, abs_path, mime, url }]
let forgeSending = false;
let forgeLastFetchAt = 0;
let forgeLastSessFetchAt = 0;
let forgeLastTrFetchAt = 0;
let forgeLastRevFetchAt = 0;
let forgeArcsRaf = 0;

let forgeActiveSession = { id: '', provider: 'agy', title: 'Master', isNew: false };
let forgeSelectedModel = 'gemini-4-neon';
let forgeSelectedEffort = (() => {
  try { return localStorage.getItem('sango_forge_effort') || 'medium'; } catch (_) { return 'medium'; }
})();
let forgeFastMode = (() => {
  try {
    const v = localStorage.getItem('sango_forge_fast');
    return v === null ? true : v === '1';
  } catch (_) { return true; }
})();
let forgeUserPickedFast = (() => {
  try { return localStorage.getItem('sango_forge_fast') !== null; } catch (_) { return false; }
})();
let forgeUserPickedModel = false;
let forgePendingTurn = null;
let forgeLiveTickTimer = 0;

let forgeAcState = { open: false, trigger: '', start: 0, items: [], activeIdx: 0 };

let forgeLastRosterSig = '';
let forgeLastSessSig = '';
let forgeLastTrSig = '';
let forgeLastRevSig = '';
let forgeLastTasksSig = '';
const forgeExpandedDiffs = new Set();
let forgeDiffAutoExpanded = false;
const forgeCubePreviewOverride = new Map();

function forgeHeaders(extra = {}) {
  const h = Object.assign({}, extra);
  const pin = (typeof window !== 'undefined' && window._sangoEnginePin) ? String(window._sangoEnginePin) : '';
  if (pin) h['X-Sango-Engine-Pin'] = pin;
  return h;
}

async function forgeApi(url, opts = {}) {
  const headers = forgeHeaders(opts.headers || {});
  return api(url, { ...opts, headers, noCache: true });
}

/* ================= AI BRAND SVG LOGOS (GEMINI · CLAUDE · CHATGPT) ================= */
let _efBrandSeq = 0;
function forgeBrandLogoSvg(family, size = 14) {
  const fam = String(family || 'gemini').toLowerCase();
  if (fam === 'claude') {
    return `<svg class="ef-brand-svg is-claude" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#D97757" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="2.5" x2="12" y2="21.5"/><line x1="2.5" y1="12" x2="21.5" y2="12"/><line x1="5.3" y1="5.3" x2="18.7" y2="18.7"/><line x1="18.7" y1="5.3" x2="5.3" y2="18.7"/></svg>`;
  }
  if (fam === 'openai' || fam === 'gpt') {
    return `<svg class="ef-brand-svg is-openai" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/></svg>`;
  }
  const gid = `efGemG${++_efBrandSeq}`;
  return `<svg class="ef-brand-svg is-gemini" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#38BDF8"/><stop offset="48%" stop-color="#818CF8"/><stop offset="100%" stop-color="#F472B6"/></linearGradient></defs><path fill="url(#${gid})" d="M12 1.8c.7 5.1 4.9 9.5 10.2 10.2-5.3.7-9.5 5.1-10.2 10.2-.7-5.1-4.9-9.5-10.2-10.2C7.1 11.3 11.3 6.9 12 1.8z"/></svg>`;
}

function forgeRelTime(tsInput) {
  if (!tsInput) return '';
  let ms = 0;
  if (typeof tsInput === 'number') {
    ms = tsInput > 1e12 ? tsInput : tsInput * 1000;
  } else {
    const s = String(tsInput).trim();
    if (/^\d+$/.test(s)) {
      const n = Number(s);
      ms = n > 1e12 ? n : n * 1000;
    } else {
      const parsed = Date.parse(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
      ms = Number.isFinite(parsed) ? parsed : 0;
    }
  }
  if (!ms) return String(tsInput || '').slice(11, 16);
  const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diff < 8) return 'now';
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function forgeCountdown(isoOrEpoch) {
  if (!isoOrEpoch) return '';
  let targetMs = 0;
  if (typeof isoOrEpoch === 'number') {
    targetMs = isoOrEpoch > 1e12 ? isoOrEpoch : isoOrEpoch * 1000;
  } else {
    targetMs = Date.parse(String(isoOrEpoch));
  }
  if (!Number.isFinite(targetMs) || targetMs <= Date.now()) return '';
  const mins = Math.max(1, Math.round((targetMs - Date.now()) / 60000));
  if (mins < 60) return `resets in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return `resets in ${hrs}h ${remM}m`;
  const days = Math.floor(hrs / 24);
  return `resets in ${days}d ${hrs % 24}h`;
}

function forgeTrunc(str, max = 140) {
  const s = String(str || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function forgeShortPath(rel) {
  const s = String(rel || '').trim();
  const parts = s.split('/');
  return parts[parts.length - 1] || s;
}

function forgeFmtTokens(n) {
  const num = Number(n || 0);
  if (!num) return '';
  if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
  if (num >= 1000) return `${Math.round(num / 1000)}k`;
  return String(num);
}

function forgeStateRank(m) {
  const st = String(m?.state || '').toLowerCase();
  if (st === 'working') return 0;
  if (m?.role === 'coordinator' || m?.name === 'coordinator') return 1;
  if (st === 'waiting') return 2;
  if (st === 'stopped') return 3;
  return 4;
}

function isForgeViewVisible() {
  if (curTab === 'seed') return true;
  const el = $('#v-seed');
  return !!(el && !el.hidden);
}

function isForgeAuthorizedClient() {
  return !!(engineUnlocked && ((typeof state !== 'undefined' && state && state.engine_unlocked) || (typeof window !== 'undefined' && window._sangoEnginePin)));
}

function forgeInferProviderFromModel(modelId) {
  const low = String(modelId || '').toLowerCase();
  if (low.startsWith('gpt-') || low.startsWith('o3') || low.startsWith('o4') || low.startsWith('codex')) return 'gpt';
  return 'agy';
}

function forgeInferFamilyFromModel(modelId) {
  const low = String(modelId || '').toLowerCase();
  if (low.startsWith('claude')) return 'claude';
  if (low.startsWith('gpt-') || low.startsWith('o3') || low.startsWith('o4') || low.startsWith('codex')) return 'openai';
  return 'gemini';
}

function forgeStripEffortSuffix(id) {
  return String(id || '').replace(/-(xhigh|high|medium|low)$/i, '');
}

function forgeFindModelEntry(modelId) {
  const base = forgeStripEffortSuffix(modelId).toLowerCase();
  const groups = forgeModelsData?.groups || [];
  for (const g of groups) {
    for (const m of (g.models || [])) {
      if (String(m.id || '').toLowerCase() === base || String(m.id || '').toLowerCase() === String(modelId || '').toLowerCase()) {
        return m;
      }
    }
  }
  return null;
}

function forgeModelHumanLabel(modelId) {
  const hit = forgeFindModelEntry(modelId);
  if (hit) return hit.label || hit.id;
  const id = String(modelId || '').trim();
  if (!id) return 'Neon';
  return id;
}

/* ================= PLUGIN BRAND LOGOS & INLINE `@plugin` TRANSFORMATION ================= */
const FORGE_KNOWN_BRAND_PLUGINS = new Set([
  'cloudflare', 'figma', 'firebase', 'gmail', 'spotify', 'spotify-dj',
  'github', 'supabase', 'vercel', 'stripe', 'notion', 'linear', 'slack', 'discord', 'docker',
]);

function forgeNormalizePluginId(raw) {
  let id = String(raw || '').trim().toLowerCase();
  const m = id.match(/^@?\[plugin:([a-z0-9_-]+)\]$/i);
  if (m) id = m[1].toLowerCase();
  else if (id.startsWith('@')) id = id.slice(1);
  if (id.includes('_') && !id.startsWith('spotify')) {
    const first = id.split('_')[0];
    if (FORGE_KNOWN_BRAND_PLUGINS.has(first)) return first;
  }
  return id;
}

function forgeIsKnownPluginId(raw) {
  const id = forgeNormalizePluginId(raw);
  if (!id) return false;
  if (FORGE_KNOWN_BRAND_PLUGINS.has(id)) return true;
  const installed = Array.isArray(forgeCatalogData?.plugins) ? forgeCatalogData.plugins : [];
  return installed.some(p => forgeNormalizePluginId(p.id) === id);
}

function forgePluginLogoSvg(rawId, size = 16) {
  const id = forgeNormalizePluginId(rawId);
  if (id === 'cloudflare' || id.startsWith('cloudflare')) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="#F38020" d="M16.5 17.5h-11A3.5 3.5 0 0 1 5.2 10.55a4.8 4.8 0 0 1 9.24-1.35A3.8 3.8 0 0 1 16.5 17.5z"/><path fill="#FAAD3F" d="M19.2 17.5h-2.1a3.6 3.6 0 0 0 .3-1.45 3.8 3.8 0 0 0-2.6-3.6 2.8 2.8 0 0 1 4.95 1.55A2.1 2.1 0 0 1 19.2 17.5z"/></svg>`;
  }
  if (id === 'figma' || id.startsWith('figma')) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="#F24E1E" d="M8.5 2h3.5v7H8.5a3.5 3.5 0 1 1 0-7z"/><path fill="#FF7262" d="M12 2h3.5a3.5 3.5 0 1 1 0 7H12V2z"/><path fill="#1ABCFE" d="M15.5 9a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z"/><path fill="#A259FF" d="M8.5 9H12v7H8.5a3.5 3.5 0 1 1 0-7z"/><path fill="#0ACF83" d="M8.5 16H12v3.5a3.5 3.5 0 1 1-3.5-3.5z"/></svg>`;
  }
  if (id === 'firebase' || id.startsWith('firebase')) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="#FFA000" d="M5 18.6L7.6 3.2c.1-.6.9-.7 1.2-.2l2.6 4.9-6.4 10.7z"/><path fill="#F57C00" d="M5 18.6l6.4-10.7 2.2 4.2-8.6 6.5z"/><path fill="#FFCA28" d="M5 18.6L16.2 7.5c.4-.4 1.1-.2 1.2.4L19 18.6l-6.3 3.6c-.4.2-1 .2-1.4 0L5 18.6z"/></svg>`;
  }
  if (id === 'gmail' || id.startsWith('gmail')) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M3 7.2V18a1.8 1.8 0 0 0 1.8 1.8H7V11L3 7.2z"/><path fill="#34A853" d="M17 11v8.8h2.2A1.8 1.8 0 0 0 21 18V7.2L17 11z"/><path fill="#EA4335" d="M7 11V5.6l5 3.8 5-3.8V11l-5 3.8L7 11z"/><path fill="#C5221F" d="M3 6.8v.4L7 11V5.6L5.7 4.6A1.8 1.8 0 0 0 3 6.1v.7z"/><path fill="#FBBC04" d="M21 6.8v-.7a1.8 1.8 0 0 0-2.7-1.5L17 5.6V11l4-3.8v-.4z"/></svg>`;
  }
  if (id === 'spotify' || id.startsWith('spotify')) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#1ED760"/><path d="M7.2 9.8c3.3-1 6.9-.8 9.8.9M7.9 12.9c2.7-.8 5.6-.6 8 .8M8.6 15.8c2.1-.6 4.4-.4 6.2.6" fill="none" stroke="#080A0E" stroke-width="1.75" stroke-linecap="round"/></svg>`;
  }
  if (id === 'github') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.58 9.58 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2z"/></svg>`;
  }
  if (id === 'supabase') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="#3ECF8E" d="M13.5 21.4c-.5.6-1.5.3-1.5-.5V13h7.6c.9 0 1.4 1 .8 1.7l-6.9 6.7z"/><path fill="#249361" d="M10.5 2.6c.5-.6 1.5-.3 1.5.5V11H4.4c-.9 0-1.4-1-.8-1.7l6.9-6.7z"/></svg>`;
  }
  if (id === 'vercel') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12 4 22 20 2 20"/></svg>`;
  }
  if (id === 'stripe') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="4.5" fill="#635BFF"/><path fill="#FFF" d="M11.3 9.4c0-.6.5-.9 1.4-.9 1.2 0 2.7.4 3.9 1V6.3c-1.3-.5-2.6-.7-3.9-.7-3.2 0-5.3 1.6-5.3 4.2 0 4.1 5.7 3.4 5.7 5.2 0 .7-.6 1-1.6 1-1.4 0-3.1-.6-4.4-1.3v3.3c1.5.6 3 .9 4.4.9 3.3 0 5.5-1.6 5.5-4.2 0-4.4-5.7-3.6-5.7-5.3z"/></svg>`;
  }
  if (id === 'linear') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="#5E6AD2"/><path d="M5.5 14.5l4 4M4.8 11l8.2 8.2M6.2 7.8l10 10" stroke="#FFF" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  }
  if (id === 'notion') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="4" y="3.5" width="16" height="17" rx="2.5"/><path d="M8.5 16.5v-9l7 9v-9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a6 6 0 0 1-12 0V8Z"/></svg>`;
}

function forgeReplacePluginMentionsHtml(escapedHtml) {
  let out = escapedHtml.replace(/@\[plugin:([a-zA-Z0-9_-]+)\]/g, (_, pid) => {
    const clean = forgeNormalizePluginId(pid);
    return `<span class="ef-inline-plug" title="@${esc(clean)}">${forgePluginLogoSvg(clean, 16)}</span>`;
  });
  out = out.replace(/(^|[\s(])@([a-zA-Z0-9_-]+)(?=$|[\s.,!?;:)])/g, (full, pre, pid) => {
    if (!forgeIsKnownPluginId(pid)) return full;
    const clean = forgeNormalizePluginId(pid);
    return `${pre}<span class="ef-inline-plug" title="@${esc(clean)}">${forgePluginLogoSvg(clean, 16)}</span>`;
  });
  return out;
}

/* ================= SAFE MARKDOWN + GFM PIPE TABLE RENDERER ================= */
function forgeInlineMd(raw) {
  let s = esc(raw);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    if (url.startsWith('file:///')) {
      const cleanPath = url.replace(/^file:\/\//, '').split('#')[0];
      const base = forgeShortPath(cleanPath);
      return `<button type="button" class="ef-md-file" data-attach-file="${esc(cleanPath)}" title="${esc(cleanPath)}">${label || esc(base)}</button>`;
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return `<a class="ef-md-link" href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }
    return label;
  });
  s = s.replace(/`([^`\n]+)`/g, '<code class="ef-md-ic">$1</code>');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  return forgeReplacePluginMentionsHtml(s);
}

function forgeRenderMarkdown(rawText) {
  const text = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';
  const blocks = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let m;
  while ((m = fenceRe.exec(text)) !== null) {
    if (m.index > lastIdx) blocks.push({ type: 'md', text: text.slice(lastIdx, m.index) });
    blocks.push({ type: 'code', lang: m[1] || '', text: m[2] || '' });
    lastIdx = fenceRe.lastIndex;
  }
  if (lastIdx < text.length) blocks.push({ type: 'md', text: text.slice(lastIdx) });

  return blocks.map(blk => {
    if (blk.type === 'code') {
      return `<pre class="ef-md-pre">${blk.lang ? `<span class="ef-md-lang">${esc(blk.lang)}</span>` : ''}<code>${esc(blk.text.replace(/\n$/, ''))}</code></pre>`;
    }
    const lines = blk.text.split('\n');
    const out = [];
    let inUl = false;
    let inOl = false;
    const closeLists = () => {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (inOl) { out.push('</ol>'); inOl = false; }
    };
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t) { closeLists(); continue; }
      if (t.startsWith('|') && t.endsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
        closeLists();
        const parseRow = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
        const headers = parseRow(t);
        i++;
        const bodyRows = [];
        while (i + 1 < lines.length) {
          const nxt = lines[i + 1].trim();
          if (nxt.startsWith('|') && nxt.endsWith('|')) {
            bodyRows.push(parseRow(nxt));
            i++;
          } else break;
        }
        out.push(
          `<div class="ef-md-tbl-wrap"><table class="ef-md-tbl"><thead><tr>${headers.map(h => `<th>${forgeInlineMd(h)}</th>`).join('')}</tr></thead><tbody>${bodyRows.map(r => `<tr>${r.map(c => `<td>${forgeInlineMd(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
        );
        continue;
      }
      const h3 = t.match(/^###\s+(.+)/);
      const h2 = t.match(/^##\s+(.+)/);
      const h1 = t.match(/^#\s+(.+)/);
      if (h3 || h2 || h1) {
        closeLists();
        const tag = h1 ? 'h3' : 'h4';
        out.push(`<${tag} class="ef-md-h">${forgeInlineMd((h3 || h2 || h1)[1])}</${tag}>`);
        continue;
      }
      const ul = t.match(/^[-*•]\s+(.+)/);
      if (ul) {
        if (inOl) { out.push('</ol>'); inOl = false; }
        if (!inUl) { out.push('<ul class="ef-md-ul">'); inUl = true; }
        out.push(`<li>${forgeInlineMd(ul[1])}</li>`);
        continue;
      }
      const ol = t.match(/^\d+\.\s+(.+)/);
      if (ol) {
        if (inUl) { out.push('</ul>'); inUl = false; }
        if (!inOl) { out.push('<ol class="ef-md-ol">'); inOl = true; }
        out.push(`<li>${forgeInlineMd(ol[1])}</li>`);
        continue;
      }
      closeLists();
      out.push(`<p class="ef-md-p">${forgeInlineMd(t)}</p>`);
    }
    closeLists();
    return out.join('');
  }).join('');
}

/* ================= LIVE SSE + DATA LOADERS ================= */
function forgeStopStream() {
  if (forgeEventSource) {
    try { forgeEventSource.close(); } catch (_) {}
    forgeEventSource = null;
  }
  forgeSseConnected = false;
  if (forgePollTimer) {
    clearInterval(forgePollTimer);
    forgePollTimer = 0;
  }
}

function forgeStateUrl(base) {
  const cid = (!forgeActiveSession.isNew && forgeActiveSession.id) ? forgeActiveSession.id : '';
  return cid ? `${base}?conv=${encodeURIComponent(cid)}` : base;
}

function forgeConnectStream() {
  if (typeof EventSource === 'undefined') return false;
  if (!(typeof state !== 'undefined' && state && state.engine_unlocked)) return false;
  if (forgeEventSource) return true;
  try {
    const es = new EventSource(forgeStateUrl('/api/forge/stream'));
    forgeEventSource = es;
    es.addEventListener('state', ev => {
      if (!isForgeViewVisible() || !isForgeAuthorizedClient()) {
        forgeStopStream();
        return;
      }
      forgeSseConnected = true;
      try { forgeApplyStatePayload(JSON.parse(ev.data)); } catch (_) {}
    });
    es.onopen = () => {
      forgeSseConnected = true;
      if (forgePollTimer) { clearInterval(forgePollTimer); forgePollTimer = 0; }
      renderForgeHeaderAndBadges();
    };
    es.onerror = () => {
      forgeSseConnected = false;
      if (!forgePollTimer && isForgeViewVisible() && isForgeAuthorizedClient()) {
        forgePollTimer = setInterval(() => {
          if (!isForgeViewVisible() || !isForgeAuthorizedClient()) { forgeStopStream(); return; }
          if (!document.hidden && !forgeSseConnected) refreshForgeState();
        }, 3000);
      }
    };
    return true;
  } catch (_) {
    return false;
  }
}

function syncEngineForgeLifecycle(forceFetch = false) {
  const active = isForgeViewVisible() && isForgeAuthorizedClient();
  if (!active) {
    forgeStopStream();
    return;
  }
  const hasStream = forgeConnectStream();
  if (!forgeModelsData) loadForgeModels();
  if (!forgeUsageData) loadForgeUsage(false);
  if (!forgeCatalogData) loadForgeCatalog();
  if (forceFetch || !forgeSessionsData || (Date.now() - forgeLastSessFetchAt) > 6000) {
    refreshForgeSessions(forceFetch);
  }
  if (forceFetch || !forgeReviewData || (Date.now() - forgeLastRevFetchAt) > 5000) {
    refreshForgeReview();
  }
  if (forceFetch || !forgeStateData || (Date.now() - forgeLastFetchAt) > 2500) {
    refreshForgeState();
  }
  if (!hasStream && !forgePollTimer) {
    forgePollTimer = setInterval(() => {
      if (!isForgeViewVisible() || !isForgeAuthorizedClient()) { forgeStopStream(); return; }
      if (!document.hidden) refreshForgeState();
    }, 3000);
  }
}

function forgeApplyStatePayload(data) {
  if (!data || typeof data !== 'object') return;
  forgeStateData = data;
  forgeLastFetchAt = Date.now();
  renderForgeAll();
  if (typeof window !== 'undefined' && typeof window.eaSyncForgeTelemetry === 'function') {
    window.eaSyncForgeTelemetry(data);
  }
  const now = Date.now();
  if (now - forgeLastTrFetchAt > 2500 && !forgeActiveSession.isNew && forgeActiveSession.id) {
    refreshForgeTranscript(false);
  }
  if (now - forgeLastSessFetchAt > 8000) {
    refreshForgeSessions(false);
  }
  if (forgeWbTab === 'review' && (now - forgeLastRevFetchAt) > 5000) {
    refreshForgeReview();
  }
}

async function refreshForgeState() {
  if (forgeFetching || !isForgeViewVisible() || !isForgeAuthorizedClient()) return;
  forgeFetching = true;
  try {
    const data = await forgeApi(forgeStateUrl('/api/forge/state'));
    forgeApplyStatePayload(data);
  } catch (err) {
    if (err && err.status === 403) forgeStopStream();
  } finally {
    forgeFetching = false;
  }
}

async function loadForgeModels() {
  if (!isForgeAuthorizedClient()) return;
  try {
    const data = await forgeApi('/api/forge/models');
    if (data && data.ok) {
      forgeModelsData = data;
      if (typeof data.default_gpt_fast === 'boolean' && !forgeUserPickedFast) forgeFastMode = data.default_gpt_fast;
      if (!forgeFindModelEntry(forgeSelectedModel)) {
        forgeSelectedModel = data.default_agy || 'gemini-4-neon';
      }
      renderForgeModelPicker();
    }
  } catch (_) {}
}

async function loadForgeUsage(force = false) {
  if (!isForgeAuthorizedClient()) return;
  try {
    const data = await forgeApi(force ? '/api/forge/usage?refresh=1' : '/api/forge/usage');
    if (data && data.ok) {
      forgeUsageData = data;
      renderForgeUsageRing();
      if (forgeUsagePopOpen) renderForgeUsagePopover();
    }
  } catch (_) {}
}

async function loadForgeCatalog() {
  if (!isForgeAuthorizedClient()) return;
  try {
    const data = await forgeApi('/api/forge/catalog');
    if (data && data.ok) {
      forgeCatalogData = data;
      renderForgeSkillsDrawer();
    }
  } catch (_) {}
}

async function loadForgeAstGraph(force = false) {
  if (!isForgeAuthorizedClient()) return;
  const kpi = $('#forge-ast-kpi');
  if (kpi && !forgeGraphData) kpi.textContent = 'Parsing AST…';
  try {
    const data = await forgeApi(force ? '/api/forge/graph?refresh=1' : '/api/forge/graph');
    if (data && data.ok) {
      forgeGraphData = data;
      renderForgeAstGraph();
    }
  } catch (_) {
    if (kpi) kpi.textContent = 'Graph offline';
  }
}

async function refreshForgeSessions(loadDefaultTranscript = false) {
  if (!isForgeAuthorizedClient()) return;
  forgeLastSessFetchAt = Date.now();
  try {
    const data = await forgeApi('/api/forge/sessions');
    if (!data || !data.ok) return;
    forgeSessionsData = data;
    const list = Array.isArray(data.sessions) ? data.sessions : [];
    if (!forgeActiveSession.id && !forgeActiveSession.isNew) {
      const def = list.find(s => s.id === data.active_conv_id) || list[0];
      if (def) {
        forgeActiveSession = {
          id: def.id,
          provider: def.provider || 'agy',
          title: def.title || 'Master',
          isNew: false,
        };
        loadDefaultTranscript = true;
      }
    } else if (forgeActiveSession.id && !forgeActiveSession.isNew) {
      const hit = list.find(s => s.id === forgeActiveSession.id);
      if (hit && hit.title) forgeActiveSession.title = hit.title;
    }
    renderForgeSessionsList();
    renderForgeHeaderAndBadges();
    if (loadDefaultTranscript && forgeActiveSession.id && !forgeActiveSession.isNew) {
      refreshForgeTranscript(true);
    }
  } catch (_) {}
}

async function refreshForgeTranscript(forceScrollBottom = false) {
  if (!isForgeAuthorizedClient() || forgeActiveSession.isNew || !forgeActiveSession.id) return;
  forgeLastTrFetchAt = Date.now();
  const reqId = forgeActiveSession.id;
  const reqProv = forgeActiveSession.provider || 'agy';
  try {
    const qs = `id=${encodeURIComponent(reqId)}&provider=${encodeURIComponent(reqProv)}&limit=64`;
    const data = await forgeApi(`/api/forge/transcript?${qs}`);
    if (!data || !data.ok) return;
    if (forgeActiveSession.id !== reqId) return;
    forgeTranscriptData = data;
    if (data.model && !forgeUserPickedModel) {
      const base = forgeStripEffortSuffix(data.model);
      if (forgeFindModelEntry(base)) forgeSelectedModel = base;
      renderForgeModelPicker();
    }
    const resolvedId = (data.live_turn && data.live_turn.conv_id) || data.id || '';
    if (resolvedId && resolvedId !== forgeActiveSession.id && forgeActiveSession.id.startsWith('forge-agy-')) {
      forgeActiveSession.id = resolvedId;
      refreshForgeSessions(false);
    }
    if (forgePendingTurn && (forgePendingTurn.sessionId === reqId || !data.live_turn?.running)) {
      const turns = Array.isArray(data.turns) ? data.turns : [];
      const hasUserMatch = turns.some(t => t.role === 'user' && String(t.text || '').includes(forgePendingTurn.text.slice(0, 32)));
      if (hasUserMatch || data.live_turn) forgePendingTurn = null;
    }
    renderForgeThread(forceScrollBottom);
    forgeSyncLiveTickTimer();
    renderForgeTasksPane();
    renderForgeHeaderAndBadges();
  } catch (_) {}
}

async function refreshForgeReview() {
  if (!isForgeAuthorizedClient()) return;
  forgeLastRevFetchAt = Date.now();
  try {
    const data = await forgeApi('/api/forge/review');
    if (data && data.ok) {
      forgeReviewData = data;
      renderForgeReviewPane();
    }
  } catch (_) {}
}

/* ================= CUSTOM AI-LOGO MODEL PICKER + /COPY CODEX REASONING SLIDER (∞ PERSISTENT & ⚡ FAST) ================= */
let forgeLastNonPersistEffort = forgeSelectedEffort === 'persistent' ? 'medium' : forgeSelectedEffort;
function forgeSaveEffortPref() {
  try { localStorage.setItem('sango_forge_effort', forgeSelectedEffort); } catch (_) {}
}

function forgeEffortHumanLabel(eff) {
  switch (String(eff || '').toLowerCase()) {
    case 'low': return 'Low';
    case 'medium': return 'Med';
    case 'high': return 'High';
    case 'xhigh': return 'XHigh';
    case 'max': return 'Max';
    case 'ultra': return 'Ultra';
    case 'persistent': return 'Persistent';
    default: return eff || 'High';
  }
}

function forgeActiveModelEfforts(modelEntry) {
  if (Array.isArray(modelEntry?.efforts)) return modelEntry.efforts;
  const fam = forgeInferFamilyFromModel(forgeSelectedModel);
  if (fam === 'openai') return ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'];
  if (fam === 'claude') return ['low', 'medium', 'high'];
  return ['low', 'medium', 'high', 'xhigh'];
}

function forgeSyncEffortSliderForModel(modelEntry) {
  const wrap = $('#forge-effort-wrap');
  const trackBox = $('#forge-effort-track');
  const slider = $('#forge-effort-slider');
  const fill = $('#forge-effort-fill');
  const dotsEl = $('#forge-effort-dots');
  const thumb = $('#forge-effort-thumb');
  const lbl = $('#forge-effort-lbl');
  const persistBtn = $('#forge-persist-btn');
  const fastBtn = $('#forge-fast-btn');
  const fam = modelEntry?.family || forgeInferFamilyFromModel(forgeSelectedModel);
  const isCodex = fam === 'openai';
  const allEfforts = forgeActiveModelEfforts(modelEntry);
  const hasPersist = isCodex && allEfforts.includes('persistent');
  const steps = allEfforts.filter(e => e !== 'persistent');

  if (wrap) wrap.hidden = !allEfforts.length && !isCodex;
  if (persistBtn) persistBtn.hidden = !hasPersist;
  if (fastBtn) {
    fastBtn.hidden = !isCodex;
    fastBtn.classList.toggle('is-on', !!forgeFastMode);
    fastBtn.setAttribute('aria-pressed', String(!!forgeFastMode));
    fastBtn.title = forgeFastMode
      ? 'Fast mode ON · 2x speed, increased usage (Codex)'
      : 'Fast mode OFF · standard speed (Codex)';
  }
  if (!steps.length || !slider || !lbl) return;

  if (!allEfforts.includes(forgeSelectedEffort)) {
    forgeSelectedEffort = steps.includes('medium')
      ? 'medium'
      : (steps.includes('high') ? 'high' : steps[0]);
  }
  const isPersist = hasPersist && forgeSelectedEffort === 'persistent';
  if (!isPersist) forgeLastNonPersistEffort = forgeSelectedEffort;

  const activeStepName = isPersist
    ? (steps.includes(forgeLastNonPersistEffort) ? forgeLastNonPersistEffort : steps[steps.length - 1])
    : forgeSelectedEffort;
  const idx = Math.max(0, steps.indexOf(activeStepName));
  const maxIdx = Math.max(0, steps.length - 1);
  const pct = maxIdx > 0 ? (idx / maxIdx) * 100 : 100;

  slider.min = '0';
  slider.max = String(maxIdx);
  slider.value = String(idx);

  if (trackBox) {
    trackBox.style.width = `${Math.max(54, Math.min(86, 26 + steps.length * 10))}px`;
    trackBox.classList.toggle('is-dimmed', isPersist);
  }
  if (fill) fill.style.width = `${pct}%`;
  if (thumb) thumb.style.left = `${pct}%`;
  if (dotsEl) {
    dotsEl.innerHTML = steps.map((st, i) => {
      const dpct = maxIdx > 0 ? (i / maxIdx) * 100 : 100;
      const cls = i < idx ? 'is-passed' : (i === idx ? 'is-cur' : '');
      return `<span class="ef-cx-dot ${cls}" style="left:${dpct}%"></span>`;
    }).join('');
  }

  lbl.textContent = forgeEffortHumanLabel(forgeSelectedEffort);
  lbl.classList.toggle('is-persist', isPersist);
  if (persistBtn) {
    persistBtn.classList.toggle('is-on', isPersist);
    persistBtn.setAttribute('aria-pressed', String(isPersist));
  }
  if (wrap) {
    wrap.classList.toggle('is-persist', isPersist);
    wrap.title = isPersist
      ? 'Persistent (∞) — keep working on long-running tasks'
      : `Reasoning effort: ${forgeEffortHumanLabel(forgeSelectedEffort)} (${steps.map(forgeEffortHumanLabel).join(' · ')})`;
  }
}

function forgeModelRoleHint(m) {
  const id = String(m?.id || '').toLowerCase();
  const lbl = String(m?.label || '').toLowerCase();
  const fam = String(m?.family || '').toLowerCase();
  if (id.includes('orchestrator') || lbl.includes('orchestrator')) return 'Multi-agent planning & swarms';
  if (id.includes('carbon') || lbl.includes('carbon')) return 'Hardest, long-horizon tasks';
  if (id.includes('neon') || lbl.includes('neon')) return 'Fast everyday coding & UI';
  if (id.includes('helium') || lbl.includes('helium')) return 'Speed-tuned reasoning';
  if (id.includes('hydrogen') || lbl.includes('hydrogen')) return 'Lightweight & quick edits';
  if (id.includes('opus') || lbl.includes('opus')) return 'Deep architecture & prose';
  if (id.includes('sonnet') || lbl.includes('sonnet')) return 'Balanced code & review';
  if (id.includes('mini') || id.includes('spark') || lbl.includes('mini')) return 'Fast targeted coding';
  if (fam === 'openai' || id.includes('astra') || id.includes('gpt') || id.includes('codex')) return 'Autonomous repo engineering';
  return 'General engineering';
}

function renderForgeModelPicker() {
  const icoEl = $('#forge-model-ico');
  const lblEl = $('#forge-model-lbl');
  const popEl = $('#forge-model-pop');
  const spawnSel = $('#forge-spawn-provider');

  const curEntry = forgeFindModelEntry(forgeSelectedModel);
  const curFam = curEntry?.family || forgeInferFamilyFromModel(forgeSelectedModel);
  const curLbl = curEntry?.label || forgeModelHumanLabel(forgeSelectedModel);

  if (icoEl) icoEl.innerHTML = forgeBrandLogoSvg(curFam, 14);
  if (lblEl) lblEl.textContent = curLbl;
  forgeSyncEffortSliderForModel(curEntry);
  renderForgeUsageRing();

  if (popEl && forgeModelsData && Array.isArray(forgeModelsData.groups)) {
    popEl.innerHTML = `
      <div class="ef-mpop-hd">
        <span>Model</span>
        <button type="button" class="ef-mpop-ref" id="forge-mpop-refresh" title="Refresh installed models">↻</button>
      </div>
      ${forgeModelsData.groups.filter(g => Array.isArray(g.models) && g.models.length).map(g => `
        <div class="ef-mpop-grp">
          <div class="ef-mpop-grp-lbl">${esc(g.label)}</div>
          ${g.models.map(m => {
            const on = m.id === forgeSelectedModel;
            const hint = forgeModelRoleHint(m);
            return `
              <button type="button" class="ef-mpop-item${on ? ' is-on' : ''}" data-pick-model="${esc(m.id)}" role="menuitemradio" aria-checked="${on}">
                <span class="ef-mpop-ico">${forgeBrandLogoSvg(m.family, 15)}</span>
                <span class="ef-mpop-copy">
                  <span class="ef-mpop-name">${esc(m.label)}</span>
                  <span class="ef-mpop-hint">${esc(hint)}</span>
                </span>
                ${on ? `<span class="ef-mpop-chk">✓</span>` : ''}
              </button>`;
          }).join('')}
        </div>`).join('')}`;
    const refBtn = $('#forge-mpop-refresh');
    if (refBtn) refBtn.onclick = e => { e.stopPropagation(); forgeModelsData = null; loadForgeModels(); };
  }

  if (spawnSel && forgeModelsData) {
    const prevS = spawnSel.value || 'auto';
    const gptDef = forgeModelsData.default_gpt || 'gpt-6.3-astra';
    const agyDef = forgeModelsData.default_agy || 'gemini-4-neon';
    spawnSel.innerHTML = `
      <option value="auto">✦ Auto</option>
      <option value="gpt">${esc(forgeModelHumanLabel(gptDef))} (Codex)</option>
      <option value="agy">${esc(forgeModelHumanLabel(agyDef))} (Gemini)</option>`;
    if (Array.from(spawnSel.options).some(o => o.value === prevS)) spawnSel.value = prevS;
  }
}

function forgeSetModelMenuOpen(open) {
  forgeModelMenuOpen = !!open;
  if (forgeModelMenuOpen) {
    forgeSetUsagePopOpen(false);
    forgeCloseAc();
  }
  const pop = $('#forge-model-pop');
  const btn = $('#forge-model-sel');
  if (pop) pop.hidden = !forgeModelMenuOpen;
  if (btn) btn.setAttribute('aria-expanded', String(forgeModelMenuOpen));
}

/* ================= LIVE QUOTA USAGE RING & POPOVER ================= */
function forgeActiveQuotaSnapshot() {
  const u = forgeUsageData;
  if (!u) return { pct: null, tone: 'neutral', tip: 'Usage quota loading…' };
  const fam = forgeInferFamilyFromModel(forgeSelectedModel);
  if (fam === 'openai') {
    const pct = u.codex?.remaining_pct;
    return {
      pct: typeof pct === 'number' ? pct : null,
      tone: 'gpt',
      tip: typeof pct === 'number' ? `Codex: ${pct}% remaining` : 'Codex usage',
    };
  }
  if (fam === 'claude') {
    const p5 = u.claude?.five_hour?.remaining_pct;
    const pw = u.claude?.weekly?.remaining_pct;
    const vals = [p5, pw].filter(x => typeof x === 'number');
    const pct = vals.length ? Math.min(...vals) : null;
    return {
      pct,
      tone: 'claude',
      tip: vals.length ? `Claude: ${p5 ?? '—'}% (5H) · ${pw ?? '—'}% (Weekly)` : 'Claude usage',
    };
  }
  const p5 = u.gemini?.five_hour?.remaining_pct;
  const pw = u.gemini?.weekly?.remaining_pct;
  const vals = [p5, pw].filter(x => typeof x === 'number');
  const pct = vals.length ? Math.min(...vals) : null;
  return {
    pct,
    tone: 'gemini',
    tip: vals.length ? `Gemini: ${p5 ?? '—'}% (5H) · ${pw ?? '—'}% (Weekly)` : 'Gemini usage',
  };
}

function renderForgeUsageRing() {
  const arc = $('#forge-ur-arc');
  const btn = $('#forge-usage-btn');
  if (!arc || !btn) return;
  const snap = forgeActiveQuotaSnapshot();
  const C = 47.12;
  const pct = typeof snap.pct === 'number' ? Math.max(0, Math.min(100, snap.pct)) : 100;
  arc.setAttribute('stroke-dashoffset', (C * (1 - pct / 100)).toFixed(2));
  btn.title = `${snap.tip} — Click for 5H & weekly breakdown`;
  btn.classList.toggle('is-warn', typeof snap.pct === 'number' && snap.pct <= 25 && snap.pct > 10);
  btn.classList.toggle('is-low', typeof snap.pct === 'number' && snap.pct <= 10);
  btn.dataset.tone = snap.tone;
}

function renderForgeUsagePopover() {
  const pop = $('#forge-usage-pop');
  if (!pop) return;
  const u = forgeUsageData;
  if (!u) {
    pop.innerHTML = `<div class="ef-empty-inline">Fetching live Gemini &amp; Codex usage…</div>`;
    return;
  }
  const barRow = (label, pct, resetRaw) => {
    const val = typeof pct === 'number' ? Math.max(0, Math.min(100, pct)) : null;
    const cls = val !== null && val <= 15 ? 'is-low' : (val !== null && val <= 30 ? 'is-warn' : '');
    const cd = forgeCountdown(resetRaw);
    return `
      <div class="ef-up-row">
        <div class="ef-up-meta">
          <span class="ef-up-lbl">${esc(label)}</span>
          <span class="ef-up-val ${cls}">${val !== null ? `${val}%` : '—'}</span>
        </div>
        <div class="ef-up-bar"><div class="ef-up-fill ${cls}" style="width:${val ?? 0}%"></div></div>
        ${cd ? `<div class="ef-up-reset">${esc(cd)}</div>` : ''}
      </div>`;
  };

  pop.innerHTML = `
    <div class="ef-mpop-hd">
      <span>Usage Remaining</span>
      <button type="button" class="ef-mpop-ref" id="forge-up-refresh" title="Refresh live usage">↻</button>
    </div>
    <div class="ef-up-sec">
      <div class="ef-up-sec-hd">${forgeBrandLogoSvg('gemini', 13)}<span>Gemini</span></div>
      ${barRow('5-Hour Window', u.gemini?.five_hour?.remaining_pct, u.gemini?.five_hour?.reset_time)}
      ${barRow('Weekly Limit', u.gemini?.weekly?.remaining_pct, u.gemini?.weekly?.reset_time)}
    </div>
    <div class="ef-up-sec">
      <div class="ef-up-sec-hd">${forgeBrandLogoSvg('claude', 13)}<span>Claude</span></div>
      ${barRow('5-Hour Window', u.claude?.five_hour?.remaining_pct, u.claude?.five_hour?.reset_time)}
      ${barRow('Weekly Limit', u.claude?.weekly?.remaining_pct, u.claude?.weekly?.reset_time)}
    </div>
    <div class="ef-up-sec">
      <div class="ef-up-sec-hd">${forgeBrandLogoSvg('openai', 13)}<span>Codex</span></div>
      ${barRow('Usage Remaining', u.codex?.remaining_pct, u.codex?.resets_at_epoch)}
    </div>`;

  const ref = $('#forge-up-refresh');
  if (ref) ref.onclick = e => { e.stopPropagation(); loadForgeUsage(true); };
}

function forgeSetUsagePopOpen(open) {
  forgeUsagePopOpen = !!open;
  if (forgeUsagePopOpen) {
    forgeSetModelMenuOpen(false);
    forgeCloseAc();
    renderForgeUsagePopover();
    loadForgeUsage(false);
  }
  const pop = $('#forge-usage-pop');
  const btn = $('#forge-usage-btn');
  if (pop) pop.hidden = !forgeUsagePopOpen;
  if (btn) btn.setAttribute('aria-expanded', String(forgeUsagePopOpen));
}

/* ================= FILE UPLOAD & CLIPBOARD IMAGE PASTE ================= */
function renderForgeAttachments() {
  const strip = $('#forge-att-strip');
  if (!strip) return;
  if (!forgePendingAttachments.length) {
    strip.hidden = true;
    strip.innerHTML = '';
    return;
  }
  strip.hidden = false;
  strip.innerHTML = forgePendingAttachments.map((a, idx) => {
    const isImg = String(a.mime || '').startsWith('image/');
    return `
      <div class="ef-att-chip${isImg ? ' is-img' : ''}" title="${esc(a.name)}">
        ${isImg && a.previewUrl ? `<img class="ef-att-thumb" src="${esc(a.previewUrl)}" data-img-preview="${esc(a.previewUrl)}" data-img-cap="${esc(a.name)}" alt="${esc(a.name)}">` : `<span class="ef-att-file-ic">📄</span>`}
        ${!isImg ? `<span class="ef-att-name">${esc(forgeTrunc(a.name, 22))}</span>` : ''}
        <button type="button" class="ef-att-rm" data-att-rm="${idx}" title="Remove attachment" aria-label="Remove attachment">×</button>
      </div>`;
  }).join('');
}

async function forgeUploadFiles(fileList) {
  const files = Array.from(fileList || []).slice(0, 8);
  for (const file of files) {
    if (!file || file.size > 12 * 1024 * 1024) {
      toast(`${file?.name || 'File'} exceeds 12 MB limit`, true);
      continue;
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const rdr = new FileReader();
      rdr.onload = () => resolve(String(rdr.result || ''));
      rdr.onerror = () => reject(new Error('Read failed'));
      rdr.readAsDataURL(file);
    }).catch(() => '');
    if (!dataUrl) continue;
    try {
      const res = await forgeApi('/api/forge/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name || `paste-${Date.now()}.png`,
          mime: file.type || 'application/octet-stream',
          data_b64: dataUrl,
        }),
      });
      if (res && res.ok) {
        forgePendingAttachments.push({
          name: res.name,
          path: res.path,
          abs_path: res.abs_path,
          mime: res.mime || file.type,
          url: res.url,
          previewUrl: String(file.type || '').startsWith('image/') ? dataUrl : '',
        });
        renderForgeAttachments();
      }
    } catch (err) {
      toast(err?.message || `Upload failed: ${file.name}`, true);
    }
  }
}

/* ================= SKILLS & PLUGINS BROWSER + `/` & `@` AUTOCOMPLETE + RICH INLINE PLUGIN LOGOS ================= */
function forgeMakeInlinePluginSpan(pluginId) {
  const clean = forgeNormalizePluginId(pluginId);
  const span = document.createElement('span');
  span.className = 'ef-inline-plug is-composer-plug';
  span.contentEditable = 'false';
  span.dataset.plugin = clean;
  span.title = `@${clean}`;
  span.innerHTML = forgePluginLogoSvg(clean, 16);
  return span;
}

function forgeGetComposerText() {
  const inp = $('#forge-cmd-inp');
  if (!inp) return '';
  if ('value' in inp && inp.tagName === 'TEXTAREA') return String(inp.value || '');
  let out = '';
  const walk = (node, isBlockStart = false) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += String(node.nodeValue || '').replace(/\u200B/g, '').replace(/\u00A0/g, ' ');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node;
    if (el.dataset && el.dataset.plugin) {
      out += `@[plugin:${el.dataset.plugin}]`;
      return;
    }
    if (el.tagName === 'BR') {
      out += '\n';
      return;
    }
    const isBlk = el !== inp && (el.tagName === 'DIV' || el.tagName === 'P');
    if (isBlk && out && !out.endsWith('\n')) out += '\n';
    Array.from(el.childNodes).forEach((ch, i) => walk(ch, i === 0));
  };
  walk(inp);
  return out;
}

function forgeNormalizeComposerEmpty() {
  const inp = $('#forge-cmd-inp');
  if (!inp || inp.tagName === 'TEXTAREA') return;
  const hasPlug = !!inp.querySelector('[data-plugin]');
  if (!hasPlug && !forgeGetComposerText().trim()) {
    if (inp.innerHTML !== '') inp.innerHTML = '';
  }
}

function forgeSetComposerText(raw) {
  const inp = $('#forge-cmd-inp');
  if (!inp) return;
  const str = String(raw || '');
  if ('value' in inp && inp.tagName === 'TEXTAREA') {
    inp.value = str;
    forgeAutoGrowComposer();
    return;
  }
  inp.innerHTML = '';
  if (!str) {
    forgeAutoGrowComposer();
    return;
  }
  // Parse @[plugin:id] and @knownPlugin tokens into live inline logo nodes
  const re = /@\[plugin:([a-zA-Z0-9_-]+)\]|(?<=^|\s)@([a-zA-Z0-9_-]+)(?=$|\s)/g;
  let last = 0;
  let m;
  while ((m = re.exec(str)) !== null) {
    const pid = m[1] || (forgeIsKnownPluginId(m[2]) ? m[2] : '');
    if (!pid) continue;
    if (m.index > last) inp.appendChild(document.createTextNode(str.slice(last, m.index)));
    inp.appendChild(forgeMakeInlinePluginSpan(pid));
    last = re.lastIndex;
  }
  if (last < str.length) inp.appendChild(document.createTextNode(str.slice(last)));
  forgeNormalizeComposerEmpty();
  forgeAutoGrowComposer();
}

function forgePlaceCaretAfter(node) {
  const inp = $('#forge-cmd-inp');
  if (!inp) return;
  inp.focus();
  try {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch (_) {}
}

function forgeInsertNodeOrTextAtCaret(tokenText) {
  const inp = $('#forge-cmd-inp');
  if (!inp) return;
  inp.focus();
  const isPlug = /^@\[plugin:[a-z0-9_-]+\]$/i.test(tokenText) || (tokenText.startsWith('@') && forgeIsKnownPluginId(tokenText));
  let sel = window.getSelection();
  let range = (sel && sel.rangeCount && inp.contains(sel.anchorNode)) ? sel.getRangeAt(0) : null;
  if (!range) {
    range = document.createRange();
    range.selectNodeContents(inp);
    range.collapse(false);
  } else {
    range.deleteContents();
  }
  const frag = document.createDocumentFragment();
  let lastNode;
  if (isPlug) {
    const plugSpan = forgeMakeInlinePluginSpan(tokenText);
    const sp = document.createTextNode(' ');
    frag.appendChild(plugSpan);
    frag.appendChild(sp);
    lastNode = sp;
  } else {
    const pad = (inp.textContent && !/\s$/.test(inp.textContent)) ? ' ' : '';
    const tn = document.createTextNode(`${pad}${tokenText} `);
    frag.appendChild(tn);
    lastNode = tn;
  }
  range.insertNode(frag);
  if (lastNode) forgePlaceCaretAfter(lastNode);
  forgeAutoGrowComposer();
}

function forgeInsertAtCursor(tokenText) {
  forgeInsertNodeOrTextAtCaret(tokenText);
}

function forgeTryAutoUpgradeTypedPlugin() {
  const inp = $('#forge-cmd-inp');
  if (!inp || inp.tagName === 'TEXTAREA') return false;
  const sel = window.getSelection();
  if (!sel || !sel.isCollapsed || !sel.anchorNode || sel.anchorNode.nodeType !== Node.TEXT_NODE) return false;
  if (!inp.contains(sel.anchorNode)) return false;
  const tnode = sel.anchorNode;
  const before = (tnode.nodeValue || '').slice(0, sel.anchorOffset);
  const m = before.match(/(?:^|[\s\u00A0])(?:@\[plugin:([a-zA-Z0-9_-]+)\]|@([a-zA-Z0-9_-]+))([\s\u00A0])$/);
  if (!m) return false;
  const rawPid = m[1] || m[2] || '';
  if (!m[1] && !forgeIsKnownPluginId(rawPid)) return false;
  const tokenLen = (m[1] ? `@[plugin:${m[1]}]`.length : `@${m[2]}`.length) + 1;
  const startIdx = sel.anchorOffset - tokenLen;
  const after = (tnode.nodeValue || '').slice(sel.anchorOffset);
  const prefix = (tnode.nodeValue || '').slice(0, startIdx);
  const parent = tnode.parentNode;
  if (!parent) return false;
  const plugSpan = forgeMakeInlinePluginSpan(rawPid);
  const spaceAfter = document.createTextNode(' ' + after);
  if (prefix) parent.insertBefore(document.createTextNode(prefix), tnode);
  parent.insertBefore(plugSpan, tnode);
  parent.insertBefore(spaceAfter, tnode);
  parent.removeChild(tnode);
  try {
    const r = document.createRange();
    r.setStart(spaceAfter, 1);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  } catch (_) {}
  forgeCloseAc();
  return true;
}

function renderForgeSkillsDrawer() {
  const listEl = $('#forge-skills-list');
  const cntEl = $('#forge-skills-cnt');
  if (!forgeCatalogData) return;

  const skills = Array.isArray(forgeCatalogData.skills) ? forgeCatalogData.skills : [];
  const plugins = Array.isArray(forgeCatalogData.plugins) ? forgeCatalogData.plugins : [];
  const pSkills = Array.isArray(forgeCatalogData.plugin_skills) ? forgeCatalogData.plugin_skills : [];
  if (cntEl) {
    cntEl.textContent = String(skills.length + plugins.length);
    cntEl.hidden = (skills.length + plugins.length) <= 0;
  }
  if (!listEl) return;

  const q = ($('#forge-skills-search')?.value || '').trim().toLowerCase();
  const match = (a, b = '') => !q || String(a).toLowerCase().includes(q) || String(b).toLowerCase().includes(q);
  const fSkills = skills.filter(s => match(s.id, s.description));
  const fPlugins = plugins.filter(p => match(p.id, p.mention));
  const fPSkills = q ? pSkills.filter(s => match(s.id, `${s.plugin} ${s.description}`)).slice(0, 12) : [];

  let html = '';
  if (fPlugins.length) {
    html += `<div class="ef-sess-grp-lbl">Installed Plugins (${fPlugins.length})</div>`;
    html += fPlugins.map(p => {
      const cleanId = forgeNormalizePluginId(p.id);
      return `
      <button type="button" class="ef-sk-row" data-insert-tok="${esc(p.mention)}" title="Insert @${esc(cleanId)}">
        <span class="ef-sk-logo">${forgePluginLogoSvg(cleanId, 15)}</span>
        <span class="ef-sk-tok is-plug">@${esc(cleanId)}</span>
        <span class="ef-sk-desc">${p.skill_count} skill${p.skill_count === 1 ? '' : 's'}</span>
      </button>`;
    }).join('');
  }
  if (fSkills.length) {
    html += `<div class="ef-sess-grp-lbl">Sango Skills (${fSkills.length})</div>`;
    html += fSkills.map(s => `
      <button type="button" class="ef-sk-row" data-insert-tok="${esc(s.slash)}" title="${esc(s.description)}">
        <span class="ef-sk-tok">${esc(s.slash)}</span>
        <span class="ef-sk-desc">${esc(s.description || 'Skill')}</span>
      </button>`).join('');
  }
  if (fPSkills.length) {
    html += `<div class="ef-sess-grp-lbl">Plugin Skills</div>`;
    html += fPSkills.map(s => `
      <button type="button" class="ef-sk-row" data-insert-tok="${esc('/' + s.id)}" title="${esc(s.description)}">
        <span class="ef-sk-logo">${forgePluginLogoSvg(s.plugin, 13)}</span>
        <span class="ef-sk-tok is-ps">${esc(s.id)}</span>
        <span class="ef-sk-desc">${esc(s.plugin)}</span>
      </button>`).join('');
  }
  if (!html) html = `<div class="ef-empty-inline">No matching skills or plugins.</div>`;
  listEl.innerHTML = html;
}

function forgeCloseAc() {
  forgeAcState.open = false;
  const pop = $('#forge-ac-pop');
  if (pop) pop.hidden = true;
}

function forgeAcIconHtml(it) {
  if (it.kind === 'plugin') return `<span class="ef-ac-ico">${forgePluginLogoSvg(it.pluginId || it.title, 15)}</span>`;
  if (it.kind === 'skill') return `<span class="ef-ac-ico is-mono">/</span>`;
  return `<span class="ef-ac-ico"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></span>`;
}

function forgeUpdateAcFromComposer() {
  const inp = $('#forge-cmd-inp');
  const pop = $('#forge-ac-pop');
  if (!inp || !pop || !forgeCatalogData) { forgeCloseAc(); return; }

  const sel = window.getSelection();
  if (!sel || !sel.isCollapsed || !sel.anchorNode || sel.anchorNode.nodeType !== Node.TEXT_NODE || !inp.contains(sel.anchorNode)) {
    forgeCloseAc();
    return;
  }
  const tnode = sel.anchorNode;
  const pos = sel.anchorOffset;
  const before = (tnode.nodeValue || '').slice(0, pos);
  const m = before.match(/(?:^|[\s\u00A0])([/@])([^\s\u00A0]*)$/);
  if (!m) { forgeCloseAc(); return; }

  const trigger = m[1];
  const query = (m[2] || '').toLowerCase();
  const start = pos - m[2].length - 1;
  const items = [];

  if (trigger === '/') {
    for (const s of (forgeCatalogData.skills || [])) {
      if (!query || s.id.toLowerCase().includes(query) || String(s.description || '').toLowerCase().includes(query)) {
        items.push({ kind: 'skill', insert: s.slash, title: s.slash, sub: s.description || 'Sango skill' });
      }
    }
  } else {
    for (const p of (forgeCatalogData.plugins || [])) {
      const cleanId = forgeNormalizePluginId(p.id);
      if (!query || cleanId.includes(query) || p.id.toLowerCase().includes(query)) {
        items.push({ kind: 'plugin', pluginId: cleanId, insert: p.mention, title: `@${cleanId}`, sub: `${p.skill_count} skill${p.skill_count === 1 ? '' : 's'}` });
      }
    }
    for (const s of (forgeCatalogData.skills || [])) {
      if (!query || s.id.toLowerCase().includes(query)) {
        items.push({ kind: 'skill', insert: s.slash, title: `/${s.id}`, sub: s.description || 'Skill' });
      }
    }
    for (const f of (forgeCatalogData.files || [])) {
      if (query && f.toLowerCase().includes(query)) {
        items.push({ kind: 'file', insert: `@${f}`, title: forgeShortPath(f), sub: f });
      }
    }
  }

  const sliced = items.slice(0, 10);
  if (!sliced.length) { forgeCloseAc(); return; }
  forgeSetModelMenuOpen(false);
  forgeSetUsagePopOpen(false);
  forgeAcState = { open: true, trigger, tnode, start, end: pos, items: sliced, activeIdx: 0 };
  renderForgeAcPop();
}

function renderForgeAcPop() {
  const pop = $('#forge-ac-pop');
  if (!pop || !forgeAcState.open) return;
  pop.hidden = false;
  pop.innerHTML = forgeAcState.items.map((it, idx) => `
    <button type="button" class="ef-ac-row${idx === forgeAcState.activeIdx ? ' is-on' : ''}" data-ac-idx="${idx}" role="option">
      ${forgeAcIconHtml(it)}
      <span class="ef-ac-title">${esc(it.title)}</span>
      <span class="ef-ac-sub">${esc(forgeTrunc(it.sub, 68))}</span>
    </button>`).join('');
}

function forgeApplyAcItem(idx) {
  const inp = $('#forge-cmd-inp');
  const it = forgeAcState.items[idx];
  const tnode = forgeAcState.tnode;
  if (!inp || !it) return;
  if (!tnode || !inp.contains(tnode)) {
    forgeCloseAc();
    forgeInsertNodeOrTextAtCaret(it.insert);
    return;
  }
  const full = tnode.nodeValue || '';
  const prefix = full.slice(0, forgeAcState.start);
  const suffix = full.slice(forgeAcState.end);
  const parent = tnode.parentNode;
  if (!parent) return;

  if (it.kind === 'plugin') {
    const plugSpan = forgeMakeInlinePluginSpan(it.pluginId || it.insert);
    const afterNode = document.createTextNode(' ' + suffix);
    if (prefix) parent.insertBefore(document.createTextNode(prefix), tnode);
    parent.insertBefore(plugSpan, tnode);
    parent.insertBefore(afterNode, tnode);
    parent.removeChild(tnode);
    inp.focus();
    try {
      const sel = window.getSelection();
      const r = document.createRange();
      r.setStart(afterNode, 1);
      r.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(r);
    } catch (_) {}
  } else {
    const nextText = `${prefix}${it.insert} ${suffix}`;
    tnode.nodeValue = nextText;
    const nextPos = prefix.length + it.insert.length + 1;
    inp.focus();
    try {
      const sel = window.getSelection();
      const r = document.createRange();
      r.setStart(tnode, nextPos);
      r.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(r);
    } catch (_) {}
  }
  forgeCloseAc();
  forgeAutoGrowComposer();
}

/* ================= LEFT SIDEBAR: SANGO-ONLY LIVE SESSIONS + FOLDERS + INLINE RENAME + DELETE ================= */
let forgeCollapsedFolders = (() => {
  try { return new Set(JSON.parse(localStorage.getItem('sango_forge_collapsed_folders') || '[]')); }
  catch (_) { return new Set(); }
})();
let forgeCreatingFolder = false;
let forgeRenamingSessionId = '';
let forgeRenamingFolder = '';
let forgeFolderPickerForId = '';

function forgeSaveCollapsedFolders() {
  try { localStorage.setItem('sango_forge_collapsed_folders', JSON.stringify(Array.from(forgeCollapsedFolders))); } catch (_) {}
}

function renderForgeSessionsList() {
  const listEl = $('#forge-sessions-list');
  if (!listEl) return;
  const sessions = Array.isArray(forgeSessionsData?.sessions) ? forgeSessionsData.sessions : [];
  const folders = Array.isArray(forgeSessionsData?.folders) ? forgeSessionsData.folders : [];
  const sig = [
    forgeActiveSession.id,
    forgeActiveSession.isNew,
    forgeCreatingFolder ? 'cf1' : 'cf0',
    forgeRenamingSessionId,
    forgeRenamingFolder,
    forgeFolderPickerForId,
    Array.from(forgeCollapsedFolders).sort().join(';'),
    folders.join('|'),
    sessions.map(s => `${s.provider}:${s.id}:${s.running ? 1 : 0}:${s.folder || ''}:${s.title}`).join(','),
  ].join('||');
  if (sig === forgeLastSessSig) return;
  forgeLastSessSig = sig;

  if (!sessions.length && !folders.length && !forgeCreatingFolder) {
    listEl.innerHTML = `<div class="ef-empty-inline">No Sango sessions yet.</div>`;
    return;
  }

  const renderSessionItem = s => {
    const active = !forgeActiveSession.isNew && forgeActiveSession.id === s.id;
    const prov = s.provider === 'gpt' ? 'gpt' : 'agy';
    const age = forgeRelTime(s.updated_at);
    const canDel = !s.is_current;
    const isRenaming = forgeRenamingSessionId === s.id;
    const showMoveMenu = forgeFolderPickerForId === s.id;
    if (isRenaming) {
      return `
        <div class="ef-sess-wrap is-renaming">
          <input type="text" class="ef-sess-rename-inp" data-rename-sess-inp="${esc(s.id)}" value="${esc(s.title || '')}" maxlength="72" aria-label="Rename thread">
        </div>`;
    }
    return `
      <div class="ef-sess-wrap${active ? ' is-active' : ''}" draggable="${s.is_current ? 'false' : 'true'}" data-drag-sess="${esc(s.id)}">
        <button type="button" class="ef-sess-row${active ? ' is-active' : ''}${s.running ? ' is-running' : ''}" data-sess-id="${esc(s.id)}" data-sess-prov="${esc(prov)}" title="${esc(s.title || s.id)}">
          <span class="ef-sess-dot prov-${prov}${s.running ? ' is-live' : ''}"></span>
          <span class="ef-sess-name">${esc(s.title || 'Untitled')}</span>
          ${age ? `<span class="ef-sess-age">${esc(age)}</span>` : ''}
        </button>
        <div class="ef-sess-acts">
          ${(!s.is_current && folders.length) ? `<button type="button" class="ef-sess-act" data-move-sess="${esc(s.id)}" title="Move to folder" aria-label="Move to folder"><svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></button>` : ''}
          ${!s.is_current ? `<button type="button" class="ef-sess-act" data-edit-sess="${esc(s.id)}" title="Rename thread" aria-label="Rename thread"><svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>` : ''}
          ${canDel ? `<button type="button" class="ef-sess-act is-danger" data-del-sess="${esc(s.id)}" title="Delete thread" aria-label="Delete thread"><svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg></button>` : ''}
        </div>
        ${showMoveMenu ? `
          <div class="ef-sess-fpop" role="menu">
            ${s.folder ? `<button type="button" class="ef-fpop-opt" data-pick-folder="" data-for-sess="${esc(s.id)}">Remove from folder</button>` : ''}
            ${folders.map(f => `<button type="button" class="ef-fpop-opt${s.folder === f ? ' is-on' : ''}" data-pick-folder="${esc(f)}" data-for-sess="${esc(s.id)}">${esc(f)}${s.folder === f ? ' ✓' : ''}</button>`).join('')}
          </div>` : ''}
      </div>`;
  };

  let html = '';
  if (forgeCreatingFolder) {
    html += `
      <div class="ef-folder-create-row">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        <input type="text" class="ef-sess-rename-inp" id="forge-new-folder-inp" placeholder="Folder name…" maxlength="40" aria-label="New folder name">
      </div>`;
  }

  for (const fname of folders) {
    const inFolder = sessions.filter(s => (s.folder || '') === fname);
    const collapsed = forgeCollapsedFolders.has(fname);
    const isRenF = forgeRenamingFolder === fname;
    html += `
      <div class="ef-folder-grp${collapsed ? ' is-collapsed' : ''}" data-drop-folder="${esc(fname)}">
        <div class="ef-folder-hd">
          ${isRenF
            ? `<input type="text" class="ef-sess-rename-inp" data-rename-folder-inp="${esc(fname)}" value="${esc(fname)}" maxlength="40" aria-label="Rename folder">`
            : `<button type="button" class="ef-folder-tog" data-tog-folder="${esc(fname)}">
                <span class="ef-folder-chev">${collapsed ? '▸' : '▾'}</span>
                <svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                <span class="ef-folder-name">${esc(fname)}</span>
                <span class="ef-folder-cnt">${inFolder.length}</span>
              </button>
              <div class="ef-folder-acts">
                <button type="button" class="ef-sess-act" data-edit-folder="${esc(fname)}" title="Rename folder" aria-label="Rename folder"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>
                <button type="button" class="ef-sess-act is-danger" data-del-folder="${esc(fname)}" title="Remove folder (keeps threads)" aria-label="Remove folder">×</button>
              </div>`}
        </div>
        ${!collapsed ? `<div class="ef-folder-body">${inFolder.length ? inFolder.map(renderSessionItem).join('') : `<div class="ef-folder-empty">Drag thread here</div>`}</div>` : ''}
      </div>`;
  }

  const ungrouped = sessions.filter(s => !(s.folder && folders.includes(s.folder)));
  const agySess = ungrouped.filter(s => (s.provider || 'agy') !== 'gpt');
  const gptSess = ungrouped.filter(s => s.provider === 'gpt');

  const renderGroup = (label, items) => {
    if (!items.length) return '';
    return `
      <div class="ef-sess-grp" data-drop-folder="">
        <div class="ef-sess-grp-lbl">${esc(label)}</div>
        ${items.map(renderSessionItem).join('')}
      </div>`;
  };

  html += renderGroup('Antigravity · Sango', agySess) + renderGroup('Codex · Sango', gptSess);
  listEl.innerHTML = html;

  const focusInp = listEl.querySelector('#forge-new-folder-inp, [data-rename-sess-inp], [data-rename-folder-inp]');
  if (focusInp) {
    requestAnimationFrame(() => { focusInp.focus(); focusInp.select?.(); });
  }
}

async function forgePostSessionMeta(payload) {
  const res = await forgeApi('/api/forge/sessions/meta', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res;
}

async function forgeCommitSessionRename(sid, newTitle) {
  const clean = String(newTitle || '').trim();
  forgeRenamingSessionId = '';
  forgeLastSessSig = '';
  if (!sid || !clean) { renderForgeSessionsList(); return; }
  const hit = (forgeSessionsData?.sessions || []).find(s => s.id === sid);
  if (hit) hit.title = clean;
  if (!forgeActiveSession.isNew && forgeActiveSession.id === sid) {
    forgeActiveSession.title = clean;
    renderForgeHeaderAndBadges();
  }
  renderForgeSessionsList();
  try {
    await forgePostSessionMeta({ action: 'rename', id: sid, title: clean });
    refreshForgeSessions(false);
  } catch (_) {}
}

async function forgeCommitCreateFolder(name) {
  const clean = String(name || '').trim();
  forgeCreatingFolder = false;
  forgeLastSessSig = '';
  if (!clean) { renderForgeSessionsList(); return; }
  if (forgeSessionsData) {
    const cur = Array.isArray(forgeSessionsData.folders) ? forgeSessionsData.folders : [];
    if (!cur.some(f => f.toLowerCase() === clean.toLowerCase())) cur.push(clean);
    forgeSessionsData.folders = cur;
  }
  renderForgeSessionsList();
  try {
    await forgePostSessionMeta({ action: 'create_folder', folder: clean });
    refreshForgeSessions(false);
  } catch (_) {}
}

async function forgeCommitRenameFolder(oldName, newName) {
  const clean = String(newName || '').trim();
  forgeRenamingFolder = '';
  forgeLastSessSig = '';
  if (!oldName || !clean || oldName === clean) { renderForgeSessionsList(); return; }
  try {
    await forgePostSessionMeta({ action: 'rename_folder', folder: oldName, new_folder: clean });
    if (forgeCollapsedFolders.has(oldName)) {
      forgeCollapsedFolders.delete(oldName);
      forgeCollapsedFolders.add(clean);
      forgeSaveCollapsedFolders();
    }
    await refreshForgeSessions(false);
  } catch (_) { renderForgeSessionsList(); }
}

async function forgeDeleteFolder(fname) {
  if (!fname) return;
  try {
    await forgePostSessionMeta({ action: 'delete_folder', folder: fname });
    forgeCollapsedFolders.delete(fname);
    forgeSaveCollapsedFolders();
    await refreshForgeSessions(false);
  } catch (_) {}
}

async function forgeMoveSessionToFolder(sid, folderName) {
  forgeFolderPickerForId = '';
  forgeLastSessSig = '';
  const hit = (forgeSessionsData?.sessions || []).find(s => s.id === sid);
  if (hit) hit.folder = folderName || '';
  renderForgeSessionsList();
  try {
    await forgePostSessionMeta({ action: 'move', id: sid, folder: folderName || '' });
    refreshForgeSessions(false);
  } catch (_) {}
}

function forgeSelectSession(id, provider, title) {
  forgeActiveSession = {
    id: String(id || ''),
    provider: provider === 'gpt' ? 'gpt' : 'agy',
    title: String(title || 'Session'),
    isNew: false,
  };
  forgeUserPickedModel = false;
  forgeLastTrSig = '';
  forgeTranscriptData = null;

  if (forgeActiveSession.provider === 'gpt') {
    forgeSelectedModel = forgeModelsData?.default_gpt || 'gpt-6.3-astra';
  } else {
    forgeSelectedModel = forgeModelsData?.default_agy || 'gemini-4-neon';
  }
  renderForgeModelPicker();

  const stream = $('#forge-thread-stream');
  if (stream) stream.innerHTML = `<div class="ef-empty-inline">Loading transcript…</div>`;
  renderForgeSessionsList();
  renderForgeHeaderAndBadges();
  forgeStopStream();
  forgeConnectStream();
  refreshForgeState();
  refreshForgeTranscript(true);
}

function forgeStartNewSession() {
  forgeActiveSession = { id: '', provider: forgeInferProviderFromModel(forgeSelectedModel), title: 'New Session', isNew: true };
  forgeTranscriptData = null;
  forgeLastTrSig = '';
  renderForgeSessionsList();
  renderForgeHeaderAndBadges();
  renderForgeThread(true);
  $('#forge-cmd-inp')?.focus();
}

async function forgeDeleteSession(id) {
  const sid = String(id || '').trim();
  if (!sid) return;
  try {
    const res = await forgeApi(`/api/forge/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE' });
    if (!res || !res.ok) return;
    if (forgeSessionsData && Array.isArray(forgeSessionsData.sessions)) {
      forgeSessionsData.sessions = forgeSessionsData.sessions.filter(s => s.id !== sid);
    }
    forgeLastSessSig = '';
    if (!forgeActiveSession.isNew && forgeActiveSession.id === sid) {
      const remaining = Array.isArray(forgeSessionsData?.sessions) ? forgeSessionsData.sessions : [];
      const next = remaining.find(s => s.is_current) || remaining[0];
      if (next) {
        forgeSelectSession(next.id, next.provider, next.title);
      } else {
        forgeStartNewSession();
      }
    } else {
      renderForgeSessionsList();
    }
    refreshForgeSessions(false);
  } catch (_) {}
}

/* ================= CENTER STAGE: 1:1 CONVERSATION STREAM ================= */
function forgeGroupTranscriptTurns(rawTurns) {
  const grouped = [];
  let curAsst = null;
  const flushAsst = () => { if (!curAsst) return; grouped.push(curAsst); curAsst = null; };
  for (const t of rawTurns) {
    if (t.role === 'user') {
      flushAsst();
      grouped.push(t);
    } else {
      if (!curAsst) {
        curAsst = { role: 'assistant', step: t.step, created_at: t.created_at, model: t.model || '', model_label: t.model_label || '', thinkings: [], tool_calls: [], texts: [], errors: [] };
      }
      if (t.created_at) curAsst.created_at = t.created_at;
      if (t.model) { curAsst.model = t.model; curAsst.model_label = t.model_label || forgeModelHumanLabel(t.model); }
      if (t.thinking) curAsst.thinkings.push(t.thinking);
      if (Array.isArray(t.tool_calls) && t.tool_calls.length) curAsst.tool_calls.push(...t.tool_calls);
      if (Array.isArray(t.errors) && t.errors.length) curAsst.errors.push(...t.errors);
      if (t.text) curAsst.texts.push(t.text);
    }
  }
  flushAsst();
  return grouped;
}

/* ================= PER-SENDER SANGO USER PFP + /COPY ANTIGRAVITY LIVE STEPS CARD & FOCUS TIMER ================= */
function forgeUserAvatarHtml(authorId = '') {
  const accounts = (typeof state !== 'undefined' && state && Array.isArray(state.accounts)) ? state.accounts : [];
  const targetId = String(authorId || '').trim() || 'default';
  const acct = accounts.find(a => a.id === targetId)
    || accounts.find(a => a.id === 'default')
    || (typeof state !== 'undefined' ? state?.active_account : null)
    || accounts[0]
    || null;
  const name = acct?.display_name || acct?.id || 'You';
  const color = acct?.avatar_color || '#F59E0B';
  if (acct && acct.avatar_url) {
    return `<span class="ef-user-pfp" title="${esc(name)}"><img src="${esc(acct.avatar_url)}" alt="${esc(name)}" loading="lazy"></span>`;
  }
  const init = String(name).trim().slice(0, 1).toUpperCase() || 'S';
  return `<span class="ef-user-pfp is-init" style="background:${esc(color)}" title="${esc(name)}">${esc(init)}</span>`;
}

function forgeStepIconSvg(status) {
  const st = String(status || 'pending').toLowerCase();
  if (st === 'done') {
    return `<svg class="ef-step-ic is-done" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><polyline points="6.8 10.2 9.1 12.5 13.4 7.8"/></svg>`;
  }
  if (st === 'in_progress') {
    return `<svg class="ef-step-ic is-active" width="15" height="15" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="7" cy="7" r="1.75" class="d1"/><circle cx="13" cy="7" r="1.75" class="d2"/><circle cx="7" cy="13" r="1.75" class="d3"/><circle cx="13" cy="13" r="1.75" class="d4"/></svg>`;
  }
  if (st === 'failed') {
    return `<svg class="ef-step-ic is-fail" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><line x1="7.5" y1="7.5" x2="12.5" y2="12.5"/><line x1="12.5" y1="7.5" x2="7.5" y2="12.5"/></svg>`;
  }
  return `<svg class="ef-step-ic is-pend" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="10" cy="10" r="7.2"/></svg>`;
}

function forgeElapsedSeconds(startedInput) {
  if (!startedInput) return 0;
  let ms = 0;
  if (typeof startedInput === 'number') ms = startedInput > 1e12 ? startedInput : startedInput * 1000;
  else ms = Date.parse(String(startedInput));
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.max(0, Math.floor((Date.now() - ms) / 1000));
}

function forgeFmtElapsed(secs) {
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  return `${m}m ${secs % 60}s`;
}

function forgeSyncLiveTickTimer() {
  const lt = forgeTranscriptData?.live_turn;
  const active = !!(lt?.running || forgeTranscriptData?.running || forgePendingTurn);
  if (active && !forgeLiveTickTimer) {
    forgeLiveTickTimer = setInterval(() => {
      const el = $('#forge-live-elapsed');
      if (el && el.dataset.started) {
        const s = forgeElapsedSeconds(Number(el.dataset.started) || el.dataset.started);
        el.textContent = forgeFmtElapsed(s);
      }
      if (!isForgeViewVisible() || !isForgeAuthorizedClient()) {
        clearInterval(forgeLiveTickTimer);
        forgeLiveTickTimer = 0;
        return;
      }
      // Poll active transcript rapidly while a live streaming turn is running!
      if ((forgeTranscriptData?.live_turn?.running || forgeTranscriptData?.running || forgePendingTurn) && (Date.now() - forgeLastTrFetchAt) > 1000) {
        refreshForgeTranscript(false);
      }
    }, 1000);
  } else if (!active && forgeLiveTickTimer) {
    clearInterval(forgeLiveTickTimer);
    forgeLiveTickTimer = 0;
  }
}

function renderForgeThread(forceScrollBottom = false) {
  const stream = $('#forge-thread-stream');
  const scrollWrap = $('#forge-thread-scroll');
  if (!stream) return;

  if (forgeActiveSession.isNew) {
    stream.classList.add('is-new-stage');
    if (forgeLastTrSig !== '__new__') {
      forgeLastTrSig = '__new__';
      stream.innerHTML = `
        <div class="ef-new-stage">
          <img src="/favicon.svg?v=coral2" class="ef-new-logo" alt="Sango" aria-hidden="true">
        </div>`;
    }
    return;
  }
  stream.classList.remove('is-new-stage');

  const tr = forgeTranscriptData;
  const rawTurns = Array.isArray(tr?.turns) ? tr.turns : [];
  const lt = tr?.live_turn || null;
  const liveFocus = lt?.focus || (tr?.running ? (tr.focus || '') : '');
  const liveSteps = Array.isArray(lt?.steps) ? lt.steps : [];
  const liveStreamed = lt?.streamed_text || '';
  const liveErr = lt?.error || '';
  const liveLog = tr?.running && Array.isArray(tr.preview_log) ? tr.preview_log.slice(-6).join('\n') : '';
  const pendSig = forgePendingTurn ? `${forgePendingTurn.ts}:${forgePendingTurn.text.length}:${(forgePendingTurn.media || []).length}` : '';

  const sig = [
    forgeActiveSession.id,
    rawTurns.length,
    rawTurns.length ? `${rawTurns[rawTurns.length - 1].step}:${String(rawTurns[rawTurns.length - 1].text || '').length}:${(rawTurns[rawTurns.length - 1].tool_calls || []).length}` : '0',
    lt?.running ? '1' : '0',
    liveFocus,
    liveSteps.map(s => `${s.status}:${s.title}`).join(';'),
    liveStreamed.length,
    liveErr,
    liveLog,
    pendSig,
  ].join('|');

  if (sig === forgeLastTrSig && !forceScrollBottom) return;
  const wasNearBottom = scrollWrap ? ((scrollWrap.scrollHeight - scrollWrap.scrollTop - scrollWrap.clientHeight) < 80) : true;
  forgeLastTrSig = sig;

  if (!rawTurns.length && !forgePendingTurn && !lt && !tr?.running) {
    stream.innerHTML = `<div class="ef-empty-inline">No recorded messages in this session yet. Send a message below to continue.</div>`;
    return;
  }

  const renderUserBubble = (text, mediaArr, filesArr, authorId = 'default', extraCls = '', stepAttr = '') => {
    const imgs = Array.isArray(mediaArr) ? mediaArr.filter(Boolean) : [];
    const files = Array.isArray(filesArr) ? filesArr.filter(Boolean) : [];
    const cubesHtml = (imgs.length || files.length)
      ? `<div class="ef-turn-cubes">
          ${imgs.map(u => `<button type="button" class="ef-thumb-cube" data-img-preview="${esc(u)}" title="Preview image"><img src="${esc(u)}" alt="Image attachment" loading="lazy"></button>`).join('')}
          ${files.map(fn => {
            const ext = (String(fn).includes('.') ? String(fn).split('.').pop() : 'FILE').slice(0, 5).toUpperCase();
            return `<div class="ef-file-cube" title="${esc(fn)}"><span class="ef-file-cube-ext">${esc(ext)}</span><span class="ef-file-cube-name">${esc(forgeTrunc(fn, 14))}</span></div>`;
          }).join('')}
        </div>`
      : '';
    return `
      <article class="ef-turn is-user${extraCls}" ${stepAttr}>
        <div class="ef-user-row">
          <div class="ef-user-col">
            ${cubesHtml}
            ${text ? `<div class="ef-user-bubble"><div class="ef-user-text">${forgeReplacePluginMentionsHtml(esc(text))}</div></div>` : ''}
          </div>
          ${forgeUserAvatarHtml(authorId)}
        </div>
      </article>`;
  };

  const grouped = forgeGroupTranscriptTurns(rawTurns);
  const htmlParts = grouped.map((turn, idx) => {
    if (turn.role === 'user') {
      return renderUserBubble(turn.text, turn.media, turn.files, turn.author || 'default', '', `data-step="${esc(turn.step || idx)}"`);
    }

    const toolCount = turn.tool_calls.length;
    const thoughtCount = turn.thinkings.length;
    const errList = Array.isArray(turn.errors) ? turn.errors.filter(Boolean) : [];
    const hasSteps = toolCount > 0 || thoughtCount > 0 || errList.length > 0;
    const summaryLbl = toolCount > 0
      ? `Worked · ${toolCount} tool${toolCount === 1 ? '' : 's'}${errList.length ? ` · ${errList.length} failed` : ''}`
      : (errList.length ? `Stopped · ${errList.length} error${errList.length === 1 ? '' : 's'}` : 'Thought');
    const stepsHtml = hasSteps ? `
      <details class="ef-thought-box${errList.length ? ' has-err' : ''}">
        <summary class="ef-thought-sum"><span class="ef-thought-chev">▸</span><span>${esc(summaryLbl)}</span></summary>
        <div class="ef-thought-body">
          ${turn.thinkings.length ? `<div class="ef-thought-prose">${esc(turn.thinkings[turn.thinkings.length - 1])}</div>` : ''}
          ${toolCount ? `<div class="ef-tool-list">${turn.tool_calls.slice(-14).map(tc => `
            <div class="ef-tool-row">
              <span class="ef-tool-name">${esc(tc.name)}</span>
              ${tc.path
                ? `<button type="button" class="ef-tool-path" data-attach-file="${esc(tc.path)}" title="${esc(tc.path)}">${esc(tc.path)}</button>`
                : `<span class="ef-tool-sum">${esc(tc.summary || '')}</span>`}
            </div>`).join('')}</div>` : ''}
          ${errList.length ? `<div class="ef-tool-errs">${errList.map(e => `<div class="ef-tool-err-row">${esc(e)}</div>`).join('')}</div>` : ''}
        </div>
      </details>` : '';

    const finalBody = turn.texts.join('\n\n').trim();
    const isLastTurn = idx === grouped.length - 1;
    const isRunningNow = !!(lt?.running || tr?.running || forgePendingTurn);
    const errBannerHtml = errList.length
      ? `<div class="ef-turn-err">${esc(errList[errList.length - 1])}</div>`
      : (!finalBody && toolCount > 0 && !(isLastTurn && isRunningNow)
          ? `<div class="ef-turn-err is-muted">Turn ended without a reply — expand trace above.</div>`
          : '');
    const age = forgeRelTime(turn.created_at);
    const showMeta = isLastTurn || (turn.model_label && (finalBody || errList.length));

    return `
      <article class="ef-turn is-assistant" data-step="${esc(turn.step || idx)}">
        ${stepsHtml}
        ${finalBody ? `<div class="ef-asst-prose">${forgeRenderMarkdown(finalBody)}</div>` : ''}
        ${errBannerHtml}
        ${showMeta ? `<div class="ef-turn-meta">${turn.model_label ? `<span>${esc(turn.model_label)}</span>` : ''}${age ? `<span>${esc(age)}</span>` : ''}</div>` : ''}
      </article>`;
  });

  // Render active sent message (with sender's Sango PFP + immediate rounded cube attachments!) if not yet in persisted turns
  if (lt && lt.user_text && !rawTurns.some(t => t.role === 'user' && t.text === lt.user_text)) {
    htmlParts.push(renderUserBubble(lt.user_text, lt.media, lt.files, lt.author || 'default', ' is-pending'));
  } else if (forgePendingTurn && forgePendingTurn.sessionId === forgeActiveSession.id) {
    htmlParts.push(renderUserBubble(forgePendingTurn.text, forgePendingTurn.media, forgePendingTurn.files, forgePendingTurn.author || 'default', ' is-pending'));
  }

  // Live streamed assistant text (token-by-token!)
  if (liveStreamed) {
    htmlParts.push(`<article class="ef-turn is-assistant"><div class="ef-asst-prose">${forgeRenderMarkdown(liveStreamed)}</div></article>`);
  }

  // /copy Antigravity Live Steps Checklist Card + Live Focus & Elapsed Timer (ZERO "Dispatched via Neon..."!)
  const isLiveRunning = !!(lt?.running || tr?.running || forgePendingTurn);
  if (liveSteps.length) {
    htmlParts.push(`
      <div class="ef-steps-card" aria-label="Live agent steps">
        ${liveSteps.map(st => `
          <div class="ef-step-row is-${esc(st.status || 'pending')}">
            ${forgeStepIconSvg(st.status)}
            <span class="ef-step-title">${esc(st.title || '')}</span>
          </div>`).join('')}
      </div>`);
  }
  if (liveErr) {
    htmlParts.push(`<div class="ef-live-err">${esc(liveErr)}</div>`);
  } else if (isLiveRunning) {
    const startedRaw = lt?.started_ms || lt?.started_at || forgePendingTurn?.ts || Date.now();
    const secs = forgeElapsedSeconds(startedRaw);
    const focusLine = liveFocus || 'Connecting…';
    htmlParts.push(`
      <div class="ef-live-focus-row">
        <span class="ef-live-focus-txt">${esc(focusLine)}</span>
        <span class="ef-live-elapsed" id="forge-live-elapsed" data-started="${esc(startedRaw)}">${esc(forgeFmtElapsed(secs))}</span>
        <span class="ef-live-chev">›</span>
      </div>
      ${liveLog ? `<pre class="ef-md-pre ef-live-tail"><code>${esc(liveLog)}</code></pre>` : ''}`);
  }

  stream.innerHTML = htmlParts.join('');
  if (scrollWrap && (forceScrollBottom || wasNearBottom)) {
    requestAnimationFrame(() => { scrollWrap.scrollTop = scrollWrap.scrollHeight; });
  }
}

/* ================= SLICE 2: REAL RUST-PARSED STATIC AST GRAPH RENDERER ================= */
function forgeSetGraphMode(mode) {
  const next = mode === 'atlas' ? 'atlas' : 'ast';
  forgeGraphMode = next;
  const astWrap = $('#forge-ast-wrap');
  const atlasView = $('#engine-atlas-view');
  const search = $('#forge-ast-search');
  if (astWrap) astWrap.hidden = next !== 'ast';
  if (atlasView) atlasView.hidden = next !== 'atlas';
  if (search) search.hidden = next !== 'ast';

  $$('#forge-graph-modebar .ef-gmode-btn').forEach(btn => {
    const on = btn.dataset.gmode === next;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });
  if (typeof engineAtlasOpen !== 'undefined') {
    engineAtlasOpen = forgeWbTab === 'graph' && next === 'atlas';
  }
  if (next === 'ast') {
    if (!forgeGraphData) loadForgeAstGraph(false);
    else renderForgeAstGraph();
  } else {
    if (typeof engineAtlasData !== 'undefined' && engineAtlasData && typeof renderEngineAtlas === 'function') {
      requestAnimationFrame(() => renderEngineAtlas(true));
    }
    if (typeof engineAtlasLoading !== 'undefined' && !engineAtlasLoading && typeof loadEngineAtlas === 'function') {
      loadEngineAtlas(false);
    }
  }
}

function renderForgeAstGraph() {
  const svg = $('#forge-ast-svg');
  const kpi = $('#forge-ast-kpi');
  if (!svg || !forgeGraphData) return;

  const st = forgeGraphData.stats || {};
  if (kpi) {
    kpi.textContent = `${st.total_files || 0} files · ${st.total_routes || 0} routes · ${st.total_edges || 0} edges`;
  }

  const q = forgeAstQuery.trim().toLowerCase();
  const allNodes = Array.isArray(forgeGraphData.nodes) ? forgeGraphData.nodes : [];
  const allEdges = Array.isArray(forgeGraphData.edges) ? forgeGraphData.edges : [];

  // Filter nodes by search query (keeping top connected nodes per layer when unfiltered so canvas stays crisp!)
  const matchedIds = new Set();
  if (q) {
    for (const n of allNodes) {
      const hay = `${n.id} ${n.label} ${(n.routes || []).join(' ')} ${(n.symbols || []).join(' ')}`.toLowerCase();
      if (hay.includes(q)) matchedIds.add(n.id);
    }
    // Include 1-hop neighbors of matched nodes so edges stay legible
    for (const e of allEdges) {
      if (matchedIds.has(e.from)) matchedIds.add(e.to);
      else if (matchedIds.has(e.to)) matchedIds.add(e.from);
    }
  }

  const layers = [
    { idx: 0, title: '01 FRONTEND UI', accent: '#38BDF8', x: 24 },
    { idx: 1, title: '02 HTTP ROUTES', accent: '#A78BFA', x: 326 },
    { idx: 2, title: '03 CORE RUST', accent: '#F59E0B', x: 628 },
    { idx: 3, title: '04 EDGE & STORAGE', accent: '#34D399', x: 930 },
  ];
  const colW = 248;
  const nodeH = 32;
  const nodeGap = 7;

  const visibleNodes = [];
  const posMap = new Map();
  let maxY = 560;

  for (const col of layers) {
    let list = allNodes.filter(n => n.layer === col.idx);
    if (q) {
      list = list.filter(n => matchedIds.has(n.id));
    } else {
      // Show active/connected hubs cleanly (up to 22 per column; search reveals everything!)
      list = list.slice(0, 22);
    }
    let y = 52;
    for (const n of list) {
      posMap.set(n.id, { x: col.x, y, w: colW, h: nodeH, cx: col.x + colW / 2, cy: y + nodeH / 2, col });
      visibleNodes.push(n);
      y += nodeH + nodeGap;
    }
    if (y + 24 > maxY) maxY = y + 24;
  }

  svg.setAttribute('viewBox', `0 0 1200 ${maxY}`);
  svg.setAttribute('width', '1200');
  svg.setAttribute('height', String(maxY));

  const sel = forgeAstSelectedId;
  const connectedToSel = new Set();
  if (sel) {
    connectedToSel.add(sel);
    for (const e of allEdges) {
      if (e.from === sel) connectedToSel.add(e.to);
      if (e.to === sel) connectedToSel.add(e.from);
    }
  }

  const colHeadersHtml = layers.map(col => `
    <g class="ef-ast-colhd">
      <text x="${col.x + 2}" y="26" fill="${col.accent}" font-size="10.5" font-weight="700" letter-spacing="1.1">${col.title}</text>
      <line x1="${col.x}" y1="36" x2="${col.x + colW}" y2="36" stroke="rgba(255,255,255,0.09)" stroke-width="1"/>
    </g>`).join('');

  const edgeHtmlParts = [];
  for (const e of allEdges) {
    const p1 = posMap.get(e.from);
    const p2 = posMap.get(e.to);
    if (!p1 || !p2) continue;
    const isHit = !!sel && (e.from === sel || e.to === sel);
    const isDim = !!sel && !isHit;
    const sameCol = p1.x === p2.x;
    let d;
    if (sameCol) {
      const rx = p1.x + p1.w;
      const bow = Math.min(44, Math.max(18, Math.abs(p2.cy - p1.cy) * 0.22));
      d = `M ${rx} ${p1.cy} C ${rx + bow} ${p1.cy}, ${rx + bow} ${p2.cy}, ${rx} ${p2.cy}`;
    } else {
      const goRight = p2.x > p1.x;
      const x1 = goRight ? p1.x + p1.w : p1.x;
      const x2 = goRight ? p2.x : p2.x + p2.w;
      const midX = (x1 + x2) / 2;
      d = `M ${x1} ${p1.cy} C ${midX} ${p1.cy}, ${midX} ${p2.cy}, ${x2} ${p2.cy}`;
    }
    const kindCls = e.kind === 'api' ? 'is-api' : (e.kind === 'db' ? 'is-db' : 'is-use');
    edgeHtmlParts.push(`<path class="ef-ast-edge ${kindCls}${isHit ? ' is-hot' : (isDim ? ' is-dim' : '')}" d="${d}"/>`);
  }

  const nodeHtmlParts = visibleNodes.map(n => {
    const p = posMap.get(n.id);
    const isSel = sel === n.id;
    const isRel = !!sel && connectedToSel.has(n.id);
    const isDim = !!sel && !isRel;
    const locTag = n.loc > 0 ? `${n.loc}L` : (n.group || 'db');
    const degTag = `${n.in_deg + n.out_deg}`;
    return `
      <g class="ef-ast-node${isSel ? ' is-sel' : ''}${isDim ? ' is-dim' : ''}${n.dirty ? ' is-dirty' : ''}" data-ast-node="${esc(n.id)}" transform="translate(${p.x},${p.y})">
        <rect class="ef-ast-rect" width="${p.w}" height="${p.h}" rx="7"/>
        <circle cx="11" cy="${p.h / 2}" r="3.2" fill="${n.dirty ? '#F59E0B' : p.col.accent}"/>
        <text class="ef-ast-lbl" x="21" y="19.5">${esc(forgeTrunc(n.label, 22))}</text>
        <text class="ef-ast-meta" x="${p.w - 8}" y="19.5" text-anchor="end">${esc(n.dirty ? `+${n.added}/-${n.removed}` : `${locTag} · ${degTag}`)}</text>
      </g>`;
  });

  svg.innerHTML = `${colHeadersHtml}<g class="ef-ast-edges">${edgeHtmlParts.join('')}</g><g class="ef-ast-nodes">${nodeHtmlParts.join('')}</g>`;
  renderForgeAstInspector();
}

async function renderForgeAstInspector() {
  const el = $('#forge-ast-inspector');
  if (!el) return;
  if (!forgeAstSelectedId || !forgeGraphData) {
    el.hidden = true;
    return;
  }
  const n = (forgeGraphData.nodes || []).find(x => x.id === forgeAstSelectedId);
  if (!n) { el.hidden = true; return; }

  const edges = forgeGraphData.edges || [];
  const incoming = edges.filter(e => e.to === n.id);
  const outgoing = edges.filter(e => e.from === n.id);
  const canOpenSrc = n.kind !== 'storage';

  el.hidden = false;
  el.innerHTML = `
    <div class="ef-asti-hd">
      <div class="ef-asti-title">
        <span class="ef-asti-name" title="${esc(n.path)}">${esc(n.path)}</span>
        ${n.loc ? `<span class="ef-asti-pill">${n.loc} lines</span>` : ''}
        ${n.tests ? `<span class="ef-asti-pill is-ok">${n.tests} tests</span>` : ''}
        ${n.dirty ? `<span class="ef-asti-pill is-dirty">+${n.added} -${n.removed}</span>` : ''}
      </div>
      <div class="ef-asti-acts">
        ${canOpenSrc ? `<button type="button" class="ef-act-btn" id="forge-asti-src">${forgeAstCodeOpen ? 'Hide Source' : 'Open Source'}</button>` : ''}
        ${canOpenSrc ? `<button type="button" class="ef-act-btn is-primary" id="forge-asti-attach">→ Attach</button>` : ''}
        <button type="button" class="ef-icon-btn xs" id="forge-asti-close" aria-label="Close">✕</button>
      </div>
    </div>
    <div class="ef-asti-grid">
      <div class="ef-asti-col">
        <div class="ef-asti-k">Callers (${incoming.length})</div>
        ${incoming.length ? incoming.slice(0, 8).map(e => `
          <button type="button" class="ef-asti-link" data-ast-jump="${esc(e.from)}">
            <span>${esc(forgeShortPath(e.from))}</span>
            <span class="ef-asti-edge-lbl">${esc((e.labels || []).slice(0, 2).join(', '))}</span>
          </button>`).join('') : `<div class="ef-empty-inline">Entry point / none</div>`}
      </div>
      <div class="ef-asti-col">
        <div class="ef-asti-k">Calls &amp; Imports (${outgoing.length})</div>
        ${outgoing.length ? outgoing.slice(0, 8).map(e => `
          <button type="button" class="ef-asti-link" data-ast-jump="${esc(e.to)}">
            <span>${esc(forgeShortPath(e.to))}</span>
            <span class="ef-asti-edge-lbl">${esc((e.labels || []).slice(0, 2).join(', '))}</span>
          </button>`).join('') : `<div class="ef-empty-inline">Leaf module</div>`}
      </div>
    </div>
    ${(n.routes && n.routes.length) ? `<div class="ef-asti-chips"><span class="ef-asti-k">Routes:</span> ${n.routes.slice(0, 10).map(r => `<code class="ef-md-ic">${esc(r)}</code>`).join(' ')}</div>` : ''}
    ${(n.symbols && n.symbols.length) ? `<div class="ef-asti-chips"><span class="ef-asti-k">Symbols:</span> ${n.symbols.slice(0, 10).map(s => `<code class="ef-md-ic">${esc(s)}</code>`).join(' ')}</div>` : ''}
    <div class="ef-asti-src" id="forge-asti-src-body" ${forgeAstCodeOpen ? '' : 'hidden'}>Loading source…</div>`;

  $('#forge-asti-close')?.addEventListener('click', () => {
    forgeAstSelectedId = '';
    forgeAstCodeOpen = false;
    renderForgeAstGraph();
  });
  $('#forge-asti-attach')?.addEventListener('click', () => {
    forgeAttachContext({ kind: 'file', title: forgeShortPath(n.path), detail: n.path, ref_id: n.path });
  });
  $('#forge-asti-src')?.addEventListener('click', async () => {
    forgeAstCodeOpen = !forgeAstCodeOpen;
    renderForgeAstInspector();
  });
  el.querySelectorAll('[data-ast-jump]').forEach(btn => {
    btn.onclick = () => {
      forgeAstSelectedId = btn.dataset.astJump || '';
      forgeAstCodeOpen = false;
      renderForgeAstGraph();
    };
  });

  if (forgeAstCodeOpen && canOpenSrc) {
    const srcEl = $('#forge-asti-src-body');
    try {
      const res = await api(`/api/engine/atlas/file?path=${encodeURIComponent(n.path)}&start=1&limit=120`);
      if (srcEl && forgeAstSelectedId === n.id) {
        const lines = Array.isArray(res?.lines) ? res.lines : [];
        srcEl.innerHTML = lines.map((ln, idx) => `<div class="ef-src-ln"><span class="ef-src-no">${idx + 1}</span><span>${esc(ln)}</span></div>`).join('') || 'Empty file';
      }
    } catch (_) {
      if (srcEl) srcEl.textContent = 'Source unavailable.';
    }
  }
}

/* ================= RIGHT WORKBENCH: REVIEW, TASKS, SWARM ================= */
function forgeFormatDiffHtml(diffText, maxLines = 120) {
  const lines = String(diffText || '').split('\n').slice(0, maxLines);
  return lines.map(ln => {
    let cls = 'ef-dl-ctx';
    if (ln.startsWith('@@')) cls = 'ef-dl-hunk';
    else if (ln.startsWith('+')) cls = 'ef-dl-add';
    else if (ln.startsWith('-')) cls = 'ef-dl-del';
    return `<div class="ef-diff-ln ${cls}">${esc(ln)}</div>`;
  }).join('');
}

function renderForgeReviewPane() {
  const branchEl = $('#forge-rev-branch');
  const statsEl = $('#forge-rev-stats');
  const listEl = $('#forge-rev-list');
  const cntEl = $('#forge-wb-review-cnt');
  if (!listEl || !forgeReviewData) return;

  const files = Array.isArray(forgeReviewData.files) ? forgeReviewData.files : [];
  if (branchEl) branchEl.textContent = forgeReviewData.branch || 'main';
  if (cntEl) { cntEl.textContent = String(files.length); cntEl.hidden = files.length <= 0; }
  if (statsEl) {
    statsEl.innerHTML = files.length
      ? `${files.length} file${files.length === 1 ? '' : 's'} · <span class="ef-stat-add">+${forgeReviewData.total_added || 0}</span> <span class="ef-stat-del">-${forgeReviewData.total_removed || 0}</span>`
      : 'Clean working tree';
  }
  if (!forgeDiffAutoExpanded && files.length) {
    forgeDiffAutoExpanded = true;
    forgeExpandedDiffs.add(files[0].path);
  }
  const sig = files.map(f => `${f.path}:${f.status}:${f.added}:${f.removed}:${(f.diff || '').length}:${forgeExpandedDiffs.has(f.path) ? 1 : 0}`).join('|');
  if (sig === forgeLastRevSig) return;
  forgeLastRevSig = sig;
  if (!files.length) {
    listEl.innerHTML = `<div class="ef-empty-inline">Working tree is clean.</div>`;
    return;
  }

  listEl.innerHTML = files.map(f => {
    const open = forgeExpandedDiffs.has(f.path);
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    const base = forgeShortPath(f.path);
    const stCls = f.status === '??' || f.status === 'A' ? 'is-add' : (f.status === 'D' ? 'is-del' : 'is-mod');
    return `
      <div class="ef-rev-file${open ? ' is-open' : ''}">
        <div class="ef-rev-row">
          <button type="button" class="ef-rev-toggle" data-rev-toggle="${esc(f.path)}">
            <span class="ef-rev-chev">${open ? '▾' : '▸'}</span>
            <span class="ef-rev-st ${stCls}">${esc(f.status || 'M')}</span>
            <span class="ef-rev-name" title="${esc(f.path)}">${esc(base)}${dir ? `<span class="ef-rev-dir">${esc(dir)}</span>` : ''}</span>
            <span class="ef-rev-delta">
              ${f.added ? `<span class="ef-stat-add">+${f.added}</span>` : ''}
              ${f.removed ? `<span class="ef-stat-del">-${f.removed}</span>` : ''}
            </span>
          </button>
          <button type="button" class="ef-rev-attach" data-attach-file="${esc(f.path)}" title="Attach ${esc(f.path)} to composer">→</button>
        </div>
        ${open ? `<div class="ef-rev-diff">${f.diff ? forgeFormatDiffHtml(f.diff, 80) : `<div class="ef-diff-ln ef-dl-ctx">Untracked or binary file</div>`}</div>` : ''}
      </div>`;
  }).join('');
}

function renderForgeTasksPane() {
  const listEl = $('#forge-tasks-list');
  const cntEl = $('#forge-wb-tasks-cnt');
  if (!listEl) return;

  const tasks = Array.isArray(forgeTranscriptData?.tasks) ? forgeTranscriptData.tasks : [];
  const artifacts = Array.isArray(forgeTranscriptData?.artifacts) ? forgeTranscriptData.artifacts : [];
  const board = Array.isArray(forgeStateData?.board) ? forgeStateData.board.slice(-12).reverse() : [];
  const totalBadge = tasks.length + artifacts.length;
  if (cntEl) { cntEl.textContent = String(totalBadge); cntEl.hidden = totalBadge <= 0; }

  const sig = `${tasks.map(t => `${t.id}:${t.size}`).join(',')}|${artifacts.map(a => a.name).join(',')}|${board.map(b => b.seq).join(',')}`;
  if (sig === forgeLastTasksSig) return;
  forgeLastTasksSig = sig;

  let html = `<div class="ef-wb-sec-hd">Background Tasks <span>${tasks.length}</span></div>`;
  html += tasks.length ? tasks.map(t => `
    <details class="ef-task-card">
      <summary class="ef-task-sum">
        <span class="ef-task-ic">&gt;_</span>
        <span class="ef-task-id">${esc(t.id)}</span>
        <span class="ef-task-sz">${esc(forgeFmtTokens(t.size))}B</span>
      </summary>
      <div class="ef-task-tail">${(t.tail || []).length ? t.tail.map(l => `<div class="ef-log-ln">${esc(l)}</div>`).join('') : `<div class="ef-log-ln is-muted">No output yet</div>`}</div>
    </details>`).join('') : `<div class="ef-empty-inline">No background tasks in this session.</div>`;

  html += `<div class="ef-wb-sec-hd">Artifacts <span>${artifacts.length}</span></div>`;
  html += artifacts.length ? `<div class="ef-art-list">${artifacts.map(a => `
    <button type="button" class="ef-art-row" data-attach-file="${esc(a.name)}" title="Attach artifact ${esc(a.name)}">
      <span class="ef-art-ic">◇</span>
      <span class="ef-art-name">${esc(a.name)}</span>
    </button>`).join('')}</div>` : `<div class="ef-empty-inline">No markdown artifacts yet.</div>`;

  if (board.length) {
    html += `<div class="ef-wb-sec-hd">Swarm Board <span>${board.length}</span></div>`;
    html += board.map(msg => `
      <div class="ef-msg-item">
        <div class="ef-msg-top">
          <span class="ef-msg-who">@${esc(msg.agent || 'agent')}</span>
          <span>#${esc(msg.seq || '')}</span>
          <span class="ef-msg-age">${esc(forgeRelTime(msg.time))}</span>
        </div>
        <div class="ef-msg-text">${esc(forgeTrunc(msg.text || '', 200))}</div>
      </div>`).join('');
  }
  listEl.innerHTML = html;
}

function renderForgeProvidersPill() {
  const prov = forgeStateData?.providers;
  const agyEl = $('#forge-prov-agy');
  const gptEl = $('#forge-prov-gpt');
  const pill = $('#forge-providers-pill');
  if (!prov || !agyEl || !gptEl) return;

  const agyOn = !!prov.agy?.available;
  const gptOn = !!prov.gpt?.logged_in;
  agyEl.classList.toggle('is-live', agyOn);
  agyEl.classList.toggle('is-agy', agyOn);
  gptEl.classList.toggle('is-live', gptOn);
  gptEl.classList.toggle('is-gpt', gptOn);

  const agyTip = `Antigravity: ${prov.agy?.label || 'ready'}`;
  const gptTip = `ChatGPT (Codex): ${prov.gpt?.label || 'disconnected'}${prov.gpt?.version ? ' · ' + prov.gpt.version : ''}`;
  agyEl.title = agyTip;
  gptEl.title = gptTip;
  if (pill) pill.title = `${agyTip}\n${gptTip}`;
}

function renderForgeHeaderAndBadges() {
  const d = forgeStateData;
  const titleEl = $('#forge-session-title');
  const tokEl = $('#forge-session-tokens');
  const dotEl = $('#forge-live-dot');
  const metaEl = $('#forge-swarm-meta');
  const navCnt = $('#forge-nav-cnt');
  const swarmCnt = $('#forge-wb-swarm-cnt');
  const showBtn = $('#forge-show-killed-btn');
  const triageToggle = $('#forge-triage-toggle-btn');

  renderForgeProvidersPill();
  if (titleEl) titleEl.textContent = forgeActiveSession.title || 'Master';

  if (tokEl) {
    const tok = forgeTranscriptData?.tokens;
    const cache = tok?.cache_read || 0;
    const inp = tok?.input || 0;
    if (cache > 0) { tokEl.textContent = `${forgeFmtTokens(cache)} cached`; tokEl.hidden = false; }
    else if (inp > 0) { tokEl.textContent = `${forgeFmtTokens(inp)} ctx`; tokEl.hidden = false; }
    else tokEl.hidden = true;
  }

  if (!d) return;
  const members = Array.isArray(d.members) ? d.members : [];
  const workingCnt = members.filter(m => m.state === 'working').length;
  const subCnt = members.filter(m => !m.killed && m.name !== 'coordinator' && m.state !== 'killed' && m.state !== 'stopped').length;
  const gptCnt = members.filter(m => !m.killed && m.provider === 'gpt').length;
  const killedCnt = members.filter(m => m.killed || m.state === 'killed' || m.state === 'stopped').length;
  const counts = d.feedback_counts || { open: 0 };

  if (metaEl) metaEl.textContent = [
    workingCnt > 0 ? `${workingCnt} working` : `${subCnt} agent${subCnt === 1 ? '' : 's'}`,
    ...(gptCnt > 0 ? [`${gptCnt} Codex`] : []),
  ].join(' · ');
  const sessRunning = !!forgeTranscriptData?.running || !!(forgeSessionsData?.sessions || []).find(s => s.id === forgeActiveSession.id && s.running);
  if (dotEl) dotEl.className = 'ef-live-dot' + ((sessRunning || workingCnt > 0) ? ' is-working' : (forgeSseConnected ? ' is-live' : ' is-idle'));
  const badgeCnt = workingCnt > 0 ? workingCnt : subCnt;
  if (swarmCnt) {
    swarmCnt.textContent = String(badgeCnt);
    swarmCnt.hidden = badgeCnt <= 0;
    swarmCnt.classList.toggle('is-live', workingCnt > 0);
  }
  if (navCnt) { const openN = Number(counts.open || 0); navCnt.textContent = String(openN); navCnt.hidden = openN <= 0; }
  if (triageToggle) { triageToggle.setAttribute('aria-pressed', String(forgeTriageOpen)); triageToggle.classList.toggle('is-active', forgeTriageOpen); }
  if (showBtn) { showBtn.setAttribute('aria-pressed', String(forgeShowKilled)); showBtn.textContent = killedCnt > 0 ? `Finished (${killedCnt})` : 'Finished'; }
  forgeSyncDesktopReadonlyUi();
}

function forgeIsActiveDesktopReadonly() {
  if (forgeActiveSession.isNew || forgeActiveSession.provider === 'gpt') return false;
  if (forgeTranscriptData && typeof forgeTranscriptData.desktop_readonly === 'boolean') {
    return forgeTranscriptData.desktop_readonly;
  }
  const sess = (forgeSessionsData?.sessions || []).find(s => s.id === forgeActiveSession.id);
  return !!sess?.desktop_readonly;
}

function forgeSyncDesktopReadonlyUi() {
  const banner = $('#forge-ro-banner');
  const pill = $('#forge-cmd-pill');
  const inp = $('#forge-cmd-inp');
  const isCodexModel = forgeInferProviderFromModel(forgeSelectedModel) === 'gpt';
  const ro = forgeIsActiveDesktopReadonly() && !isCodexModel;
  if (banner) banner.hidden = !ro;
  if (pill) pill.classList.toggle('is-readonly', ro);
  if (inp && !forgeAttachedCtx) {
    const ph = ro
      ? 'Desktop mirror (read-only) — click New Forge thread or pick a Forge/Codex session…'
      : 'Message session… (/ skills · @ plugins & files · ⌘V paste)';
    inp.dataset.placeholder = ph;
    if ('placeholder' in inp) inp.placeholder = ph;
  }
}

function forgeSetWbTab(tab) {
  const next = ['swarm', 'review', 'tasks', 'graph'].includes(tab) ? tab : 'swarm';
  forgeWbTab = next;
  const ws = $('#forge-workspace');
  if (ws && ws.classList.contains('is-rail-collapsed')) {
    ws.classList.remove('is-rail-collapsed');
    $('#forge-atlas-toggle-btn')?.classList.add('is-active');
    $('#forge-atlas-toggle-btn')?.setAttribute('aria-pressed', 'true');
  }
  if (ws) {
    const expGraph = next === 'graph';
    ws.classList.toggle('is-atlas-expanded', expGraph);
    const exp = $('#forge-ast-expand');
    if (exp) exp.textContent = expGraph ? '⤡' : '⤢';
  }

  const panes = {
    review: $('#forge-wb-review'),
    swarm: $('#forge-swarm-col'),
    tasks: $('#forge-wb-tasks'),
    graph: $('#forge-atlas-pane'),
  };
  Object.entries(panes).forEach(([k, el]) => { if (el) el.hidden = k !== next; });
  $$('#forge-wb-tabs .ef-wb-tab').forEach(btn => {
    const on = btn.dataset.wbTab === next;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });

  if (next === 'review') refreshForgeReview();
  else if (next === 'swarm') { renderForgeCubes(); forgeScheduleArcs(); }
  else if (next === 'tasks') renderForgeTasksPane();
  else if (next === 'graph') forgeSetGraphMode(forgeGraphMode);
}

/* ================= SWARM CUBICLES (ZERO-JITTER IN-PLACE PATCHING) ================= */
function forgeVisibleMembers() {
  const list = Array.isArray(forgeStateData?.members) ? forgeStateData.members.slice() : [];
  list.sort((a, b) => forgeStateRank(a) - forgeStateRank(b) || String(a.name || '').localeCompare(String(b.name || '')));
  if (forgeShowKilled) return list;
  const active = list.filter(m => !m.killed && m.state !== 'killed' && m.state !== 'stopped');
  return active.length ? active : list;
}

function forgeResolvePreviewMode(m) {
  const manual = forgeCubePreviewOverride.get(String(m.name || ''));
  if (manual && manual !== 'auto') return manual;
  const k = String(m.preview_kind || '').toLowerCase();
  if (k === 'ui' && (m.preview_image || (m.preview_file && m.preview_file.startsWith('src/ui/')))) return 'ui';
  if (m.preview_diff) return 'diff';
  return 'log';
}

function forgeRenderCubicleViewport(m, mode, curOverride) {
  const name = String(m.name || 'agent');
  const isWorking = String(m.state || '').toLowerCase() === 'working';
  const fileLbl = m.preview_file ? forgeShortPath(m.preview_file) : '';
  const modeSwitcher = `<div class="ef-vp-modes">${['auto', 'diff', 'log', 'ui'].map(md => `<button type="button" class="ef-vp-mbtn${curOverride === md ? ' on' : ''}" data-cube-vp="${esc(name)}" data-vp-mode="${md}">${md}</button>`).join('')}</div>`;
  if (mode === 'ui' && m.preview_image) {
    return `<div class="ef-vp ef-vp-ui">${modeSwitcher}<img class="ef-vp-img" src="${esc(m.preview_image)}" data-img-preview="${esc(m.preview_image)}" data-img-cap="${esc(fileLbl || name)}" alt="${esc(name)}" loading="lazy" style="cursor:zoom-in">${fileLbl ? `<span class="ef-vp-tag">${esc(fileLbl)}</span>` : ''}</div>`;
  }
  if ((mode === 'diff' || mode === 'ui') && m.preview_diff) {
    return `<div class="ef-vp ef-vp-diff">${modeSwitcher}<div class="ef-vp-hd"><span>${esc(fileLbl || 'diff')}</span><span>${mode === 'ui' ? 'LIVE UI' : 'unified'}</span></div><div class="ef-diff-box">${forgeFormatDiffHtml(m.preview_diff, 10)}</div></div>`;
  }
  const logs = Array.isArray(m.preview_log) ? m.preview_log.slice(-5) : [];
  if (logs.length) {
    return `<div class="ef-vp ef-vp-log">${modeSwitcher}<div class="ef-log-lines">${logs.map((l, idx) => `<div class="ef-log-ln${idx === logs.length - 1 ? ' is-latest' : ''}">${esc(l)}${isWorking && idx === logs.length - 1 ? '<span class="ef-cursor">▌</span>' : ''}</div>`).join('')}</div></div>`;
  }
  return `<div class="ef-vp ef-vp-log">${modeSwitcher}<div class="ef-log-ln is-muted">${esc(forgeTrunc(m.focus || m.task || 'Standing by…', 120))}${isWorking ? '<span class="ef-cursor">▌</span>' : ''}</div></div>`;
}

function forgeEnsureCubesDelegation(grid) {
  if (!grid || grid._efDelegated) return;
  grid._efDelegated = true;
  grid.addEventListener('click', async e => {
    const vpBtn = e.target.closest('[data-cube-vp]');
    if (vpBtn && grid.contains(vpBtn)) { e.stopPropagation(); forgeCubePreviewOverride.set(vpBtn.dataset.cubeVp || '', vpBtn.dataset.vpMode || 'auto'); renderForgeCubes(); return; }
    const flyBtn = e.target.closest('[data-atlas-fly]');
    if (flyBtn && grid.contains(flyBtn)) {
      e.stopPropagation();
      const fp = flyBtn.dataset.atlasFly || '';
      if (fp) { forgeSetWbTab('graph'); forgeAstSelectedId = fp; renderForgeAstGraph(); }
      return;
    }
    const steerBtn = e.target.closest('[data-cube-steer]');
    if (steerBtn && grid.contains(steerBtn)) {
      e.stopPropagation();
      const nm = steerBtn.dataset.cubeSteer || '';
      if (nm) forgeAttachContext({ kind: 'steer_worker', title: `Steer @${nm}`, detail: `Send follow-up to @${nm}`, ref_id: nm });
      return;
    }
    const killBtn = e.target.closest('[data-cube-kill]');
    if (killBtn && grid.contains(killBtn)) {
      e.stopPropagation();
      const nm = killBtn.dataset.cubeKill || '';
      if (!nm) return;
      try {
        await forgeApi('/api/forge/worker', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'kill', name: nm }) });
        toast(`Stopped @${nm}`);
        refreshForgeState();
      } catch (err) { toast(err?.message || `Failed to stop @${nm}`, true); }
      return;
    }
    const prev = e.target.closest('[data-img-preview]');
    if (prev && grid.contains(prev)) {
      e.stopPropagation();
      openForgeImageModal(prev.dataset.imgPreview, prev.dataset.imgCap || '');
      return;
    }
    const selBtn = e.target.closest('[data-cube-select]');
    if (selBtn && grid.contains(selBtn)) {
      const nm = selBtn.dataset.cubeSelect || '';
      forgeSelectedAgent = forgeSelectedAgent === nm ? '' : nm;
      renderForgeCubes(); renderForgeXray(); forgeScheduleArcs();
    }
  });
}

function forgeRoleIconSvg(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'research') {
    return `<span class="ef-role-ic" title="Research subagent"><svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/></svg></span>`;
  }
  if (r === 'browser') {
    return `<span class="ef-role-ic" title="Browser subagent"><svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg></span>`;
  }
  if (r === 'coordinator' || r === 'lead') {
    return '';
  }
  if (r && r !== 'worker' && r !== 'codex-worker') {
    return `<span class="ef-role-ic" title="${esc(role)}"><svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg></span>`;
  }
  return '';
}

function forgeMemberBrandSvg(m, size = 13) {
  const prov = String(m?.provider || 'agy').toLowerCase();
  if (prov === 'gpt') return forgeBrandLogoSvg('openai', size);
  const fam = forgeInferFamilyFromModel(m?.model || 'gemini-4-neon');
  return forgeBrandLogoSvg(fam, size);
}

function forgeBuildCubeInner(m, st, prov, isCoord, activeMode, curOverride, taskLine, files, age) {
  const name = String(m.name || 'agent');
  const displayName = isCoord ? 'Lead Session' : (name.includes(' ') ? name : '@' + name);
  const showWt = m.workspace_mode && m.workspace_mode !== 'inherit' && m.workspace_mode !== 'workspace-write';
  const wtIcon = showWt
    ? `<span class="ef-wt-ic" title="Worktree: ${esc(m.workspace_mode)}"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg></span>`
    : '';
  return `
    <div class="ef-cube-top">
      <button type="button" class="ef-cube-id-btn" data-cube-select="${esc(name)}" title="Inspect ${esc(displayName)}">
        <span class="ef-dot st-${esc(st)} prov-${esc(prov)}"></span>
        <span class="ef-cube-brand" title="${esc(m.model || (prov === 'gpt' ? 'Codex' : 'Antigravity'))}">${forgeMemberBrandSvg(m, 12)}</span>
        <span class="ef-cube-name">${esc(displayName)}</span>
        ${forgeRoleIconSvg(m.role)}
        ${wtIcon}
      </button>
      <div class="ef-cube-right">
        ${m.can_control ? `<button type="button" class="ef-mini-ctl" data-cube-steer="${esc(name)}" title="Steer">↪</button>${st === 'working' ? `<button type="button" class="ef-mini-ctl is-danger" data-cube-kill="${esc(name)}" title="Stop">■</button>` : ''}` : ''}
        <span class="ef-cube-state">${esc(st)}</span>
      </div>
    </div>
    <div class="ef-cube-task" title="${esc(taskLine)}">${esc(forgeTrunc(taskLine, 110))}</div>
    ${forgeRenderCubicleViewport(m, activeMode, curOverride)}
    <div class="ef-cube-foot">
      <div class="ef-cube-files">
        ${files.length
          ? files.map(fp => `<button type="button" class="ef-file-chip" data-atlas-fly="${esc(fp)}" title="Inspect ${esc(fp)} in AST Graph">${esc(forgeShortPath(fp))}</button>`).join('')
          : `<span class="ef-cube-focus">${esc(m.last_tool || m.model || 'Ready')}</span>`}
      </div>
      ${age ? `<span class="ef-cube-age">${esc(age)}</span>` : ''}
    </div>`;
}

function renderForgeCubes() {
  const grid = $('#forge-cubes-grid');
  if (!grid || !forgeStateData) return;
  forgeEnsureCubesDelegation(grid);
  const visible = forgeVisibleMembers();
  if (!visible.length) {
    if (forgeLastRosterSig !== '__empty__') {
      forgeLastRosterSig = '__empty__';
      grid.innerHTML = `<div class="ef-empty">No worker cubicles active. Click <b>+ Worker</b> to spin up a parallel worker.</div>`;
      forgeScheduleArcs();
    }
    return;
  }
  const rosterSig = visible.map(m => String(m.name || '')).join('|');
  const existingMap = new Map();
  grid.querySelectorAll(':scope > .ef-cube[data-agent-name]').forEach(el => existingMap.set(el.dataset.agentName || '', el));
  const needReorder = rosterSig !== forgeLastRosterSig || existingMap.size !== visible.length;
  if (needReorder) { forgeLastRosterSig = rosterSig; grid.querySelector('.ef-empty')?.remove(); }

  let anyLayoutChanged = needReorder;
  visible.forEach((m, idx) => {
    const name = String(m.name || 'agent');
    const st = String(m.state || (m.killed ? 'killed' : 'waiting')).toLowerCase();
    const prov = String(m.provider || 'agy').toLowerCase() === 'gpt' ? 'gpt' : 'agy';
    const isSel = forgeSelectedAgent === name;
    const isCoord = name === 'coordinator' || m.role === 'coordinator';
    const activeMode = forgeResolvePreviewMode(m);
    const curOverride = forgeCubePreviewOverride.get(name) || 'auto';
    const taskLine = m.focus || m.task || (isCoord ? 'Primary workspace session' : 'Standing by');
    const age = forgeRelTime(m.last_activity);
    const files = Array.isArray(m.touched_files) ? m.touched_files.slice(0, 3) : [];
    const cls = `ef-cube st-${st} prov-${prov}${isSel ? ' is-selected' : ''}${isCoord ? ' is-coord' : ''}`;
    const contentSig = [cls, activeMode, curOverride, taskLine, m.preview_file || '', m.preview_diff || '', m.preview_image || '', (m.preview_log || []).slice(-5).join('\n'), files.join(','), m.last_tool || '', m.can_control ? '1' : '0'].join('\x1f');

    let card = existingMap.get(name);
    if (!card) {
      card = document.createElement('article');
      card.dataset.agentName = name;
      card.className = cls;
      card.dataset.cubeSig = contentSig;
      card.innerHTML = forgeBuildCubeInner(m, st, prov, isCoord, activeMode, curOverride, taskLine, files, age);
      anyLayoutChanged = true;
    } else {
      if (card.className !== cls) card.className = cls;
      if (card.dataset.cubeSig !== contentSig) {
        card.dataset.cubeSig = contentSig;
        card.innerHTML = forgeBuildCubeInner(m, st, prov, isCoord, activeMode, curOverride, taskLine, files, age);
        anyLayoutChanged = true;
      } else {
        const ageEl = card.querySelector('.ef-cube-age');
        if (ageEl && ageEl.textContent !== age) ageEl.textContent = age;
      }
    }
    if (needReorder) {
      const refNode = grid.children[idx] || null;
      if (card !== refNode) grid.insertBefore(card, refNode);
    }
  });
  if (needReorder) {
    const keepSet = new Set(visible.map(m => String(m.name || 'agent')));
    Array.from(grid.querySelectorAll(':scope > .ef-cube[data-agent-name]')).forEach(el => { if (!keepSet.has(el.dataset.agentName || '')) el.remove(); });
  }
  if (anyLayoutChanged) forgeScheduleArcs();
}

function forgeScheduleArcs() {
  if (forgeArcsRaf) cancelAnimationFrame(forgeArcsRaf);
  forgeArcsRaf = requestAnimationFrame(() => { forgeArcsRaf = 0; renderForgeArcsSvg(); });
}

function renderForgeArcsSvg() {
  const svg = $('#forge-arcs-svg');
  const stage = $('#forge-cubes-stage');
  const grid = $('#forge-cubes-grid');
  const col = $('#forge-swarm-col');
  if (!svg || !stage || !grid || !forgeStateData || !col || col.hidden) return;
  const sRect = stage.getBoundingClientRect();
  if (sRect.width < 20 || sRect.height < 20) { svg.innerHTML = ''; return; }
  svg.setAttribute('viewBox', `0 0 ${Math.round(sRect.width)} ${Math.round(sRect.height)}`);
  const boxes = new Map();
  grid.querySelectorAll('.ef-cube[data-agent-name]').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) boxes.set(el.dataset.agentName, { cx: r.left - sRect.left + r.width / 2, cy: r.top - sRect.top + r.height / 2, w: r.width, h: r.height });
  });
  const arcs = Array.isArray(forgeStateData.arcs) ? forgeStateData.arcs : [];
  const seenPairs = new Map();
  for (let i = arcs.length - 1; i >= 0; i--) {
    const a = arcs[i];
    if (!a || !a.from || !a.to || a.from === a.to || !boxes.has(a.from) || !boxes.has(a.to)) continue;
    const key = `${a.from}->${a.to}`;
    if (!seenPairs.has(key)) seenPairs.set(key, a);
    if (seenPairs.size >= 8) break;
  }
  if (!seenPairs.size) { svg.innerHTML = ''; return; }
  const activeFocus = forgeHoverAgent || forgeSelectedAgent;
  const paths = [];
  let idx = 0;
  for (const arc of seenPairs.values()) {
    const p1 = boxes.get(arc.from);
    const p2 = boxes.get(arc.to);
    const dx = p2.cx - p1.cx; const dy = p2.cy - p1.cy; const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist; const uy = dy / dist;
    const x1 = p1.cx + ux * Math.min(34, p1.w * 0.22); const y1 = p1.cy + uy * Math.min(24, p1.h * 0.22);
    const x2 = p2.cx - ux * Math.min(34, p2.w * 0.22); const y2 = p2.cy - uy * Math.min(24, p2.h * 0.22);
    const bend = Math.min(40, Math.max(14, dist * 0.14)) * (idx % 2 === 0 ? -1 : 1);
    const cx = (x1 + x2) / 2 - uy * bend; const cy = (y1 + y2) / 2 + ux * bend;
    const isHot = !!activeFocus && (arc.from === activeFocus || arc.to === activeFocus);
    const isDim = !!activeFocus && !isHot;
    paths.push(`<path class="ef-arc-path${isHot ? ' is-hot' : (isDim ? ' is-dim' : '')}" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" /><circle class="ef-arc-node${isHot ? ' is-hot' : ''}" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="${isHot ? 3 : 2.2}" />`);
    idx++;
  }
  svg.innerHTML = paths.join('');
}

function renderForgeXray() {
  const el = $('#forge-xray');
  if (!el) return;
  const m = forgeSelectedAgent && forgeStateData ? (forgeStateData.members || []).find(x => x.name === forgeSelectedAgent) : null;
  if (!m) { el.hidden = true; return; }
  const posts = Array.isArray(m.recent_posts) ? m.recent_posts.slice(-6).reverse() : [];
  const prov = String(m.provider || 'agy').toLowerCase() === 'gpt' ? 'gpt' : 'agy';
  el.hidden = false;
  el.innerHTML = `
    <div class="ef-xray-hd">
      <div class="ef-xray-title"><span class="ef-dot st-${esc(m.state || 'waiting')} prov-${esc(prov)}"></span><span class="ef-cube-brand">${forgeMemberBrandSvg(m, 13)}</span><span class="ef-xray-name">${esc(m.name.includes(' ') ? m.name : '@' + m.name)}</span>${forgeRoleIconSvg(m.role)}</div>
      <div class="ef-xray-acts"><button type="button" class="ef-act-btn is-primary" id="forge-xray-ask">${m.can_control ? '↪ Steer' : '→ Attach'}</button><button type="button" class="ef-icon-btn xs" id="forge-xray-close">✕</button></div>
    </div>
    <div class="ef-xray-kv"><span class="ef-xray-k">Focus</span><span class="ef-xray-v">${esc(m.focus || 'Idle')}</span></div>
    <div class="ef-xray-posts">${posts.length ? posts.map(p => `<div class="ef-xray-post"><div class="ef-xray-post-hd">#${esc(p.seq)} · ${esc(forgeRelTime(p.time))}</div><div>${esc(forgeTrunc(p.text, 280))}</div></div>`).join('') : `<div class="ef-empty-inline">No posts yet.</div>`}</div>`;
  $('#forge-xray-close')?.addEventListener('click', () => { forgeSelectedAgent = ''; renderForgeCubes(); renderForgeXray(); forgeScheduleArcs(); });
  $('#forge-xray-ask')?.addEventListener('click', () => forgeAttachContext({ kind: m.can_control ? 'steer_worker' : 'agent', title: m.can_control ? `Steer @${m.name}` : `@${m.name}`, detail: m.focus || m.task || '', ref_id: m.name }));
}

function renderForgeSignals() {
  const listEl = $('#forge-signals-list');
  const cntEl = $('#forge-signals-cnt');
  const wrap = $('#forge-signals-wrap');
  if (!listEl || !forgeStateData) return;
  const arcs = Array.isArray(forgeStateData.arcs) ? forgeStateData.arcs : [];
  if (cntEl) cntEl.textContent = String(arcs.length);
  const recent = arcs.slice(-6).reverse();
  if (wrap) wrap.hidden = !recent.length;
  listEl.innerHTML = recent.map(a => `<div class="ef-sig-row"><span class="ef-sig-hop">${esc(a.from)}<span class="ef-sig-arrow">→</span>${esc(a.to)}</span><span class="ef-sig-txt">${esc(forgeTrunc(a.text || '', 92))}</span><span class="ef-sig-seq">#${esc(a.seq || '')}</span></div>`).join('');
}

function renderForgeTriage() {
  const drawer = $('#forge-triage');
  const listEl = $('#forge-triage-list');
  if (drawer) drawer.hidden = !forgeTriageOpen;
  if (!listEl || !forgeStateData) return;
  const items = Array.isArray(forgeStateData.feedback) ? forgeStateData.feedback : [];
  const counts = forgeStateData.feedback_counts || { open: 0, dispatched: 0, resolved: 0 };
  if ($('#forge-triage-open-cnt')) $('#forge-triage-open-cnt').textContent = String(counts.open || 0);
  if ($('#forge-tf-open')) $('#forge-tf-open').textContent = String(counts.open || 0);
  if ($('#forge-tf-dispatched')) $('#forge-tf-dispatched').textContent = String(counts.dispatched || 0);
  if ($('#forge-tf-resolved')) $('#forge-tf-resolved').textContent = String(counts.resolved || 0);
  if (!forgeTriageOpen) return;
  $$('#forge-triage-tabs .ef-triage-tab').forEach(btn => {
    const on = btn.dataset.triageFilter === forgeTriageFilter;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });
  const filtered = items.filter(i => (i.status || 'open') === forgeTriageFilter);
  if (!filtered.length) { listEl.innerHTML = `<div class="ef-empty-inline">${forgeTriageFilter === 'open' ? 'Inbox zero.' : 'No items.'}</div>`; return; }
  listEl.innerHTML = filtered.map(item => {
    const isFlag = item.source === 'jp_flag';
    const isResolved = item.status === 'resolved';
    return `<article class="ef-triage-item"><div class="ef-triage-top"><span class="ef-src-tag ${isFlag ? 'is-flag' : 'is-feedback'}">${isFlag ? 'Dict Flag' : 'Feedback'}</span><span class="ef-triage-who">${esc(item.reporter || 'User')}</span><span class="ef-triage-age">${esc(forgeRelTime(item.ts_ms || item.created_at))}</span></div><div class="ef-triage-body">${esc(forgeTrunc(item.text || item.sentence || '', 200))}</div><div class="ef-triage-acts"><button type="button" class="ef-act-btn is-primary" data-forge-dispatch="${esc(item.id)}">→ Attach</button><button type="button" class="ef-act-btn is-ok" data-forge-resolve="${esc(item.id)}" data-next-status="${isResolved ? 'open' : 'resolved'}">${isResolved ? '↺ Reopen' : '✓ Resolve'}</button></div></article>`;
  }).join('');
  listEl.querySelectorAll('[data-forge-dispatch]').forEach(btn => {
    btn.onclick = () => {
      const item = items.find(x => x.id === btn.dataset.forgeDispatch);
      if (item) forgeAttachContext({ kind: item.source || 'feedback', title: item.word || forgeTrunc(item.text || 'Feedback', 36), detail: [item.sentence, item.text].filter(Boolean).join(' | '), ref_id: item.id });
    };
  });
  listEl.querySelectorAll('[data-forge-resolve]').forEach(btn => {
    btn.onclick = async () => {
      await forgeApi('/api/forge/triage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: btn.dataset.forgeResolve, status: btn.dataset.nextStatus || 'resolved' }) });
      refreshForgeState();
    };
  });
}

/* ================= COMPOSER & DISPATCH ================= */
function forgeAutoGrowComposer() {
  const inp = $('#forge-cmd-inp');
  if (!inp) return;
  if (inp.tagName === 'TEXTAREA') {
    inp.style.height = 'auto';
    inp.style.height = Math.min(168, Math.max(24, inp.scrollHeight)) + 'px';
  }
}

function forgeRenderContextChip() {
  const chip = $('#forge-ctx-chip');
  const lbl = $('#forge-ctx-lbl');
  const inp = $('#forge-cmd-inp');
  if (!chip || !lbl) return;
  if (!forgeAttachedCtx) {
    chip.hidden = true;
    lbl.textContent = '';
    if (inp) {
      const ph = 'Message session… (/ skills · @ plugins & files · ⌘V paste)';
      inp.dataset.placeholder = ph;
      if ('placeholder' in inp) inp.placeholder = ph;
    }
    return;
  }
  chip.hidden = false;
  lbl.textContent = forgeAttachedCtx.title || forgeAttachedCtx.kind || 'Context';
  chip.title = forgeAttachedCtx.detail || forgeAttachedCtx.title || '';
  if (inp) {
    const ph = `Instructions for ${forgeAttachedCtx.title || 'attached item'}…`;
    inp.dataset.placeholder = ph;
    if ('placeholder' in inp) inp.placeholder = ph;
  }
}

function forgeAttachContext(ctx) {
  if (!ctx || typeof ctx !== 'object') return;
  forgeAttachedCtx = { kind: String(ctx.kind || 'context'), title: String(ctx.title || 'Attached'), detail: String(ctx.detail || ''), ref_id: String(ctx.ref_id || '') };
  forgeRenderContextChip();
  const pill = $('#forge-cmd-pill');
  if (pill) { pill.classList.add('is-pulsing'); setTimeout(() => pill.classList.remove('is-pulsing'), 650); }
  $('#forge-cmd-inp')?.focus();
}

async function submitForgePrompt(e) {
  if (e) e.preventDefault();
  if (forgeSending) return;
  forgeCloseAc();
  forgeSetModelMenuOpen(false);
  forgeSetUsagePopOpen(false);

  const inp = $('#forge-cmd-inp');
  const sendBtn = $('#forge-send-btn');
  const rawText = forgeGetComposerText().trim();
  const text = rawText || (forgeAttachedCtx ? `Inspect ${forgeAttachedCtx.title}` : (forgePendingAttachments.length ? 'Inspect the attached files' : ''));
  if (!text) { inp?.focus(); return; }

  const modelId = forgeSelectedModel || 'gemini-4-neon';
  const effort = forgeSelectedEffort || 'medium';
  const provider = forgeInferProviderFromModel(modelId);
  const isCodex = provider === 'gpt';

  forgeSending = true;
  if (sendBtn) sendBtn.disabled = true;
  try {
    if (forgeAttachedCtx && forgeAttachedCtx.kind === 'steer_worker' && forgeAttachedCtx.ref_id) {
      const targetName = forgeAttachedCtx.ref_id;
      await forgeApi('/api/forge/worker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'steer', name: targetName, prompt: text, model: modelId, effort, fast_mode: isCodex ? !!forgeFastMode : undefined }),
      });
      if (inp) forgeSetComposerText('');
      forgeAttachedCtx = null; forgeRenderContextChip();
      toast(`Steered @${targetName} ✓`);
      refreshForgeState();
      return;
    }

    const attachments = forgePendingAttachments.map(a => ({ name: a.name, path: a.path, mime: a.mime }));
    const pendingMedia = forgePendingAttachments
      .filter(a => String(a.mime || '').startsWith('image/'))
      .map(a => a.previewUrl || a.url)
      .filter(Boolean);
    const pendingFiles = forgePendingAttachments
      .filter(a => !String(a.mime || '').startsWith('image/'))
      .map(a => a.name)
      .filter(Boolean);
    const senderAuthor = (typeof state !== 'undefined' && state?.active_account?.id) ? state.active_account.id : 'default';
    const payload = {
      text,
      provider,
      model: modelId,
      effort,
      mode: 'auto',
      fast_mode: isCodex ? !!forgeFastMode : undefined,
      attachments,
      conversation_id: forgeActiveSession.isNew ? '' : (forgeActiveSession.id || ''),
      new_session: !!forgeActiveSession.isNew,
    };
    if (forgeAttachedCtx) payload.context = forgeAttachedCtx;

    forgePendingTurn = { sessionId: forgeActiveSession.id, author: senderAuthor, text, media: pendingMedia, files: pendingFiles, model: modelId, ts: Date.now() };
    if (inp) forgeSetComposerText('');
    forgeAttachedCtx = null;
    forgePendingAttachments = [];
    forgeRenderContextChip();
    renderForgeAttachments();
    renderForgeThread(true);
    forgeSyncLiveTickTimer();

    const res = await forgeApi('/api/forge/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (res && res.desktop_readonly) {
      forgePendingTurn = null;
      if (inp && !forgeGetComposerText().trim()) forgeSetComposerText(rawText);
      toast(res.error || 'Desktop mirror is read-only — click New Forge thread for live follow-ups', true);
      forgeSyncDesktopReadonlyUi();
      renderForgeThread(false);
      return;
    }
    if (res?.worker) {
      forgeActiveSession = { id: res.worker, provider: 'gpt', title: `${res.worker} (${forgeModelHumanLabel(modelId)})`, isNew: false };
      forgePendingTurn = { ...forgePendingTurn, sessionId: res.worker };
      forgeLastTrSig = '';
    } else if (res?.session_id && res.session_id !== forgeActiveSession.id) {
      forgeActiveSession = { id: res.session_id, provider: 'agy', title: forgeTrunc(text, 48), isNew: false };
      forgePendingTurn = { ...forgePendingTurn, sessionId: res.session_id };
      forgeTranscriptData = null;
      forgeLastTrSig = '';
      renderForgeHeaderAndBadges();
      renderForgeThread(true);
    }
    refreshForgeState();
    refreshForgeSessions(false);
    setTimeout(() => refreshForgeTranscript(true), 600);
  } catch (err) {
    forgePendingTurn = null;
    toast(err?.message || 'Failed to send message', true);
    renderForgeThread(false);
  } finally {
    forgeSending = false;
    if (sendBtn) sendBtn.disabled = false;
  }
}

async function submitForgeQuickSpawn(e) {
  if (e) e.preventDefault();
  const inp = $('#forge-spawn-prompt');
  const prompt = (inp?.value || '').trim();
  if (!prompt) { inp?.focus(); return; }
  const goBtn = $('#forge-spawn-go');
  if (goBtn) goBtn.disabled = true;
  try {
    const res = await forgeApi('/api/forge/worker', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'spawn', provider: $('#forge-spawn-provider')?.value || 'auto', worktree: !!$('#forge-spawn-worktree')?.checked, prompt }),
    });
    if (inp) inp.value = '';
    forgeSetSpawnOpen(false);
    toast(`Worker @${res.name} live ✓`);
    refreshForgeState(); refreshForgeSessions(false);
  } catch (err) { toast(err?.message || 'Failed to spawn worker', true); }
  finally { if (goBtn) goBtn.disabled = false; }
}

function forgeSetSpawnOpen(open) {
  forgeSpawnOpen = !!open;
  const bar = $('#forge-spawn-bar');
  if (bar) bar.hidden = !forgeSpawnOpen;
  $('#forge-spawn-toggle-btn')?.setAttribute('aria-expanded', String(forgeSpawnOpen));
  $('#forge-spawn-toggle-btn')?.classList.toggle('is-active', forgeSpawnOpen);
  if (forgeSpawnOpen) $('#forge-spawn-prompt')?.focus();
  forgeScheduleArcs();
}

function renderForgeAll() {
  renderForgeHeaderAndBadges();
  renderForgeCubes();
  renderForgeXray();
  renderForgeSignals();
  renderForgeTriage();
  renderForgeTasksPane();
}

/* ================= WIRE FRONTIER IDE EVENTS ================= */
$('#forge-new-session-btn')?.addEventListener('click', () => forgeStartNewSession());
$('#forge-skills-btn')?.addEventListener('click', () => {
  forgeSkillsOpen = !forgeSkillsOpen;
  const dr = $('#forge-skills-drawer');
  if (dr) dr.hidden = !forgeSkillsOpen;
  $('#forge-skills-btn')?.setAttribute('aria-expanded', String(forgeSkillsOpen));
  $('#forge-skills-btn')?.classList.toggle('is-active', forgeSkillsOpen);
  if (forgeSkillsOpen) {
    if (!forgeCatalogData) loadForgeCatalog();
    else renderForgeSkillsDrawer();
    $('#forge-skills-search')?.focus();
  }
});
$('#forge-skills-search')?.addEventListener('input', () => renderForgeSkillsDrawer());
$('#forge-skills-list')?.addEventListener('click', e => {
  const row = e.target.closest('.ef-sk-row[data-insert-tok]');
  if (!row) return;
  forgeInsertAtCursor(row.dataset.insertTok || '');
});
$('#forge-new-folder-btn')?.addEventListener('click', () => {
  forgeCreatingFolder = true;
  forgeRenamingSessionId = '';
  forgeRenamingFolder = '';
  forgeFolderPickerForId = '';
  forgeLastSessSig = '';
  renderForgeSessionsList();
});

$('#forge-session-title')?.addEventListener('dblclick', () => {
  if (forgeActiveSession.isNew || !forgeActiveSession.id) return;
  const sess = (forgeSessionsData?.sessions || []).find(s => s.id === forgeActiveSession.id);
  if (sess?.is_current) return;
  forgeRenamingSessionId = forgeActiveSession.id;
  forgeLastSessSig = '';
  renderForgeSessionsList();
});

$('#forge-sessions-list')?.addEventListener('click', e => {
  const pickFolderOpt = e.target.closest('.ef-fpop-opt[data-for-sess]');
  if (pickFolderOpt) {
    e.stopPropagation();
    forgeMoveSessionToFolder(pickFolderOpt.dataset.forSess, pickFolderOpt.dataset.pickFolder || '');
    return;
  }
  const moveBtn = e.target.closest('[data-move-sess]');
  if (moveBtn) {
    e.stopPropagation();
    const sid = moveBtn.dataset.moveSess;
    forgeFolderPickerForId = forgeFolderPickerForId === sid ? '' : sid;
    forgeLastSessSig = '';
    renderForgeSessionsList();
    return;
  }
  const editBtn = e.target.closest('[data-edit-sess]');
  if (editBtn) {
    e.stopPropagation();
    forgeRenamingSessionId = editBtn.dataset.editSess;
    forgeFolderPickerForId = '';
    forgeLastSessSig = '';
    renderForgeSessionsList();
    return;
  }
  const delBtn = e.target.closest('[data-del-sess]');
  if (delBtn) {
    e.stopPropagation();
    forgeDeleteSession(delBtn.dataset.delSess);
    return;
  }
  const togFolder = e.target.closest('[data-tog-folder]');
  if (togFolder) {
    e.stopPropagation();
    const f = togFolder.dataset.togFolder;
    if (forgeCollapsedFolders.has(f)) forgeCollapsedFolders.delete(f);
    else forgeCollapsedFolders.add(f);
    forgeSaveCollapsedFolders();
    forgeLastSessSig = '';
    renderForgeSessionsList();
    return;
  }
  const editFolder = e.target.closest('[data-edit-folder]');
  if (editFolder) {
    e.stopPropagation();
    forgeRenamingFolder = editFolder.dataset.editFolder;
    forgeLastSessSig = '';
    renderForgeSessionsList();
    return;
  }
  const delFolder = e.target.closest('[data-del-folder]');
  if (delFolder) {
    e.stopPropagation();
    forgeDeleteFolder(delFolder.dataset.delFolder);
    return;
  }
  if (e.target.closest('.ef-sess-rename-inp')) return;
  const row = e.target.closest('.ef-sess-row[data-sess-id]');
  if (!row) return;
  forgeFolderPickerForId = '';
  const title = row.querySelector('.ef-sess-name')?.textContent || row.dataset.sessId;
  forgeSelectSession(row.dataset.sessId, row.dataset.sessProv, title);
});

$('#forge-sessions-list')?.addEventListener('dblclick', e => {
  const row = e.target.closest('.ef-sess-row[data-sess-id]');
  if (!row) return;
  const sid = row.dataset.sessId;
  const sess = (forgeSessionsData?.sessions || []).find(s => s.id === sid);
  if (sess?.is_current) return;
  forgeRenamingSessionId = sid;
  forgeLastSessSig = '';
  renderForgeSessionsList();
});

$('#forge-sessions-list')?.addEventListener('keydown', e => {
  const nfInp = e.target.closest('#forge-new-folder-inp');
  if (nfInp) {
    if (e.key === 'Enter') { e.preventDefault(); forgeCommitCreateFolder(nfInp.value); }
    else if (e.key === 'Escape') { e.preventDefault(); forgeCreatingFolder = false; forgeLastSessSig = ''; renderForgeSessionsList(); }
    return;
  }
  const rsInp = e.target.closest('[data-rename-sess-inp]');
  if (rsInp) {
    if (e.key === 'Enter') { e.preventDefault(); forgeCommitSessionRename(rsInp.dataset.renameSessInp, rsInp.value); }
    else if (e.key === 'Escape') { e.preventDefault(); forgeRenamingSessionId = ''; forgeLastSessSig = ''; renderForgeSessionsList(); }
    return;
  }
  const rfInp = e.target.closest('[data-rename-folder-inp]');
  if (rfInp) {
    if (e.key === 'Enter') { e.preventDefault(); forgeCommitRenameFolder(rfInp.dataset.renameFolderInp, rfInp.value); }
    else if (e.key === 'Escape') { e.preventDefault(); forgeRenamingFolder = ''; forgeLastSessSig = ''; renderForgeSessionsList(); }
  }
});

$('#forge-sessions-list')?.addEventListener('focusout', e => {
  const nfInp = e.target.closest('#forge-new-folder-inp');
  if (nfInp && forgeCreatingFolder) { forgeCommitCreateFolder(nfInp.value); return; }
  const rsInp = e.target.closest('[data-rename-sess-inp]');
  if (rsInp && forgeRenamingSessionId) { forgeCommitSessionRename(rsInp.dataset.renameSessInp, rsInp.value); return; }
  const rfInp = e.target.closest('[data-rename-folder-inp]');
  if (rfInp && forgeRenamingFolder) { forgeCommitRenameFolder(rfInp.dataset.renameFolderInp, rfInp.value); }
});

$('#forge-sessions-list')?.addEventListener('dragstart', e => {
  const wrap = e.target.closest('[data-drag-sess]');
  if (!wrap || wrap.getAttribute('draggable') !== 'true') return;
  e.dataTransfer?.setData('text/sango-sess', wrap.dataset.dragSess || '');
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
});
$('#forge-sessions-list')?.addEventListener('dragover', e => {
  const dropZone = e.target.closest('[data-drop-folder]');
  if (!dropZone) return;
  e.preventDefault();
  dropZone.classList.add('is-drop-over');
});
$('#forge-sessions-list')?.addEventListener('dragleave', e => {
  const dropZone = e.target.closest('[data-drop-folder]');
  if (dropZone && !dropZone.contains(e.relatedTarget)) dropZone.classList.remove('is-drop-over');
});
$('#forge-sessions-list')?.addEventListener('drop', e => {
  const dropZone = e.target.closest('[data-drop-folder]');
  if (!dropZone) return;
  e.preventDefault();
  dropZone.classList.remove('is-drop-over');
  const sid = e.dataTransfer?.getData('text/sango-sess') || '';
  if (sid) forgeMoveSessionToFolder(sid, dropZone.dataset.dropFolder || '');
});
$('#forge-wb-tabs')?.addEventListener('click', e => {
  const btn = e.target.closest('.ef-wb-tab[data-wb-tab]');
  if (btn) forgeSetWbTab(btn.dataset.wbTab);
});
$('#forge-graph-modebar')?.addEventListener('click', e => {
  const btn = e.target.closest('.ef-gmode-btn[data-gmode]');
  if (btn) forgeSetGraphMode(btn.dataset.gmode);
});
$('#forge-ast-search')?.addEventListener('input', e => {
  forgeAstQuery = e.target.value || '';
  renderForgeAstGraph();
});
$('#forge-ast-refresh')?.addEventListener('click', () => loadForgeAstGraph(true));
$('#forge-ast-expand')?.addEventListener('click', () => {
  const ws = $('#forge-workspace');
  if (!ws) return;
  const exp = ws.classList.toggle('is-atlas-expanded');
  ws.classList.remove('is-rail-collapsed');
  $('#forge-ast-expand').textContent = exp ? '⤡' : '⤢';
  if (forgeGraphMode === 'atlas' && typeof renderEngineAtlas === 'function') requestAnimationFrame(() => renderEngineAtlas(false));
});
$('#forge-ast-svg')?.addEventListener('click', e => {
  const node = e.target.closest('.ef-ast-node[data-ast-node]');
  if (!node) {
    if (forgeAstSelectedId) { forgeAstSelectedId = ''; forgeAstCodeOpen = false; renderForgeAstGraph(); }
    return;
  }
  const id = node.dataset.astNode || '';
  forgeAstSelectedId = forgeAstSelectedId === id ? '' : id;
  forgeAstCodeOpen = false;
  renderForgeAstGraph();
});
$('#forge-rev-list')?.addEventListener('click', e => {
  const att = e.target.closest('[data-attach-file]');
  if (att) {
    e.stopPropagation();
    const fp = att.dataset.attachFile || '';
    if (fp) forgeAttachContext({ kind: 'file', title: forgeShortPath(fp), detail: fp, ref_id: fp });
    return;
  }
  const tog = e.target.closest('[data-rev-toggle]');
  if (tog) {
    const fp = tog.dataset.revToggle || '';
    if (forgeExpandedDiffs.has(fp)) forgeExpandedDiffs.delete(fp); else forgeExpandedDiffs.add(fp);
    forgeLastRevSig = '';
    renderForgeReviewPane();
  }
});
$('#forge-rev-refresh')?.addEventListener('click', () => { forgeLastRevSig = ''; refreshForgeReview(); });
$('#forge-thread-stream')?.addEventListener('click', e => {
  const fbtn = e.target.closest('[data-attach-file]');
  if (!fbtn) return;
  const fp = fbtn.dataset.attachFile || '';
  if (fp) forgeAttachContext({ kind: 'file', title: forgeShortPath(fp), detail: fp, ref_id: fp });
});
$('#forge-tasks-list')?.addEventListener('click', e => {
  const fbtn = e.target.closest('[data-attach-file]');
  if (!fbtn) return;
  const fp = fbtn.dataset.attachFile || '';
  if (fp) forgeAttachContext({ kind: 'artifact', title: forgeShortPath(fp), detail: fp, ref_id: fp });
});

/* Model Picker Popover + Usage Popover + File Uploads + Clipboard Paste + Drag/Drop */
$('#forge-model-sel')?.addEventListener('click', e => {
  e.stopPropagation();
  forgeSetModelMenuOpen(!forgeModelMenuOpen);
});
$('#forge-model-pop')?.addEventListener('click', e => {
  const item = e.target.closest('[data-pick-model]');
  if (!item) return;
  e.stopPropagation();
  forgeSelectedModel = item.dataset.pickModel || 'gemini-4-neon';
  forgeUserPickedModel = true;
  renderForgeModelPicker();
  forgeSetModelMenuOpen(false);
});
$('#forge-usage-btn')?.addEventListener('click', e => {
  e.stopPropagation();
  forgeSetUsagePopOpen(!forgeUsagePopOpen);
});
$('#forge-attach-btn')?.addEventListener('click', () => $('#forge-file-inp')?.click());
$('#forge-file-inp')?.addEventListener('change', e => {
  if (e.target.files && e.target.files.length) forgeUploadFiles(e.target.files);
  e.target.value = '';
});
$('#forge-att-strip')?.addEventListener('click', e => {
  const rm = e.target.closest('[data-att-rm]');
  if (rm) {
    const idx = Number(rm.dataset.attRm);
    if (Number.isInteger(idx) && idx >= 0) {
      forgePendingAttachments.splice(idx, 1);
      renderForgeAttachments();
    }
    return;
  }
  const prev = e.target.closest('[data-img-preview]');
  if (prev) openForgeImageModal(prev.dataset.imgPreview, prev.dataset.imgCap || '');
});
$('#forge-ac-pop')?.addEventListener('click', e => {
  const row = e.target.closest('[data-ac-idx]');
  if (row) forgeApplyAcItem(Number(row.dataset.acIdx));
});
$('#forge-effort-slider')?.addEventListener('input', e => {
  const curEntry = forgeFindModelEntry(forgeSelectedModel);
  const steps = forgeActiveModelEfforts(curEntry).filter(x => x !== 'persistent');
  const idx = Math.max(0, Math.min(steps.length - 1, Number(e.target.value) || 0));
  forgeSelectedEffort = steps[idx] || 'medium';
  forgeLastNonPersistEffort = forgeSelectedEffort;
  forgeSaveEffortPref();
  forgeSyncEffortSliderForModel(curEntry);
});
$('#forge-persist-btn')?.addEventListener('click', e => {
  e.stopPropagation();
  const curEntry = forgeFindModelEntry(forgeSelectedModel);
  const steps = forgeActiveModelEfforts(curEntry).filter(x => x !== 'persistent');
  if (forgeSelectedEffort === 'persistent') {
    forgeSelectedEffort = steps.includes(forgeLastNonPersistEffort)
      ? forgeLastNonPersistEffort
      : (steps.includes('medium') ? 'medium' : (steps[0] || 'medium'));
  } else {
    forgeSelectedEffort = 'persistent';
  }
  forgeSaveEffortPref();
  forgeSyncEffortSliderForModel(curEntry);
});
$('#forge-fast-btn')?.addEventListener('click', e => {
  e.stopPropagation();
  forgeFastMode = !forgeFastMode;
  forgeUserPickedFast = true;
  try { localStorage.setItem('sango_forge_fast', forgeFastMode ? '1' : '0'); } catch (_) {}
  forgeSyncEffortSliderForModel(forgeFindModelEntry(forgeSelectedModel));
});

function openForgeImageModal(src, caption = '') {
  const modal = $('#forge-img-modal');
  const img = $('#forge-img-modal-img');
  const cap = $('#forge-img-modal-cap');
  if (!modal || !img || !src) return;
  img.src = src;
  if (cap) {
    cap.textContent = caption || '';
    cap.hidden = !caption;
  }
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add('is-open'));
}
function closeForgeImageModal() {
  const modal = $('#forge-img-modal');
  if (!modal || modal.hidden) return;
  modal.classList.remove('is-open');
  modal.hidden = true;
  const img = $('#forge-img-modal-img');
  if (img) img.removeAttribute('src');
}
$('#forge-thread-stream')?.addEventListener('click', e => {
  const prev = e.target.closest('[data-img-preview]');
  if (!prev) return;
  e.preventDefault();
  e.stopPropagation();
  openForgeImageModal(prev.dataset.imgPreview, prev.dataset.imgCap || '');
});
$('#forge-img-modal')?.addEventListener('click', e => {
  if (e.target === $('#forge-img-modal') || e.target.closest('#forge-img-modal-x')) closeForgeImageModal();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#forge-img-modal') && !$('#forge-img-modal').hidden) {
    e.preventDefault();
    e.stopPropagation();
    closeForgeImageModal();
  }
}, true);

const forgeComposerEl = $('#forge-cmd-pill');
if (forgeComposerEl) {
  forgeComposerEl.onsubmit = submitForgePrompt;
  forgeComposerEl.addEventListener('dragover', e => { e.preventDefault(); forgeComposerEl.classList.add('is-dragover'); });
  forgeComposerEl.addEventListener('dragleave', () => forgeComposerEl.classList.remove('is-dragover'));
  forgeComposerEl.addEventListener('drop', e => {
    e.preventDefault();
    forgeComposerEl.classList.remove('is-dragover');
    if (e.dataTransfer?.files?.length) forgeUploadFiles(e.dataTransfer.files);
  });
}

const forgeCmdInp = $('#forge-cmd-inp');
if (forgeCmdInp) {
  forgeCmdInp.addEventListener('input', () => {
    forgeNormalizeComposerEmpty();
    forgeAutoGrowComposer();
    if (!forgeTryAutoUpgradeTypedPlugin()) {
      forgeUpdateAcFromComposer();
    }
  });
  forgeCmdInp.addEventListener('paste', e => {
    const items = e.clipboardData?.items;
    if (items) {
      const files = [];
      for (const it of items) {
        if (it.kind === 'file') {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        forgeUploadFiles(files);
        return;
      }
    }
    if (forgeCmdInp.tagName !== 'TEXTAREA') {
      e.preventDefault();
      const plain = e.clipboardData?.getData('text/plain') || '';
      if (plain) {
        // Insert plain text and auto-convert any plugin mentions to logos!
        const re = /@\[plugin:([a-zA-Z0-9_-]+)\]|(?<=^|\s)@([a-zA-Z0-9_-]+)(?=$|\s)/g;
        let sel = window.getSelection();
        let range = (sel && sel.rangeCount && forgeCmdInp.contains(sel.anchorNode)) ? sel.getRangeAt(0) : null;
        if (range) range.deleteContents();
        else {
          range = document.createRange();
          range.selectNodeContents(forgeCmdInp);
          range.collapse(false);
        }
        const frag = document.createDocumentFragment();
        let last = 0;
        let lastNode = null;
        let m;
        while ((m = re.exec(plain)) !== null) {
          const pid = m[1] || (forgeIsKnownPluginId(m[2]) ? m[2] : '');
          if (!pid) continue;
          if (m.index > last) {
            lastNode = document.createTextNode(plain.slice(last, m.index));
            frag.appendChild(lastNode);
          }
          lastNode = forgeMakeInlinePluginSpan(pid);
          frag.appendChild(lastNode);
          last = re.lastIndex;
        }
        if (last < plain.length) {
          lastNode = document.createTextNode(plain.slice(last));
          frag.appendChild(lastNode);
        }
        range.insertNode(frag);
        if (lastNode) forgePlaceCaretAfter(lastNode);
        forgeNormalizeComposerEmpty();
        forgeAutoGrowComposer();
      }
    }
  });
  forgeCmdInp.addEventListener('keydown', e => {
    if (forgeAcState.open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); forgeAcState.activeIdx = (forgeAcState.activeIdx + 1) % forgeAcState.items.length; renderForgeAcPop(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); forgeAcState.activeIdx = (forgeAcState.activeIdx - 1 + forgeAcState.items.length) % forgeAcState.items.length; renderForgeAcPop(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); forgeApplyAcItem(forgeAcState.activeIdx); return; }
      if (e.key === 'Escape') { e.preventDefault(); forgeCloseAc(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitForgePrompt(e);
      return;
    }
    if (e.key === 'Enter' && e.shiftKey && forgeCmdInp.tagName !== 'TEXTAREA') {
      e.preventDefault();
      const sel = window.getSelection();
      if (sel && sel.rangeCount && forgeCmdInp.contains(sel.anchorNode)) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        const br = document.createElement('br');
        r.insertNode(br);
        forgePlaceCaretAfter(br);
      }
    }
  });
}

document.addEventListener('click', e => {
  if (forgeModelMenuOpen && !e.target.closest('#forge-model-pop') && !e.target.closest('#forge-model-sel')) forgeSetModelMenuOpen(false);
  if (forgeUsagePopOpen && !e.target.closest('#forge-usage-pop') && !e.target.closest('#forge-usage-btn')) forgeSetUsagePopOpen(false);
  if (forgeAcState.open && !e.target.closest('#forge-ac-pop') && !e.target.closest('#forge-cmd-inp')) forgeCloseAc();
  if (forgeFolderPickerForId && !e.target.closest('.ef-sess-fpop') && !e.target.closest('[data-move-sess]')) {
    forgeFolderPickerForId = '';
    forgeLastSessSig = '';
    renderForgeSessionsList();
  }
});

$('#forge-ctx-clr')?.addEventListener('click', () => { forgeAttachedCtx = null; forgeRenderContextChip(); $('#forge-cmd-inp')?.focus(); });
$('#forge-refresh-btn')?.addEventListener('click', () => {
  forgeLastTrSig = ''; forgeLastRevSig = ''; forgeLastSessSig = '';
  refreshForgeState(); refreshForgeSessions(false); refreshForgeTranscript(false); refreshForgeReview(); loadForgeUsage(true);
});
function forgeToggleRightWorkbench(forceCollapse = null) {
  const ws = $('#forge-workspace');
  if (!ws) return;
  const collapsed = typeof forceCollapse === 'boolean'
    ? forceCollapse
    : !ws.classList.contains('is-rail-collapsed');
  ws.classList.toggle('is-rail-collapsed', collapsed);
  ws.classList.remove('is-atlas-expanded');
  if (!collapsed) {
    const curW = parseInt(ws.style.getPropertyValue('--ef-atlas-w'), 10);
    if (Number.isFinite(curW) && curW < 260) ws.style.removeProperty('--ef-atlas-w');
  }
  $('#forge-atlas-toggle-btn')?.classList.toggle('is-active', !collapsed);
  $('#forge-atlas-toggle-btn')?.setAttribute('aria-pressed', String(!collapsed));
  if (typeof syncAppFaultLineState === 'function') {
    syncAppFaultLineState('forge-atlas-v3', { locked: collapsed ? 'end' : null }, true);
  }
  if (!collapsed && forgeWbTab === 'swarm') renderForgeCubes();
  forgeScheduleArcs();
}
$('#forge-atlas-toggle-btn')?.addEventListener('click', () => forgeToggleRightWorkbench(null));
$('#forge-ro-new')?.addEventListener('click', () => {
  forgeStartNewSession();
  forgeSyncDesktopReadonlyUi();
});
$('#engine-atlas-expand')?.addEventListener('click', () => {
  const ws = $('#forge-workspace');
  if (!ws) return;
  const exp = ws.classList.toggle('is-atlas-expanded');
  ws.classList.remove('is-rail-collapsed');
  $('#engine-atlas-expand').textContent = exp ? '⤡' : '⤢';
  if (typeof renderEngineAtlas === 'function') requestAnimationFrame(() => renderEngineAtlas(false));
});
$('#forge-show-killed-btn')?.addEventListener('click', () => { forgeShowKilled = !forgeShowKilled; renderForgeHeaderAndBadges(); renderForgeCubes(); });
$('#forge-triage-toggle-btn')?.addEventListener('click', () => { forgeTriageOpen = !forgeTriageOpen; renderForgeHeaderAndBadges(); renderForgeTriage(); forgeScheduleArcs(); });
$('#forge-spawn-toggle-btn')?.addEventListener('click', () => forgeSetSpawnOpen(!forgeSpawnOpen));
$('#forge-spawn-close')?.addEventListener('click', () => forgeSetSpawnOpen(false));
$('#forge-spawn-cancel')?.addEventListener('click', () => forgeSetSpawnOpen(false));
if ($('#forge-spawn-bar')) {
  $('#forge-spawn-bar').onsubmit = submitForgeQuickSpawn;
  $('#forge-spawn-bar').addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); forgeSetSpawnOpen(false); } });
}
$$('#forge-triage-tabs .ef-triage-tab').forEach(btn => {
  btn.onclick = () => { forgeTriageFilter = btn.dataset.triageFilter || 'open'; renderForgeTriage(); };
});

window.addEventListener('resize', () => {
  if (isForgeViewVisible() && typeof engineIdeView !== 'undefined' && engineIdeView === 'forge') forgeScheduleArcs();
});

// Initialize default model trigger immediately on load
renderForgeModelPicker();

if (typeof window !== 'undefined') {
  window.forgeAttachContext = forgeAttachContext;
  window.syncEngineForgeLifecycle = syncEngineForgeLifecycle;
  window.forgeSetWbTab = forgeSetWbTab;
  window.forgeSetGraphMode = forgeSetGraphMode;
}
