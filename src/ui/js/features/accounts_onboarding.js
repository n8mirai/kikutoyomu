// Crunchyroll Profile Sign-In Gate + Netflix Mid-Screen PIN + Anime/Live-Action Profile Studio
const CR_DEFAULT_BG = 'https://static.tvmaze.com/uploads/images/original_untouched/469/1173039.jpg';
const CR_HEADINGS = [
  "Who's diving in today?",
  "Who's going on an adventure?",
  "Who's chasing new horizons?",
  "Who's stepping into another world?",
  "Ready to immerse?",
  "Whose journey continues?",
  "Who's tuning in today?",
  "One more episode, one more word.",
  "Who's exploring beyond the horizon?",
  "Who's growing today?",
  "Where are we drifting today?",
  "Who's listening closely today?",
  "Who's turning the next page?",
  "Whose world are we stepping into?",
  "Ready for the next horizon?",
  "Who's soaking it all in?"
];
let crCurrentHeading = CR_HEADINGS[0];
function pickNextCrHeading() {
  const pool = CR_HEADINGS.filter(h => h !== crCurrentHeading);
  crCurrentHeading = pool[Math.floor(Math.random() * pool.length)] || CR_HEADINGS[0];
  return crCurrentHeading;
}
let pendingLoginAcctId = null;
let pendingPinPurpose = 'login'; // 'login' | 'edit'
let pendingEditPinVerified = '';
let regAvatarColor = '#F59E0B';
let acctWelcomeMode = false;
let crManageMode = false;
let crActiveStage = 'pick'; // 'pick' | 'pin' | 'edit'
let crBgSlot = 'a';
let crBgCurUrl = '';
let profileCatalog = null;
let profileSearchResults = null;
let crPkTab = 'avatars'; // 'avatars' | 'backgrounds'
let crPkCat = 'all';     // 'all' | 'anime' | 'live_action'
let crEditMode = 'create'; // 'create' | 'edit'
let crEditingAcctId = null;
let crDraftAvatar = '';
let crDraftBg = '';
let crSearchTimer = 0;

let crBgHoverTimer = 0;
let crBgGen = 0;

function setCrBackdrop(url, immediate = false) {
  const target = (url || '').trim() || CR_DEFAULT_BG;
  clearTimeout(crBgHoverTimer);
  if (target === crBgCurUrl) return;
  const gen = ++crBgGen;
  const applyBg = () => {
    if (gen !== crBgGen) return;
    crBgCurUrl = target;
    const nextSlot = crBgSlot === 'a' ? 'b' : 'a';
    const curEl = $('#cr-bg-' + crBgSlot);
    const nxtEl = $('#cr-bg-' + nextSlot);
    if (!nxtEl || !curEl) return;
    nxtEl.style.backgroundImage = `url("${target.replace(/"/g, '\\"')}")`;
    requestAnimationFrame(() => {
      if (gen !== crBgGen) return;
      nxtEl.classList.add('on');
      curEl.classList.remove('on');
      crBgSlot = nextSlot;
    });
  };
  if (immediate) {
    applyBg();
    return;
  }
  const img = new Image();
  img.onload = applyBg;
  img.onerror = applyBg;
  img.src = target;
}

function scheduleCrBackdrop(url, delayMs = 240) {
  clearTimeout(crBgHoverTimer);
  const target = (url || '').trim() || CR_DEFAULT_BG;
  if (target === crBgCurUrl) return;
  crBgHoverTimer = setTimeout(() => setCrBackdrop(target, false), delayMs);
}

async function ensureProfileCatalog() {
  if (profileCatalog) return profileCatalog;
  try {
    profileCatalog = await api('/api/profiles/catalog');
  } catch {
    profileCatalog = { series: [], backgrounds: [] };
  }
  return profileCatalog;
}

function transitionCrStage(nextStage) {
  const gate = $('#acct-modal');
  const stageEls = {
    pick: $('#cr-stage-pick'),
    pin: $('#cr-stage-pin'),
    edit: $('#cr-stage-edit'),
  };
  const prevEl = stageEls[crActiveStage];
  const nextEl = stageEls[nextStage];
  if (!nextEl) return;
  gate.classList.toggle('pin-blur', nextStage === 'pin');
  gate.classList.toggle('edit-blur', nextStage === 'edit');
  if (prevEl && prevEl !== nextEl && !prevEl.hidden) {
    prevEl.classList.remove('ukabu-in');
    prevEl.classList.add('shizumu-out');
    setTimeout(() => {
      prevEl.hidden = true;
      prevEl.classList.remove('shizumu-out');
      nextEl.hidden = false;
      nextEl.classList.remove('shizumu-out');
      nextEl.classList.add('ukabu-in');
    }, 240);
  } else {
    Object.values(stageEls).forEach(el => { if (el) { el.hidden = el !== nextEl; el.classList.remove('shizumu-out', 'ukabu-in'); } });
    nextEl.classList.add('ukabu-in');
  }
  crActiveStage = nextStage;
}

function renderCrProfilesGrid() {
  const list = state.accounts || [];
  const stage = $('#cr-stage-pick');
  stage.classList.toggle('managing', crManageMode);
  $('#cr-heading').textContent = crManageMode ? 'Manage Profiles' : crCurrentHeading;
  const mbtn = $('#cr-manage-btn');
  mbtn.textContent = crManageMode ? 'DONE' : 'MANAGE PROFILES';
  mbtn.classList.toggle('done', crManageMode);
  $('#cr-logout-btn').hidden = acctWelcomeMode || !state.active_account;

  const lockSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
  const pencilSvg = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
  const plusSvg = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;

  const cards = list.map((a, idx) => {
    const init = (a.display_name || a.username || 'M').trim()[0].toUpperCase();
    const avHtml = a.avatar_url
      ? `<img src="${esc(a.avatar_url)}" alt="" onerror="this.remove();this.parentNode.insertAdjacentHTML('afterbegin','<span class=cr-av-init>${esc(init)}</span>')">`
      : `<span class="cr-av-init">${esc(init)}</span>`;
    const ringStyle = a.avatar_url
      ? `background:#14121E;border-color:${esc(a.avatar_color || '#F59E0B')}`
      : `background:${esc(a.avatar_color || '#F59E0B')}`;
    const rk = getAccountRank(a, a.known_count || 0);
    const rkTip = formatRankPillarsTooltip(rk);
    return `
      <button type="button" class="cr-prof" data-pick-acct="${esc(a.id)}" style="--stagger:${idx * 55}ms">
        <div class="cr-av-ring" style="${ringStyle}">
          ${avHtml}
          <span class="cr-edit-veil">${pencilSvg}</span>
          ${a.has_pin ? `<span class="cr-lock-dot" title="PIN protected">${lockSvg}</span>` : ''}
        </div>
        <span class="cr-prof-name">${esc(a.display_name)}</span>
        <span class="rank-pill" style="--rk-c:${rk.color};margin-top:3px;font-size:10px;padding:1.5px 7px"${rkTip ? ` title="${esc(rkTip)}"` : ''}>${esc(rk.full_title || rk.jp)} · ${Number(rk.known_count ?? a.known_count ?? 0).toLocaleString()}</span>
      </button>`;
  }).join('');

  const addCard = `
    <button type="button" class="cr-prof add-new" id="cr-add-new" style="--stagger:${list.length * 55}ms">
      <div class="cr-av-ring">${plusSvg}</div>
      <span class="cr-prof-name">Add New</span>
    </button>`;

  const gridEl = $('#acct-list');
  const totalTiles = list.length + 1;
  gridEl.dataset.count = String(totalTiles);
  gridEl.classList.toggle('cr-balanced-4', totalTiles === 8);
  gridEl.classList.toggle('cr-balanced-5', totalTiles >= 9);
  gridEl.innerHTML = cards + addCard;
}

function closeAccountsGateAnimated(afterFn = null) {
  const gate = $('#acct-modal');
  if (!gate || gate.hidden) { if (afterFn) afterFn(); return; }
  gate.classList.add('closing');
  setTimeout(() => {
    gate.hidden = true;
    gate.classList.remove('closing', 'pin-blur', 'edit-blur');
    if (afterFn) afterFn();
  }, 390);
}

async function openAccountsModal(welcomeMode = false) {
  acctWelcomeMode = !!welcomeMode;
  crManageMode = false;
  pickNextCrHeading();
  pendingLoginAcctId = null;
  pendingEditPinVerified = '';
  const gate = $('#acct-modal');
  gate.classList.remove('closing', 'pin-blur', 'edit-blur');
  $('#acct-close').hidden = acctWelcomeMode;

  // Refresh latest accounts list so avatars/backdrops stay fresh across browsers
  try {
    const info = await api('/api/accounts');
    if (info?.accounts) state.accounts = info.accounts;
  } catch {}

  const active = state.active_account || (state.accounts || [])[0];
  crBgCurUrl = '';
  setCrBackdrop(active?.background_url || CR_DEFAULT_BG);
  renderCrProfilesGrid();
  crActiveStage = 'pick';
  $('#cr-stage-pick').hidden = false;
  $('#cr-stage-pin').hidden = true;
  $('#cr-stage-edit').hidden = true;
  $('#cr-stage-pick').classList.remove('shizumu-out');
  $('#cr-stage-pick').classList.add('ukabu-in');
  gate.hidden = false;
  ensureProfileCatalog();
}

function openNetflixPinStage(acc, purpose = 'login') {
  pendingLoginAcctId = acc.id;
  pendingPinPurpose = purpose;
  const init = (acc.display_name || acc.username || 'M').trim()[0].toUpperCase();
  const av = $('#nf-pin-av');
  av.style.background = acc.avatar_color || '#F59E0B';
  av.innerHTML = acc.avatar_url
    ? `<img src="${esc(acc.avatar_url)}" alt="" onerror="this.remove();this.parentNode.textContent='${esc(init)}'">`
    : esc(init);
  $('#nf-pin-eyebrow').textContent = `${acc.display_name} · Profile Lock is currently on.`;
  $('#nf-pin-title').textContent = purpose === 'edit'
    ? 'Enter your PIN to edit this profile.'
    : 'Enter your PIN to access this profile.';
  $('#nf-pin-err').textContent = '';
  $('#nf-pin-boxes').hidden = false;
  $('#nf-pin-boxes').classList.remove('err', 'shake');
  $('#nf-pin-custom').hidden = true;
  $('#nf-pin-alt-toggle').textContent = 'Use custom-length PIN';
  $$('#nf-pin-boxes .nf-pin-digit').forEach(inp => { inp.value = ''; inp.classList.remove('filled'); });
  $('#acct-pin-in').value = '';
  setCrBackdrop(acc.background_url || CR_DEFAULT_BG);
  transitionCrStage('pin');
  setTimeout(() => $('#nf-pin-boxes .nf-pin-digit')?.focus(), 300);
}

let pendingEnginePinOnSuccess = null;

function openEnginePinStage(onSuccess = null) {
  pendingLoginAcctId = '__engine__';
  pendingPinPurpose = 'engine';
  pendingEnginePinOnSuccess = typeof onSuccess === 'function' ? onSuccess : null;
  const gate = $('#acct-modal');
  if (!gate) return;
  gate.classList.remove('closing', 'edit-blur');
  gate.classList.add('pin-blur');
  if ($('#acct-close')) $('#acct-close').hidden = false;
  const av = $('#nf-pin-av');
  if (av) {
    av.style.background = '#090A0D';
    av.innerHTML = `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#F8FAFC" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
  }
  $('#nf-pin-eyebrow').textContent = 'Pipeline Engine · Lock is currently on.';
  $('#nf-pin-title').textContent = 'Enter your PIN to access the Engine.';
  $('#nf-pin-err').textContent = '';
  $('#nf-pin-boxes').hidden = false;
  $('#nf-pin-boxes').classList.remove('err', 'shake');
  $('#nf-pin-custom').hidden = true;
  $('#nf-pin-alt-toggle').textContent = 'Use custom-length PIN';
  $$('#nf-pin-boxes .nf-pin-digit').forEach(inp => { inp.value = ''; inp.classList.remove('filled'); });
  $('#acct-pin-in').value = '';
  $('#cr-stage-pick').hidden = true;
  $('#cr-stage-edit').hidden = true;
  $('#cr-stage-pin').hidden = false;
  $('#cr-stage-pin').classList.remove('shizumu-out');
  $('#cr-stage-pin').classList.add('ukabu-in');
  crActiveStage = 'pin';
  setCrBackdrop('');
  gate.hidden = false;
  setTimeout(() => $('#nf-pin-boxes .nf-pin-digit')?.focus(), 140);
}

async function submitNetflixPin(pinVal) {
  if (!pendingLoginAcctId || !pinVal) return;
  if (pendingPinPurpose === 'engine') {
    try {
      await api('/api/engine/unlock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pinVal })
      });
      engineUnlocked = true;
      if (state) state.engine_unlocked = true;
      const cb = pendingEnginePinOnSuccess;
      pendingEnginePinOnSuccess = null;
      pendingLoginAcctId = null;
      pendingPinPurpose = 'login';
      toast('Pipeline Engine unlocked');
      closeAccountsGateAnimated(() => { if (typeof cb === 'function') cb(); });
    } catch (err) {
      $('#nf-pin-err').textContent = 'Whoops, wrong PIN. Please try again.';
      const boxes = $('#nf-pin-boxes');
      boxes.classList.add('err');
      boxes.classList.remove('shake');
      void boxes.offsetWidth;
      boxes.classList.add('shake');
      setTimeout(() => {
        $$('#nf-pin-boxes .nf-pin-digit').forEach(inp => { inp.value = ''; inp.classList.remove('filled'); });
        if (!boxes.hidden) $('#nf-pin-boxes .nf-pin-digit')?.focus();
        else $('#acct-pin-in')?.select();
      }, 340);
    }
    return;
  }
  const acc = (state.accounts || []).find(a => a.id === pendingLoginAcctId);
  try {
    if (pendingPinPurpose !== 'edit') {
      await prepareOutgoingAccountSwitch();
    }
    const res = await api('/api/accounts/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: pendingLoginAcctId, pin: pinVal })
    });
    if (pendingPinPurpose === 'edit' && acc) {
      pendingEditPinVerified = pinVal;
      openProfileEditor(acc);
      return;
    }
    await finishAccountSwitch(`Signed in as ${acc?.display_name || 'profile'}`, res.active_account?.id || pendingLoginAcctId);
  } catch (err) {
    $('#nf-pin-err').textContent = 'Whoops, wrong PIN. Please try again.';
    const boxes = $('#nf-pin-boxes');
    boxes.classList.add('err');
    boxes.classList.remove('shake');
    void boxes.offsetWidth;
    boxes.classList.add('shake');
    setTimeout(() => {
      $$('#nf-pin-boxes .nf-pin-digit').forEach(inp => { inp.value = ''; inp.classList.remove('filled'); });
      if (!boxes.hidden) $('#nf-pin-boxes .nf-pin-digit')?.focus();
      else $('#acct-pin-in')?.select();
    }, 340);
  }
}

function syncProfileEditorPreview() {
  const dn = ($('#reg-name').value || '').trim() || (crEditMode === 'edit' ? 'Profile' : 'New Profile');
  const init = dn[0].toUpperCase();
  const av = $('#cr-ed-av');
  av.style.background = crDraftAvatar ? '#14121E' : regAvatarColor;
  av.style.borderColor = regAvatarColor || 'rgba(255,255,255,.78)';
  av.innerHTML = (crDraftAvatar
    ? `<img src="${esc(crDraftAvatar)}" alt="" onerror="this.remove();this.parentNode.insertAdjacentText('afterbegin','${esc(init)}')">`
    : esc(init))
    + `<div class="cr-ed-av-veil"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></div>`;
  if ($('#cr-clear-av')) $('#cr-clear-av').hidden = !crDraftAvatar;
  if ($('#cr-clear-bg')) $('#cr-clear-bg').hidden = !crDraftBg;
  $('#cr-ed-hero-title').textContent = dn;
  const bgUrl = crDraftBg || CR_DEFAULT_BG;
  $('#cr-ed-hero').style.backgroundImage = `url("${bgUrl.replace(/"/g, '\\"')}")`;
  setCrBackdrop(bgUrl);
  $$('#reg-colors .acct-col').forEach(x => x.classList.toggle('on', x.dataset.col === regAvatarColor));
}

function renderProfilePickerList() {
  const host = $('#cr-pk-scroll');
  if (!host) return;
  const src = profileSearchResults || profileCatalog || { series: [], backgrounds: [] };
  const q = ($('#cr-pk-search')?.value || '').trim().toLowerCase();

  if (crPkTab === 'avatars') {
    let series = (src.series || []).filter(s => crPkCat === 'all' || (s.category || 'anime') === crPkCat);
    if (q && !profileSearchResults) {
      series = series.filter(s =>
        (s.title || '').toLowerCase().includes(q) ||
        (s.native || '').toLowerCase().includes(q) ||
        (s.avatars || []).some(a => (a.name || '').toLowerCase().includes(q) || (a.native || '').toLowerCase().includes(q))
      );
    }
    if (!series.length) {
      host.innerHTML = `<div style="padding:28px 10px;text-align:center;color:rgba(255,255,255,.52);font-size:12.5px">No local matches — press <b>Enter</b> to search all of AniList &amp; Japanese Live-Action dramas!</div>`;
      return;
    }
    host.innerHTML = series.map(s => {
      const isLa = s.category === 'live_action';
      const avs = (s.avatars || []).filter(a => !q || profileSearchResults || (s.title || '').toLowerCase().includes(q) || (a.name || '').toLowerCase().includes(q) || (a.native || '').toLowerCase().includes(q));
      return `
        <div>
          <div class="cr-series-hd">
            <span class="cr-series-title">${esc(s.title)} <span class="cr-series-badge${isLa ? ' la' : ''}">${isLa ? 'Live Action' : 'Anime'}</span></span>
            ${s.native ? `<span class="cr-series-jp">${esc(s.native)}</span>` : ''}
          </div>
          <div class="cr-av-grid">
            ${avs.map(a => `
              <button type="button" class="cr-av-opt${crDraftAvatar === a.url ? ' on' : ''}" data-pick-av="${esc(a.url)}" title="${esc(a.name)}${a.native ? ' (' + esc(a.native) + ')' : ''}">
                <div class="cr-av-opt-img"><img src="${esc(a.url)}" alt="" loading="lazy"></div>
              </button>`).join('')}
          </div>
        </div>`;
    }).join('');
  } else {
    let bgs = (src.backgrounds || []).filter(b => crPkCat === 'all' || (b.category || 'anime') === crPkCat);
    if (q && !profileSearchResults) {
      bgs = bgs.filter(b => (b.title || '').toLowerCase().includes(q) || (b.native || '').toLowerCase().includes(q));
    }
    if (!bgs.length) {
      host.innerHTML = `<div style="padding:28px 10px;text-align:center;color:rgba(255,255,255,.52);font-size:12.5px">No local backdrops matched — press <b>Enter</b> to search AniList &amp; J-dramas live!</div>`;
      return;
    }
    host.innerHTML = `<div class="cr-bg-grid">${bgs.map(b => `
      <button type="button" class="cr-bg-opt${crDraftBg === b.url ? ' on' : ''}" data-pick-bg="${esc(b.url)}" title="${esc(b.title)}">
        <img src="${esc(b.url)}" alt="" loading="lazy">
        <span class="cr-bg-opt-lbl">${esc(b.title)}</span>
      </button>`).join('')}</div>`;
  }
}

async function openProfileEditor(acc = null) {
  crEditMode = acc ? 'edit' : 'create';
  crEditingAcctId = acc ? acc.id : null;
  regAvatarColor = acc?.avatar_color || '#F59E0B';
  crDraftAvatar = acc?.avatar_url || '';
  crDraftBg = acc?.background_url || '';
  profileSearchResults = null;
  $('#cr-pk-search').value = '';
  $('#reg-name').value = acc ? acc.display_name : '';
  $('#reg-user').value = acc ? acc.username : '';
  $('#reg-user').dataset.edited = acc ? '1' : '';
  $('#reg-pin').value = '';
  $('#ed-cur-pin').value = pendingEditPinVerified || '';
  $('#ed-clear-pin').checked = false;

  const isEdit = !!acc;
  $('#cr-ed-user-wrap').hidden = isEdit;
  $('#cr-ed-curpin-wrap').hidden = !(isEdit && acc.has_pin && !pendingEditPinVerified);
  $('#cr-ed-clearpin-wrap').hidden = !(isEdit && acc.has_pin);
  $('#cr-ed-pin-lbl').textContent = isEdit
    ? (acc.has_pin ? 'New PIN (leave blank to keep)' : 'Add Profile PIN (4 digits, optional)')
    : 'Profile PIN (4 digits, optional)';
  $('#cr-ed-del').hidden = !(isEdit && acc.id !== 'default');
  $('#reg-go').textContent = isEdit ? 'Save Profile' : (acctWelcomeMode ? 'Create & Start' : 'Create Profile');

  syncProfileEditorPreview();
  syncProfileYtOAuthUi();
  transitionCrStage('edit');
  await ensureProfileCatalog();
  renderProfilePickerList();
}

async function runLiveCatalogSearch(rawQuery) {
  const q = (rawQuery || '').trim();
  if (q.length < 2) { profileSearchResults = null; renderProfilePickerList(); return; }
  const host = $('#cr-pk-scroll');
  host.innerHTML = `<div style="padding:28px 10px;text-align:center;color:rgba(255,255,255,.6);font-size:12.5px">Searching AniList &amp; Japanese live-action dramas for “${esc(q)}”…</div>`;
  try {
    const res = await api(`/api/profiles/catalog?q=${encodeURIComponent(q)}`);
    if (($('#cr-pk-search')?.value || '').trim() !== q) return;
    profileSearchResults = res;
    renderProfilePickerList();
  } catch {
    profileSearchResults = null;
    renderProfilePickerList();
  }
}

$('#b-acct').onclick = () => {
  if (curTab === 'profile') {
    if ((typeof viewingProfileId !== 'undefined' && viewingProfileId) || (typeof profFold !== 'undefined' && profFold !== 'stats')) {
      viewingProfileId = '';
      profFold = 'stats';
      if (typeof renderMyProfilePane === 'function') renderMyProfilePane();
      return;
    }
    setTab('anime');
    return;
  }
  if (typeof viewingProfileId !== 'undefined') viewingProfileId = '';
  if (typeof profFold !== 'undefined') profFold = 'stats';
  setTab('profile');
};
$('#acct-close').onclick = () => { if (!acctWelcomeMode) closeAccountsGateAnimated(); };
$('#cr-manage-btn').onclick = () => { crManageMode = !crManageMode; renderCrProfilesGrid(); };
$('#cr-logout-btn').onclick = async () => {
  await prepareOutgoingAccountSwitch();
  clearLocalMedia();
  clearYtMedia();
  setClientAccountId('');
  fetch('/api/accounts/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  state.active_account = null;
  acctWelcomeMode = true;
  crManageMode = false;
  $('#acct-close').hidden = true;
  renderCrProfilesGrid();
};

// Hovering a profile smoothly crossfades the full-screen Crunchyroll backdrop after a calm 240ms hover delay (zero flicker!)
$('#acct-list').addEventListener('pointerenter', e => {
  const btn = e.target.closest('[data-pick-acct]');
  if (!btn) return;
  const acc = (state.accounts || []).find(a => a.id === btn.dataset.pickAcct);
  if (acc) scheduleCrBackdrop(acc.background_url || CR_DEFAULT_BG, 240);
}, true);
$('#acct-list').addEventListener('pointerleave', () => {
  clearTimeout(crBgHoverTimer);
});

$('#acct-list').addEventListener('click', async e => {
  if (e.target.closest('#cr-add-new')) {
    pendingEditPinVerified = '';
    openProfileEditor(null);
    return;
  }
  const btn = e.target.closest('[data-pick-acct]');
  if (!btn) return;
  const id = btn.dataset.pickAcct;
  const acc = (state.accounts || []).find(a => a.id === id);
  if (!acc) return;

  if (crManageMode) {
    pendingEditPinVerified = '';
    if (acc.has_pin && acc.id !== state.active_account?.id) {
      openNetflixPinStage(acc, 'edit');
    } else {
      openProfileEditor(acc);
    }
    return;
  }

  if (!acctWelcomeMode && id === state.active_account?.id) {
    closeAccountsGateAnimated();
    return;
  }
  if (acc.has_pin) {
    openNetflixPinStage(acc, 'login');
    return;
  }
  try {
    await prepareOutgoingAccountSwitch();
    const res = await api('/api/accounts/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: id })
    });
    await finishAccountSwitch(`Signed in as ${acc.display_name}`, res.active_account?.id || id);
  } catch (err) { toast(err.message, true); }
});

// Netflix 4-box PIN interactions (auto-advance, backspace, paste, auto-submit on 4th digit!)
const nfPinDigits = $$('#nf-pin-boxes .nf-pin-digit');
nfPinDigits.forEach((inp, idx) => {
  inp.addEventListener('input', () => {
    $('#nf-pin-err').textContent = '';
    $('#nf-pin-boxes').classList.remove('err');
    const v = inp.value.replace(/\s+/g, '');
    inp.value = v.slice(-1);
    inp.classList.toggle('filled', !!inp.value);
    if (inp.value && idx < nfPinDigits.length - 1) {
      nfPinDigits[idx + 1].focus();
    } else if (nfPinDigits.every(x => x.value.length === 1)) {
      submitNetflixPin(nfPinDigits.map(x => x.value).join(''));
    }
  });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Backspace' && !inp.value && idx > 0) {
      e.preventDefault();
      nfPinDigits[idx - 1].value = '';
      nfPinDigits[idx - 1].classList.remove('filled');
      nfPinDigits[idx - 1].focus();
    } else if (e.key === 'Enter') {
      const val = nfPinDigits.map(x => x.value).join('');
      if (val) submitNetflixPin(val);
    }
  });
  inp.addEventListener('paste', e => {
    const txt = (e.clipboardData?.getData('text') || '').trim();
    if (!txt) return;
    e.preventDefault();
    if (txt.length > 4) {
      $('#nf-pin-boxes').hidden = true;
      $('#nf-pin-custom').hidden = false;
      $('#acct-pin-in').value = txt;
      submitNetflixPin(txt);
      return;
    }
    txt.slice(0, 4).split('').forEach((ch, i) => {
      if (nfPinDigits[i]) { nfPinDigits[i].value = ch; nfPinDigits[i].classList.add('filled'); }
    });
    if (txt.length >= 4) submitNetflixPin(txt.slice(0, 4));
  });
});
$('#nf-pin-alt-toggle').onclick = () => {
  const showCustom = $('#nf-pin-custom').hidden;
  $('#nf-pin-custom').hidden = !showCustom;
  $('#nf-pin-boxes').hidden = showCustom;
  $('#nf-pin-alt-toggle').textContent = showCustom ? 'Use 4-digit PIN boxes' : 'Use custom-length PIN';
  if (showCustom) $('#acct-pin-in').focus();
  else nfPinDigits[0]?.focus();
};
$('#acct-pin-go').onclick = () => submitNetflixPin($('#acct-pin-in').value.trim());
$('#acct-pin-in').addEventListener('keydown', e => { if (e.key === 'Enter') submitNetflixPin($('#acct-pin-in').value.trim()); });
$('#nf-pin-cancel').onclick = () => {
  pendingLoginAcctId = null;
  if (pendingPinPurpose === 'engine') {
    pendingPinPurpose = 'login';
    pendingEnginePinOnSuccess = null;
    closeAccountsGateAnimated();
    return;
  }
  transitionCrStage('pick');
};

// Profile Studio controls
$('#reg-colors').addEventListener('click', e => {
  const c = e.target.closest('[data-col]');
  if (!c) return;
  regAvatarColor = c.dataset.col;
  syncProfileEditorPreview();
});
$('#reg-name').addEventListener('input', e => {
  if (!$('#reg-user').dataset.edited) {
    $('#reg-user').value = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20);
  }
  syncProfileEditorPreview();
});
$('#reg-user').addEventListener('input', () => { $('#reg-user').dataset.edited = '1'; });
let crUploadTarget = 'av';
let crCropState = null; // { target, file, imgEl, objUrl, natW, natH, baseScale, zoom, ox, oy, dragging, sx, sy, sox, soy }

function closeProfileCropper() {
  const m = $('#cr-crop-modal');
  if (m) m.hidden = true;
  if (crCropState?.objUrl) URL.revokeObjectURL(crCropState.objUrl);
  crCropState = null;
}

function clampAndRenderCrop() {
  const cs = crCropState;
  const stage = $('#cr-crop-stage'), img = $('#cr-crop-img');
  if (!cs || !stage || !img) return;
  const sw = stage.clientWidth || (cs.target === 'bg' ? 520 : 300);
  const sh = stage.clientHeight || (cs.target === 'bg' ? 292 : 300);
  cs.baseScale = Math.max(sw / cs.natW, sh / cs.natH);
  const scale = cs.baseScale * cs.zoom;
  const dispW = cs.natW * scale;
  const dispH = cs.natH * scale;
  const maxX = Math.max(0, (dispW - sw) / 2);
  const maxY = Math.max(0, (dispH - sh) / 2);
  cs.ox = Math.max(-maxX, Math.min(maxX, cs.ox));
  cs.oy = Math.max(-maxY, Math.min(maxY, cs.oy));
  img.style.width = `${dispW}px`;
  img.style.height = `${dispH}px`;
  img.style.transform = `translate(calc(-50% + ${cs.ox}px), calc(-50% + ${cs.oy}px))`;
  if ($('#cr-crop-zval')) $('#cr-crop-zval').textContent = `${cs.zoom.toFixed(1)}×`;
}

async function uploadProfileMediaBlob(blob, ext, target) {
  const r = await fetch(`/api/profiles/upload?ext=${encodeURIComponent(ext)}`, {
    method: 'POST',
    headers: activeClientAccountId ? { 'X-Mingo-Account': activeClientAccountId } : {},
    body: blob
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Upload failed');
  if (target === 'bg') crDraftBg = data.url;
  else crDraftAvatar = data.url;
  syncProfileEditorPreview();
  toast(target === 'bg' ? 'Custom backdrop uploaded' : 'Custom avatar uploaded');
}

function openProfileCropper(file, target) {
  const m = $('#cr-crop-modal'), stage = $('#cr-crop-stage'), img = $('#cr-crop-img');
  if (!m || !stage || !img) return;
  if (crCropState?.objUrl) URL.revokeObjectURL(crCropState.objUrl);
  const objUrl = URL.createObjectURL(file);
  stage.classList.toggle('mode-av', target !== 'bg');
  stage.classList.toggle('mode-bg', target === 'bg');
  $('#cr-crop-title').textContent = target === 'bg' ? 'Crop Custom Backdrop (16:9)' : 'Crop Profile Picture';
  $('#cr-crop-sub').textContent = 'Drag to reposition · Scroll or slide to zoom';
  const isGif = /\.gif$/i.test(file.name || '') || file.type === 'image/gif';
  if ($('#cr-crop-gif-raw')) $('#cr-crop-gif-raw').hidden = !isGif;
  if ($('#cr-crop-zoom')) $('#cr-crop-zoom').value = '1';
  m.hidden = false;
  img.onload = () => {
    crCropState = {
      target, file, objUrl,
      natW: img.naturalWidth || 1, natH: img.naturalHeight || 1,
      baseScale: 1, zoom: 1, ox: 0, oy: 0, dragging: false, sx: 0, sy: 0, sox: 0, soy: 0,
    };
    requestAnimationFrame(clampAndRenderCrop);
  };
  img.onerror = () => {
    toast('Could not load image', true);
    closeProfileCropper();
  };
  img.src = objUrl;
}

$('#cr-up-av').onclick = e => { e.stopPropagation(); crUploadTarget = 'av'; $('#cr-file-inp').click(); };
$('#cr-up-bg').onclick = e => { e.stopPropagation(); crUploadTarget = 'bg'; $('#cr-file-inp').click(); };
$('#cr-file-inp').onchange = e => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  openProfileCropper(f, crUploadTarget);
};
$('#cr-clear-av').onclick = e => { e.stopPropagation(); crDraftAvatar = ''; syncProfileEditorPreview(); renderProfilePickerList(); };
$('#cr-clear-bg').onclick = e => { e.stopPropagation(); crDraftBg = ''; syncProfileEditorPreview(); renderProfilePickerList(); };

if ($('#cr-crop-stage')) {
  const stg = $('#cr-crop-stage');
  stg.addEventListener('pointerdown', e => {
    if (!crCropState) return;
    stg.setPointerCapture(e.pointerId);
    crCropState.dragging = true;
    crCropState.sx = e.clientX; crCropState.sy = e.clientY;
    crCropState.sox = crCropState.ox; crCropState.soy = crCropState.oy;
  });
  stg.addEventListener('pointermove', e => {
    if (!crCropState || !crCropState.dragging) return;
    crCropState.ox = crCropState.sox + (e.clientX - crCropState.sx);
    crCropState.oy = crCropState.soy + (e.clientY - crCropState.sy);
    clampAndRenderCrop();
  });
  const endDrag = () => { if (crCropState) crCropState.dragging = false; };
  stg.addEventListener('pointerup', endDrag);
  stg.addEventListener('pointercancel', endDrag);
  stg.addEventListener('wheel', e => {
    if (!crCropState) return;
    e.preventDefault();
    const nz = Math.max(1, Math.min(3.5, crCropState.zoom * (e.deltaY < 0 ? 1.08 : 0.925)));
    crCropState.zoom = nz;
    if ($('#cr-crop-zoom')) $('#cr-crop-zoom').value = String(nz);
    clampAndRenderCrop();
  }, { passive: false });
}
if ($('#cr-crop-zoom')) {
  $('#cr-crop-zoom').addEventListener('input', e => {
    if (!crCropState) return;
    crCropState.zoom = Math.max(1, Math.min(3.5, parseFloat(e.target.value) || 1));
    clampAndRenderCrop();
  });
}
if ($('#cr-crop-reset')) {
  $('#cr-crop-reset').onclick = () => {
    if (!crCropState) return;
    crCropState.zoom = 1; crCropState.ox = 0; crCropState.oy = 0;
    if ($('#cr-crop-zoom')) $('#cr-crop-zoom').value = '1';
    clampAndRenderCrop();
  };
}
if ($('#cr-crop-cancel')) $('#cr-crop-cancel').onclick = closeProfileCropper;
if ($('#cr-crop-x')) $('#cr-crop-x').onclick = closeProfileCropper;
if ($('#cr-crop-gif-raw')) {
  $('#cr-crop-gif-raw').onclick = async () => {
    const cs = crCropState;
    if (!cs) return;
    const btn = $('#cr-crop-gif-raw');
    btn.disabled = true; btn.textContent = 'Uploading…';
    try {
      await uploadProfileMediaBlob(cs.file, 'gif', cs.target);
      closeProfileCropper();
    } catch (err) {
      toast(err.message || 'Upload failed', true);
    } finally {
      btn.disabled = false; btn.textContent = 'Upload Animated GIF Uncropped';
    }
  };
}
if ($('#cr-crop-apply')) {
  $('#cr-crop-apply').onclick = async () => {
    const cs = crCropState;
    const stage = $('#cr-crop-stage'), img = $('#cr-crop-img');
    if (!cs || !stage || !img) return;
    const btn = $('#cr-crop-apply');
    btn.disabled = true; btn.textContent = 'Uploading…';
    try {
      const sw = stage.clientWidth || (cs.target === 'bg' ? 520 : 300);
      const sh = stage.clientHeight || (cs.target === 'bg' ? 292 : 300);
      const outW = cs.target === 'bg' ? 1600 : 512;
      const outH = cs.target === 'bg' ? 900 : 512;
      const scale = cs.baseScale * cs.zoom;
      const dispW = cs.natW * scale;
      const dispH = cs.natH * scale;
      const imgLeft = (sw - dispW) / 2 + cs.ox;
      const imgTop = (sh - dispH) / 2 + cs.oy;
      const srcX = Math.max(0, -imgLeft / scale);
      const srcY = Math.max(0, -imgTop / scale);
      const srcW = Math.min(cs.natW - srcX, sw / scale);
      const srcH = Math.min(cs.natH - srcY, sh / scale);
      const canvas = document.createElement('canvas');
      canvas.width = outW; canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, outW, outH);
      const blob = await new Promise((resolve, reject) =>
        canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not encode crop')), 'image/jpeg', 0.91)
      );
      await uploadProfileMediaBlob(blob, 'jpg', cs.target);
      closeProfileCropper();
    } catch (err) {
      toast(err.message || 'Crop upload failed', true);
    } finally {
      btn.disabled = false; btn.textContent = 'Crop & Upload';
    }
  };
}

// ImmersionTube: 1-Click Google YouTube Sign-In (Subscriptions + Fresh Recommendations)
function syncProfileYtOAuthUi() {
  const cfg = state.config || {};
  const connected = !!cfg.yt_oauth_connected;
  const email = cfg.yt_oauth_email || '';
  const subsCnt = (cfg.yt_subscriptions || []).length;
  const likedCnt = cfg.yt_oauth_liked_count || 0;
  const topBtn = $('#yt-auth-btn');
  const gIcon = $('#yt-auth-gicon');
  const gPfp = $('#yt-auth-pfp');
  const gInit = $('#yt-auth-init');
  const gDot = $('#yt-auth-dot');
  const gLbl = $('#yt-auth-lbl');
  const pfpUrl = cfg.yt_oauth_pfp || '';
  const badge = $('#cr-yt-oauth-badge');
  const connBtn = $('#cr-yt-oauth-btn');
  const syncBtn = $('#cr-yt-sync-btn');
  const discBtn = $('#cr-yt-disc-btn');
  const stEl = $('#cr-yt-imp-st');
  const redirEl = $('#cr-yt-redir-uri');
  const cidEl = $('#cr-yt-cid');
  const freshEl = $('#cr-yt-fresh-mixup');
  if (topBtn) {
    topBtn.classList.toggle('connected', connected);
    topBtn.title = connected ? (email || 'YouTube Account') : 'Sign in with Google';
  }
  if (gIcon) gIcon.style.display = connected ? 'none' : '';
  if (gDot) gDot.hidden = !connected;
  if (gPfp && gInit) {
    if (connected && pfpUrl) {
      if (gPfp.getAttribute('src') !== pfpUrl) gPfp.src = pfpUrl;
      gPfp.hidden = false;
      gInit.hidden = true;
      gPfp.onerror = () => { gPfp.hidden = true; gInit.hidden = false; };
    } else if (connected) {
      gPfp.hidden = true;
      gInit.textContent = (email || 'Y').trim()[0].toUpperCase();
      gInit.hidden = false;
    } else {
      gPfp.hidden = true;
      gInit.hidden = true;
    }
  }
  if (gLbl) {
    gLbl.textContent = connected ? '' : 'Sign in';
  }
  if (redirEl) redirEl.value = `${location.origin}/api/oauth/youtube/callback`;
  if (cidEl && !cidEl.value && cfg.google_oauth_client_id) cidEl.value = cfg.google_oauth_client_id;
  if (freshEl) freshEl.checked = cfg.prefs?.yt_fresh_mixup !== false;
  if (badge) {
    badge.textContent = connected ? (email || 'Connected') : 'Not signed in';
    badge.style.background = connected ? 'rgba(52,211,153,.18)' : 'var(--bg2)';
    badge.style.color = connected ? '#34D399' : 'var(--muted)';
  }
  if (connBtn) connBtn.textContent = connected ? 'Switch Google Account' : 'Sign in with Google';
  if (syncBtn) syncBtn.hidden = !connected;
  if (discBtn) discBtn.hidden = !connected;
  if (stEl) {
    if (connected) {
      stEl.style.color = '#34D399';
      stEl.textContent = `Signed in ✓ · ${subsCnt} JP channel${subsCnt === 1 ? '' : 's'} synced${likedCnt ? ` · ${likedCnt} taste signals` : ''}.`;
    } else {
      stEl.style.color = 'var(--muted)';
      stEl.textContent = 'Sign in with Google to automatically sync your Japanese subscriptions & power fresh recommendations.';
    }
  }
}

if ($('#yt-auth-btn')) {
  $('#yt-auth-btn').addEventListener('click', e => {
    e.stopPropagation();
    const cfg = state.config || {};
    const pop = $('#yt-auth-pop');
    // If not signed in AND host Google Client ID is already configured -> 1-CLICK direct Google Sign-In!
    if (!cfg.yt_oauth_connected && (cfg.google_oauth_client_id || '').trim()) {
      startYtOAuthFlow();
      return;
    }
    if (pop) {
      const opening = pop.hidden;
      pop.hidden = !opening;
      if (opening) {
        syncProfileYtOAuthUi();
        if (!cfg.yt_oauth_connected && !(cfg.google_oauth_client_id || '').trim() && $('#cr-yt-setup-box')) {
          $('#cr-yt-setup-box').hidden = false;
        }
      }
    }
  });
}
document.addEventListener('click', e => {
  const pop = $('#yt-auth-pop');
  if (pop && !pop.hidden && !e.target.closest('#yt-auth-wrap')) pop.hidden = true;
});
// Handle same-tab OAuth redirect (mobile Safari / popup-blocked browsers)
if (new URLSearchParams(location.search).get('yt_oauth') === 'ok') {
  try { history.replaceState(null, '', location.pathname); } catch {}
  setTimeout(() => { setTab('yt'); syncYtOAuthNow(); }, 450);
}

async function syncYtOAuthNow() {
  const stEl = $('#cr-yt-imp-st');
  const jpOnly = $('#cr-yt-jp-only') ? $('#cr-yt-jp-only').checked : true;
  if (stEl) {
    stEl.style.color = 'rgba(255,255,255,.78)';
    stEl.textContent = 'Syncing your YouTube subscriptions & Japanese taste signals…';
  }
  try {
    const res = await api('/api/oauth/youtube/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filter_japanese: jpOnly }),
    });
    if (res.config) state.config = res.config;
    else if (state.config && Array.isArray(res.subscriptions)) state.config.yt_subscriptions = res.subscriptions;
    ytCatFeeds.clear(); ytHomeData = null;
    syncProfileYtOAuthUi();
    if (stEl) {
      stEl.style.color = '#34D399';
      stEl.textContent = `Synced ${res.total_scanned || 0} subs → +${res.added || 0} JP channels & ${res.liked_jp_count || 0} JP taste signals ✓ (Fresh Mixup ready!)`;
    }
    toast(`YouTube OAuth synced ✓ (+${res.added || 0} JP channels)`);
    if (curTab === 'yt') {
      renderYtPills();
      if (ytCat === 'subs') loadYtSubsFeed(true);
      else ensureYtFeed(true, ytCat);
    }
  } catch (e) {
    if (stEl) { stEl.style.color = '#F87171'; stEl.textContent = e.message || 'YouTube sync failed'; }
    toast(e.message || 'YouTube sync failed', true);
  }
}

async function startYtOAuthFlow(overrideCid = '', overrideCsec = '') {
  const stEl = $('#cr-yt-imp-st');
  const cid = (overrideCid || $('#cr-yt-cid')?.value || state.config?.google_oauth_client_id || '').trim();
  const csec = (overrideCsec || $('#cr-yt-csec')?.value || '').trim();
  if (!cid) {
    const sb = $('#cr-yt-setup-box');
    if (sb) sb.hidden = false;
    $('#cr-yt-cid')?.focus();
    if (stEl) {
      stEl.style.color = '#FBBF24';
      stEl.textContent = 'Paste your Google OAuth Client ID once below to enable 1-click Google sign-in for everyone.';
    }
    return;
  }
  try {
    const res = await api('/api/oauth/youtube/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: cid, client_secret: csec || undefined }),
    });
    if (res.auth_url) {
      const pop = window.open(res.auth_url, 'sango_yt_oauth', 'width=520,height=680');
      if (!pop) location.href = res.auth_url;
      if (stEl) {
        stEl.style.color = '#FBBF24';
        stEl.textContent = 'Finish signing in with Google in the popup window…';
      }
    }
  } catch (e) {
    if (stEl) { stEl.style.color = '#F87171'; stEl.textContent = e.message || 'OAuth start failed'; }
    toast(e.message || 'Could not start Google OAuth', true);
  }
}

window.addEventListener('message', e => {
  if (e.data === 'sango-yt-oauth-ok') {
    if ($('#cr-yt-setup-box')) $('#cr-yt-setup-box').hidden = true;
    syncYtOAuthNow();
  }
});

if ($('#cr-yt-oauth-btn')) $('#cr-yt-oauth-btn').onclick = () => startYtOAuthFlow();
if ($('#cr-yt-setup-toggle')) $('#cr-yt-setup-toggle').onclick = () => {
  const sb = $('#cr-yt-setup-box');
  if (sb) sb.hidden = !sb.hidden;
  syncProfileYtOAuthUi();
};
if ($('#cr-yt-setup-go')) $('#cr-yt-setup-go').onclick = () => startYtOAuthFlow($('#cr-yt-cid')?.value || '', $('#cr-yt-csec')?.value || '');
if ($('#cr-yt-copy-redir')) $('#cr-yt-copy-redir').onclick = () => {
  const u = $('#cr-yt-redir-uri')?.value || `${location.origin}/api/oauth/youtube/callback`;
  navigator.clipboard?.writeText(u);
  toast('Redirect URI copied ✓');
};
if ($('#cr-yt-sync-btn')) $('#cr-yt-sync-btn').onclick = () => syncYtOAuthNow();
if ($('#cr-yt-disc-btn')) $('#cr-yt-disc-btn').onclick = async () => {
  try {
    const res = await api('/api/oauth/youtube/disconnect', { method: 'POST' });
    if (res.config) state.config = res.config;
    ytCatFeeds.clear(); ytHomeData = null;
    syncProfileYtOAuthUi();
    toast('YouTube OAuth disconnected');
  } catch (e) { toast(e.message || 'Disconnect failed', true); }
};
if ($('#cr-yt-fresh-mixup')) $('#cr-yt-fresh-mixup').onchange = async e => {
  const nextPrefs = { ...(state.config?.prefs || {}), yt_fresh_mixup: !!e.target.checked };
  try {
    const res = await api('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefs: nextPrefs }) });
    if (res.config) state.config = res.config;
    ytCatFeeds.clear(); ytHomeData = null;
    if (curTab === 'yt') { renderYtPills(); ensureYtFeed(true, ytCat); }
    toast(e.target.checked ? 'Fresh Mixup ON (watch history excluded)' : 'Classic recommendations ON');
  } catch {}
};

// Manual CSV / OPML / URLs fallback parser
function parseYtSubsText(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) return [];
  const out = [];
  const seen = new Set();
  const pushItem = (channel_id, name, url) => {
    const k = (channel_id || url || name || '').trim();
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push({ channel_id: (channel_id || '').trim(), name: (name || '').trim(), url: (url || '').trim() });
  };
  if (txt.startsWith('[') || txt.startsWith('{')) {
    try {
      const j = JSON.parse(txt);
      const arr = Array.isArray(j) ? j : (j.subscriptions || j.items || []);
      for (const it of arr) {
        const cid = it.channel_id || it.channelId || it.snippet?.resourceId?.channelId || '';
        const nm = it.name || it.title || it.snippet?.title || '';
        const u = it.url || '';
        if (cid || u || nm) pushItem(cid, nm, u);
      }
      if (out.length) return out;
    } catch {}
  }
  if (txt.includes('xmlUrl=') && txt.includes('channel_id=')) {
    const rx = /title="([^"]*)"[^>]*xmlUrl="[^"]*channel_id=([A-Za-z0-9_-]{18,})"/g;
    let m;
    while ((m = rx.exec(txt)) !== null) pushItem(m[2], m[1], '');
    if (out.length) return out;
  }
  const lines = txt.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (/^channel\s*id\s*,/i.test(line)) continue;
    const mCsv = line.match(/^"?(UC[A-Za-z0-9_-]{18,})"?\s*,\s*"?([^",]*)"?\s*,\s*"?(.*?)"?$/);
    if (mCsv) {
      pushItem(mCsv[1], mCsv[3].replace(/""/g, '"'), mCsv[2]);
      continue;
    }
    if (line.includes('youtube.com/') || line.includes('youtu.be/') || line.startsWith('@')) {
      pushItem('', '', line);
    } else if (/^UC[A-Za-z0-9_-]{18,}$/.test(line)) {
      pushItem(line, '', '');
    }
  }
  return out;
}

async function runProfileYtSubsImport(channels) {
  const stEl = $('#cr-yt-imp-st');
  if (!channels || !channels.length) {
    if (stEl) stEl.textContent = 'No YouTube channels found in that file or text.';
    return;
  }
  const jpOnly = $('#cr-yt-jp-only') ? $('#cr-yt-jp-only').checked : true;
  if (stEl) {
    stEl.style.color = 'rgba(255,255,255,.72)';
    stEl.textContent = `Scanning ${channels.length} channel${channels.length === 1 ? '' : 's'}${jpOnly ? ' for Japanese content' : ''}…`;
  }
  try {
    const res = await api('/api/yt/subscriptions/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channels, filter_japanese: jpOnly }),
    });
    if (state.config && Array.isArray(res.subscriptions)) {
      state.config.yt_subscriptions = res.subscriptions;
    }
    const added = res.added || 0;
    const skipped = res.skipped_non_jp || 0;
    if (stEl) {
      stEl.style.color = '#34D399';
      stEl.textContent = added > 0
        ? `Imported ${added} Japanese channel${added === 1 ? '' : 's'} ✓${skipped ? ` (${skipped} non-JP skipped)` : ''}`
        : `Checked ${res.total_scanned || channels.length} channels — all matching Japanese channels already subscribed${skipped ? ` (${skipped} non-JP skipped)` : ''}.`;
    }
    toast(added > 0 ? `Imported ${added} YouTube channels ✓` : 'Subscriptions up to date');
    if (curTab === 'yt' && ytCat === 'subs') loadYtSubsFeed(true);
  } catch (e) {
    if (stEl) { stEl.style.color = '#F87171'; stEl.textContent = e.message || 'Import failed'; }
    toast(e.message || 'YouTube import failed', true);
  }
}

if ($('#cr-yt-csv-btn')) $('#cr-yt-csv-btn').onclick = () => $('#cr-yt-csv-inp')?.click();
if ($('#cr-yt-csv-inp')) {
  $('#cr-yt-csv-inp').onchange = e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const r = new FileReader();
    r.onload = () => runProfileYtSubsImport(parseYtSubsText(r.result));
    r.readAsText(f);
  };
}
if ($('#cr-yt-paste-toggle')) {
  $('#cr-yt-paste-toggle').onclick = () => {
    const box = $('#cr-yt-paste-box');
    if (!box) return;
    box.hidden = !box.hidden;
    if (!box.hidden) $('#cr-yt-paste-txt')?.focus();
  };
}
if ($('#cr-yt-paste-go')) {
  $('#cr-yt-paste-go').onclick = () => {
    const txt = $('#cr-yt-paste-txt')?.value || '';
    runProfileYtSubsImport(parseYtSubsText(txt));
  };
}
$('#cr-ed-av').onclick = () => { crUploadTarget = 'av'; $('#cr-file-inp').click(); };

$('#cr-pk-tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-pk-tab]');
  if (!b) return;
  crPkTab = b.dataset.pkTab;
  $$('#cr-pk-tabs .cr-pk-tab').forEach(x => x.classList.toggle('on', x === b));
  renderProfilePickerList();
});
$('#cr-pk-cats').addEventListener('click', e => {
  const b = e.target.closest('[data-pk-cat]');
  if (!b) return;
  crPkCat = b.dataset.pkCat;
  $$('#cr-pk-cats .cr-pk-cat').forEach(x => x.classList.toggle('on', x === b));
  renderProfilePickerList();
});
$('#cr-pk-search').addEventListener('input', e => {
  clearTimeout(crSearchTimer);
  const q = e.target.value.trim();
  if (!q) { profileSearchResults = null; renderProfilePickerList(); return; }
  profileSearchResults = null;
  renderProfilePickerList();
  // Auto-query AniList + TVMaze if local catalog has 0 matches after short pause
  crSearchTimer = setTimeout(() => {
    const src = profileCatalog || { series: [], backgrounds: [] };
    const ql = q.toLowerCase();
    const localHits = crPkTab === 'avatars'
      ? (src.series || []).some(s => (s.title || '').toLowerCase().includes(ql) || (s.avatars || []).some(a => (a.name || '').toLowerCase().includes(ql)))
      : (src.backgrounds || []).some(b => (b.title || '').toLowerCase().includes(ql));
    if (!localHits && q.length >= 3) runLiveCatalogSearch(q);
  }, 480);
});
$('#cr-pk-search').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); clearTimeout(crSearchTimer); runLiveCatalogSearch(e.target.value); }
});
$('#cr-pk-scroll').addEventListener('click', e => {
  const avBtn = e.target.closest('[data-pick-av]');
  if (avBtn) {
    crDraftAvatar = avBtn.dataset.pickAv;
    syncProfileEditorPreview();
    renderProfilePickerList();
    return;
  }
  const bgBtn = e.target.closest('[data-pick-bg]');
  if (bgBtn) {
    crDraftBg = bgBtn.dataset.pickBg;
    syncProfileEditorPreview();
    renderProfilePickerList();
  }
});
$('#cr-ed-cancel').onclick = () => {
  const active = state.active_account || (state.accounts || [])[0];
  setCrBackdrop(active?.background_url || CR_DEFAULT_BG);
  transitionCrStage('pick');
};
$('#cr-ed-del').onclick = async () => {
  if (!crEditingAcctId || crEditingAcctId === 'default') return;
  const acc = (state.accounts || []).find(a => a.id === crEditingAcctId);
  if (!confirm(`Delete profile "${acc?.display_name || crEditingAcctId}" and its saved progress?`)) return;
  try {
    if (activeClientAccountId === crEditingAcctId) {
      await prepareOutgoingAccountSwitch();
    }
    const res = await api(`/api/accounts/${encodeURIComponent(crEditingAcctId)}`, { method: 'DELETE' });
    state.accounts = res.accounts || [];
    if (activeClientAccountId === crEditingAcctId) {
      await finishAccountSwitch('Profile deleted', IS_LOCAL_HOST ? 'default' : '');
    } else {
      renderCrProfilesGrid();
      transitionCrStage('pick');
      toast('Profile deleted');
    }
  } catch (err) { toast(err.message, true); }
};

// SG-006..SG-010: Flush outgoing account telemetry/session under its own identity, then synchronously
// bump the account generation BEFORE the server switches session cookies so no queued writes or
// in-flight fetches from the outgoing profile can ever land on the incoming profile.
async function prepareOutgoingAccountSwitch() {
  const outgoingAcct = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  try {
    if (outgoingAcct && typeof window !== 'undefined' && typeof window['__sangoFlushAttention'] === 'function') {
      window['__sangoFlushAttention'](false, outgoingAcct);
    }
  } catch {}
  try {
    if (outgoingAcct && typeof sessionActive !== 'undefined' && sessionActive && typeof stopBackendSession === 'function') {
      await stopBackendSession(true, false);
    }
  } catch {}
  if (typeof SangoAcct !== 'undefined' && typeof SangoAcct.bump === 'function') {
    SangoAcct.bump();
  }
}

async function finishAccountSwitch(msg, newAcctId = null) {
  if (newAcctId !== null) setClientAccountId(newAcctId);
  else if (typeof SangoAcct !== 'undefined' && typeof SangoAcct.bump === 'function') SangoAcct.bump();
  if (typeof resetAllPerAccountClientState === 'function') resetAllPerAccountClientState();
  else resetClientVocabSyncState();
  acctWelcomeMode = false;
  ytCat = 'foryou';
  ytCatFeeds.clear(); ytHomeData = null;
  ytCustomTabCache.clear();
  ytSubsFeedCache = null;
  ytSearchResults = null;
  ytChannelView = null;
  aiCalLoaded = false;
  aiChatHistory = [];
  aiCalCandidates = [];
  aiCalDismissed.clear();
  mingoCards = [];
  mingoCardsLoaded = false;
  selectedCardId = null;
  compareData = null;
  compareTargetId = '';
  if (typeof viewingProfileId !== 'undefined') viewingProfileId = '';
  if (typeof profPublicCache !== 'undefined') profPublicCache.clear();
  if (typeof arenaData !== 'undefined') arenaData = null;
  dmState = null;
  dmActivePeerId = '';
  epCompCache.clear();
  closeAccountsGateAnimated(async () => {
    await loadState();
    // Refresh active subtitle tracks (so new account's grammar_spans & purple guesses replace previous user's!)
    if (typeof currentTrack !== 'undefined' && currentTrack && currentTrack.anime && currentTrack.ep && typeof loadSubtitlesForTrack === 'function') {
      loadSubtitlesForTrack(currentTrack.anime.id, currentTrack.ep.id);
    }
    if (curTab === 'books' && typeof renderBooksView === 'function') {
      renderBooksView();
    }
    renderAiMessages();
    toast(msg);
  });
}

$('#reg-go').onclick = async () => {
  const display_name = $('#reg-name').value.trim();
  const pin = $('#reg-pin').value.trim();
  if (!display_name) { toast('Enter a profile name', true); return; }

  if (crEditMode === 'edit' && crEditingAcctId) {
    const payload = {
      display_name,
      avatar_color: regAvatarColor,
      avatar_url: crDraftAvatar,
      background_url: crDraftBg,
    };
    const curPin = pendingEditPinVerified || $('#ed-cur-pin').value.trim();
    if (curPin) payload.current_pin = curPin;
    if ($('#ed-clear-pin').checked) payload.clear_pin = true;
    else if (pin) payload.pin = pin;
    try {
      const res = await api(`/api/accounts/${encodeURIComponent(crEditingAcctId)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.accounts) state.accounts = res.accounts;
      if (state.active_account?.id === crEditingAcctId) {
        state.active_account = (state.accounts || []).find(a => a.id === crEditingAcctId) || state.active_account;
        syncSettingsUI();
      }
      renderCrProfilesGrid();
      transitionCrStage('pick');
      toast('Profile updated');
    } catch (err) { toast(err.message, true); }
    return;
  }

  const username = $('#reg-user').value.trim() || display_name.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  try {
    await prepareOutgoingAccountSwitch();
    const res = await api('/api/accounts/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        display_name, username, pin,
        avatar_color: regAvatarColor,
        avatar_url: crDraftAvatar,
        background_url: crDraftBg
      })
    });
    if (res.accounts) state.accounts = res.accounts;
    await finishAccountSwitch(`Welcome to Sango, ${display_name}!`, res.active_account?.id || '');
  } catch (err) { toast(err.message, true); }
};

// 4-Step Liquid Glass Onboarding Wizard
const OB_INTERESTS = ['Gaming', 'Vlogs', 'Podcasts', 'Tech', 'Cooking', 'Horror Games', 'Anime', 'Travel', 'Science', 'News', 'Comedy', 'Music'];
let obStep = 0;
let obData = { theme: 'washi', level: 'beginner', tracking_mode: 'builtin', daily_goal_minutes: 45, interests: ['Vlogs', 'Podcasts', 'Gaming'] };
function openOnboardingWizard() {
  obStep = 0;
  obData = {
    theme: userPrefs.theme || 'washi',
    level: 'beginner',
    tracking_mode: state.config?.tracking_mode || 'builtin',
    daily_goal_minutes: state.config?.daily_goal_minutes || 45,
    interests: ['Vlogs', 'Podcasts', 'Gaming']
  };
  renderOnboardingStep();
  $('#onboard-modal').hidden = false;
}
function renderOnboardingStep() {
  $$('#ob-dots .ob-dot').forEach((d, idx) => d.classList.toggle('on', idx === obStep));
  $('#ob-back').hidden = obStep === 0;
  $('#ob-next').textContent = obStep === 3 ? 'Start Immersing' : 'Continue';
  const body = $('#ob-body');
  const name = state.active_account?.display_name || 'there';
  if (obStep === 0) {
    body.innerHTML = `
      <div class="ob-head">
        <svg width="46" height="46" viewBox="0 0 64 64" fill="none" style="filter:drop-shadow(0 6px 18px rgba(251,113,133,.32))">
          <defs><linearGradient id="ob-sg" gradientUnits="userSpaceOnUse" x1="12" y1="12" x2="52" y2="52"><stop offset="0%" stop-color="#FFC6B8"/><stop offset="52%" stop-color="#FB7185"/><stop offset="100%" stop-color="#E11D48"/></linearGradient></defs>
          <path d="M49.3 27.0A18 18 0 1 1 37.0 14.7" stroke="url(#ob-sg)" stroke-width="5.2" stroke-linecap="round"/>
          <path d="M21.5 34.8C26 28.2 38 35.8 42.5 29.2" stroke="url(#ob-sg)" stroke-width="4.8" stroke-linecap="round"/>
          <circle cx="44.7" cy="19.3" r="3.3" fill="url(#ob-sg)"/>
        </svg>
        <h2>Welcome to Sango, ${esc(name)}</h2>
        <p>Your personal Japanese immersion desk. Pick your visual look to get started.</p>
      </div>
      <div class="ob-grid">
        ${[['washi','Porcelain Light','Crisp liquid glass'],['sumi','Midnight Ink','Crisp dark slate'],['split-flame','Split Flame','Violet & coral glow'],['matcha','Kyoto Matcha','Deep forest calm']].map(([id,lbl,sub]) =>
          `<button class="ob-opt${obData.theme === id ? ' on' : ''}" data-ob-theme="${id}"><strong>${lbl}</strong><span>${sub}</span></button>`
        ).join('')}
      </div>`;
  } else if (obStep === 1) {
    body.innerHTML = `
      <div class="ob-head">
        <h2>Your Japanese Level</h2>
        <p>Sango calibrates T+1 sentence highlighting and video recommendations around what you already know.</p>
      </div>
      <div class="ob-grid">
        ${[['starter','Just Starting','Fresh slate · build from zero'],['n4','Beginner (N5–N4)','Seed ~95 everyday core words'],['intermediate','Intermediate (N3–N2)','Seed ~200 core & daily words'],['advanced','Advanced (N1+)','Seed core + focus on native nuance']].map(([id,lbl,sub]) =>
          `<button class="ob-opt${obData.level === id ? ' on' : ''}" data-ob-lvl="${id}"><strong>${lbl}</strong><span>${sub}</span></button>`
        ).join('')}
      </div>`;
  } else if (obStep === 2) {
    body.innerHTML = `
      <div class="ob-head">
        <h2>Time Tracking</h2>
        <p>Track immersion streaks and watch stats natively inside Sango, or sync with Toggl Track.</p>
      </div>
      <div class="ob-grid">
        <button class="ob-opt${obData.tracking_mode === 'builtin' ? ' on' : ''}" data-ob-tm="builtin"><strong>Built-in Sango</strong><span>Zero setup · streaks, daily goal & word stats</span></button>
        <button class="ob-opt${obData.tracking_mode === 'toggl' ? ' on' : ''}" data-ob-tm="toggl"><strong>Toggl Track</strong><span>Sync sessions with your Toggl workspace</span></button>
      </div>
      <div style="display:flex;flex-direction:column;align-items:center;gap:8px;margin-bottom:4px">
        <span style="font-size:12px;font-weight:500;color:var(--muted)">Daily immersion goal</span>
        <div class="ob-stepper">
          <button class="ob-step-btn" id="ob-goal-m" title="Decrease 15 min">−</button>
          <span class="ob-step-val" id="ob-goal-val">${obData.daily_goal_minutes} min</span>
          <button class="ob-step-btn" id="ob-goal-p" title="Increase 15 min">+</button>
        </div>
      </div>`;
    $('#ob-goal-m').onclick = () => { obData.daily_goal_minutes = Math.max(15, obData.daily_goal_minutes - 15); $('#ob-goal-val').textContent = `${obData.daily_goal_minutes} min`; };
    $('#ob-goal-p').onclick = () => { obData.daily_goal_minutes = Math.min(360, obData.daily_goal_minutes + 15); $('#ob-goal-val').textContent = `${obData.daily_goal_minutes} min`; };
  } else {
    body.innerHTML = `
      <div class="ob-head">
        <h2>What do you enjoy watching?</h2>
        <p>Pick a few topics — Sango will build your Japanese ImmersionTube tabs around them.</p>
      </div>
      <div class="ob-chips">
        ${OB_INTERESTS.map(t => `<button class="ob-chip${obData.interests.includes(t) ? ' on' : ''}" data-ob-int="${esc(t)}">${esc(t)}</button>`).join('')}
      </div>`;
  }
}
$('#ob-body').addEventListener('click', e => {
  const th = e.target.closest('[data-ob-theme]');
  if (th) { obData.theme = th.dataset.obTheme; userPrefs.theme = obData.theme; applyTheme(obData.theme); renderOnboardingStep(); return; }
  const lv = e.target.closest('[data-ob-lvl]');
  if (lv) { obData.level = lv.dataset.obLvl; renderOnboardingStep(); return; }
  const tm = e.target.closest('[data-ob-tm]');
  if (tm) { obData.tracking_mode = tm.dataset.obTm; renderOnboardingStep(); return; }
  const ic = e.target.closest('[data-ob-int]');
  if (ic) {
    const val = ic.dataset.obInt;
    if (obData.interests.includes(val)) obData.interests = obData.interests.filter(x => x !== val);
    else obData.interests.push(val);
    renderOnboardingStep();
  }
});
$('#ob-back').onclick = () => { if (obStep > 0) { obStep--; renderOnboardingStep(); } };
async function completeOnboarding() {
  try {
    await api('/api/accounts/onboarding', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(obData)
    });
    $('#onboard-modal').hidden = true;
    ytCatFeeds.clear(); ytHomeData = null;
    await loadState();
    setTab('yt');
    toast('Sango is ready!');
  } catch (e) { toast(e.message, true); }
}
$('#ob-skip').onclick = completeOnboarding;
$('#ob-next').onclick = () => { if (obStep < 3) { obStep++; renderOnboardingStep(); } else completeOnboarding(); };

// Cloud Profile Sync (Cloudflare Worker + R2 union-merge for known words, history, progress & playlists)
$('#s-cloud-sync').onclick = async () => {
  const btn = $('#s-cloud-sync'); btn.disabled = true; btn.textContent = 'Syncing…';
  try {
    const res = await api('/api/cloud/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: $('#s-cloud-url').value.trim() || null,
        secret: $('#s-cloud-sec').value.trim() || null
      })
    });
    state.config = res.config;
    state.history = res.history || state.history;
    state.progress = res.progress || state.progress;
    state.playlists = res.playlists || state.playlists;
    state.stats = res.stats || state.stats;
    if (res.vocab) loadVocabFromState(res.vocab, res.vocab_rev);
    $('#s-cloud-sec').value = '';
    syncSettingsUI();
    renderAll();
    refreshVocabHighlights();
    toast('Cloud profile synced');
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.textContent = 'Sync'; }
};

// Theme swatch click persistence per account
$('#theme-row').addEventListener('click', e => {
  const sw = e.target.closest('[data-theme]');
  if (!sw) return;
  userPrefs.theme = sw.dataset.theme;
  applyTheme(userPrefs.theme);
  persistUserPrefs();
});

// Keyboard (including Shift+Hover trigger & 1/2/3/4 instant word tagging!)
// Global delegated lookup: EVERY .tok app-wide (Subtitles, YT, Word Map, AI, History) is lookup-able via click OR Shift+hover!
window.addEventListener('blur', () => { shiftHeld = false; });
window.addEventListener('focus', () => {
  if (shiftHeld && hoveredTokEl && hoveredTokEl.isConnected && (!popOpen || popAnchorEl !== hoveredTokEl)) {
    openDictPop(hoveredTokEl);
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) shiftHeld = false; });
document.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  lastPointerX = e.clientX; lastPointerY = e.clientY;
  shiftHeld = !!e.shiftKey;
  if (e.target && e.target.closest && e.target.closest('#dict-pop,#dict-sub-pop,#pip-dict-body')) return;
  const tok = e.target && e.target.closest ? e.target.closest('.tok') : null;
  if (tok) {
    hoveredTokEl = tok;
    if (e.shiftKey) openDictPop(tok, e);
  }
});
// Works even BEFORE clicking back into an unfocused window: every pointermove carries OS e.shiftKey!
document.addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  lastPointerX = e.clientX; lastPointerY = e.clientY;
  shiftHeld = !!e.shiftKey;
  if (e.target && e.target.closest && e.target.closest('#dict-pop,#dict-sub-pop,#pip-dict-body')) return;
  const tok = e.target && e.target.closest ? e.target.closest('.tok') : null;
  if (tok) {
    hoveredTokEl = tok;
    if (e.shiftKey) {
      if (!popOpen || popAnchorEl !== tok) {
        openDictPop(tok, e);
      } else {
        const surfChars = [...(tok.dataset.surf || tok.dataset.word || '')].length;
        if (surfChars > 1) {
          const nextOff = Math.min(getClickedCharOffset(tok, e), surfChars - 1);
          if (nextOff !== popCharOff) openDictPop(tok, e);
        }
      }
    }
  } else if (hoveredTokEl && !(e.target && e.target.closest && e.target.closest('#dict-pop,#dict-sub-pop,#pip-dict-body'))) {
    hoveredTokEl = null;
  }
}, { passive: true });
document.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  if (e.target && e.target.closest && e.target.closest('#dict-pop,#dict-sub-pop,#pip-dict-body')) return;
  const tok = e.target && e.target.closest ? e.target.closest('.tok') : null;
  if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
  if (tok && hoveredTokEl === tok) {
    hoveredTokEl = null;
    if (popOpen) scheduleCloseDictPop();
  }
});
document.addEventListener('click', e => {
  if (typeof hasActiveTextSelection === 'function' && hasActiveTextSelection()) return;
  if (e.target.closest('[data-cal-yes],[data-cal-no],[data-seek-cue],[data-mine-cue],[data-chain-cue],[data-pop-mine],[data-fs-mine],#pip-mine,#dict-pop,#dict-sub-pop,.cmp-word-box')) return;
  // Click-to-lookup is for token chips in Vocab and History (subtitles & Word Overlap use click=toggle Known, Shift=dictionary!)
  const tok = e.target.closest('#v-ai .tok, #home-profile-sec .tok, .h-word-chip.tok');
  if (tok) { openDictPop(tok); }
});

// Phase C: Holding Shift while finishing a drag-selection anywhere in Sango triggers Direct-to-Define immediately!
document.addEventListener('mouseup', e => {
  if (!(e.shiftKey || shiftHeld)) return;
  if (e.target && e.target.closest && e.target.closest('#dict-pop, #dict-sub-pop')) return;
  requestAnimationFrame(() => {
    if (typeof getActiveJapaneseSelection === 'function' && typeof openDictPopForSelection === 'function') {
      const selInfo = getActiveJapaneseSelection();
      if (selInfo) openDictPopForSelection(selInfo);
    }
  });
});

document.addEventListener('keydown', e => {
  if (e.key === 'Shift') {
    shiftHeld = true;
    // Phase C: Arbitrary Character Selection + Shift overrides Layer 1 token boundaries on demand!
    if (typeof getActiveJapaneseSelection === 'function' && typeof openDictPopForSelection === 'function') {
      const selInfo = getActiveJapaneseSelection();
      if (selInfo) {
        openDictPopForSelection(selInfo);
        return;
      }
    }
    if (typeof hoveredMonoTokEl !== 'undefined' && hoveredMonoTokEl && hoveredMonoTokEl.isConnected) {
      openSubDictPop(hoveredMonoTokEl, false);
      return;
    }
    if (hoveredTokEl) openDictPop(hoveredTokEl);
    return;
  }
  const isTextInputEl = el => {
    if (!el) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const tp = String(el.type || 'text').toLowerCase();
      return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(tp);
    }
    return false;
  };
  const typing = isTextInputEl(e.target) || isTextInputEl(document.activeElement);
  if (e.altKey && e.key === '1') { e.preventDefault(); selectedAnimeId = null; setTab('anime'); return; }
  if (e.altKey && e.key === '2') { e.preventDefault(); setTab('yt'); return; }
  if (e.altKey && e.key === '3') { e.preventDefault(); setTab('books'); return; }
  if (e.altKey && e.key === '4') { e.preventDefault(); setTab('vocab'); return; }
  if (e.altKey && e.key === '5') { e.preventDefault(); setTab('cards'); return; }
  if (e.altKey && e.key === '6') { e.preventDefault(); setTab('compare'); return; }
  if (e.key === 'Escape') {
    if (typeof exitPseudoFullscreen === 'function' && exitPseudoFullscreen()) return;
    if ($('#cr-crop-modal') && !$('#cr-crop-modal').hidden) { closeProfileCropper(); return; }
    if ($('#ep-syn-pop') && !$('#ep-syn-pop').hidden) { closeEpisodeSynopsisPop(); return; }
    if ($('#sub-ep-pop') && !$('#sub-ep-pop').hidden) { closeSubEpPop(); return; }
    if (!$('#sub-gear-pop').hidden) { closeSubGearPop(); return; }
    if (!$('#fb-modal').hidden) { $('#fb-modal').hidden = true; return; }
    if (!$('#acct-modal').hidden) {
      if (crActiveStage === 'pin' && pendingPinPurpose === 'engine') {
        pendingLoginAcctId = null;
        pendingPinPurpose = 'login';
        pendingEnginePinOnSuccess = null;
        closeAccountsGateAnimated();
      } else if (crActiveStage === 'pin' || crActiveStage === 'edit') {
        const active = state.active_account || (state.accounts || [])[0];
        setCrBackdrop(active?.background_url || CR_DEFAULT_BG);
        transitionCrStage('pick');
      } else if (!acctWelcomeMode) {
        closeAccountsGateAnimated();
      }
      return;
    }
    if (!$('#onboard-modal').hidden) { $('#onboard-modal').hidden = true; return; }
    if (typeof subPopOpen !== 'undefined' && subPopOpen) { closeSubDictPop(); return; }
    if (popOpen) { closeDictPop(true); return; }
    if (synStage > 0) { setSynopsisStage(0); return; }
    if (curTab === 'cards' && cardReturnTab && !typing) {
      returnFromCardStudio();
      return;
    }
    if (curTab === 'yt-play') { clearInterval(ytPollTimer); setTab('yt'); return; }
    if (curTab === 'wordmap') { setTab(wmReturnTab); return; }
    if (curTab === 'subs') { setTab(lastNonSubTab); return; }
    if (curTab === 'anime' && selectedAnimeId) { selectedAnimeId = null; renderAnimeView(); return; }
    if ($('#engine-import-modal') && !$('#engine-import-modal').hidden) { $('#engine-import-modal').hidden = true; return; }
    $('#add-modal').hidden = true; $('#bulk-modal').hidden = true; return;
  }
  if (typing) return;
  // Instant 1/2/3/4 tagging for active lookup or hovered word
  const activeWord = (typeof subPopOpen !== 'undefined' && subPopOpen && subPopWord)
    ? ((subPopData && subPopData[0] && subPopData[0].word) || subPopWord)
    : (popOpen ? getActivePopWord() : (hoveredTokEl ? hoveredTokEl.dataset.word : ''));
  if ((curTab === 'subs' || curTab === 'wordmap' || curTab === 'yt-play' || curTab === 'ai' || isVocabPlaygroundVisible() || (typeof subPopOpen !== 'undefined' && subPopOpen)) && activeWord && !e.altKey && !e.ctrlKey) {
    const tagAndRefresh = (st) => {
      e.preventDefault();
      setWordStatus(activeWord, st);
      if (typeof subPopOpen !== 'undefined' && subPopOpen) {
        if (typeof renderSubDictPop === 'function') renderSubDictPop();
        if (popOpen && typeof renderDictPop === 'function') renderDictPop();
      }
    };
    if (e.key === '1' || e.key === '!') { tagAndRefresh('known'); return; }
    if (e.key === '2' || e.key === '@') { tagAndRefresh('learning'); return; }
    if (e.key === '3' || e.key === '#') { tagAndRefresh('unknown'); return; }
    if (e.key === '4' || e.key === '$') { tagAndRefresh('ignore'); return; }
  }
  // Ctrl + ←/→ OR Shift + ←/→ (macOS-safe, since macOS Mission Control steals Ctrl+Arrows!):
  // snap previous or next subtitle directly to the current playhead!
  const isArrowL = e.key === 'ArrowLeft' || e.code === 'ArrowLeft';
  const isArrowR = e.key === 'ArrowRight' || e.code === 'ArrowRight';
  const hasSubCues = (curTab === 'subs' && subCues.length > 0)
    || (curTab === 'yt-play' && ytCues.length > 0)
    || (activeMediaSource === 'local' && subCues.length > 0)
    || (activeMediaSource === 'yt' && ytCues.length > 0);
  const hasAnyPlayer = hasSubCues
    || (curTab === 'subs' && !!currentTrack)
    || (curTab === 'yt-play' && !!ytCurrentVideo)
    || (activeMediaSource === 'local' && !!currentTrack)
    || (activeMediaSource === 'yt' && !!ytCurrentVideo);
  if ((e.ctrlKey || e.shiftKey) && !e.metaKey && !e.altKey && (isArrowL || isArrowR)) {
    if (hasSubCues && typeof snapSubtitleToPlayhead === 'function') {
      e.preventDefault();
      e.stopPropagation();
      snapSubtitleToPlayhead(isArrowL ? -1 : 1);
      return;
    }
  }
  // Subtitle package stepping (A / D and ArrowLeft / ArrowRight) & 1-key Card Mining (C)
  if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
    if (hasAnyPlayer && (e.key === 'a' || e.key === 'A' || isArrowL)) {
      e.preventDefault();
      stepSubtitleCue(-1);
      return;
    }
    if (hasAnyPlayer && (e.key === 'd' || e.key === 'D' || isArrowR)) {
      e.preventDefault();
      stepSubtitleCue(1);
      return;
    }
    if (e.key === 'c' || e.key === 'C') {
      if (popOpen && popWord) {
        e.preventDefault();
        mineDictLookup($('#dict-pop [data-pop-mine]') || $('#pip-dict-body [data-pop-mine]'));
        return;
      }
      if (hasSubCues) {
        e.preventDefault();
        const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
        const fsBtn = isFs ? (document.fullscreenElement || document.webkitFullscreenElement).querySelector('[data-fs-mine]') : null;
        mineActiveSubtitle(null, fsBtn);
        return;
      }
    }
  }
  if (curTab === 'yt-play') {
    if (e.code === 'Space') { e.preventDefault(); ytAdapter.toggle(); return; }
    if (e.key === 'f' || e.key === 'F') { e.preventDefault(); togglePlayerFullscreen('yt'); return; }
    if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      if (document.fullscreenElement || document.webkitFullscreenElement || document.body.classList.contains('sangos-on')) toggleFsTrace();
      else toggleYtRail();
      return;
    }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); toggleYtRail(); return; }
    if (e.key === 's' || e.key === 'S') {
      if (document.fullscreenElement) { toggleFsSubs(); return; }
      toggleYtSubs(); return;
    }
    if (e.key === 'j' || e.key === 'J') { ytAdapter.seek(ytAdapter.getTime() - 10); return; }
    if (e.key === 'l' || e.key === 'L') { ytAdapter.seek(ytAdapter.getTime() + 10); return; }
  }
  if (curTab === 'subs') {
    if (e.key === 'f' || e.key === 'F') { if (isVideoFilename(currentTrack?.ep?.filename) && !localAudioOnly) { e.preventDefault(); togglePlayerFullscreen('local'); } return; }
    if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      if (document.fullscreenElement || document.webkitFullscreenElement || document.body.classList.contains('sangos-on')) toggleFsTrace();
      else toggleLocalRail();
      return;
    }
    if (e.key === 'r' || e.key === 'R' || e.key === 'e' || e.key === 'E') { e.preventDefault(); toggleSubEpPop($('#lc-eps')); return; }
    if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      if (document.fullscreenElement) { toggleFsSubs(); return; }
      toggleLocalSubs(); return;
    }
  }
  if (e.code === 'Space') {
    if (activeMediaSource === 'yt' && ytCurrentVideo) { e.preventDefault(); ytAdapter.toggle(); setTimeout(renderDock, 120); }
    else if (activeMediaSource === 'local' && currentTrack) { e.preventDefault(); togglePlayPause(); }
  }
  else if (e.key === 's' || e.key === 'S') { toggleSubsTab(); }
  else if (e.key === 'j' || e.key === 'J') {
    if (activeMediaSource === 'yt' && ytCurrentVideo) ytAdapter.seek(ytAdapter.getTime() - 10);
    else if (activeMediaSource === 'local' && currentTrack) audio.currentTime = Math.max(0, audio.currentTime - 10);
  }
  else if (e.key === 'l' || e.key === 'L') {
    if (activeMediaSource === 'yt' && ytCurrentVideo) ytAdapter.seek(ytAdapter.getTime() + 10);
    else if (activeMediaSource === 'local' && currentTrack) audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 10);
  }
  else if (e.key === 'n' || e.key === 'N') { if (activeMediaSource === 'local' && currentTrack) playQueueIndex(queueIdx + 1); }
  else if (e.key === 'p' || e.key === 'P') { if (activeMediaSource === 'local' && currentTrack) playQueueIndex(queueIdx - 1); }
});
document.addEventListener('keyup', e => {
  if (e.key === 'Shift') {
    shiftHeld = false;
    if (popOpen) scheduleCloseDictPop();
    if ($('#sub-scroll')?._syncInspect) $('#sub-scroll')._syncInspect(false);
    if ($('#yt-scroll')?._syncInspect) $('#yt-scroll')._syncInspect(false);
  }
});

