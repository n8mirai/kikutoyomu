function renderDmClickableJpText(rawText, tokens = null) {
  const s = String(rawText || '');
  const jpRe = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;
  if (!jpRe.test(s)) return esc(s);
  const puncRe = /^[\s\p{P}\p{S}「」『』（）()【】\[\]〈〉《》〔〕｛｝{}。、・！？…―ー〜～.,!?:;"'`]+$/u;
  const ctx = s.slice(0, 60);
  // Primary SSoT path: Sango's Rust Sudachi Japanese Brain tokens (100% parity with Subtitle Player!)
  if (Array.isArray(tokens) && tokens.length) {
    return tokens.map(tk => {
      const surf = String(tk.surface || '');
      if (!surf) return '';
      if (surf === '\n') return '<br>';
      if (tk.pos === '記号' || puncRe.test(surf) || !jpRe.test(surf)) return esc(surf);
      const word = String(tk.lemma || surf);
      return `<span class="tok" data-word="${esc(word)}" data-surf="${esc(surf)}" data-pos="${esc(tk.pos || '')}" data-ctx="${esc(ctx)}" data-autoign="${tk.ignore ? '1' : '0'}">${esc(surf)}</span>`;
    }).join('');
  }
  return segmentJapanese(s).map(seg => {
    const t = seg.segment || '';
    if (!seg.isWordLike || puncRe.test(t) || !jpRe.test(t)) return esc(t);
    return `<span class="tok" data-word="${esc(t)}" data-surf="${esc(t)}" data-pos="" data-ctx="${esc(ctx)}" data-autoign="0">${esc(t)}</span>`;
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
  const peerRk = getAccountRank(peer, Number(peerAcct?.known_count ?? peer.known_count ?? 0));
  const peerRkTip = formatRankPillarsTooltip(peerRk);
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
          <span class="rank-pill" style="--rk-c:${peerRk.color};font-size:10px;padding:1px 7px"${peerRkTip ? ` title="${esc(peerRkTip)}"` : ''}>${esc(peerRk.full_title)}</span>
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
    const isRich = !!(m.game || m.draw_game || m.poker_game || m.card || m.content || m.word || m.grammar);
    return `
      <div class="dm-row ${isMe ? 'me' : 'them'}${(m.game || m.draw_game || m.poker_game) ? ' game-row' : ''}${isRich ? ' rich-row' : ''}" data-dm-msg-id="${esc(m.id)}">
        ${m.game ? renderDmGameHtml(m, meAcct, peer) : ''}
        ${m.draw_game ? renderDmDrawGameHtml(m, meAcct, peer) : ''}
        ${m.poker_game ? renderDmPokerGameHtml(m, meAcct, peer) : ''}
        ${m.card ? renderDmCardHtml(m.card, isMe, m.from_account) : ''}
        ${m.content ? renderDmContentHtml(m.content) : ''}
        ${m.word ? renderDmWordHtml(m.word) : ''}
        ${m.grammar ? renderDmGrammarHtml(m.grammar) : ''}
        ${m.text ? `<div class="dm-bubble">${renderDmClickableJpText(m.text, m.text_tokens)}</div>` : ''}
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
      if (isFrChatVisible()) renderDmsView();
    }
    return true;
  } catch (e) { toast(e.message || 'Send failed', true); return false; }
}

// ============================================================================
// NATIVE LIQUID GLASS FLOATING POPOVER POSITIONER (#dm-share-pop & #party-pop)
// Cleanly anchors beside/above/below originating button, strictly clamped inside viewport.
// ============================================================================
function placeGlassPopoverNear(pop, anchorEl, opts = {}) {
  if (!pop || !anchorEl || !anchorEl.isConnected) return null;
  const r = anchorEl.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = 12;
  const gap = opts.gap || 10;
  const popW = Math.min(vw - pad * 2, pop.offsetWidth || opts.fallbackW || 236);
  const popH = Math.min(vh - pad * 2, pop.offsetHeight || opts.fallbackH || 220);

  let left = r.left + r.width / 2 - popW / 2;
  let top = r.bottom + gap;

  if (opts.preferSide === 'right' && r.right + gap + popW <= vw - pad) {
    left = r.right + gap;
    top = r.top + r.height / 2 - popH / 2;
  } else if (opts.preferSide === 'above' || r.bottom + gap + popH > vh - pad) {
    if (r.top - gap - popH >= pad) {
      top = r.top - gap - popH;
    } else if (r.right + gap + popW <= vw - pad) {
      left = r.right + gap;
      top = Math.max(pad, Math.min(vh - pad - popH, r.top));
    } else if (r.left - gap - popW >= pad) {
      left = r.left - gap - popW;
      top = Math.max(pad, Math.min(vh - pad - popH, r.top));
    }
  }

  left = Math.max(pad, Math.min(vw - pad - popW, Math.round(left)));
  top = Math.max(pad, Math.min(vh - pad - popH, Math.round(top)));
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  return { rect: r, left, top };
}

let dmShareScrollBound = false;
let dmShareStartRect = null;

function onDmShareScroll() {
  const pop = $('#dm-share-pop');
  if (!pop || pop.hidden) { unbindDmShareScroll(); return; }
  const anchor = pop._anchor;
  if (!anchor || !anchor.isConnected) { closeDmSharePop(false); return; }
  const placed = placeGlassPopoverNear(pop, anchor, { fallbackW: 220 });
  if (!placed || !dmShareStartRect) { closeDmSharePop(false); return; }
  const dy = Math.abs(placed.rect.top - dmShareStartRect.top);
  const dx = Math.abs(placed.rect.left - dmShareStartRect.left);
  if (dy > 28 || dx > 28 || placed.rect.top < 10 || placed.rect.bottom > window.innerHeight - 10) {
    closeDmSharePop(false);
  }
}
function bindDmShareScroll() {
  if (dmShareScrollBound) return;
  dmShareScrollBound = true;
  window.addEventListener('scroll', onDmShareScroll, { capture: true, passive: true });
  window.addEventListener('resize', onDmShareScroll, { passive: true });
}
function unbindDmShareScroll() {
  if (!dmShareScrollBound) return;
  dmShareScrollBound = false;
  window.removeEventListener('scroll', onDmShareScroll, { capture: true });
  window.removeEventListener('resize', onDmShareScroll);
}

function closeDmSharePop(_animated = false) {
  const pop = $('#dm-share-pop');
  unbindDmShareScroll();
  dmShareStartRect = null;
  if (!pop) return;
  pop.hidden = true;
  pop._anchor = null;
}

function openDmSharePop(anchorEl, payload, label = 'item') {
  const pop = $('#dm-share-pop');
  if (!pop || !anchorEl) return;
  const meId = state.active_account?.id || activeClientAccountId;
  const peers = (state.accounts || []).filter(a => a.id !== meId);
  if (!peers.length) { toast('Create another profile first to share in DMs', true); return; }
  if (!pop.hidden && pop._anchor === anchorEl) {
    closeDmSharePop();
    return;
  }
  if (typeof closePartyPop === 'function') closePartyPop();

  pop._anchor = anchorEl;
  dmSharePopPayload = { payload, label };

  const rows = peers.map(p => {
    const nm = p.display_name || p.username || 'Friend';
    const st = typeof formatPresenceStatus === 'function' ? formatPresenceStatus(p.id) : { dot: '' };
    const col = p.avatar_color || '#6366F1';
    const face = p.avatar_url
      ? `<img src="${esc(p.avatar_url)}" alt="">`
      : esc(((nm || '?')[0] || '?').toUpperCase());
    return `
      <button type="button" class="dm-share-opt" data-share-to="${esc(p.id)}" data-share-name="${esc(nm)}">
        <span class="dm-share-av" style="background:${esc(col)}">${face}${st.dot ? `<span class="dm-share-dot ${esc(st.dot)}"></span>` : ''}</span>
        <span class="dm-share-name">${esc(nm)}</span>
        <span class="dm-share-go">Send</span>
      </button>`;
  });
  if (peers.length > 1) {
    rows.push(`
      <button type="button" class="dm-share-opt dm-share-all" data-share-to="__all__" data-share-name="Everyone (${peers.length})">
        <span class="dm-share-av" style="background:linear-gradient(155deg,rgba(255,255,255,.26),rgba(99,102,241,.72))">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        </span>
        <span class="dm-share-name">Everyone (${peers.length})</span>
        <span class="dm-share-go">All</span>
      </button>`);
  }

  pop.innerHTML = `
    <div class="dm-share-hd">
      <span>Share ${esc(label)}</span>
      <button type="button" class="dm-share-x" data-share-close="1" aria-label="Close">✕</button>
    </div>
    ${rows.join('')}`;
  pop._openedAt = performance.now();
  pop.hidden = false;
  const placed = placeGlassPopoverNear(pop, anchorEl, { fallbackW: 224 });
  dmShareStartRect = placed ? placed.rect : null;
  bindDmShareScroll();
}

if ($('#dm-share-pop')) {
  $('#dm-share-pop').addEventListener('click', async e => {
    e.stopPropagation();
    if (e.target.closest('[data-share-close]')) {
      closeDmSharePop();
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
    closeDmSharePop();
    const ok = await sendDmPayload({ text: '', ...savedPayload.payload }, recips);
    if (ok) toast(`Sent ${savedPayload.label} to ${btn.dataset.shareName} ✓`);
  });
}
const dismissDmShareOutside = e => {
  const pop = $('#dm-share-pop');
  if (!pop || pop.hidden) return;
  if (performance.now() - (pop._openedAt || 0) < 180) return;
  if (pop.contains(e.target)) return;
  if (pop._anchor && pop._anchor.contains(e.target)) return;
  closeDmSharePop();
};
document.addEventListener('pointerdown', dismissDmShareOutside, { capture: true, passive: true });
document.addEventListener('click', dismissDmShareOutside);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeDmSharePop();
    if (typeof closePartyPop === 'function') closePartyPop();
  }
});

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

