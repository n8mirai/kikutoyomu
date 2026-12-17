/* ================= PHASE 2: INSTANT ANKI CONNECT INTEGRATION ================= */
const SANGO_ANKI_MODEL = 'Sango Mining';
const SANGO_ANKI_TEMPLATE_NAME = 'Sango Immersion Card';
const SANGO_ANKI_TEMPLATE_VER = 5;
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
.sg-trans-toggle{
  position:relative;z-index:1;
  border-bottom:1px solid rgba(255,255,255,.10);
}
.sg-trans-toggle:last-child{border-bottom:0}
.sg-trans-eye{
  list-style:none;display:flex;align-items:center;gap:8px;
  padding:11px 24px;cursor:pointer;user-select:none;
  font-size:12.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;
  color:rgba(235,222,248,.68);
  transition:color .15s ease,background .15s ease;
  -webkit-tap-highlight-color:transparent;
}
.sg-trans-eye::-webkit-details-marker,.sg-trans-eye::marker{display:none;content:""}
.sg-trans-eye:hover{color:#FFF7FA;background:rgba(255,255,255,.04)}
.sg-eye-ic{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none}
.sg-eye-ic svg{width:15px;height:15px;display:block}
.sg-trans-toggle:not([open]) .sg-eye-on{display:none}
.sg-trans-toggle[open] .sg-eye-off{display:none}
.sg-trans-toggle[open] .sg-trans-eye{color:#FF94A8}
.sg-trans-body{
  padding:12px 24px 15px;
  font-size:17px;font-weight:550;line-height:1.55;color:#FFF7FA;
  background:linear-gradient(90deg,rgba(255,154,77,.14) 0%,rgba(244,43,94,.10) 55%,rgba(244,43,94,.02) 100%);
  border-left:4px solid #FF5B79;
  border-top:1px solid rgba(255,255,255,.08);
}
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
.card:not(.nightMode):not(.night_mode) .sg-trans-toggle{border-bottom-color:rgba(28,25,23,.09)}
.card:not(.nightMode):not(.night_mode) .sg-trans-eye{color:#73657A}
.card:not(.nightMode):not(.night_mode) .sg-trans-eye:hover{color:#18131A;background:rgba(28,25,23,.035)}
.card:not(.nightMode):not(.night_mode) .sg-trans-toggle[open] .sg-trans-eye{color:#E11D48}
.card:not(.nightMode):not(.night_mode) .sg-trans-body{
  color:#18131A;
  background:linear-gradient(90deg,rgba(255,154,77,.16) 0%,rgba(244,43,94,.08) 60%,rgba(255,255,255,.10) 100%);
  border-left-color:#E11D48;border-top-color:rgba(28,25,23,.08);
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
  .sg-trans-eye,.sg-trans-body,.sg-defs{padding-left:16px;padding-right:16px}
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
    {{#SentenceTranslation}}<details class="sg-trans-toggle"><summary class="sg-trans-eye" title="Show/hide sentence translation" aria-label="Toggle sentence translation"><span class="sg-eye-ic sg-eye-off" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg></span><span class="sg-eye-ic sg-eye-on" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></span><span class="sg-trans-lbl">Translation</span></summary><div class="sg-trans-body">{{SentenceTranslation}}</div></details>{{/SentenceTranslation}}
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
    card_mode: (c.card_mode === 'audio' || c.card_mode === 'random') ? c.card_mode : 'reading',
    audio_card_ratio: Number.isFinite(Number(c.audio_card_ratio)) ? Math.max(0, Math.min(100, Math.round(Number(c.audio_card_ratio)))) : 50,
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
let ankiSrsSyncRunId = 0;
let ankiLastSrsSyncTs = 0;
let ankiAudioPatchBusy = false;
let ankiAudioPatchRunId = 0;

const SANGO_ANKI_CARD_TAG_PREFIX = 'sango::card::';

function resetAnkiSyncAccountState() {
  ankiSrsSyncRunId++;
  ankiAudioPatchRunId++;
  ankiSrsSyncBusy = false;
  ankiAudioPatchBusy = false;
  ankiLastSrsSyncTs = 0;
}

function sangoCardTagForId(cardId) {
  const clean = String(cardId || '').trim().replace(/\s+/g, '_');
  return clean ? `${SANGO_ANKI_CARD_TAG_PREFIX}${clean}` : '';
}

function extractSangoCardIdFromTags(tags) {
  if (!Array.isArray(tags)) return '';
  for (const t of tags) {
    const s = String(t || '').trim();
    if (s.startsWith(SANGO_ANKI_CARD_TAG_PREFIX) && s.length > SANGO_ANKI_CARD_TAG_PREFIX.length) {
      return s.slice(SANGO_ANKI_CARD_TAG_PREFIX.length);
    }
  }
  return '';
}

// SG-014: Never overwrite an unrelated Anki note by word alone; verify explicit sango::card::<id> tag
// or a unique verified Sango note link before calling updateNoteFields.
function verifyAnkiNoteLinkForCard(card, noteInfo, allCards = null) {
  const cardId = String(card?.id || '').trim().replace(/\s+/g, '_');
  if (!cardId || !noteInfo || !noteInfo.noteId) {
    return { ok: false, reason: 'missing', needsCardTag: false };
  }
  const tags = Array.isArray(noteInfo.tags) ? noteInfo.tags : [];
  const taggedCardId = extractSangoCardIdFromTags(tags);
  if (taggedCardId) {
    if (taggedCardId === cardId) {
      return { ok: true, reason: 'explicit_card_id', needsCardTag: false };
    }
    return { ok: false, reason: 'belongs_to_other_card', needsCardTag: false };
  }
  const pool = Array.isArray(allCards) ? allCards : (typeof mingoCards !== 'undefined' && Array.isArray(mingoCards) ? mingoCards : []);
  const sharedOwners = pool.filter(c => c && c.anki_note_id === noteInfo.noteId && String(c.id || '').trim().replace(/\s+/g, '_') !== cardId);
  if (sharedOwners.length > 0) {
    return { ok: false, reason: 'ambiguous_shared_note', needsCardTag: false };
  }
  if (card?.anki_link_verified === true) {
    return { ok: true, reason: 'verified_link', needsCardTag: true };
  }
  const hasSangoTag = tags.some(t => t === 'sango' || String(t).startsWith('sango::'));
  const isSangoModel = typeof SANGO_ANKI_MODEL !== 'undefined' && noteInfo.modelName === SANGO_ANKI_MODEL;
  if (hasSangoTag || isSangoModel) {
    return { ok: true, reason: 'legacy_sango_note', needsCardTag: true };
  }
  return { ok: false, reason: 'unverified_foreign_note', needsCardTag: false };
}

// Automatically pushes server-repaired Japanese audio clips into the user's local AnkiConnect
// collection.media (overwriting any previous English-dub MP3) and clears `anki_audio_needs_patch`.
async function patchPendingAnkiCardAudio() {
  if (ankiAudioPatchBusy || !ankiLiveState.connected) return 0;
  const acctGen = (typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0;
  const acctId = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  const myRunId = ++ankiAudioPatchRunId;
  const isStillCurrent = () => myRunId === ankiAudioPatchRunId && ((typeof SangoAcct !== 'undefined') ? SangoAcct.isCurrent(acctGen, acctId) : (acctId === activeClientAccountId));

  if (!mingoCardsLoaded) {
    try { await loadMingoCards(); } catch {}
    if (!isStillCurrent()) return 0;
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
      if (!isStillCurrent()) return 0;
      if (Array.isArray(infos)) {
        for (const ni of infos) {
          if (ni && ni.noteId) noteMap.set(ni.noteId, ni);
        }
      }
    } catch {}
    if (!isStillCurrent()) return 0;

    const cfg = getAnkiConfig();
    for (const card of pending) {
      if (!isStillCurrent()) return patched;
      try {
        const ni = noteMap.get(card.anki_note_id);
        if (ni) {
          const linkCheck = verifyAnkiNoteLinkForCard(card, ni, mingoCards);
          if (!linkCheck.ok) continue;
        }
        const m = await api(`/api/cards/${encodeURIComponent(card.id)}/media-b64`, { acctGen, accountId: acctId });
        if (!isStillCurrent()) return patched;
        if (!m || !m.audio_b64 || !m.audio_filename) continue;
        let targetFilename = m.audio_filename;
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
        if (!isStillCurrent()) return patched;
        if (ni && audioFieldKey) {
          const curVal = String(ni.fields[audioFieldKey]?.value || '');
          if (!curVal.includes(`[sound:${targetFilename}]`)) {
            await ankiInvoke('updateNoteFields', {
              note: { id: card.anki_note_id, fields: { [audioFieldKey]: `[sound:${targetFilename}]` } },
            });
            if (!isStillCurrent()) return patched;
          }
        }
        await api(`/api/cards/${encodeURIComponent(card.id)}`, {
          method: 'PUT',
          acctGen,
          accountId: acctId,
          body: JSON.stringify({ anki_audio_needs_patch: false }),
        });
        if (!isStillCurrent()) return patched;
        card.anki_audio_needs_patch = false;
        patched++;
      } catch (e) {
        if (e?.isStaleAccount || !isStillCurrent()) return patched;
        console.warn('[Sango] Anki audio patch failed for', card.id, e);
      }
    }
    if (patched > 0 && isStillCurrent()) {
      toast(`🔊 Patched ${patched} Anki card${patched === 1 ? '' : 's'} with Japanese audio ✓`);
    }
    return patched;
  } finally {
    if (myRunId === ankiAudioPatchRunId) ankiAudioPatchBusy = false;
  }
}

async function syncAnkiVocabAndMaturity(silent = true, force = false) {
  if (ankiSrsSyncBusy) return null;
  const cfg = getAnkiConfig();
  if (!force && !cfg.auto_sync_vocab) return null;
  const acctGen = (typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0;
  const acctId = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  const myRunId = ++ankiSrsSyncRunId;
  const isStillCurrent = () => myRunId === ankiSrsSyncRunId && ((typeof SangoAcct !== 'undefined') ? SangoAcct.isCurrent(acctGen, acctId) : (acctId === activeClientAccountId));

  ankiSrsSyncBusy = true;
  const sumEl = $('#s-anki-srs-summary');
  const btn = $('#s-anki-sync-now');
  const railBtn = $('#cs-anki-srs-sync');
  if (btn && !silent) { btn.disabled = true; btn.textContent = 'Syncing…'; }
  if (railBtn && !silent) { railBtn.disabled = true; railBtn.classList.add('spinning'); }
  try {
    if (!ankiLiveState.connected) {
      const ok = await ankiConnectAndDiscover(true, true);
      if (!isStillCurrent()) return null;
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
      if (!isStillCurrent()) return null;
      if (Array.isArray(ids)) ids.forEach(id => cardIdSet.add(id));
    }
    // 2. Also always include cards linked by anki_note_id on any Sango MingoCard (even if moved to another deck!)
    const sangoCardsSnap = Array.isArray(mingoCards) ? mingoCards.slice() : [];
    const noteIdCounts = new Map();
    for (const c of sangoCardsSnap) {
      if (c && c.anki_note_id) noteIdCounts.set(c.anki_note_id, (noteIdCounts.get(c.anki_note_id) || 0) + 1);
    }
    const verifiedNoteToCardId = new Map();
    for (const c of sangoCardsSnap) {
      if (c && c.id && c.anki_note_id && noteIdCounts.get(c.anki_note_id) === 1) {
        verifiedNoteToCardId.set(c.anki_note_id, String(c.id));
      }
    }
    const sangoNoteIds = [...noteIdCounts.keys()];
    if (sangoNoteIds.length) {
      const nq = sangoNoteIds.map(nid => `nid:${nid}`).join(' OR ');
      try {
        const nids = await ankiInvoke('findCards', { query: nq });
        if (!isStillCurrent()) return null;
        if (Array.isArray(nids)) nids.forEach(id => cardIdSet.add(id));
      } catch {}
    }

    const allCardIds = [...cardIdSet];
    const compact = [];
    const customWordField = cfg.field_map?.word || '';
    const sangoDeckPrefix = (cfg.deck || 'Sango::Mining').trim();
    const sangoNidSet = new Set(sangoNoteIds);
    const candidateSangoNoteIds = new Set();

    // Fetch cardsInfo in fast batches of 400
    for (let i = 0; i < allCardIds.length; i += 400) {
      if (!isStillCurrent()) return null;
      const batch = allCardIds.slice(i, i + 400);
      const infos = await ankiInvoke('cardsInfo', { cards: batch });
      if (!isStillCurrent()) return null;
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
        if (isSango && ci.note) candidateSangoNoteIds.add(ci.note);
        compact.push({
          word,
          note_id: ci.note || 0,
          sango_card_id: verifiedNoteToCardId.get(ci.note) || null,
          interval: Number(ci.interval) || 0,
          reps: Number(ci.reps) || 0,
          lapses: Number(ci.lapses) || 0,
          queue: Number(ci.queue) || 0,
          is_sango: isSango,
        });
      }
    }

    // SG-014: Resolve explicit sango::card::<id> tags from Anki notesInfo for candidate Sango notes
    // so card identity binding NEVER falls back to word-only guessing.
    if (candidateSangoNoteIds.size > 0) {
      const noteIdList = [...candidateSangoNoteIds];
      const tagCardIdByNote = new Map();
      for (let i = 0; i < noteIdList.length; i += 400) {
        if (!isStillCurrent()) return null;
        try {
          const nInfos = await ankiInvoke('notesInfo', { notes: noteIdList.slice(i, i + 400) });
          if (!isStillCurrent()) return null;
          if (Array.isArray(nInfos)) {
            for (const ni of nInfos) {
              if (!ni || !ni.noteId) continue;
              const explicitCid = extractSangoCardIdFromTags(ni.tags);
              if (explicitCid) tagCardIdByNote.set(ni.noteId, explicitCid);
            }
          }
        } catch {}
      }
      for (const item of compact) {
        if (item.note_id && tagCardIdByNote.has(item.note_id)) {
          item.sango_card_id = tagCardIdByNote.get(item.note_id);
        }
      }
    }

    if (!isStillCurrent()) return null;

    const res = await api('/api/anki/sync-vocab', {
      method: 'POST',
      acctGen,
      accountId: acctId,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sync_v: 2,
        account_id: acctId,
        link_mode: 'explicit_id_only',
        maturity_days: cfg.maturity_days || 21,
        force: !!force,
        cards: compact,
      }),
    });
    if (!isStillCurrent()) return null;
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
    if (e?.isStaleAccount || !isStillCurrent()) return null;
    if (!silent) toast(e.message || 'Anki vocab sync failed', true);
    return null;
  } finally {
    if (myRunId === ankiSrsSyncRunId) {
      ankiSrsSyncBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = '↻ Sync Vocab & Maturity'; }
      if (railBtn) { railBtn.disabled = false; railBtn.classList.remove('spinning'); }
    }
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
    card_mode: (base.card_mode === 'audio' || base.card_mode === 'random') ? base.card_mode : 'reading',
    audio_card_ratio: Number.isFinite(Number(base.audio_card_ratio)) ? Math.max(0, Math.min(100, Math.round(Number(base.audio_card_ratio)))) : 50,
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
  if (typeof syncAutopilotRailUi === 'function') syncAutopilotRailUi();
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

let ankiModelUpgradeDoneAcct = '';
async function ankiUpgradeSangoModelIfNeeded(force = false, customInvoke = null) {
  const invoke = typeof customInvoke === 'function' ? customInvoke : ankiInvoke;
  if (!customInvoke && !ankiLiveState.connected) return false;
  const acctKey = (typeof activeClientAccountId !== 'undefined' && activeClientAccountId)
    || state.active_account?.id
    || 'default';
  const verKey = `sango.anki.tpl.v.${acctKey}`;
  if (!force && ankiModelUpgradeDoneAcct === acctKey) return false;
  const storedVer = Number(localStorage.getItem(verKey) || 0);
  if (!force && storedVer >= SANGO_ANKI_TEMPLATE_VER) {
    ankiModelUpgradeDoneAcct = acctKey;
    return false;
  }
  const models = (!customInvoke && ankiLiveState.models.length)
    ? ankiLiveState.models
    : (await invoke('modelNames', {}) || []);
  if (!Array.isArray(models) || !models.includes(SANGO_ANKI_MODEL)) return false;

  // 1. Add missing SentenceTranslation field cleanly without disturbing existing notes!
  let fields = await invoke('modelFieldNames', { modelName: SANGO_ANKI_MODEL });
  fields = Array.isArray(fields) ? fields : [];
  if (!fields.includes('SentenceTranslation')) {
    const idx = fields.indexOf('Sentence');
    await invoke('modelFieldAdd', {
      modelName: SANGO_ANKI_MODEL,
      fieldName: 'SentenceTranslation',
      index: idx >= 0 ? idx + 1 : fields.length,
    });
    fields = await invoke('modelFieldNames', { modelName: SANGO_ANKI_MODEL }) || fields;
  }
  ankiLiveState.modelFields[SANGO_ANKI_MODEL] = fields;

  // 2. Discover exact existing template name (handles any renamed template cleanly!)
  let tplName = SANGO_ANKI_TEMPLATE_NAME;
  try {
    const existing = await invoke('modelTemplates', { modelName: SANGO_ANKI_MODEL });
    if (existing && typeof existing === 'object') {
      const keys = Object.keys(existing);
      if (keys.length && !existing[tplName]) tplName = keys[0];
    }
  } catch {}

  await invoke('updateModelTemplates', {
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
  await invoke('updateModelStyling', {
    model: {
      name: SANGO_ANKI_MODEL,
      css: SANGO_ANKI_CSS,
    },
  });
  try {
    localStorage.setItem(verKey, String(SANGO_ANKI_TEMPLATE_VER));
    localStorage.setItem('sango.anki.tpl.v', String(SANGO_ANKI_TEMPLATE_VER));
  } catch {}
  ankiModelUpgradeDoneAcct = acctKey;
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
      const acctKey = (typeof activeClientAccountId !== 'undefined' && activeClientAccountId)
        || state.active_account?.id
        || 'default';
      try {
        localStorage.setItem(`sango.anki.tpl.v.${acctKey}`, String(SANGO_ANKI_TEMPLATE_VER));
        localStorage.setItem('sango.anki.tpl.v', String(SANGO_ANKI_TEMPLATE_VER));
      } catch {}
      ankiModelUpgradeDoneAcct = acctKey;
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

function isAutopilotAnkiCard(card) {
  if (!card || typeof card !== 'object') return false;
  if (card._fromAutopilot || card.from_autopilot || card.autopilot) return true;
  if (card.source_kind === 'autopilot') return true;
  if (/autopilot/i.test(String(card.source_title || ''))) return true;
  if (typeof isTrackedAutopilotCardId === 'function' && isTrackedAutopilotCardId(card.id)) return true;
  return false;
}

async function pushCardToAnki(card, silent = false) {
  if (!card) return { ok: false };
  const cfg = getAnkiConfig();
  const acctGen = (typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0;
  const acctId = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  const isStillCurrent = () => (typeof SangoAcct !== 'undefined') ? SangoAcct.isCurrent(acctGen, acctId) : (acctId === activeClientAccountId);
  try {
    // Quick probe + ensure deck & note type exist
    if (!ankiLiveState.connected) {
      const ok = await ankiConnectAndDiscover(true);
      if (!isStillCurrent()) return { ok: false, stale: true };
      if (!ok) {
        if (!silent) toast('Open Anki Desktop (with AnkiConnect 2055492159) first', true);
        return { ok: false };
      }
    }
    const targetFields = await ankiEnsureModelAndDeck(cfg);
    if (!isStillCurrent()) return { ok: false, stale: true };

    // Fetch base64 media & upload into Anki's collection.media via storeMediaFile
    let imgName = '';
    let audName = '';
    if (card.image_url || card.audio_url) {
      try {
        const m = await api(`/api/cards/${encodeURIComponent(card.id)}/media-b64`, { acctGen, accountId: acctId });
        if (!isStillCurrent()) return { ok: false, stale: true };
        if (m.image_b64 && m.image_filename) {
          await ankiInvoke('storeMediaFile', { filename: m.image_filename, data: m.image_b64 });
          if (!isStillCurrent()) return { ok: false, stale: true };
          imgName = m.image_filename;
        }
        if (m.audio_b64 && m.audio_filename) {
          await ankiInvoke('storeMediaFile', { filename: m.audio_filename, data: m.audio_b64 });
          if (!isStillCurrent()) return { ok: false, stale: true };
          audName = m.audio_filename;
        }
      } catch (me) {
        if (me?.isStaleAccount || !isStillCurrent()) return { ok: false, stale: true };
      }
    }

    const ankiCfgNow = getAnkiConfig();
    const cfgMode = ankiCfgNow.card_mode || 'reading';
    const cfgScope = ankiCfgNow.card_scope || 'sentence';
    const resolvedDefaultMode = cfgMode === 'random'
      ? ((rich.audio && Math.random() * 100 < (ankiCfgNow.audio_card_ratio ?? 50)) ? 'audio' : 'reading')
      : cfgMode;
    const cMode = (card.card_mode === 'audio' || card.card_mode === 'reading') ? card.card_mode : resolvedDefaultMode;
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
    const isApCard = isAutopilotAnkiCard(card);
    const cardIdTag = sangoCardTagForId(card.id);
    if (noteId) {
      try {
        // SG-014: Verify the target note actually belongs to THIS Sango card before updating its fields!
        const nInfos = await ankiInvoke('notesInfo', { notes: [noteId] });
        if (!isStillCurrent()) return { ok: false, stale: true };
        const targetInfo = Array.isArray(nInfos) ? nInfos.find(n => n && n.noteId === noteId) : null;
        const linkCheck = verifyAnkiNoteLinkForCard(card, targetInfo, mingoCards);
        if (!linkCheck.ok) {
          // Do NOT overwrite an unrelated/foreign/other-card note — create a dedicated note instead.
          noteId = null;
        } else {
          await ankiInvoke('updateNoteFields', { note: { id: noteId, fields } });
          if (!isStillCurrent()) return { ok: false, stale: true };
          const tagsToAdd = [];
          if (linkCheck.needsCardTag && cardIdTag) tagsToAdd.push(cardIdTag);
          if (isApCard) tagsToAdd.push('sango-autopilot');
          if (tagsToAdd.length) {
            await ankiInvoke('addTags', { notes: [noteId], tags: tagsToAdd.join(' ') }).catch(() => {});
          }
        }
      } catch (updErr) {
        if (updErr?.isAnkiNetworkError) throw updErr;
        // Note may have been deleted inside Anki -> recreate cleanly
        noteId = null;
      }
    }
    if (!noteId) {
      if (!isStillCurrent()) return { ok: false, stale: true };
      const tags = [...new Set([
        ...(cfg.tags || ['sango']),
        cardIdTag,
        `sango::${cMode}`,
        `sango::${cScope}`,
        isApCard ? 'sango-autopilot' : '',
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
      if (!isStillCurrent()) return { ok: false, stale: true };
    }

    // Persist anki_synced & anki_note_id on the Sango card
    const upd = await api(`/api/cards/${encodeURIComponent(card.id)}`, {
      method: 'PUT',
      acctGen,
      accountId: acctId,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anki_synced: true, anki_note_id: noteId, anki_link_verified: true }),
    });
    if (!isStillCurrent()) return { ok: false, stale: true };
    const savedCard = upd.card || { ...card, anki_synced: true, anki_note_id: noteId, anki_link_verified: true };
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
    if (e?.isStaleAccount || !isStillCurrent()) return { ok: false, stale: true };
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

