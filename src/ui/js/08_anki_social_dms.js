/* ================= PHASE 2: INSTANT ANKI CONNECT INTEGRATION ================= */
const SANGO_ANKI_MODEL = 'Sango Mining';
const SANGO_ANKI_TEMPLATE_NAME = 'Sango Immersion Card';
const SANGO_ANKI_TEMPLATE_VER = 4;
const SANGO_ANKI_FIELDS = ['Word', 'Reading', 'Pitch', 'Sentence', 'SentenceTranslation', 'Definitions', 'Picture', 'SentenceAudio', 'Source', 'Notes'];
const SANGO_LOGO_SVG_URI = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64' fill='none'%3E%3Cdefs%3E%3ClinearGradient id='g' gradientUnits='userSpaceOnUse' x1='16' y1='8' x2='48' y2='58'%3E%3Cstop offset='0%25' stop-color='%23FF9A4D'/%3E%3Cstop offset='38%25' stop-color='%23FF5B5B'/%3E%3Cstop offset='76%25' stop-color='%23F42B5E'/%3E%3Cstop offset='100%25' stop-color='%23C81854'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M11 49.5 C21 57.5 43 57.5 53 49.5' stroke='url(%23g)' stroke-width='4.5' stroke-linecap='round'/%3E%3Cpath d='M32 54 C32 45 31.5 39 26.5 32.5 C21.5 26 20 20 23.5 11.5' stroke='url(%23g)' stroke-width='4.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M24 27.5 C19.5 24 16 21.5 13 19.5' stroke='url(%23g)' stroke-width='4.3' stroke-linecap='round'/%3E%3Cpath d='M27.5 33.5 C30 27 31.5 22 30.5 16' stroke='url(%23g)' stroke-width='4.3' stroke-linecap='round'/%3E%3Cpath d='M32 51 C33.5 42 36.5 36.5 41.5 31.5 C46 27 49 23.5 49.5 18.5' stroke='url(%23g)' stroke-width='4.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M39 33 C39 25 38.5 19.5 39.5 12' stroke='url(%23g)' stroke-width='4.4' stroke-linecap='round'/%3E%3Cpath d='M23.5 53 C23 45 20.5 39 15.5 35.5' stroke='url(%23g)' stroke-width='4.3' stroke-linecap='round'/%3E%3Cpath d='M40.5 53 C41 45.5 43.5 40 48.5 36.5' stroke='url(%23g)' stroke-width='4.3' stroke-linecap='round'/%3E%3C/svg%3E")`;
const SANGO_ANKI_CSS = `
*{box-sizing:border-box}
html{min-height:100%;margin:0!important;padding:0!important;background:#110B1A}
html:has(.card:not(.nightMode):not(.night_mode)){background:#FAF3EE}
body,.card{
  min-height:100vh!important;margin:0!important;
}
.card{
  font-family:"Hiragino Sans","Zen Kaku Gothic New","Noto Sans JP","Yu Gothic UI",system-ui,-apple-system,sans-serif;
  font-size:18px;line-height:1.6;text-align:center;
  padding:20px 16px 24px;
  color:#F7F0FA;
  background:#110B1A;
  -webkit-font-smoothing:antialiased;
  position:relative;
}
/* Seamless Viewport-Locked Sunset Fade Background (zero bottom wrinkle/seam!) */
.card::before{
  content:"";position:fixed;inset:0;pointer-events:none;z-index:0;
  background-color:#110B1A;
  background-image:
    radial-gradient(85% 58% at 14% 6%, rgba(255,154,77,.22) 0%, transparent 62%),
    radial-gradient(82% 55% at 88% 12%, rgba(244,43,94,.24) 0%, transparent 60%),
    radial-gradient(90% 62% at 50% 96%, rgba(180,157,224,.22) 0%, transparent 65%),
    linear-gradient(165deg,#191026 0%,#120B1C 52%,#0D0815 100%);
  background-repeat:no-repeat;
  background-size:100% 100%;
}
/* Iconic Sango Coral Crest Background Watermark */
.card::after{
  content:"";position:fixed;inset:0;pointer-events:none;z-index:0;
  background-image:${SANGO_LOGO_SVG_URI};
  background-repeat:no-repeat;
  background-position:center 72%;
  background-size:min(420px,74vw);
  opacity:.10;
  filter:saturate(1.15);
}
.sg-wrap{
  position:relative;z-index:1;
  max-width:680px;width:100%;min-height:calc(100vh - 44px);
  margin:0 auto;text-align:left;
  display:flex;flex-direction:column;
}

/* BOX 1: Unified Flush Liquid Glass Hero (Image + 0px Flush Audio Bar + Pitch-Above-Word + Sentence) */
.sg-hero{
  flex:0 0 auto;border-radius:20px;overflow:hidden;
  background:linear-gradient(165deg,rgba(36,24,52,.78) 0%,rgba(20,14,32,.84) 100%);
  border:1px solid rgba(255,255,255,.16);
  backdrop-filter:blur(22px) saturate(165%);-webkit-backdrop-filter:blur(22px) saturate(165%);
  box-shadow:0 22px 54px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.18);
}
.sg-pic{
  width:100%;margin:0;padding:0;line-height:0;background:#09070F;
  position:relative;overflow:hidden;
}
.sg-pic img{
  display:block;width:100%!important;max-width:100%!important;
  height:auto;max-height:400px;object-fit:cover;
  margin:0!important;padding:0!important;border-radius:0!important;border:0!important;
}

/* Full-Width Flush Sunset-Coral Audio Play Strip directly beneath the Image (0px gap!) */
.sg-aud{
  width:100%;margin:0;padding:0;line-height:0;
  background:linear-gradient(90deg,rgba(255,154,77,.18) 0%,rgba(244,43,94,.20) 50%,rgba(180,157,224,.16) 100%);
  border-top:1px solid rgba(255,255,255,.12);
  border-bottom:1px solid rgba(255,255,255,.10);
  transition:background .16s ease;
}
.sg-aud:hover{background:linear-gradient(90deg,rgba(255,154,77,.28) 0%,rgba(244,43,94,.30) 50%,rgba(180,157,224,.24) 100%)}
.sg-aud .replay-button,.sg-aud a.replay-button{
  display:flex!important;align-items:center!important;justify-content:center!important;
  width:100%!important;height:44px!important;margin:0!important;padding:0!important;
  text-decoration:none!important;border:0!important;background:transparent!important;
  cursor:pointer;-webkit-tap-highlight-color:transparent;
}
.sg-aud .replay-button svg{width:24px!important;height:24px!important;display:block}
.sg-aud .replay-button svg circle{fill:rgba(244,43,94,.26)!important;stroke:#FF788E!important;stroke-width:2.5!important}
.sg-aud .replay-button svg path{fill:#FFF7F9!important}

/* Target Word (Hiragana + Pitch Graph ABOVE Word!) + Target Sentence grouped inside Box 1 */
.sg-core{padding:20px 26px 22px;text-align:center}
.sg-hero.sg-front .sg-core{padding:32px 26px 34px}
.sg-word-stack{
  position:relative;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;
  gap:0;margin:0 auto;cursor:default;
}
.sg-word-top{
  position:relative;display:inline-flex;align-items:center;justify-content:center;
  margin-bottom:-3px;
}
.sg-read{
  font-size:19px;font-weight:600;color:#DFC9FF;letter-spacing:.04em;line-height:1.08;
}
.sg-pitch{
  position:absolute;left:calc(100% + 8px);top:50%;
  transform:translateY(-50%) translateX(-4px);
  opacity:0;pointer-events:none;white-space:nowrap;
  font-size:11.5px;font-weight:800;color:#FDA4AF;
  padding:1.5px 8px;border-radius:999px;line-height:1.3;
  background:rgba(244,43,94,.16);border:1px solid rgba(255,120,142,.34);
  transition:opacity .16s ease,transform .16s ease;
}
.sg-word-stack:hover .sg-pitch,
.sg-word-stack:focus-within .sg-pitch{
  opacity:1;transform:translateY(-50%) translateX(0);
}
.sg-word{
  font-size:52px;font-weight:800;letter-spacing:.03em;line-height:1.05;color:#FFFFFF;
  text-shadow:0 2px 20px rgba(0,0,0,.35);
}
.pm{display:inline-block;position:relative;padding:0 .5px}
.pm.hi{border-top:2px solid #FF5B79;padding-top:1px}
.pm.drop{border-right:2px solid #FF5B79;padding-right:2px;margin-right:1px}

.sg-sent{
  margin-top:14px;padding-top:14px;
  border-top:1px solid rgba(255,255,255,.10);
  font-size:22px;font-weight:500;line-height:1.72;color:#F3ECF9;
  letter-spacing:.015em;text-align:center;
}
.sg-sent:first-child{margin-top:0;padding-top:0;border-top:0}
.sg-sent ruby rt{font-size:.52em;color:#CBB8E6;font-weight:500}
.sg-hl{color:#FF6B86;font-weight:700;text-shadow:0 0 18px rgba(244,43,94,.30)}

/* BOX 2: Unified Flush Liquid Glass Answer Box (Expands to Fill Remaining Vertical Space!) */
.sg-answer{
  flex:1 1 auto;display:flex;flex-direction:column;position:relative;
  margin-top:12px;border-radius:20px;overflow:hidden;
  background:linear-gradient(165deg,rgba(32,22,48,.72) 0%,rgba(19,13,30,.78) 100%);
  border:1px solid rgba(255,255,255,.14);
  backdrop-filter:blur(22px) saturate(165%);-webkit-backdrop-filter:blur(22px) saturate(165%);
  box-shadow:0 16px 40px rgba(0,0,0,.40),inset 0 1px 0 rgba(255,255,255,.15);
  text-align:left;
}
.sg-answer:empty,.sg-answer:not(:has(*)){display:none}
.sg-answer::after{
  content:"";position:absolute;right:18px;bottom:14px;width:128px;height:128px;pointer-events:none;z-index:0;
  background-image:${SANGO_LOGO_SVG_URI};
  background-repeat:no-repeat;background-position:center;background-size:contain;
  opacity:.09;
}
.sg-trans{
  position:relative;z-index:1;
  padding:15px 24px;
  font-size:17px;font-weight:550;line-height:1.55;color:#FFF7FA;
  background:linear-gradient(90deg,rgba(255,154,77,.14) 0%,rgba(244,43,94,.10) 55%,rgba(244,43,94,.02) 100%);
  border-left:4px solid #FF5B79;
  border-bottom:1px solid rgba(255,255,255,.10);
}
.sg-trans:last-child{border-bottom:0}
.sg-defs{
  position:relative;z-index:1;flex:1 1 auto;
  padding:20px 24px;font-size:16.5px;line-height:1.65;color:#F1EAF8;
}
.sg-def-item{
  position:relative;padding:14px 0;border-top:1px solid rgba(255,255,255,.09);
  color:#F1EAF8;
}
.sg-def-item:first-child{padding-top:0;border-top:0}
.sg-def-item:last-child{padding-bottom:0}
.sg-def-head{
  display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:8px;
}
.sg-def-term{
  display:inline-flex;flex-direction:column;align-items:flex-start;gap:0;
}
.sg-def-r{font-size:13px;font-weight:600;color:#D8C2FA;letter-spacing:.03em;line-height:1.12;margin-bottom:-1px}
.sg-def-w{font-size:22px;font-weight:800;color:#FFFFFF;letter-spacing:.02em;line-height:1.12}
.sg-def-p{
  flex:none;align-self:flex-start;margin-top:2px;
  font-size:11px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;
  color:#FFD6DF;padding:3px 10px;border-radius:999px;
  background:linear-gradient(135deg,rgba(255,154,77,.20),rgba(244,43,94,.22));
  border:1px solid rgba(255,120,142,.34);
}
.sg-def-m{font-size:16.5px;font-weight:500;color:#F3ECF9;line-height:1.64}
.sg-en-hint{margin-top:8px}
.sg-en-hint summary{cursor:pointer;font-size:12.5px;color:#C4B2DC;user-select:none}
.sg-en-hint div{margin-top:4px;font-size:14.5px;color:#EAE1F5}
.sg-notes{
  position:relative;z-index:1;
  padding:13px 24px;
  border-top:1px solid rgba(255,255,255,.09);
  background:rgba(255,154,77,.09);
  font-size:14px;line-height:1.55;color:#FDE68A;
}

/* Subtle Iconic Sango Editorial Footer */
.sg-src{
  flex:0 0 auto;margin-top:12px;text-align:center;
  font-size:11.5px;font-weight:700;color:rgba(225,212,240,.62);
  letter-spacing:.09em;text-transform:uppercase;
}
.sg-src::before{content:"◆ ";color:#FF6B86;font-size:9px;vertical-align:1px}

/* LIGHT MODE (Anki Day Mode — Sango Sunset Fade + Frosted Liquid Glass!) */
.card:not(.nightMode):not(.night_mode){
  color:#1C1917;
  background:#FAF3EE;
}
.card:not(.nightMode):not(.night_mode)::before{
  background-color:#FAF3EE;
  background-image:
    radial-gradient(88% 58% at 12% 4%, rgba(255,154,77,.30) 0%, transparent 62%),
    radial-gradient(85% 55% at 90% 10%, rgba(255,91,91,.22) 0%, transparent 60%),
    radial-gradient(92% 62% at 50% 96%, rgba(180,157,224,.26) 0%, transparent 66%),
    linear-gradient(168deg,#FFF7F0 0%,#FAF0EC 52%,#F4EDF7 100%);
}
.card:not(.nightMode):not(.night_mode)::after{opacity:.13}
.card:not(.nightMode):not(.night_mode) .sg-hero,
.card:not(.nightMode):not(.night_mode) .sg-answer{
  background:linear-gradient(165deg,rgba(255,255,255,.80) 0%,rgba(255,251,248,.70) 100%);
  border-color:rgba(255,255,255,.88);
  box-shadow:
    0 14px 36px rgba(180,68,94,.10),
    0 2px 8px rgba(28,25,23,.05),
    inset 0 1px 0 rgba(255,255,255,.98);
}
.card:not(.nightMode):not(.night_mode) .sg-answer::after{opacity:.11}
.card:not(.nightMode):not(.night_mode) .sg-aud{
  background:linear-gradient(90deg,rgba(255,154,77,.18) 0%,rgba(244,43,94,.14) 50%,rgba(180,157,224,.15) 100%);
  border-color:rgba(225,29,72,.12);
}
.card:not(.nightMode):not(.night_mode) .sg-aud:hover{
  background:linear-gradient(90deg,rgba(255,154,77,.28) 0%,rgba(244,43,94,.22) 50%,rgba(180,157,224,.22) 100%);
}
.card:not(.nightMode):not(.night_mode) .sg-aud .replay-button svg circle{fill:rgba(225,29,72,.14)!important;stroke:#E11D48!important}
.card:not(.nightMode):not(.night_mode) .sg-aud .replay-button svg path{fill:#BE123C!important}
.card:not(.nightMode):not(.night_mode) .sg-word{color:#18131A;text-shadow:none}
.card:not(.nightMode):not(.night_mode) .sg-read,
.card:not(.nightMode):not(.night_mode) .sg-def-r{color:#6D28D9}
.card:not(.nightMode):not(.night_mode) .sg-pitch{
  background:rgba(225,29,72,.10);border-color:rgba(225,29,72,.28);color:#BE123C;
}
.card:not(.nightMode):not(.night_mode) .pm.hi,
.card:not(.nightMode):not(.night_mode) .pm.drop{border-color:#E11D48}
.card:not(.nightMode):not(.night_mode) .sg-sent{color:#1F1A22;border-top-color:rgba(28,25,23,.09)}
.card:not(.nightMode):not(.night_mode) .sg-sent ruby rt{color:#6B6275}
.card:not(.nightMode):not(.night_mode) .sg-hl{color:#E11D48;text-shadow:none}
.card:not(.nightMode):not(.night_mode) .sg-trans{
  color:#18131A;
  background:linear-gradient(90deg,rgba(255,154,77,.16) 0%,rgba(244,43,94,.08) 60%,rgba(255,255,255,.10) 100%);
  border-left-color:#E11D48;border-bottom-color:rgba(28,25,23,.09);
}
.card:not(.nightMode):not(.night_mode) .sg-defs,
.card:not(.nightMode):not(.night_mode) .sg-def-item,
.card:not(.nightMode):not(.night_mode) .sg-def-m{color:#1F1B24}
.card:not(.nightMode):not(.night_mode) .sg-def-item{border-top-color:rgba(28,25,23,.09)}
.card:not(.nightMode):not(.night_mode) .sg-def-w{color:#141018}
.card:not(.nightMode):not(.night_mode) .sg-def-p{
  background:linear-gradient(135deg,rgba(255,154,77,.18),rgba(225,29,72,.12));
  border-color:rgba(225,29,72,.28);color:#9F1239;
}
.card:not(.nightMode):not(.night_mode) .sg-en-hint summary{color:#57534E}
.card:not(.nightMode):not(.night_mode) .sg-en-hint div{color:#292524}
.card:not(.nightMode):not(.night_mode) .sg-notes{
  background:rgba(245,158,11,.10);border-top-color:rgba(28,25,23,.09);color:#92400E;
}
.card:not(.nightMode):not(.night_mode) .sg-src{color:#73657A}

@media (max-width:540px){
  .card{padding:12px 10px 18px}
  .sg-wrap{min-height:calc(100vh - 30px)}
  .sg-core{padding:16px 16px 18px}
  .sg-word{font-size:40px}
  .sg-sent{font-size:19px}
  .sg-trans,.sg-defs{padding-left:16px;padding-right:16px}
}
`;
const SANGO_ANKI_FRONT = `<div class="sg-wrap">
  <div class="sg-hero sg-front">
    <div class="sg-core">
      {{#Word}}<div class="sg-word-stack"><div class="sg-word">{{Word}}</div></div>{{/Word}}
      {{#Sentence}}<div class="sg-sent">{{Sentence}}</div>{{/Sentence}}
    </div>
  </div>
</div>`;
const SANGO_ANKI_BACK = `<div class="sg-wrap">
  <div class="sg-hero">
    {{#Picture}}<div class="sg-pic">{{Picture}}</div>{{/Picture}}
    {{#SentenceAudio}}<div class="sg-aud">{{SentenceAudio}}</div>{{/SentenceAudio}}
    <div class="sg-core">
      {{#Word}}
      <div class="sg-word-stack">
        {{#Reading}}
        <div class="sg-word-top">
          <span class="sg-read">{{Reading}}</span>
          {{#Pitch}}<span class="sg-pitch">[{{Pitch}}]</span>{{/Pitch}}
        </div>
        {{/Reading}}
        <div class="sg-word">{{Word}}</div>
      </div>
      {{/Word}}
      {{#Sentence}}<div class="sg-sent">{{Sentence}}</div>{{/Sentence}}
    </div>
  </div>
  <div class="sg-answer">
    {{#SentenceTranslation}}<div class="sg-trans">{{SentenceTranslation}}</div>{{/SentenceTranslation}}
    {{#Definitions}}<div class="sg-defs">{{Definitions}}</div>{{/Definitions}}
    {{#Notes}}<div class="sg-notes">{{Notes}}</div>{{/Notes}}
  </div>
  {{#Source}}<div class="sg-src">{{Source}}</div>{{/Source}}
</div>
<script>
(function(){
  document.querySelectorAll('.sg-def-item').forEach(function(item){
    var p = item.querySelector('.sg-def-p');
    if (p) p.textContent = (p.textContent || '').replace(/^\\s*\\(|\\)\\s*$/g, '').trim();
    if (!item.querySelector('.sg-def-head')) {
      var w = item.querySelector('.sg-def-w');
      var r = item.querySelector('.sg-def-r');
      if (w || r || p) {
        var head = document.createElement('div');
        head.className = 'sg-def-head';
        var term = document.createElement('div');
        term.className = 'sg-def-term';
        if (r) term.appendChild(r);
        if (w) term.appendChild(w);
        head.appendChild(term);
        if (p) head.appendChild(p);
        var rest = [];
        Array.prototype.slice.call(item.childNodes).forEach(function(n){
          if (n.nodeType === 1 && n.classList.contains('sg-en-hint')) return;
          rest.push(n);
        });
        var body = document.createElement('div');
        body.className = 'sg-def-m';
        rest.forEach(function(n){ body.appendChild(n); });
        body.innerHTML = body.innerHTML.replace(/^\\s+/, '');
        var hint = item.querySelector('.sg-en-hint');
        item.insertBefore(head, item.firstChild);
        if (hint) item.insertBefore(body, hint);
        else item.appendChild(body);
      }
    }
  });
})();
</scr` + `ipt>`;

const ankiLiveState = {
  connected: false,
  version: null,
  decks: [],
  models: [],
  modelFields: {}, // modelName -> [fieldNames]
  viaProxy: false,
};

function getAnkiConfig() {
  const c = state.config?.anki || {};
  return {
    url: c.url || 'http://127.0.0.1:8765',
    deck: c.deck || 'Sango::Mining',
    note_type: c.note_type || SANGO_ANKI_MODEL,
    field_map: c.field_map || {},
    auto_send: c.auto_send !== false,
    stay_in_video: !!c.stay_in_video,
    mono_mode: c.mono_mode || 'auto',
    maturity_days: Math.max(1, Math.min(365, Number(c.maturity_days) || 21)),
    auto_sync_vocab: c.auto_sync_vocab !== false,
    tracked_decks: Array.isArray(c.tracked_decks) ? c.tracked_decks : [],
    card_mode: c.card_mode === 'audio' ? 'audio' : 'reading',
    card_scope: c.card_scope === 'vocab' ? 'vocab' : 'sentence',
    include_translation: !!c.include_translation,
    tags: Array.isArray(c.tags) && c.tags.length ? c.tags : ['sango'],
  };
}

function isLikelyJapaneseAnkiDeck(name, primaryDeck) {
  const n = String(name || '').trim();
  if (!n) return false;
  // By default, ONLY auto-track Sango's configured mining deck (never silently scrape RTK/Kaishi/other decks!)
  if (primaryDeck && (n === primaryDeck || n.startsWith(primaryDeck + '::'))) return true;
  return false;
}

function resolveTrackedAnkiDecks(cfg, allDecks) {
  const decks = Array.isArray(allDecks) ? allDecks : (ankiLiveState.decks || []);
  const explicit = Array.isArray(cfg.tracked_decks) ? cfg.tracked_decks.filter(Boolean) : [];
  const chosen = new Set();
  if (cfg.deck && (!decks.length || decks.includes(cfg.deck))) chosen.add(cfg.deck);
  if (explicit.length) {
    for (const d of explicit) {
      if (!decks.length || decks.includes(d)) chosen.add(d);
    }
  } else {
    for (const d of decks) {
      if (isLikelyJapaneseAnkiDeck(d, cfg.deck)) chosen.add(d);
    }
  }
  // Keep EXACT deck names (do NOT collapse child decks into parent decks, so unchecked subdecks like RTK are NEVER pulled in!)
  return [...chosen];
}

function isBlockedKanjiOrNonJpModel(modelName, deckName) {
  const m = String(modelName || '');
  const d = String(deckName || '');
  if (/rtk|heisig|書き方|kanji\s*writing|japanese\s*kanji|radical|stroke|mandarin|chinese|hsk|bopomofo|laozi/i.test(m)) return true;
  if (/rtk|heisig|kanji\s*writing|mandarin|chinese|hsk|bopomofo|laozi/i.test(d)) return true;
  return false;
}

function extractJpWordFromAnkiFields(fields, customWordField = '', modelName = '', deckName = '') {
  if (!fields || typeof fields !== 'object') return '';
  if (isBlockedKanjiOrNonJpModel(modelName, deckName)) return '';
  const keys = Object.keys(fields);
  const candidates = [];
  if (customWordField && fields[customWordField]) candidates.push(customWordField);
  const patterns = [
    /^word$/i, /^expression$/i, /^vocab(ulary)?$/i, /^target\s*word$/i,
    /^target$/i, /^term$/i, /^front$/i,
  ];
  for (const pat of patterns) {
    for (const k of keys) {
      if (pat.test(k) && !candidates.includes(k)) candidates.push(k);
    }
  }
  // NEVER blindly fall back to keys[0] (avoids scraping Kanji/Keyword/Character decks!)
  if (!candidates.length) return '';

  const jpRe = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF々]/;
  for (const k of candidates) {
    const raw = fields[k]?.value;
    if (!raw || typeof raw !== 'string') continue;
    let s = raw
      .replace(/<rt[^>]*>[\s\S]*?<\/rt>/gi, '')
      .replace(/<rp[^>]*>[\s\S]*?<\/rp>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/\[sound:[^\]]*\]/gi, '')
      .replace(/\[[^\]]*\]/g, '')
      .replace(/\{[^}]*\}/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/[＼・\u3000]/g, '')
      .trim();
    s = s.split(/[\r\n\s,、;；]/)[0].trim();
    if (!s || s.length > 18) continue;
    if (!jpRe.test(s)) continue;
    if (/[。！？]/.test(s) && s.length > 6) continue;
    return s;
  }
  return '';
}

let ankiSrsSyncBusy = false;
let ankiLastSrsSyncTs = 0;
let ankiAudioPatchBusy = false;

// Automatically pushes server-repaired Japanese audio clips into the user's local AnkiConnect
// collection.media (overwriting any previous English-dub MP3) and clears `anki_audio_needs_patch`.
async function patchPendingAnkiCardAudio() {
  if (ankiAudioPatchBusy || !ankiLiveState.connected) return 0;
  if (!mingoCardsLoaded) {
    try { await loadMingoCards(); } catch {}
  }
  const pending = (mingoCards || []).filter(c => c && c.anki_audio_needs_patch && c.anki_note_id && c.audio_url);
  if (!pending.length) return 0;
  ankiAudioPatchBusy = true;
  let patched = 0;
  try {
    const noteIds = pending.map(c => c.anki_note_id).filter(Boolean);
    const noteMap = new Map();
    try {
      const infos = await ankiInvoke('notesInfo', { notes: noteIds });
      if (Array.isArray(infos)) {
        for (const ni of infos) {
          if (ni && ni.noteId) noteMap.set(ni.noteId, ni);
        }
      }
    } catch {}

    const cfg = getAnkiConfig();
    for (const card of pending) {
      try {
        const m = await api(`/api/cards/${encodeURIComponent(card.id)}/media-b64`);
        if (!m || !m.audio_b64 || !m.audio_filename) continue;
        let targetFilename = m.audio_filename;
        const ni = noteMap.get(card.anki_note_id);
        let audioFieldKey = '';
        if (ni && ni.fields) {
          const preferred = cfg.field_map?.audio || 'SentenceAudio';
          const candKeys = [preferred, 'SentenceAudio', 'Audio', 'WordAudio', ...Object.keys(ni.fields)];
          for (const k of candKeys) {
            if (!k || !ni.fields[k]) continue;
            const val = String(ni.fields[k].value || '');
            const sm = val.match(/\[sound:([^\]]+)\]/);
            if (sm && sm[1]) {
              targetFilename = sm[1];
              audioFieldKey = k;
              break;
            }
          }
          if (!audioFieldKey) {
            for (const k of [preferred, 'SentenceAudio', 'Audio']) {
              if (k && ni.fields[k]) { audioFieldKey = k; break; }
            }
          }
        }
        await ankiInvoke('storeMediaFile', { filename: targetFilename, data: m.audio_b64 });
        if (ni && audioFieldKey) {
          const curVal = String(ni.fields[audioFieldKey]?.value || '');
          if (!curVal.includes(`[sound:${targetFilename}]`)) {
            await ankiInvoke('updateNoteFields', {
              note: { id: card.anki_note_id, fields: { [audioFieldKey]: `[sound:${targetFilename}]` } },
            });
          }
        }
        await api(`/api/cards/${encodeURIComponent(card.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ anki_audio_needs_patch: false }),
        });
        card.anki_audio_needs_patch = false;
        patched++;
      } catch (e) {
        console.warn('[Sango] Anki audio patch failed for', card.id, e);
      }
    }
    if (patched > 0) {
      toast(`🔊 Patched ${patched} Anki card${patched === 1 ? '' : 's'} with Japanese audio ✓`);
    }
    return patched;
  } finally {
    ankiAudioPatchBusy = false;
  }
}

async function syncAnkiVocabAndMaturity(silent = true, force = false) {
  if (ankiSrsSyncBusy) return null;
  const cfg = getAnkiConfig();
  if (!force && !cfg.auto_sync_vocab) return null;
  ankiSrsSyncBusy = true;
  const sumEl = $('#s-anki-srs-summary');
  const btn = $('#s-anki-sync-now');
  const railBtn = $('#cs-anki-srs-sync');
  if (btn && !silent) { btn.disabled = true; btn.textContent = 'Syncing…'; }
  if (railBtn && !silent) { railBtn.disabled = true; railBtn.classList.add('spinning'); }
  try {
    if (!ankiLiveState.connected) {
      const ok = await ankiConnectAndDiscover(true, true);
      if (!ok) {
        if (!silent) toast('Open Anki Desktop (with AnkiConnect 2055492159) to sync', true);
        return null;
      }
    }
    const decks = resolveTrackedAnkiDecks(cfg, ankiLiveState.decks);
    const trackedDeckSet = new Set(decks);
    const cardIdSet = new Set();
    // 1. Collect cards from tracked decks (will strictly filter by exact ci.deckName below so unchecked subdecks like RTK are NEVER included!)
    if (decks.length) {
      const q = decks.map(d => `deck:"${d.replace(/"/g, '\\"')}"`).join(' OR ');
      const ids = await ankiInvoke('findCards', { query: q });
      if (Array.isArray(ids)) ids.forEach(id => cardIdSet.add(id));
    }
    // 2. Also always include cards linked by anki_note_id on any Sango MingoCard (even if moved to another deck!)
    const sangoNoteIds = (mingoCards || []).map(c => c.anki_note_id).filter(Boolean);
    if (sangoNoteIds.length) {
      const nq = sangoNoteIds.map(nid => `nid:${nid}`).join(' OR ');
      try {
        const nids = await ankiInvoke('findCards', { query: nq });
        if (Array.isArray(nids)) nids.forEach(id => cardIdSet.add(id));
      } catch {}
    }

    const allCardIds = [...cardIdSet];
    const compact = [];
    const customWordField = cfg.field_map?.word || '';
    const sangoDeckPrefix = (cfg.deck || 'Sango::Mining').trim();
    const sangoNidSet = new Set(sangoNoteIds);

    // Fetch cardsInfo in fast batches of 400
    for (let i = 0; i < allCardIds.length; i += 400) {
      const batch = allCardIds.slice(i, i + 400);
      const infos = await ankiInvoke('cardsInfo', { cards: batch });
      if (!Array.isArray(infos)) continue;
      for (const ci of infos) {
        const deck = ci.deckName || '';
        const linkedSangoNote = sangoNidSet.has(ci.note);
        // CRITICAL: Enforce exact deck match so querying a parent deck NEVER pulls in unchecked subdecks (like RTK vE)!
        if (!linkedSangoNote && !trackedDeckSet.has(deck)) continue;
        const word = extractJpWordFromAnkiFields(ci.fields, customWordField, ci.modelName, deck);
        if (!word) continue;
        const isSango = linkedSangoNote
          || deck === sangoDeckPrefix
          || deck.startsWith(sangoDeckPrefix + '::')
          || /^sango\b/i.test(deck);
        compact.push({
          word,
          note_id: ci.note || 0,
          interval: Number(ci.interval) || 0,
          reps: Number(ci.reps) || 0,
          lapses: Number(ci.lapses) || 0,
          queue: Number(ci.queue) || 0,
          is_sango: isSango,
        });
      }
    }

    const res = await api('/api/anki/sync-vocab', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sync_v: 2,
        maturity_days: cfg.maturity_days || 21,
        force: !!force,
        cards: compact,
      }),
    });
    ankiLastSrsSyncTs = Date.now();
    ankiLiveState.lastSync = res;

    if (res.vocab) {
      loadVocabFromState(res.vocab, res.vocab_rev);
      const canonTarget = (res.canonical_target || '').trim();
      const origTarget = (res.card?.target_word || '').trim();
      if (origTarget && canonTarget && origTarget !== canonTarget) {
        migrateWordEverywhere(origTarget, canonTarget);
      }
      refreshVocabHighlights();
      if (typeof renderVocabPlayground === 'function' && isVocabPlaygroundVisible()) renderVocabPlayground();
      if (typeof refreshMonoReadiness === 'function') refreshMonoReadiness();
    }
    if (Array.isArray(res.cards)) {
      mingoCards = res.cards;
      mingoCardsLoaded = true;
      if (curTab === 'cards') renderCardDeckRail();
    }
    // Automatically patch any Sango cards whose audio was repaired on the server (e.g. English dub -> Japanese audio)!
    patchPendingAnkiCardAudio().catch(() => {});
    if (sumEl) {
      sumEl.innerHTML = `<b style="color:#34D399">${res.mature_count || 0} mature</b> (≥${res.maturity_days || 21}d → Known) · <b style="color:#FBBF24">${res.learning_count || 0} learning</b> · ${res.total_anki_words || 0} Anki words synced ✓`;
    }

    const prom = Number(res.promoted_known) || 0;
    const lrn = Number(res.marked_learning) || 0;
    if (prom > 0) {
      const sample = (res.newly_known_words || []).slice(0, 3).join('、');
      toast(`🎓 ${prom} Anki word${prom === 1 ? '' : 's'} reached maturity → Known!${sample ? ` (${sample}${prom > 3 ? '…' : ''})` : ''}`);
    } else if (!silent) {
      if (lrn > 0) toast(`Anki synced · +${lrn} learning, ${res.mature_count || 0} mature ✓`);
      else toast(`Anki up to date · ${res.mature_count || 0} mature · ${res.learning_count || 0} learning ✓`);
    }
    return res;
  } catch (e) {
    if (!silent) toast(e.message || 'Anki vocab sync failed', true);
    return null;
  } finally {
    ankiSrsSyncBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = '↻ Sync Vocab & Maturity'; }
    if (railBtn) { railBtn.disabled = false; railBtn.classList.remove('spinning'); }
  }
}

function getAnkiTargetAddressSpace(url) {
  try {
    const h = (new URL(url).hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (h === '127.0.0.1' || h === 'localhost' || h === '::1' || h.startsWith('127.')) return 'loopback';
    if (h.endsWith('.local') || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return 'local';
  } catch {}
  return null;
}

async function queryAnkiLocalNetPermission(url) {
  if (IS_LOCAL_HOST) return 'granted';
  const space = getAnkiTargetAddressSpace(url);
  if (!space || !navigator.permissions || typeof navigator.permissions.query !== 'function') return 'unknown';
  const names = space === 'loopback'
    ? ['loopback-network', 'local-network-access']
    : ['local-network', 'local-network-access'];
  let sawGranted = false;
  let sawPrompt = false;
  for (const name of names) {
    try {
      const st = await navigator.permissions.query({ name });
      if (!st) continue;
      if (st.state === 'denied') return 'denied';
      if (st.state === 'prompt') sawPrompt = true;
      if (st.state === 'granted') sawGranted = true;
    } catch {}
  }
  if (sawPrompt) return 'prompt';
  if (sawGranted) return 'granted';
  return 'unknown';
}

// Hybrid AnkiConnect transport:
// 1. Direct browser fetch -> each user's OWN local Anki (with Content-Type: application/json + targetAddressSpace
//    so Chromium/Edge sends the Private/Local Network Access preflight cleanly and bypasses mixed-content checks!)
// 2. Seamless server proxy fallback (/api/anki/proxy) on localhost OR for the host owner (`default`) over HTTPS tunnel
//    (so Nathan can mine straight into his Mac's Anki Desktop from Windows Edge, iPad, Safari, or phone, while peers stay isolated!)
async function ankiInvoke(action, params = {}, urlOverride = null, opts = {}) {
  const url = (urlOverride || getAnkiConfig().url || 'http://127.0.0.1:8765').replace(/\/+$/, '');
  const payload = { action, version: 6, params };
  const canUseHostProxy = IS_LOCAL_HOST || activeClientAccountId === 'default' || state.active_account?.id === 'default';
  const targetSpace = getAnkiTargetAddressSpace(url);
  const permBefore = (!IS_LOCAL_HOST && targetSpace) ? await queryAnkiLocalNetPermission(url) : 'granted';
  ankiLiveState.permState = permBefore;
  let data = null;

  // On remote HTTPS for the host owner, if proxy already succeeded in this session, skip the doomed direct timeout
  const tryDirectFirst = !(ankiLiveState.viaProxy && !IS_LOCAL_HOST && canUseHostProxy);
  if (tryDirectFirst) {
    // Only use a short timeout when the host owner can quickly fail over to /api/anki/proxy AND no permission prompt is pending.
    // For remote peers (or when Chrome is showing the "Apps on this device" prompt), wait up to 25s so we never abort the prompt!
    const timeoutMs = (canUseHostProxy && !IS_LOCAL_HOST && permBefore !== 'prompt' && !opts.interactive) ? 1800 : 25000;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
    const baseOpts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined,
    };
    try {
      let r;
      if (targetSpace && !IS_LOCAL_HOST) {
        try {
          r = await fetch(url, { ...baseOpts, targetAddressSpace: targetSpace });
        } catch (tasErr) {
          if (tasErr && tasErr.name === 'TypeError' && /targetAddressSpace/i.test(String(tasErr.message || ''))) {
            r = await fetch(url, baseOpts);
          } else {
            throw tasErr;
          }
        }
      } else {
        r = await fetch(url, baseOpts);
      }
      if (timer) clearTimeout(timer);
      data = await r.json();
      ankiLiveState.viaProxy = false;
      ankiLiveState.permState = 'granted';
    } catch (_directErr) {
      if (timer) clearTimeout(timer);
      data = null;
    }
  }

  if (!data) {
    if (canUseHostProxy) {
      let r2;
      try {
        const proxyUrl = activeClientAccountId
          ? `/api/anki/proxy?acct=${encodeURIComponent(activeClientAccountId)}`
          : '/api/anki/proxy';
        r2 = await fetch(proxyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ url, payload }),
        });
      } catch {
        const netErr = new Error('AnkiConnect not reachable — open Anki Desktop');
        netErr.isAnkiNetworkError = true;
        throw netErr;
      }
      if (!r2.ok) {
        const netErr = new Error('AnkiConnect not reachable — open Anki Desktop');
        netErr.isAnkiNetworkError = true;
        throw netErr;
      }
      data = await r2.json();
      ankiLiveState.viaProxy = true;
    } else {
      // Seamless fallback to caller's personal sango2anki reverse tunnel (multi-user HTTPS / mobile!)
      let tunnelOk = false;
      try {
        const tUrl = activeClientAccountId
          ? `/api/anki/tunnel/rpc?acct=${encodeURIComponent(activeClientAccountId)}`
          : '/api/anki/tunnel/rpc';
        const rt = await fetch(tUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ action, params }),
        });
        if (rt.ok) {
          data = await rt.json();
          ankiLiveState.viaProxy = true;
          tunnelOk = true;
        }
      } catch {}
      if (!tunnelOk) {
        const postPerm = (!IS_LOCAL_HOST && targetSpace) ? await queryAnkiLocalNetPermission(url) : 'unknown';
        ankiLiveState.permState = postPerm;
        let msg = 'Could not reach your Anki (open Anki Desktop or connect sango2anki in the Anki tab)';
        if (postPerm === 'denied') {
          msg = 'Chrome is blocking "Apps on this device" (Local Network Access). Connect sango2anki in the Anki tab, or allow Local Network access.';
        } else if (postPerm === 'prompt') {
          msg = 'Click "Allow" on Chrome\'s Local Network prompt, or connect sango2anki in the Anki tab.';
        }
        const netErr = new Error(msg);
        netErr.isAnkiNetworkError = true;
        throw netErr;
      }
    }
  }
  if (!data || typeof data !== 'object') {
    const netErr = new Error('Invalid AnkiConnect response');
    netErr.isAnkiNetworkError = true;
    throw netErr;
  }
  if (data.error) {
    const apiErr = new Error(String(data.error));
    apiErr.isAnkiNetworkError = false;
    apiErr.isAnkiApiError = true;
    throw apiErr;
  }
  return data.result;
}

function autoMapFieldsForModel(fieldNames) {
  const pick = patterns => {
    for (const pat of patterns) {
      const hit = fieldNames.find(f => pat.test(f));
      if (hit) return hit;
    }
    return '';
  };
  return {
    word: pick([/^word$/i, /^expression$/i, /^vocab$/i, /^front$/i, /^target/i, /word|vocab|kanji/i]),
    reading: pick([/^reading$/i, /^kana$/i, /^furigana$/i, /reading|kana/i]),
    pitch: pick([/^pitch/i, /accent/i]),
    sentence: pick([/^sentence$/i, /^example/i, /sentence/i]),
    translation: pick([/^sentence\s*translation$/i, /^translation$/i, /^english/i, /translat|english/i]),
    definitions: pick([/^definitions?$/i, /^glossary$/i, /^meaning$/i, /^back$/i, /def|gloss|meaning/i]),
    image: pick([/^picture$/i, /^image$/i, /^screenshot$/i, /pic|img|screen/i]),
    audio: pick([/^sentence\s*audio$/i, /^audio$/i, /sentence.*audio|audio/i]),
    source: pick([/^source$/i, /^misc/i, /source|context|show/i]),
    notes: pick([/^notes?$/i, /note|comment/i]),
  };
}

function renderAnkiFieldMapUI(modelName, fieldNames) {
  const wrap = $('#s-anki-map-wrap');
  const grid = $('#s-anki-map-grid');
  if (!wrap || !grid) return;
  if (!modelName || modelName === SANGO_ANKI_MODEL || !fieldNames || !fieldNames.length) {
    wrap.hidden = true;
    grid.innerHTML = '';
    return;
  }
  wrap.hidden = false;
  const savedMap = getAnkiConfig().field_map || {};
  const autoMap = autoMapFieldsForModel(fieldNames);
  const sangoKeys = [
    ['word', 'Word'], ['reading', 'Reading'], ['pitch', 'Pitch'],
    ['sentence', 'Sentence'], ['translation', 'Sentence Translation'], ['definitions', 'Definitions'],
    ['image', 'Picture'], ['audio', 'Audio'], ['source', 'Source'], ['notes', 'Notes'],
  ];
  grid.innerHTML = sangoKeys.map(([k, lbl]) => {
    const cur = savedMap[k] !== undefined ? savedMap[k] : (autoMap[k] || '');
    return `<label class="anki-map-row"><span>${lbl}</span><select data-anki-map="${k}">
      <option value="">— Skip —</option>
      ${fieldNames.map(fn => `<option value="${esc(fn)}"${cur === fn ? ' selected' : ''}>${esc(fn)}</option>`).join('')}
    </select></label>`;
  }).join('');
}

function syncAnkiSettingsUI() {
  const cfg = getAnkiConfig();
  if ($('#s-anki-url') && !$('#s-anki-url').matches(':focus')) $('#s-anki-url').value = cfg.url;
  if ($('#s-anki-tags') && !$('#s-anki-tags').matches(':focus')) $('#s-anki-tags').value = (cfg.tags || []).join(', ');
  if ($('#s-anki-auto')) $('#s-anki-auto').checked = cfg.auto_send !== false;
  if ($('#cs-auto-send-chk')) $('#cs-auto-send-chk').checked = cfg.auto_send !== false;
  if ($('#s-anki-stay')) $('#s-anki-stay').checked = !!cfg.stay_in_video;
  if ($('#s-anki-mono-always')) $('#s-anki-mono-always').checked = cfg.mono_mode === 'always';
  if ($('#s-anki-trans')) $('#s-anki-trans').checked = !!cfg.include_translation;
  if ($('#cs-trans-chk')) $('#cs-trans-chk').checked = !!cfg.include_translation;
  if ($('#s-anki-sync-vocab')) $('#s-anki-sync-vocab').checked = cfg.auto_sync_vocab !== false;
  if ($('#s-anki-maturity') && !$('#s-anki-maturity').matches(':focus')) $('#s-anki-maturity').value = String(cfg.maturity_days || 21);

  const trackedWrap = $('#s-anki-tracked-wrap');
  const trackedBox = $('#s-anki-tracked-decks');
  if (trackedWrap && trackedBox) {
    const allDecks = (ankiLiveState.decks || []).filter(d => d !== 'Default');
    if (ankiLiveState.connected && allDecks.length) {
      trackedWrap.hidden = false;
      const activeSet = new Set(
        (cfg.tracked_decks && cfg.tracked_decks.length)
          ? cfg.tracked_decks
          : allDecks.filter(d => isLikelyJapaneseAnkiDeck(d, cfg.deck))
      );
      if (cfg.deck) activeSet.add(cfg.deck);
      trackedBox.innerHTML = allDecks.map(d => {
        const on = activeSet.has(d);
        return `<label style="display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:999px;font-size:11px;cursor:pointer;background:${on ? 'color-mix(in srgb,var(--acc) 18%,var(--bg0))' : 'var(--bg0)'};border:1px solid ${on ? 'color-mix(in srgb,var(--acc) 55%,transparent)' : 'var(--line)'};color:${on ? 'var(--ink)' : 'var(--muted)'}">
          <input type="checkbox" data-anki-track-deck="${esc(d)}"${on ? ' checked' : ''} style="margin:0;accent-color:var(--acc)">
          <span>${esc(d)}</span>
        </label>`;
      }).join('');
    } else {
      trackedWrap.hidden = true;
    }
  }

  const st = $('#s-anki-status');
  if (st) {
    st.classList.toggle('ok', ankiLiveState.connected);
    const sp = st.querySelector('span:last-child');
    if (sp) {
      const via = ankiLiveState.viaProxy && !IS_LOCAL_HOST ? ' · Host Bridge' : '';
      if (ankiLiveState.connected) {
        sp.textContent = `Connected · AnkiConnect v${ankiLiveState.version || 6}${via}`;
      } else if (ankiLiveState.permState === 'denied') {
        sp.textContent = 'Blocked by browser · Allow Apps on device';
      } else if (ankiLiveState.permState === 'prompt') {
        sp.textContent = 'Click Connect · Allow browser prompt';
      } else {
        sp.textContent = 'Anki not detected';
      }
    }
  }
  const guide = $('#s-anki-guide');
  if (guide && !guide.dataset.userToggled) {
    guide.open = !ankiLiveState.connected;
  }
  const deckSel = $('#s-anki-deck-sel');
  const deckInp = $('#s-anki-deck');
  if (deckSel) {
    const curDeck = (cfg.deck || 'Sango::Mining').trim();
    const deckList = [...new Set([curDeck, 'Sango::Mining', ...(ankiLiveState.decks || [])].filter(Boolean))];
    const opts = deckList.map(d => `<option value="${esc(d)}"${d === curDeck ? ' selected' : ''}>${esc(d)}</option>`).join('');
    deckSel.innerHTML = opts + `<option value="__custom__">+ Custom / New deck…</option>`;
    if (deckInp && !deckInp.matches(':focus')) {
      deckInp.value = curDeck;
      if (deckSel.value !== '__custom__') deckInp.hidden = true;
    }
  } else if (deckInp && !deckInp.matches(':focus')) {
    deckInp.value = cfg.deck;
  }
  const msel = $('#s-anki-model');
  if (msel) {
    const models = [SANGO_ANKI_MODEL, ...(ankiLiveState.models || []).filter(m => m !== SANGO_ANKI_MODEL)];
    if (cfg.note_type && !models.includes(cfg.note_type)) models.push(cfg.note_type);
    msel.innerHTML = models.map(m => `<option value="${esc(m)}"${m === cfg.note_type ? ' selected' : ''}>${esc(m)}${m === SANGO_ANKI_MODEL ? ' (Built-in)' : ''}</option>`).join('');
    renderAnkiFieldMapUI(cfg.note_type, ankiLiveState.modelFields[cfg.note_type]);
  }
  syncCardAnkiButtons(getSelectedCard());
}

function collectAnkiConfigFromUI() {
  const base = getAnkiConfig();
  const field_map = { ...(base.field_map || {}) };
  $$('[data-anki-map]').forEach(sel => {
    field_map[sel.dataset.ankiMap] = sel.value || '';
  });
  const deckSelVal = $('#s-anki-deck-sel')?.value || '';
  const deckVal = (deckSelVal && deckSelVal !== '__custom__')
    ? deckSelVal
    : ($('#s-anki-deck')?.value || base.deck || 'Sango::Mining');
  return {
    url: ($('#s-anki-url')?.value || base.url || 'http://127.0.0.1:8765').trim(),
    deck: deckVal.trim() || 'Sango::Mining',
    note_type: ($('#s-anki-model')?.value || base.note_type || SANGO_ANKI_MODEL).trim(),
    field_map,
    auto_send: $('#s-anki-auto') ? $('#s-anki-auto').checked : base.auto_send,
    stay_in_video: $('#s-anki-stay') ? $('#s-anki-stay').checked : base.stay_in_video,
    mono_mode: $('#s-anki-mono-always')
      ? ($('#s-anki-mono-always').checked ? 'always' : (base.mono_mode === 'manual' ? 'manual' : 'auto'))
      : (base.mono_mode || 'auto'),
    maturity_days: Math.max(1, Math.min(365, Number($('#s-anki-maturity')?.value) || base.maturity_days || 21)),
    auto_sync_vocab: $('#s-anki-sync-vocab') ? $('#s-anki-sync-vocab').checked : base.auto_sync_vocab,
    tracked_decks: $$('[data-anki-track-deck]').length
      ? $$('[data-anki-track-deck]:checked').map(el => el.dataset.ankiTrackDeck).filter(Boolean)
      : (base.tracked_decks || []),
    card_mode: base.card_mode || 'reading',
    card_scope: base.card_scope || 'sentence',
    include_translation: $('#s-anki-trans') ? $('#s-anki-trans').checked : !!base.include_translation,
    tags: ($('#s-anki-tags')?.value || (base.tags || ['sango']).join(', ')).split(',').map(s => s.trim()).filter(Boolean),
  };
}

async function persistAnkiConfigQuick(arg = '') {
  const patch = (arg && typeof arg === 'object') ? arg : null;
  const toastMsg = typeof arg === 'string' ? arg : '';
  const nextCfg = { ...collectAnkiConfigFromUI(), ...(patch || {}) };
  try {
    const res = await api('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anki: nextCfg }),
    });
    if (res.config) state.config = res.config;
    syncAnkiSettingsUI();
    if (toastMsg) toast(toastMsg);
  } catch (e) {
    toast(e.message || 'Could not save Anki settings', true);
  }
}

function syncCardAnkiButtons(card) {
  const offBanner = $('#cs-anki-offline');
  const pushBtn = $('#cs-anki-push-btn');
  const syncAllBtn = $('#cs-anki-sync-all');
  const cfg = getAnkiConfig();

  if (offBanner) {
    offBanner.hidden = !!ankiLiveState.connected;
  }
  const autoSendChk = $('#cs-auto-send-chk');
  if (autoSendChk) autoSendChk.checked = cfg.auto_send !== false;
  const stayChk = $('#cs-stay-chk');
  if (stayChk) stayChk.checked = !!cfg.stay_in_video;
  const monoAlwaysChk = $('#cs-mono-always-chk');
  if (monoAlwaysChk) monoAlwaysChk.checked = cfg.mono_mode === 'always';
  const transChk = $('#cs-trans-chk');
  if (transChk) transChk.checked = !!cfg.include_translation;
  const imgRow = $('#cs-opts-img-row');
  if (imgRow) imgRow.hidden = !card;
  if (pushBtn) {
    if (!card) {
      pushBtn.disabled = true;
      pushBtn.textContent = 'Create';
    } else {
      pushBtn.disabled = false;
      pushBtn.textContent = card.anki_synced ? 'Update ✓' : 'Create';
    }
  }
  if (syncAllBtn) {
    const unsynced = mingoCards.filter(c => !c.anki_synced).length;
    syncAllBtn.hidden = unsynced < 2;
    syncAllBtn.textContent = `Create All (${unsynced})`;
  }
}

async function ankiConnectAndDiscover(silent = false, skipSrsSync = false) {
  const url = ($('#s-anki-url')?.value || getAnkiConfig().url || 'http://127.0.0.1:8765').trim();
  const canUseHostProxy = IS_LOCAL_HOST || activeClientAccountId === 'default' || state.active_account?.id === 'default';
  const permState = (!IS_LOCAL_HOST && getAnkiTargetAddressSpace(url)) ? await queryAnkiLocalNetPermission(url) : 'granted';
  ankiLiveState.permState = permState;
  // On remote HTTPS peers, never fire silent background probes while Chrome is waiting for permission —
  // doing so triggers and auto-dismisses Chrome's "Apps on this device" prompt before the user clicks Connect!
  if (silent && !canUseHostProxy && (permState === 'prompt' || permState === 'denied')) {
    ankiLiveState.connected = false;
    syncAnkiSettingsUI();
    return false;
  }
  if (!silent && !IS_LOCAL_HOST && permState === 'prompt') {
    toast('Click "Allow" on Chrome\'s top-left popup ("Apps on this device") to connect to Anki…');
  }
  try {
    const ver = await ankiInvoke('version', {}, url, { interactive: !silent });
    const [decks, models] = await Promise.all([
      ankiInvoke('deckNames', {}, url),
      ankiInvoke('modelNames', {}, url),
    ]);
    ankiLiveState.connected = true;
    ankiLiveState.version = ver;
    ankiLiveState.decks = Array.isArray(decks) ? decks : [];
    ankiLiveState.models = Array.isArray(models) ? models : [];
    setTimeout(() => {
      if (typeof patchPendingAnkiCardAudio === 'function') patchPendingAnkiCardAudio().catch(() => {});
      if (ankiLiveState.models.includes(SANGO_ANKI_MODEL)) {
        ankiUpgradeSangoModelIfNeeded(false).catch(() => {});
      }
    }, 900);
    const curModel = $('#s-anki-model')?.value || getAnkiConfig().note_type;
    if (curModel && curModel !== SANGO_ANKI_MODEL && ankiLiveState.models.includes(curModel)) {
      ankiLiveState.modelFields[curModel] = await ankiInvoke('modelFieldNames', { modelName: curModel }, url);
    }
    syncAnkiSettingsUI();
    if (!silent) toast(`AnkiConnect v${ver} connected (${ankiLiveState.decks.length} decks)`);
    if (!skipSrsSync && getAnkiConfig().auto_sync_vocab !== false) {
      syncAnkiVocabAndMaturity(true, false);
    }
    return true;
  } catch (e) {
    ankiLiveState.connected = false;
    syncAnkiSettingsUI();
    if (!silent) toast(e.message || 'Could not reach AnkiConnect', true);
    return false;
  }
}

let ankiModelUpgradeDone = false;
async function ankiUpgradeSangoModelIfNeeded(force = false) {
  if (!ankiLiveState.connected) return false;
  if (!force && ankiModelUpgradeDone) return false;
  const storedVer = Number(localStorage.getItem('sango.anki.tpl.v') || 0);
  if (!force && storedVer >= SANGO_ANKI_TEMPLATE_VER) {
    ankiModelUpgradeDone = true;
    return false;
  }
  const models = ankiLiveState.models.length ? ankiLiveState.models : (await ankiInvoke('modelNames') || []);
  if (!Array.isArray(models) || !models.includes(SANGO_ANKI_MODEL)) return false;

  // 1. Add missing SentenceTranslation field cleanly without disturbing existing notes!
  let fields = await ankiInvoke('modelFieldNames', { modelName: SANGO_ANKI_MODEL });
  fields = Array.isArray(fields) ? fields : [];
  if (!fields.includes('SentenceTranslation')) {
    const idx = fields.indexOf('Sentence');
    await ankiInvoke('modelFieldAdd', {
      modelName: SANGO_ANKI_MODEL,
      fieldName: 'SentenceTranslation',
      index: idx >= 0 ? idx + 1 : fields.length,
    });
    fields = await ankiInvoke('modelFieldNames', { modelName: SANGO_ANKI_MODEL }) || fields;
  }
  ankiLiveState.modelFields[SANGO_ANKI_MODEL] = fields;

  // 2. Discover exact existing template name (handles any renamed template cleanly!)
  let tplName = SANGO_ANKI_TEMPLATE_NAME;
  try {
    const existing = await ankiInvoke('modelTemplates', { modelName: SANGO_ANKI_MODEL });
    if (existing && typeof existing === 'object') {
      const keys = Object.keys(existing);
      if (keys.length && !existing[tplName]) tplName = keys[0];
    }
  } catch {}

  await ankiInvoke('updateModelTemplates', {
    model: {
      name: SANGO_ANKI_MODEL,
      templates: {
        [tplName]: {
          Front: SANGO_ANKI_FRONT,
          Back: SANGO_ANKI_BACK,
        },
      },
    },
  });
  await ankiInvoke('updateModelStyling', {
    model: {
      name: SANGO_ANKI_MODEL,
      css: SANGO_ANKI_CSS,
    },
  });
  try { localStorage.setItem('sango.anki.tpl.v', String(SANGO_ANKI_TEMPLATE_VER)); } catch {}
  ankiModelUpgradeDone = true;
  return true;
}

async function ankiEnsureModelAndDeck(cfg) {
  // 1. Ensure target deck exists
  await ankiInvoke('createDeck', { deck: cfg.deck });
  // 2. If using Sango's built-in Note Type, create it if missing OR auto-upgrade template & fields!
  const models = await ankiInvoke('modelNames');
  ankiLiveState.models = Array.isArray(models) ? models : [];
  if (cfg.note_type === SANGO_ANKI_MODEL) {
    if (!ankiLiveState.models.includes(SANGO_ANKI_MODEL)) {
      await ankiInvoke('createModel', {
        modelName: SANGO_ANKI_MODEL,
        inOrderFields: SANGO_ANKI_FIELDS,
        css: SANGO_ANKI_CSS,
        cardTemplates: [{
          Name: SANGO_ANKI_TEMPLATE_NAME,
          Front: SANGO_ANKI_FRONT,
          Back: SANGO_ANKI_BACK,
        }],
      });
      ankiLiveState.models.push(SANGO_ANKI_MODEL);
      ankiLiveState.modelFields[SANGO_ANKI_MODEL] = [...SANGO_ANKI_FIELDS];
      try { localStorage.setItem('sango.anki.tpl.v', String(SANGO_ANKI_TEMPLATE_VER)); } catch {}
      ankiModelUpgradeDone = true;
    } else {
      await ankiUpgradeSangoModelIfNeeded(false).catch(() => {});
    }
  }
  let targetFields = ankiLiveState.modelFields[cfg.note_type];
  if (!targetFields) {
    targetFields = await ankiInvoke('modelFieldNames', { modelName: cfg.note_type });
    ankiLiveState.modelFields[cfg.note_type] = targetFields || [];
  }
  return targetFields || SANGO_ANKI_FIELDS;
}

function formatCardFieldsForAnki(card, imgFilename, audFilename) {
  const pitchArr = Array.isArray(card.target_pitch) ? card.target_pitch : String(card.target_pitch || '').split(',').map(s => s.trim()).filter(Boolean);
  const readingHtml = card.target_reading
    ? (pitchArr.length ? renderPitchKanaHtml(card.target_reading, pitchArr) : esc(card.target_reading))
    : '';
  let sentHtml = '';
  const cachedToks = csSentTokensCache.get((card.sentence || '').trim());
  if (cachedToks && cachedToks.length) {
    sentHtml = cachedToks.map(tk => {
      const surf = tk.surface || '';
      if (surf === '\n') return '<br>';
      const isTarget = !tk.annotation && card.target_word && (surf === card.target_word || tk.lemma === card.target_word);
      const inner = (!tk.annotation && tk.reading && hasKanjiChar(surf)) ? renderKanjiRubyHtml(surf, tk.reading) : esc(surf);
      return isTarget ? `<span class="sg-hl">${inner}</span>` : inner;
    }).join('');
  } else {
    sentHtml = esc(card.sentence || '');
    if (card.target_word && sentHtml.includes(esc(card.target_word))) {
      sentHtml = sentHtml.replace(esc(card.target_word), `<span class="sg-hl">${esc(card.target_word)}</span>`);
    }
  }
  const defsHtml = (card.definitions || []).map(d => {
    const dp = Array.isArray(d.pitch) ? d.pitch : String(d.pitch || '').split(',').map(s => s.trim()).filter(Boolean);
    const rd = d.reading && d.reading !== d.word
      ? `<span class="sg-def-r">${dp.length ? renderPitchKanaHtml(d.reading, dp) : esc(d.reading)}</span>`
      : '';
    const pos = d.pos ? `<span class="sg-def-p">${esc(String(d.pos).replace(/^\s*\(|\)\s*$/g, '').trim())}</span>` : '';
    const enHint = (d.is_monolingual && d.english_fallback)
      ? `<details class="sg-en-hint"><summary>English definition</summary><div>${esc(d.english_fallback)}</div></details>`
      : '';
    return `<div class="sg-def-item"><div class="sg-def-head"><div class="sg-def-term">${rd}<span class="sg-def-w">${esc(d.word || '')}</span></div>${pos}</div><div class="sg-def-m">${esc(d.meaning || '')}</div>${enHint}</div>`;
  }).join('');
  return {
    word: esc(card.target_word || ''),
    reading: readingHtml,
    pitch: esc(pitchArr.join(', ')),
    sentence: sentHtml,
    translation: esc((card.sentence_translation || '').trim()),
    definitions: defsHtml,
    image: imgFilename ? `<img src="${esc(imgFilename)}">` : '',
    audio: audFilename ? `[sound:${audFilename}]` : '',
    source: esc(card.source_title || ''),
    notes: esc(card.notes || '').replace(/\n/g, '<br>'),
  };
}

async function pushCardToAnki(card, silent = false) {
  if (!card) return { ok: false };
  const cfg = getAnkiConfig();
  try {
    // Quick probe + ensure deck & note type exist
    if (!ankiLiveState.connected) {
      const ok = await ankiConnectAndDiscover(true);
      if (!ok) {
        if (!silent) toast('Open Anki Desktop (with AnkiConnect 2055492159) first', true);
        return { ok: false };
      }
    }
    const targetFields = await ankiEnsureModelAndDeck(cfg);

    // Fetch base64 media & upload into Anki's collection.media via storeMediaFile
    let imgName = '';
    let audName = '';
    if (card.image_url || card.audio_url) {
      try {
        const m = await api(`/api/cards/${encodeURIComponent(card.id)}/media-b64`);
        if (m.image_b64 && m.image_filename) {
          await ankiInvoke('storeMediaFile', { filename: m.image_filename, data: m.image_b64 });
          imgName = m.image_filename;
        }
        if (m.audio_b64 && m.audio_filename) {
          await ankiInvoke('storeMediaFile', { filename: m.audio_filename, data: m.audio_b64 });
          audName = m.audio_filename;
        }
      } catch {}
    }

    const cfgMode = getAnkiConfig().card_mode || 'reading';
    const cfgScope = getAnkiConfig().card_scope || 'sentence';
    const cMode = (card.card_mode === 'audio' || card.card_mode === 'reading') ? card.card_mode : cfgMode;
    const cScope = (card.card_scope === 'vocab' || card.card_scope === 'sentence') ? card.card_scope : cfgScope;
    const rich = formatCardFieldsForAnki(card, imgName, audName);
    const fields = {};
    if (cfg.note_type === SANGO_ANKI_MODEL) {
      if (cMode === 'audio' && rich.audio) {
        // Audio card: play audio cleanly on Front, reveal word + sentence on Back!
        fields.Word = rich.audio;
        fields.Sentence = '';
        fields.SentenceAudio = '';
        const revealHead = `<div class="sg-def-item" style="margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(255,255,255,.12)"><div style="font-size:24px;font-weight:800;color:#fff">${rich.word}</div>${rich.sentence ? `<div style="margin-top:6px;font-size:18px;color:#F4EAF3">${rich.sentence}</div>` : ''}</div>`;
        fields.Definitions = revealHead + rich.definitions;
      } else if (cScope === 'vocab') {
        // Reading Vocab card: target word ONLY on Front, full sentence revealed on Back!
        fields.Word = rich.word;
        fields.Sentence = '';
        fields.SentenceAudio = rich.audio;
        const sentBack = rich.sentence ? `<div class="sg-def-item" style="margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(255,255,255,.12);font-size:17px;color:#F4EAF3">${rich.sentence}</div>` : '';
        fields.Definitions = sentBack + rich.definitions;
      } else {
        // Reading Sentence card (default)
        fields.Word = rich.word;
        fields.Sentence = rich.sentence;
        fields.SentenceAudio = rich.audio;
        fields.Definitions = rich.definitions;
      }
      fields.Reading = rich.reading;
      fields.Pitch = rich.pitch;
      if (targetFields.includes('SentenceTranslation')) {
        fields.SentenceTranslation = rich.translation || '';
      }
      fields.Picture = rich.image;
      fields.Source = rich.source;
      fields.Notes = rich.notes;
      // Guarantee first field ('Word') is NEVER empty — Anki rejects empty first field with "cannot create note because it is empty"!
      if (!fields.Word || !fields.Word.trim()) {
        if (fields.Sentence && fields.Sentence.trim()) {
          fields.Word = fields.Sentence;
          fields.Sentence = '';
        } else {
          fields.Word = rich.audio || rich.source || 'Sango Card';
        }
      }
    } else {
      const autoMap = autoMapFieldsForModel(targetFields);
      const userMap = cfg.field_map || {};
      const merged = { ...autoMap, ...userMap };
      for (const [k, targetFieldName] of Object.entries(merged)) {
        if (targetFieldName && targetFields.includes(targetFieldName) && rich[k]) {
          fields[targetFieldName] = fields[targetFieldName] ? `${fields[targetFieldName]}<br>${rich[k]}` : rich[k];
        }
      }
      // Guarantee first field isn't empty (Anki rejects empty first field)
      if (targetFields.length && !fields[targetFields[0]]) {
        fields[targetFields[0]] = rich.word || rich.sentence || 'Sango Card';
      }
    }

    let noteId = card.anki_note_id || null;
    if (noteId) {
      try {
        await ankiInvoke('updateNoteFields', { note: { id: noteId, fields } });
      } catch (updErr) {
        if (updErr?.isAnkiNetworkError) throw updErr;
        // Note may have been deleted inside Anki -> recreate cleanly
        noteId = null;
      }
    }
    if (!noteId) {
      const tags = [...new Set([
        ...(cfg.tags || ['sango']),
        `sango::${cMode}`,
        `sango::${cScope}`,
        card.source_id ? card.source_id.replace(/\s+/g, '_') : '',
      ].filter(Boolean))];
      noteId = await ankiInvoke('addNote', {
        note: {
          deckName: cfg.deck,
          modelName: cfg.note_type,
          fields,
          options: { allowDuplicate: true },
          tags,
        },
      });
    }

    // Persist anki_synced & anki_note_id on the Sango card
    const upd = await api(`/api/cards/${encodeURIComponent(card.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anki_synced: true, anki_note_id: noteId }),
    });
    const savedCard = upd.card || { ...card, anki_synced: true, anki_note_id: noteId };
    if (upd.vocab) {
      loadVocabFromState(upd.vocab, upd.vocab_rev);
      refreshVocabHighlights();
      if (typeof renderVocabPlayground === 'function' && isVocabPlaygroundVisible()) renderVocabPlayground();
      if (typeof refreshMonoReadiness === 'function') refreshMonoReadiness();
    }
    const idx = mingoCards.findIndex(c => c.id === card.id);
    if (idx >= 0) mingoCards[idx] = savedCard;
    // Card leaves the queue -> smoothly advance to next queued card!
    if (selectedCardId === card.id) {
      selectedCardId = getQueuedCards()[0]?.id || null;
    }
    renderCardsStudio(true);
    if (typeof partyNotifyAction === 'function' && card?.target_word && watchParty?.actionText !== `Mined 「${card.target_word}」`) {
      partyNotifyAction(`Mined 「${card.target_word}」`);
    }
    if (!silent) toast(card.anki_synced ? `Updated in Anki (${cfg.deck})` : `Created in Anki (${cfg.deck}) ✓`);
    return { ok: true, card: savedCard, noteId };
  } catch (e) {
    const isNet = !!e?.isAnkiNetworkError;
    if (isNet) {
      ankiLiveState.connected = false;
      syncAnkiSettingsUI();
    }
    const errMsg = e?.message || 'Anki sync failed';
    if (!silent) toast(isNet ? errMsg : `Anki error: ${errMsg}`, true);
    return { ok: false, error: errMsg, networkError: isNet };
  }
}

async function syncAllPendingToAnki() {
  if (cardSaveTimer) await saveActiveCard(false);
  // Send in strict chronological order (oldest mined -> newest mined) so Anki preserves i+1 learning sequence!
  const pending = mingoCards
    .filter(c => !c.anki_synced)
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  if (!pending.length) { toast('All cards are already synced to Anki'); return; }
  const btn = $('#cs-anki-sync-all');
  if (btn) { btn.disabled = true; btn.textContent = `Syncing 0/${pending.length}…`; }
  let okCnt = 0;
  let failCnt = 0;
  let hitNetworkErr = false;
  let lastErr = '';
  for (let i = 0; i < pending.length; i++) {
    if (btn) btn.textContent = `Syncing ${i + 1}/${pending.length}…`;
    const r = await pushCardToAnki(pending[i], true);
    if (r.ok) {
      okCnt++;
    } else {
      failCnt++;
      lastErr = r.error || 'Anki sync failed';
      if (r.networkError) { hitNetworkErr = true; break; }
    }
  }
  if (btn) btn.disabled = false;
  syncCardAnkiButtons(getSelectedCard());
  if (okCnt > 0 && failCnt === 0) toast(`Synced ${okCnt} card${okCnt === 1 ? '' : 's'} to Anki ✓`);
  else if (okCnt > 0 && failCnt > 0) toast(`Synced ${okCnt} card${okCnt === 1 ? '' : 's'} (${failCnt} failed: ${lastErr})`, true);
  else if (hitNetworkErr) toast('Could not reach Anki Desktop — open Anki with AnkiConnect first', true);
  else toast(`Anki error: ${lastErr || 'Could not create card'}`, true);
}

// Wire Settings -> Anki & Card Studio Anki buttons
if ($('#s-anki-guide')) {
  $('#s-anki-guide').addEventListener('toggle', e => {
    e.currentTarget.dataset.userToggled = '1';
  });
  $('#s-anki-guide').addEventListener('click', async e => {
    const btn = e.target.closest('[data-copy-text]');
    if (!btn) return;
    e.preventDefault();
    const txt = btn.dataset.copyText || '';
    try {
      await navigator.clipboard.writeText(txt);
      const prev = btn.textContent;
      btn.textContent = 'Copied ✓';
      setTimeout(() => { btn.textContent = prev; }, 1400);
      toast('Copied to clipboard');
    } catch {
      toast('Copy failed — select and copy manually');
    }
  });
}
if ($('#s-anki-test')) $('#s-anki-test').onclick = () => {
  ankiLiveState.viaProxy = false;
  ankiConnectAndDiscover(false);
};
let ankiFocusProbeTs = 0;
window.addEventListener('focus', () => {
  if (ankiLiveState.connected) return;
  const now = Date.now();
  if (now - ankiFocusProbeTs < 15000) return;
  ankiFocusProbeTs = now;
  ankiConnectAndDiscover(true, true);
});
if ($('#s-anki-deck-sel')) {
  $('#s-anki-deck-sel').onchange = async e => {
    const val = e.target.value;
    const inp = $('#s-anki-deck');
    if (val === '__custom__') {
      if (inp) {
        inp.hidden = false;
        inp.value = '';
        inp.focus();
      }
      return;
    }
    if (inp) {
      inp.value = val;
      inp.hidden = true;
    }
    await persistAnkiConfigQuick(`Anki deck set to "${val}"`);
  };
}
if ($('#s-anki-deck')) {
  $('#s-anki-deck').onchange = async e => {
    const val = (e.target.value || '').trim();
    if (!val) return;
    await persistAnkiConfigQuick(`Anki deck set to "${val}"`);
  };
}
if ($('#s-pref-furi')) {
  $('#s-pref-furi').onchange = e => {
    userPrefs.show_furigana = !!e.target.checked;
    applyUserPrefs(false);
    persistUserPrefs();
  };
}
if ($('#s-pref-hide-annot')) {
  $('#s-pref-hide-annot').onchange = e => {
    userPrefs.hide_annotations = !!e.target.checked;
    applyUserPrefs(false);
    persistUserPrefs();
  };
}
async function setAnkiMonoMode(mode) {
  const nextCfg = { ...getAnkiConfig(), mono_mode: mode };
  try {
    const res = await api('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anki: nextCfg }),
    });
    if (res.config) state.config = res.config;
    syncAnkiSettingsUI();
    if (typeof renderMonolingualReadinessCard === 'function') renderMonolingualReadinessCard();
    const lbl = mode === 'always' ? 'Always Monolingual (国語)' : (mode === 'manual' ? 'Manual (English default)' : 'Smart Auto Monolingual');
    toast(`Monolingual mode: ${lbl}`);
  } catch (e) { toast(e.message || 'Could not save monolingual mode', true); }
}
if ($('#s-anki-mono-always')) {
  $('#s-anki-mono-always').onchange = e => setAnkiMonoMode(e.target.checked ? 'always' : 'auto');
}
if ($('#cs-opts-btn')) {
  const positionCsOptsPop = () => {
    const btn = $('#cs-opts-btn');
    const pop = $('#cs-opts-pop');
    if (!btn || !pop || pop.hidden) return;
    if (pop.parentElement !== document.body) document.body.appendChild(pop);
    const br = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = Math.min(316, Math.max(260, vw - 24));
    pop.style.width = `${popW}px`;
    const popH = Math.min(pop.scrollHeight || 340, vh - 24);
    let left = Math.round(br.right - popW);
    if (left < 12) left = 12;
    if (left + popW > vw - 12) left = Math.max(12, vw - popW - 12);
    let top = Math.round(br.bottom + 8);
    if (top + popH > vh - 12) {
      const above = Math.round(br.top - popH - 8);
      top = above >= 12 ? above : Math.max(12, vh - popH - 12);
    }
    pop.style.left = `${left}px`;
    pop.style.right = 'auto';
    pop.style.top = `${top}px`;
  };
  $('#cs-opts-btn').onclick = e => {
    e.stopPropagation();
    const pop = $('#cs-opts-pop');
    if (!pop) return;
    const opening = pop.hidden;
    pop.hidden = !opening;
    if (opening) {
      if (typeof syncCardAnkiButtons === 'function') syncCardAnkiButtons(typeof getSelectedCard === 'function' ? getSelectedCard() : null);
      if (pop.parentElement !== document.body) document.body.appendChild(pop);
      positionCsOptsPop();
      requestAnimationFrame(positionCsOptsPop);
    }
  };
  window.addEventListener('resize', positionCsOptsPop, { passive: true });
  document.addEventListener('click', e => {
    const pop = $('#cs-opts-pop');
    if (pop && !pop.hidden && !e.target.closest('#cs-opts-pop, #cs-opts-btn')) pop.hidden = true;
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const pop = $('#cs-opts-pop');
      if (pop && !pop.hidden) pop.hidden = true;
    }
  });
}
if ($('#cs-auto-send-chk')) {
  $('#cs-auto-send-chk').onchange = async e => {
    const next = !!e.target.checked;
    if ($('#s-anki-auto')) $('#s-anki-auto').checked = next;
    await persistAnkiConfigQuick({ auto_send: next });
    toast(next ? 'Auto-send to Anki ON — mined cards push straight to Anki' : 'Auto-send to Anki OFF — mined cards stay in Queue');
  };
}
if ($('#cs-stay-chk')) {
  $('#cs-stay-chk').onchange = async e => {
    const next = !!e.target.checked;
    if ($('#s-anki-stay')) $('#s-anki-stay').checked = next;
    await persistAnkiConfigQuick({ stay_in_video: next });
    toast(next ? 'Stay in video ON — mining quietly in background' : 'Stay in video OFF — opens Card Studio on mine');
  };
}
if ($('#cs-mono-always-chk')) {
  $('#cs-mono-always-chk').onchange = e => setAnkiMonoMode(e.target.checked ? 'always' : 'auto');
}
if ($('#cs-trans-chk')) {
  $('#cs-trans-chk').onchange = async e => {
    const next = !!e.target.checked;
    if ($('#s-anki-trans')) $('#s-anki-trans').checked = next;
    await persistAnkiConfigQuick({ include_translation: next });
    const tw = $('#cs-trans-wrap');
    if (tw) tw.hidden = !next && !($('#cs-translation')?.value || '').trim();
    toast(next ? 'Sentence translation ON — auto-filled from English subs / AI' : 'Sentence translation OFF');
  };
}
if ($('#cs-mono-btn')) {
  $('#cs-mono-btn').onclick = async () => {
    const w = ($('#cs-word')?.value || '').trim();
    if (!w) { toast('Enter a target word first', true); return; }
    const btn = $('#cs-mono-btn');
    const prevTxt = btn.textContent;
    btn.disabled = true;
    btn.textContent = '…';
    try {
      const res = await api(`/api/dict?q=${encodeURIComponent(w)}&lemma=${encodeURIComponent(w)}`);
      const hit = (res.entries || []).find(e => e.mono_defs && e.mono_defs.length) || (res.entries || [])[0];
      if (!hit || !hit.mono_defs || !hit.mono_defs.length) {
        toast(`No 国語辞典 entry found for 「${w}」`, true);
        return;
      }
      const jpDef = hit.mono_defs.slice(0, 2).join(' ／ ');
      const pct = typeof hit.mono_comp_pct === 'number' ? hit.mono_comp_pct : 0;
      const enGloss = (hit.senses || []).slice(0, 3).map(s => (s.defs || []).slice(0, 3).join('; ')).filter(Boolean).join(' / ');
      const list = $('#cs-defs-list');
      const rows = list ? [...list.querySelectorAll('.cs-def-row')] : [];
      const existingMono = rows.find(r => r.querySelector('[data-df="is_monolingual"]')?.value === '1');
      const firstRow = rows[0] || null;
      const prevEn = (!existingMono && firstRow && firstRow.querySelector('[data-df="is_monolingual"]')?.value !== '1')
        ? (firstRow.querySelector('[data-df="meaning"]')?.value || '').trim()
        : '';
      const newRow = createCardDefRowEl({
        word: hit.word || w,
        reading: hit.reading || ($('#cs-reading')?.value || ''),
        pitch: hit.pitch || [],
        pos: '国語',
        meaning: jpDef,
        is_monolingual: true,
        mono_comp_pct: pct,
        english_fallback: enGloss || prevEn,
      });
      if (existingMono) {
        existingMono.replaceWith(newRow);
      } else if (firstRow && rows.length === 1) {
        // Promote the single English row into primary Monolingual + click-to-reveal English fallback!
        firstRow.replaceWith(newRow);
      } else if (list) {
        list.insertBefore(newRow, list.firstChild);
      }
      scheduleCardAutoSave();
      toast(`Set primary 国語 definition (${pct}% understood · EN hidden on click) ✓`);
    } catch (e) {
      toast(e.message || 'Monolingual lookup failed', true);
    } finally {
      btn.disabled = false;
      btn.textContent = prevTxt;
    }
  };
}
if ($('#s-anki-auto')) {
  $('#s-anki-auto').onchange = () => persistAnkiConfigQuick();
}
if ($('#s-anki-stay')) {
  $('#s-anki-stay').onchange = () => persistAnkiConfigQuick();
}
if ($('#s-anki-trans')) {
  $('#s-anki-trans').onchange = () => persistAnkiConfigQuick(
    $('#s-anki-trans').checked ? 'Sentence translation ON ✓' : 'Sentence translation OFF'
  );
}
if ($('#s-anki-upd-tpl')) {
  $('#s-anki-upd-tpl').onclick = async () => {
    const btn = $('#s-anki-upd-tpl');
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = 'Updating…';
    try {
      if (!ankiLiveState.connected) await ankiConnectAndDiscover(true, true);
      if (!ankiLiveState.connected) { toast('Connect Anki Desktop first', true); return; }
      const ok = await ankiUpgradeSangoModelIfNeeded(true);
      toast(ok ? 'Updated Sango Mining Anki card template ✓' : 'Sango Mining note type not created in Anki yet — mine 1 card first');
    } catch (e) {
      toast(e.message || 'Could not update Anki template', true);
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  };
}
if ($('#s-anki-sync-vocab')) {
  $('#s-anki-sync-vocab').onchange = async () => {
    await persistAnkiConfigQuick();
    if ($('#s-anki-sync-vocab').checked) syncAnkiVocabAndMaturity(false, true);
  };
}
if ($('#s-anki-maturity')) {
  $('#s-anki-maturity').onchange = async () => {
    await persistAnkiConfigQuick('Anki maturity threshold saved');
    syncAnkiVocabAndMaturity(false, true);
  };
}
if ($('#s-anki-tracked-decks')) {
  $('#s-anki-tracked-decks').addEventListener('change', async e => {
    if (!e.target.matches('[data-anki-track-deck]')) return;
    await persistAnkiConfigQuick();
    syncAnkiVocabAndMaturity(false, true);
  });
}
if ($('#s-anki-sync-now')) {
  $('#s-anki-sync-now').onclick = () => syncAnkiVocabAndMaturity(false, true);
}
if ($('#cs-anki-srs-sync')) {
  $('#cs-anki-srs-sync').onclick = () => syncAnkiVocabAndMaturity(false, true);
}
// Auto-sync Anki maturity whenever user returns from reviewing in Anki (30s cooldown) + every 3 min
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ankiLiveState.connected && Date.now() - ankiLastSrsSyncTs > 30000) {
    syncAnkiVocabAndMaturity(true, false);
  }
});
setInterval(() => {
  if (document.visibilityState === 'visible' && ankiLiveState.connected && Date.now() - ankiLastSrsSyncTs > 170000) {
    syncAnkiVocabAndMaturity(true, false);
  }
}, 60000);
if ($('#s-anki-model')) {
  $('#s-anki-model').onchange = async e => {
    const m = e.target.value;
    if (m && m !== SANGO_ANKI_MODEL && ankiLiveState.connected && !ankiLiveState.modelFields[m]) {
      try { ankiLiveState.modelFields[m] = await ankiInvoke('modelFieldNames', { modelName: m }); } catch {}
    }
    renderAnkiFieldMapUI(m, ankiLiveState.modelFields[m]);
    await persistAnkiConfigQuick();
  };
}
if ($('#cs-anki-setup-btn')) {
  $('#cs-anki-setup-btn').onclick = () => {
    setTab('settings');
    const tabBtn = $('#set-tabs [data-set-tab="anki"]');
    if (tabBtn) tabBtn.click();
    ankiConnectAndDiscover(true);
  };
}
if ($('#cs-anki-push-btn')) {
  $('#cs-anki-push-btn').onclick = async () => {
    const btn = $('#cs-anki-push-btn');
    if (cardSaveTimer) await saveActiveCard(false);
    const card = getSelectedCard();
    if (!card) return;
    btn.disabled = true;
    btn.textContent = 'Sending…';
    await pushCardToAnki(card, false);
    btn.disabled = false;
    syncCardAnkiButtons(getSelectedCard());
  };
}
if ($('#cs-anki-sync-all')) $('#cs-anki-sync-all').onclick = syncAllPendingToAnki;
if ($('#cs-stay-toggle')) {
  $('#cs-stay-toggle').onclick = async () => {
    const nextCfg = { ...getAnkiConfig(), stay_in_video: !getAnkiConfig().stay_in_video };
    try {
      const res = await api('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ anki: nextCfg }),
      });
      if (res.config) state.config = res.config;
      syncAnkiSettingsUI();
      toast(nextCfg.stay_in_video ? 'Silent Instant Mine ON — stays in video' : 'Card Studio opens on new cards');
    } catch (e) { toast(e.message || 'Could not update setting', true); }
  };
}

/* ================= FRIENDS HUB: LIVE STATUS, RICH DMs (CARDS/CONTENT/WORDS) & COMPARE + SKIP INTRO ================= */
let dmState = null;
let dmActivePeerId = '';
let friendsSubTab = 'chat';
const isFrChatVisible = () => curTab === 'profile' && profFold === 'dms';
const isFrCmpVisible = () => curTab === 'profile' && profFold === 'stats' && !!viewingProfileId;
let dmPickMode = '';        // '' | 'card' | 'content' | 'word'
let presenceMap = {};
let partyRoomsMap = {};
let presenceNowUnix = Math.floor(Date.now() / 1000);
let dmSharePopPayload = null;
const skipSegmentsCache = new Map(); // animeId -> { episodes: { epId: { intro, outro } } }
let activeSkipAction = null;         // { kind: 'intro' | 'outro', end: number }

let notifState = { notifications: [], unread_count: 0, loaded: false };
let notifFilter = 'all'; // 'all' | 'unread' | 'social' | 'system'

function updateDmUnreadBadge(cnt) {
  const n = Number(cnt) || 0;
  const txt = n > 99 ? '99+' : String(n);
  const b = $('#dm-nav-badge');
  if (b) { b.hidden = n <= 0; b.textContent = txt; }
  const homePip = $('#prof-dm-unread-pip');
  if (homePip) { homePip.hidden = n <= 0; homePip.textContent = txt; }
  updateNotifBadges(notifState.loaded ? notifState.unread_count : n);
}

function updateNotifBadges(cnt) {
  const n = Math.max(Number(cnt) || 0, Number(dmState?.unread_total) || 0);
  const notifOnly = Number(cnt) || 0;
  const txt = notifOnly > 99 ? '99+' : String(notifOnly);
  const topTxt = n > 99 ? '99+' : String(n);
  const navB = $('#nav-notif-badge');
  if (navB) { navB.hidden = notifOnly <= 0; navB.textContent = txt; }
  const homePip = $('#prof-notif-unread-pip');
  if (homePip) { homePip.hidden = notifOnly <= 0; homePip.textContent = txt; }
  const acctPip = $('#acct-unread-pip');
  if (acctPip) { acctPip.hidden = n <= 0; acctPip.textContent = topTxt; }
}

function fmtNotifAgo(unixSecs) {
  const ts = Number(unixSecs) || 0;
  if (!ts) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

async function loadNotifications(silent = true) {
  if (!state?.active_account?.id) return;
  try {
    const res = await api('/api/notifications');
    if (res && res.ok) {
      notifState = {
        notifications: Array.isArray(res.notifications) ? res.notifications : [],
        unread_count: Number(res.unread_count) || 0,
        loaded: true,
      };
      updateNotifBadges(notifState.unread_count);
      if (curTab === 'profile' && profFold === 'notifs') renderNotificationsPane();
    }
  } catch (e) {
    if (!silent) console.warn('[Sango] Notifications fetch failed', e);
  }
}

async function markNotificationRead(id = '', all = false) {
  try {
    const res = await api('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify(all ? { all: true } : { id }),
    });
    if (res && res.ok) {
      notifState.notifications = Array.isArray(res.notifications) ? res.notifications : notifState.notifications;
      notifState.unread_count = Number(res.unread_count) || 0;
      notifState.loaded = true;
      updateNotifBadges(notifState.unread_count);
      if (curTab === 'profile' && profFold === 'notifs') renderNotificationsPane();
    }
  } catch {}
}

function renderNotificationsPane() {
  const listEl = $('#prof-notifs-list');
  const subEl = $('#prof-notifs-sub');
  const markBtn = $('#prof-notifs-mark-all');
  if (!listEl) return;

  $$('#prof-notifs-filters [data-nf-filter]').forEach(b => {
    const on = b.dataset.nfFilter === notifFilter;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });

  const all = notifState.notifications || [];
  const unreadCnt = notifState.unread_count || 0;
  if (subEl) {
    subEl.textContent = unreadCnt > 0
      ? `${unreadCnt} unread notification${unreadCnt === 1 ? '' : 's'}`
      : (all.length ? `All caught up · ${all.length} recent` : 'All caught up');
  }
  if (markBtn) markBtn.hidden = unreadCnt <= 0;

  const shown = all.filter(it => {
    if (notifFilter === 'unread') return !it.read;
    if (notifFilter === 'social') return it.kind === 'dm' || it.kind === 'game';
    if (notifFilter === 'system') return it.kind === 'anki_patch' || it.kind === 'card_clone' || it.kind === 'system' || it.kind === 'rank';
    return true;
  });

  if (!shown.length) {
    listEl.innerHTML = `<div class="sub-empty-box" style="margin-top:8px">${notifFilter === 'unread' ? 'No unread notifications — you’re all caught up.' : 'No notifications yet.'}</div>`;
    return;
  }

  const kindMeta = k => {
    if (k === 'game') return { tag: 'Game', col: '#A78BFA', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="4"/><path d="M6 12h4M8 10v4"/><circle cx="15.5" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="18" cy="13" r="1" fill="currentColor" stroke="none"/></svg>' };
    if (k === 'anki_patch') return { tag: 'Audio Sync', col: '#34D399', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>' };
    if (k === 'card_clone') return { tag: 'Card', col: '#38BDF8', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="14" height="14" rx="2.5"/><path d="M7 6V4.5A1.5 1.5 0 0 1 8.5 3H19.5A1.5 1.5 0 0 1 21 4.5V15.5A1.5 1.5 0 0 1 19.5 17H17"/></svg>' };
    return { tag: 'DM', col: '#F59E0B', icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>' };
  };

  listEl.innerHTML = shown.map(it => {
    const km = kindMeta(it.kind);
    const col = it.actor_color || km.col;
    const init = esc(((it.actor_name || 'S').trim()[0] || 'S').toUpperCase());
    const avHtml = it.actor_avatar
      ? `<div class="prof-nf-av" style="--nf-c:${esc(col)}"><img src="${esc(it.actor_avatar)}" alt="" onerror="this.remove()"></div>`
      : (it.actor_id
          ? `<div class="prof-nf-av is-init" style="--nf-c:${esc(col)}">${init}</div>`
          : `<div class="prof-nf-av is-ic" style="--nf-c:${esc(col)}">${km.icon}</div>`);
    return `<button type="button" class="prof-notif-card${it.read ? '' : ' is-unread'}" data-nf-id="${esc(it.id)}" data-nf-tab="${esc(it.action_tab || '')}" data-nf-peer="${esc(it.action_peer_id || '')}">
      ${avHtml}
      <div class="prof-nf-body">
        <div class="prof-nf-top">
          <span class="prof-nf-title">${esc(it.title || 'Notification')}</span>
          <span class="prof-nf-time">${esc(fmtNotifAgo(it.created_at))}</span>
        </div>
        ${it.body ? `<div class="prof-nf-msg jp">${esc(it.body)}</div>` : ''}
        <div class="prof-nf-meta">
          <span class="prof-nf-tag" style="--nf-c:${esc(km.col)}">${esc(km.tag)}</span>
          ${it.read ? '' : '<span class="prof-nf-new">New</span>'}
        </div>
      </div>
      ${it.read ? '' : '<span class="prof-nf-dot" aria-label="Unread"></span>'}
    </button>`;
  }).join('');

  listEl.querySelectorAll('.prof-notif-card').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.nfId || '';
      const tab = btn.dataset.nfTab || '';
      const peer = btn.dataset.nfPeer || '';
      if (id) markNotificationRead(id, false);
      if (tab === 'dms') {
        if (peer) { dmActivePeerId = peer; compareTargetId = peer; viewingProfileId = peer; markDmRead(peer); }
        profFold = 'dms';
        renderMyProfilePane();
      } else if (tab === 'profile' && peer) {
        viewingProfileId = peer;
        profFold = 'stats';
        renderMyProfilePane();
      } else if (tab === 'arena') {
        profFold = 'arena';
        renderMyProfilePane();
      } else if (tab === 'cards') {
        setTab('cards');
      }
    };
  });
}

function buildMyPresencePayload() {
  if (activeMediaSource === 'local' && currentTrack && !audio.paused) {
    const isAud = localAudioOnly || !isVideoFilename(currentTrack.ep?.filename);
    return {
      activity: isAud ? 'listening' : 'watching',
      title: `${currentTrack.anime.title} · EP ${pad(currentTrack.ep.number)}`,
      source_kind: 'anime',
      source_id: currentTrack.anime.id,
      episode_id: currentTrack.ep.id,
    };
  }
  if (activeMediaSource === 'yt' && ytCurrentVideo && ytAdapter.isPlaying()) {
    return {
      activity: ytAudioOnly ? 'listening' : 'watching',
      title: ytCurrentVideo.title || 'ImmersionTube',
      source_kind: 'youtube',
      source_id: ytCurrentVideo.id,
      episode_id: '',
    };
  }
  if (curTab === 'cards') return { activity: 'mining', title: 'Card Studio', source_kind: '', source_id: '', episode_id: '' };
  if (isVocabPlaygroundVisible()) return { activity: 'calibrating', title: 'Word Playground', source_kind: '', source_id: '', episode_id: '' };
  return { activity: 'online', title: 'Browsing Sango', source_kind: '', source_id: '', episode_id: '' };
}

async function pingMyPresence() {
  if (!state.active_account?.id) return;
  try {
    const res = await api('/api/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildMyPresencePayload()),
    });
    if (res.presences) presenceMap = res.presences;
    if (res.party_rooms) partyRoomsMap = res.party_rooms;
    if (res.now_unix) presenceNowUnix = res.now_unix;
    if (Array.isArray(res.party_incoming) && res.party_incoming.length && typeof handleIncomingWatchParty === 'function') {
      handleIncomingWatchParty(res.party_incoming);
    }
    renderFriendsRoster();
  } catch {}
}

let _lastNotifPollMs = 0;
async function refreshDmUnreadBadge(forceFull = false) {
  try {
    const qs = (!forceFull && dmLiveVer > 0 && dmState) ? `?if_ver=${encodeURIComponent(dmLiveVer)}` : '';
    const res = await api(`/api/dms${qs}`);
    if (res.presences) presenceMap = res.presences;
    if (res.party_rooms) partyRoomsMap = res.party_rooms;
    if (res.now_unix) presenceNowUnix = res.now_unix;
    if (res.unchanged) {
      const nowMs = Date.now();
      if (nowMs - _lastNotifPollMs > 30000) {
        _lastNotifPollMs = nowMs;
        loadNotifications(true);
      }
      return;
    }
    dmState = res;
    if (res.ver) dmLiveVer = res.ver;
    updateDmUnreadBadge(res.unread_total || 0);
    renderFriendsRoster();
    if (curTab === 'profile' && profFold === 'dms') renderDmsView(true);
    _lastNotifPollMs = Date.now();
    loadNotifications(true);
  } catch {}
}
setTimeout(() => { _lastNotifPollMs = Date.now(); loadNotifications(true); }, 1800);
setInterval(() => {
  if (document.visibilityState === 'visible') {
    pingMyPresence();
    refreshDmUnreadBadge(false);
  }
}, 10000);
audio.addEventListener('play', () => pingMyPresence());
audio.addEventListener('pause', () => pingMyPresence());

function formatPresenceStatus(acctId) {
  const p = presenceMap[acctId];
  const room = partyRoomsMap?.[acctId] && partyRoomsMap[acctId].count >= 2 ? partyRoomsMap[acctId] : null;
  if (room) {
    const joinObj = room.source_id
      ? { source_kind: room.source_kind, source_id: room.source_id, episode_id: room.episode_id || '', title: room.title || '' }
      : (p && p.source_id ? p : null);
    const titleStr = room.title || p?.title || 'Watch Party';
    return {
      cls: 'live',
      dot: 'live',
      text: `Party of ${room.count} · ${titleStr}`,
      joinable: joinObj,
      partyRoom: room,
    };
  }
  if (!p || !p.updated_unix) return { cls: '', dot: '', text: 'Offline', joinable: null, partyRoom: null };
  const age = Math.max(0, (presenceNowUnix || Math.floor(Date.now() / 1000)) - p.updated_unix);
  if (age > 75) {
    const mins = Math.max(1, Math.round(age / 60));
    const ago = mins < 60 ? `${mins}m ago` : `${Math.round(mins / 60)}h ago`;
    return { cls: '', dot: '', text: `Last seen ${ago}`, joinable: null, partyRoom: null };
  }
  if (p.activity === 'watching') {
    return { cls: 'live', dot: 'live', text: `Watching ${p.title || 'video'}`, joinable: p.source_id ? p : null, partyRoom: null };
  }
  if (p.activity === 'listening') {
    return { cls: 'live', dot: 'live', text: `Listening to ${p.title || 'audio'}`, joinable: p.source_id ? p : null, partyRoom: null };
  }
  if (p.activity === 'mining') return { cls: 'busy', dot: 'busy', text: 'Mining Anki Cards', joinable: null, partyRoom: null };
  if (p.activity === 'calibrating') return { cls: 'busy', dot: 'busy', text: 'Calibrating Vocab', joinable: null, partyRoom: null };
  return { cls: '', dot: 'online', text: 'Online', joinable: null, partyRoom: null };
}

function renderFriendsRoster() {
  if (typeof navDragActive !== 'undefined' && navDragActive) return;
  const nav = $('#main-nav');
  const peerTray = $('#nav-group-peers') || $('#nav-zone-top');
  if (!nav || !peerTray) return;
  const me = state.active_account;
  const acctById = Object.fromEntries((state.accounts || []).map(a => [a.id, a]));
  const peers = dmState?.peers || (state.accounts || []).filter(a => a.id !== me?.id);
  const peerIds = new Set(peers.map(p => p.id));

  // Remove stale friend buttons for deleted/switched accounts
  nav.querySelectorAll('[data-fr-peer]').forEach(btn => {
    if (!peerIds.has(btn.dataset.frPeer)) btn.remove();
  });

  const todayYmd = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();

  // Update or insert each friend PFP directly as a draggable [data-nav-id="friend:<id>"] nav item inside #nav-group-peers!
  peers.forEach(p => {
    const navId = `friend:${p.id}`;
    const st = formatPresenceStatus(p.id);
    const unread = dmState?.unread_by_peer?.[p.id] || 0;
    const isSel = curTab === 'profile' && (
      (profFold === 'stats' && viewingProfileId === p.id) ||
      (profFold === 'dms' && dmActivePeerId === p.id)
    );
    const acctRec = acctById[p.id];
    const kc = Number(acctRec?.known_count ?? p.known_count ?? 0);
    const rk = computeImmersionRank(kc);
    const pCol = p.avatar_color || '#6366F1';
    const fallbackTodaySecs = Math.round((Number(acctRec?.recent_daily_mins?.[todayYmd]) || 0) * 60);
    const todaySecs = typeof p.today_secs === 'number' ? p.today_secs : fallbackTodaySecs;
    const showDailyOv = todaySecs > 0 || st.dot === 'live';
    const dailyTxt = showDailyOv && typeof fmtCompactSession === 'function' ? fmtCompactSession(todaySecs) : '';
    const todayTip = todaySecs > 0 && typeof fmtHuman === 'function' ? ` · ${fmtHuman(todaySecs)} today` : '';
    const room = st.partyRoom;
    const partyWho = room && Array.isArray(room.member_names) ? ` (${room.member_names.join(', ')})` : '';
    const tip = `${p.display_name || p.username} (${rk.jp})${todayTip} · ${st.text}${partyWho} · Drag to rearrange`;
    let btn = nav.querySelector(`[data-nav-id="${CSS.escape(navId)}"]`);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.frPeer = p.id;
      btn.dataset.navId = navId;
      btn.dataset.navGroup = 'peer';
      peerTray.appendChild(btn);
    }
    btn.dataset.navGroup = 'peer';
    btn.className = `fr-card${isSel ? ' on' : ''}${st.dot === 'live' ? ' is-live' : ''}`;
    btn.style.setProperty('--f-col', pCol);
    btn.title = tip;
    btn.setAttribute('aria-label', tip);
    btn.innerHTML = `
      <div class="fr-av-wrap">
        ${renderCompareAvatarHtml(p, 'fr-av')}
        ${showDailyOv ? `<span class="acct-live-ov fr-live-ov${st.dot === 'live' ? ' is-live' : ''}">${esc(dailyTxt)}</span>` : ''}
        <span class="fr-dot ${st.dot}"></span>
        ${room && room.count >= 2 ? `<span class="fr-party-pip" title="Watch Party of ${room.count}">${room.count}</span>` : ''}
        ${unread > 0 ? `<span class="fr-card-badge">${unread > 99 ? '99+' : unread}</span>` : ''}
      </div>`;
  });

  if (typeof applyMingoBarOrder === 'function') applyMingoBarOrder();
}

async function loadFriendsHub() {
  pingMyPresence();
  try {
    dmState = await api('/api/dms');
    if (dmState.presences) presenceMap = dmState.presences;
    if (dmState.party_rooms) partyRoomsMap = dmState.party_rooms;
    if (dmState.now_unix) presenceNowUnix = dmState.now_unix;
    updateDmUnreadBadge(dmState.unread_total || 0);
    const peers = dmState.peers || [];
    if (!dmActivePeerId || !peers.some(p => p.id === dmActivePeerId)) {
      dmActivePeerId = compareTargetId && peers.some(p => p.id === compareTargetId) ? compareTargetId : (peers[0]?.id || '');
    }
    compareTargetId = dmActivePeerId;
  } catch {}
  renderFriendsHub();
  if (isFrChatVisible() && dmActivePeerId && (dmState?.unread_by_peer?.[dmActivePeerId] || 0) > 0) {
    markDmRead(dmActivePeerId);
  }
  if (isFrCmpVisible() && dmActivePeerId) {
    loadCompareView(dmActivePeerId, false);
  }
}

let profFold = 'stats';          // 'stats' | 'arena'
let profDeepTab = 'history';     // 'history' | 'cards' | 'words'
let profDeepQuery = '';
let viewingProfileId = '';       // '' = active logged-in user; else peer account id
let profPeerWordSubTab = 'known';
const profPublicCache = new Map(); // acctId -> { data, ts }
let profCardAudio = null;

function fmtHoursShort(s) {
  const m = Math.round((Number(s) || 0) / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

function fmtHour12(hr) {
  const h = ((Number(hr) || 0) % 24 + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

async function fetchPublicProfileData(acctId, force = false) {
  if (!acctId) return null;
  const cached = profPublicCache.get(acctId);
  if (!force && cached && (Date.now() - cached.ts) < 20000) return cached.data;
  try {
    const data = await api(`/api/profile/public?id=${encodeURIComponent(acctId)}`);
    if (data && data.ok) {
      profPublicCache.set(acctId, { data, ts: Date.now() });
      return data;
    }
  } catch {}
  return cached ? cached.data : null;
}

function renderProfileHeroContent(acc, rk, gradeObj, stats, knownN, learningN, cardsTotal) {
  const heroWrap = $('#prof-hero');
  const hero = $('#fr-prof-hero');
  const bgEl = $('#prof-hero-bg');
  const imgEl = $('#prof-hero-img');
  const pane = $('#home-profile-sec');
  if (!hero || !acc) return;
  const col = acc.avatar_color || '#F59E0B';
  if (pane) pane.style.setProperty('--me-col', col);
  if (heroWrap) heroWrap.style.setProperty('--me-col', col);

  if (imgEl && bgEl) {
    const bgUrl = acc.background_url
      ? acc.background_url
      : (typeof CR_DEFAULT_BG !== 'undefined' ? CR_DEFAULT_BG : '');
    if (bgUrl) {
      if (imgEl.dataset.bgUrl !== bgUrl) {
        imgEl.dataset.bgUrl = bgUrl;
        imgEl.hidden = false;
        imgEl.src = bgUrl;
        imgEl.alt = (acc.display_name || acc.username || 'Profile') + ' background';
        imgEl.onerror = () => { imgEl.hidden = true; };
      } else {
        imgEl.hidden = false;
      }
    } else {
      imgEl.dataset.bgUrl = '';
      imgEl.hidden = true;
    }
  }

  const rkJp = rk?.full_title || `${rk?.jp || ''}${rk?.sub ? ' ' + rk.sub : ''}`.trim();
  const isDan = /段|皆伝/.test(rkJp);
  const toNext = rk?.to_next || 0;
  const grBadgeHtml = gradeObj
    ? renderAuraGradePill(gradeObj.grade, gradeObj.score, gradeObj.color, `Weekly Immersion Score Grade (${gradeObj.score} pts · ${gradeObj.label || ''})`)
    : '';
  const isMeHero = !!(state.active_account && acc.id === state.active_account.id);
  const editOrbHtml = isMeHero
    ? `<button type="button" class="prof-hero-orb prof-hero-edit-orb" id="fr-prof-edit-btn" title="Edit Profile" aria-label="Edit Profile"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg></button>`
    : '';
  hero.innerHTML = `
    <div class="prof-hero-id">
      ${renderCompareAvatarHtml(acc, 'prof-hero-av')}
      <div class="prof-hero-titles">
        <div class="prof-hero-name-row">
          <h1 class="hero-title-fb prof-hero-name">${esc(acc.display_name || acc.username)}</h1>
          <span class="rank-pill prof-hero-rank${isDan ? ' is-dan' : ''}" style="--rk-c:${esc(rk?.color || '#38BDF8')}">${esc(rkJp)}</span>
          ${grBadgeHtml}
        </div>
        <div class="prof-hero-sub">${knownN.toLocaleString()}語${toNext > 0 ? ` · あと${toNext.toLocaleString()}語` : ''}${rk?.subtitle ? ` · ${esc(rk.subtitle)}` : (rk?.desc ? ` · ${esc(rk.desc)}` : '')}</div>
        <div class="rank-bar-track prof-hero-bar"><div class="rank-bar-fill" style="width:${rk?.pct || 0}%;background:${esc(rk?.color || '#38BDF8')}"></div></div>
      </div>
      ${editOrbHtml}
    </div>
    <div class="home-prof-stats prof-hero-stats">
      <span class="home-stat-chip"><small>Total</small>${fmtHoursShort(stats?.total_secs || 0)}</span>
      <span class="home-stat-chip"><small>Today</small>${fmtHoursShort(stats?.today_secs || 0)}</span>
      <span class="home-stat-chip"><small>Streak</small>${Number(stats?.streak_days || 0)}d</span>
      <span class="home-stat-chip"><small>Known</small>${knownN.toLocaleString()}</span>
      <span class="home-stat-chip"><small>Learning</small>${learningN.toLocaleString()}</span>
      ${cardsTotal > 0 ? `<span class="home-stat-chip"><small>Cards</small>${cardsTotal.toLocaleString()}</span>` : ''}
    </div>`;
}

function renderAuraGradePill(grade, score, color, title = '', extraStyle = '') {
  const g = String(grade || 'C');
  const col = color || '#F59E0B';
  return `<span class="prof-grade-pill" data-grade="${esc(g)}" style="--gr-c:${esc(col)}${extraStyle ? ';' + extraStyle : ''}"${title ? ` title="${esc(title)}"` : ''}><span class="gr-glyph">${esc(g)}</span>${score != null ? `<small>${score}</small>` : ''}</span>`;
}

function renderProfileBento(pub) {
  const hmCard = $('#prof-bento-heatmap');
  const grCard = $('#prof-bento-grade');
  if (!hmCard || !grCard) return;
  if (!pub) {
    hmCard.innerHTML = `<div class="prof-bento-loading">Loading 90-day immersion heatmap…</div>`;
    grCard.innerHTML = `<div class="prof-bento-loading">Computing Weekly Immersion Score Grade…</div>`;
    return;
  }
  const st = pub.stats || {};
  const hm = pub.heatmap_90d || [];
  const active90 = hm.filter(d => d.secs >= 30).length;
  const animeS = Number(st.anime_secs || 0);
  const ytS = Number(st.yt_secs || 0);
  const totSrc = Math.max(1, animeS + ytS);
  const animePct = Math.round((animeS / totSrc) * 100);
  const ytPct = (animeS + ytS) > 0 ? (100 - animePct) : 0;

  hmCard.innerHTML = `
    <div class="prof-bento-hd">
      <span class="prof-bento-title">6-Month Immersion Heatmap</span>
      <span class="prof-bento-sub">${active90} active days · ${fmtHoursShort(st.week_secs || 0)} last 7d</span>
    </div>
    <div class="prof-hm-wrap">
      <div class="prof-hm-grid">
        ${hm.map(d => `<span class="prof-hm-cell lv-${d.level || 0}" title="${esc(d.date)} · ${d.secs ? fmtHoursShort(d.secs) : 'No immersion'}${d.sessions ? ` (${d.sessions} session${d.sessions === 1 ? '' : 's'})` : ''}"></span>`).join('')}
      </div>
      <div class="prof-hm-foot">
        <span>26 weeks ago → Today</span>
        <span class="prof-hm-legend">Less <i class="prof-hm-cell lv-0"></i><i class="prof-hm-cell lv-1"></i><i class="prof-hm-cell lv-2"></i><i class="prof-hm-cell lv-3"></i><i class="prof-hm-cell lv-4"></i> More</span>
      </div>
    </div>
    <div class="prof-split-box">
      <div class="prof-split-lbls">
        <span>Anime ${animePct}% (${fmtHoursShort(animeS)})</span>
        <span>ImmersionTube ${ytPct}% (${fmtHoursShort(ytS)})</span>
      </div>
      <div class="prof-split-track">
        <div class="prof-split-anime" style="width:${animePct}%"></div>
        <div class="prof-split-yt" style="width:${ytPct}%"></div>
      </div>
    </div>
    <div class="prof-mini-metrics">
      <span class="prof-mini-pill"><b>${Number(st.kanji_known || 0).toLocaleString()}</b>Kanji</span>
      <span class="prof-mini-pill"><b>${Number(st.session_count || 0).toLocaleString()}</b>Sessions</span>
      <span class="prof-mini-pill"><b>${fmtHoursShort(st.avg_session_secs || 0)}</b>Avg Session</span>
      <span class="prof-mini-pill"><b>${Number(st.episodes_completed || 0).toLocaleString()}</b>Eps Done</span>
      ${st.game_played > 0 ? `<span class="prof-mini-pill"><b>${st.game_wins}W/${st.game_played}</b>Word Games</span>` : ''}
    </div>`;

  const gr = pub.grade || { score: 0, grade: 'D', color: '#64748B', label: 'Idle', breakdown: {} };
  const bd = gr.breakdown || {};
  const pctBar = (v, max) => Math.min(100, Math.round(((Number(v) || 0) / Math.max(1, max)) * 100));
  const hrs = Array.isArray(pub.hour_buckets) && pub.hour_buckets.length === 24 ? pub.hour_buckets : new Array(24).fill(0);
  const maxHr = Math.max(1, ...hrs);
  const peakHr = Number(st.peak_hour ?? 20);

  grCard.innerHTML = `
    <div class="prof-bento-hd">
      <span class="prof-bento-title">Weekly Immersion Score Grade</span>
      <span class="prof-bento-sub" style="color:${esc(gr.color || '#F59E0B')}">${esc(gr.label || '')}</span>
    </div>
    <div class="prof-grade-top" style="--gr-c:${esc(gr.color || '#F59E0B')}">
      <div class="prof-grade-crest" data-grade="${esc(gr.grade || 'C')}">
        <span class="prof-grade-ltr">${esc(gr.grade || 'C')}</span>
        <span class="prof-grade-num">${gr.score || 0} pts</span>
      </div>
      <div class="prof-grade-bars">
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>7d Immersion Hours (${bd.hours_7d || 0}h)</span><span>${bd.hours_pts || 0} / ${bd.hours_max || 50}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.hours_pts, bd.hours_max || 50)}%;background:#F59E0B"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>Streak Consistency (${bd.streak_days || 0}d)</span><span>${bd.streak_pts || 0} / ${bd.streak_max || 20}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.streak_pts, bd.streak_max || 20)}%;background:#34D399"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>7d Growth (+${bd.words_7d || 0}w · ${bd.cards_7d || 0} cards)</span><span>${bd.growth_pts || 0} / ${bd.growth_max || 20}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.growth_pts, bd.growth_max || 20)}%;background:#38BDF8"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>Vocab Rank Bonus</span><span>${bd.rank_pts || 0} / ${bd.rank_max || 10}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.rank_pts, bd.rank_max || 10)}%;background:#A78BFA"></div></div>
        </div>
      </div>
    </div>
    <div class="prof-rhythm-box">
      <div class="prof-bento-hd">
        <span class="prof-bento-title" style="font-size:11px">24-Hour Immersion Rhythm</span>
        <span class="prof-bento-sub">Peak: ${fmtHour12(peakHr)}</span>
      </div>
      <div class="prof-hr-bars">
        ${hrs.map((v, hr) => {
          const hPct = v > 0 ? Math.max(12, Math.round((v / maxHr) * 100)) : 7;
          const cls = v > 0 ? (hr === peakHr ? 'peak' : 'active') : '';
          return `<span class="prof-hr-bar ${cls}" style="height:${hPct}%" title="${fmtHour12(hr)} · ${fmtHoursShort(v)}"></span>`;
        }).join('')}
      </div>
      <div class="prof-hr-axis"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>11 PM</span></div>
    </div>`;
}

function renderProfilePeerHistory(pub) {
  const hList = $('#h-list');
  if (!hList) return;
  const q = (profDeepQuery || '').trim().toLowerCase();
  const rowsSrc = q
    ? (pub?.history || []).filter(h =>
        (h.anime_title || '').toLowerCase().includes(q)
        || (h.episode_title || '').toLowerCase().includes(q)
      )
    : (pub?.history || []);
  if (!rowsSrc.length) {
    hList.innerHTML = `<div class="sub-empty-box">${q ? `No watch history matched “${esc(profDeepQuery)}”.` : 'No watch history logged yet.'}</div>`;
    return;
  }
  const groups = new Map(), todayKey = new Date().toDateString(), yestKey = new Date(Date.now() - 864e5).toDateString();
  for (const h of rowsSrc) {
    const d = new Date(h.started_at), key = d.toDateString();
    const label = key === todayKey ? 'Today' : (key === yestKey ? 'Yesterday' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    if (!groups.has(key)) groups.set(key, { key, label, secs: 0, rows: [] });
    const g = groups.get(key); g.secs += h.duration_secs; g.rows.push(h);
  }
  hList.innerHTML = [...groups.values()].map(g => `
    <div class="day-lbl"><span>${esc(g.label)} <span style="opacity:.6;font-weight:500">· ${g.rows.length}</span></span><span>${fmtHuman(g.secs)}</span></div>
    <div class="wa-grid">
      ${g.rows.map(h => {
        const isYt = h.anime_id === 'yt';
        const a = isYt ? null : getAnime(h.anime_id);
        const fallbackCover = a?.has_cover ? coverUrl(a) : '';
        const bgSrc = isYt
          ? `https://i.ytimg.com/vi/${encodeURIComponent(h.episode_id)}/hqdefault.jpg`
          : (h.episode_id ? `/api/thumb/${encodeURIComponent(h.anime_id)}/${encodeURIComponent(h.episode_id)}` : fallbackCover);
        const tStr = h.started_at ? new Date(h.started_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
        return `<article class="wa-card" data-wa-open="${isYt ? 'yt' : 'anime'}" data-wa-aid="${esc(h.anime_id)}" data-wa-eid="${esc(h.episode_id)}" data-wa-title="${esc(h.episode_title)}" data-wa-ch="${esc((h.anime_title || '').replace(/^YT\s*·\s*/i, ''))}">
          <div class="wa-art">${bgSrc ? `<img src="${bgSrc}" alt="" loading="lazy" onerror="${fallbackCover ? `this.onerror=null;this.src='${esc(fallbackCover)}'` : 'this.style.display=\'none\''}">` : ''}</div>
          <div class="wa-vignette"></div>
          <div class="wa-top"><div class="wa-top-l"></div><div class="wa-top-r"><span class="wa-dur">${fmtClock(h.duration_secs)}</span></div></div>
          <div class="wa-tray">
            <div class="wa-title">${esc(h.episode_title)}</div>
            <div class="wa-sub">${esc(h.anime_title)}${tStr ? ` · ${tStr}` : ''}</div>
          </div>
        </article>`;
      }).join('')}
    </div>`).join('');
  $$('.wa-card', hList).forEach(card => card.onclick = () => {
    if (card.dataset.waOpen === 'yt') {
      openYtVideo({ id: card.dataset.waEid, title: card.dataset.waTitle || '', channel: card.dataset.waCh || '' });
    } else if (card.dataset.waAid) {
      playAnime(card.dataset.waAid, card.dataset.waEid || null);
      setTab('subs');
    }
  });
}

function renderProfileCardsShowcase(pub) {
  const grid = $('#prof-cards-grid');
  if (!grid) return;
  const isMe = !pub || pub.is_me;
  const srcCards = (pub && Array.isArray(pub.cards)) ? pub.cards : (typeof mingoCards !== 'undefined' ? mingoCards : []);
  const q = (profDeepQuery || '').trim().toLowerCase();
  const shown = q
    ? srcCards.filter(c =>
        (c.target_word || '').toLowerCase().includes(q)
        || (c.reading || '').toLowerCase().includes(q)
        || (c.sentence || '').toLowerCase().includes(q)
        || (c.source_title || '').toLowerCase().includes(q)
      )
    : srcCards;

  if (!shown.length) {
    grid.innerHTML = `<div class="sub-empty-box" style="grid-column:1/-1">${q ? `No cards matched “${esc(profDeepQuery)}”.` : 'No mined cards yet — click + on any subtitle line to forge your first card!'}</div>`;
    return;
  }
  const ownerId = pub?.account?.id || state.active_account?.id || '';
  grid.innerHTML = shown.slice(0, 60).map(c => {
    const firstDef = (c.definitions && c.definitions[0]) || null;
    const gloss = firstDef ? ((firstDef.english || firstDef.mono || '').replace(/\s+/g, ' ').trim()) : '';
    const reading = c.reading || firstDef?.reading || '';
    const imgUrl = c.image_url || '';
    const audUrl = c.audio_url || '';
    return `<article class="prof-card-tile">
      <div class="prof-card-media">
        ${imgUrl ? `<img src="${esc(imgUrl)}" alt="" loading="lazy" onerror="this.remove()">` : `<div class="prof-card-media-fb jp">${esc((c.target_word || '語').slice(0, 2))}</div>`}
        ${audUrl ? `<button type="button" class="prof-card-audio-orb" data-pcard-audio="${esc(audUrl)}" title="Play sentence audio" aria-label="Play audio"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg></button>` : ''}
      </div>
      <div class="prof-card-body">
        <div class="prof-card-top">
          <div><span class="prof-card-word jp tok" data-word="${esc(c.target_word || '')}" data-surf="${esc(c.target_word || '')}" data-autoign="0">${esc(c.target_word || 'Card')}</span>${reading && reading !== c.target_word ? `<span class="prof-card-rd jp">${esc(reading)}</span>` : ''}</div>
          ${c.anki_synced ? `<span style="font-size:10px;font-weight:800;color:#34D399">ANKI ✓</span>` : ''}
        </div>
        ${c.sentence ? `<div class="prof-card-sent jp">${esc(c.sentence)}</div>` : ''}
        ${gloss ? `<div class="prof-card-gloss">${esc(gloss)}</div>` : ''}
        <div class="prof-card-ft">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.source_title || 'Sango')}</span>
          ${isMe
            ? `<button type="button" class="prof-card-act" data-pcard-edit="${esc(c.id)}">Edit in Studio</button>`
            : `<button type="button" class="prof-card-act" data-pcard-clone="${esc(c.id)}" data-pcard-owner="${esc(ownerId)}">+ Clone Card</button>`}
        </div>
      </div>
    </article>`;
  }).join('');

  grid.querySelectorAll('[data-pcard-audio]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      const src = btn.dataset.pcardAudio;
      if (!src) return;
      try {
        if (profCardAudio) { profCardAudio.pause(); }
        profCardAudio = new Audio(src);
        profCardAudio.play().catch(() => {});
      } catch {}
    };
  });
  grid.querySelectorAll('[data-pcard-edit]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      if (typeof selectedCardId !== 'undefined') selectedCardId = btn.dataset.pcardEdit;
      setTab('cards');
      if (typeof renderCardsStudio === 'function') renderCardsStudio(true);
    };
  });
  grid.querySelectorAll('[data-pcard-clone]').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      btn.disabled = true; btn.textContent = 'Cloning…';
      try {
        const res = await api('/api/cards/clone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from_account: btn.dataset.pcardOwner, card_id: btn.dataset.pcardClone }),
        });
        if (res.card && typeof mingoCards !== 'undefined') {
          mingoCards = [res.card, ...mingoCards.filter(x => x.id !== res.card.id)];
          if (typeof syncCardsNavBadge === 'function') syncCardsNavBadge(true);
        }
        if (res.vocab) { loadVocabFromState(res.vocab, res.vocab_rev); refreshVocabHighlights(); }
        btn.textContent = 'Cloned ✓';
        toast('Card cloned into your Card Creator!');
      } catch (err) {
        btn.disabled = false; btn.textContent = '+ Clone Card';
        toast(err.message || 'Clone failed', true);
      }
    };
  });
}

function renderProfilePeerWords(pub) {
  const listEl = $('#vp-word-list');
  if (!listEl || !pub) return;
  const pri = pub.priority_words || [];
  const lrn = pub.learning_words || [];
  const kn = pub.known_words || [];
  if ($('#vp-tab-pri')) { $('#vp-tab-pri').textContent = `Priority (${pri.length})`; $('#vp-tab-pri').classList.toggle('on', profPeerWordSubTab === 'priority'); }
  if ($('#vp-tab-lrn')) { $('#vp-tab-lrn').textContent = `Learning (${lrn.length})`; $('#vp-tab-lrn').classList.toggle('on', profPeerWordSubTab === 'learning'); }
  if ($('#vp-tab-kn')) { $('#vp-tab-kn').textContent = `Known (${kn.length})`; $('#vp-tab-kn').classList.toggle('on', profPeerWordSubTab === 'known'); }
  const q = (profDeepQuery || '').trim().toLowerCase();
  const src = profPeerWordSubTab === 'priority' ? pri : (profPeerWordSubTab === 'learning' ? lrn : kn);
  const shown = q ? src.filter(w => w.toLowerCase().includes(q)) : src;
  if (!shown.length) {
    listEl.innerHTML = `<div class="sub-empty-box">${q ? `No words matched “${esc(profDeepQuery)}”.` : 'Empty'}</div>`;
    return;
  }
  const lim = 360;
  listEl.innerHTML = shown.slice(0, lim).map(w => {
    const mine = vocab.known.has(w) ? 'st-known' : (vocab.learning.has(w) ? 'st-learning' : 'st-unknown');
    return `<span class="h-word-chip tok ${mine}" data-word="${esc(w)}" data-surf="${esc(w)}" data-autoign="0">${esc(w)}</span>`;
  }).join('') + (shown.length > lim ? `<div style="width:100%;font-size:11.5px;color:var(--faint);padding-top:8px">Showing ${lim} of ${shown.length.toLocaleString()} words — use the filter bar to narrow down.</div>` : '');
}

function syncProfileDeepPanes(pub) {
  const isMe = !pub || pub.is_me;
  const histCnt = isMe ? (state.history || []).length : (pub.history || []).length;
  const cardsCnt = (pub && typeof pub.stats?.cards_count === 'number')
    ? pub.stats.cards_count
    : Object.values(state.anki_card_counts || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const wordsCnt = isMe ? vocab.known.size : Number(pub.stats?.known_count || 0);
  if ($('#prof-cnt-history')) $('#prof-cnt-history').textContent = String(histCnt);
  if ($('#prof-cnt-cards')) $('#prof-cnt-cards').textContent = String(cardsCnt);
  if ($('#prof-cnt-words')) $('#prof-cnt-words').textContent = wordsCnt.toLocaleString();

  $$('#prof-deep-tabs [data-prof-deep]').forEach(b => {
    b.classList.toggle('on', b.dataset.profDeep === profDeepTab);
  });
  if ($('#prof-deep-history')) $('#prof-deep-history').hidden = profDeepTab !== 'history';
  if ($('#prof-deep-cards')) $('#prof-deep-cards').hidden = profDeepTab !== 'cards';
  if ($('#prof-deep-words')) $('#prof-deep-words').hidden = profDeepTab !== 'words';

  if (profDeepTab === 'history') {
    if (isMe) renderHistoryView(profDeepQuery);
    else renderProfilePeerHistory(pub);
  } else if (profDeepTab === 'cards') {
    renderProfileCardsShowcase(pub);
  } else {
    if (isMe) {
      if ($('#vp-list-search')) $('#vp-list-search').value = profDeepQuery;
      if (typeof renderVocabPlayground === 'function') renderVocabPlayground();
    } else {
      renderProfilePeerWords(pub);
    }
  }
}

// Competitive Arena 3D engine extracted to src/ui/js/08c_arena3d.js

function renderMyProfilePane() {
  const pane = $('#home-profile-sec');
  const hero = $('#fr-prof-hero');
  if (!pane || !hero) return;
  const me = state.active_account;
  if (!me) return;
  if (viewingProfileId && viewingProfileId === me.id) viewingProfileId = '';
  const isPeer = !!viewingProfileId;
  const targetId = isPeer ? viewingProfileId : me.id;

  // Sync top-level 3-fold Social Homebase switcher (Profile & Peer Compare | DMs | Arena)
  $$('#prof-fold-bar [data-prof-fold]').forEach(b => {
    const on = b.dataset.profFold === profFold;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  const isArena = profFold === 'arena';
  const isDms = profFold === 'dms';
  const isNotifs = profFold === 'notifs';
  const isStats = !isArena && !isDms && !isNotifs;
  const lockArena = isArena && curTab === 'profile';
  const lockDms = isDms && curTab === 'profile';
  document.body.classList.toggle('arena-locked', lockArena);
  document.documentElement.classList.toggle('arena-locked', lockArena);
  document.body.classList.toggle('dms-locked', lockDms);
  document.documentElement.classList.toggle('dms-locked', lockDms);
  if ($('#v-profile')) {
    $('#v-profile').classList.toggle('arena-mode', isArena);
    $('#v-profile').classList.toggle('dms-mode', isDms);
    $('#v-profile').classList.toggle('notifs-mode', isNotifs);
  }
  if ($('#b-notifs')) {
    const onNotifs = curTab === 'profile' && isNotifs;
    $('#b-notifs').setAttribute('aria-selected', String(onNotifs));
    if ($('#b-acct') && curTab === 'profile') $('#b-acct').setAttribute('aria-selected', String(!onNotifs));
  }
  if ($('#prof-hero')) $('#prof-hero').hidden = !isStats;
  if ($('#arena-hero')) $('#arena-hero').hidden = !isArena;
  if (!isArena && typeof stopArenaAtmosphere === 'function') stopArenaAtmosphere();
  if ($('#prof-pane-dms')) $('#prof-pane-dms').hidden = !isDms;
  if ($('#prof-pane-notifs')) $('#prof-pane-notifs').hidden = !isNotifs;
  if ($('#home-profile-sec')) $('#home-profile-sec').hidden = !isStats;
  if ($('#prof-pane-stats')) $('#prof-pane-stats').hidden = !isStats;
  if ($('#prof-pane-arena')) $('#prof-pane-arena').hidden = !isArena;
  if ($('#prof-hero-peer-bar')) $('#prof-hero-peer-bar').hidden = !isPeer;
  if ($('#vp-rank-card')) $('#vp-rank-card').hidden = isPeer;
  if ($('#vp-mono-card') && isPeer) $('#vp-mono-card').hidden = true;
  if ($('#prof-peer-compare-wrap')) $('#prof-peer-compare-wrap').hidden = !isPeer;
  renderFriendsRoster();

  // Keep DM & Compare target synced whenever inspecting a peer so Paper Plane -> DMs opens THEIR thread immediately!
  if (isPeer) {
    dmActivePeerId = targetId;
    compareTargetId = targetId;
  }

  // Immediate hero paint from cached public data or live local state so there is zero blank flash
  const cachedPub = profPublicCache.get(targetId)?.data || null;
  if (!isPeer) {
    const rk = computeImmersionRank(vocab.known.size);
    const cardsTotal = cachedPub?.stats?.cards_count ?? Object.values(state.anki_card_counts || {}).reduce((a, b) => a + (Number(b) || 0), 0);
    renderProfileHeroContent(me, rk, cachedPub?.grade || null, state.stats || {}, vocab.known.size, vocab.learning.size, cardsTotal);
  } else if (cachedPub) {
    renderProfileHeroContent(cachedPub.account, cachedPub.rank, cachedPub.grade, cachedPub.stats, cachedPub.stats?.known_count || 0, cachedPub.stats?.learning_count || 0, cachedPub.stats?.cards_count || 0);
  }

  if (isArena) {
    loadArenaData(false);
  } else if (isNotifs) {
    renderNotificationsPane();
    loadNotifications(false);
  } else if (isDms) {
    // Pick active peer for DMs: prefer currently inspected peer, else existing active peer, else first available peer
    const allPeers = (dmState?.peers || (state.accounts || []).filter(a => a.id !== me.id));
    if (isPeer) dmActivePeerId = targetId;
    if (!dmActivePeerId || !allPeers.some(p => p.id === dmActivePeerId)) {
      dmActivePeerId = allPeers[0]?.id || '';
    }
    if (dmActivePeerId) compareTargetId = dmActivePeerId;
    loadFriendsHub();
  } else {
    renderProfileBento(cachedPub);
    syncProfileDeepPanes(cachedPub);
    if (isPeer && typeof loadCompareView === 'function') {
      const alreadyLoadedSamePeer = !!(compareData && compareData.them && compareData.them.id === targetId && $('#cmp-shell')?.children?.length > 0);
      if (!alreadyLoadedSamePeer) {
        loadCompareView(targetId, false);
      }
    }
    fetchPublicProfileData(targetId, false).then(pub => {
      if (!pub) return;
      const curTarget = viewingProfileId || state.active_account?.id || '';
      if (curTarget !== targetId) return;
      if (pub.is_me) {
        const rk = computeImmersionRank(vocab.known.size);
        renderProfileHeroContent(state.active_account || pub.account, rk, pub.grade, pub.stats || state.stats || {}, vocab.known.size, vocab.learning.size, pub.stats?.cards_count || 0);
      } else {
        renderProfileHeroContent(pub.account, pub.rank, pub.grade, pub.stats, pub.stats?.known_count || 0, pub.stats?.learning_count || 0, pub.stats?.cards_count || 0);
      }
      if (profFold === 'stats') {
        renderProfileBento(pub);
        syncProfileDeepPanes(pub);
      }
    });
  }

  if ($('#fr-prof-switch-btn')) {
    $('#fr-prof-switch-btn').onclick = () => openAccountsModal(false);
  }
  if ($('#prof-peer-back')) {
    $('#prof-peer-back').onclick = () => {
      viewingProfileId = '';
      profDeepQuery = '';
      if ($('#prof-deep-search')) $('#prof-deep-search').value = '';
      renderMyProfilePane();
    };
  }
}

// Delegated Edit Profile handler inside hero spotlight (survives async hero re-renders!)
if ($('#fr-prof-hero')) {
  $('#fr-prof-hero').addEventListener('click', e => {
    if (!e.target.closest('#fr-prof-edit-btn')) return;
    openAccountsModal(false);
    if (typeof openCreateAccountEditor === 'function' && state.active_account) {
      openCreateAccountEditor(state.active_account);
    }
  });
}

// Wire Unified Social Homebase Switcher ([Profile | DMs | Arena] + Persistent Top-Right [Notifications | Switch User])!
if ($('#prof-fold-bar')) {
  $('#prof-fold-bar').addEventListener('click', e => {
    const b = e.target.closest('[data-prof-fold]');
    if (!b) return;
    const next = b.dataset.profFold;
    if (next === 'notifs' && profFold === 'notifs') {
      profFold = 'stats';
    } else {
      profFold = (next === 'arena' || next === 'dms' || next === 'notifs') ? next : 'stats';
    }
    renderMyProfilePane();
  });
}
if ($('#b-notifs')) {
  $('#b-notifs').onclick = () => {
    if (curTab === 'profile' && profFold === 'notifs') {
      profFold = 'stats';
      renderMyProfilePane();
    } else {
      profFold = 'notifs';
      if (curTab !== 'profile') setTab('profile');
      else renderMyProfilePane();
    }
  };
}
if ($('#prof-notifs-filters')) {
  $('#prof-notifs-filters').addEventListener('click', e => {
    const b = e.target.closest('[data-nf-filter]');
    if (!b) return;
    notifFilter = b.dataset.nfFilter || 'all';
    renderNotificationsPane();
  });
}
if ($('#prof-notifs-mark-all')) {
  $('#prof-notifs-mark-all').onclick = () => markNotificationRead('', true);
}
if ($('#prof-deep-tabs')) {
  $('#prof-deep-tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-prof-deep]');
    if (!b) return;
    profDeepTab = b.dataset.profDeep || 'history';
    const targetId = viewingProfileId || state.active_account?.id || '';
    syncProfileDeepPanes(profPublicCache.get(targetId)?.data || null);
  });
}
if ($('#prof-deep-search')) {
  $('#prof-deep-search').addEventListener('input', e => {
    profDeepQuery = e.target.value || '';
    const targetId = viewingProfileId || state.active_account?.id || '';
    syncProfileDeepPanes(profPublicCache.get(targetId)?.data || null);
  });
}
if ($('#vp-pills')) {
  $('#vp-pills').addEventListener('click', e => {
    if (!viewingProfileId) return;
    const b = e.target.closest('[data-vp-tab]');
    if (!b) return;
    e.stopImmediatePropagation();
    profPeerWordSubTab = b.dataset.vpTab || 'known';
    renderProfilePeerWords(profPublicCache.get(viewingProfileId)?.data || null);
  }, true);
}

function syncFriendsLayoutBar() {
  $$('#fr-layout-bar [data-fr-tab]').forEach(btn => {
    const on = btn.dataset.frTab === friendsSubTab;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });
}

function renderFriendsHub() {
  renderFriendsRoster();
  if ($('#fr-chat-pane')) $('#fr-chat-pane').hidden = false;
  if (isFrChatVisible()) renderDmsView();
  if (isFrCmpVisible() && typeof startCompareOrbits === 'function') startCompareOrbits();
}
window.addEventListener('resize', () => {
  if (curTab === 'compare') renderFriendsHub();
}, { passive: true });

if (typeof registerAppFaultLine === 'function') {
  registerAppFaultLine('friends', {
    splitter: () => $('#fr-v-splitter'),
    container: () => $('#fr-main'),
    axis: 'v',
    minViewport: 981,
    minPrimary: 260,
    minSecondary: 340,
    snapStartPx: 155,
    snapEndPx: 155,
    unlockPullPx: 24,
    startInset: (el) => parseFloat(getComputedStyle(el).paddingLeft) || 0,
    labels: { primary: 'Chat', secondary: 'Compare' },
    getLocked: () => {
      if (friendsSubTab === 'compare') return 'start';
      if (friendsSubTab === 'chat') return 'end';
      return null;
    },
    onUnlock: () => {
      if (friendsSubTab !== 'split') {
        friendsSubTab = 'split';
        const frMain = $('#fr-main');
        if (frMain) frMain.classList.add('is-split');
        if ($('#fr-chat-pane')) $('#fr-chat-pane').hidden = false;
        if ($('#fr-cmp-pane')) $('#fr-cmp-pane').hidden = false;
        syncFriendsLayoutBar();
        if (dmActivePeerId) {
          renderDmsView();
          loadCompareView(dmActivePeerId, false);
        }
      }
    },
    onApply: ({ size, locked }) => {
      const frMain = $('#fr-main');
      if (!frMain) return;
      if (!locked && typeof size === 'number' && isFinite(size) && size >= 260) {
        frMain.classList.add('has-custom-split');
        frMain.style.setProperty('--fr-chat-w', Math.round(size) + 'px');
      } else {
        frMain.classList.remove('has-custom-split');
        frMain.style.removeProperty('--fr-chat-w');
      }
    },
    onCommit: (st) => {
      const nextTab = st.locked === 'start' ? 'compare' : (st.locked === 'end' ? 'chat' : 'split');
      if (friendsSubTab !== nextTab) {
        friendsSubTab = nextTab;
        renderFriendsHub();
        if (isFrCmpVisible() && dmActivePeerId) loadCompareView(dmActivePeerId, false);
        if (isFrChatVisible() && dmActivePeerId) markDmRead(dmActivePeerId);
      }
    },
    onReset: (st) => {
      if (friendsSubTab !== 'split') {
        friendsSubTab = 'split';
        st.locked = null;
        renderFriendsHub();
        if (dmActivePeerId) {
          loadCompareView(dmActivePeerId, false);
          markDmRead(dmActivePeerId);
        }
      }
    },
  });
}

async function markDmRead(peerId) {
  if (!peerId) return;
  try {
    const res = await api('/api/dms/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ peer_id: peerId }),
    });
    if (dmState) {
      (dmState.messages || []).forEach(m => { if (m.from_account === peerId) m.read = true; });
      if (dmState.unread_by_peer) dmState.unread_by_peer[peerId] = 0;
      dmState.unread_total = res.unread_total || 0;
    }
    updateDmUnreadBadge(res.unread_total || 0);
    if (curTab === 'compare') renderFriendsRoster();
  } catch {}
}

function renderDmCardHtml(c, isMe, fromAccount) {
  return renderCardArtifactHtml(c, { inDm: true, isMe, fromAccount });
}

function renderDmContentHtml(ct) {
  const thumb = ct.thumb_url || (ct.kind === 'youtube' ? `https://i.ytimg.com/vi/${encodeURIComponent(ct.id)}/hqdefault.jpg` : `/cover/${encodeURIComponent(ct.id)}?v=2`);
  const badge = ct.kind === 'youtube' ? 'ImmersionTube' : 'Anime';
  return `
    <div class="dm-content-bubble">
      <div class="cmp-mcard-media">
        <img src="${esc(thumb)}" alt="" loading="lazy" onerror="this.style.display='none'">
        <span class="dm-content-badge">${badge}</span>
      </div>
      <div class="cmp-mcard-body">
        <div style="font-size:13.5px;font-weight:700;color:var(--text)">${esc(ct.title || ct.id)}</div>
        ${ct.subtitle ? `<div style="font-size:11.5px;color:var(--muted)">${esc(ct.subtitle)}</div>` : ''}
        <button type="button" class="cmp-clone-btn" style="align-self:flex-start;margin-top:4px" data-dm-watch-kind="${esc(ct.kind)}" data-dm-watch-id="${esc(ct.id)}" data-dm-watch-ep="${esc(ct.episode_id || '')}" data-dm-watch-title="${esc(ct.title || '')}">▶ Watch in Sango</button>
      </div>
    </div>`;
}

function renderDmWordHtml(w) {
  const pitchArr = Array.isArray(w.pitch) ? w.pitch : [];
  const hasSep = !!(w.reading && w.reading !== w.word);
  const wHtml = !hasSep && pitchArr.length ? renderPitchKanaHtml(w.word, pitchArr) : esc(w.word);
  const rHtml = hasSep ? `<span style="font-family:var(--font-jp);font-size:12.5px;color:var(--cool2);margin-left:6px">${pitchArr.length ? renderPitchKanaHtml(w.reading, pitchArr) : esc(w.reading)}</span>` : '';
  return `
    <div class="dm-word-bubble">
      <div>
        <span class="tok" data-word="${esc(w.word)}" data-surf="${esc(w.word)}" data-pos="" data-ctx="${esc(w.word)}" data-autoign="0" style="font-family:var(--font-jp);font-size:18px;font-weight:700;color:var(--text)">${wHtml}</span>${rHtml}
      </div>
      ${w.meaning ? `<div style="font-size:12px;color:var(--muted);line-height:1.45">${esc(w.meaning)}</div>` : ''}
      <div class="dm-word-foot">
        <span style="font-size:10px;color:var(--faint)">Click word to inspect or mine</span>
        <button type="button" class="dm-word-dict-btn" data-dm-open-dict="${esc(w.word)}" data-dm-open-read="${esc(w.reading || '')}">Dictionary ↗</button>
      </div>
    </div>`;
}

let dmLiveVer = 0;
let dmGameFilterByMsg = {}; // msgId -> 'all' | 'peer' | 'both' | 'left'
let dmGameTickerByMsg = {}; // msgId -> { text, ts }
let dmGameExpanded = {};    // msgId -> bool (for catalogued/completed rounds)

function renderDmMiniAv(acct) {
  if (!acct) return '';
  const col = acct.avatar_color || '#6366F1';
  const init = (acct.display_name || acct.username || '?').slice(0, 1).toUpperCase();
  if (acct.avatar_url) {
    return `<span class="dm-gav" style="background:${esc(col)}" title="${esc(acct.display_name || acct.username)}"><img src="${esc(acct.avatar_url)}" alt=""></span>`;
  }
  return `<span class="dm-gav" style="background:${esc(col)}" title="${esc(acct.display_name || acct.username)}">${esc(init)}</span>`;
}

let dmClockOffsetSec = 0;
function dmServerNowSec() {
  return Math.floor(Date.now() / 1000) + dmClockOffsetSec;
}
function dmFmtTimer(rem) {
  const s = Math.max(0, Math.ceil(rem));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function dmTimerBarHtml(msgId, startedAt, durationSecs) {
  const dur = Math.max(1, Number(durationSecs) || 45);
  const elapsed = Math.max(0, dmServerNowSec() - (Number(startedAt) || 0));
  const rem = Math.max(0, dur - elapsed);
  const pct = Math.max(0, Math.min(100, (rem / dur) * 100));
  const cls = rem <= 10 ? ' urgent' : (rem <= 15 ? ' warn' : '');
  return `
    <div class="dm-timer-wrap" data-timer-msg="${esc(msgId)}" data-timer-start="${startedAt}" data-timer-dur="${dur}">
      <span class="dm-timer-pill${cls}">⏱ <span data-timer-txt>${dmFmtTimer(rem)}</span></span>
      <div class="dm-timer-track"><div class="dm-timer-fill${cls}" data-timer-fill style="width:${pct.toFixed(1)}%"></div></div>
    </div>`;
}

// ================= GAMEPIGEON-STYLE COMPACT DM CARDS + FULL-SCREEN ARENA =================
let gpArenaMsgId = null;
const DM_DRAW_COLORS = ['#18181B', '#EF4444', '#F59E0B', '#10B981', '#3B82F6', '#8B5CF6', '#EC4899', '#92400E', '#FAF7F2'];
const dmDrawToolState = {}; // msgId -> { color, size }
const dmActiveDrawingMsg = { id: '', strokes: null };

function gpWordCounts(g, meId, peerId) {
  let meCnt = 0, peerCnt = 0, bothCnt = 0;
  for (const it of (g.items || [])) {
    const c = it.checked_by || [];
    const hasMe = c.includes(meId);
    const hasPeer = c.includes(peerId);
    if (hasMe) meCnt++;
    if (hasPeer) peerCnt++;
    if (hasMe && hasPeer) bothCnt++;
  }
  return { meCnt, peerCnt, bothCnt, total: (g.items || []).length };
}

function renderDmGameHtml(m, meAcct, peerAcct) {
  const g = m.game;
  if (!g || !Array.isArray(g.items)) return '';
  const meId = meAcct?.id || dmState?.me_id || '';
  const peerId = peerAcct?.id || '';
  const peerName = peerAcct?.display_name || peerAcct?.username || 'Friend';
  const meName = meAcct?.display_name || meAcct?.username || 'You';
  const dur = Number(g.duration_secs) || 45;
  const phase = g.phase || 'finished';
  const isCreator = m.from_account === meId;
  const { meCnt, peerCnt, bothCnt, total } = gpWordCounts(g, meId, peerId);

  if (phase === 'invite' || phase === 'lobby') {
    const durBtns = isCreator
      ? `<div class="dm-dur-pills">${[30, 45, 60].map(s => `<button type="button" class="dm-dur-btn${dur === s ? ' on' : ''}" data-g-dur="${s}" data-g-dur-msg="${esc(m.id)}">${s}s</button>`).join('')}</div>`
      : `<span class="dm-turn-badge">${dur}s / turn</span>`;
    return `
      <div class="gp-card${!isCreator ? ' my-turn' : ''}" data-game-card="${esc(m.id)}">
        <div class="gp-card-top">
          <div class="gp-card-title"><span>⚔</span><span>Word Check-Off</span></div>
          ${durBtns}
        </div>
        <div class="gp-card-sub">${isCreator
          ? `Game invite sent to <b>${esc(peerName)}</b> · ${total} words (${dur}s blind turns). Waiting for acceptance…`
          : `<b>${esc(peerName)}</b> challenged you to a ${total}-word blind check-off (${dur}s per turn).`}</div>
        <div class="gp-card-acts">
          ${isCreator
            ? `<button type="button" class="btn-sub" data-g-decline="${esc(m.id)}" style="padding:5px 11px;font-size:11px">Cancel Invite</button>`
            : `<button type="button" class="btn-sub" data-g-decline="${esc(m.id)}" style="padding:6px 12px;font-size:11.5px">Decline</button>
               <button type="button" class="btn-pill" data-g-accept="${esc(m.id)}" style="padding:6px 14px;font-size:12px">Accept &amp; Play ▶</button>`}
        </div>
      </div>`;
  }

  if (phase === 'declined') {
    return `
      <div class="gp-card" data-game-card="${esc(m.id)}" style="opacity:.74">
        <div class="gp-card-top">
          <div class="gp-card-title"><span>⚔</span><span>Word Check-Off</span></div>
          <span class="dm-turn-badge wait">Declined</span>
        </div>
        <div class="gp-card-acts">
          <button type="button" class="btn-sub" data-g-new="1" style="padding:5px 11px;font-size:11px">Challenge Again</button>
        </div>
      </div>`;
  }

  if (phase === 'finished') {
    const winTxt = g.winner_id === meId
      ? `🏆 ${meName} Wins!`
      : (g.winner_id === peerId ? `🏆 ${peerName} Wins!` : '🤝 Draw!');
    return `
      <div class="gp-card finished" data-game-card="${esc(m.id)}">
        <div class="gp-card-top">
          <div class="gp-card-title"><span>⚔</span><span>Word Check-Off</span></div>
          <span class="dm-turn-badge done">${esc(winTxt)}</span>
        </div>
        <div class="gp-card-vs">
          <span class="dm-gscore me">${renderDmMiniAv(meAcct)}<span>${meCnt}/${total}</span></span>
          <span style="font-size:10.5px;color:var(--faint);font-weight:700">${bothCnt} shared</span>
          <span class="dm-gscore peer">${renderDmMiniAv(peerAcct)}<span>${peerCnt}/${total}</span></span>
        </div>
        <div class="gp-card-acts">
          <button type="button" class="btn-sub" data-gp-open="${esc(m.id)}" style="padding:5px 12px;font-size:11.5px">View Outcome</button>
          <button type="button" class="btn-pill" data-g-new="1" style="padding:5px 12px;font-size:11.5px">⚔ Rematch</button>
        </div>
      </div>`;
  }

  // Active turn-based play
  const myTurn = g.turn_owner === meId;
  const submitted = Array.isArray(g.submitted_by) ? g.submitted_by : [];
  const turnNum = submitted.length >= 1 ? 2 : 1;
  const startedAt = Number(g.started_at_unix) || 0;
  return `
    <div class="gp-card${myTurn ? ' my-turn' : ''}" data-game-card="${esc(m.id)}">
      <div class="gp-card-top">
        <div class="gp-card-title"><span>⚔</span><span>Word Check-Off</span></div>
        <span class="dm-turn-badge${myTurn ? '' : ' wait'}">${myTurn ? `Your Turn (${turnNum}/2)` : `🔒 ${esc(peerName)}'s Turn`}</span>
      </div>
      <div class="gp-card-sub">${myTurn
        ? (startedAt > 0
          ? `Turn ${turnNum} is live! Tap every word you know before the ${dur}s clock locks.`
          : (turnNum === 2
            ? `${esc(peerName)} locked their picks. Tap below to start your blind ${dur}s turn!`
            : `Tap below to start your ${dur}s turn!`))
        : (submitted.includes(meId)
          ? `Your picks are locked (${meCnt}/${total}). Waiting for ${esc(peerName)} to finish Turn 2…`
          : `Waiting for ${esc(peerName)} to complete Turn 1…`)}</div>
      <div class="gp-card-acts">
        ${myTurn
          ? `<button type="button" class="btn-pill" data-gp-open="${esc(m.id)}" style="padding:6px 14px;font-size:12px">${startedAt > 0 ? '▶ Resume Turn' : `▶ Play Turn ${turnNum} (${dur}s)`}</button>`
          : `<button type="button" class="btn-sub" data-gp-open="${esc(m.id)}" style="padding:5px 11px;font-size:11px">Status</button>`}
      </div>
    </div>`;
}

function renderDmDrawGameHtml(m, meAcct, peerAcct) {
  const dg = m.draw_game;
  if (!dg) return '';
  const meId = meAcct?.id || dmState?.me_id || '';
  const peerId = peerAcct?.id || '';
  const meName = meAcct?.display_name || meAcct?.username || 'You';
  const peerName = peerAcct?.display_name || peerAcct?.username || 'Friend';
  const dur = Number(dg.duration_secs) || 60;
  const gDur = Number(dg.guess_duration_secs) || 30;
  const phase = dg.phase || 'invite';
  const totalR = Number(dg.total_rounds) || 4;
  const curR = Number(dg.round_num) || 1;
  const myPts = Number(dg.scores?.[meId] || 0);
  const peerPts = Number(dg.scores?.[peerId] || 0);
  const isCreator = m.from_account === meId;

  if (phase === 'invite' || phase === 'lobby') {
    const durBtns = isCreator
      ? `<div class="dm-dur-pills">${[45, 60, 90].map(s => `<button type="button" class="dm-dur-btn${dur === s ? ' on' : ''}" data-d-dur="${s}" data-d-dur-msg="${esc(m.id)}">${s}s</button>`).join('')}</div>`
      : `<span class="dm-turn-badge">${totalR} Rounds</span>`;
    return `
      <div class="gp-card${!isCreator ? ' my-turn' : ''}" data-draw-card="${esc(m.id)}">
        <div class="gp-card-top">
          <div class="gp-card-title"><span>🎨</span><span>Draw &amp; Guess</span></div>
          ${durBtns}
        </div>
        <div class="gp-card-sub">${isCreator
          ? `Invited <b>${esc(peerName)}</b> to a ${totalR}-round Shared Known Words match (${dur}s draw / ${gDur}s guess).`
          : `<b>${esc(peerName)}</b> invited you to a ${totalR}-round Japanese Pictionary match from your Shared Known Words!`}</div>
        <div class="gp-card-acts">
          ${isCreator
            ? `<button type="button" class="btn-sub" data-d-decline="${esc(m.id)}" style="padding:5px 11px;font-size:11px">Cancel Invite</button>`
            : `<button type="button" class="btn-sub" data-d-decline="${esc(m.id)}" style="padding:6px 12px;font-size:11.5px">Decline</button>
               <button type="button" class="btn-pill" data-d-accept="${esc(m.id)}" style="padding:6px 14px;font-size:12px">Accept &amp; Draw ▶</button>`}
        </div>
      </div>`;
  }

  if (phase === 'declined') {
    return `
      <div class="gp-card" data-draw-card="${esc(m.id)}" style="opacity:.74">
        <div class="gp-card-top">
          <div class="gp-card-title"><span>🎨</span><span>Draw &amp; Guess</span></div>
          <span class="dm-turn-badge wait">Declined</span>
        </div>
        <div class="gp-card-acts">
          <button type="button" class="btn-sub" data-d-new="1" style="padding:5px 11px;font-size:11px">Challenge Again</button>
        </div>
      </div>`;
  }

  if (phase === 'finished') {
    const winTxt = dg.winner_id === meId
      ? `🏆 ${meName} Wins!`
      : (dg.winner_id === peerId ? `🏆 ${peerName} Wins!` : '🤝 Draw!');
    return `
      <div class="gp-card finished" data-draw-card="${esc(m.id)}">
        <div class="gp-card-top">
          <div class="gp-card-title"><span>🎨</span><span>Draw &amp; Guess</span></div>
          <span class="dm-turn-badge done">${esc(winTxt)}</span>
        </div>
        <div class="gp-card-vs">
          <span class="dm-gscore me">${renderDmMiniAv(meAcct)}<span>${myPts} pts</span></span>
          <span style="font-size:10.5px;color:var(--faint);font-weight:700">${(dg.history || []).length}/${totalR} rounds</span>
          <span class="dm-gscore peer">${renderDmMiniAv(peerAcct)}<span>${peerPts} pts</span></span>
        </div>
        <div class="gp-card-acts">
          <button type="button" class="btn-sub" data-gp-open="${esc(m.id)}" style="padding:5px 12px;font-size:11.5px">View Gallery</button>
          <button type="button" class="btn-pill" data-d-new="1" style="padding:5px 12px;font-size:11.5px">🎨 Rematch</button>
        </div>
      </div>`;
  }

  const myTurn = dg.turn_owner === meId;
  let badge = `🔒 ${peerName}'s Turn`;
  let sub = `Waiting for ${peerName}…`;
  let cta = 'Status';
  if (phase === 'drawing') {
    if (myTurn) {
      badge = `Draw · R${curR}/${totalR}`;
      sub = dg.started_at_unix > 0 ? `Your drawing turn is live! Finish and lock your drawing to send it.` : `Your turn to draw Round ${curR}/${totalR} (${dur}s).`;
      cta = dg.started_at_unix > 0 ? '🎨 Resume Drawing' : `🎨 Draw Round ${curR}`;
    } else {
      badge = `🔒 ${peerName} Drawing`;
      sub = `${peerName} is drawing Round ${curR}/${totalR}. You'll get ${gDur}s & ${dg.max_guesses || 3} guesses once sent!`;
    }
  } else if (phase === 'guessing') {
    if (myTurn) {
      badge = `Guess · R${curR}/${totalR}`;
      sub = `${peerName} sent their drawing! Reveal & guess in ${gDur}s (${dg.max_guesses || 3} tries).`;
      cta = dg.started_at_unix > 0 ? '🔍 Resume Guessing' : `🔍 Reveal & Guess (${gDur}s)`;
    } else {
      badge = `🔒 ${peerName} Guessing`;
      sub = `Your drawing is locked! Waiting for ${peerName} to guess Round ${curR}/${totalR}…`;
    }
  } else if (phase === 'round_over') {
    const solved = !!dg.winner_id;
    badge = `R${curR}/${totalR} ${solved ? 'Solved ✓' : 'Missed'}`;
    sub = myTurn
      ? `Round ${curR} answer: ${dg.secret_word}. Your turn to draw Round ${curR + 1}/${totalR}!`
      : `Round ${curR} answer: ${dg.secret_word}. Waiting for ${peerName} to start Round ${curR + 1}…`;
    cta = myTurn ? `🎨 Start Round ${curR + 1}` : 'View Round';
  }

  return `
    <div class="gp-card${myTurn ? ' my-turn' : ''}" data-draw-card="${esc(m.id)}">
      <div class="gp-card-top">
        <div class="gp-card-title"><span>🎨</span><span>Draw &amp; Guess · R${curR}/${totalR}</span></div>
        <span class="dm-turn-badge${myTurn ? '' : ' wait'}">${esc(badge)}</span>
      </div>
      <div class="gp-card-vs">
        <span class="dm-gscore me">${renderDmMiniAv(meAcct)}<span>${myPts} pts</span></span>
        <span style="font-size:10px;color:var(--faint);font-weight:700">VS</span>
        <span class="dm-gscore peer">${renderDmMiniAv(peerAcct)}<span>${peerPts} pts</span></span>
      </div>
      <div class="gp-card-sub">${esc(sub)}</div>
      <div class="gp-card-acts">
        <button type="button" class="${myTurn ? 'btn-pill' : 'btn-sub'}" data-gp-open="${esc(m.id)}" style="padding:${myTurn ? '6px 14px;font-size:12px' : '5px 11px;font-size:11px'}">${esc(cta)}</button>
      </div>
    </div>`;
}

// ================= SANGO POKER (珊瑚ポーカー) — SIMULTANEOUS CYBER-CASINO ENGINE =================
// Procedural WebAudio Synth + Haptic Feedback Engine (0 external audio files!)
const SangoPokerFX = (() => {
  let ctx = null;
  let muted = false;
  try { muted = localStorage.getItem('sango.poker.mute') === '1'; } catch {}
  function ensureCtx() {
    if (muted) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!ctx) ctx = new AC();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    } catch { return null; }
  }
  function vib(pat) {
    try { if (navigator.vibrate) navigator.vibrate(pat); } catch {}
  }
  function tone(c, freq, freqEnd, dur, type = 'sine', gain = 0.08, delay = 0) {
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd && freqEnd !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(c.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }
  function noiseSnap(c, dur = 0.07, gain = 0.07, delay = 0) {
    const t0 = c.currentTime + delay;
    const len = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
    const src = c.createBufferSource();
    src.buffer = buf;
    const flt = c.createBiquadFilter();
    flt.type = 'bandpass'; flt.frequency.setValueAtTime(2400, t0); flt.Q.value = 1.4;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t0);
    src.connect(flt); flt.connect(g); g.connect(c.destination);
    src.start(t0);
  }
  return {
    isMuted: () => muted,
    toggleMute: () => {
      muted = !muted;
      try { localStorage.setItem('sango.poker.mute', muted ? '1' : '0'); } catch {}
      if (!muted) SangoPokerFX.play('tap');
      return muted;
    },
    play(kind, arg = 0) {
      if (kind === 'tap') { vib(12); const c = ensureCtx(); if (c) tone(c, 520, 680, 0.05, 'triangle', 0.045); return; }
      if (kind === 'countdown') {
        vib(16);
        const c = ensureCtx();
        if (c) {
          const f = arg <= 1 ? 880 : (arg === 2 ? 660 : 520);
          tone(c, f, f * 1.04, 0.11, 'sine', 0.075);
          tone(c, f * 0.5, f * 0.5, 0.09, 'triangle', 0.03);
        }
        return;
      }
      if (kind === 'flip') {
        vib([16, 20, 12]);
        const c = ensureCtx();
        if (c) {
          noiseSnap(c, 0.085, 0.09, 0);
          tone(c, 480, 1180, 0.14, 'sine', 0.065, 0.015);
          tone(c, 960, 1480, 0.11, 'triangle', 0.035, 0.05);
        }
        return;
      }
      if (kind === 'tick') {
        if (arg) vib(18);
        const c = ensureCtx();
        if (c) {
          if (arg) {
            tone(c, 920, 640, 0.07, 'square', 0.045, 0);
            tone(c, 130, 68, 0.09, 'sine', 0.09, 0.01);
          } else {
            tone(c, 740, 680, 0.035, 'triangle', 0.025, 0);
          }
        }
        return;
      }
      if (kind === 'lock') {
        vib(18);
        const c = ensureCtx();
        if (c) {
          tone(c, 190, 68, 0.11, 'sine', 0.10, 0);
          tone(c, 1320, 1680, 0.08, 'triangle', 0.055, 0.02);
        }
        return;
      }
      if (kind === 'peerLock') {
        vib([12, 18, 12]);
        const c = ensureCtx();
        if (c) {
          tone(c, 1180, 1560, 0.09, 'sine', 0.055, 0);
          tone(c, 1560, 1980, 0.10, 'sine', 0.04, 0.06);
        }
        return;
      }
      if (kind === 'stealWin') {
        vib([28, 34, 28, 34, 75]);
        const c = ensureCtx();
        if (c) {
          [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, f, f * 1.02, 0.28, 'triangle', 0.075, i * 0.055));
          // Metallic chip cascade
          [0.14, 0.21, 0.27, 0.34].forEach((d, i) => {
            noiseSnap(c, 0.03, 0.045, d);
            tone(c, 2200 + i * 260, 2600 + i * 240, 0.055, 'sine', 0.035, d);
          });
        }
        return;
      }
      if (kind === 'larpHit') {
        vib([85, 35, 110]);
        const c = ensureCtx();
        if (c) {
          tone(c, 190, 44, 0.36, 'sawtooth', 0.085, 0);
          tone(c, 145, 58, 0.30, 'square', 0.04, 0.04);
          noiseSnap(c, 0.14, 0.08, 0.02);
        }
        return;
      }
      if (kind === 'verified') {
        vib([20, 24, 20]);
        const c = ensureCtx();
        if (c) {
          tone(c, 523.25, 523.25, 0.22, 'sine', 0.065, 0);
          tone(c, 783.99, 783.99, 0.26, 'triangle', 0.055, 0.05);
        }
        return;
      }
      if (kind === 'victory') {
        vib([35, 40, 35, 40, 95]);
        const c = ensureCtx();
        if (c) {
          [523.25, 659.25, 783.99, 987.77, 1046.5].forEach((f, i) => tone(c, f, f * 1.01, 0.36, 'triangle', 0.075, i * 0.075));
        }
        return;
      }
      if (kind === 'bowlRoll') {
        vib([22, 18, 28, 18, 36]);
        const c = ensureCtx();
        if (c) {
          // Deep lacquered lane rumble + rising plasma spin turbine
          tone(c, 72, 118, 0.98, 'sawtooth', 0.055, 0);
          tone(c, 110, 290, 0.95, 'triangle', 0.05, 0.04);
          noiseSnap(c, 0.45, 0.035, 0.05);
        }
        return;
      }
      if (kind === 'bowlStrike') {
        const tier = Number(arg) || 1; // 1=strike, 2=cooked, 3=abolished
        vib(tier >= 3 ? [110, 30, 140, 30, 180] : [90, 30, 120]);
        const c = ensureCtx();
        if (c) {
          // Sub-bass impact drop
          tone(c, tier >= 3 ? 160 : 135, 28, tier >= 3 ? 0.78 : 0.52, 'sine', 0.16, 0);
          tone(c, 220, 42, 0.48, 'sawtooth', 0.09, 0.01);
          noiseSnap(c, 0.36, 0.14, 0);
          // Cascading wooden/metallic bowling pin clatters!
          [0.02, 0.07, 0.12, 0.17, 0.23, 0.30].forEach((d, i) => {
            const pf = 920 + ((i * 277) % 980);
            tone(c, pf, pf * 0.72, 0.085, 'triangle', 0.065, d);
            noiseSnap(c, 0.04, 0.055, d);
          });
          if (tier === 2) {
            // Sizzle inferno hiss for COOKED
            noiseSnap(c, 0.75, 0.095, 0.14);
            tone(c, 420, 180, 0.55, 'sawtooth', 0.045, 0.16);
          } else if (tier >= 3) {
            // Orbital laser beam + shattering glass chimes for ABOLISHED
            tone(c, 1850, 95, 0.68, 'sawtooth', 0.08, 0.06);
            [0.14, 0.22, 0.31, 0.40].forEach((d, i) => {
              tone(c, 2600 - i * 320, 3400 - i * 260, 0.12, 'sine', 0.045, d);
            });
          }
        }
        return;
      }
    },
    pulseTable(cls) {
      const tbl = document.querySelector('#gp-arena .pk-table');
      if (!tbl) return;
      tbl.classList.remove('pk-fx-steal', 'pk-fx-glitch', 'pk-fx-verified');
      void tbl.offsetWidth;
      tbl.classList.add(cls);
      setTimeout(() => tbl.classList.remove(cls), 850);
    },
  };
})();

// Preload immutable 3D studio assets once so Sango Poker renders on Frame 0 with zero stutter
const SangoPokerAssets = (() => {
  const urls = {
    table: '/poker-assets/table_3d.jpg',
    dealer: '/poker-assets/dealer_3d.jpg',
    cardBack: '/poker-assets/card_back_3d.jpg',
    ball: '/poker-assets/bowling_orb_3d.jpg',
  };
  const imgs = {};
  let started = false;
  function preload() {
    if (started) return;
    started = true;
    for (const [k, u] of Object.entries(urls)) {
      const im = new Image();
      im.decoding = 'async';
      im.src = u;
      imgs[k] = im;
    }
  }
  function get(k) { preload(); return imgs[k] || null; }
  return { preload, get, urls };
})();

// Production-Grade 60fps On-Demand Canvas2D FX & Bowling-Alley LARP Obliteration Engine
// Zero idle CPU/GPU cost: requestAnimationFrame only runs while a burst or cinematic is active!
const SangoBowlingFX = (() => {
  let rafId = 0;
  let particles = [];
  let rings = [];
  let cine = null;
  let canvas = null;
  let ctx = null;
  const avatarCache = new Map();

  function getCanvas() {
    const host = $('#gp-arena');
    if (!host || host.hidden) return null;
    let cv = host.querySelector('#pk-fx-canvas');
    if (!cv) {
      cv = document.createElement('canvas');
      cv.id = 'pk-fx-canvas';
      cv.className = 'pk-fx-canvas';
      host.appendChild(cv);
    }
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.max(1, host.clientWidth || window.innerWidth);
    const h = Math.max(1, host.clientHeight || window.innerHeight);
    const tw = Math.round(w * dpr);
    const th = Math.round(h * dpr);
    if (cv.width !== tw || cv.height !== th) {
      cv.width = tw;
      cv.height = th;
    }
    canvas = cv;
    ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { cv, ctx, w, h };
  }

  function loadAv(url) {
    if (!url) return null;
    if (avatarCache.has(url)) return avatarCache.get(url);
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.src = url;
    avatarCache.set(url, im);
    return im;
  }

  function ensureLoop() {
    if (rafId) return;
    let last = performance.now();
    const tick = now => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const g = getCanvas();
      if (!g) { stop(); return; }
      const { ctx: c, w, h } = g;
      c.clearRect(0, 0, w, h);

      let active = false;
      if (cine) {
        active = drawCinematic(c, w, h, now, dt);
        if (!active) {
          cine = null;
          const ov = document.querySelector('#gp-arena .pk-cine-skip');
          if (ov) ov.remove();
        }
      }
      if (rings.length) {
        active = true;
        for (let i = rings.length - 1; i >= 0; i--) {
          const r = rings[i];
          r.t += dt;
          const p = r.t / r.dur;
          if (p >= 1) { rings.splice(i, 1); continue; }
          const rad = r.r0 + (r.r1 - r.r0) * (1 - Math.pow(1 - p, 3));
          c.save();
          c.globalAlpha = (1 - p) * 0.85;
          c.strokeStyle = r.col;
          c.lineWidth = Math.max(1, (1 - p) * 4.5);
          c.beginPath();
          c.arc(r.x, r.y, rad, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        }
      }
      if (particles.length) {
        active = true;
        for (let i = particles.length - 1; i >= 0; i--) {
          const pt = particles[i];
          pt.t += dt;
          if (pt.t >= pt.life) { particles.splice(i, 1); continue; }
          pt.vx *= Math.pow(pt.drag || 0.96, dt * 60);
          pt.vy += (pt.grav || 0) * dt;
          pt.x += pt.vx * dt;
          pt.y += pt.vy * dt;
          pt.rot = (pt.rot || 0) + (pt.vr || 0) * dt;
          const a = Math.max(0, 1 - pt.t / pt.life);
          c.save();
          c.globalAlpha = a;
          if (pt.add) c.globalCompositeOperation = 'lighter';
          c.translate(pt.x, pt.y);
          c.rotate(pt.rot || 0);
          if (pt.shape === 'shard') {
            c.fillStyle = pt.col;
            c.beginPath();
            c.moveTo(-pt.sz, -pt.sz * 0.4);
            c.lineTo(pt.sz * 0.9, -pt.sz * 0.15);
            c.lineTo(pt.sz * 0.2, pt.sz * 0.9);
            c.closePath();
            c.fill();
          } else if (pt.shape === 'flame') {
            const gr = c.createRadialGradient(0, 0, 0, 0, 0, pt.sz);
            gr.addColorStop(0, '#FEF08A');
            gr.addColorStop(0.45, pt.col);
            gr.addColorStop(1, 'rgba(244,63,94,0)');
            c.fillStyle = gr;
            c.beginPath();
            c.arc(0, 0, pt.sz, 0, Math.PI * 2);
            c.fill();
          } else {
            c.fillStyle = pt.col;
            c.beginPath();
            c.arc(0, 0, pt.sz, 0, Math.PI * 2);
            c.fill();
          }
          c.restore();
        }
      }

      if (active) {
        rafId = requestAnimationFrame(tick);
      } else {
        c.clearRect(0, 0, w, h);
        rafId = 0;
      }
    };
    rafId = requestAnimationFrame(tick);
  }

  function spawnParts(n, fn) {
    for (let i = 0; i < n; i++) {
      if (particles.length >= 140) particles.shift();
      particles.push(fn(i));
    }
  }

  function burst(x, y, col = '#22D3EE', count = 22) {
    if (!getCanvas()) return;
    rings.push({ x, y, r0: 10, r1: 110, t: 0, dur: 0.42, col });
    spawnParts(count, () => {
      const ang = Math.random() * Math.PI * 2;
      const spd = 90 + Math.random() * 280;
      return {
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 40,
        grav: 260,
        drag: 0.94,
        sz: 2.2 + Math.random() * 3.4,
        col: Math.random() > 0.35 ? col : '#FEF08A',
        t: 0,
        life: 0.38 + Math.random() * 0.25,
        add: true,
      };
    });
    ensureLoop();
  }

  function drawPin(c, pin, x, y, sc, rot, alpha) {
    c.save();
    c.globalAlpha = alpha;
    c.translate(x, y);
    c.rotate(rot);
    c.scale(sc, sc);
    // Glossy 3D Ivory & Sango Coral Bowling Pin silhouette
    const bodyG = c.createLinearGradient(-16, -42, 18, 22);
    bodyG.addColorStop(0, '#FFFDF9');
    bodyG.addColorStop(0.55, '#F5EFE4');
    bodyG.addColorStop(1, '#CBD5E1');
    c.fillStyle = bodyG;
    c.strokeStyle = 'rgba(251,191,36,0.75)';
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(0, -48);
    c.bezierCurveTo(10, -48, 11, -34, 7, -24);
    c.bezierCurveTo(18, -10, 20, 14, 13, 30);
    c.lineTo(-13, 30);
    c.bezierCurveTo(-20, 14, -18, -10, -7, -24);
    c.bezierCurveTo(-11, -34, -10, -48, 0, -48);
    c.closePath();
    c.fill();
    c.stroke();
    // Signature Sango Coral Crimson double neck stripes!
    c.fillStyle = '#E11D48';
    c.fillRect(-8.5, -24, 17, 5);
    c.fillStyle = '#F59E0B';
    c.fillRect(-9.5, -17, 19, 3.2);
    // Busted Japanese LARP word badge on the pin belly
    if (pin.word) {
      c.fillStyle = 'rgba(15,10,18,0.88)';
      c.beginPath();
      c.roundRect(-24, -4, 48, 20, 6);
      c.fill();
      c.strokeStyle = 'rgba(251,113,133,0.78)';
      c.lineWidth = 1.1;
      c.stroke();
      c.fillStyle = '#FFFDF9';
      c.font = '800 11px "Hiragino Sans","Noto Sans JP",sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const wTxt = pin.word.length > 4 ? pin.word.slice(0, 4) : pin.word;
      c.fillText(wTxt, 0, 6.5);
    }
    c.restore();
  }

  function drawAvatarCoin(c, im, init, col, x, y, r, rot, scorch = 0, alpha = 1) {
    c.save();
    c.globalAlpha = alpha;
    c.translate(x, y);
    c.rotate(rot);
    // 3D metallic coral-gold rim
    const rim = c.createLinearGradient(-r, -r, r, r);
    rim.addColorStop(0, '#FEF08A');
    rim.addColorStop(0.5, '#F43F5E');
    rim.addColorStop(1, '#F59E0B');
    c.shadowColor = 'rgba(244,63,94,0.65)';
    c.shadowBlur = 24;
    c.fillStyle = rim;
    c.beginPath();
    c.arc(0, 0, r + 5, 0, Math.PI * 2);
    c.fill();
    c.shadowBlur = 0;

    c.save();
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.clip();
    if (im && im.complete && im.naturalWidth > 0) {
      c.drawImage(im, -r, -r, r * 2, r * 2);
    } else {
      c.fillStyle = col || '#E11D48';
      c.fillRect(-r, -r, r * 2, r * 2);
      c.fillStyle = '#fff';
      c.font = `900 ${Math.round(r * 0.9)}px system-ui,sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(init || '?', 0, 2);
    }
    if (scorch > 0) {
      c.fillStyle = `rgba(249,115,22,${Math.min(0.65, scorch * 0.65)})`;
      c.fillRect(-r, -r, r * 2, r * 2);
      c.fillStyle = `rgba(20,8,4,${Math.min(0.45, scorch * 0.45)})`;
      c.fillRect(-r, -r, r * 2, r * 2);
    }
    c.restore();
    c.restore();
  }

  function playObliteration(opts) {
    const g = getCanvas();
    if (!g) return;
    SangoPokerAssets.preload();
    const larpWords = Array.isArray(opts.larpWords) && opts.larpWords.length ? opts.larpWords : ['LARP'];
    const count = Math.max(1, Number(opts.larpCount) || larpWords.length);
    // Severity tier: 1 = STRIKE, 2-3 = LITERALLY COOKED, 4+ = ABOLISHED
    const tier = count >= 4 ? 3 : (count >= 2 ? 2 : 1);
    const pinCount = Math.min(10, Math.max(3, count * 2 + 1));

    // Arrange bowling pins in crisp 3D triangular rack!
    const pins = [];
    let row = 0, colInRow = 0;
    for (let i = 0; i < pinCount; i++) {
      const rx = (colInRow - row * 0.5) * 56;
      const ry = -row * 22;
      pins.push({
        word: larpWords[i % larpWords.length],
        bx: rx,
        by: ry,
        x: rx,
        y: ry,
        vx: (rx * 5.8) + (Math.random() - 0.5) * 420,
        vy: -320 - Math.random() * 360 - row * 55,
        rot: 0,
        vr: (Math.random() > 0.5 ? 1 : -1) * (5 + Math.random() * 9),
        hit: false,
      });
      colInRow++;
      if (colInRow > row) { row++; colInRow = 0; }
    }

    cine = {
      t0: performance.now(),
      dur: 3.45,
      impactAt: 1.02,
      impacted: false,
      tier,
      count,
      larpWords,
      victimName: opts.victimName || 'LARPer',
      victimColor: opts.victimColor || '#F43F5E',
      victimInit: (opts.victimName || '?').slice(0, 1).toUpperCase(),
      victimImg: loadAv(opts.victimAvatar),
      isBoth: !!opts.isBoth,
      pins,
      avX: 0,
      avY: 0,
      avVx: (Math.random() > 0.5 ? 1 : -1) * (tier === 2 ? 45 : 310),
      avVy: tier === 2 ? -180 : -460,
      avRot: 0,
      avVr: tier === 2 ? 8.5 : 14,
    };

    // Add tap-to-skip pill cleanly on top of canvas
    const host = $('#gp-arena');
    if (host) {
      host.querySelector('.pk-cine-skip')?.remove();
      const skip = document.createElement('button');
      skip.type = 'button';
      skip.className = 'pk-cine-skip';
      skip.textContent = 'SKIP ✕';
      skip.onclick = e => { e.stopPropagation(); stop(); };
      host.appendChild(skip);
    }

    SangoPokerFX.play('bowlRoll');
    ensureLoop();
  }

  function drawCinematic(c, w, h, now, dt) {
    const st = cine;
    const elapsed = (now - st.t0) / 1000;
    if (elapsed >= st.dur) return false;

    const cx = w * 0.5;
    const laneTopY = h * 0.26;
    const laneBotY = h * 1.02;
    const topHalfW = Math.min(w * 0.22, 195);
    const botHalfW = Math.min(w * 0.50, 520);
    const pinAnchorY = h * 0.43;

    // Fade in / out envelope
    const fadeIn = Math.min(1, elapsed / 0.22);
    const fadeOut = elapsed > st.dur - 0.42 ? Math.max(0, (st.dur - elapsed) / 0.42) : 1;
    const masterA = fadeIn * fadeOut;

    // Camera impact screen shake!
    let shakeX = 0, shakeY = 0;
    if (elapsed >= st.impactAt && elapsed < st.impactAt + 0.52) {
      const sp = 1 - (elapsed - st.impactAt) / 0.52;
      const amp = (st.tier >= 3 ? 22 : (st.tier === 2 ? 15 : 10)) * sp * sp;
      shakeX = (Math.random() * 2 - 1) * amp;
      shakeY = (Math.random() * 2 - 1) * amp;
    }

    c.save();
    c.globalAlpha = masterA;
    c.translate(shakeX, shakeY);

    // 1. Midnight Obsidian Backdrop Veil
    const bg = c.createRadialGradient(cx, h * 0.42, 40, cx, h * 0.5, Math.max(w, h) * 0.72);
    bg.addColorStop(0, st.tier >= 3 && elapsed >= st.impactAt ? 'rgba(90,12,38,0.88)' : 'rgba(26,10,20,0.86)');
    bg.addColorStop(1, 'rgba(7,4,10,0.95)');
    c.fillStyle = bg;
    c.fillRect(-30, -30, w + 60, h + 60);

    // 2. 3D Perspective Lacquered Sango Bowling Lane!
    c.save();
    c.beginPath();
    c.moveTo(cx - topHalfW, laneTopY);
    c.lineTo(cx + topHalfW, laneTopY);
    c.lineTo(cx + botHalfW, laneBotY);
    c.lineTo(cx - botHalfW, laneBotY);
    c.closePath();
    const laneG = c.createLinearGradient(0, laneTopY, 0, laneBotY);
    laneG.addColorStop(0, '#1B0B14');
    laneG.addColorStop(0.45, '#361423');
    laneG.addColorStop(1, '#1A0B13');
    c.fillStyle = laneG;
    c.fill();

    // Glowing coral-gold gutters & perspective plank lines
    c.strokeStyle = 'rgba(251,191,36,0.58)';
    c.lineWidth = 3;
    c.stroke();
    c.strokeStyle = 'rgba(251,191,36,0.14)';
    c.lineWidth = 1.2;
    for (let k = -3; k <= 3; k++) {
      const f = k / 4;
      c.beginPath();
      c.moveTo(cx + topHalfW * f, laneTopY);
      c.lineTo(cx + botHalfW * f, laneBotY);
      c.stroke();
    }
    // Neon coral chevrons racing toward the pins
    const chevPulse = (elapsed * 3.2) % 1;
    for (let j = 0; j < 4; j++) {
      const p = ((j / 4) + chevPulse) % 1;
      const py = laneBotY - (laneBotY - laneTopY) * p;
      const hw = botHalfW + (topHalfW - botHalfW) * p;
      c.strokeStyle = `rgba(251,113,133,${(1 - p) * 0.42})`;
      c.lineWidth = 2.4;
      c.beginPath();
      c.moveTo(cx - hw * 0.34, py + 12);
      c.lineTo(cx, py - 10);
      c.lineTo(cx + hw * 0.34, py + 12);
      c.stroke();
    }
    c.restore();

    // 3. Trigger Impact Moment!
    if (!st.impacted && elapsed >= st.impactAt) {
      st.impacted = true;
      SangoPokerFX.play('bowlStrike', st.tier);
      rings.push({ x: cx, y: pinAnchorY - 12, r0: 18, r1: Math.min(w, h) * 0.56, t: 0, dur: 0.62, col: '#FDE047' });
      rings.push({ x: cx, y: pinAnchorY - 12, r0: 10, r1: Math.min(w, h) * 0.42, t: 0, dur: 0.48, col: '#FB7185' });
      const sparkCount = st.tier >= 3 ? 85 : (st.tier === 2 ? 68 : 48);
      spawnParts(sparkCount, i => {
        const ang = Math.random() * Math.PI * 2;
        const spd = 160 + Math.random() * (st.tier >= 3 ? 680 : 480);
        const isFlame = st.tier === 2 && i % 2 === 0;
        const isShard = st.tier >= 3 && i % 3 === 0;
        return {
          x: cx + (Math.random() - 0.5) * 60,
          y: pinAnchorY - 10 + (Math.random() - 0.5) * 35,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - (isFlame ? 220 : 120),
          grav: isFlame ? -140 : 480,
          drag: 0.96,
          sz: isFlame ? (14 + Math.random() * 18) : (isShard ? (7 + Math.random() * 10) : (3 + Math.random() * 5)),
          col: isFlame ? '#F97316' : (i % 3 === 0 ? '#FEF08A' : (i % 3 === 1 ? '#FB7185' : '#38BDF8')),
          shape: isFlame ? 'flame' : (isShard ? 'shard' : 'dot'),
          rot: Math.random() * 6,
          vr: (Math.random() - 0.5) * 14,
          t: 0,
          life: 0.7 + Math.random() * 0.85,
          add: !isShard,
        };
      });
    }

    // Continuous inferno flames for Tier 2 (LITERALLY COOKED)!
    if (st.impacted && st.tier === 2 && elapsed < st.dur - 0.5) {
      if (Math.random() < 0.65) {
        spawnParts(2, () => ({
          x: cx + st.avX + (Math.random() - 0.5) * 110,
          y: pinAnchorY - 45 + st.avY + 25 + (Math.random() - 0.5) * 30,
          vx: (Math.random() - 0.5) * 80,
          vy: -140 - Math.random() * 190,
          grav: -60,
          drag: 0.97,
          sz: 12 + Math.random() * 16,
          col: Math.random() > 0.4 ? '#F97316' : '#E11D48',
          shape: 'flame',
          t: 0,
          life: 0.55 + Math.random() * 0.35,
          add: true,
        }));
      }
    }

    // 4. Victim 3D Avatar Bust behind the pins
    const avBaseY = pinAnchorY - 66;
    if (!st.impacted) {
      // Trembling nervously as the blazing orb approaches!
      const jitter = Math.min(1, elapsed / st.impactAt) * 7;
      const tx = cx + (Math.random() * 2 - 1) * jitter;
      const ty = avBaseY + (Math.random() * 2 - 1) * jitter;
      drawAvatarCoin(c, st.victimImg, st.victimInit, st.victimColor, tx, ty, 52, Math.sin(elapsed * 26) * 0.08, 0, 1);
    } else {
      const postT = elapsed - st.impactAt;
      if (st.tier === 2) {
        // LITERALLY COOKED: bouncing/spinning in a glowing crimson-gold sizzling wok!
        st.avX = Math.sin(postT * 11) * 26;
        st.avY = -Math.abs(Math.sin(postT * 7.5)) * 72 + 12;
        st.avRot += st.avVr * dt;
        // Glowing sizzling wok base under the avatar
        c.save();
        c.translate(cx, pinAnchorY + 22);
        const wokG = c.createRadialGradient(0, 0, 12, 0, 0, 125);
        wokG.addColorStop(0, 'rgba(251,146,60,0.85)');
        wokG.addColorStop(0.55, 'rgba(225,29,72,0.55)');
        wokG.addColorStop(1, 'rgba(225,29,72,0)');
        c.fillStyle = wokG;
        c.beginPath();
        c.ellipse(0, 0, 130, 36, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
        drawAvatarCoin(c, st.victimImg, st.victimInit, st.victimColor, cx + st.avX, avBaseY + st.avY, 54, st.avRot, Math.min(1, postT * 0.9), 1);
      } else if (st.tier >= 3) {
        // ABOLISHED: Blinding coral-gold orbital beam vaporizing the avatar!
        const beamP = Math.max(0, 1 - postT / 1.15);
        if (beamP > 0) {
          c.save();
          c.globalCompositeOperation = 'lighter';
          const bw = 150 * beamP + 26;
          const beamG = c.createLinearGradient(cx - bw, 0, cx + bw, 0);
          beamG.addColorStop(0, 'rgba(244,63,94,0)');
          beamG.addColorStop(0.25, `rgba(244,63,94,${0.75 * beamP})`);
          beamG.addColorStop(0.5, `rgba(254,240,138,${0.95 * beamP})`);
          beamG.addColorStop(0.75, `rgba(244,63,94,${0.75 * beamP})`);
          beamG.addColorStop(1, 'rgba(244,63,94,0)');
          c.fillStyle = beamG;
          c.fillRect(cx - bw, 0, bw * 2, pinAnchorY + 80);
          c.restore();
        }
        const avAlpha = Math.max(0, 1 - postT * 1.45);
        if (avAlpha > 0) {
          st.avRot += 22 * dt;
          drawAvatarCoin(c, st.victimImg, st.victimInit, st.victimColor, cx + (Math.random() - 0.5) * 18, avBaseY - postT * 60, 52 * (1 + postT * 0.4), st.avRot, 1, avAlpha);
        }
      } else {
        // STRIKE: Avatar blasts spinning off the lane!
        st.avX += st.avVx * dt;
        st.avY += st.avVy * dt;
        st.avVy += 820 * dt;
        st.avRot += st.avVr * dt;
        drawAvatarCoin(c, st.victimImg, st.victimInit, st.victimColor, cx + st.avX, avBaseY + st.avY, 50, st.avRot, 0.25, Math.max(0, 1 - postT * 0.55));
      }
    }

    // 5. Standing / Exploding LARP Bowling Pins (drawn back-to-front!)
    for (let i = st.pins.length - 1; i >= 0; i--) {
      const p = st.pins[i];
      if (st.impacted) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 980 * dt;
        p.rot += p.vr * dt;
      }
      const sc = st.impacted ? 1.02 : (0.94 + (p.by / 160) * 0.14);
      const pa = st.impacted ? Math.max(0, 1 - (elapsed - st.impactAt) * 0.62) : 1;
      if (pa > 0.02) drawPin(c, p, cx + p.x, pinAnchorY + p.y, sc, p.rot, pa);
    }

    // 6. 3D Blazing Cyber-Gold Bowling Ball hurtling down the 3D lane!
    const ballP = Math.min(1.28, elapsed / st.impactAt);
    if (ballP < 1.25) {
      const ease = Math.pow(Math.min(1, ballP), 1.65);
      const extra = ballP > 1 ? (ballP - 1) * 1.15 : 0;
      const by = laneBotY - (laneBotY - (pinAnchorY + 8)) * (ease + extra * 0.32);
      const br = (128 - 76 * ease) * (1 - extra * 0.5);
      const ballImg = SangoPokerAssets.get('ball');
      // Blazing fire trail while rolling
      if (!st.impacted && Math.random() < 0.78) {
        spawnParts(2, () => ({
          x: cx + (Math.random() - 0.5) * br * 0.7,
          y: by + br * 0.45,
          vx: (Math.random() - 0.5) * 90,
          vy: 70 + Math.random() * 140,
          grav: 0,
          drag: 0.92,
          sz: 8 + Math.random() * 12,
          col: Math.random() > 0.45 ? '#FB7185' : '#F59E0B',
          shape: 'flame',
          t: 0,
          life: 0.28 + Math.random() * 0.22,
          add: true,
        }));
      }
      c.save();
      c.translate(cx, by);
      c.rotate(elapsed * 13);
      c.globalCompositeOperation = 'lighter';
      if (ballImg && ballImg.complete && ballImg.naturalWidth > 0) {
        c.drawImage(ballImg, -br * 1.32, -br * 1.32, br * 2.64, br * 2.64);
      } else {
        const bg2 = c.createRadialGradient(0, 0, br * 0.1, 0, 0, br);
        bg2.addColorStop(0, '#FEF08A');
        bg2.addColorStop(0.55, '#F43F5E');
        bg2.addColorStop(1, 'rgba(244,63,94,0)');
        c.fillStyle = bg2;
        c.beginPath();
        c.arc(0, 0, br, 0, Math.PI * 2);
        c.fill();
      }
      c.restore();
    }

    // 7. Flash + AAA Title Slam Stamp!
    if (elapsed >= st.impactAt && elapsed < st.impactAt + 0.22) {
      const fp = 1 - (elapsed - st.impactAt) / 0.22;
      c.fillStyle = `rgba(254,240,138,${fp * (st.tier >= 3 ? 0.58 : 0.34)})`;
      c.fillRect(-30, -30, w + 60, h + 60);
    }

    if (elapsed < st.impactAt) {
      // Pre-impact warning telemetry banner
      c.save();
      c.textAlign = 'center';
      c.fillStyle = '#FDE68A';
      c.font = '900 13px system-ui,sans-serif';
      c.fillText(`🎭 ${st.count} LARP${st.count > 1 ? 'S' : ''} CAUGHT · ${st.victimName.toUpperCase()}`, cx, h * 0.14);
      c.fillStyle = '#FFFDF9';
      c.font = '900 32px "Hiragino Sans",system-ui,sans-serif';
      c.shadowColor = 'rgba(244,63,94,0.85)';
      c.shadowBlur = 22;
      c.fillText(st.tier >= 3 ? 'ORBITAL ABOLITION INCOMING' : (st.tier === 2 ? 'PREPARING TO COOK…' : 'INCOMING STRIKE…'), cx, h * 0.195);
      c.restore();
    } else {
      const slamP = Math.min(1, (elapsed - st.impactAt) / 0.22);
      const scale = 1.75 - 0.75 * (1 - Math.pow(1 - slamP, 3));
      const jpStamp = st.tier >= 3 ? '完全消滅' : (st.tier === 2 ? '炎上・調理済' : '一撃粉砕');
      const enStamp = st.tier >= 3
        ? `ABOLISHED · ${st.count} LARPS`
        : (st.tier === 2 ? `LITERALLY COOKED 🔥 · ${st.count} LARPS` : `STRIKE! · BLUFF CRUSHED`);
      const subTxt = `${st.isBoth ? 'BOTH PLAYERS' : st.victimName.toUpperCase()}  ·  ${st.larpWords.slice(0, 5).join('  ·  ')}`;

      c.save();
      c.translate(cx, h * 0.68);
      c.scale(scale, scale);
      c.textAlign = 'center';
      c.textBaseline = 'middle';

      // Japanese Sango Stamp
      c.fillStyle = st.tier >= 3 ? '#FECDD3' : '#FEF08A';
      c.font = '900 22px "Hiragino Mincho ProN","Noto Serif JP",sans-serif';
      c.shadowColor = 'rgba(225,29,72,0.9)';
      c.shadowBlur = 18;
      c.fillText(jpStamp, 0, -46);

      // Giant AAA Impact Headline
      const hg = c.createLinearGradient(0, -28, 0, 28);
      hg.addColorStop(0, '#FFFDF9');
      hg.addColorStop(0.5, '#FDE047');
      hg.addColorStop(1, '#FB7185');
      c.fillStyle = hg;
      c.font = `900 ${Math.min(56, Math.max(30, Math.round(w * 0.044)))}px system-ui,-apple-system,sans-serif`;
      c.shadowColor = 'rgba(225,29,72,0.95)';
      c.shadowBlur = 32;
      c.fillText(enStamp, 0, 0);

      // Caught Words Ribbon
      c.shadowBlur = 10;
      c.fillStyle = 'rgba(255,248,240,0.92)';
      c.font = '700 15px "Hiragino Sans",system-ui,sans-serif';
      c.fillText(subTxt, 0, 44);
      c.restore();
    }

    c.restore();
    return true;
  }

  function stop() {
    cine = null;
    particles = [];
    rings = [];
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
    document.querySelector('#gp-arena .pk-cine-skip')?.remove();
  }

  return { burst, playObliteration, stop, isPlaying: () => !!cine };
})();

const pokerFxMem = { msgId: '', roundKey: '', peerLockKey: '', outcomeKey: '', cineKey: '', lastSecTick: -1, lastCdTick: -1 };

function pokerSuitGlyph(suit) {
  if (suit === 'heart') return { sym: '♥', cls: 'red' };
  if (suit === 'diamond') return { sym: '♦', cls: 'red' };
  if (suit === 'club') return { sym: '♣', cls: 'dark' };
  return { sym: '♠', cls: 'dark' };
}

function renderPokerBigAvatar(acct, cls = '') {
  const col = acct?.avatar_color || '#F43F5E';
  const name = acct?.display_name || acct?.username || '?';
  const init = name.slice(0, 1).toUpperCase();
  const av = acct?.avatar_url
    ? `<img src="${esc(acct.avatar_url)}" alt="${esc(name)}">`
    : `<span class="pk-av-init">${esc(init)}</span>`;
  return `<div class="pk-seat-av${cls ? ' ' + cls : ''}" style="--seat-col:${esc(col)}">${av}</div>`;
}

function fmtCompactRank(rk) {
  const n = Number(rk) || 0;
  if (!n) return 'RARE';
  return n >= 1000 ? `#${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `#${n}`;
}

function renderDmPokerGameHtml(m, meAcct, peerAcct) {
  const pg = m.poker_game;
  const meId = dmState?.me_id || meAcct?.id || '';
  const peerId = m.from_account === meId ? m.to_account : m.from_account;
  const peerName = peerAcct?.display_name || peerAcct?.username || 'Friend';
  const meName = meAcct?.display_name || meAcct?.username || 'You';
  const phase = pg.phase || 'invite';
  const cards = Array.isArray(pg.cards) ? pg.cards : [];
  const cardCnt = cards.length || Number(pg.card_count) || 5;
  const perSec = Number(pg.per_card_secs) || 12;
  const isCreator = m.from_account === meId;
  const mySteals = Number(pg.steals?.[meId] || 0);
  const peerSteals = Number(pg.steals?.[peerId] || 0);
  const myLarp = Number(pg.larp_counts?.[meId] || 0);
  const peerLarp = Number(pg.larp_counts?.[peerId] || 0);

  const miniFanHtml = `<div class="pk-mini-fan" aria-hidden="true">${cards.slice(0, 5).map((c, idx) => {
    const sg = pokerSuitGlyph(c.suit);
    const rev = !!c.outcome || phase === 'finished';
    const oCls = rev ? (c.outcome === 'steal' ? ' stolen' : (c.outcome === 'double_larp' ? ' larp' : ' ok')) : '';
    return `<span class="pk-mini-c${rev ? ' rev' : ''}${oCls}" style="--fi:${idx}"><span class="pk-mini-rk ${sg.cls}">${esc(c.card_rank || 'A')}${sg.sym}</span></span>`;
  }).join('')}</div>`;

  if (phase === 'invite') {
    return `
      <div class="gp-card pk-dm-card${!isCreator ? ' my-turn' : ''}" data-poker-card="${esc(m.id)}">
        <div class="gp-card-top">
          <div class="gp-card-title"><span>♠</span><span>Sango Poker</span></div>
          <span class="gp-pill${!isCreator ? ' turn' : ' wait'}">${cardCnt}R · ${perSec}s</span>
        </div>
        ${miniFanHtml}
        <div class="gp-card-acts">
          ${isCreator
            ? `<button type="button" class="btn-sub" data-gp-open="${esc(m.id)}" style="padding:5px 12px;font-size:11.5px">Table ♠</button>`
            : `<button type="button" class="btn-sub" data-p-decline="${esc(m.id)}" style="padding:5px 11px;font-size:11.5px">Fold</button>
               <button type="button" class="btn-pill pk-gold-btn" data-p-accept="${esc(m.id)}" style="padding:6px 14px;font-size:12px">♠ Sit &amp; Deal</button>`}
        </div>
      </div>`;
  }
  if (phase === 'declined') {
    return `
      <div class="gp-card pk-dm-card" data-poker-card="${esc(m.id)}" style="opacity:.7">
        <div class="gp-card-top">
          <div class="gp-card-title"><span>♠</span><span>Sango Poker</span></div>
          <span class="gp-pill wait">Folded</span>
        </div>
        <div class="gp-card-acts"><button type="button" class="btn-sub" data-p-new="1" style="padding:5px 11px;font-size:11px">♠ Deal Again</button></div>
      </div>`;
  }
  if (phase === 'finished') {
    const winTxt = pg.winner_id === meId ? `👑 ${meName}` : (pg.winner_id === peerId ? `👑 ${peerName}` : `🤝 Split`);
    return `
      <div class="gp-card pk-dm-card finished" data-poker-card="${esc(m.id)}">
        <div class="gp-card-top">
          <div class="gp-card-title"><span>♠</span><span>Sango Poker</span></div>
          <span class="gp-pill done">${esc(winTxt)}</span>
        </div>
        ${miniFanHtml}
        <div class="gp-card-vs">
          <span class="gp-vs-side">${renderDmMiniAv(meAcct)} <b>♠${mySteals}</b>${myLarp > 0 ? ` <span class="pk-larp-inline">🎭${myLarp}</span>` : ''}</span>
          <span class="gp-vs-sep">·</span>
          <span class="gp-vs-side">${renderDmMiniAv(peerAcct)} <b>♠${peerSteals}</b>${peerLarp > 0 ? ` <span class="pk-larp-inline">🎭${peerLarp}</span>` : ''}</span>
        </div>
        <div class="gp-card-acts">
          <button type="button" class="btn-sub" data-gp-open="${esc(m.id)}" style="padding:5px 12px;font-size:11.5px">Showdown</button>
          <button type="button" class="btn-pill pk-gold-btn" data-p-new="1" style="padding:5px 12px;font-size:11.5px">♠ Rematch</button>
        </div>
      </div>`;
  }
  const curR = (Number(pg.current_card_idx) || 0) + 1;
  return `
    <div class="gp-card pk-dm-card my-turn" data-poker-card="${esc(m.id)}">
      <div class="gp-card-top">
        <div class="gp-card-title"><span>♠</span><span>Sango Poker</span></div>
        <span class="gp-pill turn">⚡ LIVE · R${curR}/${cardCnt}</span>
      </div>
      ${miniFanHtml}
      <div class="gp-card-acts">
        <button type="button" class="btn-pill pk-gold-btn" data-gp-open="${esc(m.id)}" style="padding:6px 14px;font-size:12px">⚡ Join R${curR}</button>
      </div>
    </div>`;
}

function openGameArena(msgId) {
  gpArenaMsgId = msgId;
  SangoPokerAssets.preload();
  const el = $('#gp-arena');
  if (el) el.hidden = false;
  renderGameArena();
}

function closeGameArena() {
  gpArenaMsgId = null;
  dmActiveDrawingMsg.id = '';
  SangoBowlingFX.stop();
  const el = $('#gp-arena');
  if (el) { el.classList.remove('pk-fullscreen'); el.hidden = true; el.innerHTML = ''; }
}

function buildPokerObliterationPayload(pg, meAcct, peerAcct, meId, peerId) {
  const cards = Array.isArray(pg.cards) ? pg.cards : [];
  const myLarp = Number(pg.larp_counts?.[meId] || 0);
  const peerLarp = Number(pg.larp_counts?.[peerId] || 0);
  const myWords = [];
  const peerWords = [];
  for (const c of cards) {
    const dem = Array.isArray(c.demoted_accounts) ? c.demoted_accounts : [];
    if (dem.includes(meId) && c.word) myWords.push(c.word);
    if (dem.includes(peerId) && c.word) peerWords.push(c.word);
  }
  const total = myLarp + peerLarp;
  if (total <= 0) return null;
  const bothTied = myLarp > 0 && myLarp === peerLarp;
  const targetIsPeer = peerLarp >= myLarp;
  const victim = targetIsPeer ? peerAcct : meAcct;
  const vName = victim?.display_name || victim?.username || 'LARPer';
  const words = bothTied
    ? Array.from(new Set([...peerWords, ...myWords]))
    : (targetIsPeer ? peerWords : myWords);
  return {
    larpCount: bothTied ? total : Math.max(myLarp, peerLarp),
    larpWords: words.length ? words : cards.map(c => c.word).filter(Boolean).slice(0, 3),
    victimName: vName,
    victimAvatar: victim?.avatar_url || '',
    victimColor: victim?.avatar_color || '#F43F5E',
    isBoth: bothTied,
  };
}

function renderPoker3dChips(steals, larps) {
  const sStacks = Math.min(5, Math.max(0, Number(steals) || 0));
  const lStacks = Math.min(5, Math.max(0, Number(larps) || 0));
  const mk = (n, cls) => n > 0
    ? `<span class="pk-chip-stack ${cls}" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i style="--si:${i}"></i>`).join('')}</span>`
    : '';
  return `<div class="pk-3d-stacks">${mk(sStacks, 'gold')}${mk(lStacks, 'crimson')}</div>`;
}

function renderGameArena(popWords = null) {
  const host = $('#gp-arena');
  if (!host || !gpArenaMsgId || !dmState) return;
  const m = (dmState.messages || []).find(x => x.id === gpArenaMsgId);
  if (!m || (!m.game && !m.draw_game && !m.poker_game)) { closeGameArena(); return; }
  const meId = dmState.me_id;
  const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account || { id: meId, display_name: 'You' };
  const peerId = m.from_account === meId ? m.to_account : m.from_account;
  const peerAcct = (dmState.peers || []).find(p => p.id === peerId) || (state.accounts || []).find(a => a.id === peerId) || { id: peerId, display_name: 'Friend' };
  const meName = meAcct.display_name || meAcct.username || 'You';
  const peerName = peerAcct.display_name || peerAcct.username || 'Friend';

  // Preserve guess input while typing
  const prevInp = host.querySelector(`input[data-d-guess-inp="${CSS.escape(m.id)}"]`);
  const prevFocused = prevInp && document.activeElement === prevInp;
  const prevVal = prevInp ? prevInp.value : '';

  // ================= SANGO POKER (珊瑚ポーカー) — SIMULTANEOUS CYBER-CASINO TABLE =================
  if (m.poker_game) {
    const pg = m.poker_game;
    const phase = pg.phase || 'invite';
    const cards = Array.isArray(pg.cards) ? pg.cards : [];
    const cardCnt = cards.length || Number(pg.card_count) || 5;
    const perSec = Number(pg.per_card_secs) || 12;
    const isCreator = m.from_account === meId;
    const curIdx = Number(pg.current_card_idx) || 0;
    const startedAt = Number(pg.card_started_at_unix) || 0;
    const revealAt = Number(pg.reveal_started_at_unix) || 0;
    const nowS = dmServerNowSec();

    const isCountdown = phase === 'playing' && startedAt > 0 && nowS < startedAt;
    const countdownRem = isCountdown ? Math.max(1, startedAt - nowS) : 0;
    const isLiveRound = phase === 'playing' && startedAt > 0 && nowS >= startedAt && curIdx < cards.length;
    const isReveal = phase === 'reveal' && curIdx < cards.length;
    const isFinished = phase === 'finished';

    const curCard = cards[curIdx] || null;
    const myAnsCur = curCard?.answers?.[meId] || null;
    const lockedList = Array.isArray(curCard?.locked_players) ? curCard.locked_players : [];
    const meLocked = !!myAnsCur || lockedList.includes(meId);
    const peerLocked = lockedList.includes(peerId);

    const mySteals = Number(pg.steals?.[meId] || 0);
    const peerSteals = Number(pg.steals?.[peerId] || 0);
    const myLarpMatch = Number(pg.larp_counts?.[meId] || 0);
    const peerLarpMatch = Number(pg.larp_counts?.[peerId] || 0);
    const myLarpLife = Number(dmState?.larp_totals?.[meId] || 0) + (isFinished ? 0 : myLarpMatch);
    const peerLarpLife = Number(dmState?.larp_totals?.[peerId] || 0) + (isFinished ? 0 : peerLarpMatch);

    // Fire cybernetic FX once per state transition!
    if (pokerFxMem.msgId !== m.id) {
      pokerFxMem.msgId = m.id;
      pokerFxMem.roundKey = '';
      pokerFxMem.peerLockKey = '';
      pokerFxMem.outcomeKey = '';
      pokerFxMem.cineKey = '';
    }
    const liveKey = isLiveRound ? `${curIdx}:live` : '';
    if (liveKey && pokerFxMem.roundKey !== liveKey) {
      pokerFxMem.roundKey = liveKey;
      SangoPokerFX.play('flip');
    }
    const plKey = (isLiveRound && peerLocked && !meLocked) ? `${curIdx}:pl` : '';
    if (plKey && pokerFxMem.peerLockKey !== plKey) {
      pokerFxMem.peerLockKey = plKey;
      SangoPokerFX.play('peerLock');
    }
    const revCard = isReveal ? curCard : (isFinished ? cards[cards.length - 1] : null);
    const outKey = revCard?.outcome ? `${isFinished ? 'fin' : curIdx}:${revCard.outcome}` : '';
    let fxTableCls = '';
    let burstKind = '';
    if (outKey && pokerFxMem.outcomeKey !== outKey) {
      pokerFxMem.outcomeKey = outKey;
      if (isFinished && pg.winner_id === meId) {
        SangoPokerFX.play('victory');
        fxTableCls = ' pk-fx-steal';
        burstKind = 'gold';
      } else if (revCard.outcome === 'steal') {
        const iStole = revCard.stolen_by === meId;
        SangoPokerFX.play(iStole ? 'stealWin' : 'larpHit');
        fxTableCls = iStole ? ' pk-fx-steal' : ' pk-fx-glitch';
        burstKind = iStole ? 'gold' : 'red';
      } else if (revCard.outcome === 'double_larp') {
        SangoPokerFX.play('larpHit');
        fxTableCls = ' pk-fx-glitch';
        burstKind = 'red';
      } else if (revCard.outcome === 'verified') {
        SangoPokerFX.play('verified');
        fxTableCls = ' pk-fx-verified';
        burstKind = 'green';
      }
    }

    // Round LED Telemetry Strip (R1 • R2 • R3 • R4 • R5)
    const roundLedsHtml = `<div class="pk-leds" aria-label="Rounds">${cards.map((c, idx) => {
      let cls = '';
      if (c.outcome === 'steal') cls = c.stolen_by === meId ? ' steal-me' : ' steal-peer';
      else if (c.outcome === 'verified') cls = ' ok';
      else if (c.outcome === 'double_larp') cls = ' larp';
      else if ((phase === 'playing' || phase === 'reveal') && idx === curIdx) cls = ' live';
      return `<span class="pk-led${cls}" title="R${idx + 1}">R${idx + 1}</span>`;
    }).join('')}</div>`;

    // Circular SVG Timer Ring (matches fast 1s deal & 3s auto-reveal!)
    const ringTotal = isCountdown ? 1 : (isReveal ? 3 : perSec);
    const ringStart = isCountdown ? (startedAt - 1) : (isReveal ? revealAt : startedAt);
    const ringRem = isCountdown
      ? countdownRem
      : (isReveal ? Math.max(0, 3 - Math.max(0, nowS - revealAt))
        : (isLiveRound ? Math.max(0, perSec - Math.max(0, nowS - startedAt)) : perSec));
    const ringPct = ringTotal > 0 ? Math.max(0, Math.min(1, ringRem / ringTotal)) : 0;
    const ringCircum = 138.23; // 2 * PI * 22
    const ringDash = (ringCircum * (1 - ringPct)).toFixed(1);
    const ringMode = isCountdown ? 'cd' : (isReveal ? 'rev' : (ringRem <= 4 && isLiveRound ? 'urg' : 'live'));
    const timerRingHtml = (isCountdown || isLiveRound || isReveal) ? `
      <div class="pk-ring ${ringMode}" data-pk-ring="${esc(m.id)}" data-pk-phase="${esc(phase)}" data-pk-start="${ringStart}" data-pk-dur="${ringTotal}" data-pk-flip-at="${startedAt}" data-pk-cidx="${curIdx}">
        <svg viewBox="0 0 52 52" width="54" height="54">
          <circle class="pk-ring-bg" cx="26" cy="26" r="22"/>
          <circle class="pk-ring-fg" cx="26" cy="26" r="22" stroke-dasharray="${ringCircum}" stroke-dashoffset="${ringDash}"/>
        </svg>
        <span class="pk-ring-num" data-pk-ring-num>${isCountdown ? countdownRem : Math.ceil(ringRem)}</span>
      </div>` : '';

    // Dealer Equalizer Core (Ultra-minimal cyber telemetry!)
    const eqMode = isReveal || isFinished
      ? (revCard?.outcome === 'steal' ? 'steal' : (revCard?.outcome === 'double_larp' ? 'larp' : 'ok'))
      : (isLiveRound ? 'live' : (isCountdown ? 'cd' : 'idle'));
    const dealerSignal = isCountdown
      ? `DEALING R${curIdx + 1}`
      : (isLiveRound
        ? (meLocked && !peerLocked ? `⚡ LOCKED` : (peerLocked && !meLocked ? `⚡ ${peerName.toUpperCase()} LOCKED` : `R${curIdx + 1} · LIVE`))
        : (pg.dealer_line || `${cardCnt}R · ${perSec}s`));

    // Render the 3 / 5 / 7 cards across the 3D felt!
    const cardsFeltHtml = cards.map((c, idx) => {
      const sg = pokerSuitGlyph(c.suit);
      const myAns = c.answers?.[meId] || null;
      const peerAns = c.answers?.[peerId] || null;
      const isCurrent = (isLiveRound || isCountdown || isReveal) && idx === curIdx;
      const resolved = !!c.outcome;
      const isFaceUp = resolved || (isLiveRound && idx === curIdx);

      if (!isFaceUp) {
        const showCd = isCountdown && idx === curIdx;
        return `
          <div class="pk-card is-back${showCd ? ' is-countdown' : ''}" style="--ci:${idx}">
            <div class="pk-card-back-inner">
              <div class="pk-back-corner tl">${esc(c.card_rank || 'A')}${sg.sym}</div>
              ${showCd
                ? `<div class="pk-cd-reticle"><span class="pk-cd-num" data-pk-cd-num>${countdownRem}</span><span class="pk-cd-lbl">R${idx + 1}</span></div>`
                : `<div class="pk-back-sus-float">${Number(c.larp_pct || 85)}% SUS</div>`}
              <div class="pk-back-corner br">${esc(c.card_rank || 'A')}${sg.sym}</div>
            </div>
          </div>`;
      }

      let statusRibbon = '';
      let stateCls = isCurrent && isLiveRound ? ' is-active pk-flip-in' : ' is-resolved';
      let peerBadges = '';
      if (resolved) {
        const mkDot = (acct, ans) => {
          const st = ans?.correct ? 'ok' : 'no';
          const ic = ans?.correct ? '✓' : (ans?.folded ? 'F' : (ans?.timed_out ? '⏱' : '✕'));
          return `<span class="pk-pdot ${st}" title="${esc(acct.display_name || '')}">${renderDmMiniAv(acct)}<span>${ic}</span></span>`;
        };
        peerBadges = `<div class="pk-card-pdots">${mkDot(meAcct, myAns)}${mkDot(peerAcct, peerAns)}</div>`;

        if (c.outcome === 'steal') {
          const iStole = c.stolen_by === meId;
          stateCls += iStole ? ' is-stolen-me' : ' is-stolen-peer';
          if (isReveal && idx === curIdx) stateCls += ' is-reveal-hero';
          statusRibbon = `<div class="pk-card-stamp steal">${renderDmMiniAv(iStole ? meAcct : peerAcct)}<span>${iStole ? 'STOLEN ⚡' : 'LOST ⚡'}</span></div>`;
        } else if (c.outcome === 'verified') {
          stateCls += ' is-verified';
          if (isReveal && idx === curIdx) stateCls += ' is-reveal-hero';
          statusRibbon = `<div class="pk-card-stamp ok">✓ SPLIT</div>`;
        } else {
          stateCls += ' is-double-larp';
          if (isReveal && idx === curIdx) stateCls += ' is-reveal-hero';
          statusRibbon = `<div class="pk-card-stamp larp">🎭 LARP ×2</div>`;
        }
      } else if (myAns) {
        stateCls += myAns.correct ? ' is-my-ok' : ' is-my-miss';
        statusRibbon = `<div class="pk-card-stamp ${myAns.correct ? 'ok' : 'larp'}">${myAns.correct ? '✓ LOCKED' : '✕ LOCKED'}</div>`;
      } else {
        statusRibbon = `<div class="pk-card-stamp live">R${idx + 1} ⚡</div>`;
      }

      const canLookup = (resolved || !!myAns) && c.word;
      return `
        <div class="pk-card is-front${stateCls}" style="--ci:${idx}">
          <div class="pk-card-corner tl ${sg.cls}">
            <span class="pk-crk">${esc(c.card_rank || 'A')}</span>
            <span class="pk-csym">${sg.sym}</span>
          </div>
          <div class="pk-card-sus-pill">${Number(c.larp_pct || 85)}% · ${esc(fmtCompactRank(c.freq_rank))}</div>
          <div class="pk-card-center">
            <div class="pk-card-word${canLookup ? ' tok' : ''}"${canLookup ? ` data-word="${esc(c.word)}" data-surf="${esc(c.word)}" data-pos="" data-ctx="${esc(c.word)}" data-autoign="0"` : ''}>${esc(c.word)}</div>
            ${(resolved || myAns) && c.reading && c.reading !== c.word ? `<div class="pk-card-read">${esc(c.reading)}</div>` : ''}
            ${(resolved || myAns) && c.meaning ? `<div class="pk-card-mean" title="${esc(c.meaning)}">${esc(c.meaning)}</div>` : ''}
          </div>
          <div class="pk-card-foot">${peerBadges}${statusRibbon}</div>
          <div class="pk-card-corner br ${sg.cls}">
            <span class="pk-crk">${esc(c.card_rank || 'A')}</span>
            <span class="pk-csym">${sg.sym}</span>
          </div>
        </div>`;
    }).join('');

    // Plasma Beam Overlay on Round Reveal / Steal!
    let plasmaHtml = '';
    if ((isReveal || isFinished) && revCard?.outcome === 'steal') {
      const iStole = revCard.stolen_by === meId;
      plasmaHtml = `<div class="pk-plasma-beam ${iStole ? 'to-me' : 'to-peer'}" aria-hidden="true"></div>`;
    }

    const obPayload = isFinished ? buildPokerObliterationPayload(pg, meAcct, peerAcct, meId, peerId) : null;

    // Minimal Cyber Action Deck (Chunky, Tactile High-Stakes Controls!)
    let consoleHtml = '';
    if (phase === 'invite') {
      const cntBtns = [3, 5, 7].map(n =>
        `<button type="button" class="pk-seg-btn${cardCnt === n ? ' on' : ''}" data-p-cnt="${esc(m.id)}:${n}">${n}<span>R</span></button>`
      ).join('');
      const secBtns = [10, 12, 15].map(s =>
        `<button type="button" class="pk-seg-btn${perSec === s ? ' on' : ''}" data-p-sec="${esc(m.id)}:${s}">${s}<span>s</span></button>`
      ).join('');
      consoleHtml = `
        <div class="pk-console pk-lobby">
          <div class="pk-lobby-deck">
            <div class="pk-seg-group">
              <span class="pk-seg-lbl">ROUNDS</span>
              <div class="pk-seg-pills">${cntBtns}</div>
            </div>
            <div class="pk-seg-group">
              <span class="pk-seg-lbl">CLOCK</span>
              <div class="pk-seg-pills">${secBtns}</div>
            </div>
            ${!isCreator ? `
              <div class="pk-lobby-acts">
                <button type="button" class="btn-sub pk-big-fold" data-p-decline="${esc(m.id)}">FOLD</button>
                <button type="button" class="btn-pill pk-gold-btn pk-big-cta" data-p-accept="${esc(m.id)}">♠ SIT &amp; DEAL</button>
              </div>` : ''}
          </div>
        </div>`;
    } else if (isCountdown) {
      consoleHtml = `
        <div class="pk-console pk-cd-console">
          <div class="pk-cd-banner">⚡ R${curIdx + 1}/${cardCnt} · <span data-pk-cd-num>${countdownRem}</span></div>
        </div>`;
    } else if (isLiveRound && curCard) {
      if (meLocked) {
        consoleHtml = `
          <div class="pk-console pk-locked-wait">
            <div class="pk-locked-pill ${myAnsCur?.correct ? 'ok' : 'no'}">
              <span>${myAnsCur?.correct ? '✓' : '✕'}</span>
              <span>${esc(curCard.word)}</span>
              <span class="pk-locked-mean">${esc(curCard.meaning || '')}</span>
            </div>
            <div class="pk-pulse-wait"><span class="pk-radar-dot"></span>${esc(peerName)}…</div>
          </div>`;
      } else {
        const choicesHtml = (curCard.choices || []).map((ch, ci) => `
          <button type="button" class="pk-choice-btn" data-p-choice="${esc(m.id)}:${curIdx}:${ci}">
            <span class="pk-choice-key">${ci + 1}</span>
            <span class="pk-choice-txt">${esc(ch)}</span>
          </button>`).join('');
        consoleHtml = `
          <div class="pk-console pk-live-console">
            <div class="pk-choice-grid">${choicesHtml}</div>
            <div class="pk-live-acts">
              <span class="pk-hotkeys"><kbd class="pk-kbd">1</kbd><kbd class="pk-kbd">2</kbd><kbd class="pk-kbd">3</kbd><kbd class="pk-kbd">4</kbd></span>
              <button type="button" class="btn-sub pk-fold-btn" data-p-fold="${esc(m.id)}:${curIdx}">FOLD</button>
            </div>
          </div>`;
      }
    } else if (isReveal && curCard) {
      const iStole = curCard.outcome === 'steal' && curCard.stolen_by === meId;
      const peerStole = curCard.outcome === 'steal' && curCard.stolen_by === peerId;
      const bannerTxt = iStole
        ? `⚡ STOLEN · ${peerName} → LEARNING`
        : (peerStole ? `💀 STOLEN BY ${peerName.toUpperCase()} · LARP +1`
          : (curCard.outcome === 'verified' ? `✓ CLEAN SPLIT` : `🎭 DOUBLE LARP · BOTH → LEARNING`));
      const bCls = iStole ? 'steal-me' : (curCard.outcome === 'verified' ? 'ok' : 'larp');
      consoleHtml = `
        <div class="pk-console pk-reveal-console ${bCls}">
          <div class="pk-rev-banner">${esc(bannerTxt)}</div>
          <button type="button" class="btn-pill pk-gold-btn" data-p-next="${esc(m.id)}" style="padding:8px 20px;font-size:13px">R${curIdx + 2} →</button>
        </div>`;
    } else if (isFinished) {
      const winAcct = pg.winner_id === meId ? meAcct : (pg.winner_id === peerId ? peerAcct : null);
      const winHeadline = pg.winner_id === meId
        ? `${meName} WINS`
        : (pg.winner_id === peerId ? `${peerName} WINS` : 'SPLIT POT');
      const strikeBtn = obPayload
        ? `<button type="button" class="btn-sub pk-bowl-btn" data-p-obliterate="${esc(m.id)}">🎳 ${obPayload.larpCount >= 4 ? 'ABOLISH' : (obPayload.larpCount >= 2 ? 'COOK' : 'STRIKE')} (${obPayload.larpCount})</button>`
        : '';
      consoleHtml = `
        <div class="pk-console pk-showdown-bar">
          <div class="pk-sd-left">
            ${winAcct ? renderPokerBigAvatar(winAcct, 'is-winner') : '<div class="pk-tie-ic">🤝</div>'}
            <div>
              <div class="pk-sd-title">♠ ${esc(winHeadline)} · ${mySteals}–${peerSteals}</div>
              <div class="pk-sd-sub">🎭 LARP ${myLarpMatch}–${peerLarpMatch}</div>
            </div>
          </div>
          <div class="pk-sd-acts">
            ${strikeBtn}
            <button type="button" class="btn-pill pk-gold-btn pk-big-cta" data-p-new="1">♠ REMATCH</button>
          </div>
        </div>`;
    }

    const peerSeatCls = [
      'pk-seat peer pk-avatar-3d',
      (phase === 'invite' && isCreator) || (isLiveRound && !peerLocked) ? 'scanning' : '',
      isLiveRound && peerLocked ? 'locked' : '',
      (isReveal || isFinished) && revCard?.demoted_accounts?.includes(peerId) ? 'larp-hit' : '',
      isFinished && pg.winner_id === peerId ? 'winner' : '',
    ].filter(Boolean).join(' ');
    const meSeatCls = [
      'pk-seat me pk-avatar-3d',
      (phase === 'invite' && !isCreator) || (isLiveRound && !meLocked) ? 'active' : '',
      (phase === 'invite' && isCreator) || (isLiveRound && meLocked) ? 'locked' : '',
      (isReveal || isFinished) && revCard?.demoted_accounts?.includes(meId) ? 'larp-hit' : '',
      isFinished && pg.winner_id === meId ? 'winner' : '',
    ].filter(Boolean).join(' ');

    const peerStatusBadge = phase === 'invite'
      ? (isCreator
          ? '<span class="pk-neural-tag scan"><span class="pk-radar-dot"></span> WAITING</span>'
          : '<span class="pk-neural-tag locked">⚡ READY</span>')
      : (isLiveRound
          ? (peerLocked ? '<span class="pk-neural-tag locked">⚡ LOCKED</span>' : '<span class="pk-neural-tag scan"><span class="pk-radar-dot"></span> LIVE</span>')
          : '');
    const meStatusBadge = phase === 'invite'
      ? (isCreator ? '<span class="pk-neural-tag locked">⚡ READY</span>' : '')
      : (isLiveRound
          ? (meLocked ? '<span class="pk-neural-tag locked">⚡ LOCKED</span>' : '')
          : '');

    const muteSvg = SangoPokerFX.isMuted()
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
      : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
    const muteBtnHtml = `<button type="button" class="btn-sub pk-mute-btn" data-p-mute="1" title="Toggle synth audio">${muteSvg}</button>`;

    // Preserve active FX canvas & skip button across DOM updates!
    const existingCanvas = host.querySelector('#pk-fx-canvas');
    const existingSkip = host.querySelector('.pk-cine-skip');
    host.classList.add('pk-fullscreen');
    host.innerHTML = `
      <div class="pk-world-bg" aria-hidden="true"></div>
      <div class="gp-arena-hd pk-arena-hd">
        <div style="display:flex;align-items:center;gap:10px">
          <button type="button" class="btn-sub pk-back-btn" data-gp-close="1" title="Leave table">←</button>
          <div class="gp-card-title" style="font-size:15.5px">
            <span style="color:#FBBF24">♠</span>
            <span>Sango Poker</span>
            <span class="pk-hd-jp">珊瑚ポーカー</span>
          </div>
          ${roundLedsHtml}
        </div>
        <div class="dm-game-scores">
          ${muteBtnHtml}
          <span class="dm-gscore me">${renderDmMiniAv(meAcct)}<span>♠${mySteals}</span><span class="pk-larp-chip${myLarpLife > 0 ? ' hot' : ''}">🎭${myLarpLife}</span></span>
          <span class="dm-gscore peer">${renderDmMiniAv(peerAcct)}<span>♠${peerSteals}</span><span class="pk-larp-chip${peerLarpLife > 0 ? ' hot' : ''}">🎭${peerLarpLife}</span></span>
        </div>
      </div>
      <div class="gp-arena-body pk-arena-body">
        <div class="pk-stage">
          <div class="pk-table${fxTableCls}">
            <div class="pk-table-watermark" aria-hidden="true">珊瑚</div>
            ${plasmaHtml}
            <div class="pk-top-row">
              <div class="pk-dealer-core ${eqMode}">
                <div class="pk-eq" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div>
                <div class="pk-dealer-signal">${esc(dealerSignal)}</div>
                ${timerRingHtml}
              </div>

              <div class="pk-dealer-3d ${eqMode}" aria-hidden="true">
                <img src="/poker-assets/dealer_3d.jpg" alt="" decoding="async">
                <span class="pk-dealer-3d-tag">SANGO HOUSE</span>
              </div>

              <div class="${peerSeatCls}">
                ${renderPoker3dChips(peerSteals, peerLarpMatch)}
                <div class="pk-seat-meta" style="align-items:flex-end">
                  <div class="pk-seat-name">${peerStatusBadge}${isFinished && pg.winner_id === peerId ? '👑 ' : ''}${esc(peerName)}</div>
                  <div class="pk-seat-chips">
                    <span class="pk-chip steal">♠ ${peerSteals}</span>
                    <span class="pk-chip larp${peerLarpLife > 0 ? ' hot' : ''}">🎭 ${peerLarpLife}</span>
                  </div>
                </div>
                ${renderPokerBigAvatar(peerAcct, (isFinished && pg.winner_id === peerId) ? 'is-winner' : '')}
              </div>
            </div>

            <div class="pk-felt-stage">
              <div class="pk-felt-cards count-${cardCnt}">
                ${cardsFeltHtml}
              </div>
            </div>

            <div class="pk-bottom-bar">
              <div class="${meSeatCls}">
                ${renderPokerBigAvatar(meAcct, (isFinished && pg.winner_id === meId) ? 'is-winner' : '')}
                <div class="pk-seat-meta">
                  <div class="pk-seat-name">${esc(meName)} <span class="pk-you-tag">YOU</span>${isFinished && pg.winner_id === meId ? ' 👑' : ''}${meStatusBadge}</div>
                  <div class="pk-seat-chips">
                    <span class="pk-chip steal">♠ ${mySteals}</span>
                    <span class="pk-chip larp${myLarpLife > 0 ? ' hot' : ''}">🎭 ${myLarpLife}</span>
                  </div>
                </div>
                ${renderPoker3dChips(mySteals, myLarpMatch)}
              </div>
              ${consoleHtml}
            </div>
          </div>
        </div>
      </div>`;
    if (existingCanvas) host.appendChild(existingCanvas);
    if (existingSkip) host.appendChild(existingSkip);

    // Fire 60fps Canvas2D celebration/impact spark burst on round outcome!
    if (burstKind && !SangoBowlingFX.isPlaying()) {
      const col = burstKind === 'gold' ? '#FBBF24' : (burstKind === 'green' ? '#34D399' : '#FB7185');
      SangoBowlingFX.burst(host.clientWidth * 0.5, host.clientHeight * 0.48, col, 32);
    }

    // Auto-launch the 60fps Bowling-Alley LARP Obliteration Cinematic once on Showdown when LARPs were caught!
    if (isFinished && obPayload && pokerFxMem.cineKey !== m.id) {
      pokerFxMem.cineKey = m.id;
      setTimeout(() => {
        if (gpArenaMsgId === m.id) SangoBowlingFX.playObliteration(obPayload);
      }, 240);
    }
    return;
  }

  host.classList.remove('pk-fullscreen');
  if (m.game) {
    const g = m.game;
    const phase = g.phase || 'finished';
    const dur = Number(g.duration_secs) || 45;
    const startedAt = Number(g.started_at_unix) || 0;
    const myTurn = g.turn_owner === meId;
    const submitted = Array.isArray(g.submitted_by) ? g.submitted_by : [];
    const turnNum = submitted.length >= 1 ? 2 : 1;
    const { meCnt, peerCnt, bothCnt, total } = gpWordCounts(g, meId, peerId);
    const isFinished = phase === 'finished';
    const canPlay = phase === 'playing' && myTurn && startedAt > 0;
    const filter = dmGameFilterByMsg[m.id] || 'all';

    let bodyHtml = '';
    let footLeft = '';
    let footRight = '';

    if (phase === 'invite' || phase === 'lobby') {
      const isCreator = m.from_account === meId;
      bodyHtml = `
        <div class="dm-lobby-box" style="padding:26px;text-align:center;gap:14px">
          <div style="font-size:28px">⚔</div>
          <div style="font-family:var(--font-display);font-size:20px;font-weight:800">${isCreator ? `Waiting for ${esc(peerName)} to accept…` : `${esc(peerName)} challenged you!`}</div>
          <div style="font-size:13px;color:var(--muted)">${total} words · ${dur}s per blind turn · Each player's picks stay hidden until both turns lock.</div>
          <div style="display:flex;justify-content:center;gap:10px;margin-top:6px">
            ${isCreator
              ? `<button type="button" class="btn-sub" data-g-decline="${esc(m.id)}">Cancel Invite</button>`
              : `<button type="button" class="btn-sub" data-g-decline="${esc(m.id)}">Decline</button>
                 <button type="button" class="btn-pill" data-g-accept="${esc(m.id)}">Accept &amp; Play ▶</button>`}
          </div>
        </div>`;
    } else if (phase === 'playing' && !myTurn) {
      bodyHtml = `
        <div class="dm-lobby-box" style="padding:32px;text-align:center;gap:12px">
          <div style="font-size:32px">🔒</div>
          <div style="font-family:var(--font-display);font-size:20px;font-weight:800">${esc(peerName)}'s Turn</div>
          <div style="font-size:13px;color:var(--muted)">${submitted.includes(meId)
            ? `Your Turn 1 picks are locked (${meCnt}/${total}). Results reveal automatically once ${esc(peerName)} locks Turn 2!`
            : `Waiting for ${esc(peerName)} to finish Turn 1. You'll be up next with a blind ${dur}s timer!`}</div>
        </div>`;
      footLeft = `<span class="dm-turn-badge wait">🔒 Locked until ${esc(peerName)} finishes</span>`;
    } else if (phase === 'playing' && myTurn && startedAt === 0) {
      bodyHtml = `
        <div class="dm-lobby-box" style="padding:32px;text-align:center;gap:14px">
          <div style="font-size:34px">⚔</div>
          <div style="font-family:var(--font-display);font-size:21px;font-weight:800">Turn ${turnNum} of 2 · Ready?</div>
          <div style="font-size:13px;color:var(--muted)">You have <b>${dur} seconds</b> to tap every Japanese word you know. ${turnNum === 2 ? `${esc(peerName)}'s picks are locked &amp; hidden until you submit!` : 'Your picks stay hidden until both players finish.'}</div>
          <div><button type="button" class="btn-pill" data-gp-begin-word="${esc(m.id)}" style="padding:10px 24px;font-size:14px">▶ Start ${dur}s Turn</button></div>
        </div>`;
      footLeft = `<span class="dm-turn-badge">Clock starts when you tap Start</span>`;
    } else {
      // Active playing board OR Permanent Set Outcome board
      const winTxt = g.winner_id === meId
        ? `🏆 ${meName} wins ${meCnt}–${peerCnt}!`
        : (g.winner_id === peerId ? `🏆 ${peerName} wins ${peerCnt}–${meCnt}!` : `🤝 Draw ${meCnt}–${peerCnt}!`);
      const visible = g.items.filter(it => {
        if (!isFinished) return true;
        const c = it.checked_by || [];
        const hasMe = c.includes(meId), hasPeer = c.includes(peerId);
        if (filter === 'peer') return hasPeer;
        if (filter === 'both') return hasMe && hasPeer;
        if (filter === 'left') return !hasMe && !hasPeer;
        return true;
      });
      const tilesHtml = visible.map(it => {
        const c = it.checked_by || [];
        const hasMe = c.includes(meId);
        const hasPeer = isFinished && c.includes(peerId);
        const stCls = hasMe && hasPeer ? ' by-both' : (hasMe ? ' by-me' : (hasPeer ? ' by-peer' : ''));
        const popCls = (popWords && popWords.has(it.word)) ? ' peer-pop' : '';
        const avs = (hasMe ? renderDmMiniAv(meAcct) : '') + (hasPeer ? renderDmMiniAv(peerAcct) : '');
        return `
          <div class="dm-gtile${stCls}${popCls}" data-g-msg="${esc(m.id)}" data-g-word="${esc(it.word)}" role="button" tabindex="0" style="${!canPlay ? 'cursor:default' : ''}">
            <div class="dm-gtile-top">
              <span class="dm-gtile-w">${esc(it.word)}</span>
              <span class="dm-gtile-avs">${avs}</span>
            </div>
            <span class="dm-gtile-r">${esc(it.reading && it.reading !== it.word ? it.reading : '')}</span>
            <span class="dm-gtile-m" title="${esc(it.meaning || '')}">${esc(it.meaning || '')}</span>
            <button type="button" class="dm-gtile-info" data-g-peek="1" data-word="${esc(it.word)}" data-surf="${esc(it.word)}" data-pos="" data-ctx="${esc(it.word)}" data-autoign="0" title="Look up in dictionary">辞</button>
          </div>`;
      }).join('');
      bodyHtml = `
        ${canPlay ? dmTimerBarHtml(m.id, startedAt, dur) : ''}
        ${isFinished ? `
          <div class="dm-winner-bar">
            <span>${esc(winTxt)}</span>
            <span style="font-size:12px;color:#A7F3D0">Shared Known: ${bothCnt}/${total} · Permanently Locked</span>
          </div>
          <div class="dm-game-filters">
            <button type="button" class="dm-gf-btn${filter === 'all' ? ' on' : ''}" data-gf-msg="${esc(m.id)}" data-gf="all">All (${total})</button>
            <button type="button" class="dm-gf-btn${filter === 'peer' ? ' on' : ''}" data-gf-msg="${esc(m.id)}" data-gf="peer">${esc(peerName)} ✓ (${peerCnt})</button>
            <button type="button" class="dm-gf-btn${filter === 'both' ? ' on' : ''}" data-gf-msg="${esc(m.id)}" data-gf="both">Both (${bothCnt})</button>
            <button type="button" class="dm-gf-btn${filter === 'left' ? ' on' : ''}" data-gf-msg="${esc(m.id)}" data-gf="left">Unclaimed</button>
          </div>` : ''}
        <div class="dm-game-grid">${tilesHtml}</div>`;
      if (canPlay) {
        footLeft = `<span class="dm-turn-badge">Blind Turn ${turnNum}/2 · Tap every word you know</span>`;
        footRight = `<button type="button" class="btn-pill" data-g-submit="${esc(m.id)}" style="padding:8px 18px;font-size:13px">${turnNum === 2 ? `Lock In &amp; Reveal Winner ✓ (${meCnt}/${total})` : `Lock In &amp; Send Turn ✓ (${meCnt}/${total})`}</button>`;
      } else if (isFinished) {
        footLeft = `<span class="dm-turn-badge done">✓ Set Outcome · Synced to Known Words</span>`;
        footRight = `<button type="button" class="btn-pill" data-g-new="1" style="padding:7px 16px;font-size:12.5px">⚔ Rematch</button>`;
      }
    }

    host.innerHTML = `
      <div class="gp-arena-hd">
        <div style="display:flex;align-items:center;gap:10px">
          <button type="button" class="btn-sub" data-gp-close="1" style="padding:6px 12px;font-size:12px">← Chat</button>
          <div class="gp-card-title" style="font-size:16px"><span>⚔</span><span>${esc(g.title || 'Word Check-Off')}</span></div>
        </div>
        <div class="dm-game-scores">
          <span class="dm-gscore me">${renderDmMiniAv(meAcct)}<span>${meCnt}/${total}</span></span>
          <span class="dm-gscore peer">${renderDmMiniAv(peerAcct)}<span>${isFinished ? `${peerCnt}/${total}` : (submitted.includes(peerId) ? 'Locked ✓' : '—')}</span></span>
        </div>
      </div>
      <div class="gp-arena-body"><div class="gp-arena-inner">${bodyHtml}</div></div>
      <div class="gp-arena-ft">${footLeft}<div>${footRight}</div></div>`;
    return;
  }

  // ================= DRAW & GUESS FULL-SCREEN ARENA =================
  const dg = m.draw_game;
  const phase = dg.phase || 'invite';
  const totalR = Number(dg.total_rounds) || 4;
  const curR = Number(dg.round_num) || 1;
  const dur = Number(dg.duration_secs) || 60;
  const gDur = Number(dg.guess_duration_secs) || 30;
  const maxG = Number(dg.max_guesses) || 3;
  const startedAt = Number(dg.started_at_unix) || 0;
  const myTurn = dg.turn_owner === meId;
  const iAmDrawer = dg.drawer_id === meId;
  const myPts = Number(dg.scores?.[meId] || 0);
  const peerPts = Number(dg.scores?.[peerId] || 0);
  const tool = dmDrawToolState[m.id] || (dmDrawToolState[m.id] = { color: '#18181B', size: 6 });

  let bodyHtml = '';
  let footLeft = '';
  let footRight = '';

  if (phase === 'invite' || phase === 'lobby') {
    const isCreator = m.from_account === meId;
    bodyHtml = `
      <div class="dm-lobby-box" style="padding:28px;text-align:center;gap:14px">
        <div style="font-size:32px">🎨</div>
        <div style="font-family:var(--font-display);font-size:20px;font-weight:800">${isCreator ? `Waiting for ${esc(peerName)} to accept…` : `${esc(peerName)} invited you to Draw &amp; Guess!`}</div>
        <div style="font-size:13px;color:var(--muted)">Fixed ${totalR}-round match (2 draws each) · Secret words come strictly from your <b>Shared Known Words</b>.</div>
        <div style="display:flex;justify-content:center;gap:10px;margin-top:6px">
          ${isCreator
            ? `<button type="button" class="btn-sub" data-d-decline="${esc(m.id)}">Cancel Invite</button>`
            : `<button type="button" class="btn-sub" data-d-decline="${esc(m.id)}">Decline</button>
               <button type="button" class="btn-pill" data-d-accept="${esc(m.id)}">Accept &amp; Draw Round 1 ▶</button>`}
        </div>
      </div>`;
  } else if (phase === 'drawing' && myTurn && startedAt === 0) {
    bodyHtml = `
      <div class="dm-lobby-box" style="padding:32px;text-align:center;gap:14px">
        <div style="font-size:34px">🎨</div>
        <div style="font-family:var(--font-display);font-size:21px;font-weight:800">Round ${curR} of ${totalR} · Your Turn to Draw</div>
        <div style="font-size:13px;color:var(--muted)">You'll get a secret Shared Known Word and <b>${dur} seconds</b> to draw it before sending it to ${esc(peerName)}.</div>
        <div><button type="button" class="btn-pill" data-gp-begin-draw="${esc(m.id)}" style="padding:10px 24px;font-size:14px">🎨 Reveal Word &amp; Draw (${dur}s)</button></div>
      </div>`;
  } else if (phase === 'drawing' && myTurn && startedAt > 0) {
    bodyHtml = `
      ${dmTimerBarHtml(m.id, startedAt, dur)}
      <div class="dm-draw-secret">
        <div>
          <div style="font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--acc2)">Round ${curR}/${totalR} · Draw This Shared Word!</div>
          <div style="display:flex;align-items:baseline;gap:10px;margin-top:2px">
            <span class="dm-draw-word">${esc(dg.secret_word)}</span>
            ${dg.secret_reading && dg.secret_reading !== dg.secret_word ? `<span style="font-family:var(--font-jp);font-size:14px;color:var(--cool2)">${esc(dg.secret_reading)}</span>` : ''}
          </div>
          ${dg.secret_meaning ? `<div style="font-size:12px;color:var(--muted);margin-top:1px">${esc(dg.secret_meaning)}</div>` : ''}
        </div>
        <span class="dm-turn-badge">Drawer</span>
      </div>
      <div class="dm-draw-canvas-wrap">
        <canvas class="dm-draw-canvas drawable" data-draw-cv="${esc(m.id)}" width="640" height="400"></canvas>
      </div>
      <div class="dm-draw-tools" data-d-tools="${esc(m.id)}">
        ${DM_DRAW_COLORS.map(c => `<button type="button" class="dm-dcol${tool.color === c ? ' on' : ''}" data-d-col="${c}" data-d-msg="${esc(m.id)}" style="background:${c}" title="${c === '#FAF7F2' ? 'Eraser' : c}"></button>`).join('')}
        <span class="sp"></span>
        ${[[4, 'S'], [8, 'M'], [15, 'L']].map(([sz, lb]) => `<button type="button" class="dm-dur-btn${tool.size === sz ? ' on' : ''}" data-d-sz="${sz}" data-d-msg="${esc(m.id)}">${lb}</button>`).join('')}
        <button type="button" class="btn-sub" data-d-undo="${esc(m.id)}" style="padding:4px 10px;font-size:11.5px">Undo</button>
        <button type="button" class="btn-sub" data-d-clear="${esc(m.id)}" style="padding:4px 10px;font-size:11.5px">Clear</button>
      </div>`;
    footLeft = `<span class="dm-turn-badge">Draw fast — locks automatically at 0:00</span>`;
    footRight = `<button type="button" class="btn-pill" data-d-lock="${esc(m.id)}" style="padding:8px 18px;font-size:13px">Lock Drawing &amp; Send to ${esc(peerName)} →</button>`;
  } else if (phase === 'guessing' && myTurn && startedAt === 0) {
    bodyHtml = `
      <div class="dm-lobby-box" style="padding:32px;text-align:center;gap:14px">
        <div style="font-size:34px">🔍</div>
        <div style="font-family:var(--font-display);font-size:21px;font-weight:800">Round ${curR} of ${totalR} · Your Turn to Guess!</div>
        <div style="font-size:13px;color:var(--muted)"><b>${esc(peerName)}</b> locked their drawing! You get <b>${gDur} seconds</b> and <b>${maxG} guesses</b> (Kanji, Kana, or Romaji).</div>
        <div><button type="button" class="btn-pill" data-gp-begin-draw="${esc(m.id)}" style="padding:10px 24px;font-size:14px">🔍 Reveal Drawing &amp; Start (${gDur}s)</button></div>
      </div>`;
    footLeft = `<span class="dm-turn-badge">Clock starts when you reveal</span>`;
  } else if (phase === 'guessing' && myTurn && startedAt > 0) {
    const usedG = (dg.guesses || []).length;
    const remG = Math.max(0, maxG - usedG);
    const pipsHtml = `<span class="gp-pips">${Array.from({ length: maxG }, (_, i) => `<span class="gp-pip${i < usedG ? ' used' : ''}"></span>`).join('')}</span>`;
    const blanks = Array.from({ length: Math.max(1, dg.hint_len || 2) }, (_, i) => (i === 0 && dg.hint_first ? dg.hint_first : '○')).join(' ');
    const guessesHtml = usedG
      ? (dg.guesses || []).map(g => `<span class="dm-gchip${g.correct ? ' hit' : ''}">${g.correct ? '✓ ' : '× '}${esc(g.text)}</span>`).join('')
      : `<span style="font-size:11.5px;color:var(--faint)">Type in Kanji, かな, or Romaji!</span>`;
    bodyHtml = `
      ${dmTimerBarHtml(m.id, startedAt, gDur)}
      <div class="dm-draw-secret">
        <div>
          <div style="font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--cool2)">${esc(peerName)}'s Drawing · Shared Known Word</div>
          <div style="font-family:var(--font-jp);font-size:20px;font-weight:800;letter-spacing:.14em;color:var(--text);margin-top:2px">${esc(blanks)} <span style="font-size:11.5px;font-weight:600;color:var(--faint);letter-spacing:0">(${dg.hint_len || '?'} kana)</span></div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">${pipsHtml}<span class="dm-turn-badge">${remG} left</span></div>
      </div>
      <div class="dm-draw-canvas-wrap">
        <canvas class="dm-draw-canvas" data-draw-cv="${esc(m.id)}" width="640" height="400"></canvas>
      </div>
      <div class="dm-draw-guesses" data-d-guesses="${esc(m.id)}">${guessesHtml}</div>
      <div class="dm-draw-guess-row">
        <input type="text" data-d-guess-inp="${esc(m.id)}" placeholder="Type guess (Kanji, かな, or romaji)…" autocomplete="off">
        <button type="button" class="btn-pill" data-d-guess-go="${esc(m.id)}" style="padding:8px 18px;font-size:13px">Guess</button>
      </div>`;
    footLeft = `<span class="dm-turn-badge">${remG} of ${maxG} guesses remaining</span>`;
  } else if ((phase === 'drawing' || phase === 'guessing') && !myTurn) {
    bodyHtml = `
      <div class="dm-lobby-box" style="padding:32px;text-align:center;gap:12px">
        <div style="font-size:34px">🔒</div>
        <div style="font-family:var(--font-display);font-size:20px;font-weight:800">${phase === 'drawing' ? `${esc(peerName)} is drawing Round ${curR}/${totalR}…` : `${esc(peerName)} is guessing your drawing…`}</div>
        <div style="font-size:13px;color:var(--muted)">${phase === 'drawing'
          ? `Hang tight! Once ${esc(peerName)} locks their drawing, it's your turn to guess.`
          : `Your drawing for "${esc(dg.secret_word)}" is locked and sent. Waiting for ${esc(peerName)}'s guesses!`}</div>
      </div>`;
    footLeft = `<span class="dm-turn-badge wait">🔒 Locked until ${esc(peerName)} finishes</span>`;
  } else if (phase === 'round_over') {
    const solved = !!dg.winner_id;
    const revTitle = solved ? `🎉 ${dg.winner_id === meId ? meName : peerName} guessed it!` : `⏱ Out of guesses / Time up!`;
    bodyHtml = `
      <div class="dm-winner-bar" style="margin:0">
        <div>
          <div>${esc(revTitle)}</div>
          <div style="font-family:var(--font-jp);font-size:15px;color:var(--text);margin-top:2px">${esc(dg.secret_word)}${dg.secret_reading && dg.secret_reading !== dg.secret_word ? ` (${esc(dg.secret_reading)})` : ''}${dg.secret_meaning ? ` — ${esc(dg.secret_meaning)}` : ''}</div>
        </div>
        <span style="font-size:12px;color:#A7F3D0">Round ${curR}/${totalR}</span>
      </div>
      <div class="dm-draw-canvas-wrap">
        <canvas class="dm-draw-canvas" data-draw-cv="${esc(m.id)}" width="640" height="400"></canvas>
      </div>`;
    footLeft = `<span class="dm-turn-badge done">Round ${curR} Complete</span>`;
    footRight = myTurn
      ? `<button type="button" class="btn-pill" data-d-next="${esc(m.id)}" style="padding:8px 18px;font-size:13px">🎨 Draw Round ${curR + 1}/${totalR} →</button>`
      : `<span style="font-size:12px;color:var(--muted)">Waiting for ${esc(peerName)} to start Round ${curR + 1}…</span>`;
  } else if (phase === 'finished') {
    const winTxt = dg.winner_id === meId
      ? `🏆 ${meName} Wins ${myPts}–${peerPts}!`
      : (dg.winner_id === peerId ? `🏆 ${peerName} Wins ${peerPts}–${myPts}!` : `🤝 Draw ${myPts}–${peerPts}!`);
    const hist = Array.isArray(dg.history) ? dg.history : [];
    const galHtml = hist.length ? `
      <div class="gp-gallery">
        ${hist.map((r, idx) => `
          <div class="gp-gal-item">
            <canvas data-gal-cv="${esc(m.id)}:${idx}" width="480" height="300"></canvas>
            <div class="gp-gal-meta">
              <div>
                <b style="font-family:var(--font-jp);font-size:14px">${esc(r.word)}</b>
                ${r.reading && r.reading !== r.word ? `<span style="font-family:var(--font-jp);font-size:11px;color:var(--cool2);margin-left:4px">${esc(r.reading)}</span>` : ''}
                <div style="font-size:10.5px;color:var(--muted)">R${r.round_num} · ${esc(r.drawer_id === meId ? meName : peerName)} drew</div>
              </div>
              <span class="dm-turn-badge${r.solved ? ' done' : ' wait'}" style="font-size:10.5px">${r.solved ? '✓ Solved' : '× Missed'}</span>
            </div>
          </div>`).join('')}
      </div>` : '';
    bodyHtml = `
      <div class="dm-winner-bar" style="margin:0">
        <span>${esc(winTxt)}</span>
        <span style="font-size:12px;color:#A7F3D0">Final Set Outcome · ${hist.length} Rounds</span>
      </div>
      ${galHtml}`;
    footLeft = `<span class="dm-turn-badge done">✓ Match Complete · Permanently Locked</span>`;
    footRight = `<button type="button" class="btn-pill" data-d-new="1" style="padding:7px 16px;font-size:12.5px">🎨 Rematch</button>`;
  }

  host.innerHTML = `
    <div class="gp-arena-hd">
      <div style="display:flex;align-items:center;gap:10px">
        <button type="button" class="btn-sub" data-gp-close="1" style="padding:6px 12px;font-size:12px">← Chat</button>
        <div class="gp-card-title" style="font-size:16px"><span>🎨</span><span>Draw &amp; Guess · R${curR}/${totalR}</span></div>
      </div>
      <div class="dm-game-scores">
        <span class="dm-gscore me">${renderDmMiniAv(meAcct)}<span>${myPts} pts</span></span>
        <span class="dm-gscore peer">${renderDmMiniAv(peerAcct)}<span>${peerPts} pts</span></span>
      </div>
    </div>
    <div class="gp-arena-body"><div class="gp-arena-inner">${bodyHtml}</div></div>
    <div class="gp-arena-ft">${footLeft}<div>${footRight}</div></div>`;

  mountDrawCanvases();
  if (prevVal) {
    const ni = host.querySelector(`input[data-d-guess-inp="${CSS.escape(m.id)}"]`);
    if (ni) { ni.value = prevVal; if (prevFocused) ni.focus(); }
  }
}

function paintDrawStrokes(cv, strokes) {
  if (!cv) return;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const W = cv.width, H = cv.height;
  ctx.fillStyle = '#FAF7F2';
  ctx.fillRect(0, 0, W, H);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const st of (strokes || [])) {
    const pts = st.pts || [];
    if (pts.length < 2) continue;
    ctx.strokeStyle = st.color || '#18181B';
    ctx.fillStyle = st.color || '#18181B';
    ctx.lineWidth = Math.max(2, Number(st.size) || 6);
    if (pts.length === 2) {
      ctx.beginPath();
      ctx.arc((pts[0] / 1000) * W, (pts[1] / 1000) * H, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo((pts[0] / 1000) * W, (pts[1] / 1000) * H);
    for (let i = 2; i < pts.length; i += 2) {
      ctx.lineTo((pts[i] / 1000) * W, (pts[i + 1] / 1000) * H);
    }
    ctx.stroke();
  }
}

function mountDrawCanvases() {
  if (!dmState) return;
  const meId = dmState.me_id;
  // Paint finished gallery mini-canvases
  $$('canvas[data-gal-cv]').forEach(cv => {
    const [mid, idxStr] = (cv.dataset.galCv || '').split(':');
    const msg = (dmState.messages || []).find(x => x.id === mid);
    const round = msg?.draw_game?.history?.[Number(idxStr)];
    if (round) paintDrawStrokes(cv, round.strokes || []);
  });
  // Paint & optionally bind active drawing canvases
  $$('canvas[data-draw-cv]').forEach(cv => {
    const mid = cv.dataset.drawCv;
    const msg = (dmState.messages || []).find(x => x.id === mid);
    const dg = msg?.draw_game;
    if (!dg) return;
    paintDrawStrokes(cv, dg.strokes || []);
    const canDraw = dg.phase === 'drawing' && dg.drawer_id === meId && dg.turn_owner === meId && Number(dg.started_at_unix) > 0;
    if (cv._bound || !canDraw) return;
    cv._bound = true;
    let drawing = false;
    let curStroke = null;
    const ptFromEvent = e => {
      const r = cv.getBoundingClientRect();
      const x = Math.max(0, Math.min(1000, Math.round(((e.clientX - r.left) / Math.max(1, r.width)) * 1000)));
      const y = Math.max(0, Math.min(1000, Math.round(((e.clientY - r.top) / Math.max(1, r.height)) * 1000)));
      return [x, y];
    };
    cv.addEventListener('pointerdown', e => {
      e.preventDefault();
      cv.setPointerCapture(e.pointerId);
      const tool = dmDrawToolState[mid] || { color: '#18181B', size: 6 };
      const [x, y] = ptFromEvent(e);
      drawing = true;
      curStroke = { color: tool.color, size: tool.size, pts: [x, y] };
      dmActiveDrawingMsg.id = mid;
      paintDrawStrokes(cv, [...(dg.strokes || []), curStroke]);
    });
    cv.addEventListener('pointermove', e => {
      if (!drawing || !curStroke) return;
      const [x, y] = ptFromEvent(e);
      const pts = curStroke.pts;
      if (pts.length >= 2) {
        const dx = x - pts[pts.length - 2], dy = y - pts[pts.length - 1];
        if (dx * dx + dy * dy < 16) return;
      }
      if (pts.length < 240) pts.push(x, y);
      paintDrawStrokes(cv, [...(dg.strokes || []), curStroke]);
    });
    const finishStroke = async () => {
      if (!drawing || !curStroke) return;
      drawing = false;
      const stroke = curStroke;
      curStroke = null;
      dmActiveDrawingMsg.id = '';
      dg.strokes = [...(dg.strokes || []), stroke];
      paintDrawStrokes(cv, dg.strokes);
      try {
        const res = await api('/api/dms/draw/stroke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message_id: mid, action: 'push', stroke }),
        });
        if (res.ver) dmLiveVer = res.ver;
        if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
        if (res.message && dmState) {
          const i = dmState.messages.findIndex(x => x.id === mid);
          if (i >= 0) dmState.messages[i] = res.message;
          if (res.message.draw_game?.phase !== 'drawing') {
            patchDrawCardInPlace(res.message);
          }
        }
      } catch {}
    };
    cv.addEventListener('pointerup', finishStroke);
    cv.addEventListener('pointercancel', finishStroke);
  });
}

function renderDmClickableJpText(rawText) {
  const s = String(rawText || '');
  if (!/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(s)) return esc(s);
  const puncRe = /^[\s\p{P}\p{S}「」『』（）()【】\[\]〈〉《》〔〕｛｝{}。、・！？…―ー〜～.,!?:;"'`]+$/u;
  return segmentJapanese(s).map(seg => {
    const t = seg.segment || '';
    if (!seg.isWordLike || puncRe.test(t) || !/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(t)) return esc(t);
    return `<span class="tok" data-word="${esc(t)}" data-surf="${esc(t)}" data-pos="" data-ctx="${esc(s.slice(0, 28))}" data-autoign="0">${esc(t)}</span>`;
  }).join('');
}

function renderDmsView(preserveScroll = false) {
  if (!dmState) return;
  const hd = $('#dm-stage-hd');
  const box = $('#dm-msgs');
  const comp = $('#dm-composer');
  const peer = (dmState.peers || []).find(p => p.id === dmActivePeerId);
  if (!peer) {
    if (hd) hd.innerHTML = `<span style="font-size:13px;color:var(--faint)">Select a friend above</span>`;
    if (box) box.innerHTML = `<div class="sub-empty-box">No conversations yet</div>`;
    if (comp) comp.hidden = true;
    return;
  }
  const st = formatPresenceStatus(peer.id);
  const peerAcct = (state.accounts || []).find(a => a.id === peer.id);
  const peerRk = computeImmersionRank(Number(peerAcct?.known_count ?? peer.known_count ?? 0));
  if (hd) {
    const room = st.partyRoom;
    const targetHostId = room?.host_id || peer.id;
    const alreadyInThisRoom = watchParty.active && (watchParty.hostId === targetHostId || watchParty.partnerId === targetHostId);
    let watchBtn = '';
    if (st.joinable) {
      if (room && room.count >= 2) {
        const stackHtml = (room.members || []).slice(0, 3).map(m => {
          const face = m.avatar_url
            ? `<img src="${esc(m.avatar_url)}" alt="">`
            : esc(((m.display_name || '?')[0] || '?').toUpperCase());
          return `<span class="dm-pst-av" style="background:${esc(m.avatar_color || '#6366F1')}">${face}</span>`;
        }).join('');
        const whoTip = (room.member_names || []).join(', ');
        watchBtn = alreadyInThisRoom
          ? `<span class="dm-party-pill in-room" title="Watching together: ${esc(whoTip)}"><span class="dm-party-stack">${stackHtml}</span><span>In Party · ${room.count}</span></span>`
          : `<button type="button" class="dm-party-pill" data-dm-party-join="${esc(targetHostId)}" data-dm-watch-kind="${esc(st.joinable.source_kind)}" data-dm-watch-id="${esc(st.joinable.source_id)}" data-dm-watch-ep="${esc(st.joinable.episode_id || '')}" data-dm-watch-title="${esc(st.joinable.title || '')}" title="Join Watch Party (${esc(whoTip)})"><span class="dm-party-stack">${stackHtml}</span><span>Join · ${room.count}</span></button>`;
      } else {
        watchBtn = `<button type="button" class="dm-plus-btn dm-party-btn" data-dm-party-join="${esc(targetHostId)}" data-dm-watch-kind="${esc(st.joinable.source_kind)}" data-dm-watch-id="${esc(st.joinable.source_id)}" data-dm-watch-ep="${esc(st.joinable.episode_id || '')}" data-dm-watch-title="${esc(st.joinable.title || '')}" title="Join ${esc(peer.display_name || peer.username)}'s Watch Party" aria-label="Join Watch Party" style="width:34px;height:34px;flex:none"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="17" y1="11" x2="23" y2="11"/></svg></button>`;
      }
    }
    hd.innerHTML = `
      ${renderCompareAvatarHtml(peer, 'cmp-mini-av')}
      <div style="display:flex;flex-direction:column;gap:1px;min-width:0">
        <div style="display:flex;align-items:center;gap:7px">
          <span style="font-size:14.5px;font-weight:700;color:var(--text)">${esc(peer.display_name || peer.username)}</span>
          <span class="rank-pill" style="--rk-c:${peerRk.color};font-size:10px;padding:1px 7px">${esc(peerRk.full_title)}</span>
        </div>
        <span class="fr-status ${st.cls}" style="font-size:11px">${esc(st.text)}</span>
      </div>
      <span class="sp"></span>
      ${watchBtn}`;
  }
  if (comp) comp.hidden = false;

  const meId = dmState.me_id;
  const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account || { id: meId, display_name: 'You' };
  const thread = (dmState.messages || []).filter(m => m.from_account === peer.id || m.to_account === peer.id);
  if (!thread.length) {
    box.innerHTML = `<div class="sub-empty-box">Send ${esc(peer.display_name || peer.username)} a message, mined card, Anime/YouTube video, Japanese word, or start a live ⚔ Word Game!</div>`;
    return;
  }
  const prevScroll = box.scrollTop;
  const wasNearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 80;
  box.innerHTML = thread.map(m => {
    const isMe = m.from_account === meId;
    const tStr = m.created_at ? new Date(m.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    const delBtnHtml = isMe
      ? `<button type="button" class="dm-del-btn" data-dm-del="${esc(m.id)}" title="Delete message" aria-label="Delete message"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg></button>`
      : '';
    const isRich = !!(m.game || m.draw_game || m.poker_game || m.card || m.content || m.word);
    return `
      <div class="dm-row ${isMe ? 'me' : 'them'}${(m.game || m.draw_game || m.poker_game) ? ' game-row' : ''}${isRich ? ' rich-row' : ''}" data-dm-msg-id="${esc(m.id)}">
        ${m.game ? renderDmGameHtml(m, meAcct, peer) : ''}
        ${m.draw_game ? renderDmDrawGameHtml(m, meAcct, peer) : ''}
        ${m.poker_game ? renderDmPokerGameHtml(m, meAcct, peer) : ''}
        ${m.card ? renderDmCardHtml(m.card, isMe, m.from_account) : ''}
        ${m.content ? renderDmContentHtml(m.content) : ''}
        ${m.word ? renderDmWordHtml(m.word) : ''}
        ${m.text ? `<div class="dm-bubble">${renderDmClickableJpText(m.text)}</div>` : ''}
        <div class="dm-meta-row">${delBtnHtml}<span class="dm-ts">${esc(tStr)}</span></div>
      </div>`;
  }).join('');
  mountDrawCanvases();
  if (preserveScroll && !wasNearBottom) box.scrollTop = prevScroll;
  else box.scrollTop = box.scrollHeight;
}

async function renderDmAttachTray() {
  const tray = $('#dm-attach-tray');
  if (!tray) return;
  if (!dmPickMode) { tray.hidden = true; tray.innerHTML = ''; return; }
  tray.hidden = false;
  const trayHd = title => `
    <div class="dm-tray-hd">
      <span class="dm-tray-title">${esc(title)}</span>
      <button type="button" class="dm-tray-close" data-dm-tray-close="1" aria-label="Close">×</button>
    </div>`;
  if (dmPickMode === 'card') {
    if (!mingoCardsLoaded) await loadMingoCards();
    if (!mingoCards.length) {
      tray.innerHTML = `${trayHd('Share Card')}<div style="font-size:12px;color:var(--faint)">No cards in your Card Studio yet.</div>`;
      return;
    }
    tray.innerHTML = `${trayHd('Share Card')}<div class="dm-pick-grid">${mingoCards.slice(0, 18).map(c => `
      <button type="button" class="dm-pick-item" data-dm-send-card="${esc(c.id)}">
        ${c.image_url ? `<img class="dm-pick-thumb" src="${esc(c.image_url)}" alt="">` : `<span class="dm-pick-thumb" style="display:grid;place-items:center;font-family:var(--font-jp);font-size:12px;font-weight:700">${esc((c.target_word || '文').slice(0, 2))}</span>`}
        <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--font-jp);font-size:12.5px;font-weight:600">${esc(c.target_word || (c.sentence || 'Card').slice(0, 14))}</span>
      </button>`).join('')}</div>`;
  } else if (dmPickMode === 'content') {
    const items = [];
    if (activeMediaSource === 'local' && currentTrack) {
      items.push({ kind: 'anime', id: currentTrack.anime.id, episode_id: currentTrack.ep.id, title: currentTrack.anime.title, subtitle: `Now Playing · EP ${pad(currentTrack.ep.number)}`, thumb_url: `/api/thumb/${encodeURIComponent(currentTrack.anime.id)}/${encodeURIComponent(currentTrack.ep.id)}` });
    }
    if (activeMediaSource === 'yt' && ytCurrentVideo) {
      items.push({ kind: 'youtube', id: ytCurrentVideo.id, episode_id: '', title: ytCurrentVideo.title || 'YouTube', subtitle: `Now Playing · ${ytCurrentVideo.channel || 'ImmersionTube'}`, thumb_url: `https://i.ytimg.com/vi/${encodeURIComponent(ytCurrentVideo.id)}/hqdefault.jpg` });
    }
    (state.library || []).filter(a => a.id !== 'example-japanese-stories').slice(0, 8).forEach(a => {
      items.push({ kind: 'anime', id: a.id, episode_id: a.episodes?.[0]?.id || '', title: a.title, subtitle: `${a.episodes?.length || 0} episodes`, thumb_url: a.has_cover ? `/cover/${encodeURIComponent(a.id)}?v=2` : '' });
    });
    getYtWatchLater().slice(0, 6).forEach(v => {
      items.push({ kind: 'youtube', id: v.id, episode_id: '', title: v.title, subtitle: v.channel || 'Watch Later', thumb_url: `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg` });
    });
    tray.innerHTML = `${trayHd('Share Content')}<div class="dm-pick-grid">${items.map((it, idx) => `
      <button type="button" class="dm-pick-item" data-dm-send-content="${idx}">
        ${it.thumb_url ? `<img class="dm-pick-thumb" src="${esc(it.thumb_url)}" alt="">` : ''}
        <div style="min-width:0;flex:1"><div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.title)}</div><div style="font-size:10px;color:var(--faint)">${esc(it.subtitle)}</div></div>
      </button>`).join('')}</div>`;
    tray._contentItems = items;
  } else if (dmPickMode === 'word') {
    tray.innerHTML = `${trayHd('Share Word · Dictionary')}<div class="dm-word-search-wrap">
      <div style="display:flex;gap:8px;align-items:center">
        <input class="cs-inp jp" id="dm-word-inp" type="text" placeholder="Search dictionary (Kanji, kana, romaji, or English)…" style="padding:8px 13px;font-size:13.5px;border-radius:999px" autocomplete="off">
        <button type="button" class="dm-plus-btn dm-send-orb" id="dm-word-send" title="Send Word" aria-label="Send Word" style="flex:none">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
        </button>
      </div>
      <div class="dm-word-hint" id="dm-word-hint" hidden></div>
      <div class="dm-word-results" id="dm-word-results"></div>
    </div>`;
    const inp = $('#dm-word-inp');
    const hintEl = $('#dm-word-hint');
    const resEl = $('#dm-word-results');
    inp?.focus();

    let dmWordResults = [];
    let dmWordSelIdx = 0;
    let dmWordSeq = 0;
    let dmWordDebounce = 0;

    const extractMeaning = entry => {
      if (entry.meaning) return entry.meaning;
      const senses = Array.isArray(entry.senses) ? entry.senses : [];
      const eng = senses.slice(0, 2).map(s => (s.defs || []).join('; ')).filter(Boolean).join(' / ');
      if (eng) return eng;
      if (Array.isArray(entry.mono_defs) && entry.mono_defs.length) return entry.mono_defs[0];
      return '';
    };

    const sendPickedEntry = entry => {
      if (!entry || !entry.word) return;
      const payloadWord = {
        word: entry.word,
        reading: entry.reading || '',
        pitch: Array.isArray(entry.pitch) ? entry.pitch : [],
        meaning: extractMeaning(entry),
      };
      if (typeof rememberDictRecent === 'function') {
        rememberDictRecent({ word: payloadWord.word, reading: payloadWord.reading, meaning: payloadWord.meaning });
      }
      dmPickMode = '';
      renderDmAttachTray();
      sendDmPayload({ word: payloadWord });
    };

    const renderDmWordList = (emptyText) => {
      if (!resEl) return;
      if (!dmWordResults.length) {
        resEl.innerHTML = emptyText ? `<div style="font-size:11.5px;color:var(--faint);padding:4px 4px">${esc(emptyText)}</div>` : '';
        return;
      }
      if (dmWordSelIdx >= dmWordResults.length) dmWordSelIdx = 0;
      resEl.innerHTML = dmWordResults.map((r, i) => {
        const pitchArr = Array.isArray(r.pitch) ? r.pitch : [];
        const hasSep = !!(r.reading && r.reading !== r.word);
        const wHtml = !hasSep && pitchArr.length ? renderPitchKanaHtml(r.word, pitchArr) : esc(r.word);
        const rHtml = hasSep ? `<span class="dm-word-row-r">${pitchArr.length ? renderPitchKanaHtml(r.reading, pitchArr) : esc(r.reading)}</span>` : '';
        const def = extractMeaning(r);
        const st = r.status && r.status !== 'unknown' ? r.status : ((r.jlpt && r.jlpt[0]) ? r.jlpt[0] : '');
        const stCls = r.status && r.status !== 'unknown' ? ` st-${r.status}` : '';
        return `<button type="button" class="dm-word-row${i === dmWordSelIdx ? ' sel' : ''}" data-dm-word-idx="${i}">
          <div class="dm-word-row-main">
            <div class="dm-word-row-top">
              <span class="dm-word-row-w">${wHtml}</span>${rHtml}
            </div>
            ${def ? `<div class="dm-word-row-def">${esc(def)}</div>` : ''}
          </div>
          ${st ? `<span class="dm-word-row-tag${stCls}">${esc(st)}</span>` : ''}
        </button>`;
      }).join('');
      tray._dmWordResults = dmWordResults;
      tray._sendPickedWord = sendPickedEntry;
    };

    const runDmWordSearch = async (rawQ) => {
      const q = String(rawQ || '').trim();
      const mySeq = ++dmWordSeq;
      if (!q) {
        if (hintEl) hintEl.hidden = true;
        if (Array.isArray(dsRecentWords) && dsRecentWords.length) {
          dmWordResults = dsRecentWords.slice(0, 8);
          dmWordSelIdx = 0;
          renderDmWordList();
          return;
        }
        try {
          const res = await api('/api/dict/search?filter=learning&limit=8');
          if (mySeq !== dmWordSeq || dmPickMode !== 'word') return;
          dmWordResults = res.results || [];
          dmWordSelIdx = 0;
          renderDmWordList('Type a word in Japanese, romaji, or English to search the dictionary.');
        } catch {
          if (mySeq === dmWordSeq) renderDmWordList('Type a word in Japanese, romaji, or English to search the dictionary.');
        }
        return;
      }
      try {
        const res = await api(`/api/dict/search?q=${encodeURIComponent(q)}&limit=10`);
        if (mySeq !== dmWordSeq || dmPickMode !== 'word') return;
        if (hintEl) {
          if (res.romaji_kana) {
            hintEl.hidden = false;
            hintEl.textContent = `${q} → ${res.romaji_kana}`;
          } else {
            hintEl.hidden = true;
          }
        }
        dmWordResults = res.results || [];
        dmWordSelIdx = 0;
        renderDmWordList(`No dictionary entries for "${q}" — press Enter to send as-is.`);
      } catch {
        if (mySeq === dmWordSeq) renderDmWordList('');
      }
    };

    const goWord = () => {
      if (dmWordResults.length && dmWordResults[dmWordSelIdx]) {
        sendPickedEntry(dmWordResults[dmWordSelIdx]);
        return;
      }
      const w = (inp?.value || '').trim();
      if (!w) return;
      dmPickMode = '';
      renderDmAttachTray();
      sendDmPayload({ word: w });
    };

    $('#dm-word-send').onclick = goWord;
    inp.addEventListener('input', () => {
      clearTimeout(dmWordDebounce);
      dmWordDebounce = setTimeout(() => runDmWordSearch(inp.value), 140);
    });
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' && dmWordResults.length) {
        e.preventDefault();
        dmWordSelIdx = (dmWordSelIdx + 1) % dmWordResults.length;
        renderDmWordList();
      } else if (e.key === 'ArrowUp' && dmWordResults.length) {
        e.preventDefault();
        dmWordSelIdx = (dmWordSelIdx - 1 + dmWordResults.length) % dmWordResults.length;
        renderDmWordList();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        goWord();
      } else if (e.key === 'Escape') {
        dmPickMode = '';
        renderDmAttachTray();
      }
    });
    runDmWordSearch('');
  } else if (dmPickMode === 'game') {
    tray.innerHTML = `${trayHd('Start a Game')}<div class="dm-game-grid">
      <button type="button" class="dm-game-card pk-launch-card" id="dm-start-poker" data-dm-launch-game="poker">
        <span class="dm-game-ic pk-ic">♠</span>
        <div style="min-width:0"><div class="dm-game-name" id="dm-start-poker-lbl">Sango Poker</div><div class="dm-game-sub">Call bluffs · Steal words</div></div>
      </button>
      <button type="button" class="dm-game-card" id="dm-start-game" data-dm-launch-game="word">
        <span class="dm-game-ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" y1="19" x2="19" y2="13"/><line x1="16" y1="16" x2="20" y2="20"/><line x1="19" y1="21" x2="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/><line x1="5" y1="14" x2="9" y2="18"/><line x1="7" y1="17" x2="4" y2="20"/><line x1="3" y1="19" x2="5" y2="21"/></svg></span>
        <div style="min-width:0"><div class="dm-game-name" id="dm-start-game-lbl">Word Duel</div><div class="dm-game-sub">Timed vocab race</div></div>
      </button>
      <button type="button" class="dm-game-card" id="dm-start-draw" data-dm-launch-game="draw">
        <span class="dm-game-ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/></svg></span>
        <div style="min-width:0"><div class="dm-game-name" id="dm-start-draw-lbl">Draw &amp; Guess</div><div class="dm-game-sub">Live shared canvas</div></div>
      </button>
    </div>`;
  }
}

async function sendDmPayload(extra = {}, toAccounts = null) {
  const recips = toAccounts || (dmActivePeerId ? [dmActivePeerId] : []);
  if (!recips.length) return;
  const inp = $('#dm-input');
  const text = extra.text !== undefined ? extra.text : (inp?.value || '').trim();
  if (!text && !extra.card_id && !extra.content && !extra.word) return;
  if (extra.text === undefined && inp) inp.value = '';
  try {
    const res = await api('/api/dms/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to_accounts: recips, text, ...extra }),
    });
    if (res.messages && dmState) {
      dmState.messages.push(...res.messages);
      if (curTab === 'compare' && isFrChatVisible()) renderDmsView();
    }
    return true;
  } catch (e) { toast(e.message || 'Send failed', true); return false; }
}

// ============================================================================
// UNIFIED APP-WIDE ORBIT ENGINE (#dm-share-pop, #party-orbit-pop, & future orbits)
// - Draws a luminous Liquid Glass tether line from the originating button circle
//   perimeter straight to the orbit ring perimeter.
// - Mathematically guarantees ZERO orbiting peers ever overlap the originating button.
// - Anchor-based outside dismissal (zero hardcoded button whitelists!).
// ============================================================================
let sangoOrbitTetherOwner = null;
let sangoOrbitActiveAnchor = null;

function ensureSangoOrbitTetherSvg() {
  let svg = $('#sango-orbit-tether');
  if (!svg) {
    const NS = 'http://www.w3.org/2000/svg';
    svg = document.createElementNS(NS, 'svg');
    svg.id = 'sango-orbit-tether';
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = `
      <defs>
        <linearGradient id="sango-orbit-tether-grad" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="rgba(255,255,255,0.88)"/>
          <stop offset="55%" stop-color="rgba(210,224,255,0.52)"/>
          <stop offset="100%" stop-color="rgba(255,255,255,0.34)"/>
        </linearGradient>
        <filter id="sango-orbit-tether-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="2.5"/>
        </filter>
      </defs>
      <line id="sango-orbit-line-glow" stroke="rgba(255,255,255,0.28)" stroke-width="4" stroke-linecap="round" filter="url(#sango-orbit-tether-glow)"/>
      <line id="sango-orbit-line" stroke="url(#sango-orbit-tether-grad)" stroke-width="1.5" stroke-linecap="round"/>
      <circle id="sango-orbit-dot-a" r="2.6" fill="rgba(255,255,255,0.92)"/>
      <circle id="sango-orbit-dot-b" r="2.1" fill="rgba(255,255,255,0.70)"/>`;
    document.body.appendChild(svg);
  }
  return svg;
}

function hideUnifiedOrbitTether(ownerPop = null) {
  if (ownerPop && sangoOrbitTetherOwner && sangoOrbitTetherOwner !== ownerPop) return;
  const svg = $('#sango-orbit-tether');
  if (svg) svg.classList.remove('show');
  if (sangoOrbitActiveAnchor) {
    sangoOrbitActiveAnchor.classList.remove('orbit-origin-active');
    sangoOrbitActiveAnchor = null;
  }
  sangoOrbitTetherOwner = null;
}

function placeUnifiedOrbit(pop, anchorEl, orbitRadius, opts = {}) {
  if (!pop || !anchorEl || !anchorEl.isConnected) return null;
  const r = anchorEl.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = 12;
  const ax = r.left + r.width / 2;
  const ay = r.top + r.height / 2;
  const btnR = Math.max(14, Math.min(30, Math.max(r.width, r.height) / 2));
  const orbHalf = 22; // half of 40px peer orb + hover clearance
  const outerR = orbitRadius + orbHalf;
  const clearGap = 16; // guaranteed open gap between button edge & closest orbiting peer!
  const minDist = btnR + outerR + clearGap;
  const size = Math.round(outerR * 2 + 16);

  // Pick cleanest angle with ZERO viewport clipping & ZERO overlap with originating button
  const preferred = Array.isArray(opts.preferredAngles) && opts.preferredAngles.length
    ? opts.preferredAngles
    : [180, 135, 225, 90, 270, 0, 45, 315];
  const extras = [157.5, 202.5, 112.5, 247.5, 67.5, 292.5, 22.5, 337.5];
  const candidates = [...preferred, ...extras];

  let best = null;
  for (let i = 0; i < candidates.length; i++) {
    const rad = (candidates[i] * Math.PI) / 180;
    const ox = ax + Math.cos(rad) * minDist;
    const oy = ay + Math.sin(rad) * minDist;
    const ov =
      Math.max(0, pad - (ox - outerR)) +
      Math.max(0, (ox + outerR) - (vw - pad)) +
      Math.max(0, pad - (oy - outerR)) +
      Math.max(0, (oy + outerR) - (vh - pad));
    // Prefer first zero-overflow preferred angle; otherwise minimize overflow
    if (ov === 0) { best = { ox, oy, ov: 0 }; break; }
    if (!best || ov < best.ov) best = { ox, oy, ov };
  }

  let ox = Math.max(pad + outerR, Math.min(vw - pad - outerR, best.ox));
  let oy = Math.max(pad + outerR, Math.min(vh - pad - outerR, best.oy));

  // Hard invariant: even after viewport clamping, NEVER let orbiting peers overlap the originating button!
  let dx = ox - ax;
  let dy = oy - ay;
  let actualDist = Math.hypot(dx, dy);
  const hardMin = btnR + outerR + 10;
  if (actualDist < hardMin) {
    if (actualDist < 1) { dx = (ax > vw / 2 ? -1 : 1); dy = 0; actualDist = 1; }
    const ux = dx / actualDist;
    const uy = dy / actualDist;
    ox = ax + ux * hardMin;
    oy = ay + uy * hardMin;
    dx = ox - ax;
    dy = oy - ay;
    actualDist = Math.hypot(dx, dy);
  }

  const left = Math.round(ox - size / 2);
  const top = Math.round(oy - size / 2);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  pop.style.width = `${size}px`;
  pop.style.height = `${size}px`;
  // Bloom outward directly from the originating button along the tether!
  pop.style.transformOrigin = `${Math.round(ax - left)}px ${Math.round(ay - top)}px`;

  // Draw crisp luminous tether line from button perimeter to orbit ring perimeter
  const ux = dx / (actualDist || 1);
  const uy = dy / (actualDist || 1);
  const x1 = ax + ux * (btnR + 1);
  const y1 = ay + uy * (btnR + 1);
  const x2 = ox - ux * orbitRadius;
  const y2 = oy - uy * orbitRadius;
  const svg = ensureSangoOrbitTetherSvg();
  const grad = $('#sango-orbit-tether-grad');
  const lnGlow = $('#sango-orbit-line-glow');
  const ln = $('#sango-orbit-line');
  const dotA = $('#sango-orbit-dot-a');
  const dotB = $('#sango-orbit-dot-b');
  if (grad) {
    grad.setAttribute('x1', x1.toFixed(1));
    grad.setAttribute('y1', y1.toFixed(1));
    grad.setAttribute('x2', x2.toFixed(1));
    grad.setAttribute('y2', y2.toFixed(1));
  }
  for (const el of [lnGlow, ln]) {
    if (!el) continue;
    el.setAttribute('x1', x1.toFixed(1));
    el.setAttribute('y1', y1.toFixed(1));
    el.setAttribute('x2', x2.toFixed(1));
    el.setAttribute('y2', y2.toFixed(1));
  }
  if (dotA) { dotA.setAttribute('cx', x1.toFixed(1)); dotA.setAttribute('cy', y1.toFixed(1)); }
  if (dotB) { dotB.setAttribute('cx', x2.toFixed(1)); dotB.setAttribute('cy', y2.toFixed(1)); }
  svg.classList.add('show');
  if (sangoOrbitActiveAnchor && sangoOrbitActiveAnchor !== anchorEl) {
    sangoOrbitActiveAnchor.classList.remove('orbit-origin-active');
  }
  anchorEl.classList.add('orbit-origin-active');
  sangoOrbitActiveAnchor = anchorEl;
  sangoOrbitTetherOwner = pop;
  return { rect: r, left, top, ox, oy, size };
}

let dmOrbitCloseTimer = 0;
let dmOrbitStartRect = null;
let dmOrbitScrollBound = false;

function positionDmOrbitOnAnchor(pop, anchorEl) {
  if (!pop || !anchorEl || !anchorEl.isConnected) return null;
  const radius = pop._orbitRadius || 56;
  const placed = placeUnifiedOrbit(pop, anchorEl, radius);
  return placed ? placed.rect : null;
}

function onDmOrbitScroll() {
  const pop = $('#dm-share-pop');
  if (!pop || pop.hidden || pop.classList.contains('orbit-closing')) {
    unbindDmOrbitScroll();
    return;
  }
  const anchor = pop._anchor;
  if (!anchor || !anchor.isConnected) {
    closeDmSharePop(true);
    return;
  }
  const r = positionDmOrbitOnAnchor(pop, anchor);
  if (!r || !dmOrbitStartRect) { closeDmSharePop(true); return; }
  const dy = Math.abs(r.top - dmOrbitStartRect.top);
  const dx = Math.abs(r.left - dmOrbitStartRect.left);
  const nearEdge = r.top < 14 || r.bottom > window.innerHeight - 14 || r.width === 0;
  // Lock tightly to originating button + tether, and when user scrolls away (> 24px), shrink cleanly!
  if (dy > 24 || dx > 24 || nearEdge) {
    closeDmSharePop(true);
  }
}

function bindDmOrbitScroll() {
  if (dmOrbitScrollBound) return;
  dmOrbitScrollBound = true;
  window.addEventListener('scroll', onDmOrbitScroll, { capture: true, passive: true });
  window.addEventListener('resize', onDmOrbitScroll, { passive: true });
}
function unbindDmOrbitScroll() {
  if (!dmOrbitScrollBound) return;
  dmOrbitScrollBound = false;
  window.removeEventListener('scroll', onDmOrbitScroll, { capture: true });
  window.removeEventListener('resize', onDmOrbitScroll);
}

function closeDmSharePop(animated = true) {
  const pop = $('#dm-share-pop');
  unbindDmOrbitScroll();
  dmOrbitStartRect = null;
  clearTimeout(dmOrbitCloseTimer);
  dmOrbitCloseTimer = 0;
  hideUnifiedOrbitTether(pop);
  if (!pop || pop.hidden) {
    if (pop) { pop._anchor = null; pop.classList.remove('orbit-closing'); }
    return;
  }
  if (!animated || !pop.classList.contains('orbit-mode')) {
    pop.classList.remove('orbit-closing');
    pop.hidden = true;
    pop._anchor = null;
    return;
  }
  pop.classList.add('orbit-closing');
  dmOrbitCloseTimer = setTimeout(() => {
    dmOrbitCloseTimer = 0;
    pop.classList.remove('orbit-closing');
    pop.hidden = true;
    pop._anchor = null;
  }, 185);
}

function openDmSharePop(anchorEl, payload, label = 'item') {
  const pop = $('#dm-share-pop');
  if (!pop || !anchorEl) return;
  const meId = state.active_account?.id || activeClientAccountId;
  const peers = (state.accounts || []).filter(a => a.id !== meId);
  if (!peers.length) { toast('Create another profile first to share in DMs', true); return; }
  // Toggle closed smoothly if clicking the exact same button while already open
  if (!pop.hidden && !pop.classList.contains('orbit-closing') && pop._anchor === anchorEl) {
    closeDmSharePop(true);
    return;
  }
  // Close party & nav peer orbits cleanly if open so tether never collides
  if (typeof closeNavPeerOrbit === 'function') closeNavPeerOrbit(false);
  const partyPop = $('#party-orbit-pop');
  if (partyPop && !partyPop.hidden) { partyPop.hidden = true; hideUnifiedOrbitTether(partyPop); }

  clearTimeout(dmOrbitCloseTimer);
  dmOrbitCloseTimer = 0;
  pop.classList.remove('orbit-closing');
  pop._anchor = anchorEl;
  dmSharePopPayload = { payload, label };

  // Unified Orbiting Liquid Glass Friend Ring:
  // - Individual friend PFPs orbit cleanly (plus an explicit labeled "All" orb when >1 peer)
  // - Center button is strictly a crisp Close (×) orb; originating button stays untouched & connected via tether!
  const orbItems = peers.map(p => ({
    id: p.id,
    name: p.display_name || p.username || 'Friend',
    shortName: (p.display_name || p.username || '').split(' ')[0],
    color: p.avatar_color || '#6366F1',
    avatar_url: p.avatar_url || '',
    isAll: false,
  }));
  if (peers.length > 1) {
    orbItems.push({
      id: '__all__',
      name: `Everyone (${peers.length})`,
      shortName: 'All',
      color: 'linear-gradient(155deg, rgba(255,255,255,.32), rgba(99,102,241,.78))',
      avatar_url: '',
      isAll: true,
    });
  }
  const n = orbItems.length;
  const radius = n > 3 ? 64 : 56;
  const orbsHtml = orbItems.map((p, idx) => {
    const deg = Math.round((idx / n) * 360);
    const face = p.isAll
      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`
      : (p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(((p.name || '?')[0] || '?').toUpperCase()));
    return `
      <div class="dm-orb-arm" style="--orb-deg:${deg}deg;--orb-r:${radius}px">
        <button type="button" class="dm-orb-btn" data-share-to="${esc(p.id)}" data-share-name="${esc(p.name)}" aria-label="Send ${esc(label)} to ${esc(p.name)}">
          <span class="dm-orb-av" style="background:${esc(p.color)}">${face}</span>
          <span class="dm-orb-lbl">${esc(p.shortName)}</span>
        </button>
      </div>`;
  }).join('');

  pop.classList.add('orbit-mode');
  pop.innerHTML = `
    <div class="dm-orbit-stage">
      <div class="dm-orbit-ring" style="width:${radius * 2}px;height:${radius * 2}px"></div>
      <div class="dm-orbit-rotor">${orbsHtml}</div>
      <button type="button" class="dm-orb-center" data-orbit-close="1" title="Close" aria-label="Close share ring">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>`;
  pop._orbitRadius = radius;
  pop._orbitSize = (radius + 22) * 2 + 16;
  pop._openedAt = performance.now();
  pop.hidden = false;
  dmOrbitStartRect = positionDmOrbitOnAnchor(pop, anchorEl);
  bindDmOrbitScroll();
}

if ($('#dm-share-pop')) {
  $('#dm-share-pop').addEventListener('click', async e => {
    e.stopPropagation();
    if (e.target.closest('[data-orbit-close]')) {
      closeDmSharePop(true);
      return;
    }
    const btn = e.target.closest('[data-share-to]');
    if (!btn || !dmSharePopPayload) return;
    const target = btn.dataset.shareTo;
    const meId = state.active_account?.id || activeClientAccountId;
    const recips = target === '__all__'
      ? (state.accounts || []).filter(a => a.id !== meId).map(a => a.id)
      : [target];
    const savedPayload = dmSharePopPayload;
    closeDmSharePop(true);
    const ok = await sendDmPayload({ text: '', ...savedPayload.payload }, recips);
    if (ok) toast(`Sent ${savedPayload.label} to ${btn.dataset.shareName} ✓`);
  });
}
const dismissDmOrbitOutside = e => {
  const pop = $('#dm-share-pop');
  if (!pop || pop.hidden || pop.classList.contains('orbit-closing')) return;
  if (performance.now() - (pop._openedAt || 0) < 220) return;
  if (pop.contains(e.target)) return;
  if (pop._anchor && pop._anchor.contains(e.target)) return;
  closeDmSharePop(true);
};
document.addEventListener('pointerdown', dismissDmOrbitOutside, { capture: true, passive: true });
document.addEventListener('click', dismissDmOrbitOutside);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeDmSharePop(true);
    closeNavPeerOrbit(true);
    const pp = $('#party-orbit-pop');
    if (pp && !pp.hidden) { pp.hidden = true; hideUnifiedOrbitTether(pp); }
  }
});

// ================= BOTTOM-NAV CENTERED PFP PEER ORBIT ARTIFACT (DMs + Compare + My Profile) =================
let navPeerOrbitCloseTimer = 0;
function closeNavPeerOrbit(animated = true) {
  const pop = $('#nav-peer-orbit-pop');
  clearTimeout(navPeerOrbitCloseTimer);
  navPeerOrbitCloseTimer = 0;
  hideUnifiedOrbitTether(pop);
  if (!pop || pop.hidden) {
    if (pop) { pop._anchor = null; pop.classList.remove('orbit-closing'); }
    return;
  }
  if (!animated || !pop.classList.contains('orbit-mode')) {
    pop.classList.remove('orbit-closing');
    pop.hidden = true;
    pop._anchor = null;
    return;
  }
  pop.classList.add('orbit-closing');
  navPeerOrbitCloseTimer = setTimeout(() => {
    navPeerOrbitCloseTimer = 0;
    pop.classList.remove('orbit-closing');
    pop.hidden = true;
    pop._anchor = null;
  }, 185);
}

function openNavPeerOrbit(anchorEl) {
  const pop = $('#nav-peer-orbit-pop');
  if (!pop || !anchorEl) return;
  if (!pop.hidden && !pop.classList.contains('orbit-closing') && pop._anchor === anchorEl) {
    closeNavPeerOrbit(true);
    return;
  }
  // Close any other active orbit so luminous tether never collides
  closeDmSharePop(false);
  const partyPop = $('#party-orbit-pop');
  if (partyPop && !partyPop.hidden) { partyPop.hidden = true; hideUnifiedOrbitTether(partyPop); }

  clearTimeout(navPeerOrbitCloseTimer);
  navPeerOrbitCloseTimer = 0;
  pop.classList.remove('orbit-closing');
  pop._anchor = anchorEl;

  const me = state.active_account || {};
  const meId = me.id || activeClientAccountId;
  const peers = dmState?.peers || (state.accounts || []).filter(a => a.id !== meId);

  const orbItems = peers.map(p => {
    const st = formatPresenceStatus(p.id);
    const unread = dmState?.unread_by_peer?.[p.id] || 0;
    const nm = p.display_name || p.username || 'Friend';
    return {
      id: p.id,
      name: nm,
      shortName: nm.split(' ')[0],
      color: p.avatar_color || '#6366F1',
      avatar_url: p.avatar_url || '',
      dot: st.dot || 'off',
      unread,
      isProfile: false,
    };
  });
  // Always include "Profile" orb so you can jump straight to your own Profile, Word Playground & Switch Profile!
  orbItems.push({
    id: '__profile__',
    name: 'My Profile',
    shortName: 'Profile',
    color: me.avatar_color || '#F59E0B',
    avatar_url: me.avatar_url || '',
    dot: '',
    unread: 0,
    isProfile: true,
  });

  const n = orbItems.length;
  const radius = n > 5 ? 72 : (n > 3 ? 64 : 56);
  const orbsHtml = orbItems.map((p, idx) => {
    // Start at -90deg (12 o'clock) for balanced symmetry right above the centered PFP
    const deg = Math.round((idx / n) * 360) - 90;
    const face = p.avatar_url
      ? `<img src="${esc(p.avatar_url)}" alt="">`
      : (p.isProfile
          ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`
          : esc(((p.name || '?')[0] || '?').toUpperCase()));
    const dotHtml = p.dot ? `<span class="dm-orb-dot ${esc(p.dot)}"></span>` : '';
    const unreadHtml = p.unread > 0 ? `<span class="dm-orb-unread">${p.unread > 99 ? '99+' : p.unread}</span>` : '';
    return `
      <div class="dm-orb-arm" style="--orb-deg:${deg}deg;--orb-r:${radius}px">
        <button type="button" class="dm-orb-btn" data-nav-orbit-peer="${esc(p.id)}" aria-label="${p.isProfile ? 'Open Your Profile' : `Open DMs & Compare with ${esc(p.name)}`}">
          <span class="dm-orb-av" style="background:${esc(p.color)}">${face}</span>
          ${dotHtml}
          ${unreadHtml}
          <span class="dm-orb-lbl">${esc(p.shortName)}</span>
        </button>
      </div>`;
  }).join('');

  pop.classList.add('orbit-mode');
  pop.innerHTML = `
    <div class="dm-orbit-stage">
      <div class="dm-orbit-ring" style="width:${radius * 2}px;height:${radius * 2}px"></div>
      <div class="dm-orbit-rotor">${orbsHtml}</div>
      <button type="button" class="dm-orb-center" data-orbit-close="1" title="Close" aria-label="Close peer orbit">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>`;
  pop._orbitRadius = radius;
  pop._openedAt = performance.now();
  pop.hidden = false;
  placeUnifiedOrbit(pop, anchorEl, radius, { preferredAngles: [270, 248, 292, 225, 315] });
}

if ($('#nav-peer-orbit-pop')) {
  $('#nav-peer-orbit-pop').addEventListener('click', e => {
    e.stopPropagation();
    if (e.target.closest('[data-orbit-close]')) {
      closeNavPeerOrbit(true);
      return;
    }
    const btn = e.target.closest('[data-nav-orbit-peer]');
    if (!btn) return;
    const pid = btn.dataset.navOrbitPeer;
    closeNavPeerOrbit(true);
    if (pid === '__profile__') {
      setTab(curTab === 'profile' ? 'anime' : 'profile');
      return;
    }
    dmActivePeerId = pid;
    compareTargetId = pid;
    if (friendsSubTab === 'profile') friendsSubTab = 'split';
    if (curTab !== 'compare') {
      setTab('compare');
      return;
    }
    renderFriendsHub();
    if (isFrChatVisible()) markDmRead(dmActivePeerId);
    if (isFrCmpVisible()) loadCompareView(dmActivePeerId, false);
  });
}
const dismissNavPeerOrbitOutside = e => {
  const pop = $('#nav-peer-orbit-pop');
  if (!pop || pop.hidden || pop.classList.contains('orbit-closing')) return;
  if (performance.now() - (pop._openedAt || 0) < 220) return;
  if (pop.contains(e.target)) return;
  if (pop._anchor && pop._anchor.contains(e.target)) return;
  closeNavPeerOrbit(true);
};
document.addEventListener('pointerdown', dismissNavPeerOrbitOutside, { capture: true, passive: true });
document.addEventListener('click', dismissNavPeerOrbitOutside);

// Wire quick Share-to-Friend triggers in Card Studio, ImmersionTube, and Anime Player
if ($('#cs-dm-btn')) {
  $('#cs-dm-btn').onclick = async e => {
    e.stopPropagation();
    if (cardSaveTimer) await saveActiveCard(false);
    const card = getSelectedCard();
    if (!card) { toast('No card selected', true); return; }
    openDmSharePop($('#cs-dm-btn'), { card_id: card.id }, `card 「${card.target_word || 'Card'}」`);
  };
}
if ($('#yt-stage-dm-btn')) {
  $('#yt-stage-dm-btn').onclick = e => {
    e.stopPropagation();
    if (!ytCurrentVideo) return;
    openDmSharePop($('#yt-stage-dm-btn'), {
      content: {
        kind: 'youtube',
        id: ytCurrentVideo.id,
        title: ytCurrentVideo.title || 'YouTube Video',
        subtitle: ytCurrentVideo.channel || 'ImmersionTube',
        episode_id: '',
        thumb_url: `https://i.ytimg.com/vi/${encodeURIComponent(ytCurrentVideo.id)}/hqdefault.jpg`,
      }
    }, 'video');
  };
}
if ($('#sub-dm-btn')) {
  $('#sub-dm-btn').onclick = e => {
    e.stopPropagation();
    if (!currentTrack) return;
    openDmSharePop($('#sub-dm-btn'), {
      content: {
        kind: 'anime',
        id: currentTrack.anime.id,
        title: currentTrack.anime.title,
        subtitle: `EP ${pad(currentTrack.ep.number)} · ${currentTrack.ep.title}`,
        episode_id: currentTrack.ep.id,
        thumb_url: `/api/thumb/${encodeURIComponent(currentTrack.anime.id)}/${encodeURIComponent(currentTrack.ep.id)}`,
      }
    }, `${currentTrack.anime.title} EP ${pad(currentTrack.ep.number)}`);
  };
}

// Wire Friends Hub nav clicks, layout switcher, attachment pickers & message actions
if ($('#main-nav')) {
  $('#main-nav').addEventListener('click', e => {
    const join = e.target.closest('[data-fr-join-id]');
    if (join) {
      e.stopPropagation();
      const k = join.dataset.frJoinKind, id = join.dataset.frJoinId, ep = join.dataset.frJoinEp, title = join.dataset.frJoinTitle;
      if (k === 'anime' && id) { playAnime(id, ep || null); setTab('subs'); }
      else if (k === 'youtube' && id) { openYtVideo({ id, title: title || 'YouTube', has_subs: false }); }
      return;
    }
    const card = e.target.closest('[data-fr-peer]');
    if (!card) return;
    const peerId = card.dataset.frPeer;
    dmActivePeerId = peerId;
    compareTargetId = peerId;
    viewingProfileId = peerId;
    // If already in DMs fold, switch conversation directly; otherwise open THAT peer's Profile (which IS Compare!)
    if (curTab === 'profile' && profFold === 'dms') {
      renderMyProfilePane();
      markDmRead(peerId);
      return;
    }
    profFold = 'stats';
    profDeepTab = 'history';
    profDeepQuery = '';
    if ($('#prof-deep-search')) $('#prof-deep-search').value = '';
    if (curTab !== 'profile') {
      setTab('profile');
    } else {
      renderMyProfilePane();
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
    }
  });
}
if ($('#fr-shell')) {
  $('#fr-shell').addEventListener('click', e => {
    const t = e.target.closest('[data-fr-tab]');
    if (!t) return;
    friendsSubTab = t.dataset.frTab;
    if (typeof syncAppFaultLineState === 'function') {
      const nextLocked = friendsSubTab === 'compare' ? 'start' : (friendsSubTab === 'chat' ? 'end' : null);
      syncAppFaultLineState('friends', { locked: nextLocked }, true);
    }
    renderFriendsHub();
    if (isFrCmpVisible() && dmActivePeerId) loadCompareView(dmActivePeerId);
    if (isFrChatVisible() && dmActivePeerId) markDmRead(dmActivePeerId);
  });
}
if ($('#dm-send-btn')) $('#dm-send-btn').onclick = () => sendDmPayload();
if ($('#dm-input')) $('#dm-input').addEventListener('keydown', e => { if (e.key === 'Enter') sendDmPayload(); });
function setDmPlusMenu(open) {
  const m = $('#dm-plus-menu'), b = $('#dm-plus-btn');
  if (!m || !b) return;
  m.hidden = !open;
  b.classList.toggle('open', !!open);
  b.setAttribute('aria-expanded', String(!!open));
}
if ($('#dm-plus-btn')) {
  $('#dm-plus-btn').addEventListener('click', e => {
    e.stopPropagation();
    const m = $('#dm-plus-menu');
    setDmPlusMenu(m ? m.hidden : false);
  });
}
document.addEventListener('click', e => {
  const m = $('#dm-plus-menu');
  if (m && !m.hidden && !e.target.closest('#dm-plus-wrap')) setDmPlusMenu(false);
});
async function startDmWordGame() {
  setDmPlusMenu(false);
  if (!dmActivePeerId) { toast('Select a friend first', true); return; }
  const btn = $('#dm-start-game');
  const lbl = $('#dm-start-game-lbl');
  if (btn) btn.disabled = true;
  if (lbl) lbl.textContent = 'Dealing…';
  try {
    const res = await api('/api/dms/game/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to_account: dmActivePeerId, count: 16 }),
    });
    if (res.ver) dmLiveVer = res.ver;
    if (res.message && dmState) {
      dmState.messages.push(res.message);
      renderDmsView(false);
    }
    toast('Started live Word Check-Off game ⚔');
  } catch (e) {
    toast(e.message || 'Could not start Word Game', true);
  } finally {
    if (btn) btn.disabled = false;
    if (lbl) lbl.textContent = 'Word Game';
  }
}
if ($('#dm-start-game')) $('#dm-start-game').onclick = startDmWordGame;

async function startDmDrawGame() {
  setDmPlusMenu(false);
  if (!dmActivePeerId) { toast('Select a friend first', true); return; }
  const btn = $('#dm-start-draw'), lbl = $('#dm-start-draw-lbl');
  if (btn) btn.disabled = true;
  if (lbl) lbl.textContent = 'Starting…';
  try {
    const res = await api('/api/dms/draw/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to_account: dmActivePeerId, duration_secs: 60 }),
    });
    if (res.ver) dmLiveVer = res.ver;
    if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
    if (res.message && dmState) {
      dmState.messages.push(res.message);
      renderDmsView(false);
    }
    toast('Created 🎨 Draw & Guess lobby!');
  } catch (e) {
    toast(e.message || 'Could not start Draw & Guess', true);
  } finally {
    if (btn) btn.disabled = false;
    if (lbl) lbl.textContent = 'Draw & Guess';
  }
}
if ($('#dm-start-draw')) $('#dm-start-draw').onclick = startDmDrawGame;

async function startDmPokerGame() {
  setDmPlusMenu(false);
  if (!dmActivePeerId) { toast('Select a friend first', true); return; }
  SangoPokerFX.play('flip');
  const btn = $('#dm-start-poker'), lbl = $('#dm-start-poker-lbl');
  if (btn) btn.disabled = true;
  if (lbl) lbl.textContent = 'Dealing…';
  try {
    const res = await api('/api/dms/poker/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to_account: dmActivePeerId, card_count: 5, per_card_secs: 12 }),
    });
    if (res.ver) dmLiveVer = res.ver;
    if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
    if (res.message && dmState) {
      dmState.messages.push(res.message);
      renderDmsView(false);
      openGameArena(res.message.id);
    }
  } catch (e) {
    toast(e.message || 'Could not start Sango Poker', true);
  } finally {
    if (btn) btn.disabled = false;
    if (lbl) lbl.textContent = 'Sango Poker';
  }
}

function patchPokerCardInPlace(msg) {
  if (!dmState) return false;
  const existing = document.querySelector(`[data-poker-card="${CSS.escape(msg.id)}"]`);
  const meId = dmState.me_id;
  const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account || { id: meId, display_name: 'You' };
  const peer = (dmState.peers || []).find(p => p.id === dmActivePeerId);
  if (existing) {
    const tmp = document.createElement('div');
    tmp.innerHTML = renderDmPokerGameHtml(msg, meAcct, peer);
    if (tmp.firstElementChild) existing.replaceWith(tmp.firstElementChild);
  }
  if (gpArenaMsgId === msg.id) renderGameArena();
  return true;
}

let pokerAnswerBusy = false;
async function submitPokerAnswer(msgId, cardIdx, choiceIdx, { fold = false, timedOut = false, triggerEl = null } = {}) {
  if (pokerAnswerBusy) return;
  pokerAnswerBusy = true;
  if (!timedOut) {
    SangoPokerFX.play('lock');
    // 0ms Optimistic UI Lock-In + Cyan Shockwave Burst!
    const host = $('#gp-arena');
    if (host) {
      host.querySelectorAll('.pk-choice-btn, .pk-fold-btn').forEach(b => { b.disabled = true; });
      if (triggerEl) {
        triggerEl.classList.add('is-picked-opt');
        const r = triggerEl.getBoundingClientRect();
        const hr = host.getBoundingClientRect();
        SangoBowlingFX.burst(r.left - hr.left + r.width * 0.5, r.top - hr.top + r.height * 0.5, fold ? '#FB7185' : '#22D3EE', 24);
      }
      const meSeat = host.querySelector('.pk-seat.me');
      if (meSeat) {
        meSeat.classList.remove('active');
        meSeat.classList.add('locked');
      }
      const sig = host.querySelector('.pk-dealer-signal');
      if (sig) sig.textContent = fold ? '✕ FOLDED' : '⚡ LOCKED';
    }
  }
  try {
    const res = await api('/api/dms/poker/answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message_id: msgId,
        card_idx: cardIdx,
        choice_idx: choiceIdx,
        fold,
        timed_out: timedOut,
      }),
    });
    if (res.ver) dmLiveVer = res.ver;
    if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
    if (res.vocab) {
      state.vocab = res.vocab;
      if (res.vocab_rev) state.vocab_rev = res.vocab_rev;
      if (typeof renderStats === 'function') renderStats();
    }
    if (res.message && dmState) {
      const i = dmState.messages.findIndex(x => x.id === msgId);
      if (i >= 0) dmState.messages[i] = res.message;
      if (res.finished && res.message.poker_game?.larp_counts) {
        dmState.larp_totals = dmState.larp_totals || {};
        for (const [uid, cnt] of Object.entries(res.message.poker_game.larp_counts)) {
          dmState.larp_totals[uid] = (Number(dmState.larp_totals[uid]) || 0) + Number(cnt || 0);
        }
      }
      patchPokerCardInPlace(res.message);
    }
  } catch (e) {
    if (!timedOut) toast(e.message || 'Syncing table…', true);
  } finally {
    pokerAnswerBusy = false;
  }
}

function patchDrawCardInPlace(msg) {
  if (!dmState) return false;
  const existing = document.querySelector(`[data-draw-card="${CSS.escape(msg.id)}"]`);
  const meId = dmState.me_id;
  const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account || { id: meId, display_name: 'You' };
  const peer = (dmState.peers || []).find(p => p.id === dmActivePeerId);
  if (existing) {
    const tmp = document.createElement('div');
    tmp.innerHTML = renderDmDrawGameHtml(msg, meAcct, peer);
    if (tmp.firstElementChild) existing.replaceWith(tmp.firstElementChild);
  }
  if (gpArenaMsgId === msg.id) renderGameArena();
  return true;
}

async function submitDmDrawGuess(mid) {
  const inp = document.querySelector(`#gp-arena input[data-d-guess-inp="${CSS.escape(mid)}"]`)
    || document.querySelector(`input[data-d-guess-inp="${CSS.escape(mid)}"]`);
  const txt = (inp?.value || '').trim();
  if (!txt) return;
  if (inp) inp.value = '';
  try {
    const res = await api('/api/dms/draw/guess', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_id: mid, text: txt }),
    });
    if (res.ver) dmLiveVer = res.ver;
    if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
    if (res.message && dmState) {
      const i = dmState.messages.findIndex(x => x.id === mid);
      if (i >= 0) dmState.messages[i] = res.message;
      patchDrawCardInPlace(res.message);
    }
    if (res.correct) toast('🎉 Correct guess! Points awarded!');
  } catch (e) { toast(e.message || 'Guess failed', true); }
}

function patchGameCardInPlace(msg, popWords = null) {
  if (!dmState) return false;
  const existing = document.querySelector(`[data-game-card="${CSS.escape(msg.id)}"]`);
  const meId = dmState.me_id;
  const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account || { id: meId, display_name: 'You' };
  const peer = (dmState.peers || []).find(p => p.id === dmActivePeerId);
  if (existing) {
    const tmp = document.createElement('div');
    tmp.innerHTML = renderDmGameHtml(msg, meAcct, peer);
    if (tmp.firstElementChild) existing.replaceWith(tmp.firstElementChild);
  }
  if (gpArenaMsgId === msg.id) renderGameArena(popWords);
  return true;
}

async function handleGameInteraction(e) {
  const gpClose = e.target.closest('[data-gp-close]');
  if (gpClose) { e.stopPropagation(); closeGameArena(); return; }
  const gpOpen = e.target.closest('[data-gp-open]');
  if (gpOpen) { e.stopPropagation(); openGameArena(gpOpen.dataset.gpOpen); return; }
  const newBtn = e.target.closest('[data-g-new]');
  if (newBtn) { e.stopPropagation(); closeGameArena(); startDmWordGame(); return; }
  const dNew = e.target.closest('[data-d-new]');
  if (dNew) { e.stopPropagation(); closeGameArena(); startDmDrawGame(); return; }
  const pNew = e.target.closest('[data-p-new]');
  if (pNew) { e.stopPropagation(); closeGameArena(); startDmPokerGame(); return; }

  // Sango Poker Invite / Stakes / Deal My Hand / Answer / Fold / Obliteration Replay
  const pCnt = e.target.closest('[data-p-cnt]');
  if (pCnt) {
    e.stopPropagation();
    SangoPokerFX.play('tap');
    pCnt.closest('.pk-seg-pills')?.querySelectorAll('.pk-seg-btn').forEach(b => b.classList.toggle('on', b === pCnt));
    const [mid, cntStr] = pCnt.dataset.pCnt.split(':');
    try {
      const res = await api('/api/dms/poker/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: 'config', card_count: Number(cntStr) }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.message && dmState) {
        const i = dmState.messages.findIndex(x => x.id === mid);
        if (i >= 0) dmState.messages[i] = res.message;
        patchPokerCardInPlace(res.message);
      }
    } catch (err) { toast(err.message || 'Could not update hand size', true); }
    return;
  }
  const pSec = e.target.closest('[data-p-sec]');
  if (pSec) {
    e.stopPropagation();
    SangoPokerFX.play('tap');
    pSec.closest('.pk-seg-pills')?.querySelectorAll('.pk-seg-btn').forEach(b => b.classList.toggle('on', b === pSec));
    const [mid, secStr] = pSec.dataset.pSec.split(':');
    try {
      const res = await api('/api/dms/poker/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: 'config', per_card_secs: Number(secStr) }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.message && dmState) {
        const i = dmState.messages.findIndex(x => x.id === mid);
        if (i >= 0) dmState.messages[i] = res.message;
        patchPokerCardInPlace(res.message);
      }
    } catch (err) { toast(err.message || 'Could not update timer', true); }
    return;
  }
  const pObl = e.target.closest('[data-p-obliterate]');
  if (pObl) {
    e.stopPropagation();
    const mid = pObl.dataset.pObliterate;
    const msg = (dmState?.messages || []).find(x => x.id === mid);
    if (msg?.poker_game && dmState) {
      const meId = dmState.me_id;
      const peerId = msg.from_account === meId ? msg.to_account : msg.from_account;
      const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account;
      const peerAcct = (dmState.peers || []).find(p => p.id === peerId) || (state.accounts || []).find(a => a.id === peerId);
      const pl = buildPokerObliterationPayload(msg.poker_game, meAcct, peerAcct, meId, peerId);
      if (pl) SangoBowlingFX.playObliteration(pl);
    }
    return;
  }
  const pAcc = e.target.closest('[data-p-accept]');
  if (pAcc) {
    e.stopPropagation();
    const mid = pAcc.dataset.pAccept;
    try {
      const res = await api('/api/dms/poker/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: 'accept' }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
      if (res.message && dmState) {
        const i = dmState.messages.findIndex(x => x.id === mid);
        if (i >= 0) dmState.messages[i] = res.message;
        patchPokerCardInPlace(res.message);
      }
      openGameArena(mid);
    } catch (err) { toast(err.message || 'Could not sit at table', true); }
    return;
  }
  const pDec = e.target.closest('[data-p-decline]');
  if (pDec) {
    e.stopPropagation();
    const mid = pDec.dataset.pDecline;
    try {
      const res = await api('/api/dms/poker/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: 'decline' }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.message && dmState) {
        const i = dmState.messages.findIndex(x => x.id === mid);
        if (i >= 0) dmState.messages[i] = res.message;
        patchPokerCardInPlace(res.message);
      }
      if (gpArenaMsgId === mid) closeGameArena();
    } catch (err) { toast(err.message || 'Could not fold table', true); }
    return;
  }
  const pBegin = e.target.closest('[data-gp-begin-poker]');
  if (pBegin) {
    e.stopPropagation();
    const mid = pBegin.dataset.gpBeginPoker;
    try {
      const res = await api('/api/dms/poker/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: 'begin' }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
      if (res.message && dmState) {
        const i = dmState.messages.findIndex(x => x.id === mid);
        if (i >= 0) dmState.messages[i] = res.message;
        patchPokerCardInPlace(res.message);
      }
    } catch (err) { toast(err.message || 'Could not deal hand', true); }
    return;
  }
  const pChoice = e.target.closest('[data-p-choice]');
  if (pChoice) {
    e.stopPropagation();
    const [mid, cIdx, chIdx] = pChoice.dataset.pChoice.split(':');
    await submitPokerAnswer(mid, Number(cIdx), Number(chIdx), { triggerEl: pChoice });
    return;
  }
  const pFold = e.target.closest('[data-p-fold]');
  if (pFold) {
    e.stopPropagation();
    const [mid, cIdx] = pFold.dataset.pFold.split(':');
    await submitPokerAnswer(mid, Number(cIdx), -1, { fold: true, triggerEl: pFold });
    return;
  }
  const pNext = e.target.closest('[data-p-next]');
  if (pNext) {
    e.stopPropagation();
    SangoPokerFX.play('tap');
    const mid = pNext.dataset.pNext;
    try {
      const res = await api('/api/dms/poker/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: 'next' }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
      if (res.message && dmState) {
        const i = dmState.messages.findIndex(x => x.id === mid);
        if (i >= 0) dmState.messages[i] = res.message;
        patchPokerCardInPlace(res.message);
      }
    } catch {}
    return;
  }
  const pMute = e.target.closest('[data-p-mute]');
  if (pMute) {
    e.stopPropagation();
    const isM = SangoPokerFX.toggleMute();
    pMute.innerHTML = isM
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
      : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
    return;
  }

  // Word Check-Off Invite / Timer / Begin Turn
  const gDur = e.target.closest('[data-g-dur]');
  if (gDur) {
    e.stopPropagation();
    const mid = gDur.dataset.gDurMsg, dur = Number(gDur.dataset.gDur);
    try {
      const res = await api('/api/dms/game/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: 'set_timer', duration_secs: dur }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.message && dmState) {
        const idx = dmState.messages.findIndex(x => x.id === mid);
        if (idx >= 0) dmState.messages[idx] = res.message;
        patchGameCardInPlace(res.message);
      }
    } catch {}
    return;
  }
  const gAct = e.target.closest('[data-g-accept],[data-g-decline],[data-gp-begin-word]');
  if (gAct) {
    e.stopPropagation();
    const isAccept = !!gAct.dataset.gAccept;
    const isDecline = !!gAct.dataset.gDecline;
    const mid = gAct.dataset.gAccept || gAct.dataset.gDecline || gAct.dataset.gpBeginWord;
    const action = isAccept ? 'accept' : (isDecline ? 'decline' : 'begin_turn');
    gAct.disabled = true;
    try {
      const res = await api('/api/dms/game/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
      if (res.message && dmState) {
        const idx = dmState.messages.findIndex(x => x.id === mid);
        if (idx >= 0) dmState.messages[idx] = res.message;
        patchGameCardInPlace(res.message);
      }
      if (isDecline) closeGameArena();
      else { openGameArena(mid); toast('⚔ Turn LIVE — go fast!'); }
    } catch (err) { toast(err.message || 'Action failed', true); gAct.disabled = false; }
    return;
  }

  // Draw & Guess Invite / Timer / Begin Turn / Lock Drawing / Tools / Guess / Next
  const dDur = e.target.closest('[data-d-dur]');
  if (dDur) {
    e.stopPropagation();
    const mid = dDur.dataset.dDurMsg, dur = Number(dDur.dataset.dDur);
    try {
      const res = await api('/api/dms/draw/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: 'set_timer', duration_secs: dur }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.message && dmState) {
        const idx = dmState.messages.findIndex(x => x.id === mid);
        if (idx >= 0) dmState.messages[idx] = res.message;
        patchDrawCardInPlace(res.message);
      }
    } catch {}
    return;
  }
  const dAct = e.target.closest('[data-d-accept],[data-d-decline],[data-gp-begin-draw]');
  if (dAct) {
    e.stopPropagation();
    const isAccept = !!dAct.dataset.dAccept;
    const isDecline = !!dAct.dataset.dDecline;
    const mid = dAct.dataset.dAccept || dAct.dataset.dDecline || dAct.dataset.gpBeginDraw;
    const action = isAccept ? 'accept' : (isDecline ? 'decline' : 'begin_turn');
    dAct.disabled = true;
    try {
      const res = await api('/api/dms/draw/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
      if (res.message && dmState) {
        const idx = dmState.messages.findIndex(x => x.id === mid);
        if (idx >= 0) dmState.messages[idx] = res.message;
        patchDrawCardInPlace(res.message);
      }
      if (isDecline) closeGameArena();
      else openGameArena(mid);
    } catch (err) { toast(err.message || 'Action failed', true); dAct.disabled = false; }
    return;
  }
  const dLock = e.target.closest('[data-d-lock]');
  if (dLock) {
    e.stopPropagation();
    const mid = dLock.dataset.dLock;
    dLock.disabled = true;
    try {
      const res = await api('/api/dms/draw/stroke', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: 'lock_drawing' }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
      if (res.message && dmState) {
        const idx = dmState.messages.findIndex(x => x.id === mid);
        if (idx >= 0) dmState.messages[idx] = res.message;
        patchDrawCardInPlace(res.message);
      }
      toast('🎨 Drawing locked & sent!');
    } catch (err) { toast(err.message || 'Could not lock drawing', true); dLock.disabled = false; }
    return;
  }
  const dCol = e.target.closest('[data-d-col]');
  if (dCol) {
    e.stopPropagation();
    const mid = dCol.dataset.dMsg;
    const t = dmDrawToolState[mid] || (dmDrawToolState[mid] = { color: '#18181B', size: 6 });
    t.color = dCol.dataset.dCol;
    dCol.closest('[data-d-tools]')?.querySelectorAll('[data-d-col]').forEach(x => x.classList.toggle('on', x === dCol));
    return;
  }
  const dSz = e.target.closest('[data-d-sz]');
  if (dSz) {
    e.stopPropagation();
    const mid = dSz.dataset.dMsg;
    const t = dmDrawToolState[mid] || (dmDrawToolState[mid] = { color: '#18181B', size: 6 });
    t.size = Number(dSz.dataset.dSz) || 6;
    dSz.closest('[data-d-tools]')?.querySelectorAll('[data-d-sz]').forEach(x => x.classList.toggle('on', x === dSz));
    return;
  }
  const dUndo = e.target.closest('[data-d-undo],[data-d-clear]');
  if (dUndo) {
    e.stopPropagation();
    const isClear = !!dUndo.dataset.dClear;
    const mid = isClear ? dUndo.dataset.dClear : dUndo.dataset.dUndo;
    try {
      const res = await api('/api/dms/draw/stroke', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, action: isClear ? 'clear' : 'undo' }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.message && dmState) {
        const idx = dmState.messages.findIndex(x => x.id === mid);
        if (idx >= 0) dmState.messages[idx] = res.message;
        const cv = document.querySelector(`canvas[data-draw-cv="${CSS.escape(mid)}"]`);
        if (cv) paintDrawStrokes(cv, res.message.draw_game?.strokes || []);
      }
    } catch {}
    return;
  }
  const dGuessGo = e.target.closest('[data-d-guess-go]');
  if (dGuessGo) { e.stopPropagation(); submitDmDrawGuess(dGuessGo.dataset.dGuessGo); return; }
  const dNext = e.target.closest('[data-d-next],[data-d-finish]');
  if (dNext) {
    e.stopPropagation();
    const isFin = !!dNext.dataset.dFinish;
    const mid = isFin ? dNext.dataset.dFinish : dNext.dataset.dNext;
    dNext.disabled = true;
    try {
      const res = await api('/api/dms/draw/next', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid, finish: isFin }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.now_unix) dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
      if (res.message && dmState) {
        const idx = dmState.messages.findIndex(x => x.id === mid);
        if (idx >= 0) dmState.messages[idx] = res.message;
        patchDrawCardInPlace(res.message);
      }
    } catch (err) { toast(err.message || 'Could not advance round', true); dNext.disabled = false; }
    return;
  }
  const fBtn = e.target.closest('[data-gf-msg]');
  if (fBtn) {
    e.stopPropagation();
    const mid = fBtn.dataset.gfMsg;
    dmGameFilterByMsg[mid] = fBtn.dataset.gf;
    const msg = (dmState?.messages || []).find(x => x.id === mid);
    if (msg) patchGameCardInPlace(msg);
    return;
  }
  const subBtn = e.target.closest('[data-g-submit]');
  if (subBtn) {
    e.stopPropagation();
    const mid = subBtn.dataset.gSubmit;
    subBtn.disabled = true;
    try {
      const res = await api('/api/dms/game/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: mid }),
      });
      if (res.ver) dmLiveVer = res.ver;
      if (res.vocab) {
        loadVocabFromState(res.vocab, res.vocab_rev);
        refreshVocabHighlights();
        if (typeof renderVocabPlayground === 'function' && isVocabPlaygroundVisible()) renderVocabPlayground();
        if (typeof refreshMonoReadiness === 'function') refreshMonoReadiness();
      }
      if (dmState) {
        if (res.message) {
          const idx = dmState.messages.findIndex(x => x.id === mid);
          if (idx >= 0) dmState.messages[idx] = res.message;
          patchGameCardInPlace(res.message);
        }
        if (res.reply && !dmState.messages.some(x => x.id === res.reply.id)) {
          dmState.messages.push(res.reply);
          renderDmsView(false);
        }
      }
      toast(res.round_complete ? '🏆 Match complete! Known words synced ✓' : 'Turn locked & sent ✓');
    } catch (err) { toast(err.message || 'Could not lock turn', true); subBtn.disabled = false; }
    return;
  }
  const peek = e.target.closest('[data-g-peek]');
  if (peek) { e.stopPropagation(); openDictPop(peek); return; }
  const dmTok = e.target.closest('.tok');
  if (dmTok && !dmTok.closest('[data-g-msg]')) { e.stopPropagation(); openDictPop(dmTok); return; }
  const tile = e.target.closest('[data-g-msg]');
  if (!tile) return;
  e.stopPropagation();
  const mid = tile.dataset.gMsg;
  const word = tile.dataset.gWord;
  if (e.shiftKey) {
    const p = tile.querySelector('[data-g-peek]');
    if (p) openDictPop(p);
    return;
  }
  const msg = (dmState?.messages || []).find(x => x.id === mid);
  const meId = dmState?.me_id || state.active_account?.id;
  if (!msg?.game || msg.game.phase !== 'playing' || msg.game.turn_owner !== meId || !msg.game.started_at_unix) return;
  // Optimistic instant toggle!
  if (msg.game.items) {
    const it = msg.game.items.find(x => x.word === word);
    if (it) {
      it.checked_by = Array.isArray(it.checked_by) ? it.checked_by : [];
      const i = it.checked_by.indexOf(meId);
      if (i >= 0) {
        it.checked_by.splice(i, 1);
        vocab.known.delete(word);
      } else {
        it.checked_by.push(meId);
        vocab.known.add(word);
        vocab.learning.delete(word);
        vocab.ignored.delete(word);
        vocab.priority.delete(word);
      }
      patchGameCardInPlace(msg);
      refreshVocabHighlights();
    }
  }
  try {
    const res = await api('/api/dms/game/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_id: mid, word }),
    });
    if (res.ver) dmLiveVer = res.ver;
    if (res.vocab) {
      loadVocabFromState(res.vocab, res.vocab_rev);
      const canonTarget = (res.canonical_target || '').trim();
      const origTarget = (res.card?.target_word || '').trim();
      if (origTarget && canonTarget && origTarget !== canonTarget) {
        migrateWordEverywhere(origTarget, canonTarget);
      }
      refreshVocabHighlights();
      if (typeof renderVocabPlayground === 'function' && isVocabPlaygroundVisible()) renderVocabPlayground();
      if (typeof refreshMonoReadiness === 'function') refreshMonoReadiness();
    }
    if (res.message && dmState) {
      const idx = dmState.messages.findIndex(x => x.id === mid);
      if (idx >= 0) dmState.messages[idx] = res.message;
      patchGameCardInPlace(res.message);
    }
  } catch (err) { toast(err.message || 'Sync error', true); }
}

['#dm-msgs', '#gp-arena'].forEach(sel => {
  const el = $(sel);
  if (!el) return;
  el.addEventListener('keydown', e => {
    const gi = e.target.closest('input[data-d-guess-inp]');
    if (gi && e.key === 'Enter') { e.preventDefault(); submitDmDrawGuess(gi.dataset.dGuessInp); }
  });
  el.addEventListener('click', handleGameInteraction);
});
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && gpArenaMsgId && !dmActiveDrawingMsg.id) {
    if (SangoBowlingFX.isPlaying()) { SangoBowlingFX.stop(); return; }
    closeGameArena();
  }
});

// Smooth 100ms countdown & cybernetic SVG ring ticker for active GamePigeon / Sango Poker rounds!
setInterval(() => {
  if (!gpArenaMsgId && (curTab !== 'compare' && curTab !== 'profile' || !isFrChatVisible())) return;
  const nowS = dmServerNowSec();
  let hitZero = false;
  $$('[data-timer-msg]').forEach(w => {
    const start = Number(w.dataset.timerStart) || 0;
    const dur = Math.max(1, Number(w.dataset.timerDur) || 45);
    if (!start) return;
    const rem = Math.max(0, dur - (nowS - start));
    const pct = Math.max(0, Math.min(100, (rem / dur) * 100));
    const txt = w.querySelector('[data-timer-txt]');
    const fill = w.querySelector('[data-timer-fill]');
    const pill = w.querySelector('.dm-timer-pill');
    if (txt) txt.textContent = dmFmtTimer(rem);
    if (fill) {
      fill.style.width = `${pct.toFixed(1)}%`;
      fill.classList.toggle('warn', rem <= 15 && rem > 10);
      fill.classList.toggle('urgent', rem <= 10);
    }
    if (pill) {
      pill.classList.toggle('warn', rem <= 15 && rem > 10);
      pill.classList.toggle('urgent', rem <= 10);
    }
    if (rem <= 0) hitZero = true;
  });

  // High-frequency Sango Poker circular SVG ring + 1s deal flip + audio ticks!
  const pkRing = document.querySelector('#gp-arena [data-pk-ring]');
  if (pkRing) {
    const mid = pkRing.dataset.pkRing;
    const ph = pkRing.dataset.pkPhase;
    const flipAt = Number(pkRing.dataset.pkFlipAt) || 0;
    const start = Number(pkRing.dataset.pkStart) || 0;
    const dur = Math.max(1, Number(pkRing.dataset.pkDur) || 12);
    const cidx = Number(pkRing.dataset.pkCidx) || 0;
    const numEl = pkRing.querySelector('[data-pk-ring-num]');
    const fgEl = pkRing.querySelector('.pk-ring-fg');
    const circum = 138.23;

    if (ph === 'playing' && flipAt > 0 && nowS < flipAt) {
      const cd = Math.max(1, flipAt - nowS);
      if (numEl) numEl.textContent = String(cd);
      $$('#gp-arena [data-pk-cd-num]').forEach(el => { el.textContent = String(cd); });
      if (fgEl) fgEl.setAttribute('stroke-dashoffset', (circum * (1 - cd / Math.max(1, dur))).toFixed(1));
      if (pokerFxMem.lastCdTick !== cd) {
        pokerFxMem.lastCdTick = cd;
        SangoPokerFX.play('countdown', cd);
      }
    } else if (ph === 'playing' && flipAt > 0 && nowS >= flipAt && pkRing.classList.contains('cd')) {
      // Countdown just reached 0 -> immediately pull fresh flipped card from server!
      pokerFxMem.lastCdTick = -1;
      hitZero = true;
    } else if (ph === 'playing' && flipAt > 0 && nowS >= flipAt) {
      const rem = Math.max(0, dur - (nowS - flipAt));
      const remInt = Math.ceil(rem);
      if (numEl) numEl.textContent = String(remInt);
      if (fgEl) fgEl.setAttribute('stroke-dashoffset', (circum * (1 - rem / dur)).toFixed(1));
      pkRing.classList.toggle('urg', rem <= 4);
      if (remInt > 0 && remInt <= 5 && pokerFxMem.lastSecTick !== remInt) {
        pokerFxMem.lastSecTick = remInt;
        SangoPokerFX.play('tick', remInt <= 4);
      }
      if (rem <= 0) {
        hitZero = true;
        if (!pokerAnswerBusy && dmState) {
          const pm = (dmState.messages || []).find(x => x.id === mid);
          if (pm?.poker_game && pm.poker_game.phase === 'playing' && !pm.poker_game.cards?.[cidx]?.answers?.[dmState.me_id]) {
            submitPokerAnswer(mid, cidx, -1, { timedOut: true });
          }
        }
      }
    } else if (ph === 'reveal' && start > 0) {
      const rem = Math.max(0, dur - (nowS - start));
      if (numEl) numEl.textContent = String(Math.ceil(rem));
      if (fgEl) fgEl.setAttribute('stroke-dashoffset', (circum * (1 - rem / dur)).toFixed(1));
      if (rem <= 0) hitZero = true;
    }
  }
  if (hitZero && !dmLivePollBusy) dmLiveVer = 0;
}, 100);

// Instant 1-4 keyboard call while a Sango Poker card is live on the felt!
document.addEventListener('keydown', e => {
  if (!gpArenaMsgId || pokerAnswerBusy || e.metaKey || e.ctrlKey || e.altKey) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (!['1', '2', '3', '4'].includes(e.key)) return;
  const host = $('#gp-arena');
  if (!host || host.hidden) return;
  const choiceBtns = host.querySelectorAll('.pk-choice-btn[data-p-choice]');
  const idx = Number(e.key) - 1;
  if (choiceBtns[idx]) {
    e.preventDefault();
    choiceBtns[idx].click();
  }
});

// Ultra-fast adaptive live sync: 180ms when Sango Poker is live on screen (0-latency feel!), 650ms otherwise
let dmLivePollBusy = false;
async function dmLivePollTick() {
  const isPokerLive = !!gpArenaMsgId && !!document.querySelector('#gp-arena.pk-fullscreen');
  const nextDelay = isPokerLive ? 180 : 650;
  if (document.visibilityState !== 'visible'
    || (!gpArenaMsgId && (curTab !== 'compare' && curTab !== 'profile' || !isFrChatVisible()))
    || dmLivePollBusy || !state.active_account?.id) {
    setTimeout(dmLivePollTick, nextDelay);
    return;
  }
  dmLivePollBusy = true;
  try {
    const q = dmLiveVer ? `?if_ver=${dmLiveVer}` : '';
    const res = await api('/api/dms' + q);
    if (res.presences) presenceMap = res.presences;
    if (res.party_rooms) partyRoomsMap = res.party_rooms;
    if (res.now_unix) {
      presenceNowUnix = res.now_unix;
      dmClockOffsetSec = res.now_unix - Math.floor(Date.now() / 1000);
    }
    if (res.unchanged) return;

    const prevMsgs = new Map((dmState?.messages || []).map(m => [m.id, m]));
    const prevLen = (dmState?.messages || []).length;
    dmState = res;
    if (res.ver) dmLiveVer = res.ver;
    updateDmUnreadBadge(res.unread_total || 0);
    renderFriendsRoster();

    const newMsgs = res.messages || [];
    const meId = res.me_id;

    if (newMsgs.length === prevLen) {
      for (const m of newMsgs) {
        const old = prevMsgs.get(m.id);
        if (m.game && old?.game) {
          const diff = (m.game.phase !== old.game.phase)
            || (m.game.turn_owner !== old.game.turn_owner)
            || (m.game.duration_secs !== old.game.duration_secs)
            || (m.game.started_at_unix !== old.game.started_at_unix)
            || (m.game.winner_id !== old.game.winner_id)
            || ((m.game.submitted_by || []).length !== (old.game.submitted_by || []).length);
          if (diff) patchGameCardInPlace(m);
        }
        if (m.draw_game && old?.draw_game && dmActiveDrawingMsg.id !== m.id) {
          const nd = m.draw_game, od = old.draw_game;
          const dDiff = nd.phase !== od.phase
            || nd.turn_owner !== od.turn_owner
            || nd.round_num !== od.round_num
            || nd.started_at_unix !== od.started_at_unix
            || nd.duration_secs !== od.duration_secs
            || nd.hint_first !== od.hint_first
            || nd.winner_id !== od.winner_id
            || (nd.history || []).length !== (od.history || []).length
            || (nd.strokes || []).length !== (od.strokes || []).length
            || (nd.guesses || []).length !== (od.guesses || []).length;
          if (dDiff) patchDrawCardInPlace(m);
        }
        if (m.poker_game && old?.poker_game) {
          const np = m.poker_game, op = old.poker_game;
          const nCur = np.cards?.[np.current_card_idx];
          const oCur = op.cards?.[op.current_card_idx];
          const pDiff = np.phase !== op.phase
            || np.current_card_idx !== op.current_card_idx
            || np.card_started_at_unix !== op.card_started_at_unix
            || np.reveal_started_at_unix !== op.reveal_started_at_unix
            || np.per_card_secs !== op.per_card_secs
            || np.card_count !== op.card_count
            || np.winner_id !== op.winner_id
            || (nCur?.word || '') !== (oCur?.word || '')
            || (nCur?.outcome || '') !== (oCur?.outcome || '')
            || (nCur?.locked_players || []).length !== (oCur?.locked_players || []).length;
          if (pDiff) patchPokerCardInPlace(m);
        }
      }
    } else {
      renderDmsView(true);
      if (gpArenaMsgId) renderGameArena();
      if (dmActivePeerId) markDmRead(dmActivePeerId);
    }
  } catch {} finally {
    dmLivePollBusy = false;
    setTimeout(dmLivePollTick, isPokerLive ? 180 : 650);
  }
}
setTimeout(dmLivePollTick, 650);

$$('[data-dm-pick]').forEach(b => b.addEventListener('click', () => {
  setDmPlusMenu(false);
  dmPickMode = dmPickMode === b.dataset.dmPick ? '' : b.dataset.dmPick;
  renderDmAttachTray();
}));
if ($('#dm-attach-tray')) {
  $('#dm-attach-tray').addEventListener('click', e => {
    if (e.target.closest('[data-dm-tray-close]')) {
      dmPickMode = '';
      renderDmAttachTray();
      return;
    }
    const gm = e.target.closest('[data-dm-launch-game]');
    if (gm) {
      const kind = gm.dataset.dmLaunchGame;
      dmPickMode = '';
      renderDmAttachTray();
      if (kind === 'poker') startDmPokerGame();
      else if (kind === 'word') startDmWordGame();
      else if (kind === 'draw') startDmDrawGame();
      return;
    }
    const sc = e.target.closest('[data-dm-send-card]');
    if (sc) { dmPickMode = ''; renderDmAttachTray(); sendDmPayload({ card_id: sc.dataset.dmSendCard }); return; }
    const wr = e.target.closest('[data-dm-word-idx]');
    if (wr) {
      const trayEl = $('#dm-attach-tray');
      const entry = trayEl?._dmWordResults?.[Number(wr.dataset.dmWordIdx)];
      if (entry && typeof trayEl._sendPickedWord === 'function') trayEl._sendPickedWord(entry);
      return;
    }
    const ct = e.target.closest('[data-dm-send-content]');
    if (ct) {
      const item = $('#dm-attach-tray')._contentItems?.[Number(ct.dataset.dmSendContent)];
      dmPickMode = ''; renderDmAttachTray();
      if (item) sendDmPayload({ content: item });
    }
  });
}
if ($('#dm-stage-hd')) {
  $('#dm-stage-hd').addEventListener('click', e => {
    const pb = e.target.closest('[data-dm-party-join]');
    if (!pb) return;
    e.stopPropagation();
    joinWatchParty(pb.dataset.dmPartyJoin, {
      source_kind: pb.dataset.dmWatchKind || '',
      source_id: pb.dataset.dmWatchId || '',
      episode_id: pb.dataset.dmWatchEp || '',
      title: pb.dataset.dmWatchTitle || '',
    });
  });
}

/* ================= PHANTOM MULTIPLAYER IMMERSION MODE (ROBUST HOST CLOCK + NAV PORTALS + CALM SUBTITLE PRESENCE) ================= */
const phantomDictCache = new Map();
let watchParty = {
  active: false,
  isHost: false,
  localPaused: false,  // passive guest intentionally paused locally (play resumes & catches up to host!)
  hostId: '',
  partnerId: '',
  peers: [],
  timer: 0,
  raf: 0,
  busy: false,
  lastBgPulseMs: 0,
  mx: 0.5,
  my: 0.5,
  lastSampleMs: 0,
  outPath: [],         // micro-batched [mx, my, dt_ms] recorded at 40Hz
  pathSeq: 0,
  hideActivity: false,
  actionText: '',
  actionSeq: 0,
  seenSeq: new Map(),
  knownPeers: new Set(),
  peerNames: new Map(),
  tracks: new Map(),   // accountId -> cursor, portal & whisper state
  lastSync: null,      // authoritative host clock { rev, host_id, source_kind, source_id, episode_id, title, expected_time, paused, by_id, by_name, receivedAt }
  lastAppliedRev: 0,
  applyingSyncUntil: 0,
  pendingSyncCmd: null,
  lastAutoSwitchKey: '',
  syncLocked: false,
  hadPeers: false,
  dismissedJoinMs: new Map(), // accountId -> last dismissed joined_ms (prevents forcible re-joins!)
  lastYtPlaying: null,
  lastYtTime: 0,
  lastNavSig: '',
  lastSubActivityKey: '',
};

function isPartyPlayerTab(t) {
  return t === 'subs' || t === 'yt-play';
}

function isPeerOnMyView(peerTab) {
  const pt = peerTab || 'subs';
  if (isPartyPlayerTab(curTab) && isPartyPlayerTab(pt)) return true;
  return pt === curTab;
}

function getNavPortalEl(tab, peerId = '') {
  const t = tab || 'subs';
  if (t === 'cards') return $('#t-cards');
  if (t === 'anime' || t === 'subs' || t === 'wordmap' || t === 'yt' || t === 'yt-play') return $('#brand-home');
  if (t === 'books') return $('#t-books');
  if (t === 'seed') return $('#t-seed');
  if (t === 'settings' || t === 'history') return $('#b-set');
  if (t === 'compare') {
    if (peerId) {
      try {
        const specific = $(`#main-nav [data-fr-peer="${CSS.escape(peerId)}"]`);
        if (specific) return specific;
      } catch {}
    }
    return $('#main-nav [data-fr-peer]') || $('#b-acct');
  }
  if (t === 'profile' || t === 'vocab' || t === 'ai' || t === 'playlists') return $('#b-acct');
  return $('#nav-party-node') || $('#brand-home');
}

function getNavPortalCoords(tab, peerId = '') {
  let el = getNavPortalEl(tab, peerId);
  let r = el ? el.getBoundingClientRect() : null;
  if (!r || (r.width < 2 && r.height < 2)) {
    el = $('#nav-party-node') || $('#brand-home');
    r = el ? el.getBoundingClientRect() : null;
  }
  if (!r || (r.width < 2 && r.height < 2)) {
    return { cx: 32, cy: 120, orbX: 46, orbY: 134, el: null };
  }
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  // Sit at bottom-right rim of the nav icon so it NEVER collides with top-right red notification badges!
  const orbX = Math.max(8, Math.min((window.innerWidth || 1) - 8, r.right - 3));
  const orbY = Math.max(8, Math.min((window.innerHeight || 1) - 8, r.bottom - 3));
  return { cx, cy, orbX, orbY, el };
}

function spawnPortalRipple(layer, x, y, dir = 'in') {
  if (!layer || !Number.isFinite(x) || !Number.isFinite(y)) return;
  const r = document.createElement('span');
  r.className = `phantom-portal-ripple ${dir === 'out' ? 'out' : 'in'}`;
  r.style.left = `${x.toFixed(1)}px`;
  r.style.top = `${y.toFixed(1)}px`;
  layer.appendChild(r);
  setTimeout(() => r.remove(), dir === 'out' ? 720 : 560);
}

function clearTrackPortalOrb(tr, withRipple = false, layer = null, cx = null, cy = null) {
  if (!tr) return;
  if (withRipple && layer && Number.isFinite(cx) && Number.isFinite(cy)) {
    spawnPortalRipple(layer, cx, cy, 'out');
  }
  if (tr.portalOrbNode) {
    tr.portalOrbNode.remove();
    tr.portalOrbNode = null;
  }
}

function recordPartyPointerSample(e, force = false) {
  if (!watchParty.active || document.hidden || !document.hasFocus()) return;
  const w = window.innerWidth || 1, h = window.innerHeight || 1;
  const nx = Math.max(0, Math.min(1, e.clientX / w));
  const ny = Math.max(0, Math.min(1, e.clientY / h));
  watchParty.mx = nx;
  watchParty.my = ny;
  const now = performance.now();
  const gap = watchParty.lastSampleMs ? (now - watchParty.lastSampleMs) : 0;
  // Reset cleanly after tab-switch / long idle so we never stitch a huge jump with a fake tiny dt!
  if (gap > 650) {
    watchParty.outPath = [[Number(nx.toFixed(4)), Number(ny.toFixed(4)), 140]];
    watchParty.lastSampleMs = now;
    return;
  }
  const dt = watchParty.lastSampleMs ? Math.min(260, Math.round(gap)) : 28;
  if (force || dt >= 24) {
    watchParty.lastSampleMs = now;
    watchParty.outPath.push([Number(nx.toFixed(4)), Number(ny.toFixed(4)), Math.max(16, dt)]);
    if (watchParty.outPath.length > 24) watchParty.outPath.shift();
  }
}
window.addEventListener('pointermove', e => recordPartyPointerSample(e, false), { passive: true });
window.addEventListener('pointerdown', e => recordPartyPointerSample(e, true), { passive: true });
window.addEventListener('blur', () => { watchParty.lastSampleMs = 0; watchParty.outPath = []; });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { watchParty.lastSampleMs = 0; watchParty.outPath = []; }
});

function syncGuestToHostNow(forcePlay = false) {
  if (!watchParty.active || watchParty.isHost) return false;
  const clk = watchParty.lastSync;
  const primary = watchParty.peers[0];
  const t = clk
    ? Math.max(0, clk.expected_time + (clk.paused ? 0 : (performance.now() - clk.receivedAt) / 1000))
    : Number(primary?.time_secs || 0);
  if (!Number.isFinite(t)) return false;
  watchParty.localPaused = false;
  watchParty.applyingSyncUntil = performance.now() + 950;
  const shouldPlay = forcePlay || (clk ? !clk.paused : true);
  if (activeMediaSource === 'local' && audio) {
    if (Math.abs((audio.currentTime || 0) - t) > 0.45) {
      audio.currentTime = t;
    }
    audio.playbackRate = 1.0;
    if (clk && clk.paused && !forcePlay) {
      if (!audio.paused) audio.pause();
    } else if (shouldPlay && audio.paused) {
      audio.play().catch(() => {});
    }
    if (typeof syncSubtitleToAudio === 'function') syncSubtitleToAudio(true);
    watchParty.syncLocked = true;
    renderNavPartyNode();
    return true;
  }
  if (activeMediaSource === 'yt' && ytAdapter) {
    if (Math.abs((ytAdapter.getTime?.() || 0) - t) > 0.65) {
      ytAdapter.seek(t);
    }
    if (clk && clk.paused && !forcePlay) {
      if (ytAdapter.isPlaying?.()) ytAdapter.pause();
    } else if (shouldPlay && !ytAdapter.isPlaying?.()) {
      ytAdapter.play();
    }
    watchParty.syncLocked = true;
    renderNavPartyNode();
    return true;
  }
  return false;
}

function ensurePhantomPartyDom() {
  let layer = $('#phantom-party-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'phantom-party-layer';
    document.body.appendChild(layer);
  }
  let pop = $('#party-orbit-pop');
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'party-orbit-pop';
    pop.className = 'orbit-mode';
    pop.hidden = true;
    document.body.appendChild(pop);
    pop.addEventListener('click', e => {
      e.stopPropagation();
      const dmTarget = e.target.closest('[data-party-dm]');
      if (dmTarget) {
        const pid = dmTarget.dataset.partyDm;
        pop.hidden = true;
        hideUnifiedOrbitTether(pop);
        if (pid) { dmActivePeerId = pid; compareTargetId = pid; }
        setTab('compare');
        return;
      }
      const act = e.target.closest('[data-party-act]');
      if (!act) return;
      const k = act.dataset.partyAct;
      pop.hidden = true;
      hideUnifiedOrbitTether(pop);
      if (k === 'close') return;
      if (k === 'leave') { leaveWatchParty(); return; }
      if (k === 'toggle-activity') {
        watchParty.hideActivity = !watchParty.hideActivity;
        if (watchParty.hideActivity) {
          layer.style.display = 'none';
          clearAllPeerSubtitleHighlights();
          for (const [, tr] of watchParty.tracks.entries()) {
            if (tr.node) tr.node.style.opacity = '0';
            if (tr.portalOrbNode) tr.portalOrbNode.style.display = 'none';
            tr.lastLookupKey = '';
            updatePhantomWordWhisper(tr, '', null);
          }
          layer.querySelectorAll('.phantom-card-bloom, .phantom-wake, .phantom-portal-ripple').forEach(el => el.remove());
        } else {
          layer.style.display = '';
          for (const [, tr] of watchParty.tracks.entries()) {
            if (tr.portalOrbNode) tr.portalOrbNode.style.display = '';
          }
          syncPeerSubtitleActivity(watchParty.peers, true);
        }
        toast(watchParty.hideActivity ? 'Peer activity hidden' : 'Peer activity visible');
        return;
      }
      if (k === 'dm') {
        const pid = watchParty.peers[0]?.account_id || watchParty.partnerId;
        if (pid) { dmActivePeerId = pid; compareTargetId = pid; }
        setTab('compare');
        return;
      }
      if (k === 'sync') {
        if (watchParty.isHost) {
          pushPartySyncCmd('seek');
          toast('Broadcasted your live timestamp to party');
          return;
        }
        if (syncGuestToHostNow(false)) {
          const clk = watchParty.lastSync;
          const liveT = clk ? (clk.expected_time + (clk.paused ? 0 : (performance.now() - clk.receivedAt) / 1000)) : 0;
          toast(`Following host at ${fmtClock(liveT)}`);
        }
      }
    });
    document.addEventListener('click', e => {
      if (!pop.hidden && !pop.contains(e.target) && !(pop._anchor && pop._anchor.contains(e.target))) {
        pop.hidden = true;
        hideUnifiedOrbitTether(pop);
      }
    });
  }
  return { layer, pop };
}

function createRoundedGlassCursorNode(peerId) {
  const node = document.createElement('div');
  node.className = 'phantom-cur';
  node.dataset.phId = peerId;
  const safeId = String(peerId || 'p').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fillId = `phGlassFill-${safeId}`;
  const rimId = `phGlassRim-${safeId}`;
  // Pure rounded, colorless, super-ephemeral water-glass cursor with unique gradient IDs for multi-person rooms!
  node.innerHTML = `
    <svg class="phantom-cur-svg" viewBox="0 0 28 28" aria-hidden="true">
      <defs>
        <linearGradient id="${fillId}" x1="15%" y1="8%" x2="85%" y2="92%">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.44"/>
          <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.15"/>
          <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.06"/>
        </linearGradient>
        <linearGradient id="${rimId}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.82"/>
          <stop offset="55%" stop-color="#FFFFFF" stop-opacity="0.36"/>
          <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.16"/>
        </linearGradient>
      </defs>
      <path d="M5.4 3.9 C4.4 3.4 3.4 4.3 3.8 5.4 L9.1 21.1 C9.6 22.5 11.5 22.6 12.2 21.3 L14.9 16.3 C15.2 15.7 15.7 15.2 16.3 14.9 L21.3 12.2 C22.6 11.5 22.5 9.6 21.1 9.1 Z"
            fill="url(#${fillId})" stroke="url(#${rimId})" stroke-width="1.25" stroke-linejoin="round" stroke-linecap="round"/>
      <path d="M6.8 6.6 L10.1 16.2" stroke="#FFFFFF" stroke-opacity="0.34" stroke-width="1.0" stroke-linecap="round"/>
    </svg>`;
  return node;
}

function triggerPhantomRipple(track) {
  if (!track || !track.node || track.portalState !== 'free' || watchParty.hideActivity) return;
  const r = document.createElement('span');
  r.className = 'phantom-ripple';
  track.node.appendChild(r);
  setTimeout(() => r.remove(), 1200);
}

function spawnYuugenWake(layer, px, py, vxPx, vyPx, speedPx) {
  if (!layer) return;
  const existing = layer.querySelectorAll('.phantom-wake');
  if (existing.length >= 6) return;
  const w = document.createElement('span');
  w.className = 'phantom-wake';
  const angDeg = Math.atan2(vyPx, vxPx) * (180 / Math.PI);
  const strength = Math.max(0.08, Math.min(0.20, 0.08 + (speedPx / 1200) * 0.12));
  const sz = Math.round(18 + Math.min(14, speedPx * 0.014));
  w.style.left = `${(px + 9).toFixed(1)}px`;
  w.style.top = `${(py + 10).toFixed(1)}px`;
  w.style.width = `${sz}px`;
  w.style.height = `${Math.round(sz * 0.78)}px`;
  w.style.setProperty('--wk-ang', `${angDeg.toFixed(1)}deg`);
  w.style.setProperty('--wk-op', strength.toFixed(3));
  layer.appendChild(w);
  setTimeout(() => w.remove(), 1420);
}

// Catmull-Rom cubic spline evaluation (C1 smooth curved trajectories between micro-batched waypoints)
function evalCatmullRom(p0, p1, p2, p3, u) {
  const u2 = u * u, u3 = u2 * u;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * u +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * u3
  );
}

function positionPhantomWordWhisper(whisper, tokEl) {
  if (!whisper) return false;
  if (!tokEl || !tokEl.isConnected) {
    whisper.style.visibility = 'hidden';
    return false;
  }
  const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
  const r = tokEl.getBoundingClientRect();
  // Only show whisper when the exact subtitle token is visibly on screen (never float aimlessly over the video!)
  if (r.width < 1 || r.bottom < 16 || r.top > vh - 16) {
    whisper.style.visibility = 'hidden';
    return false;
  }
  whisper.style.visibility = '';
  const ww = Math.min(310, whisper.offsetWidth || 190);
  const wh = whisper.offsetHeight || 28;
  const left = Math.max(12, Math.min(vw - ww - 12, r.left + r.width / 2 - ww / 2));
  const aboveY = r.top - wh - 7;
  const top = aboveY >= 12 ? aboveY : Math.min(vh - wh - 12, r.bottom + 7);
  whisper.style.left = `${left.toFixed(1)}px`;
  whisper.style.top = `${top.toFixed(1)}px`;
  return true;
}

function stepPhantomCursorRaf(now) {
  if (!watchParty.active) {
    watchParty.raf = 0;
    return;
  }
  watchParty.raf = requestAnimationFrame(stepPhantomCursorRaf);
  const { layer } = ensurePhantomPartyDom();
  if (!watchParty.peers.length || watchParty.hideActivity) {
    layer.style.display = 'none';
    return;
  }
  layer.style.display = '';
  const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
  const playTime = now - 160; // 160ms smooth jitter buffer
  const omega = 16.5;         // Critically damped 2D spring

  for (const [peerId, tr] of watchParty.tracks.entries()) {
    const dt = Math.min(0.05, Math.max(0.001, (now - (tr.lastRaf || now)) / 1000));
    tr.lastRaf = now;

    // Keep anchored peer word whisper glued smoothly to its exact subtitle token while scrolling
    if (tr.whisperNode && tr.whisperNode.isConnected) {
      if (isPeerOnMyView(tr.activeTab) && isPartyPlayerTab(curTab)) {
        positionPhantomWordWhisper(tr.whisperNode, tr.whisperAnchorTok);
      } else {
        tr.whisperNode.style.visibility = 'hidden';
      }
    }

    // Advance live pointer target (used when free or emerging out of a nav portal!)
    const q = tr.queue;
    if (q.length >= 2) {
      while (q.length > 2 && q[1].t <= playTime) {
        tr.prevPt = q.shift();
      }
      if (q.length >= 2) {
        const a = q[0], b = q[1];
        const span = Math.max(1, b.t - a.t);
        const u = Math.max(0, Math.min(1, (playTime - a.t) / span));
        const p0 = tr.prevPt || a;
        const p3 = q[2] || b;
        tr.tx = evalCatmullRom(p0.x, a.x, b.x, p3.x, u);
        tr.ty = evalCatmullRom(p0.y, a.y, b.y, p3.y, u);
      } else {
        tr.tx = q[0].x;
        tr.ty = q[0].y;
      }
    } else if (q.length === 1) {
      tr.tx = q[0].x;
      tr.ty = q[0].y;
    }

    const peerTab = tr.activeTab || 'subs';
    const onMyView = isPeerOnMyView(peerTab);

    // === NAV-ICON LIQUID GLASS PORTAL STATE MACHINE ===
    if (!onMyView) {
      // Peer is on another nav page -> glide mouse INTO that nav icon and become a Liquid Glass portal ball!
      if (tr.portalState === 'free' || tr.portalState === 'exiting') {
        tr.portalState = 'entering';
        tr.portalTab = peerTab;
        tr.portalStartAt = now;
        tr.portalFromX = tr.x;
        tr.portalFromY = tr.y;
        tr.sink = 0;
        clearTrackPortalOrb(tr, false);
      } else if (tr.portalState === 'docked' && tr.portalTab !== peerTab) {
        // Peer switched from one off-page nav tab to another (e.g. Cards -> Settings) -> arc cleanly across the nav rail!
        const oldCoords = getNavPortalCoords(tr.portalTab, peerId);
        clearTrackPortalOrb(tr, true, layer, oldCoords.cx, oldCoords.cy);
        tr.portalState = 'entering';
        tr.portalTab = peerTab;
        tr.portalStartAt = now;
        tr.portalFromX = oldCoords.cx / vw;
        tr.portalFromY = oldCoords.cy / vh;
        tr.x = tr.portalFromX;
        tr.y = tr.portalFromY;
      }

      const targetCoords = getNavPortalCoords(tr.portalTab || peerTab, peerId);
      if (tr.portalState === 'entering') {
        const p = Math.min(1, Math.max(0, (now - tr.portalStartAt) / 380));
        const ease = p < 0.5 ? (4 * p * p * p) : (1 - Math.pow(-2 * p + 2, 3) / 2);
        const startX = tr.portalFromX * vw;
        const startY = tr.portalFromY * vh;
        const curX = startX + (targetCoords.cx - startX) * ease;
        const curY = startY + (targetCoords.cy - startY) * ease;
        tr.x = curX / vw;
        tr.y = curY / vh;
        if (tr.node) {
          const sc = Math.max(0.20, 1.0 - ease * 0.78);
          const op = Math.max(0.08, 0.64 * (1 - ease * 0.82));
          const rot = ease * 26;
          const bl = ease * 1.4;
          tr.node.style.transform = `translate3d(${(curX - 5).toFixed(2)}px, ${(curY - 5).toFixed(2)}px, 0) rotate(${rot.toFixed(1)}deg) scale(${sc.toFixed(3)})`;
          tr.node.style.opacity = op.toFixed(3);
          tr.node.style.filter = bl > 0.1 ? `blur(${bl.toFixed(2)}px)` : '';
        }
        if (p >= 1) {
          tr.portalState = 'docked';
          if (tr.node) tr.node.style.opacity = '0';
          spawnPortalRipple(layer, targetCoords.cx, targetCoords.cy, 'in');
          const orb = document.createElement('span');
          orb.className = 'phantom-portal-orb';
          orb.style.left = `${targetCoords.orbX.toFixed(1)}px`;
          orb.style.top = `${targetCoords.orbY.toFixed(1)}px`;
          layer.appendChild(orb);
          tr.portalOrbNode = orb;
        }
      } else if (tr.portalState === 'docked') {
        if (tr.node) tr.node.style.opacity = '0';
        if (!tr.portalOrbNode || !tr.portalOrbNode.isConnected) {
          const orb = document.createElement('span');
          orb.className = 'phantom-portal-orb';
          layer.appendChild(orb);
          tr.portalOrbNode = orb;
        }
        tr.portalOrbNode.style.display = '';
        tr.portalOrbNode.style.left = `${targetCoords.orbX.toFixed(1)}px`;
        tr.portalOrbNode.style.top = `${targetCoords.orbY.toFixed(1)}px`;
      }
      continue;
    }

    // Peer IS on our current view! If they were in a nav portal, emerge smoothly OUT of that nav icon!
    if (tr.portalState === 'docked' || tr.portalState === 'entering') {
      const exitCoords = getNavPortalCoords(tr.portalTab || 'cards', peerId);
      clearTrackPortalOrb(tr, true, layer, exitCoords.cx, exitCoords.cy);
      tr.x = exitCoords.cx / vw;
      tr.y = exitCoords.cy / vh;
      if (Number.isFinite(tr.latestMx) && Number.isFinite(tr.latestMy)) {
        tr.tx = tr.latestMx;
        tr.ty = tr.latestMy;
      }
      tr.vx = 0;
      tr.vy = 0;
      tr.queue = [];
      tr.prevPt = null;
      tr.sink = 0;
      tr.lastMoveAt = now;
      tr.portalState = 'exiting';
      tr.portalStartAt = now;
    }

    // Critically-damped 2D spring step (zero overshoot, zero jitter!)
    const exp = Math.exp(-omega * dt);
    const dx = tr.x - tr.tx;
    const dy = tr.y - tr.ty;
    tr.x = tr.tx + (dx + (tr.vx + omega * dx) * dt) * exp;
    tr.vx = (tr.vx - omega * (tr.vx + omega * dx) * dt) * exp;
    tr.y = tr.ty + (dy + (tr.vy + omega * dy) * dt) * exp;
    tr.vy = (tr.vy - omega * (tr.vy + omega * dy) * dt) * exp;

    if (tr.node) {
      const px = Math.max(2, Math.min(vw - 26, tr.x * vw));
      const py = Math.max(2, Math.min(vh - 26, tr.y * vh));
      const vxPx = tr.vx * vw;
      const vyPx = tr.vy * vh;
      const speedPx = Math.hypot(vxPx, vyPx);

      let emergeK = 1;
      if (tr.portalState === 'exiting') {
        const ep = Math.min(1, Math.max(0, (now - tr.portalStartAt) / 340));
        emergeK = 1 - Math.pow(1 - ep, 3);
        if (ep >= 1) tr.portalState = 'free';
      }

      // 沈む (Shizumu): the longer AFK, the deeper it sinks — all the way to 0 over playback!
      const afkSec = Math.max(0, (now - tr.lastMoveAt) / 1000);
      const rawSink = Math.max(0, Math.min(1, (afkSec - 1.1) / 9.5));
      const targetSink = rawSink * rawSink * (3 - 2 * rawSink);
      const easeRate = targetSink < (tr.sink || 0) ? 7.5 : 1.9;
      tr.sink = (tr.sink || 0) + (targetSink - (tr.sink || 0)) * (1 - Math.exp(-easeRate * dt));
      const s = tr.sink;

      // Subtle hydro-slosh banking as it moves through water
      const targetTilt = Math.max(-6.5, Math.min(6.5, vxPx * 0.011));
      tr.tilt = (tr.tilt || 0) + (targetTilt - (tr.tilt || 0)) * (1 - Math.exp(-10 * dt));
      const sloshStretch = Math.min(0.055, speedPx * 0.00008);

      const sinkY = s * 16.0;
      const sc = (1.0 - s * 0.24) * (0.28 + 0.72 * emergeK);
      const op = s > 0.992 ? 0 : 0.58 * Math.max(0, 1 - s) * (0.18 + 0.82 * emergeK);
      const blurPx = s * 3.4 + (1 - emergeK) * 1.6;

      tr.node.style.transform = `translate3d(${px.toFixed(2)}px, ${(py + sinkY).toFixed(2)}px, 0) rotate(${tr.tilt.toFixed(2)}deg) scale(${(sc * (1 + sloshStretch)).toFixed(3)}, ${(sc * (1 - sloshStretch * 0.65)).toFixed(3)})`;
      tr.node.style.opacity = op.toFixed(3);
      tr.node.style.filter = blurPx > 0.08 ? `blur(${blurPx.toFixed(2)}px)` : '';

      // 幽玄 (Yūgen): faint non-distracting water-wake slosh when gliding across the surface
      if (speedPx > 46 && s < 0.55 && emergeK > 0.7) {
        const distSinceWake = Math.hypot(px - (tr.lastWakeX ?? px), py - (tr.lastWakeY ?? py));
        if ((now - (tr.lastWakeAt || 0)) >= 115 && distSinceWake >= 24) {
          tr.lastWakeAt = now;
          tr.lastWakeX = px;
          tr.lastWakeY = py;
          spawnYuugenWake(layer, px, py, vxPx, vyPx, speedPx);
        }
      }
    }
  }
}

function findPeerSubtitleTarget(feed, word, cueIdx) {
  if (!feed) return { row: null, tok: null };
  let row = null;
  const stageDock = feed.id === 'yt-feed' ? $('#yt-stage-sub') : (feed.id === 'sub-feed' ? $('#local-stage-sub') : null);
  if (stageDock && stageDock.offsetParent !== null) {
    if (typeof cueIdx === 'number' && cueIdx >= 0) {
      row = stageDock.querySelector(`.sub-row[data-sub-idx="${cueIdx}"]`);
    } else {
      row = stageDock.querySelector('.sub-row');
    }
  }
  if (!row && typeof cueIdx === 'number' && cueIdx >= 0) {
    row = feed.querySelector(`.sub-row[data-sub-idx="${cueIdx}"]`);
  }
  if (!row) {
    row = (stageDock && stageDock.offsetParent !== null ? stageDock.querySelector('.sub-row') : null) || feed.querySelector('.sub-row.cur');
  }
  let tok = null;
  if (row && word) {
    try {
      tok = row.querySelector(`.tok[data-word="${CSS.escape(word)}"]`);
    } catch {}
  }
  return { row, tok };
}

async function updatePhantomWordWhisper(tr, word, tokEl, peerName = '') {
  const { layer } = ensurePhantomPartyDom();
  if (!word || !tokEl) {
    tr.whisperAnchorTok = null;
    if (tr.whisperNode) {
      const old = tr.whisperNode;
      tr.whisperNode = null;
      old.classList.remove('show');
      old.classList.add('fading');
      setTimeout(() => old.remove(), 300);
    }
    return;
  }
  tr.whisperAnchorTok = tokEl;
  if (!tr.whisperNode || !tr.whisperNode.isConnected) {
    const g = document.createElement('div');
    g.className = 'phantom-word-whisper';
    layer.appendChild(g);
    tr.whisperNode = g;
  }
  const g = tr.whisperNode;
  g.dataset.word = word;
  const whoHtml = (watchParty.peers.length > 1 && peerName)
    ? `<span class="phantom-wh-who">${esc(peerName)}</span>`
    : '';

  const paintWhisper = (entries) => {
    if (tr.whisperNode !== g || g.dataset.word !== word) return;
    const top = Array.isArray(entries) && entries.length ? entries[0] : null;
    const head = (top && top.reading && top.reading !== top.word) ? top.reading : (top?.word || word);
    const defs = top?.senses?.[0]?.defs?.slice(0, 2).join('; ') || '';
    const jlpt = (top?.jlpt && top.jlpt.length) ? `<span class="phantom-wh-jlpt">${esc(top.jlpt[0])}</span>` : '';
    g.innerHTML = `
      <span class="phantom-wh-orb" aria-hidden="true"></span>
      ${whoHtml}
      <span class="phantom-wh-rd">${esc(head)}</span>
      ${defs ? `<span class="phantom-wh-sep">·</span><span class="phantom-wh-def">${esc(defs)}</span>` : ''}
      ${jlpt}`;
    positionPhantomWordWhisper(g, tr.whisperAnchorTok);
    requestAnimationFrame(() => { if (tr.whisperNode === g) g.classList.add('show'); });
  };

  let entries = phantomDictCache.get(word);
  if (entries) {
    paintWhisper(entries);
    return;
  }
  // Quick minimalist placeholder before API reply arrives
  g.innerHTML = `<span class="phantom-wh-orb" aria-hidden="true"></span>${whoHtml}<span class="phantom-wh-rd">${esc(word)}</span>`;
  positionPhantomWordWhisper(g, tokEl);
  requestAnimationFrame(() => { if (tr.whisperNode === g) g.classList.add('show'); });

  try {
    const res = await api(`/api/dict?q=${encodeURIComponent(word)}&lemma=${encodeURIComponent(word)}`);
    entries = Array.isArray(res.entries) ? res.entries : [];
    if (entries.length) phantomDictCache.set(word, entries);
  } catch {
    entries = [];
  }
  paintWhisper(entries);
}

function clearAllPeerSubtitleHighlights() {
  document.querySelectorAll('.sub-row.phantom-row').forEach(el => el.classList.remove('phantom-row'));
  document.querySelectorAll('.tok.phantom-hover').forEach(el => el.classList.remove('phantom-hover'));
  document.querySelectorAll('.tok.phantom-hl').forEach(el => el.classList.remove('phantom-hl'));
  watchParty.lastSubActivityKey = '';
}

function syncPeerSubtitleActivity(peers, force = false) {
  if (watchParty.hideActivity) {
    clearAllPeerSubtitleHighlights();
    for (const [, tr] of watchParty.tracks.entries()) {
      if (tr.lastLookupKey || tr.whisperNode) {
        tr.lastLookupKey = '';
        updatePhantomWordWhisper(tr, '', null);
      }
    }
    return;
  }
  const feed = curTab === 'yt-play' ? $('#yt-feed') : (curTab === 'subs' ? $('#sub-feed') : null);
  const sig = `${curTab}|` + peers.map(p => `${p.account_id}:${p.active_tab || ''}:${p.lookup_cue ?? -1}:${p.lookup_word || ''}:${p.hover_cue ?? -1}:${p.hover_word || ''}`).join(';');
  if (!force && sig === watchParty.lastSubActivityKey) return;
  watchParty.lastSubActivityKey = sig;

  document.querySelectorAll('.sub-row.phantom-row').forEach(el => el.classList.remove('phantom-row'));
  document.querySelectorAll('.tok.phantom-hover').forEach(el => el.classList.remove('phantom-hover'));
  document.querySelectorAll('.tok.phantom-hl').forEach(el => el.classList.remove('phantom-hl'));

  for (const p of peers) {
    const tr = watchParty.tracks.get(p.account_id);
    if (!tr) continue;
    const peerInPlayer = feed && isPeerOnMyView(p.active_tab || 'subs');
    if (!peerInPlayer) {
      if (tr.lastLookupKey) {
        tr.lastLookupKey = '';
        updatePhantomWordWhisper(tr, '', null);
      }
      continue;
    }

    const lkWord = (p.lookup_word || '').trim();
    const lkCue = typeof p.lookup_cue === 'number' ? p.lookup_cue : -1;
    const hvWord = (p.hover_word || '').trim();
    const hvCue = typeof p.hover_cue === 'number' ? p.hover_cue : -1;

    // Layer 1 + 2a: Soft hover whisper on exact cue row + exact token
    if (hvWord) {
      const hv = findPeerSubtitleTarget(feed, hvWord, hvCue);
      if (hv.row) hv.row.classList.add('phantom-row');
      if (hv.tok && !(lkWord && hvWord === lkWord && hvCue === lkCue)) {
        hv.tok.classList.add('phantom-hover');
      }
    }

    // Layer 1 + 2b + 3: Active lookup glass ring + single-line mist whisper above exact token
    if (lkWord) {
      const lk = findPeerSubtitleTarget(feed, lkWord, lkCue);
      if (lk.row) lk.row.classList.add('phantom-row');
      if (lk.tok) lk.tok.classList.add('phantom-hl');
      const lkKey = `${lkCue}:${lkWord}`;
      if (lkKey !== tr.lastLookupKey || force) {
        if (lkKey !== tr.lastLookupKey) triggerPhantomRipple(tr);
        tr.lastLookupKey = lkKey;
        updatePhantomWordWhisper(tr, lkWord, lk.tok, p.display_name || '');
      }
    } else if (tr.lastLookupKey) {
      tr.lastLookupKey = '';
      updatePhantomWordWhisper(tr, '', null);
    }
  }
}

function spawnPhantomCardBloom(tr, word, peerName = '') {
  if (watchParty.hideActivity) return;
  const { layer } = ensurePhantomPartyDom();
  const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
  let x = vw - 126, y = 86;
  if (tr && tr.portalState === 'docked') {
    const c = getNavPortalCoords(tr.portalTab || 'cards');
    x = Math.min(vw - 110, Math.max(108, c.cx + 96));
    y = Math.min(vh - 80, Math.max(64, c.cy));
  } else if (tr && tr.whisperAnchorTok && tr.whisperAnchorTok.isConnected) {
    const r = tr.whisperAnchorTok.getBoundingClientRect();
    if (r.width > 0 && r.bottom > 0 && r.top < vh) {
      x = Math.max(96, Math.min(vw - 96, r.left + r.width / 2));
      y = Math.max(64, Math.min(vh - 86, r.top - 12));
    }
  } else if (tr && tr.sink < 0.8) {
    x = Math.max(96, Math.min(vw - 96, tr.x * vw));
    y = Math.max(76, Math.min(vh - 96, tr.y * vh - 12));
  }
  const el = document.createElement('div');
  el.className = 'phantom-card-bloom';
  el.style.left = `${x.toFixed(1)}px`;
  el.style.top = `${y.toFixed(1)}px`;
  const subLbl = (watchParty.peers.length > 1 && peerName) ? `${peerName} · Card Mined` : 'Card Mined';
  el.innerHTML = `
    <span class="phantom-card-ic" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="14" height="16" rx="2.5"/><path d="M7 4V3a1.5 1.5 0 0 1 1.5-1.5h11A1.5 1.5 0 0 1 21 3v13a1.5 1.5 0 0 1-1.5 1.5H17"/></svg>
    </span>
    <span class="phantom-card-meta">
      <span class="phantom-card-word">${esc(word || 'Card')}</span>
      <span class="phantom-card-sub">${esc(subLbl)}</span>
    </span>`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2850);
}

function renderNavPartyNode() {
  const node = $('#nav-party-node');
  if (!node) return;
  if (!watchParty.active) {
    node.hidden = true;
    node.innerHTML = '';
    node.classList.remove('multi-3', 'multi-4');
    watchParty.lastNavSig = '';
    const pop = $('#party-orbit-pop');
    if (pop) { pop.hidden = true; hideUnifiedOrbitTether(pop); }
    return;
  }
  const meAcct = (state.accounts || []).find(a => a.id === (state.active_account?.id || activeClientAccountId)) || state.active_account || {};
  const peers = watchParty.peers.length
    ? watchParty.peers
    : [(state.accounts || []).find(a => a.id === (watchParty.hostId || watchParty.partnerId) && a.id !== meAcct.id)].filter(Boolean);
  const totalCount = peers.length + 1;
  const sig = `${meAcct.avatar_url || ''}|${totalCount}|${peers.map(p => `${p.account_id || p.id}:${p.avatar_url || ''}`).join(',')}`;
  node.hidden = false;
  node.classList.toggle('multi-3', peers.length >= 2 && peers.length <= 3);
  node.classList.toggle('multi-4', peers.length >= 4);
  const allNames = ['You', ...peers.map(p => p.display_name || p.username || 'Friend')].join(', ');
  node.title = `Watch Party (${totalCount}) · ${allNames}`;
  if (sig === watchParty.lastNavSig && node.children.length) {
    const dot = node.querySelector('.nav-party-sync-dot');
    if (dot) {
      dot.classList.toggle('local-paused', !!watchParty.localPaused);
      dot.classList.toggle('syncing', !watchParty.localPaused && !watchParty.syncLocked);
      dot.title = watchParty.localPaused
        ? 'Locally paused · Press Play to rejoin live'
        : (watchParty.syncLocked ? 'Playback synced' : 'Syncing playback…');
    }
    return;
  }
  watchParty.lastNavSig = sig;

  const meFace = meAcct.avatar_url
    ? `<img src="${esc(meAcct.avatar_url)}" alt="">`
    : esc(((meAcct.display_name || meAcct.username || 'Y')[0] || 'Y').toUpperCase());
  const visibleOrbs = peers.slice(0, 6);
  const overflowCount = Math.max(0, peers.length - visibleOrbs.length);
  const orbSlots = overflowCount > 0
    ? [...visibleOrbs.slice(0, 5), { __overflow: overflowCount }]
    : visibleOrbs;
  const orbsHtml = orbSlots.map((p, idx) => {
    const deg = Math.round((idx / Math.max(1, orbSlots.length)) * 360);
    if (p.__overflow) {
      return `<div class="nav-party-arm" style="--orb-deg:${deg}deg"><span class="nav-party-orb" style="background:rgba(20,24,42,.92)">+${p.__overflow}</span></div>`;
    }
    const col = p.avatar_color || '#6366F1';
    const face = p.avatar_url
      ? `<img src="${esc(p.avatar_url)}" alt="">`
      : esc(((p.display_name || p.username || '?')[0] || '?').toUpperCase());
    return `<div class="nav-party-arm" style="--orb-deg:${deg}deg"><span class="nav-party-orb" style="background:${esc(col)}">${face}</span></div>`;
  }).join('');

  const dotCls = watchParty.localPaused ? ' local-paused' : (watchParty.syncLocked ? '' : ' syncing');
  const dotTitle = watchParty.localPaused
    ? 'Locally paused · Press Play to rejoin live'
    : (watchParty.syncLocked ? 'Playback synced' : 'Syncing playback…');
  const cntHtml = totalCount >= 3 ? `<span class="nav-party-cnt">${totalCount}</span>` : '';
  node.innerHTML = `
    <span class="nav-party-ring"></span>
    <span class="nav-party-core">${meFace}</span>
    <span class="nav-party-rotor">${orbsHtml}</span>
    ${cntHtml}
    <span class="nav-party-sync-dot${dotCls}" title="${dotTitle}"></span>`;
}

function partyTabLabel(tab) {
  if (!tab || tab === 'subs' || tab === 'yt-play') return 'Watching together';
  if (tab === 'cards') return 'In Card Studio';
  if (tab === 'compare') return 'In Friends Hub';
  if (tab === 'settings') return 'In Settings';
  if (tab === 'profile') return 'In Word Playground';
  if (tab === 'anime' || tab === 'yt') return 'Browsing library';
  return 'In Sango';
}

function renderPartyOrbitPopInner(pop, anchorEl) {
  const meId = state.active_account?.id || activeClientAccountId;
  const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account || { id: meId, display_name: 'You' };
  const peers = watchParty.peers.length
    ? watchParty.peers
    : [(state.accounts || []).find(a => a.id === (watchParty.hostId || watchParty.partnerId) && a.id !== meId)].filter(Boolean);
  const primary = peers[0] || { display_name: 'Friend' };
  const totalCount = peers.length + 1;
  const clk = watchParty.lastSync;
  const liveClockSecs = clk
    ? (clk.expected_time + (clk.paused ? 0 : (performance.now() - clk.receivedAt) / 1000))
    : Number(primary.time_secs || 0);
  const syncLabel = watchParty.isHost
    ? `Host · ${fmtClock(Number(audio?.currentTime || ytAdapter?.getTime?.() || liveClockSecs))}`
    : (watchParty.localPaused
      ? `Rejoin Live ${fmtClock(liveClockSecs)}`
      : `${watchParty.syncLocked ? 'Following' : 'Follow'} ${fmtClock(liveClockSecs)}`);
  const actions = [
    {
      act: 'sync',
      label: syncLabel,
      extra: `data-party-sync="${liveClockSecs.toFixed(1)}"`,
      svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`,
    },
    {
      act: 'dm',
      label: peers.length > 1 ? `Friends (${peers.length})` : `DM ${primary.display_name || 'Friend'}`,
      extra: '',
      svg: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
    },
    {
      act: 'toggle-activity',
      label: watchParty.hideActivity ? 'Show Activity' : 'Hide Activity',
      extra: '',
      svg: watchParty.hideActivity
        ? `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`
        : `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
    },
    {
      act: 'leave',
      label: 'Leave Party',
      danger: true,
      extra: '',
      svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    },
  ];
  const radius = 58;
  const orbsHtml = actions.map((a, idx) => {
    const deg = Math.round((idx / actions.length) * 360) - 45;
    return `
      <div class="dm-orb-arm" style="--orb-deg:${deg}deg;--orb-r:${radius}px">
        <button type="button" class="dm-orb-btn" data-party-act="${a.act}" ${a.extra} aria-label="${esc(a.label)}">
          <span class="party-act-ic${a.danger ? ' danger' : ''}">${a.svg}</span>
          <span class="dm-orb-lbl">${esc(a.label)}</span>
        </button>
      </div>`;
  }).join('');
  const centerFace = totalCount >= 3
    ? `<span style="font-family:var(--font-display);font-size:15px;font-weight:800;letter-spacing:-.02em;color:#fff">${totalCount}</span>`
    : (primary.avatar_url
      ? `<img src="${esc(primary.avatar_url)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`
      : esc(((primary.display_name || '?')[0] || '?').toUpperCase()));

  const hostId = watchParty.hostId || (watchParty.isHost ? meId : watchParty.partnerId);
  const rosterMembers = [
    {
      id: meId,
      name: `${meAcct.display_name || meAcct.username || 'You'} (You)`,
      avatar_url: meAcct.avatar_url || '',
      avatar_color: meAcct.avatar_color || '#6366F1',
      isHost: watchParty.isHost || hostId === meId,
      sub: watchParty.isHost ? 'Driving room playback' : (watchParty.localPaused ? 'Paused locally' : (watchParty.syncLocked ? 'Synced live' : 'Syncing…')),
      isMe: true,
    },
    ...peers.map(p => {
      const pid = p.account_id || p.id;
      const isH = pid === hostId;
      let sub = partyTabLabel(p.active_tab);
      if (p.lookup_word) sub = `Looking up 「${p.lookup_word}」`;
      else if (p.paused && isPartyPlayerTab(p.active_tab || 'subs')) sub = isH ? 'Host paused' : 'Paused locally';
      else if (isH) sub = 'Driving room playback';
      return {
        id: pid,
        name: p.display_name || p.username || 'Friend',
        avatar_url: p.avatar_url || '',
        avatar_color: p.avatar_color || '#6366F1',
        isHost: isH,
        sub,
        isMe: false,
      };
    }),
  ];
  rosterMembers.sort((a, b) => Number(b.isHost) - Number(a.isHost));
  const r = anchorEl.getBoundingClientRect();
  const size = radius * 2 + 68;
  const isBottomDock = r.top > window.innerHeight - 130;
  const placeRosterAbove = isBottomDock || (r.top + size / 2 + 190 > window.innerHeight);
  const rosterRowsHtml = rosterMembers.map(m => {
    const face = m.avatar_url
      ? `<img src="${esc(m.avatar_url)}" alt="">`
      : esc(((m.name || '?')[0] || '?').toUpperCase());
    const dmAttr = m.isMe ? '' : ` data-party-dm="${esc(m.id)}" title="Open DM with ${esc(m.name)}"`;
    return `
      <div class="party-roster-row"${dmAttr}>
        <span class="party-roster-av" style="background:${esc(m.avatar_color)}">${face}</span>
        <div class="party-roster-info">
          <span class="party-roster-name"><span>${esc(m.name)}</span>${m.isHost ? '<span class="party-host-tag">Host</span>' : ''}</span>
          <span class="party-roster-sub">${esc(m.sub)}</span>
        </div>
      </div>`;
  }).join('');

  pop.innerHTML = `
    <div class="dm-orbit-stage">
      <div class="dm-orbit-ring" style="width:${radius * 2}px;height:${radius * 2}px"></div>
      <div class="dm-orbit-rotor">${orbsHtml}</div>
      <button type="button" class="dm-orb-center" data-party-act="close" style="padding:0;overflow:hidden" aria-label="Close Party Menu">${centerFace}</button>
      <div class="party-roster-card${placeRosterAbove ? ' above' : ''}">
        <div class="party-roster-hd"><span>Watch Party</span><span>${totalCount} watching</span></div>
        ${rosterRowsHtml}
      </div>
    </div>`;
  pop._anchor = anchorEl;
  const preferredAngles = isBottomDock ? [270, 225, 315, 180, 0] : [0, 315, 45, 270, 90];
  placeUnifiedOrbit(pop, anchorEl, radius, { preferredAngles });
}

function openPartyOrbitMenu(anchorEl) {
  const { pop } = ensurePhantomPartyDom();
  if (!pop || !anchorEl || !watchParty.active) return;
  if (!pop.hidden) {
    pop.hidden = true;
    hideUnifiedOrbitTether(pop);
    return;
  }
  closeDmSharePop(false);
  renderPartyOrbitPopInner(pop, anchorEl);
  pop.hidden = false;
}

if ($('#nav-party-node')) {
  $('#nav-party-node').addEventListener('click', e => {
    e.stopPropagation();
    openPartyOrbitMenu($('#nav-party-node'));
  });
}

function partyNotifyAction(text) {
  if (!watchParty.active || !text) return;
  watchParty.actionText = String(text).slice(0, 80);
  watchParty.actionSeq = Date.now();
}

function getMyPartyPlaybackSnapshot() {
  if (activeMediaSource === 'local' && currentTrack) {
    return {
      source_kind: 'anime',
      source_id: currentTrack.anime.id,
      episode_id: currentTrack.ep.id,
      title: `${currentTrack.anime.title} · EP ${pad(currentTrack.ep.number)}`,
      time_secs: Number(audio?.currentTime || 0),
      paused: !!audio?.paused,
    };
  }
  if (activeMediaSource === 'yt' && ytCurrentVideo) {
    return {
      source_kind: 'youtube',
      source_id: ytCurrentVideo.id,
      episode_id: '',
      title: ytCurrentVideo.title || 'ImmersionTube',
      time_secs: Number(ytAdapter?.getTime?.() || 0),
      paused: !ytAdapter?.isPlaying?.(),
    };
  }
  return { source_kind: '', source_id: '', episode_id: '', title: '', time_secs: 0, paused: true };
}

function pushPartySyncCmd(kind, overrideSnap = null) {
  // ONLY the host drives playback — guests are strictly passive and can NEVER drag the host!
  if (!watchParty.active || !watchParty.isHost) return;
  if (kind !== 'seed' && performance.now() < watchParty.applyingSyncUntil) return;
  const snap = overrideSnap || getMyPartyPlaybackSnapshot();
  if (!snap.source_id) return;
  watchParty.pendingSyncCmd = { kind, ...snap };
  if (!watchParty.busy) pulseWatchParty();
}

function applyPartySyncClock(sync, rttMs = 0) {
  if (!sync || !sync.source_id) return;
  const now = performance.now();
  const meId = state.active_account?.id || activeClientAccountId;
  watchParty.lastSync = { ...sync, receivedAt: now };

  // Host NEVER gets dragged around by anyone — host is strictly the source of truth!
  if (watchParty.isHost || (sync.host_id && sync.host_id === meId)) {
    watchParty.syncLocked = true;
    return;
  }

  const targetTime = Math.max(0, Number(sync.expected_time || 0) + (sync.paused ? 0 : Math.min(0.6, rttMs / 2000)));

  // 1. Ensure guest has the same episode/video loaded (NEVER yank guest out of Card Creator if they're editing!)
  const snap = getMyPartyPlaybackSnapshot();
  const sameMedia = snap.source_kind === sync.source_kind
    && snap.source_id === sync.source_id
    && (sync.source_kind !== 'anime' || snap.episode_id === sync.episode_id);

  if (!sameMedia) {
    watchParty.syncLocked = false;
    const swKey = `${sync.rev}:${sync.source_kind}:${sync.source_id}:${sync.episode_id}`;
    if (watchParty.lastAutoSwitchKey !== swKey && sync.by_id !== meId) {
      watchParty.lastAutoSwitchKey = swKey;
      watchParty.localPaused = false;
      watchParty.applyingSyncUntil = now + 2600;
      const shouldFocusPlayer = isPartyPlayerTab(curTab);
      if (sync.source_kind === 'anime' && sync.source_id) {
        playAnime(sync.source_id, sync.episode_id || null);
        if (shouldFocusPlayer) setTab('subs');
      } else if (sync.source_kind === 'youtube' && sync.source_id) {
        openYtVideo({ id: sync.source_id, title: sync.title || 'ImmersionTube', has_subs: false });
      }
    }
    return;
  }

  const isNewRev = sync.rev > watchParty.lastAppliedRev;
  if (isNewRev) watchParty.lastAppliedRev = sync.rev;
  const fromPartner = sync.by_id && sync.by_id !== meId;

  // 2. Passive guest local pause: NEVER force-unpause or yank them until they press Play themselves!
  if (watchParty.localPaused) {
    watchParty.syncLocked = false;
    if (sync.source_kind === 'anime' && audio && !audio.paused && sync.paused) {
      watchParty.applyingSyncUntil = now + 700;
      audio.pause();
    }
    return;
  }

  // 3. Apply authoritative host play/pause + smooth zero-drift lock
  if (sync.source_kind === 'anime' && audio) {
    if (audio.readyState < 1) { watchParty.syncLocked = false; return; }
    const myTime = Number(audio.currentTime || 0);
    const drift = myTime - targetTime;
    const wantPaused = !!sync.paused;

    if ((isNewRev && fromPartner) || (wantPaused !== !!audio.paused && now >= watchParty.applyingSyncUntil)) {
      watchParty.applyingSyncUntil = now + 950;
      if (wantPaused && !audio.paused) {
        audio.pause();
      } else if (!wantPaused && audio.paused) {
        applySavedVolumeToMedia(audio); // Party mode NEVER overrides user's cached local volume/mute!
        audio.play().catch(() => {});
      }
    }

    const hardThresh = wantPaused ? 0.45 : 1.35;
    if ((isNewRev && fromPartner && Math.abs(drift) > 0.35) || Math.abs(drift) > hardThresh) {
      watchParty.applyingSyncUntil = now + 950;
      audio.playbackRate = 1.0;
      audio.currentTime = targetTime;
      if (typeof syncSubtitleToAudio === 'function') syncSubtitleToAudio(true);
      watchParty.syncLocked = Math.abs(drift) < 2.2;
    } else if (!wantPaused && Math.abs(drift) > 0.35) {
      audio.playbackRate = drift > 0 ? 0.96 : 1.04;
      watchParty.syncLocked = true;
    } else {
      if (audio.playbackRate !== 1.0) audio.playbackRate = 1.0;
      watchParty.syncLocked = true;
    }
  } else if (sync.source_kind === 'youtube' && ytAdapter) {
    const myTime = Number(ytAdapter.getTime?.() || 0);
    const myPlaying = !!ytAdapter.isPlaying?.();
    const drift = myTime - targetTime;
    const wantPaused = !!sync.paused;

    if ((isNewRev && fromPartner) || (wantPaused === myPlaying && now >= watchParty.applyingSyncUntil)) {
      watchParty.applyingSyncUntil = now + 1100;
      if (wantPaused && myPlaying) ytAdapter.pause();
      else if (!wantPaused && !myPlaying) {
        try {
          if (ytPlayer?.setVolume) ytPlayer.setVolume(Math.round(getSavedVolume() * 100));
          if (getSavedMuted()) ytPlayer?.mute?.();
          else ytPlayer?.unMute?.();
        } catch {}
        ytAdapter.play();
      }
    }
    if ((isNewRev && fromPartner && Math.abs(drift) > 0.5) || Math.abs(drift) > 1.6) {
      watchParty.applyingSyncUntil = now + 1100;
      ytAdapter.seek(targetTime);
      watchParty.syncLocked = Math.abs(drift) < 2.5;
    } else {
      watchParty.syncLocked = true;
    }
  }
}

function syncPhantomPeersState(peers) {
  const { layer } = ensurePhantomPartyDom();
  const activeIds = new Set(peers.map(p => p.account_id));
  const now = performance.now();

  for (const [id, tr] of watchParty.tracks.entries()) {
    if (!activeIds.has(id)) {
      if (tr.node) tr.node.remove();
      if (tr.portalOrbNode) tr.portalOrbNode.remove();
      if (tr.whisperNode) tr.whisperNode.remove();
      watchParty.tracks.delete(id);
    }
  }

  for (const p of peers) {
    const peerTab = p.active_tab || 'subs';
    let tr = watchParty.tracks.get(p.account_id);
    if (!tr) {
      const node = createRoundedGlassCursorNode(p.account_id);
      layer.appendChild(node);
      const startOffPage = !isPeerOnMyView(peerTab);
      tr = {
        queue: [],
        lastPathSeq: 0,
        prevPt: null,
        x: p.mx || 0.5,
        y: p.my || 0.5,
        vx: 0,
        vy: 0,
        tx: p.mx || 0.5,
        ty: p.my || 0.5,
        sink: 0.75,
        tilt: 0,
        lastMoveAt: now,
        lastRaf: now,
        lastWakeAt: 0,
        lastWakeX: null,
        lastWakeY: null,
        activeTab: peerTab,
        portalState: startOffPage ? 'docked' : 'free',
        portalTab: startOffPage ? peerTab : '',
        portalStartAt: now,
        portalFromX: p.mx || 0.5,
        portalFromY: p.my || 0.5,
        portalOrbNode: null,
        lastLookupKey: '',
        lastPaused: false,
        latestMx: Number(p.mx ?? 0.5),
        latestMy: Number(p.my ?? 0.5),
        node,
        whisperNode: null,
        whisperAnchorTok: null,
      };
      watchParty.tracks.set(p.account_id, tr);
    } else {
      if (!tr.node || !tr.node.isConnected) {
        tr.node = createRoundedGlassCursorNode(p.account_id);
        layer.appendChild(tr.node);
      }
      tr.activeTab = peerTab;
      if (Number.isFinite(Number(p.mx))) tr.latestMx = Number(p.mx);
      if (Number.isFinite(Number(p.my))) tr.latestMy = Number(p.my);
    }

    // Enqueue fresh micro-batched path points (strictly deduplicated by path_seq!)
    if (p.path_seq && p.path_seq !== tr.lastPathSeq && Array.isArray(p.path) && p.path.length) {
      tr.lastPathSeq = p.path_seq;
      const firstPt = p.path[0];
      const jumpDist = Math.hypot(Number(firstPt[0]) - tr.x, Number(firstPt[1]) - tr.y);
      if (tr.portalState === 'free' && ((tr.sink || 0) >= 0.84 || (jumpDist > 0.28 && p.path.length <= 2))) {
        tr.queue = [];
        tr.prevPt = null;
        tr.x = tr.tx = Number(firstPt[0]);
        tr.y = tr.ty = Number(firstPt[1]);
        tr.vx = 0;
        tr.vy = 0;
        tr.sink = Math.max(tr.sink || 0, 0.88);
      }
      const totalDt = p.path.reduce((s, pt) => s + Math.max(12, Math.min(220, Number(pt[2]) || 25)), 0);
      let tCursor = Math.max(now - totalDt, tr.queue.length ? tr.queue[tr.queue.length - 1].t : now - totalDt);
      for (const pt of p.path) {
        tCursor += Math.max(12, Math.min(220, Number(pt[2]) || 25));
        tr.queue.push({ x: Number(pt[0]), y: Number(pt[1]), t: tCursor });
      }
      if (tr.queue.length > 48) tr.queue.splice(0, tr.queue.length - 48);
      tr.lastMoveAt = now;
    }

    if (p.paused && !tr.lastPaused) {
      triggerPhantomRipple(tr);
    }
    tr.lastPaused = !!p.paused;
  }

  syncPeerSubtitleActivity(peers, false);
  renderNavPartyNode();
  if (watchParty.active && !watchParty.raf) {
    watchParty.raf = requestAnimationFrame(stepPhantomCursorRaf);
  }
}

async function pulseWatchParty() {
  if (!watchParty.active || watchParty.busy) return;
  watchParty.busy = true;
  const batch = watchParty.outPath.length ? watchParty.outPath.splice(0, watchParty.outPath.length) : [];
  if (batch.length) watchParty.pathSeq++;

  const snap = getMyPartyPlaybackSnapshot();
  const now = performance.now();

  // Detect YouTube play/pause/seek changes locally
  if (snap.source_kind === 'youtube' && now >= watchParty.applyingSyncUntil) {
    const isPlaying = !snap.paused;
    if (watchParty.isHost) {
      if (!watchParty.pendingSyncCmd && watchParty.lastYtPlaying !== null && watchParty.lastYtPlaying !== isPlaying) {
        watchParty.pendingSyncCmd = { kind: isPlaying ? 'play' : 'pause', ...snap };
      } else if (!watchParty.pendingSyncCmd && watchParty.lastYtPlaying !== null && Math.abs(snap.time_secs - watchParty.lastYtTime) > 2.8) {
        watchParty.pendingSyncCmd = { kind: 'seek', ...snap };
      }
    } else if (watchParty.lastYtPlaying !== null && watchParty.lastYtPlaying !== isPlaying) {
      // Passive YouTube guest paused or resumed locally!
      if (!isPlaying && !(watchParty.lastSync && watchParty.lastSync.paused)) {
        watchParty.localPaused = true;
        watchParty.syncLocked = false;
      } else if (isPlaying && watchParty.localPaused) {
        syncGuestToHostNow(true);
      }
    }
    watchParty.lastYtPlaying = isPlaying;
    watchParty.lastYtTime = snap.time_secs;
  }

  // Passively read exact lookup + hover token & cue index (zero extra requests, zero playback disruption!)
  const inSubPlayer = isPartyPlayerTab(curTab);
  const lkTok = (inSubPlayer && popOpen && popWord && popAnchorEl && popAnchorEl.isConnected) ? popAnchorEl : null;
  const lkRow = lkTok ? lkTok.closest('.sub-row[data-sub-idx]') : null;
  const lookupWord = (inSubPlayer && popOpen && popWord) ? popWord : '';
  const lookupCue = lkRow ? Number(lkRow.dataset.subIdx) : -1;

  const hvTok = (inSubPlayer && hoveredTokEl && hoveredTokEl.isConnected) ? hoveredTokEl : null;
  const hvRow = hvTok ? hvTok.closest('.sub-row[data-sub-idx]') : null;
  const hoverWord = (hvTok && hvRow) ? (hvTok.dataset.word || '') : '';
  const hoverCue = hvRow ? Number(hvRow.dataset.subIdx) : -1;

  const syncCmd = watchParty.pendingSyncCmd;
  watchParty.pendingSyncCmd = null;
  const t0 = performance.now();
  try {
    const targetHost = watchParty.hostId || watchParty.partnerId;
    const res = await api('/api/party/pulse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host_id: targetHost,
        partner_id: targetHost,
        ...snap,
        active_tab: curTab || 'subs',
        mx: watchParty.mx,
        my: watchParty.my,
        path: batch,
        path_seq: watchParty.pathSeq,
        lookup_word: lookupWord,
        lookup_cue: Number.isFinite(lookupCue) ? lookupCue : -1,
        hover_word: hoverWord,
        hover_cue: Number.isFinite(hoverCue) ? hoverCue : -1,
        action_text: watchParty.actionText,
        action_seq: watchParty.actionSeq,
        ...(syncCmd ? { sync_cmd: syncCmd } : {}),
      }),
    });
    const rttMs = Math.max(0, performance.now() - t0);

    // ONLY terminate Watch Party on explicit server leave signal (NEVER drop on transient empty poll or tab switch!)
    if (res.party_ended === true) {
      await leaveWatchParty(true);
      toast(res.ended_by ? `${res.ended_by} left the Watch Party` : 'Watch Party ended');
      return;
    }

    const meId = state.active_account?.id || activeClientAccountId;
    if (res.room_host_id) {
      watchParty.hostId = res.room_host_id;
      watchParty.partnerId = res.room_host_id;
      // Seamless host migration: if former host left a 3+ person room and server promoted us!
      if (!watchParty.isHost && res.room_host_id === meId) {
        watchParty.isHost = true;
        watchParty.localPaused = false;
        watchParty.syncLocked = true;
        toast('You are now hosting the Watch Party');
        if (snap.source_id) watchParty.pendingSyncCmd = { kind: 'seed', ...snap };
      }
    }

    const peers = Array.isArray(res.peers) ? res.peers : [];
    const activeIds = new Set(peers.map(p => p.account_id));
    if (peers.length > 0) watchParty.hadPeers = true;

    // Announce individual guest departures cleanly in 3+ person rooms!
    if (watchParty.hadPeers) {
      for (const oldId of [...watchParty.knownPeers]) {
        if (!activeIds.has(oldId)) {
          watchParty.knownPeers.delete(oldId);
          const oldName = watchParty.peerNames.get(oldId);
          watchParty.peerNames.delete(oldId);
          if (oldName) toast(`${oldName} left the Watch Party`);
        }
      }
    }

    watchParty.peers = peers;
    syncPhantomPeersState(peers);

    for (const p of peers) {
      if (p.display_name) watchParty.peerNames.set(p.account_id, p.display_name);
      if (!watchParty.knownPeers.has(p.account_id)) {
        watchParty.knownPeers.add(p.account_id);
        toast(`${p.display_name} joined the Watch Party!`);
      }
      if (p.action_seq && p.action_text && watchParty.seenSeq.get(p.account_id) !== p.action_seq) {
        watchParty.seenSeq.set(p.account_id, p.action_seq);
        if (!watchParty.hideActivity) {
          const minedMatch = p.action_text.match(/^Mined\s*「([^」]+)」/);
          if (minedMatch) {
            spawnPhantomCardBloom(watchParty.tracks.get(p.account_id), minedMatch[1], p.display_name || '');
          } else if (!p.action_text.includes('joined your watch party') && p.action_text !== 'Paused' && p.action_text !== 'Playing') {
            toast(`${p.display_name}: ${p.action_text}`);
          }
        }
      }
    }

    if (res.sync) {
      applyPartySyncClock(res.sync, rttMs);
    } else if (watchParty.isHost && snap.source_id) {
      watchParty.pendingSyncCmd = { kind: 'seed', ...snap };
    }
    renderNavPartyNode();
    const orbitPop = $('#party-orbit-pop');
    if (orbitPop && !orbitPop.hidden && $('#nav-party-node')) {
      renderPartyOrbitPopInner(orbitPop, $('#nav-party-node'));
    }
  } catch {} finally {
    watchParty.busy = false;
  }
}

function startWatchPartyLoop() {
  clearInterval(watchParty.timer);
  watchParty.lastBgPulseMs = 0;
  watchParty.timer = setInterval(() => {
    if (!watchParty.active) return;
    if (document.visibilityState === 'visible') {
      pulseWatchParty();
    } else {
      // Keep calm background heartbeat every ~1.8s when tab is hidden so checking another tab NEVER drops the party!
      const now = Date.now();
      if (now - watchParty.lastBgPulseMs >= 1800) {
        watchParty.lastBgPulseMs = now;
        pulseWatchParty();
      }
    }
  }, 220);
  if (!watchParty.raf) watchParty.raf = requestAnimationFrame(stepPhantomCursorRaf);
}

async function joinWatchParty(hostId, info = {}) {
  watchParty.active = true;
  watchParty.isHost = false;
  watchParty.localPaused = false;
  watchParty.hadPeers = false;
  watchParty.hostId = hostId || '';
  watchParty.partnerId = hostId || '';
  watchParty.lastSync = null;
  watchParty.lastAppliedRev = 0;
  watchParty.syncLocked = false;
  watchParty.lastAutoSwitchKey = '';
  watchParty.lastSubActivityKey = '';
  watchParty.applyingSyncUntil = performance.now() + 2600;
  watchParty.knownPeers.clear();
  watchParty.peerNames.clear();
  if (hostId) watchParty.knownPeers.add(hostId);
  if (info.source_kind === 'anime' && info.source_id) {
    playAnime(info.source_id, info.episode_id || null);
    setTab('subs');
  } else if (info.source_kind === 'youtube' && info.source_id) {
    openYtVideo({ id: info.source_id, title: info.title || 'ImmersionTube', has_subs: false });
  }
  try {
    const t0 = performance.now();
    const res = await api('/api/party/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host_id: hostId, active_tab: curTab || 'subs', ...info }),
    });
    const rttMs = Math.max(0, performance.now() - t0);
    if (res.room_host_id) {
      watchParty.hostId = res.room_host_id;
      watchParty.partnerId = res.room_host_id;
    }
    if (Array.isArray(res.peers)) {
      watchParty.peers = res.peers;
      if (res.peers.length > 0) watchParty.hadPeers = true;
      for (const p of res.peers) {
        watchParty.knownPeers.add(p.account_id);
        if (p.display_name) watchParty.peerNames.set(p.account_id, p.display_name);
      }
    }
    if (res.sync) applyPartySyncClock(res.sync, rttMs);
  } catch {}
  syncPhantomPeersState(watchParty.peers);
  startWatchPartyLoop();
  const cnt = watchParty.peers.length + 1;
  toast(cnt >= 3 ? `Joined Watch Party (${cnt} watching) · Syncing…` : 'Joined Watch Party · Syncing…');
}

function handleIncomingWatchParty(incoming) {
  if (!incoming || !incoming.length) return;
  if (watchParty.active) return; // Active rooms automatically pick up additional guests on next 220ms pulse!
  const fresh = incoming.filter(j => {
    const jms = Number(j.joined_ms || 0);
    return jms > 0 && (watchParty.dismissedJoinMs.get(j.account_id) || 0) < jms;
  });
  if (!fresh.length) return;
  // Only accept an incoming party join when you are actively in a player (Anime or ImmersionTube)!
  if (!isPartyPlayerTab(curTab)) return;
  const meId = state.active_account?.id || activeClientAccountId;
  watchParty.active = true;
  watchParty.isHost = true;
  watchParty.localPaused = false;
  watchParty.hadPeers = true;
  watchParty.hostId = meId;
  watchParty.partnerId = meId;
  watchParty.lastSync = null;
  watchParty.lastAppliedRev = 0;
  watchParty.syncLocked = true;
  watchParty.lastSubActivityKey = '';
  watchParty.knownPeers.clear();
  watchParty.peerNames.clear();
  for (const j of fresh) {
    watchParty.knownPeers.add(j.account_id);
    if (j.display_name) watchParty.peerNames.set(j.account_id, j.display_name);
  }
  watchParty.peers = fresh;
  const names = fresh.map(j => j.display_name || 'Friend').join(', ');
  toast(`${names} joined your immersion!`);
  syncPhantomPeersState(fresh);
  startWatchPartyLoop();
  pushPartySyncCmd('seed');
}

async function leaveWatchParty(silent = false) {
  for (const p of watchParty.peers) {
    if (p.account_id) watchParty.dismissedJoinMs.set(p.account_id, Math.max(Number(p.joined_ms || 0), Date.now()));
  }
  if (watchParty.partnerId) {
    watchParty.dismissedJoinMs.set(watchParty.partnerId, Date.now());
  }
  watchParty.active = false;
  watchParty.isHost = false;
  watchParty.localPaused = false;
  watchParty.hadPeers = false;
  watchParty.hostId = '';
  watchParty.partnerId = '';
  watchParty.peers = [];
  watchParty.outPath = [];
  watchParty.lastSync = null;
  watchParty.lastAppliedRev = 0;
  watchParty.pendingSyncCmd = null;
  watchParty.syncLocked = false;
  watchParty.knownPeers.clear();
  watchParty.peerNames.clear();
  if (audio && audio.playbackRate !== 1.0) audio.playbackRate = 1.0;
  clearInterval(watchParty.timer);
  if (watchParty.raf) { cancelAnimationFrame(watchParty.raf); watchParty.raf = 0; }
  for (const [, tr] of watchParty.tracks.entries()) {
    if (tr.node) tr.node.remove();
    if (tr.portalOrbNode) tr.portalOrbNode.remove();
    if (tr.whisperNode) tr.whisperNode.remove();
  }
  watchParty.tracks.clear();
  clearAllPeerSubtitleHighlights();
  renderNavPartyNode();
  try { await api('/api/party/leave', { method: 'POST' }); } catch {}
  if (!silent) toast('Left Watch Party');
}

audio.addEventListener('pause', () => {
  if (!watchParty.active) return;
  if (performance.now() < watchParty.applyingSyncUntil || audio.ended || !currentTrack) return;
  if (watchParty.isHost) {
    partyNotifyAction('Paused');
    pushPartySyncCmd('pause');
  } else {
    // Passive peer can pause freely at any time without fighting host sync!
    watchParty.localPaused = true;
    watchParty.syncLocked = false;
    renderNavPartyNode();
  }
});
audio.addEventListener('play', () => {
  if (!watchParty.active) return;
  if (performance.now() < watchParty.applyingSyncUntil) return;
  if (watchParty.isHost) {
    partyNotifyAction('Playing');
    pushPartySyncCmd('play');
  } else if (watchParty.localPaused) {
    // Passive peer hit Play -> clear local pause & smoothly catch back up to host!
    syncGuestToHostNow(false);
  }
});
audio.addEventListener('seeked', () => {
  if (!watchParty.active || !watchParty.isHost) return;
  if (performance.now() < watchParty.applyingSyncUntil) return;
  pushPartySyncCmd('seek');
});
// Re-apply authoritative party clock as soon as newly loaded episode metadata is ready!
audio.addEventListener('loadedmetadata', () => {
  if (watchParty.active && !watchParty.isHost && !watchParty.localPaused && watchParty.lastSync) {
    setTimeout(() => {
      if (watchParty.active && !watchParty.isHost && !watchParty.localPaused && watchParty.lastSync) {
        const elapsed = performance.now() - watchParty.lastSync.receivedAt;
        applyPartySyncClock({
          ...watchParty.lastSync,
          expected_time: watchParty.lastSync.expected_time + (watchParty.lastSync.paused ? 0 : elapsed / 1000),
        }, 0);
      }
    }, 120);
  }
});

if ($('#dm-msgs')) {
  $('#dm-msgs').addEventListener('click', async e => {
    const delBtn = e.target.closest('[data-dm-del]');
    if (delBtn) {
      e.stopPropagation();
      const msgId = delBtn.dataset.dmDel;
      if (!msgId) return;
      if (!delBtn.classList.contains('armed')) {
        $$('#dm-msgs .dm-del-btn.armed').forEach(b => {
          b.classList.remove('armed');
          if (b._origHtml) b.innerHTML = b._origHtml;
          clearTimeout(b._armTimer);
        });
        delBtn._origHtml = delBtn.innerHTML;
        delBtn.classList.add('armed');
        delBtn.textContent = 'Delete?';
        delBtn._armTimer = setTimeout(() => {
          delBtn.classList.remove('armed');
          if (delBtn._origHtml) delBtn.innerHTML = delBtn._origHtml;
        }, 3500);
        return;
      }
      clearTimeout(delBtn._armTimer);
      delBtn.disabled = true;
      delBtn.textContent = '…';
      try {
        await api('/api/dms/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message_id: msgId }),
        });
        if (dmState && Array.isArray(dmState.messages)) {
          dmState.messages = dmState.messages.filter(m => m.id !== msgId);
        }
        renderDmsView(true);
        if (curTab === 'compare') renderFriendsRoster();
        toast('Message deleted');
      } catch (err) {
        toast(err.message || 'Could not delete message', true);
        delBtn.disabled = false;
        delBtn.classList.remove('armed');
        if (delBtn._origHtml) delBtn.innerHTML = delBtn._origHtml;
      }
      return;
    }
    const openDict = e.target.closest('[data-dm-open-dict]');
    if (openDict) {
      e.stopPropagation();
      const w = openDict.dataset.dmOpenDict;
      const rd = openDict.dataset.dmOpenRead || '';
      if (w) {
        setTab('books');
        if (typeof selectDictStudioWord === 'function') selectDictStudioWord(w, rd, true);
      }
      return;
    }
    const watch = e.target.closest('[data-dm-watch-id]');
    if (watch) {
      const k = watch.dataset.dmWatchKind, id = watch.dataset.dmWatchId, ep = watch.dataset.dmWatchEp, title = watch.dataset.dmWatchTitle;
      if (k === 'anime' && id) { playAnime(id, ep || null); setTab('subs'); }
      else if (k === 'youtube' && id) { openYtVideo({ id, title: title || 'YouTube', has_subs: false }); }
      return;
    }
    const caJump = e.target.closest('[data-ca-jump]');
    if (caJump) { e.stopPropagation(); jumpFromCardArtifact(caJump); return; }
    const play = e.target.closest('[data-dm-play]');
    if (play) { e.stopPropagation(); toggleCardArtifactPlay(play); return; }
    const clone = e.target.closest('[data-dm-clone]');
    if (clone) {
      const plusSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
      const checkSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
      clone.disabled = true;
      clone.style.opacity = '.6';
      try {
        const res = await api('/api/cards/clone', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from_account: clone.dataset.dmFrom, card_id: clone.dataset.dmClone }),
        });
        if (res.card) {
          if (res.anki_card_counts) state.anki_card_counts = res.anki_card_counts;
          mingoCards = [res.card, ...mingoCards];
          mingoCardsLoaded = true;
          selectedCardId = res.card.id;
          if (getAnkiConfig().auto_send !== false) await pushCardToAnki(res.card, true);
          clone.style.opacity = '';
          clone.classList.add('saved');
          clone.innerHTML = checkSvg;
          clone.title = 'Saved to your deck';
          toast(`Saved 「${res.card.target_word || 'card'}」 to your deck!`);
        }
      } catch (err) { toast(err.message || 'Could not save card', true); clone.disabled = false; clone.style.opacity = ''; clone.innerHTML = plusSvg; }
    }
  });
}

