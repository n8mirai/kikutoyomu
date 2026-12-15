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

function renderDmGrammarHtml(g) {
  const pat = String((g && g.pattern) || '');
  const reading = String((g && g.reading) || '');
  const hasSep = !!(reading && reading !== pat && reading !== pat.replace(/^[〜～]+/, ''));
  const jlpt = String((g && g.jlpt) || '').trim();
  const structure = String((g && g.structure) || '').trim();
  return `
    <div class="dm-word-bubble dm-grammar-bubble">
      <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
        <span style="font-family:var(--font-jp);font-size:17.5px;font-weight:700;color:var(--text)">${esc(pat)}</span>
        ${hasSep ? `<span style="font-family:var(--font-jp);font-size:12px;color:var(--muted)">${esc(reading)}</span>` : ''}
        ${jlpt ? `<span style="font-size:10px;font-weight:700;letter-spacing:.05em;color:var(--faint);text-transform:uppercase">${esc(jlpt)}</span>` : ''}
      </div>
      ${g && g.meaning ? `<div style="font-size:12.5px;color:var(--muted);line-height:1.48">${esc(g.meaning)}</div>` : ''}
      ${structure ? `<div style="font-family:var(--font-jp);font-size:11px;color:var(--faint)">${esc(structure)}</div>` : ''}
      <div class="dm-word-foot">
        <span style="font-size:10px;color:var(--faint)">Grammar point</span>
        <button type="button" class="dm-word-dict-btn" data-dm-open-grammar="${esc((g && g.id) || '')}">Grammar ↗</button>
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

