/**
 * Tier 2: Backend API Contracts, Linguistic Truth & Data Integrity
 * 100% read-only / non-destructive against live user profiles!
 */
import { httpRaw } from '../lib/http.mjs';

const UNIVERSAL_IGNORED_PARTICLES = new Set([
  'は', 'が', 'を', 'に', 'の', 'で', 'と', 'も', 'へ', 'から', 'まで',
  'です', 'ます', 'だ', 'た', 'て', 'れる', 'られる', 'せる', 'させる',
  'よ', 'ね', 'か', 'わ', 'ぞ', 'ぜ',
]);

export async function runApiContractsSuite(ctx) {
  const { baseUrl, tunnelUrl, reporter } = ctx;
  reporter.beginTier('api', 'Backend API Contracts, Linguistic Truth & Isolation');

  // 1. Local & Tunnel reachability
  const stRes = await httpRaw(`${baseUrl}/api/state`);
  const st = stRes.json;
  reporter.check(
    'GET /api/state HTTP 200 + gzip + valid schema',
    stRes.status === 200 && stRes.enc === 'gzip' && Array.isArray(st?.library) && Array.isArray(st?.accounts),
    `HTTP ${stRes.status}, ${stRes.enc}, ${(stRes.wireBytes / 1024).toFixed(1)} KB, library=${st?.library?.length ?? 0}`,
  );

  if (tunnelUrl) {
    try {
      const tr = await httpRaw(`${tunnelUrl}/api/accounts`, { timeoutMs: 10000 });
      reporter.check(
        'Cloudflare public tunnel HTTP 200',
        tr.status === 200 && Array.isArray(tr.json?.accounts),
        `${tunnelUrl} -> HTTP ${tr.status} (${tr.ms.toFixed(0)}ms)`,
      );
    } catch (e) {
      reporter.check('Cloudflare public tunnel HTTP 200', false, e.message);
    }
  } else {
    reporter.skip('Cloudflare public tunnel HTTP 200', '--tunnel=off');
  }

  // 2. Static asset gzip pre-compression
  for (const [label, p] of [
    ['HTML / gzip', '/'],
    ['Vendor Three.js gzip', '/vendor/three.module.min.js'],
    ['3D Oni Mask bin gzip', '/assets/oni_mask.bin'],
  ]) {
    const r = await httpRaw(`${baseUrl}${p}`);
    reporter.check(
      label,
      r.status === 200 && r.enc === 'gzip' && r.wireBytes > 1000,
      `HTTP ${r.status}, ${r.enc}, ${(r.wireBytes / 1024).toFixed(1)} KB wire / ${(r.rawBytes / 1024).toFixed(1)} KB raw`,
    );
  }

  // 3. Japanese Tokenizer & Deinflection Truth
  const tok1 = await httpRaw(`${baseUrl}/api/tokenize`, {
    method: 'POST',
    body: { text: 'みましょうさっき書いたピースサインとは' },
  });
  const miTok = (tok1.json?.tokens || []).find(t => t.surface === 'みましょう');
  reporter.check(
    'Tokenizer: pure-kana みましょう -> primary headword 見る',
    tok1.status === 200 && miTok?.lemma === '見る',
    `lemma=${miTok?.lemma ?? 'missing'}`,
  );

  const tok2 = await httpRaw(`${baseUrl}/api/tokenize`, {
    method: 'POST',
    body: { text: '確かにそうかもしれない' },
  });
  const surfs2 = (tok2.json?.tokens || []).map(t => t.surface);
  const kamoTok = (tok2.json?.tokens || []).find(t => t.surface === 'かもしれない');
  reporter.check(
    'Tokenizer: 確かにそうかもしれない -> そう + かもしれない (ignored)',
    tok2.status === 200 && !surfs2.includes('そうか') && surfs2.includes('そう') && kamoTok?.ignore === true,
    `tokens=${surfs2.join(' | ')}`,
  );

  // 4. Dictionary & Monolingual 100%-Understood Truth Invariant
  const monoProbes = ['食べる', 'さっぱり', '経験', '詮索', '気掛かり'];
  let monoTotalGroups = 0;
  let monoViolations = [];
  for (const w of monoProbes) {
    const dr = await httpRaw(`${baseUrl}/api/dict?q=${encodeURIComponent(w)}`);
    const entries = dr.json?.entries || [];
    for (const e of entries) {
      for (const mg of (e.mono_groups || [])) {
        monoTotalGroups++;
        // Primary displayed sense (def_tokens[0]) is what comp_pct scores (extra senses stay collapsed under Show More)
        const primaryLine = Array.isArray(mg.def_tokens) ? mg.def_tokens[0] : null;
        if (mg.comp_pct >= 100 && Array.isArray(primaryLine)) {
          for (const tk of primaryLine) {
            if (tk.annotation || tk.ignore) continue;
            const stVal = tk.status || '';
            if (stVal && stVal !== 'known' && stVal !== 'ignored') {
              monoViolations.push(`${w}[${mg.name || '?'}]: "${tk.surface || tk.lemma}" is ${stVal} yet comp_pct=${mg.comp_pct}`);
            }
          }
        }
      }
    }
  }
  reporter.check(
    'Monolingual truth: NEVER claims 100% understood when a definition token is unknown',
    monoTotalGroups > 0 && monoViolations.length === 0,
    monoViolations.length ? monoViolations.slice(0, 2).join(' ; ') : `verified ${monoTotalGroups} monolingual groups across ${monoProbes.length} words`,
  );

  // Dictionary search (JP + EN), detail, examples (hit + miss)
  const sJp = await httpRaw(`${baseUrl}/api/dict/search?q=${encodeURIComponent('食')}`);
  const sEn = await httpRaw(`${baseUrl}/api/dict/search?q=mountain`);
  const det = await httpRaw(`${baseUrl}/api/dict/detail?word=${encodeURIComponent('経験')}`);
  const exHit = await httpRaw(`${baseUrl}/api/dict/examples?word=${encodeURIComponent('食べる')}`);
  const exMiss = await httpRaw(`${baseUrl}/api/dict/examples?word=${encodeURIComponent('詮索')}`);
  reporter.check(
    'Dictionary search (JP + EN), detail & examples endpoints',
    sJp.status === 200 && (sJp.json?.results?.length > 0 || sJp.json?.entries?.length > 0) &&
    sEn.status === 200 && (sEn.json?.results?.length > 0 || sEn.json?.entries?.length > 0) &&
    det.status === 200 && exHit.status === 200 && exMiss.status === 200,
    `JP=${(sJp.json?.results || sJp.json?.entries || []).length} EN=${(sEn.json?.results || sEn.json?.entries || []).length} exHit=${(exHit.json?.examples || []).length}`,
  );

  const [selection, infix] = await Promise.all([
    httpRaw(`${baseUrl}/api/dict?q=${encodeURIComponent('わけじゃない')}&exact_sel=1`),
    httpRaw(`${baseUrl}/api/dict/search?q=${encodeURIComponent('書館')}`),
  ]);
  reporter.check(
    'Exact grammar selection and sparse kanji infix search',
    selection.status === 200 && selection.json?.grammar_match?.grammar_id === 'g_wake_ja_nai' &&
    infix.status === 200 && infix.json?.results?.some(e => e.word === '図書館'),
    `grammar=${selection.json?.grammar_match?.grammar_id}, results=${infix.json?.results?.length}`,
  );

  // Known Words Pagination Contract (infinite scroll must reach beyond first 50 words)
  const [knP1, knP2] = await Promise.all([
    httpRaw(`${baseUrl}/api/dict/search?filter=known&limit=40&offset=0`),
    httpRaw(`${baseUrl}/api/dict/search?filter=known&limit=40&offset=40`),
  ]);
  const kn1Words = new Set((knP1.json?.results || []).map(r => r.word));
  const kn2Words = (knP2.json?.results || []).map(r => r.word);
  const kn2Unique = kn2Words.filter(w => !kn1Words.has(w)).length;
  const knTotal = Number(knP1.json?.total || 0);
  const knPaginationOk = knP1.status === 200 && knP2.status === 200
    && typeof knP1.json?.has_more === 'boolean'
    && (knTotal <= 40 ? true : (knP1.json?.has_more === true && kn2Unique > 0));
  reporter.check(
    'Dictionary Known tab pagination (offset + total + has_more beyond 50 words)',
    knPaginationOk,
    `total=${knTotal}, p1=${kn1Words.size}, p2_new=${kn2Unique}, has_more=${knP1.json?.has_more}`,
  );

  // 5. Single-Source-of-Truth Known-Word Space & Flex Hygiene (ZERO universal ignored particles!)
  const accounts = st?.accounts || [];
  const peer = accounts.find(a => a.id !== 'default' && (a.username === 'schoenin' || a.id.includes('schoenin'))) || accounts.find(a => a.id !== 'default');
  if (peer) {
    const cmpRes = await httpRaw(`${baseUrl}/api/compare?with=${encodeURIComponent(peer.id)}`);
    const ov = cmpRes.json?.overlap || {};
    const buckets = [
      ['only_me', ov.only_me || []],
      ['only_them', ov.only_them || []],
      ['shared_known', ov.shared_known || []],
    ];
    const badWords = [];
    for (const [bName, arr] of buckets) {
      for (const item of arr) {
        const w = typeof item === 'string' ? item : (item.word || item.lemma || '');
        if (UNIVERSAL_IGNORED_PARTICLES.has(w)) badWords.push(`${bName}:${w}`);
      }
    }
    reporter.check(
      'Known-Word SSoT & Flex: zero universal ignored grammar particles (は/の/が/です...)',
      cmpRes.status === 200 && badWords.length === 0,
      badWords.length
        ? `leaked: ${badWords.slice(0, 6).join(', ')}`
        : `peer=${peer.display_name || peer.username}, only_me=${ov.only_me_count ?? 0}, only_them=${ov.only_them_count ?? 0}, shared=${ov.shared_known_count ?? 0}`,
    );

    // Multi-account security boundary: non-owner MUST be denied host AnkiConnect proxy
    const ankiDeny = await httpRaw(`${baseUrl}/api/anki/proxy?acct=${encodeURIComponent(peer.id)}`, {
      method: 'POST',
      body: { url: 'http://127.0.0.1:8765', payload: { action: 'version', version: 6 } },
    });
    reporter.check(
      'Security boundary: non-owner blocked from host /api/anki/proxy (HTTP 403)',
      ankiDeny.status === 403,
      `acct=${peer.id} -> HTTP ${ankiDeny.status}`,
    );
  }

  // 6. Arena Monday–Sunday Week Window, Continuity & Earliest-History Clamp
  const arena0 = await httpRaw(`${baseUrl}/api/arena`);
  const wk0 = arena0.json?.week;
  const startDow = wk0?.start ? new Date(`${wk0.start}T00:00:00Z`).getUTCDay() : -1;
  const endDow = wk0?.end ? new Date(`${wk0.end}T00:00:00Z`).getUTCDay() : -1;
  reporter.check(
    'Arena week contract: Monday–Sunday window + 8-point connected series (Sun carry-in + 7d)',
    arena0.status === 200 &&
    startDow === 1 &&
    endDow === 0 &&
    wk0?.total_days === 7 &&
    wk0?.can_next === false &&
    Array.isArray(arena0.json?.series_dates) &&
    arena0.json.series_dates.length === 8,
    `label="${wk0?.label}", start=${wk0?.start} (Mon=${startDow === 1}), end=${wk0?.end} (Sun=${endDow === 0}), min_offset=${wk0?.min_offset}`,
  );

  const minOff = typeof wk0?.min_offset === 'number' ? wk0.min_offset : 0;
  const arenaMin = await httpRaw(`${baseUrl}/api/arena?week_offset=${minOff}`);
  const arenaPastClamp = await httpRaw(`${baseUrl}/api/arena?week_offset=${minOff - 5}`);
  reporter.check(
    'Arena week clamp: stops cleanly at earliest history (can_prev=false & clamps past min_offset)',
    arenaMin.status === 200 &&
    arenaMin.json?.week?.can_prev === false &&
    arenaPastClamp.status === 200 &&
    arenaPastClamp.json?.week?.offset === minOff &&
    arenaPastClamp.json?.week?.can_prev === false,
    `min_offset=${minOff} -> label="${arenaMin.json?.week?.label}", clamped(${minOff - 5})->offset=${arenaPastClamp.json?.week?.offset}`,
  );

  // Verify week-to-week continuity if at least 1 previous week exists
  if (minOff <= -1) {
    const arenaPrev = await httpRaw(`${baseUrl}/api/arena?week_offset=-1`);
    const u0 = (arena0.json?.users || []).find(u => u.id === 'default');
    const uPrev = (arenaPrev.json?.users || []).find(u => u.id === 'default');
    const prevSun = uPrev?.series?.grade?.[uPrev.series.grade.length - 1];
    const curCarryIn = u0?.series?.grade?.[0];
    reporter.check(
      'Arena comet continuity: prev week Sunday matches current week carry-in anchor',
      prevSun !== undefined && curCarryIn !== undefined && Math.abs(prevSun - curCarryIn) < 0.01,
      `prevSun=${prevSun} vs curCarryIn=${curCarryIn}`,
    );
  }

  // 7. Media Library, Subtitles, Comprehension & Corpus
  const sampleShow = (st?.library || []).find(x => (x.episodes || []).length > 0);
  if (sampleShow) {
    const ep = sampleShow.episodes[0];
    const [compRes, subRes, corpRes] = await Promise.all([
      httpRaw(`${baseUrl}/api/anime/comprehension`),
      httpRaw(`${baseUrl}/api/subtitles/${encodeURIComponent(sampleShow.id)}/${encodeURIComponent(ep.id)}`),
      httpRaw(`${baseUrl}/api/corpus/${encodeURIComponent(sampleShow.id)}`),
    ]);
    reporter.check(
      `Media pipeline (${sampleShow.id}/${ep.id}): comprehension + subtitles + corpus`,
      compRes.status === 200 && subRes.status === 200 && corpRes.status === 200 &&
      Array.isArray(subRes.json?.cues) && subRes.json.cues.length > 0 &&
      Array.isArray(corpRes.json?.words) && corpRes.json.words.length > 0,
      `cues=${subRes.json?.cues?.length ?? 0} (${subRes.enc}), corpus_words=${corpRes.json?.words?.length ?? 0} (${corpRes.enc})`,
    );

    // Phase B Layer 2 Non-Destructive Wholesale Grammar Spans Contract
    const allCues = subRes.json?.cues || [];
    let spanCueCount = 0;
    let totalSpans = 0;
    let curveSpans = 0;
    let bleedSpans = 0;
    let badSpanErr = '';
    for (const cue of allCues) {
      if (!Array.isArray(cue.grammar_spans) || !cue.grammar_spans.length) continue;
      spanCueCount++;
      const tLen = Array.isArray(cue.tokens) ? cue.tokens.length : 0;
      for (const sp of cue.grammar_spans) {
        totalSpans++;
        if (sp.on_curve) curveSpans++;
        if (typeof sp.bleed_start_tok === 'number') bleedSpans++;
        if (
          !sp.grammar_id || !sp.pattern ||
          typeof sp.start_tok !== 'number' || typeof sp.end_tok !== 'number' ||
          sp.start_tok < 0 || sp.end_tok <= sp.start_tok || sp.end_tok > tLen ||
          typeof sp.continuum_prob !== 'number' || sp.continuum_prob < 0 || sp.continuum_prob > 1 ||
          typeof sp.on_curve !== 'boolean' ||
          (sp.state === 'settled' && sp.on_curve === true)
        ) {
          badSpanErr = `invalid span ${JSON.stringify(sp).slice(0, 120)} (toks=${tLen})`;
          break;
        }
      }
      if (badSpanErr) break;
    }
    reporter.check(
      `Phase B Grammar Spans (${sampleShow.id}/${ep.id}): non-destructive schema & curve stamping`,
      !badSpanErr && totalSpans > 0,
      badSpanErr || `spans=${totalSpans} across ${spanCueCount}/${allCues.length} cues (on_curve=${curveSpans}, verb_bleed=${bleedSpans})`,
    );
  }

  // 8. ImmersionTube Curation Pool Contract
  const ytRes = await httpRaw(`${baseUrl}/api/yt/home`);
  const yt = ytRes.json || {};
  const seenVid = new Set();
  const ytDups = [];
  for (const h of (yt.hero_picks || [])) {
    if (seenVid.has(h.id)) ytDups.push(`hero:${h.id}`);
    seenVid.add(h.id);
  }
  for (const sh of (yt.shelves || [])) {
    for (const it of (sh.items || [])) {
      if (seenVid.has(it.id)) ytDups.push(`${sh.id}:${it.id}`);
      seenVid.add(it.id);
    }
  }
  const creators = yt.creators || [];
  const subbedInFeat = creators.filter(c => c.subscribed);
  const featGenres = new Set(creators.slice(0, 12).map(c => c.category));
  reporter.check(
    'ImmersionTube: zero cross-shelf duplicate videos & orthogonal Featured Creators',
    ytRes.status === 200 && seenVid.size >= 10 && ytDups.length === 0 && subbedInFeat.length === 0 && featGenres.size >= 4,
    `unique=${seenVid.size}, dups=${ytDups.length}, creators=${creators.length} (${featGenres.size} genres, subbed=${subbedInFeat.length})`,
  );

  // 9. Pipeline / Seeder, DMs unchanged fast-path, Cards & Notifications
  const [pipeRes, dmsRes, cardsRes, notifRes] = await Promise.all([
    httpRaw(`${baseUrl}/api/pipeline/jobs`),
    httpRaw(`${baseUrl}/api/dms`),
    httpRaw(`${baseUrl}/api/cards`),
    httpRaw(`${baseUrl}/api/notifications`),
  ]);
  const dmVer = dmsRes.json?.ver ?? 0;
  const dmFast = await httpRaw(`${baseUrl}/api/dms?if_ver=${dmVer}`);
  reporter.check(
    'Engine jobs, DMs (?if_ver unchanged fast path), Cards & Notifications',
    pipeRes.status === 200 && Array.isArray(pipeRes.json?.jobs) && Array.isArray(pipeRes.json?.ignored_warnings) &&
    dmsRes.status === 200 && dmFast.status === 200 && dmFast.json?.unchanged === true &&
    cardsRes.status === 200 && notifRes.status === 200,
    `jobs=${pipeRes.json?.jobs?.length ?? 0}, dm_ver=${dmVer} (unchanged=${dmFast.json?.unchanged}), cards=${(cardsRes.json?.cards || []).length}`,
  );

  // 10. sango2anki Multi-User Tunnel Contracts & Strict Isolation
  const [s2aOwner, s2aClientJs, s2aClientPy, s2aUnauthPoll] = await Promise.all([
    httpRaw(`${baseUrl}/api/anki/tunnel/status`),
    httpRaw(`${baseUrl}/api/anki/tunnel/client.mjs`),
    httpRaw(`${baseUrl}/api/anki/tunnel/client.py`),
    httpRaw(`${baseUrl}/api/anki/tunnel/poll`),
  ]);
  const s2aPeer = peer
    ? await httpRaw(`${baseUrl}/api/anki/tunnel/status?acct=${encodeURIComponent(peer.id)}`)
    : null;
  const s2aPeerIsolated = !s2aPeer || (s2aPeer.status === 200 && s2aPeer.json?.mode !== 'host-local');
  const [rwkvOwner, rwkvPeer, rwkvPeerPost] = await Promise.all([
    httpRaw(`${baseUrl}/api/anki/rwkv/status`),
    peer ? httpRaw(`${baseUrl}/api/anki/rwkv/status?acct=${encodeURIComponent(peer.id)}`) : Promise.resolve(null),
    peer ? httpRaw(`${baseUrl}/api/anki/rwkv/start?acct=${encodeURIComponent(peer.id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"deck":"Default"}' }) : Promise.resolve(null),
  ]);
  const rwkvIsolated = (!rwkvPeer || (rwkvPeer.status === 200 && rwkvPeer.json?.available === false)) && (!rwkvPeerPost || rwkvPeerPost.status === 403);
  reporter.check(
    'sango2anki tunnel & RWKV bridge contracts: status, clients, 401 unauth poll & peer isolation',
    s2aOwner.status === 200 && s2aOwner.json?.ok === true &&
    s2aClientJs.status === 200 && s2aClientJs.text.includes('/api/anki/tunnel/poll') &&
    s2aClientPy.status === 200 && s2aClientPy.text.includes('/api/anki/tunnel/poll') &&
    s2aUnauthPoll.status === 401 && s2aPeerIsolated &&
    rwkvOwner.status === 200 && rwkvOwner.json?.ok === true && rwkvIsolated,
    `owner_mode=${s2aOwner.json?.mode}, peer_mode=${s2aPeer?.json?.mode ?? 'n/a'}, rwkv_avail=${rwkvOwner.json?.available}, rwkv_peer_post=${rwkvPeerPost?.status ?? 'n/a'}`,
  );

  // 11. Live Engine Architecture Atlas API contract
  const atlasRes = await httpRaw(`${baseUrl}/api/engine/atlas`);
  const aj = atlasRes.json || {};
  const ajBps = Array.isArray(aj.blueprints) ? aj.blueprints : [];
  const ajBadTouch = ajBps.flatMap(b => (b.nodes || []).flatMap(n => (n.touchFiles || []).filter(t => !t.isNew && !t.exists)));
  reporter.check(
    'GET /api/engine/atlas returns live Building-Stack graph + valid Blueprint overlays (0 unmapped, 0 bad touchFiles)',
    atlasRes.status === 200 &&
    Array.isArray(aj.systems) && aj.systems.length >= 10 &&
    Array.isArray(aj.databases) && aj.databases.length >= 4 &&
    (aj.unmappedFiles || []).length === 0 &&
    (aj.staleMappedFiles || []).length === 0 &&
    (aj.floorViolations || []).length === 0 &&
    aj.verifiedFlowCount === aj.totalFlowCount && aj.totalFlowCount > 0 &&
    ajBps.length >= 1 && ajBadTouch.length === 0,
    `files=${aj.totalFiles ?? 0}, rot=${aj.avgSystemRot ?? '?'}, flows=${aj.verifiedFlowCount ?? 0}/${aj.totalFlowCount ?? 0}, blueprints=${ajBps.length}, badTouch=${ajBadTouch.length}`,
  );

  // 12. Sudachi Parity Ratchet for DM Card Artifacts (未熟者のままだ -> まま + だ, NEVER Intl.Segmenter ま + まだ!)
  const mamaRes = await httpRaw(`${baseUrl}/api/tokenize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'すばらしい友人だがだからこそ...君についていくだけでは未熟者のままだ' }),
  });
  const mamaSurfs = (mamaRes.json?.tokens || []).map(t => t.surface);
  const dmCardMsg = (dmsRes.json?.messages || []).find(m => m.card && m.card.sentence && /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(m.card.sentence));
  const dmHasSudachi = !dmCardMsg || (Array.isArray(dmCardMsg.card.sentence_tokens) && dmCardMsg.card.sentence_tokens.length > 0);
  reporter.check(
    'DM Card & Chat Sudachi parity: 未熟者のままだ -> まま + だ (never ま + まだ) & /api/dms attaches sentence_tokens',
    mamaRes.status === 200 && mamaSurfs.includes('まま') && !mamaSurfs.includes('まだ') && dmHasSudachi,
    `tokens=${mamaSurfs.slice(-5).join('|')}, dmCardTokens=${dmCardMsg ? (dmCardMsg.card.sentence_tokens || []).length : 'n/a'}`,
  );

  // 13. Systemic Japanese Parser Anti-Corruption Ratchet (どうして!=動詞, こうして!=格子, ことになる!=殊に, katakana & colloquial verbs)
  const guardCases = [
    { text: '人がどうして消えた', forbid: '動詞' },
    { text: 'カズもどうしたの？', forbid: '動詞' },
    { text: 'だからこうしてわざわざ会いに来た', forbid: '格子' },
    { text: 'アウトだったことになる', forbid: '殊に' },
    { text: 'このとおり進めばいけるじゃねえか', forbid: '生ける' },
    { text: '俺はあんたみたいに強くなれねえ', forbid: '慣れる' },
    { text: 'やめなさいようるさい', forbid: '病む' },
    { text: 'あっすいません', forbid: '吸う' },
    { text: 'ダークシャドウを', forbid: '車道' },
    { text: 'いいえヒトデです', forbid: '人出' },
    { text: '俺はセッケ', forbid: '摂家' },
    { text: 'ああんつまんない', forbid: '詰まる' },
    { text: 'たまんないよね', forbid: '溜まる' },
    { text: '行けーっ', forbid: '行' },
  ];
  const guardFails = [];
  for (const gc of guardCases) {
    const r = await httpRaw(`${baseUrl}/api/tokenize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: gc.text }),
    });
    const lems = (r.json?.tokens || []).map(t => t.lemma);
    if (r.status !== 200 || lems.includes(gc.forbid)) {
      guardFails.push(`${gc.text}->${gc.forbid}`);
    }
  }
  reporter.check(
    'Parser anti-corruption ratchet: 0 bogus homophones across 13 real-corpus regression cases',
    guardFails.length === 0,
    guardFails.length === 0 ? `all ${guardCases.length}/${guardCases.length} clean` : `FAILED: ${guardFails.join(', ')}`,
  );

  // 14. Zero-Latency `.oracle/` Contextual Sidecar API contract
  const [orRes, canRes] = await Promise.all([
    httpRaw(`${baseUrl}/api/eval/oracle`),
    httpRaw(`${baseUrl}/api/eval/canary`),
  ]);
  reporter.check(
    'Golden Eval Phase C `.oracle/` & Canary APIs live and schema-valid',
    orRes.status === 200 && orRes.json?.ok === true && typeof orRes.json?.episodes === 'number' &&
    canRes.status === 200 && canRes.json?.overall?.unbiased_random_lemma_pct > 0,
    `oracle=(shows:${orRes.json?.shows ?? 0}, eps:${orRes.json?.episodes ?? 0}, ov:${orRes.json?.overrides ?? 0}, breaks:${orRes.json?.timing_markers ?? 0}), canary=${canRes.json?.overall?.unbiased_random_lemma_pct ?? '?'}%`,
  );

  // 15. Atlas Live Code Viewer API sandbox & real source streaming
  const [fileOkRes, fileBlockRes] = await Promise.all([
    httpRaw(`${baseUrl}/api/engine/atlas/file?path=src/oracle.rs&start=1&limit=30`),
    httpRaw(`${baseUrl}/api/engine/atlas/file?path=data/secrets.json`),
  ]);
  reporter.check(
    'Atlas Live Code API streams real source lines & blocks secrets/traversal',
    fileOkRes.status === 200 && fileOkRes.json?.lang === 'rust' && Array.isArray(fileOkRes.json?.lines) && fileOkRes.json.lines.length === 30 && fileBlockRes.status === 403,
    `oracle.rs=${fileOkRes.json?.lines?.length ?? 0}/${fileOkRes.json?.total_lines ?? 0} lines, secrets=${fileBlockRes.status}`,
  );

  // 16. Owner-Only TQL Data Center Ops & RWKV Study Studio API contract
  const [tqlHealth, tqlProspects, tqlCards, tqlPage] = await Promise.all([
    httpRaw(`${baseUrl}/api/tql/health`),
    httpRaw(`${baseUrl}/api/tql/prospects`),
    httpRaw(`${baseUrl}/api/tql/study/cards`),
    httpRaw(`${baseUrl}/tql`),
  ]);
  const tqlPeer = peer
    ? await httpRaw(`${baseUrl}/api/tql/health?acct=${encodeURIComponent(peer.id)}`)
    : null;
  const tqlPeerBlocked = !tqlPeer || tqlPeer.status === 403;
  reporter.check(
    'TQL Ops routes live (owner-only isolation, prospects, 40-card RWKV study studio & /tql page)',
    tqlHealth.status === 200 && tqlHealth.json?.ok === true &&
    tqlProspects.status === 200 && Array.isArray(tqlProspects.json?.items) && tqlProspects.json.items.length >= 30 &&
    tqlCards.status === 200 && Array.isArray(tqlCards.json?.cards) && tqlCards.json.cards.length >= 40 &&
    tqlPage.status === 200 && tqlPage.text.includes('Data Center') &&
    tqlPeerBlocked,
    `prospects=${tqlProspects.json?.items?.length ?? 0}, cards=${tqlCards.json?.cards?.length ?? 0}, peer=${tqlPeer?.status ?? 'n/a'}`,
  );

  // 17. Universal RWKV Hub (owner + peers) & Consistency + Retention Immersion Grade Rebalance
  const [rwkvSumOwner, rwkvSumPeer, rwkvSyncPeerMalformed] = await Promise.all([
    httpRaw(`${baseUrl}/api/anki/rwkv/summary`),
    peer ? httpRaw(`${baseUrl}/api/anki/rwkv/summary?acct=${encodeURIComponent(peer.id)}`) : Promise.resolve(null),
    peer
      ? httpRaw(`${baseUrl}/api/anki/rwkv/sync-revlog?acct=${encodeURIComponent(peer.id)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{invalid',
        })
      : Promise.resolve(null),
  ]);
  const gradeUser0 = (arena0.json?.users || []).find(u => u.id === 'default') || (arena0.json?.users || [])[0];
  const gb = gradeUser0?.grade_breakdown || {};
  const gradePillarsOk =
    gb.hours_max === 40 &&
    gb.streak_max === 15 &&
    gb.retention_max === 20 &&
    gb.growth_max === 15 &&
    gb.rank_max === 10 &&
    typeof gb.retention_pts === 'number' &&
    typeof gb.consistency_pts === 'number' &&
    typeof gb.sweet_spot_pts === 'number' &&
    typeof gb.has_anki_data === 'boolean' &&
    typeof gb.retention_pct === 'number' &&
    typeof gb.rwkv_mean_r === 'number';
  const rwkvPeerSummaryOk = !rwkvSumPeer || (rwkvSumPeer.status === 200 && rwkvSumPeer.json?.ok === true && rwkvSumPeer.json?.account_id === peer.id);
  const rwkvPeerSyncReachable = !rwkvSyncPeerMalformed || rwkvSyncPeerMalformed.status === 400;
  reporter.check(
    'Universal RWKV Hub (owner + peers) & 20pt Consistency+Retention Immersion Grade contract',
    rwkvSumOwner.status === 200 && rwkvSumOwner.json?.ok === true &&
    typeof rwkvSumOwner.json?.mean_r === 'number' &&
    typeof rwkvSumOwner.json?.retention_pct === 'number' &&
    rwkvPeerSummaryOk && rwkvPeerSyncReachable && gradePillarsOk,
    `owner_r=${rwkvSumOwner.json?.mean_r}, peer_sum=${rwkvSumPeer?.status ?? 'n/a'}, peer_sync_badjson=${rwkvSyncPeerMalformed?.status ?? 'n/a'}, grade=${gb.hours_max}/${gb.streak_max}/${gb.retention_max}/${gb.growth_max}/${gb.rank_max}`,
  );

  // 18. Attention Anti-Zoning-Out Gate, Bayesian 0.xx Continuum & Autopilot For You Queue
  const [apGateEnShown, apGateTabHidden, apQueue, apWord] = await Promise.all([
    httpRaw(`${baseUrl}/api/autopilot/telemetry`, {
      method: 'POST',
      body: {
        events: [{
          kind: 'exposure',
          word: '検証',
          media_id: 'verify-probe',
          ep_key: 'verify-ep1',
          active_playing: true,
          tab_visible: true,
          en_hidden: false,
        }],
      },
    }),
    httpRaw(`${baseUrl}/api/autopilot/telemetry`, {
      method: 'POST',
      body: {
        events: [{
          kind: 'exposure',
          word: '検証',
          media_id: 'verify-probe',
          ep_key: 'verify-ep1',
          active_playing: true,
          tab_visible: false,
          en_hidden: true,
        }],
      },
    }),
    httpRaw(`${baseUrl}/api/autopilot/queue`),
    httpRaw(`${baseUrl}/api/autopilot/word?w=${encodeURIComponent('食べる')}`),
  ]);
  const aqj = apQueue.json || {};
  const awj = apWord.json || {};
  const cands = Array.isArray(aqj.candidates) ? aqj.candidates : [];
  const candsValid = cands.every(c =>
    typeof c.word === 'string' && c.word.length > 0 &&
    typeof c.prob === 'number' && c.prob >= 0 && c.prob <= 1 &&
    typeof c.sentence === 'string' && c.sentence.length > 0 &&
    typeof c.show_title === 'string' &&
    typeof c.frame_url === 'string' &&
    typeof c.audio_url === 'string' &&
    Array.isArray(c.pitch),
  );
  const bpAutopilot = ajBps.find(b => b.id === 'bp_autopilot_rwkv_v1');
  reporter.check(
    'Attention Anti-Zoning-Out Gate (rejects EN-visible & background tab), 0.xx Continuum & Autopilot Queue',
    apGateEnShown.status === 200 && apGateEnShown.json?.ok === true && apGateEnShown.json?.ingested === 0 &&
    apGateTabHidden.status === 200 && apGateTabHidden.json?.ok === true && apGateTabHidden.json?.ingested === 0 &&
    apQueue.status === 200 && aqj.ok === true &&
    typeof aqj.enabled === 'boolean' &&
    typeof aqj.max_daily_cards === 'number' && aqj.max_daily_cards >= 0 && aqj.max_daily_cards <= 50 &&
    typeof aqj.accepted_today === 'number' && typeof aqj.remaining_today === 'number' &&
    cands.length <= aqj.remaining_today && candsValid &&
    apWord.status === 200 && awj.ok === true &&
    typeof awj.prob === 'number' && awj.prob >= 0 && awj.prob <= 1 &&
    ['unknown', 'learning', 'known'].includes(awj.band) &&
    bpAutopilot?.status === 'shipped',
    `gate_en=${apGateEnShown.json?.ingested}, gate_bg=${apGateTabHidden.json?.ingested}, queue=${cands.length}/${aqj.max_daily_cards} (rem=${aqj.remaining_today}), word_p=${awj.prob}(${awj.band}), bp=${bpAutopilot?.status ?? 'missing'}`,
  );

  // 19. Exhaustive Japanese Grammar Brain APIs (stream, map, point, search + tokenized examples)
  const [grStream, grMap, grSearch] = await Promise.all([
    httpRaw(`${baseUrl}/api/grammar/stream?limit=12`),
    httpRaw(`${baseUrl}/api/grammar/map`),
    httpRaw(`${baseUrl}/api/grammar/search?q=${encodeURIComponent('のに')}`),
  ]);
  const gsj = grStream.json || {};
  const gmj = grMap.json || {};
  const gpts = Array.isArray(gsj.points) ? gsj.points : [];
  const firstGp = gpts[0];
  const grPoint = firstGp
    ? await httpRaw(`${baseUrl}/api/grammar/point?id=${encodeURIComponent(firstGp.id)}`)
    : null;
  const gptsTokenized = gpts.length >= 10 && gpts.every(p =>
    typeof p.id === 'string' && p.id.length > 0 &&
    typeof p.pattern === 'string' && p.pattern.length > 0 &&
    typeof p.intuition === 'string' && p.intuition.length >= 20 &&
    typeof p.continuum_prob === 'number' && p.continuum_prob >= 0 && p.continuum_prob <= 1 &&
    typeof p.priority === 'boolean' && typeof p.ignored === 'boolean' &&
    Array.isArray(p.examples) && p.examples.length >= 1 &&
    p.examples.every(ex => typeof ex.jp === 'string' && Array.isArray(ex.tokens) && ex.tokens.length >= 1),
  );
  const spineHasCont = Array.isArray(gsj.spine) && gsj.spine.length >= 300 && gsj.spine.every(s =>
    typeof s.continuum_prob === 'number' && s.continuum_prob >= 0 && s.continuum_prob <= 1 &&
    typeof s.priority === 'boolean' && typeof s.ignored === 'boolean',
  );
  const mapHasCont = Array.isArray(gmj.nodes) && gmj.nodes.length >= 300 && gmj.nodes.every(n =>
    typeof n.continuum_prob === 'number' && n.continuum_prob >= 0 && n.continuum_prob <= 1 &&
    typeof n.priority === 'boolean' && typeof n.ignored === 'boolean',
  );
  reporter.check(
    'Grammar Brain APIs (/stream, /map, /point, /search) serve exhaustive tokenized corpus + unified 0.00–1.00 continuum_prob',
    grStream.status === 200 && gsj.ok === true && gsj.total >= 300 && gptsTokenized &&
    spineHasCont &&
    grMap.status === 200 && gmj.ok === true && Array.isArray(gmj.constellations) && gmj.constellations.length >= 5 &&
    mapHasCont &&
    grPoint?.status === 200 && grPoint.json?.ok === true && grPoint.json?.point?.id === firstGp?.id &&
    typeof grPoint.json?.point?.continuum_prob === 'number' &&
    grSearch.status === 200 && grSearch.json?.ok === true && Array.isArray(grSearch.json?.results) && grSearch.json.results.length >= 1,
    `total=${gsj.total ?? 0}, streamPts=${gpts.length}, p0=${firstGp?.continuum_prob ?? '?'}, constellations=${gmj.constellations?.length ?? 0}, search(のに)=${grSearch.json?.results?.length ?? 0}`,
  );

  // 20. Sango Forge Unified IDE Padlock Gate & Live Swarm/Triage State Contract
  const testPin = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseUrl).hostname)
    ? process.env.SANGO_TEST_ENGINE_PIN : '';
  if (!testPin) {
    const locked = await httpRaw(`${baseUrl}/api/forge/state`);
    reporter.check('Forge rejects locked requests', locked.status === 403 && locked.json?.engine_locked === true);
    reporter.skip('Forge unlocked contract', 'Requires SANGO_TEST_ENGINE_PIN on loopback');
    reporter.endTier();
    return;
  }
  const [forgeLocked, forgeUnlocked] = await Promise.all([
    httpRaw(`${baseUrl}/api/forge/state`),
    httpRaw(`${baseUrl}/api/forge/state`, {
      headers: { 'X-Sango-Engine-Pin': testPin },
    }),
  ]);
  const fuj = forgeUnlocked.json || {};
  reporter.check(
    'Sango Forge API padlock gate (403 locked) & live Swarm/Feedback Triage state (200 unlocked)',
    forgeLocked.status === 403 && forgeLocked.json?.engine_locked === true &&
    forgeUnlocked.status === 200 && fuj.ok === true &&
    Array.isArray(fuj.members) && Array.isArray(fuj.board) && Array.isArray(fuj.arcs) &&
    Array.isArray(fuj.feedback) && typeof fuj.feedback_counts?.total === 'number' &&
    Array.isArray(fuj.inbox),
    `locked=${forgeLocked.status}, unlocked=${forgeUnlocked.status}, swarm=${fuj.swarm?.found ? fuj.swarm.title : 'none'}, members=${fuj.members?.length ?? 0}, feedback=${fuj.feedback?.length ?? 0}`,
  );

  reporter.endTier();
}
