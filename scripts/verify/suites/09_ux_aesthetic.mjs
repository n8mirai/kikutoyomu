/**
 * Tier 9: Sango UI/UX Aesthetic & App-Wide Japanese Brain Verification Suite
 *
 * Permanent automated guardrails enforcing Sango's real design invariants across
 * Dark Obsidian and Washi Paper themes, Sharp & Rounded corners, and all 4 viewports
 * (1440x900, 1280x760, 768x1024, 390x844):
 *
 *   UX-1 — Palette & Anti-Neon Restraint (zero neon multi-shadow glow soup > 28px;
 *          zero hard clipped rectangular borders on ethereal reading example rows, rest & hover)
 *   UX-2 — Pill & Badge Density Cap (<= 2 micro-pills/badges per focused lesson/example row)
 *   UX-3 — Invisible Intelligence Gate (zero raw model telemetry strings like "% Gain",
 *          "#12/400", "Common Ring", "Core Ring" in visible reading/grammar text)
 *   UX-4 — Zero Overlap Across All 4 Viewports (1440 / 1280 / 768 / 390) + 0px horizontal overflow
 *          (pairwise bounding-rect non-overlap for focused lesson content, wrapped multi-line
 *          example sentences, adjacent sinking lessons, and the vertical progress spine)
 *   UX-5 — App-Wide Japanese Brain Shift+Hover Parity (Dictionary Studio, Grammar Book,
 *          Cards Studio, Anime Player render interactive tokenized spans, NOT dead untokenized JP,
 *          and Shift+Hover on a Grammar Book example word opens #dict-pop cleanly)
 *   UX-6 — Dual-Theme & Corner Parity (Dark Obsidian + Washi Paper x Sharp + Rounded corners
 *          on Dictionary & Grammar Book with WCAG readable contrast & zero JS exceptions)
 *   UX-7 — Design-Language Coherence & Native Switcher Parity (every mode/tab switcher bar
 *          must use Sango's warm translucent liquid-glass segmented pill primitive — zero
 *          cold-navy opaque slabs, zero raw colored bottom-underline active tabs, matching
 *          native sibling corner tokens, zero awkward bolted-on top-left dead strips, AND
 *          0px horizontal/vertical drift on #dict-mode-bar when toggling Words <-> Grammar)
 *   UX-8 — Adjacent Sibling Component Parity / Anti-Reinvent-The-Wheel (variant items in
 *          #cs-rail-list like .is-autopilot must match vetted native .cs-deck-item height
 *          <=14px, radius <=4px, and compact icon buttons <=64px; zero #cs-ap-strip or
 *          .cs-ap-card monsters; #nav-autopilot-btn matches nav-rail siblings <=2px)
 *   UX-10 — Profile & Trade Desk Open-Canvas, Zero Box-Nesting, Terse Chrome & Peer Card
 *          Media Integrity (zero frosted boxes/4-sided borders on hero/timeline/columns/ledger,
 *          zero .td-card-slot/.td-badge wrappers around .ca-card, zero tutorial/AI-filler prose,
 *          and every peer card thumbnail returns HTTP 200 with naturalWidth > 0)
 */
import { sleep } from '../lib/http.mjs';

const VIEWPORTS = [
  { name: 'desktop-1440', w: 1440, h: 900 },
  { name: 'laptop-1280', w: 1280, h: 760 },
  { name: 'tablet-768', w: 768, h: 1024 },
  { name: 'mobile-390', w: 390, h: 844 },
];

// Shared browser-side helper bundle injected into page evaluations (pure DOM/CSS, zero side effects)
const BROWSER_HELPERS = `
  const isVisible = el => {
    if (!el || el.hidden) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.02) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };

  const parseRgba = str => {
    if (!str || str === 'transparent' || str === 'none') return { r: 0, g: 0, b: 0, a: 0 };
    const m = str.match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:\\s*[,\\/]\\s*([\\d.]+%?))?\\s*\\)/i);
    if (m) {
      let a = m[4] === undefined ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
      return { r: parseFloat(m[1]), g: parseFloat(m[2]), b: parseFloat(m[3]), a: Number.isFinite(a) ? a : 1 };
    }
    const s = str.match(/color\\(srgb\\s+([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)(?:\\s*\\/\\s*([\\d.]+))?\\)/i);
    if (s) {
      return {
        r: parseFloat(s[1]) * 255,
        g: parseFloat(s[2]) * 255,
        b: parseFloat(s[3]) * 255,
        a: s[4] === undefined ? 1 : parseFloat(s[4]),
      };
    }
    if (/^(?:oklch|oklab|lab|lch|hsl|hsla|hwb|color)\\(/i.test(str.trim())) {
      const slashA = str.match(/\\/\\s*([\\d.]+%?)\\s*\\)$/);
      const a = slashA ? (slashA[1].endsWith('%') ? parseFloat(slashA[1]) / 100 : parseFloat(slashA[1])) : 1;
      return { r: 128, g: 128, b: 128, a: Number.isFinite(a) ? a : 1 };
    }
    return { r: 0, g: 0, b: 0, a: 0 };
  };

  const compositeOver = (fg, bg) => {
    const a = fg.a + bg.a * (1 - fg.a);
    if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
      g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
      b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
      a,
    };
  };

  const effectiveBg = (el, isWashi) => {
    const layers = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const c = parseRgba(getComputedStyle(cur).backgroundColor);
      if (c.a > 0.005) layers.push(c);
      if (c.a >= 0.99) break;
      cur = cur.parentElement;
    }
    let acc = isWashi ? { r: 248, g: 247, b: 244, a: 1 } : { r: 10, g: 12, b: 18, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) {
      acc = compositeOver(layers[i], acc);
    }
    return acc;
  };

  const relLum = ({ r, g, b }) => {
    const lin = v => {
      const s = Math.max(0, Math.min(1, v / 255));
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };

  const contrastRatio = (c1, c2) => {
    const l1 = relLum(c1), l2 = relLum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const splitTopLevelCommas = str => {
    const parts = [];
    let cur = '', depth = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === ',' && depth === 0) {
        if (cur.trim()) parts.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  };

  const parseBoxShadows = shadowStr => {
    if (!shadowStr || shadowStr === 'none') return [];
    return splitTopLevelCommas(shadowStr).map(layer => {
      const inset = /\\binset\\b/i.test(layer);
      const colorMatch = layer.match(/(?:rgba?\\([^)]+\\)|color\\([^)]+\\))/i);
      const color = parseRgba(colorMatch ? colorMatch[0] : '');
      const stripped = layer.replace(/(?:rgba?\\([^)]+\\)|color\\([^)]+\\))/gi, '').replace(/\\binset\\b/gi, '');
      const pxNums = [...stripped.matchAll(/(-?[\\d.]+)px/gi)].map(m => parseFloat(m[1]));
      const blur = pxNums.length >= 3 ? pxNums[2] : 0;
      const spread = pxNums.length >= 4 ? pxNums[3] : 0;
      const maxC = Math.max(color.r, color.g, color.b);
      const minC = Math.min(color.r, color.g, color.b);
      const chroma = maxC - minC;
      const sat = maxC > 0 ? chroma / maxC : 0;
      const isChromatic = color.a >= 0.14 && chroma >= 55 && sat >= 0.42;
      return { inset, color, blur, spread, isChromatic, raw: layer };
    });
  };

  const auditNeonShadows = (root, selectorList) => {
    const offenders = [];
    if (!root) return offenders;
    const els = [...root.querySelectorAll(selectorList)].filter(isVisible);
    for (const el of els) {
      const bs = getComputedStyle(el).boxShadow;
      if (!bs || bs === 'none') continue;
      const layers = parseBoxShadows(bs);
      const chrom = layers.filter(l => l.isChromatic);
      const hugeNeon = chrom.find(l => l.blur > 28 || l.spread > 12);
      if (hugeNeon || chrom.length >= 3) {
        const tag = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
        offenders.push(tag + ' (chromLayers=' + chrom.length + ', maxBlur=' + Math.round(Math.max(0, ...chrom.map(l => l.blur))) + 'px)');
      }
    }
    return offenders;
  };

  const hasHardBoxBorder = el => {
    if (!el) return { hard: false, reason: '' };
    const cs = getComputedStyle(el);
    const sides = ['Top', 'Right', 'Bottom', 'Left'];
    let visibleSides = 0;
    for (const s of sides) {
      const w = parseFloat(cs['border' + s + 'Width']) || 0;
      const st = cs['border' + s + 'Style'];
      const c = parseRgba(cs['border' + s + 'Color']);
      if (w >= 0.75 && st !== 'none' && st !== 'hidden' && c.a >= 0.08) visibleSides++;
    }
    if (visibleSides === 4) {
      return { hard: true, reason: '4-sided visible border (' + cs.borderTopWidth + ' ' + cs.borderTopStyle + ' ' + cs.borderTopColor + ')' };
    }
    const ow = parseFloat(cs.outlineWidth) || 0;
    const oc = parseRgba(cs.outlineColor);
    if (ow >= 1 && cs.outlineStyle !== 'none' && oc.a >= 0.12) {
      return { hard: true, reason: 'solid outline (' + cs.outlineWidth + ' ' + cs.outlineStyle + ')' };
    }
    const layers = parseBoxShadows(cs.boxShadow);
    const ring = layers.find(l => l.inset && l.blur <= 1.5 && l.spread >= 0.75 && l.color.a >= 0.08);
    if (ring) {
      return { hard: true, reason: 'inset box-border shadow (' + ring.raw.slice(0, 56) + ')' };
    }
    return { hard: false, reason: '' };
  };

  const rectOverlap = (a, b, tol = 1.5) => {
    const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return { overlaps: ox > tol && oy > tol, ox: Math.round(ox), oy: Math.round(oy) };
  };

  const countMicroPills = container => {
    if (!container) return { count: 0, labels: [] };
    const candidates = new Set();
    const explicit = container.querySelectorAll('.badge, .pill, .tag, .chip, .dg-pill, .dg-badge, .dg-tag, .dg-chip, .ds-pill, .ds-badge, .ds-tag, .meta-pill, [class*="pill"], [class*="badge"]');
    for (const el of explicit) candidates.add(el);
    for (const el of container.querySelectorAll('span, small, em, div')) {
      if (candidates.has(el)) continue;
      if (el.closest('button, a, ruby, .tok, .sango-tok, .sub-tok, .jp-tok, .dg-near, .dg-near-list, .dg-ex-acts')) continue;
      if (el.matches('.tok, .sango-tok, .sub-tok, .jp-tok, .dg-hl, .dg-hl-span')) continue;
      if (!isVisible(el)) continue;
      if (el.children.length > 1) continue;
      const txt = (el.textContent || '').trim();
      if (!txt || txt.length > 32) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 32 || r.width > 190 || r.height < 10) continue;
      const cs = getComputedStyle(el);
      const br = parseFloat(cs.borderTopLeftRadius) || 0;
      const bg = parseRgba(cs.backgroundColor);
      const bw = parseFloat(cs.borderTopWidth) || 0;
      const bc = parseRgba(cs.borderTopColor);
      const hasChipSurface = bg.a >= 0.08 || (bw >= 0.75 && bc.a >= 0.12);
      if (br >= 8 && hasChipSurface) candidates.add(el);
    }
    const filtered = [...candidates].filter(el => {
      if (!isVisible(el)) return false;
      if (el.matches('button, a, .tok, .sango-tok, .sub-tok, .jp-tok, .dg-near-btn, [data-dg-near], [data-ds-jump]')) return false;
      if (el.closest('button, a, .dg-near, .dg-ex-acts')) return false;
      // Avoid double-counting nested spans inside an already counted pill
      for (const other of candidates) {
        if (other !== el && other.contains(el)) return false;
      }
      return true;
    });
    return { count: filtered.length, labels: filtered.map(e => (e.textContent || '').trim().slice(0, 28)) };
  };

  const findLeakedTelemetry = root => {
    if (!root) return [];
    const txt = (root.innerText || '').trim();
    if (!txt) return [];
    const patterns = [
      { name: '% Gain', re: /\\+?\\d+(?:\\.\\d+)?\\s*%\\s*Gain\\b/gi },
      { name: 'Gain %', re: /%\\s*Gain\\b/gi },
      { name: '#rank/total', re: /#\\s*\\d+\\s*\\/\\s*\\d+/g },
      { name: 'Ring telemetry', re: /\\b(?:Common|Core|Rare|Ubiquitous|Nuance)\\s+Ring\\b/gi },
    ];
    const hits = [];
    for (const p of patterns) {
      const m = txt.match(p.re);
      if (m) hits.push(p.name + ': ' + m.slice(0, 3).join(', '));
    }
    return hits;
  };

  const auditTokenizedJp = container => {
    if (!container) return { tokenCount: 0, deadSamples: [] };
    const tokens = container.querySelectorAll('.tok[data-word], .sango-tok[data-word], .sub-tok[data-word], .jp-tok[data-word]');
    const deadSamples = [];
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const raw = (node.nodeValue || '').trim();
      if (!raw) continue;
      const jpChars = raw.match(/[\\u3040-\\u30FF\\u4E00-\\u9FFF々]/g);
      if (!jpChars || jpChars.length < 4) continue;
      const p = node.parentElement;
      if (!p || !isVisible(p)) continue;
      if (p.closest('rt, button, .tok, .sango-tok, .sub-tok, .jp-tok, .tok-punc, .ign, .dg-ex-en, .dg-ex-src, .dg-ex-meta, .ds-ex-en, .ds-ex-meta, .ds-ex-src, [data-en]')) continue;
      deadSamples.push(raw.slice(0, 28));
      if (deadSamples.length >= 4) break;
    }
    return { tokenCount: tokens.length, deadSamples };
  };

  const auditModeSwitcher = (trackEl, activeBtn, opts = {}) => {
    const issues = [];
    const label = opts.label || 'switcher';
    if (!trackEl || !isVisible(trackEl)) return issues;
    const isWashi = !!opts.isWashi;
    const trackCs = getComputedStyle(trackEl);
    const bg = parseRgba(trackCs.backgroundColor);
    const hasGrad = !!trackCs.backgroundImage && trackCs.backgroundImage !== 'none';

    // 1. No cold-blue opaque/semi-opaque slab on Obsidian Dark
    if (!isWashi) {
      if (bg.a >= 0.55 && (bg.b - bg.r) >= 8) {
        issues.push(label + ': cold-navy slab bg rgba(' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + ',' + bg.a.toFixed(2) + ')');
      } else if (bg.a > 0.78 && !hasGrad) {
        issues.push(label + ': opaque non-glass slab bg (alpha=' + bg.a.toFixed(2) + ')');
      }
    }

    // 2. Active tab must use native pill fill, NEVER a raw colored bottom underline
    if (activeBtn && isVisible(activeBtn)) {
      const btnCs = getComputedStyle(activeBtn);
      const bbw = parseFloat(btnCs.borderBottomWidth) || 0;
      const btw = parseFloat(btnCs.borderTopWidth) || 0;
      const bbc = parseRgba(btnCs.borderBottomColor);
      if (bbw >= 1.5 && bbw > btw + 0.5 && bbc.a >= 0.25) {
        issues.push(label + ': raw bottom-underline active tab (' + btnCs.borderBottomWidth + ' ' + btnCs.borderBottomColor + ')');
      }
      const afterCs = getComputedStyle(activeBtn, '::after');
      if (afterCs && afterCs.content && afterCs.content !== 'none' && afterCs.content !== 'normal') {
        const ah = parseFloat(afterCs.height) || 0;
        const aw = parseFloat(afterCs.width) || 0;
        const abg = parseRgba(afterCs.backgroundColor);
        if (ah > 0 && ah <= 4 && aw >= 14 && abg.a >= 0.35) {
          issues.push(label + ': pseudo-element bottom-underline active tab (' + Math.round(aw) + 'x' + Math.round(ah) + 'px)');
        }
      }
      const btnBg = parseRgba(btnCs.backgroundColor);
      const btnHasGrad = !!btnCs.backgroundImage && btnCs.backgroundImage !== 'none';
      if (btnBg.a < 0.05 && !btnHasGrad) {
        issues.push(label + ': active tab lacks elevated pill surface fill');
      }
      if (!isWashi && btnBg.a >= 0.55 && (btnBg.b - btnBg.r) >= 12 && !btnHasGrad) {
        issues.push(label + ': active tab has cold-navy opaque fill');
      }

      // 3. Sibling control & corner-token coherence
      const trackRad = parseFloat(trackCs.borderTopLeftRadius) || 0;
      const btnRad = parseFloat(btnCs.borderTopLeftRadius) || 0;
      if ((trackRad > 0 && trackRad < 6) || (btnRad > 0 && btnRad < 6)) {
        issues.push(label + ': micro-stub border-radius (track=' + trackRad + 'px, btn=' + btnRad + 'px)');
      }
      if (opts.siblingTrack && isVisible(opts.siblingTrack)) {
        const sibRad = parseFloat(getComputedStyle(opts.siblingTrack).borderTopLeftRadius) || 0;
        if (sibRad >= 12 && (trackRad < 8 || btnRad < 6)) {
          issues.push(label + ': corner-token mismatch (track=' + trackRad + 'px, btn=' + btnRad + 'px vs native sibling=' + sibRad + 'px)');
        }
      }
    }

    // 4. Placement coherence: no left-bolted dead strip pushing .ds-shell down on desktop
    if (opts.paneEl && opts.shellEl && isVisible(opts.shellEl) && window.innerWidth >= 1024) {
      const segR = trackEl.getBoundingClientRect();
      const paneR = opts.paneEl.getBoundingClientRect();
      const shellR = opts.shellEl.getBoundingClientRect();
      const stageR = opts.stageEl && isVisible(opts.stageEl) ? opts.stageEl.getBoundingClientRect() : null;
      const pushesShellDown = segR.bottom <= shellR.top + 4 && (shellR.top - paneR.top) > 24;
      const segCx = segR.left + segR.width / 2;
      const paneCx = paneR.left + paneR.width / 2;
      const stageCx = stageR ? (stageR.left + stageR.width / 2) : paneCx;
      if (pushesShellDown && Math.abs(segCx - paneCx) > 120 && Math.abs(segCx - stageCx) > 120) {
        issues.push(label + ': bolted-on left dead strip above .ds-shell (shellTop=+' + Math.round(shellR.top - paneR.top) + 'px, offCenter=' + Math.round(Math.min(Math.abs(segCx - paneCx), Math.abs(segCx - stageCx))) + 'px)');
      }
    }
    return issues;
  };
`;

async function openDictionaryWords(cdp) {
  await cdp.gotoView('books');
  await cdp.eval(`(() => {
    const wb = document.getElementById('dict-mode-words');
    if (wb && !wb.classList.contains('on') && !wb.classList.contains('active')) wb.click();
  })()`);
  await sleep(220);
}

async function openDictionaryEntry(cdp, word = 'はず') {
  await openDictionaryWords(cdp);
  const alreadyLoaded = await cdp.eval(`(() => {
    const ev = document.getElementById('ds-entry-view');
    const ex = document.querySelectorAll('#ds-ex-list .tok[data-word], #ds-ex-list .sango-tok[data-word]').length;
    return !!ev && !ev.hidden && ex >= 2;
  })()`);
  if (alreadyLoaded) return true;
  await cdp.eval(`(async () => {
    if (typeof dsOpenWord === 'function') {
      await dsOpenWord(${JSON.stringify(word)});
      return;
    }
    const chip = document.querySelector('#ds-quick-chips [data-ds-jump="' + ${JSON.stringify(word)} + '"], #ds-quick-chips .ds-quick-chip');
    if (chip) chip.click();
  })()`);
  await cdp.waitFor(`(() => {
    const ev = document.getElementById('ds-entry-view');
    const done = typeof dsExamplesLoading === 'undefined' || !dsExamplesLoading;
    return !!ev && !ev.hidden && done && (document.getElementById('ds-headword')?.textContent || '').trim().length > 0;
  })()`, 6000);
  await sleep(220);
  return true;
}

async function detectAndOpenGrammarBook(cdp) {
  await cdp.gotoView('books');
  const hasGrammar = await cdp.eval(`(() => {
    const btn = document.getElementById('dict-mode-grammar');
    const stage = document.getElementById('dict-grammar-stage');
    return !!btn && !!stage;
  })()`);
  if (!hasGrammar) return { available: false, ready: false };

  await cdp.eval(`(() => {
    const btn = document.getElementById('dict-mode-grammar');
    if (btn) btn.click();
  })()`);

  const ready = await cdp.waitFor(`(() => {
    const st = document.getElementById('dict-grammar-stage');
    if (!st || st.hidden) return false;
    const lessons = st.querySelectorAll('.dg-lesson, [data-grammar-id]');
    const spineRows = document.querySelectorAll('#dg-spine-list .dg-spine-row');
    return lessons.length >= 1 && spineRows.length >= 2;
  })()`, 8000);
  await sleep(260);
  return { available: true, ready: !!ready };
}

export async function runUxAestheticSuite(ctx) {
  const { cdp, reporter } = ctx;
  reporter.beginTier('ux', 'UI/UX Aesthetic Invariants & App-Wide Japanese Brain Parity');
  cdp.resetErrorLogs();

  // Save initial corner preference so we restore cleanly before subsequent tiers (e.g. visual)
  const initialRounded = await cdp.eval(`document.documentElement.getAttribute('data-corners') === 'rounded'`);

  await cdp.setViewport(1440, 900, 2);
  await cdp.setTheme('dark');
  await cdp.eval(`if (typeof applyRoundedEdges === 'function') applyRoundedEdges(false); else document.documentElement.removeAttribute('data-corners');`);
  await sleep(180);

  // Detect Grammar Book availability up front
  const grammar = await detectAndOpenGrammarBook(cdp);
  if (grammar.available) {
    reporter.check(
      'Grammar Book (#dict-grammar-stage) opens cleanly from Dictionary toggle and loads lessons',
      grammar.ready,
      grammar.ready
        ? `lessons=${await cdp.eval(`document.querySelectorAll('#dict-grammar-stage .dg-lesson, #dict-grammar-stage [data-grammar-id]').length`)}`
        : '#dict-grammar-stage visible but lessons failed to populate within 8s',
    );
  } else {
    reporter.skip(
      'Grammar Book (#dict-grammar-stage) DOM checks',
      '#dict-mode-grammar / #dict-grammar-stage not yet mounted in running build — running all non-grammar UX invariants',
    );
  }

  // ==========================================================================
  // UX-1: Palette & Anti-Neon Restraint + Borderless Ethereal Example Rows
  // ==========================================================================
  const neonOffenders = [];

  // 1a. Dictionary Words view
  await openDictionaryEntry(cdp, 'はず');
  const dictNeon = await cdp.eval(`(() => {
    ${BROWSER_HELPERS}
    const root = document.getElementById('v-books');
    return auditNeonShadows(root, '.ds-tile, .ds-ex-card, .ds-ex-item, .ds-sense-item, .ds-mono-item, .ds-hero, .ds-quick-chip');
  })()`);
  for (const o of dictNeon) neonOffenders.push(`dict:${o}`);

  // 1b. Grammar Book view (rest + hover on ethereal example row)
  let grammarHardBorder = { checked: false, restHard: false, hoverHard: false, detail: 'grammar not mounted' };
  if (grammar.available && grammar.ready) {
    await detectAndOpenGrammarBook(cdp);
    const grNeon = await cdp.eval(`(() => {
      ${BROWSER_HELPERS}
      const root = document.getElementById('dict-grammar-stage');
      return auditNeonShadows(root, '.dg-lesson, .dg-ex-row, .dg-ex, .dg-example, .dg-spine-item, .dg-map-node, button');
    })()`);
    for (const o of grNeon) neonOffenders.push(`grammar:${o}`);

    // In Cinema mode, Beat 1 is pure monoattention (particle only); scroll cleanly to Beat 4 (Scene)
    // to inspect the media-player subtitle row (.dg-ex-row) AND verify zero cross-beat ghosting!
    await cdp.eval(`(() => {
      const stream = document.getElementById('dg-stream');
      if (stream && stream.classList.contains('is-cinema-mode') && typeof dgPositionCinemaAt === 'function') {
        const p4 = typeof dgCinemaBeatTarget === 'function' ? dgCinemaBeatTarget(4) : 0.65;
        dgPositionCinemaAt(p4, false);
        if (typeof dgUpdateCinemaScroll === 'function') dgUpdateCinemaScroll();
      }
    })()`);
    await sleep(160);

    // Measure ethereal example row at rest AND while hovered via real CDP mouseMove
    const exRest = await cdp.eval(`(() => {
      ${BROWSER_HELPERS}
      const focus = document.querySelector('#dg-stream .dg-lesson.is-focus, #dg-stream .dg-lesson.is-active, #dg-stream .dg-lesson');
      const row = focus ? focus.querySelector('.dg-ex-row, .dg-ex, .dg-example, [data-dg-ex]') : null;
      if (!row || !isVisible(row)) return { found: false };
      const r = row.getBoundingClientRect();
      const hb = hasHardBoxBorder(row);
      return { found: true, x: Math.round(r.left + Math.min(40, r.width / 2)), y: Math.round(r.top + r.height / 2), hb };
    })()`);
    if (exRest.found) {
      await cdp.mouseMove(exRest.x, exRest.y);
      await sleep(160);
      const exHover = await cdp.eval(`(() => {
        ${BROWSER_HELPERS}
        const focus = document.querySelector('#dg-stream .dg-lesson.is-focus, #dg-stream .dg-lesson.is-active, #dg-stream .dg-lesson');
        const row = focus ? focus.querySelector('.dg-ex-row, .dg-ex, .dg-example, [data-dg-ex]') : null;
        return row ? hasHardBoxBorder(row) : { hard: false, reason: '' };
      })()`);
      await cdp.mouseMove(4, 4);
      grammarHardBorder = {
        checked: true,
        restHard: !!exRest.hb.hard,
        hoverHard: !!exHover.hard,
        detail: exRest.hb.hard
          ? `rest: ${exRest.hb.reason}`
          : (exHover.hard ? `hover: ${exHover.reason}` : 'ethereal borderless at rest & hover'),
      };
    } else {
      grammarHardBorder = { checked: true, restHard: true, hoverHard: false, detail: 'no visible .dg-ex-row found in focused lesson' };
    }
  }

  // 1c. Cards Studio
  await cdp.gotoView('cards');
  await sleep(220);
  const cardsNeon = await cdp.eval(`(() => {
    ${BROWSER_HELPERS}
    const root = document.getElementById('v-cards');
    return auditNeonShadows(root, '.cs-sent-wrap, .cs-deck-item, .cs-ap-card, .cs-def-box, .cs-rail-item, .cs-body');
  })()`);
  for (const o of cardsNeon) neonOffenders.push(`cards:${o}`);

  // 1d. Profile reading stats view
  await cdp.gotoView('profile', 'stats');
  await sleep(200);
  const profNeon = await cdp.eval(`(() => {
    ${BROWSER_HELPERS}
    const root = document.getElementById('v-profile');
    return auditNeonShadows(root, '.prof-stat-card, .prof-hm-wrap, .prof-card, .prof-deep-pane');
  })()`);
  for (const o of profNeon) neonOffenders.push(`profile:${o}`);

  // 1e. Anime Player subtitle rows (also reused for UX-5 tokenization below!)
  await cdp.gotoView('anime');
  await cdp.waitFor(`document.querySelector('#v-anime .hero-play-btn, #v-anime [data-hero-play]')`, 6000);
  await cdp.eval(`document.querySelector('#v-anime .hero-play-btn, #v-anime [data-hero-play]')?.click()`);
  const subLoaded = await cdp.waitFor(`document.querySelectorAll('#v-subs .sub-row .tok[data-word]').length > 5`, 10000);
  const animePlayerAudit = await cdp.eval(`(() => {
    ${BROWSER_HELPERS}
    const root = document.getElementById('v-subs');
    const neon = auditNeonShadows(root, '.sub-row, .sub-row-inner');
    const telemetry = findLeakedTelemetry(root);
    const subRows = [...document.querySelectorAll('#v-subs .sub-row')].slice(0, 10);
    let tokCount = 0;
    const deadSamples = [];
    for (const row of subRows) {
      const txtBox = row.querySelector('.sub-text') || row;
      const a = auditTokenizedJp(txtBox);
      tokCount += a.tokenCount;
      if (a.deadSamples.length) deadSamples.push(...a.deadSamples);
    }
    return { neon, telemetry, tokCount, deadSamples: deadSamples.slice(0, 3) };
  })()`);
  for (const o of animePlayerAudit.neon || []) neonOffenders.push(`anime-player:${o}`);
  // Cleanly stop media so GPU/CPU stay quiet
  await cdp.eval(`if (typeof clearLocalMedia === 'function') clearLocalMedia();`);
  await sleep(150);

  reporter.check(
    'UX-1: Anti-Neon Restraint — zero neon glow soup (>28px blur / >=3 chromatic layers) across reading views',
    neonOffenders.length === 0,
    neonOffenders.length ? neonOffenders.slice(0, 4).join(' | ') : 'Dictionary, Grammar, Cards, Profile & Anime Player clean',
  );
  if (grammarHardBorder.checked) {
    reporter.check(
      'UX-1b: Grammar Book ethereal example rows have zero hard clipped rectangular borders (rest & hover)',
      !grammarHardBorder.restHard && !grammarHardBorder.hoverHard,
      grammarHardBorder.detail,
    );
  }

  // ==========================================================================
  // UX-2: Pill & Badge Density Cap (<= 2 per focused lesson / reading row)
  // ==========================================================================
  await openDictionaryEntry(cdp, 'はず');
  const dictPills = await cdp.eval(`(() => {
    ${BROWSER_HELPERS}
    const rows = [...document.querySelectorAll('#ds-ex-list .ds-ex-card, #ds-ex-list .ds-ex-item')].filter(isVisible).slice(0, 8);
    let maxCount = 0, worst = '';
    for (const r of rows) {
      const c = countMicroPills(r);
      if (c.count > maxCount) { maxCount = c.count; worst = c.labels.join(', '); }
    }
    return { rows: rows.length, maxCount, worst };
  })()`);

  let grammarPills = { checked: false, maxCount: 0, worst: '', lessons: 0 };
  if (grammar.available && grammar.ready) {
    await detectAndOpenGrammarBook(cdp);
    grammarPills = await cdp.eval(`(() => {
      ${BROWSER_HELPERS}
      const lessons = [...document.querySelectorAll('#dg-stream .dg-lesson, #dg-stream [data-grammar-id]')].filter(isVisible).slice(0, 6);
      let maxCount = 0, worst = '';
      for (const l of lessons) {
        const c = countMicroPills(l);
        if (c.count > maxCount) { maxCount = c.count; worst = c.labels.join(', '); }
      }
      return { checked: true, lessons: lessons.length, maxCount, worst };
    })()`);
  }

  reporter.check(
    'UX-2: Pill & Badge Density Cap (<= 2 micro-pills/badges per focused lesson or reading example row)',
    dictPills.maxCount <= 2 && (!grammarPills.checked || grammarPills.maxCount <= 2),
    `dictMax=${dictPills.maxCount} (${dictPills.rows} rows)${grammarPills.checked ? `, grammarMax=${grammarPills.maxCount} (${grammarPills.lessons} lessons${grammarPills.worst ? ': ' + grammarPills.worst : ''})` : ''}`,
  );

  // ==========================================================================
  // UX-3: Invisible Intelligence Gate (zero raw model telemetry strings)
  // ==========================================================================
  const telemetryHits = [];
  for (const h of animePlayerAudit.telemetry || []) telemetryHits.push(`anime-player:${h}`);

  await openDictionaryEntry(cdp, 'はず');
  const dictTel = await cdp.eval(`(() => { ${BROWSER_HELPERS} return findLeakedTelemetry(document.getElementById('v-books')); })()`);
  for (const h of dictTel) telemetryHits.push(`dict:${h}`);

  let mapConstellation = { checked: false, visible: false, svgW: 0, svgH: 0, circles: 0, filaments: 0 };
  if (grammar.available && grammar.ready) {
    await detectAndOpenGrammarBook(cdp);
    const grTel = await cdp.eval(`(() => { ${BROWSER_HELPERS} return findLeakedTelemetry(document.getElementById('dict-grammar-stage')); })()`);
    for (const h of grTel) telemetryHits.push(`grammar-stream:${h}`);

    // Also inspect Chapters & Progress view (#dg-map) for zero telemetry AND real N5-N1 chapter groups + progress bars (zero SVG star-map clutter!)
    const mapAudit = await cdp.eval(`(async () => {
      ${BROWSER_HELPERS}
      const toggle = document.getElementById('dg-map-toggle') || document.getElementById('dg-spine-head');
      if (!toggle) return { hits: [], checked: false };
      toggle.click();
      await new Promise(r => setTimeout(r, 360));
      const mapEl = document.getElementById('dg-map');
      const visible = !!(mapEl && isVisible(mapEl));
      const hits = visible ? findLeakedTelemetry(mapEl) : [];
      const cards = visible ? mapEl.querySelectorAll('.dg-ch-card').length : 0;
      const groups = visible ? mapEl.querySelectorAll('.dg-idx-chapter').length : 0;
      const rows = visible ? mapEl.querySelectorAll('.dg-idx-row').length : 0;
      const svgCount = visible ? mapEl.querySelectorAll('svg.dg-map-svg').length : 0;
      // Toggle back to Cinema cleanly
      const closeBtn = document.querySelector('#dg-map [data-dg-map-close], #dg-map-close') || toggle;
      if (visible) {
        closeBtn.click();
        await new Promise(r => setTimeout(r, 220));
      }
      return { hits, checked: true, visible, cards, groups, rows, svgCount };
    })()`);
    for (const h of mapAudit.hits || []) telemetryHits.push(`grammar-chapters:${h}`);
    mapConstellation = mapAudit;
  }

  await cdp.gotoView('cards');
  await sleep(180);
  const cardsTel = await cdp.eval(`(() => { ${BROWSER_HELPERS} return findLeakedTelemetry(document.getElementById('v-cards')); })()`);
  for (const h of cardsTel) telemetryHits.push(`cards:${h}`);

  reporter.check(
    'UX-3: Invisible Intelligence Gate — zero raw telemetry strings (% Gain, #rank/total, Common/Core Ring)',
    telemetryHits.length === 0,
    telemetryHits.length ? telemetryHits.slice(0, 4).join(' | ') : '0 leaked telemetry strings across Dictionary, Grammar, Cards & Anime Player',
  );
  if (grammar.available && grammar.ready && mapConstellation?.checked) {
    reporter.check(
      'UX-3b: Grammar Chapters & Progress (#dg-map) renders N5–N1/Spoken chapter groups with progress bars and 0 SVG star-map clutter',
      mapConstellation.visible && mapConstellation.cards >= 6 && mapConstellation.groups >= 1 && mapConstellation.rows >= 20 && mapConstellation.svgCount === 0,
      `visible=${mapConstellation.visible}, cards=${mapConstellation.cards}, groups=${mapConstellation.groups}, rows=${mapConstellation.rows}, svg=${mapConstellation.svgCount}`,
    );
  }

  // ==========================================================================
  // UX-4: Zero Overlap Across All 4 Viewports (1440 / 1280 / 768 / 390) + 0px Horizontal Overflow
  // ==========================================================================
  for (const vp of VIEWPORTS) {
    await cdp.setViewport(vp.w, vp.h, 2);
    await sleep(180);
    const vpIssues = [];

    // 4a. Check horizontal overflow across core reading/utility views
    await openDictionaryEntry(cdp, 'はず');
    const dictOver = await cdp.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    if (dictOver > 2) vpIssues.push(`dict:+${dictOver}px overflow`);

    await cdp.gotoView('cards');
    await sleep(160);
    const cardsOver = await cdp.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    if (cardsOver > 2) vpIssues.push(`cards:+${cardsOver}px overflow`);

    await cdp.gotoView('profile', 'stats');
    await sleep(160);
    const profOver = await cdp.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    if (profOver > 2) vpIssues.push(`profile:+${profOver}px overflow`);

    // 4b. Grammar Book pairwise non-overlap & 0px overflow at this viewport
    if (grammar.available && grammar.ready) {
      await detectAndOpenGrammarBook(cdp);
      const checkGrammarGeometry = async label => cdp.eval(`(() => {
        ${BROWSER_HELPERS}
        const issues = [];
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        if (overflow > 2) issues.push('grammar(' + ${JSON.stringify(label)} + '):+' + overflow + 'px horiz overflow');

        const stage = document.getElementById('dict-grammar-stage');
        const stream = document.getElementById('dg-stream');
        const spine = document.getElementById('dg-spine');
        if (!stage || !isVisible(stage)) {
          issues.push('grammar(' + ${JSON.stringify(label)} + '):stage hidden');
          return issues;
        }

        const lessons = [...(stream || stage).querySelectorAll('.dg-lesson, [data-grammar-id], [data-dg-id]')].filter(isVisible);
        if (lessons.length === 0) {
          issues.push('grammar(' + ${JSON.stringify(label)} + '):0 visible lessons');
          return issues;
        }

        // 1) Pairwise non-overlap between ALL visible lessons (focused vs adjacent sinking lessons!)
        const lRects = lessons.map(el => ({
          id: el.dataset.grammarId || el.dataset.dgId || (el.textContent || '').trim().slice(0, 12),
          el,
          r: el.getBoundingClientRect(),
        }));
        for (let i = 0; i < lRects.length; i++) {
          for (let j = i + 1; j < lRects.length; j++) {
            const ov = rectOverlap(lRects[i].r, lRects[j].r, 1.5);
            if (ov.overlaps) {
              issues.push('lesson overlap ' + lRects[i].id + '<->' + lRects[j].id + ' (' + ov.ox + 'x' + ov.oy + 'px)');
            }
          }
        }

        // 2) Focused lesson internal content non-overlap (heading, intuition, structure/near, wrapped example rows)
        const focus = lessons.find(l => l.classList.contains('is-focus') || l.classList.contains('is-active') || l.getAttribute('aria-current') === 'true') || lessons[0];
        const fRect = focus.getBoundingClientRect();
        const exRows = [...focus.querySelectorAll('.dg-ex-row, .dg-ex, .dg-example, [data-dg-ex]')].filter(isVisible);
        const exRects = exRows.map((el, idx) => ({ idx, el, r: el.getBoundingClientRect() }));
        for (let i = 0; i < exRects.length; i++) {
          const cur = exRects[i];
          // Wrapped example text must not vertically clip inside overflow:hidden
          const jpEl = cur.el.querySelector('.dg-ex-jp, .dg-example-jp') || cur.el;
          const jpCs = getComputedStyle(jpEl);
          if ((jpCs.overflowY === 'hidden' || jpCs.overflowY === 'clip') && jpEl.scrollHeight > jpEl.clientHeight + 4) {
            issues.push('example[' + i + '] vertical clip (' + jpEl.scrollHeight + '>' + jpEl.clientHeight + ')');
          }
          // Example row must not spill past its parent lesson into the next sinking lesson
          if (cur.r.bottom > fRect.bottom + 3) {
            issues.push('example[' + i + '] spills below focused lesson (' + Math.round(cur.r.bottom - fRect.bottom) + 'px)');
          }
          for (let j = i + 1; j < exRects.length; j++) {
            const ov = rectOverlap(cur.r, exRects[j].r, 1.5);
            if (ov.overlaps) {
              issues.push('example overlap [' + i + ']<->[' + j + '] (' + ov.ox + 'x' + ov.oy + 'px)');
            }
          }
        }

        // Check direct non-example structural children inside focused lesson do not collide with each other or example rows
        const nonExBlocks = [...focus.children].filter(ch => isVisible(ch) && !ch.matches('.dg-ex-list, .dg-examples') && !ch.querySelector('.dg-ex-row, .dg-ex, .dg-example'));
        for (let i = 0; i < nonExBlocks.length; i++) {
          const br = nonExBlocks[i].getBoundingClientRect();
          for (let j = i + 1; j < nonExBlocks.length; j++) {
            const ov = rectOverlap(br, nonExBlocks[j].getBoundingClientRect(), 1.5);
            if (ov.overlaps) {
              issues.push('focused blocks[' + i + '<->' + j + '] overlap (' + ov.ox + 'x' + ov.oy + 'px)');
            }
          }
          for (const ex of exRects) {
            const ov = rectOverlap(br, ex.r, 1.5);
            if (ov.overlaps) {
              issues.push('focused content overlaps example[' + ex.idx + '] (' + ov.ox + 'x' + ov.oy + 'px)');
            }
          }
        }

        // 3) Vertical/top Progress Spine (#dg-spine) vs Stream / visible Focused Lesson non-overlap
        if (spine && isVisible(spine)) {
          const sr = spine.getBoundingClientRect();
          const stRect = stream ? stream.getBoundingClientRect() : null;
          const visF = stRect
            ? {
                left: Math.max(fRect.left, stRect.left),
                right: Math.min(fRect.right, stRect.right),
                top: Math.max(fRect.top, stRect.top),
                bottom: Math.min(fRect.bottom, stRect.bottom),
              }
            : fRect;
          const ov = rectOverlap(sr, visF, 1.5);
          if (ov.overlaps) {
            issues.push('spine overlaps focused lesson (' + ov.ox + 'x' + ov.oy + 'px)');
          }
        }

        // 4) Focused lesson must stay within viewport horizontal bounds (no right-edge clipping)
        if (fRect.right > window.innerWidth + 2 || fRect.left < -2) {
          issues.push('focused lesson out of horizontal viewport (' + Math.round(fRect.left) + '..' + Math.round(fRect.right) + ' vs ' + window.innerWidth + ')');
        }
        return issues;
      })()`);

      const initialGeom = await checkGrammarGeometry('top');
      vpIssues.push(...initialGeom);

      // Also test scrolled *shizumu/ukabu* transition on laptop (1280) and mobile (390)
      if (vp.w === 1280 || vp.w === 390) {
        await cdp.eval(`(() => {
          const sc = document.getElementById('dg-stream') || document.getElementById('dict-grammar-stage');
          if (sc) sc.scrollTop = Math.min(360, Math.max(120, Math.round(sc.scrollHeight * 0.15)));
        })()`);
        await sleep(220);
        const scrolledGeom = await checkGrammarGeometry('scrolled');
        vpIssues.push(...scrolledGeom);
        await cdp.eval(`(() => {
          const sc = document.getElementById('dg-stream') || document.getElementById('dict-grammar-stage');
          if (sc) sc.scrollTop = 0;
        })()`);
      }
    }

    reporter.check(
      `UX-4 [${vp.name} ${vp.w}x${vp.h}]: Zero overlap & 0px horizontal overflow`,
      vpIssues.length === 0,
      vpIssues.length ? vpIssues.slice(0, 4).join(' | ') : `all reading views${(grammar.available && grammar.ready) ? ' + Grammar Book (lessons, examples, spine)' : ''} 0 overlap, 0px overflow`,
    );
  }

  // Restore desktop viewport for UX-5 & UX-6
  await cdp.setViewport(1440, 900, 2);
  await sleep(180);

  // ==========================================================================
  // UX-5: App-Wide Japanese Brain Shift+Hover Parity
  // ==========================================================================
  // 5a. Dictionary Studio example sentences tokenized
  await openDictionaryEntry(cdp, 'はず');
  const dictTokAudit = await cdp.eval(`(() => {
    ${BROWSER_HELPERS}
    const list = document.getElementById('ds-ex-list');
    if (!list) return { hasExamples: false, tokenCount: 0, deadSamples: [] };
    const rows = [...list.querySelectorAll('.ds-ex-card, .ds-ex-item, .ds-ex-sent, .ds-ex-jp')].filter(isVisible);
    const sents = [...list.querySelectorAll('.ds-ex-sent')].filter(isVisible);
    let tokenCount = 0;
    const deadSamples = [];
    if (sents.length > 0) {
      for (const s of sents) {
        const a = auditTokenizedJp(s);
        tokenCount += a.tokenCount;
        deadSamples.push(...a.deadSamples);
      }
    } else {
      const a = auditTokenizedJp(list);
      tokenCount = a.tokenCount;
      deadSamples.push(...a.deadSamples);
    }
    return { hasExamples: rows.length > 0, tokenCount, deadSamples: deadSamples.slice(0, 3) };
  })()`);

  // 5b. Cards Studio sentence box tokenized (open first available card if editor is empty)
  await cdp.gotoView('cards');
  await sleep(240);
  const cardsTokAudit = await cdp.eval(`(async () => {
    ${BROWSER_HELPERS}
    let rubyBox = document.getElementById('cs-sent-ruby');
    if (!rubyBox || !isVisible(rubyBox) || !(rubyBox.textContent || '').trim()) {
      const firstCard = document.querySelector('#cs-rail-list .cs-rail-item, #cs-list .cs-card-row');
      if (firstCard) {
        firstCard.click();
        await new Promise(r => setTimeout(r, 320));
      }
    }
    rubyBox = document.getElementById('cs-sent-ruby');
    const txt = (rubyBox?.textContent || '').trim();
    const hasJp = /[\\u3040-\\u30FF\\u4E00-\\u9FFF]/.test(txt);
    if (!rubyBox || !isVisible(rubyBox) || !hasJp) {
      return { hasCardSentence: false, tokenCount: 0, deadSamples: [] };
    }
    const a = auditTokenizedJp(rubyBox);
    return { hasCardSentence: true, tokenCount: a.tokenCount, deadSamples: a.deadSamples };
  })()`);

  // 5c. Grammar Book tokenization + LIVE Shift+Hover opens #dict-pop cleanly!
  let grammarTokAudit = { checked: false, tokenCount: 0, deadSamples: [], popOpened: false, triedWord: '', popHasDef: false };
  if (grammar.available && grammar.ready) {
    await detectAndOpenGrammarBook(cdp);
    grammarTokAudit = await cdp.eval(`(async () => {
      ${BROWSER_HELPERS}
      const stream = document.getElementById('dg-stream');
      if (stream && stream.classList.contains('is-cinema-mode') && typeof dgPositionCinemaAt === 'function') {
        const p4 = typeof dgCinemaBeatTarget === 'function' ? dgCinemaBeatTarget(4) : 0.65;
        dgPositionCinemaAt(p4, false);
        if (typeof dgUpdateCinemaScroll === 'function') dgUpdateCinemaScroll();
        await new Promise(res => setTimeout(res, 140));
      }
      const focus = document.querySelector('#dg-stream .dg-lesson.is-focus, #dg-stream .dg-lesson.is-active, #dg-stream .dg-lesson');
      const exRows = focus ? [...focus.querySelectorAll('.dg-ex-row, .dg-ex, .dg-example, [data-dg-ex]')].filter(isVisible) : [];
      let tokenCount = 0;
      const deadSamples = [];
      for (const row of exRows) {
        const jpBox = row.querySelector('.dg-ex-jp, .dg-example-jp') || row;
        const a = auditTokenizedJp(jpBox);
        tokenCount += a.tokenCount;
        deadSamples.push(...a.deadSamples);
      }

      // Live Shift+Hover test on an interactive Japanese Brain token inside the Grammar Book!
      const toks = [...(focus || document.getElementById('dg-stream')).querySelectorAll('.dg-ex-row .tok[data-word], .dg-ex-row .jp-tok[data-word], .dg-ex-row .sub-tok[data-word], .dg-ex-jp .tok[data-word]')]
        .filter(t => isVisible(t) && t.dataset.autoign !== '1' && t.dataset.annot !== '1' && (t.dataset.word || '').trim().length >= 1);
      let popOpened = false, triedWord = '', popHasDef = false;
      const prevShift = typeof shiftHeld !== 'undefined' ? shiftHeld : false;
      if (typeof shiftHeld !== 'undefined') shiftHeld = true;
      for (const tk of toks.slice(0, 8)) {
        triedWord = tk.dataset.word || '';
        const r = tk.getBoundingClientRect();
        const evOpts = { bubbles: true, shiftKey: true, clientX: r.left + Math.min(6, r.width / 2), clientY: r.top + Math.min(6, r.height / 2) };
        tk.dispatchEvent(new PointerEvent('pointerover', { ...evOpts, pointerType: 'mouse' }));
        tk.dispatchEvent(new MouseEvent('mouseover', evOpts));
        await new Promise(res => setTimeout(res, 480));
        const pop = document.getElementById('dict-pop');
        if (pop && pop.classList.contains('open') && isVisible(pop)) {
          popOpened = true;
          popHasDef = (pop.textContent || '').trim().length > 4;
          break;
        }
      }
      if (typeof shiftHeld !== 'undefined') shiftHeld = prevShift;
      if (typeof closeDictPop === 'function') closeDictPop(true);
      return { checked: true, exCount: exRows.length, tokenCount, deadSamples: deadSamples.slice(0, 3), popOpened, triedWord, popHasDef };
    })()`);
  }

  const dictTokOk = !dictTokAudit.hasExamples || (dictTokAudit.tokenCount > 0 && dictTokAudit.deadSamples.length === 0);
  const cardsTokOk = !cardsTokAudit.hasCardSentence || (cardsTokAudit.tokenCount > 0 && cardsTokAudit.deadSamples.length === 0);
  const animeTokOk = !!subLoaded && animePlayerAudit.tokCount > 0 && animePlayerAudit.deadSamples.length === 0;
  reporter.check(
    'UX-5a: App-Wide Japanese Brain Tokenization — Dictionary, Cards Studio & Anime Player use interactive token spans',
    dictTokOk && cardsTokOk && animeTokOk,
    `dict=${dictTokAudit.tokenCount} toks (dead=${dictTokAudit.deadSamples.length}), cards=${cardsTokAudit.hasCardSentence ? cardsTokAudit.tokenCount + ' toks' : 'no active card'}, anime=${animePlayerAudit.tokCount} toks (dead=${animePlayerAudit.deadSamples.length})`,
  );
  if (grammarTokAudit.checked) {
    reporter.check(
      'UX-5b: Grammar Book Japanese Brain — examples tokenized (0 dead JP) & Shift+Hover opens #dict-pop cleanly',
      grammarTokAudit.exCount > 0 && grammarTokAudit.tokenCount > 0 && grammarTokAudit.deadSamples.length === 0 && grammarTokAudit.popOpened && grammarTokAudit.popHasDef,
      `examples=${grammarTokAudit.exCount}, toks=${grammarTokAudit.tokenCount}, dead=${grammarTokAudit.deadSamples.length}, shiftHoverWord="${grammarTokAudit.triedWord}", popOpen=${grammarTokAudit.popOpened}`,
    );
  }

  // ==========================================================================
  // UX-6: Dual-Theme (Dark Obsidian & Washi Paper) x Corners (Sharp & Rounded)
  // ==========================================================================
  const themeMatrix = [
    { theme: 'dark', rounded: false, label: 'Dark + Sharp' },
    { theme: 'dark', rounded: true, label: 'Dark + Rounded' },
    { theme: 'washi', rounded: false, label: 'Washi + Sharp' },
    { theme: 'washi', rounded: true, label: 'Washi + Rounded' },
  ];
  const themeIssues = [];

  for (const cfg of themeMatrix) {
    await cdp.setTheme(cfg.theme);
    await cdp.eval(`(() => {
      if (typeof applyRoundedEdges === 'function') applyRoundedEdges(${cfg.rounded});
      else if (${cfg.rounded}) document.documentElement.setAttribute('data-corners', 'rounded');
      else document.documentElement.removeAttribute('data-corners');
    })()`);
    await sleep(200);

    // Check Dictionary Words view contrast & state
    await openDictionaryEntry(cdp, 'はず');
    const dictThemeChk = await cdp.eval(`(() => {
      ${BROWSER_HELPERS}
      const isWashi = ${JSON.stringify(cfg.theme === 'washi')};
      const wantAttr = ${JSON.stringify(cfg.theme)};
      const gotTheme = document.documentElement.getAttribute('data-theme');
      const gotRounded = document.documentElement.getAttribute('data-corners') === 'rounded';
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const sampleEl = document.querySelector('#ds-headword, #ds-sense-list .ds-sense-item, #ds-empty h2');
      let ratio = 99, bgLum = isWashi ? 1 : 0;
      if (sampleEl && isVisible(sampleEl)) {
        const fg = parseRgba(getComputedStyle(sampleEl).color);
        const bg = effectiveBg(sampleEl, isWashi);
        bgLum = +relLum(bg).toFixed(3);
        ratio = +contrastRatio(compositeOver(fg, bg), bg).toFixed(2);
      }
      return { gotTheme, wantAttr, gotRounded, overflow, ratio, bgLum };
    })()`);

    if (dictThemeChk.gotTheme !== cfg.theme) themeIssues.push(`${cfg.label} dict: data-theme=${dictThemeChk.gotTheme}`);
    if (dictThemeChk.gotRounded !== cfg.rounded) themeIssues.push(`${cfg.label} dict: rounded=${dictThemeChk.gotRounded}`);
    if (dictThemeChk.overflow > 2) themeIssues.push(`${cfg.label} dict: +${dictThemeChk.overflow}px overflow`);
    if (dictThemeChk.ratio < 4.5) themeIssues.push(`${cfg.label} dict: low contrast ${dictThemeChk.ratio}:1`);
    if (cfg.theme === 'washi' && dictThemeChk.bgLum < 0.55) themeIssues.push(`${cfg.label} dict: washi bg too dark (lum=${dictThemeChk.bgLum})`);
    if (cfg.theme === 'dark' && dictThemeChk.bgLum > 0.25) themeIssues.push(`${cfg.label} dict: dark bg too light (lum=${dictThemeChk.bgLum})`);

    // Check Grammar Book contrast & state (when mounted)
    if (grammar.available && grammar.ready) {
      await detectAndOpenGrammarBook(cdp);
      const grThemeChk = await cdp.eval(`(() => {
        ${BROWSER_HELPERS}
        const isWashi = ${JSON.stringify(cfg.theme === 'washi')};
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const focus = document.querySelector('#dg-stream .dg-lesson.is-focus, #dg-stream .dg-lesson.is-active, #dg-stream .dg-lesson');
        const headEl = focus?.querySelector('.dg-pattern, h2, h3, .dg-head');
        const proseEl = focus?.querySelector('.dg-intuition, .dg-ex-jp, p');
        const measure = el => {
          if (!el || !isVisible(el)) return null;
          const fg = parseRgba(getComputedStyle(el).color);
          const bg = effectiveBg(el, isWashi);
          return { ratio: +contrastRatio(compositeOver(fg, bg), bg).toFixed(2), bgLum: +relLum(bg).toFixed(3) };
        };
        return { overflow, head: measure(headEl), prose: measure(proseEl) };
      })()`);

      if (grThemeChk.overflow > 2) themeIssues.push(`${cfg.label} grammar: +${grThemeChk.overflow}px overflow`);
      if (grThemeChk.head && grThemeChk.head.ratio < 3.0) themeIssues.push(`${cfg.label} grammar head: low contrast ${grThemeChk.head.ratio}:1`);
      if (grThemeChk.prose && grThemeChk.prose.ratio < 4.5) themeIssues.push(`${cfg.label} grammar prose: low contrast ${grThemeChk.prose.ratio}:1`);
      const bgLum = grThemeChk.prose?.bgLum ?? grThemeChk.head?.bgLum;
      if (bgLum !== undefined) {
        if (cfg.theme === 'washi' && bgLum < 0.55) themeIssues.push(`${cfg.label} grammar: washi bg too dark (lum=${bgLum})`);
        if (cfg.theme === 'dark' && bgLum > 0.25) themeIssues.push(`${cfg.label} grammar: dark bg too light (lum=${bgLum})`);
      }
    }
  }

  // ==========================================================================
  // UX-7: Design-Language Coherence & Native Switcher Parity (Dark & Washi, Sharp & Rounded)
  // ==========================================================================
  const switcherIssues = [];
  let modePillDrift = { checked: false, wRect: null, gRect: null };
  const switcherMatrix = [
    { theme: 'dark', rounded: false, tag: 'dark-sharp' },
    { theme: 'dark', rounded: true, tag: 'dark-rounded' },
    { theme: 'washi', rounded: false, tag: 'washi-sharp' },
  ];
  for (const scfg of switcherMatrix) {
    await cdp.setTheme(scfg.theme);
    await cdp.eval(`(() => {
      if (typeof applyRoundedEdges === 'function') applyRoundedEdges(${scfg.rounded});
      else if (${scfg.rounded}) document.documentElement.setAttribute('data-corners', 'rounded');
      else document.documentElement.removeAttribute('data-corners');
    })()`);
    await sleep(180);

    // 7a. Dictionary mode switcher (#dict-mode-words / #dict-mode-grammar) + sibling #ds-rail-tabs + 0px Words<->Grammar drift
    await openDictionaryEntry(cdp, 'はず');
    const dictSwRes = await cdp.eval(`(() => {
      ${BROWSER_HELPERS}
      const isWashi = ${JSON.stringify(scfg.theme === 'washi')};
      const out = [];
      const pane = document.getElementById('v-books');
      const shell = pane?.querySelector('.ds-shell');
      const stage = document.getElementById('ds-stage');
      const sib = document.getElementById('ds-rail-tabs');
      if (sib && isVisible(sib)) {
        const sibAct = sib.querySelector('.on, .active, [aria-selected="true"]');
        out.push(...auditModeSwitcher(sib, sibAct, { label: '${scfg.tag}:dict-rail-tabs', isWashi }));
      }
      const wordsBtn = document.getElementById('dict-mode-words');
      const gramBtn = document.getElementById('dict-mode-grammar');
      let pillRect = null;
      if (wordsBtn && gramBtn) {
        const track = document.getElementById('dict-mode-bar')
          || wordsBtn.closest('.dg-mode-seg, .cs-seg-group, .fr-layout-pills, .watch-hub-pills, [role="tablist"]')
          || wordsBtn.parentElement;
        if (track && isVisible(track)) {
          const r = track.getBoundingClientRect();
          pillRect = { left: +r.left.toFixed(1), top: +r.top.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) };
        }
        const activeBtn = [wordsBtn, gramBtn].find(b => b.classList.contains('on') || b.classList.contains('active') || b.getAttribute('aria-selected') === 'true') || wordsBtn;
        out.push(...auditModeSwitcher(track, activeBtn, {
          label: '${scfg.tag}:dict-mode-switcher(words)',
          isWashi,
          siblingTrack: sib,
          paneEl: pane,
          shellEl: shell,
          stageEl: stage,
        }));
      }
      return { issues: out, pillRect };
    })()`);
    switcherIssues.push(...dictSwRes.issues);

    if (grammar.available && grammar.ready) {
      await detectAndOpenGrammarBook(cdp);
      const gramSwRes = await cdp.eval(`(() => {
        ${BROWSER_HELPERS}
        const isWashi = ${JSON.stringify(scfg.theme === 'washi')};
        const wordsBtn = document.getElementById('dict-mode-words');
        const gramBtn = document.getElementById('dict-mode-grammar');
        if (!wordsBtn || !gramBtn) return { issues: [], pillRect: null };
        const track = document.getElementById('dict-mode-bar')
          || gramBtn.closest('.dg-mode-seg, .cs-seg-group, .fr-layout-pills, .watch-hub-pills, [role="tablist"]')
          || gramBtn.parentElement;
        let pillRect = null;
        if (track && isVisible(track)) {
          const r = track.getBoundingClientRect();
          pillRect = { left: +r.left.toFixed(1), top: +r.top.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) };
        }
        const activeBtn = [gramBtn, wordsBtn].find(b => b.classList.contains('on') || b.classList.contains('active') || b.getAttribute('aria-selected') === 'true') || gramBtn;
        return { issues: auditModeSwitcher(track, activeBtn, { label: '${scfg.tag}:dict-mode-switcher(grammar)', isWashi }), pillRect };
      })()`);
      switcherIssues.push(...gramSwRes.issues);
      if (scfg.tag === 'dark-sharp') {
        modePillDrift = { checked: true, wRect: dictSwRes.pillRect, gRect: gramSwRes.pillRect };
      }
    }

    // 7b. Profile floating liquid-glass switcher (.fr-layout-pills)
    await cdp.gotoView('profile', 'stats');
    await sleep(160);
    const profSwIssues = await cdp.eval(`(() => {
      ${BROWSER_HELPERS}
      const isWashi = ${JSON.stringify(scfg.theme === 'washi')};
      const track = document.querySelector('#v-profile .fr-layout-pills');
      const act = track?.querySelector('.on, .active, [aria-selected="true"]');
      return auditModeSwitcher(track, act, { label: '${scfg.tag}:profile-pills', isWashi });
    })()`);
    switcherIssues.push(...profSwIssues);

    // 7c. Anime floating liquid-glass switcher (.watch-hub-pills)
    await cdp.gotoView('anime');
    await sleep(160);
    const animeSwIssues = await cdp.eval(`(() => {
      ${BROWSER_HELPERS}
      const isWashi = ${JSON.stringify(scfg.theme === 'washi')};
      const track = document.querySelector('#v-anime .watch-hub-pills');
      const act = track?.querySelector('.on, .active, [aria-selected="true"]');
      return auditModeSwitcher(track, act, { label: '${scfg.tag}:anime-hub-pills', isWashi });
    })()`);
    switcherIssues.push(...animeSwIssues);
  }

  // ==========================================================================
  // UX-8: Adjacent Sibling Component Parity (Anti-Reinvent-The-Wheel)
  // ==========================================================================
  await cdp.setTheme('dark');
  await cdp.eval(`if (typeof applyRoundedEdges === 'function') applyRoundedEdges(false); else document.documentElement.removeAttribute('data-corners');`);
  await cdp.gotoView('cards');
  await cdp.waitFor(`typeof autopilotState === 'undefined' || autopilotState.loaded`, 5000);
  await sleep(240);

  const siblingParity = await cdp.eval(`(() => {
    ${BROWSER_HELPERS}
    const issues = [];
    const rail = document.querySelector('#v-cards .cs-rail');
    const railList = document.getElementById('cs-rail-list');

    // 1. No invented control strips (#cs-ap-strip) or legacy custom monster cards (.cs-ap-card) in #v-cards .cs-rail
    const apStrip = document.getElementById('cs-ap-strip');
    if (apStrip && rail && rail.contains(apStrip) && isVisible(apStrip)) {
      issues.push('invented #cs-ap-strip still visible inside #v-cards .cs-rail');
    }
    const monsterCards = rail ? [...rail.querySelectorAll('.cs-ap-card')].filter(isVisible) : [];
    if (monsterCards.length > 0) {
      issues.push('legacy custom .cs-ap-card monster(s) found (' + monsterCards.length + ') instead of native highlighted .cs-deck-item.is-autopilot rows');
    }

    // 2. Geometry & Action-Control Parity inside #cs-rail-list (variant .is-autopilot vs vetted native .cs-deck-item)
    const nativeRows = railList
      ? [...railList.querySelectorAll('.cs-deck-item:not(.is-autopilot), .cs-rail-item:not(.is-autopilot)')].filter(isVisible)
      : [];
    const variantRows = railList
      ? [...railList.querySelectorAll('.is-autopilot, .cs-ap-card, [data-ap-card]')].filter(isVisible)
      : [];

    if (nativeRows.length > 0 && variantRows.length > 0) {
      const nativeHeights = nativeRows.map(el => el.getBoundingClientRect().height).sort((a, b) => a - b);
      const nativeH = nativeHeights[Math.floor(nativeHeights.length / 2)];
      const nativeR = parseFloat(getComputedStyle(nativeRows[0]).borderTopLeftRadius) || 0;
      const nativeMaxBtnW = Math.max(
        0,
        ...nativeRows.flatMap(r => [...r.querySelectorAll('button')].filter(isVisible).map(b => b.getBoundingClientRect().width)),
      );

      for (let i = 0; i < variantRows.length; i++) {
        const vr = variantRows[i];
        const vh = vr.getBoundingClientRect().height;
        const vRad = parseFloat(getComputedStyle(vr).borderTopLeftRadius) || 0;
        if (Math.abs(vh - nativeH) > 14) {
          issues.push('variant[' + i + '] height mismatch (' + Math.round(vh) + 'px vs native ' + Math.round(nativeH) + 'px, delta>' + 14 + 'px)');
        }
        if (Math.abs(vRad - nativeR) > 4) {
          issues.push('variant[' + i + '] radius mismatch (' + vRad + 'px vs native ' + nativeR + 'px, delta>4px)');
        }
        const oversizedBtn = [...vr.querySelectorAll('button')].filter(isVisible).find(b => b.getBoundingClientRect().width > 64);
        if (oversizedBtn && nativeMaxBtnW <= 48) {
          issues.push('variant[' + i + '] injects oversized CTA button "' + (oversizedBtn.textContent || '').trim().slice(0, 20) + '" (' + Math.round(oversizedBtn.getBoundingClientRect().width) + 'px > 64px)');
        }
      }
    } else if (variantRows.length > 0) {
      // Even when manual queue is empty, variant rows still must not inject oversized text CTA buttons (> 64px)
      for (let i = 0; i < variantRows.length; i++) {
        const oversizedBtn = [...variantRows[i].querySelectorAll('button')].filter(isVisible).find(b => b.getBoundingClientRect().width > 64);
        if (oversizedBtn) {
          issues.push('variant[' + i + '] injects oversized CTA button "' + (oversizedBtn.textContent || '').trim().slice(0, 20) + '" (' + Math.round(oversizedBtn.getBoundingClientRect().width) + 'px > 64px)');
        }
      }
    }

    // 3. Nav-rail / Sangoland Dock sibling parity (within <= 2px)
    const nav = document.getElementById('main-nav') || document.querySelector('nav');
    const navAp = document.getElementById('nav-autopilot-btn');
    const isSangos = document.body.classList.contains('sangos-on');
    let navMatched = false, navDetail = 'missing';
    if (isSangos && (!nav || !isVisible(nav))) {
      const dockBtns = [...document.querySelectorAll('#sangos-dock .sangos-dock-btn')].filter(isVisible);
      if (dockBtns.length < 2) {
        issues.push('Sangoland #sangos-dock missing visible app icons (' + dockBtns.length + ')');
      } else {
        const refR = dockBtns[0].getBoundingClientRect();
        let maxD = 0;
        for (let i = 1; i < dockBtns.length; i++) {
          const r = dockBtns[i].getBoundingClientRect();
          maxD = Math.max(maxD, Math.abs(r.width - refR.width), Math.abs(r.height - refR.height));
        }
        navMatched = maxD <= 2;
        navDetail = 'sangos-dock ' + dockBtns.length + ' icons (' + Math.round(refR.width) + 'x' + Math.round(refR.height) + ', delta=' + maxD.toFixed(1) + 'px)';
        if (!navMatched) issues.push('Sangoland dock icon size mismatch (delta=' + maxD.toFixed(1) + 'px > 2px)');
      }
    } else if (!navAp || !nav || !nav.contains(navAp) || !isVisible(navAp)) {
      issues.push('#nav-autopilot-btn missing or hidden in #main-nav');
    } else {
      const apR = navAp.getBoundingClientRect();
      const sameKindSel = navAp.classList.contains('app-pill') ? 'button.app-pill' : 'button.icon-btn';
      const siblings = [...nav.querySelectorAll(sameKindSel)].filter(b => b !== navAp && isVisible(b));
      if (siblings.length === 0) {
        issues.push('#nav-autopilot-btn has no visible sibling ' + sameKindSel + ' in #main-nav');
      } else {
        const refR = siblings[0].getBoundingClientRect();
        const dw = Math.abs(apR.width - refR.width);
        const dh = Math.abs(apR.height - refR.height);
        navMatched = dw <= 2 && dh <= 2;
        navDetail = Math.round(apR.width) + 'x' + Math.round(apR.height) + ' vs sibling ' + Math.round(refR.width) + 'x' + Math.round(refR.height);
        if (!navMatched) {
          issues.push('#nav-autopilot-btn size mismatch (' + navDetail + ', max delta 2px)');
        }
      }
    }

    return {
      issues,
      nativeCount: nativeRows.length,
      variantCount: variantRows.length,
      navDetail,
    };
  })()`);

  // ==========================================================================
  // UX-9: Universal Liquid Glass Zero-Blue + Monolithic Grammar Chrome Ratchet (/fix)
  // ==========================================================================
  let lgAudit = { checked: false, issues: [], accVal: '', rowCount: 0 };
  if (grammar.available && grammar.ready) {
    await cdp.setViewport(1280, 760, 2);
    await cdp.eval(`(() => {
      document.documentElement.setAttribute('data-theme', 'sumi');
      document.documentElement.setAttribute('data-glass', 'on');
    })()`);
    await detectAndOpenGrammarBook(cdp);
    lgAudit = await cdp.eval(`(() => {
      ${BROWSER_HELPERS}
      const issues = [];
      // 1. Universal Liquid Glass Zero-Blue check under sumi + data-glass="on"
      const accVal = getComputedStyle(document.documentElement).getPropertyValue('--acc').trim();
      const probe = document.createElement('div');
      probe.style.color = 'var(--acc)';
      document.body.appendChild(probe);
      const accRgb = parseRgba(getComputedStyle(probe).color);
      probe.remove();
      if (accRgb.b - accRgb.r >= 60 && accRgb.b >= 180) {
        issues.push('sumi --acc leaked flat blue (' + accVal + ')');
      }
      // 2. Cinema top-right clutter must be GONE
      if (document.querySelectorAll('#dg-stream .dg-cinema-topbar').length > 0) {
        issues.push('dg-cinema-topbar clutter still mounted in Cinema');
      }
      // 3. Left-rail 2-way Liquid Glass toggle (Cinema | Book) + docked Glossary button left of filter
      const leftRail = document.getElementById('books-left-rail');
      const viewSeg = document.querySelector('#books-left-rail #dg-view-seg');
      const mapDockBtn = document.querySelector('#books-left-rail #dg-map-toggle');
      const modeBar = document.querySelector('#books-left-rail #dict-mode-bar');
      if (!leftRail || !isVisible(leftRail)) {
        issues.push('missing persistent #books-left-rail');
      }
      if (!viewSeg || !isVisible(viewSeg)) {
        issues.push('missing #dg-view-seg inside #books-left-rail');
      } else {
        const btns = viewSeg.querySelectorAll('.dg-view-seg-btn');
        if (btns.length !== 2) issues.push('#dg-view-seg expected 2 icon toggles (Cinema|Book), got ' + btns.length);
        if (!mapDockBtn || !isVisible(mapDockBtn)) issues.push('missing docked #dg-map-toggle button left of #dg-search-inp');
        if (modeBar && isVisible(modeBar)) {
          const vr = viewSeg.getBoundingClientRect();
          const mr = modeBar.getBoundingClientRect();
          if (vr.top < mr.bottom - 1 || vr.left < mr.left - 3) {
            issues.push('#dg-view-seg misaligned under #dict-mode-bar (' + vr.left.toFixed(1) + ',' + vr.top.toFixed(1) + ' vs ' + mr.left.toFixed(1) + ',' + mr.bottom.toFixed(1) + ')');
          }
        }
      }
      // 4. Horizontal N5-N1 tiered progress bar directly beneath Cinema arrows + continuum
      const jlptRail = document.getElementById('dg-jlpt-rail');
      const jlptTiers = jlptRail ? jlptRail.querySelectorAll('.dg-jlpt-tier') : [];
      if (!jlptRail || !isVisible(jlptRail) || jlptTiers.length !== 5) {
        issues.push('#dg-jlpt-rail missing or incomplete (' + jlptTiers.length + '/5 tiers)');
      } else {
        const rr = jlptRail.getBoundingClientRect();
        if (rr.width <= rr.height) {
          issues.push('#dg-jlpt-rail must be horizontal below dock (got ' + Math.round(rr.width) + 'x' + Math.round(rr.height) + ')');
        }
      }
      // 4b. Top-right Grammar DM + Card parity actions visible in Cinema & Textbook
      const topActs = document.querySelector('#dg-stream .dg-top-acts, #dg-stream .dg-lesson-topbar .ds-top-acts');
      if (!topActs || !topActs.querySelector('[data-dg-share-dm]') || !topActs.querySelector('[data-dg-make-card]')) {
        issues.push('Grammar view missing top-right DM / Make Card parity actions');
      }
      // 5. Highlight group (.dg-hl-group) must use positive layout padding (zero overlap with adjacent tokens like 52)
      const hlGrp = document.querySelector('#dg-stream .dg-hl-group');
      if (hlGrp && isVisible(hlGrp)) {
        const gr = hlGrp.getBoundingClientRect();
        const prevEl = hlGrp.previousElementSibling;
        const nextEl = hlGrp.nextElementSibling;
        if (prevEl && isVisible(prevEl) && prevEl.getBoundingClientRect().right > gr.left + 1) {
          issues.push('.dg-hl-group overlaps previous token "' + (prevEl.textContent || '').trim() + '"');
        }
        if (nextEl && isVisible(nextEl) && gr.right > nextEl.getBoundingClientRect().left + 1) {
          issues.push('.dg-hl-group overlaps next token "' + (nextEl.textContent || '').trim() + '"');
        }
      }
      // 6. Clickable step arrows + full-pill continuum + Priority/Ignore buttons centered above horizontal N5-N1 bar
      const stepArrows = document.querySelector('#dg-stream .dg-step-arrows');
      const activeBeatLayer = document.querySelector('#dg-stream .dg-beat-layer.is-active') || document.querySelector('#dg-stream .dg-beat-layer');
      if (stepArrows && isVisible(stepArrows) && activeBeatLayer) {
        const ar = stepArrows.getBoundingClientRect();
        const br = activeBeatLayer.getBoundingClientRect();
        const dxCenter = Math.abs((ar.left + ar.width / 2) - (br.left + br.width / 2));
        if (dxCenter > 3) {
          issues.push('.dg-step-arrows off-center from Cinema stage by ' + dxCenter.toFixed(1) + 'px');
        }
        if (jlptRail && isVisible(jlptRail)) {
          const rr = jlptRail.getBoundingClientRect();
          if (rr.top < ar.bottom - 4) {
            issues.push('#dg-jlpt-rail (' + Math.round(rr.top) + ') must sit below .dg-step-arrows (' + Math.round(ar.bottom) + ')');
          }
        }
        const gCont = stepArrows.querySelector('.dg-cont-bar.dict-cont-bar.is-fused');
        const sBtn = stepArrows.querySelector('.dg-step-btn');
        const ignBtn = stepArrows.querySelector('[data-dg-toggle-ignore]');
        if (!ignBtn) {
          issues.push('Cinema dock missing Ignore (—) parity button');
        }
        if (document.querySelector('[data-ds-st="priority"], [data-dg-toggle-priority], [data-ds-rtab="priority"], #vp-tab-pri')) {
          issues.push('archived Priority UI control still mounted');
        }
        if (!gCont || !isVisible(gCont)) {
          issues.push('missing unified .dg-cont-bar haptic continuum capsule inside Cinema bottom dock');
        } else {
          const gr = gCont.getBoundingClientRect();
          const sr = sBtn ? sBtn.getBoundingClientRect() : null;
          if (sr && Math.abs(gr.height - sr.height) > 2.5) {
            issues.push('.dg-cont-bar height (' + gr.height.toFixed(1) + 'px) != .dg-step-btn (' + sr.height.toFixed(1) + 'px)');
          }
          if (!gCont.querySelector('.dg-cont-track .dg-cont-val')) {
            issues.push('.dg-cont-val must live inside .dg-cont-track so 1.00 fills 100% of pill');
          }
          const valTxt = (gCont.querySelector('.dg-cont-val')?.textContent || '').trim();
          if (!/^(?:0\\.\\d\\d|1\\.00)$/.test(valTxt)) {
            issues.push('.dg-cont-val invalid continuum readout: ' + valTxt);
          }
          if (gCont.querySelectorAll('[data-dg-cont-st]').length !== 3) {
            issues.push('.dg-cont-bar missing 3 regime segments (unseen/reading/settled)');
          }
        }
      }
      // 7. Canonical Golden Oracle formatter & Spoken Voice vs Forward Explanation sub-beat parser check
      if (typeof dgFormatProseHtml === 'function') {
        const sample = dgFormatProseHtml('Compare 「俺も」 vs **[[俺でさえ]]** -> *shock* <script>x</script>');
        if (sample.includes('[[') || sample.includes('**') || sample.includes('<script>')) {
          issues.push('dgFormatProseHtml leaked raw markup or unescaped HTML');
        }
        if (!sample.includes('dg-fmt-target') || !sample.includes('dg-fmt-em') || !sample.includes('dg-fmt-ital') || !sample.includes('dg-fmt-arrow') || !sample.includes('dg-fmt-vs')) {
          issues.push('dgFormatProseHtml missing canonical SANGO_ORACLE_FORMAT_V1 spans');
        }
      }
      if (typeof dgBuildExplanationSubBeats === 'function') {
        const sbs = dgBuildExplanationSubBeats("When a hidden cause clicks, わけだ is that quiet 'aha!' moment: 'Oh, he grew up in Sapporo—*no wonder* he's unfazed by this snow!' It bridges evidence cleanly.");
        if (sbs.length !== 3 || sbs[0].kind !== 'explain' || sbs[1].kind !== 'voice' || sbs[2].kind !== 'explain') {
          issues.push('dgBuildExplanationSubBeats failed to separate explain/voice/explain (' + sbs.map(x => x.kind).join(',') + ')');
        }
        if (sbs[1] && (sbs[1].text.startsWith('he grew up') || !sbs[1].text.startsWith('Oh,'))) {
          issues.push('dgBuildExplanationSubBeats truncated spoken voice quote: ' + sbs[1].text.slice(0, 32));
        }
      }
      // 8. Left spine double-entendre continuum rows (>=36px) with Liquid Glass checkmarks, DM/Card hover actions & learned above unseen
      const rows = [...document.querySelectorAll('#dg-spine-list .dg-spine-row')];
      if (!rows.length) {
        issues.push('0 spine rows');
      } else {
        const firstH = rows[0].getBoundingClientRect().height;
        if (firstH < 36) issues.push('spine row too cramped (' + Math.round(firstH) + 'px < 36px)');
        if (!rows[0].querySelector('.dg-spine-chk')) issues.push('missing Liquid Glass .dg-spine-chk button');
        if (!rows[0].querySelector('.dg-row-fill')) issues.push('missing double-entendre .dg-row-fill continuum bar on spine row');
        if (!rows[0].querySelector('.dg-spine-acts [data-dg-share-dm]') || !rows[0].querySelector('.dg-spine-acts [data-dg-make-card]')) {
          issues.push('missing DM / Make Card hover actions on grammar spine row');
        }
        // Learned (settled) items must appear ABOVE upcoming items so user can scroll UP to see previously learned grammar!
        const firstSettledIdx = rows.findIndex(r => r.classList.contains('is-settled'));
        const firstUnseenIdx = rows.findIndex(r => !r.classList.contains('is-settled') && !r.classList.contains('is-ignored'));
        if (firstSettledIdx !== -1 && firstUnseenIdx !== -1 && firstSettledIdx > firstUnseenIdx) {
          issues.push('settled items appear below unseen items (cannot scroll up to learned grammar)');
        }
      }
      return { checked: true, issues, accVal, rowCount: rows.length };
    })()`);

    // 9. Word Dictionary open-canvas parity & zero #ds-mono-tile / #ds-ex-tile overlap ratchet
    await openDictionaryWords(cdp);
    await cdp.eval(`if (typeof dsOpenWord === 'function') dsOpenWord('親しい')`);
    await sleep(900);
    const wordOverlapCheck = await cdp.eval(`(() => {
      const issues = [];
      const mono = document.getElementById('ds-mono-tile');
      const ex = document.getElementById('ds-ex-tile');
      if (mono && !mono.hidden && ex && !ex.hidden) {
        const mr = mono.getBoundingClientRect();
        const er = ex.getBoundingClientRect();
        if (mr.bottom > er.top + 1) {
          issues.push('#ds-mono-tile overlaps #ds-ex-tile by ' + Math.round(mr.bottom - er.top) + 'px');
        }
      }
      const wordRows = document.querySelectorAll('#ds-rail-list .ds-rail-item');
      if (wordRows.length > 0) {
        if (!wordRows[0].querySelector('.ds-row-fill')) {
          issues.push('Word left-rail rows missing double-entendre .ds-row-fill continuum bar');
        }
        const activeRow = document.querySelector('#ds-rail-list .ds-rail-item.on') || wordRows[0];
        const rr = activeRow.getBoundingClientRect();
        for (const btn of activeRow.querySelectorAll('.ds-rail-acts button')) {
          const br = btn.getBoundingClientRect();
          if (br.width > 0 && br.right > rr.right + 1) {
            issues.push('Word rail action button clips past right edge (' + Math.round(br.right) + ' > ' + Math.round(rr.right) + ')');
          }
        }
      }
      const dsTabs = document.getElementById('ds-rail-tabs');
      const dsSearchDock = document.getElementById('ds-search-mode-btn');
      if (dsTabs && dsTabs.querySelectorAll('button').length !== 2) {
        issues.push('#ds-rail-tabs expected 2 pills (Learn|Known), got ' + dsTabs.querySelectorAll('button').length);
      }
      if (!dsSearchDock) {
        issues.push('missing docked #ds-search-mode-btn button left of #ds-search-inp');
      }
      return issues;
    })()`);
    lgAudit.issues.push(...wordOverlapCheck);
  }

  // ==========================================================================
  // UX-10: Profile & Trade Desk Open-Canvas, Zero Box-Nesting, Terse Chrome & Peer Card Media
  // ==========================================================================
  await cdp.setTheme('dark');
  await cdp.setViewport(1280, 760, 2);
  await cdp.gotoView('profile', 'stats');
  await cdp.waitFor(`!!document.querySelector('#prof-seed-root .prof-orbital-hero')`, 6000);
  await sleep(260);

  const profileAudit = await cdp.eval(`(async () => {
    ${BROWSER_HELPERS}
    const issues = [];
    const BANNED_PROSE = /Click any bar|Engine-matched|What You Bring|What .+ Brings|Study Modalities|Golden i\\+1|Exact i\\+1|Seen Show|Explore Known Lists|Spoiler Shield/i;

    const checkNoFrostedBox = (root, selectors, labelPrefix) => {
      for (const sel of selectors) {
        const els = [...root.querySelectorAll(sel)].filter(isVisible);
        for (const el of els.slice(0, 8)) {
          const hb = hasHardBoxBorder(el);
          if (hb.hard) {
            issues.push(labelPrefix + ' ' + sel + ' has hard box border: ' + hb.reason);
          }
          const bg = parseRgba(getComputedStyle(el).backgroundColor);
          if (bg.a >= 0.04) {
            issues.push(labelPrefix + ' ' + sel + ' has frosted/opaque box fill (alpha=' + bg.a.toFixed(2) + ')');
          }
        }
      }
    };

    const profRoot = document.getElementById('v-profile');
    if (!profRoot) return { issues: ['#v-profile missing'], peerChecked: false, cardImgsChecked: 0 };

    // 1. Personal Profile open-canvas, Monolith Kanji Banner, Vocab Bubbles, Grammar Spine & Unboxed Zone Graph check
    checkNoFrostedBox(profRoot, ['.prof-orbital-hero', '.prof-timeline-card', '.prof-axis-row', '.prof-lg-row', '.prof-bento-card', '#vp-rank-card'], 'personal');
    const heroEl = profRoot.querySelector('.prof-orbital-hero');
    if (heroEl) {
      if (heroEl.querySelector('.cmp-hero-orb, .cmp-orbit-ring')) {
        issues.push('personal hero still renders tiny orbiting dots (keep orbits strictly for shared peer shows)');
      }
      if (heroEl.querySelector('.rank-pill, .prof-grade-pill')) {
        issues.push('personal hero duplicates rank/grade in extra pills on top of Sunset');
      }
      const sunEl = heroEl.querySelector('.prof-orbital-sunset');
      const coreEl = heroEl.querySelector('.prof-orbit-core');
      if (sunEl && coreEl) {
        const sr = sunEl.getBoundingClientRect();
        const cr = coreEl.getBoundingClientRect();
        if (sr.top >= cr.top - 12) {
          issues.push('personal Sunset is buried behind avatar/name instead of rising cleanly above');
        }
      }
      const kCanvas = heroEl.querySelector('#prof-kanji-canvas');
      if (!kCanvas || kCanvas.getBoundingClientRect().width < 300 || kCanvas.getBoundingClientRect().height < 140) {
        issues.push('Monolith 2,136 Kanji Banner canvas missing or collapsed');
      }
      const kNum = heroEl.querySelector('.prof-kanji-hero-num');
      if (!kNum || !/[0-9]/.test(kNum.textContent || '')) {
        issues.push('Monolith Kanji monumental readout missing');
      }
      const vbOrbs = heroEl.querySelectorAll('.prof-vb-orb');
      if (vbOrbs.length < 45) {
        issues.push('Core Vocab bubble field missing horizon slots (found ' + vbOrbs.length + ')');
      }
      const gCells = heroEl.querySelectorAll('.prof-gc-cell');
      if (gCells.length !== 5) {
        issues.push('Grammar Charge Spine must show all 5 JLPT cells (found ' + gCells.length + ')');
      }
    }
    const rankStage = document.getElementById('prof-drawer-absorption');
    const rankSvg = document.querySelector('#vp-rank-card svg');
    if (!rankStage || rankStage.hidden || !rankSvg || rankSvg.getBoundingClientRect().height < 180) {
      issues.push('Unified 0-6 Zone Graph must be visible directly below Monolith Banner (not buried in hidden drawer)');
    }
    if (profRoot.querySelector('.prof-rings-center')) {
      issues.push('redundant rank text still mounted inside concentric rings center');
    }
    const srsBar = document.querySelector('#sangos-atom-cards .sangos-srs-bar');
    if (srsBar && getComputedStyle(srsBar).justifyContent === 'center') {
      issues.push('#sangos-atom-cards .sangos-srs-bar centered under top-center Sangoland window chrome');
    }
    const statsPane = document.getElementById('prof-pane-stats');
    if (statsPane && getComputedStyle(statsPane).maxWidth !== 'none') {
      issues.push('#prof-pane-stats constrains side margins with max-width=' + getComputedStyle(statsPane).maxWidth);
    }
    if (document.body.classList.contains('sangos-on')) {
      const foldBar = document.querySelector('#v-profile .prof-fold-bar');
      if (foldBar && getComputedStyle(foldBar).position !== 'absolute') {
        issues.push('#v-profile .prof-fold-bar is not transparent overlay (position=' + getComputedStyle(foldBar).position + ')');
      }
    }
    const personalTxt = (profRoot.innerText || '').trim();
    const pHit = personalTxt.match(BANNED_PROSE);
    if (pHit) issues.push('personal profile leaked filler prose: "' + pHit[0] + '"');
    const pNeon = auditNeonShadows(profRoot, '.prof-orbital-hero, .prof-timeline-card, .prof-axis-row, .prof-lg-row');
    for (const o of pNeon) issues.push('personal neon: ' + o);

    // 2. Peer Profile & Direction 3 Trade Desk check (3D Stacked Decks + Collectible Coin Shooter)
    const stObj = typeof state !== 'undefined' ? state : (window.state || null);
    const accounts = Array.isArray(stObj?.accounts) ? stObj.accounts : [];
    const meId = stObj?.active_account?.id || '';
    const peer = accounts.find(a => a.id === 'u-schoenin-17163') || accounts.find(a => a.id && a.id !== meId);
    let peerChecked = false;
    let cardImgsChecked = 0;
    if (peer && typeof openPeerProfile === 'function') {
      openPeerProfile(peer.id);
      const deadline = Date.now() + 6500;
      while (Date.now() < deadline) {
        if (document.querySelector('#cmp-trade-body .td-decks-row')) break;
        await new Promise(r => setTimeout(r, 120));
      }
      await new Promise(r => setTimeout(r, 260));
      const cmpShell = document.getElementById('cmp-shell');
      const tradeBody = document.getElementById('cmp-trade-body');
      if (cmpShell && tradeBody) {
        peerChecked = true;
        checkNoFrostedBox(cmpShell, ['.cmp-hero-unified', '.td-deck-col', '.td-coin-shooter'], 'peer');
        if (cmpShell.querySelector('.cmp-hero-unified .cmp-orbit-ring')) {
          issues.push('peer hero renders per-avatar orbit rings (must show ONLY shared shows around Sync Sunset)');
        }
        if (tradeBody.querySelector('.td-card-slot, .td-card-meta, .td-badge')) {
          issues.push('Trade Desk still mounts forbidden box-in-box wrapper (.td-card-slot/.td-card-meta/.td-badge)');
        }
        const tdCards = [...tradeBody.querySelectorAll('.ca-card.td-card')];
        for (const c of tdCards) {
          if (!c.parentElement || !c.parentElement.classList.contains('td-deck-top')) {
            issues.push('Trade Desk .ca-card is not mounted cleanly on .td-deck-top');
            break;
          }
        }
        if (cmpShell.querySelector('[data-td-filter]')) {
          issues.push('Trade Desk still mounts removed All/Decks/Tokens toggle ([data-td-filter])');
        }
        const pokerCanvas = tradeBody.querySelector('#td-poker-canvas');
        if (!pokerCanvas) {
          issues.push('3D Poker Chip WebGL canvas (#td-poker-canvas) missing');
        }
        const coins = tradeBody.querySelectorAll('.td-coin-lane .td-coin');
        if (!coins.length) {
          issues.push('3D Poker Chip interactive targets (.td-coin-lane .td-coin) missing');
        }
        const peerTxt = (cmpShell.innerText || '').trim();
        const tHit = peerTxt.match(BANNED_PROSE);
        if (tHit) issues.push('peer Trade Desk leaked filler prose: "' + tHit[0] + '"');

        const tdNeon = auditNeonShadows(cmpShell, '.cmp-hero-unified, .td-deck-col, .ca-card.td-card, .td-coin-shooter, .td-coin');
        for (const o of tdNeon) issues.push('peer neon: ' + o);

        // Verify peer deck card thumbnail URL returns 200 OK and loads with naturalWidth > 0
        const peerDeck = tradeBody.querySelector('[data-td-deck-col="them"]');
        if (peerDeck) {
          const imgs = [...peerDeck.querySelectorAll('.ca-card.td-card img.ca-art-top')];
          for (const img of imgs.slice(0, 2)) {
            const src = img.getAttribute('src') || '';
            if (!src) continue;
            cardImgsChecked++;
            try {
              const resp = await fetch(src, { credentials: 'include' });
              if (!resp.ok) {
                issues.push('peer card thumbnail HTTP ' + resp.status + ': ' + src);
              }
            } catch (e) {
              issues.push('peer card thumbnail fetch error: ' + src);
            }
            const card = img.closest('.ca-card');
            if (card && !card.classList.contains('is-shielded')) {
              img.loading = 'eager';
              img.scrollIntoView({ block: 'center' });
              const t0 = Date.now();
              while ((!img.complete || img.naturalWidth === 0) && Date.now() - t0 < 2500) {
                await new Promise(r => setTimeout(r, 80));
              }
              if (!img.complete || img.naturalWidth === 0) {
                issues.push('peer card thumbnail blank (naturalWidth=0): ' + src);
              }
            }
          }
        }
      }
      // Restore back to personal profile cleanly
      if (typeof viewingProfileId !== 'undefined') viewingProfileId = '';
      if (typeof renderMyProfilePane === 'function') renderMyProfilePane();
    }
    // 3. Sangoland boot hydration ratchet: renderAll() while curTab==='anime' MUST still hydrate a visible Profile tile!
    if (window.SangOS && typeof window.SangOS.isTabVisible === 'function' && window.SangOS.isTabVisible('profile') && typeof renderAll === 'function') {
      const prevTab = typeof curTab !== 'undefined' ? curTab : 'profile';
      const seedEl = document.getElementById('prof-seed-root');
      if (seedEl) seedEl.innerHTML = '';
      if (typeof curTab !== 'undefined') curTab = 'anime';
      renderAll();
      const rehydrated = !!document.querySelector('#prof-seed-root .prof-monolith-hero');
      if (typeof curTab !== 'undefined') curTab = prevTab;
      if (!rehydrated) {
        issues.push('Sangoland visible Profile tile stayed blank when renderAll() ran while curTab==="anime"');
      }
    }
    return { issues, peerChecked, cardImgsChecked };
  })()`);

  // ==========================================================================
  // UX-11: Canonical UI System Compliance (Orbs, Bars, Unread Red & Washi Cool Porcelain)
  // ==========================================================================
  await cdp.setViewport(1280, 760, 2);
  await cdp.setTheme('dark');
  await openDictionaryEntry(cdp, 'はず');
  await sleep(180);
  const canonDark = await cdp.eval(`(() => {
    ${BROWSER_HELPERS}
    const issues = [];
    const rs = getComputedStyle(document.documentElement);
    for (const v of ['--sg-orb-xs', '--sg-orb-sm', '--sg-orb-md', '--sg-orb-lg', '--sg-rail-h', '--sg-unread', '--sg-r-pill']) {
      if (!rs.getPropertyValue(v).trim()) issues.push('missing canonical root token ' + v);
    }
    // Check circular orbs in Books/Dictionary are true circles on the canonical ladder (22/24/30/34/44/62px)
    const ALLOWED_ORBS = [22, 24, 30, 34, 36, 44, 62];
    const orbSels = ['#books-rail-toggle-btn', '.ds-rail-icon-btn', '.ds-top-acts .cs-shot-dm-btn', '.sango-orb'];
    let orbsChecked = 0;
    for (const sel of orbSels) {
      for (const el of [...document.querySelectorAll(sel)].filter(isVisible).slice(0, 4)) {
        orbsChecked++;
        const r = el.getBoundingClientRect();
        const rad = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
        if (Math.abs(r.width - r.height) > 2) {
          issues.push('dark orb non-square ' + sel + ' (' + r.width.toFixed(0) + 'x' + r.height.toFixed(0) + ')');
        }
        if (rad < r.height / 2 - 1) {
          issues.push('dark orb square impostor ' + sel + ' (r=' + rad + 'px on ' + r.height.toFixed(0) + 'px)');
        }
        if (!ALLOWED_ORBS.some(s => Math.abs(r.height - s) <= 2)) {
          issues.push('dark orb off-ladder size ' + sel + ' (' + r.height.toFixed(1) + 'px)');
        }
      }
    }
    // Check unread badges use single canonical --sg-unread (#F43F5E -> rgb(244,63,94))
    const unreadProbe = document.createElement('span');
    unreadProbe.style.background = 'var(--sg-unread)';
    document.body.appendChild(unreadProbe);
    const wantUnread = parseRgba(getComputedStyle(unreadProbe).backgroundColor);
    unreadProbe.remove();
    for (const el of [...document.querySelectorAll('.sangos-dock-badge, .sangos-srs-cnt, .prof-dm-pip, .prof-dm-peer-badge, .nav-notif-badge')]) {
      const bg = parseRgba(getComputedStyle(el).backgroundColor);
      if (bg.a > 0.5 && (Math.abs(bg.r - wantUnread.r) > 6 || Math.abs(bg.g - wantUnread.g) > 6 || Math.abs(bg.b - wantUnread.b) > 6)) {
        issues.push('unread badge color drift on ' + (el.id || el.className) + ' (got rgb(' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + '))');
      }
    }
    return { issues, orbsChecked };
  })()`);

  // Check Washi Cool Porcelain compliance (zero warm-beige r-b > 12 drift on porcelain surfaces) & canonical 3px bars
  await cdp.setTheme('washi');
  await cdp.gotoView('profile', 'stats');
  await sleep(220);
  const canonWashi = await cdp.eval(`(() => {
    ${BROWSER_HELPERS}
    const issues = [];
    // Check visible canonical progress rails on Profile are 3px pills
    let railsChecked = 0;
    for (const sel of ['.prof-seed-rk-track', '.prof-lg-meter', '.rank-bar-track']) {
      for (const el of [...document.querySelectorAll(sel)].filter(isVisible).slice(0, 3)) {
        railsChecked++;
        const r = el.getBoundingClientRect();
        if (r.height > 4.5) issues.push('washi rail too thick ' + sel + ' (' + r.height.toFixed(1) + 'px > 4.5px)');
      }
    }
    // Check porcelain surfaces carry zero warm-beige cast (r - b <= 10 when light)
    const porcelainSels = ['#v-profile .fr-layout-pills', '.prof-hero-orb', '#sangos-dock'];
    let porcelainChecked = 0;
    for (const sel of porcelainSels) {
      const el = document.querySelector(sel);
      if (!el || !isVisible(el)) continue;
      porcelainChecked++;
      const bg = parseRgba(getComputedStyle(el).backgroundColor);
      if (bg.a >= 0.4 && bg.r > 200 && (bg.r - bg.b) > 10) {
        issues.push('washi warm-beige leak on ' + sel + ' (rgb=' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + ')');
      }
    }
    return { issues, railsChecked, porcelainChecked };
  })()`);
  const canonIssues = [...(canonDark.issues || []), ...(canonWashi.issues || [])];

  // ==========================================================================
  // UX-12: Couch Party (Profile PFP Right-Click, Zero Dock Bloat & Toggle)
  // ==========================================================================
  const couchPartyAudit = await cdp.eval(`(async () => {
    ${BROWSER_HELPERS}
    const issues = [];
    if (document.getElementById('sangos-dock-party')) {
      issues.push('dock bloat: #sangos-dock-party must not be added to dock');
    }
    const pfpBtn = document.getElementById('sangos-dock-pfp');
    if (!pfpBtn) {
      issues.push('missing #sangos-dock-pfp on Sangoland dock');
      return { issues, peersFound: 0 };
    }
    if (typeof openCouchPartyPop !== 'function' || typeof getCouchPartyMembers !== 'function') {
      issues.push('Couch Party globals not mounted');
      return { issues, peersFound: 0 };
    }
    // Right-click Profile PFP -> open dock context menu -> click Couch Party item!
    pfpBtn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    await new Promise(r => setTimeout(r, 120));
    const cpCtxItem = document.querySelector('#sangos-dock-ctx [data-ctx-act="couch-party"]');
    if (!cpCtxItem || !isVisible(cpCtxItem)) {
      issues.push('Profile PFP right-click menu missing Couch Party item');
      return { issues, peersFound: 0 };
    }
    cpCtxItem.click();
    await new Promise(r => setTimeout(r, 140));
    const pop = document.getElementById('couch-party-pop');
    if (!pop || pop.hidden || !isVisible(pop)) {
      issues.push('#couch-party-pop did not open from Profile PFP right-click');
      return { issues, peersFound: 0 };
    }
    const bgW = parseRgba(getComputedStyle(pop).backgroundColor);
    if (bgW.a >= 0.4 && bgW.r > 200 && (bgW.r - bgW.b) > 10) {
      issues.push('washi warm-beige cast on #couch-party-pop (rgb=' + Math.round(bgW.r) + ',' + Math.round(bgW.g) + ',' + Math.round(bgW.b) + ')');
    }
    const rows = [...pop.querySelectorAll('.cp-row')];
    let toggledOk = true;
    if (rows.length > 0) {
      const firstId = rows[0].dataset.cpToggle;
      rows[0].click();
      await new Promise(r => setTimeout(r, 120));
      const members = getCouchPartyMembers({ silent: true });
      if (!members.includes(firstId)) {
        issues.push('clicking friend row did not add member to Couch Party');
        toggledOk = false;
      }
      if (!pfpBtn.classList.contains('has-couch-party')) {
        issues.push('Profile PFP missing .has-couch-party indicator when party active');
        toggledOk = false;
      }
      // Clear back to pristine solo state
      await clearCouchParty(true);
      await new Promise(r => setTimeout(r, 80));
      if (getCouchPartyMembers({ silent: true }).length !== 0 || pfpBtn.classList.contains('has-couch-party')) {
        issues.push('clearCouchParty did not restore solo state');
      }
    }
    closeCouchPartyPop();
    return { issues, peersFound: rows.length, toggledOk };
  })()`);

  // Restore pristine state for downstream tiers
  await cdp.setTheme('dark');
  await cdp.eval(`if (typeof applyRoundedEdges === 'function') applyRoundedEdges(${!!initialRounded}); else if (${!!initialRounded}) document.documentElement.setAttribute('data-corners', 'rounded'); else document.documentElement.removeAttribute('data-corners');`);
  await openDictionaryWords(cdp);
  await cdp.setViewport(1440, 900, 2);

  reporter.check(
    'UX-6a: Dual-Theme (Dark Obsidian & Washi Paper) x Corners (Sharp & Rounded) contrast & layout parity',
    themeIssues.length === 0,
    themeIssues.length ? themeIssues.slice(0, 4).join(' | ') : `all 4 theme x corner states crisp on Dictionary${(grammar.available && grammar.ready) ? ' & Grammar Book' : ''}`,
  );
  reporter.check(
    'UX-7: Design-Language Coherence & Native Switcher Parity (warm frosted glass pills, 0 cold-navy slabs, 0 raw underlines, aligned placement)',
    switcherIssues.length === 0,
    switcherIssues.length ? switcherIssues.slice(0, 4).join(' | ') : `all mode switchers${grammar.available ? ' (incl. Words|Grammar)' : ''} match native Sango liquid-glass pill primitive in Dark & Washi (Sharp & Rounded)`,
  );
  if (grammar.available && grammar.ready && modePillDrift?.checked) {
    const wr = modePillDrift.wRect;
    const gr = modePillDrift.gRect;
    const dx = wr && gr ? Math.abs(wr.left - gr.left) : 999;
    const dy = wr && gr ? Math.abs(wr.top - gr.top) : 999;
    reporter.check(
      'UX-7b: 0px Mode-Pill Drift — #dict-mode-bar stays locked (<=2px dx/dy) when toggling Words <-> Grammar',
      !!wr && !!gr && dx <= 2 && dy <= 2,
      wr && gr
        ? `words=(${wr.left},${wr.top}) vs grammar=(${gr.left},${gr.top}), drift=(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`
        : `missing pill rect (words=${!!wr}, grammar=${!!gr})`,
    );
  }
  reporter.check(
    'UX-8: Adjacent Sibling Component Parity (Autopilot rows match native queue geometry/controls, 0 #cs-ap-strip/.cs-ap-card, #nav-autopilot-btn <=2px parity)',
    siblingParity.issues.length === 0,
    siblingParity.issues.length
      ? siblingParity.issues.slice(0, 4).join(' | ')
      : `native=${siblingParity.nativeCount}, autopilot=${siblingParity.variantCount}, navBtn=${siblingParity.navDetail}`,
  );
  if (lgAudit.checked) {
    reporter.check(
      'UX-9: Liquid Glass Zero-Blue Regime & Clean Left-Spine Grammar Chrome (sumi+glass=on, 0 top-right clutter, learned above active)',
      lgAudit.issues.length === 0,
      lgAudit.issues.length ? lgAudit.issues.join(' | ') : `sumi --acc=${lgAudit.accVal}, ${lgAudit.rowCount} spine rows with glass checkmarks, 0 top-right clutter`,
    );
  }
  reporter.check(
    'UX-10: Profile & Trade Desk Open-Canvas (0 frosted structural boxes, 0 card wrappers/badge strips, 0 filler prose, peer card thumbnails HTTP 200 + naturalWidth > 0)',
    profileAudit.issues.length === 0,
    profileAudit.issues.length
      ? profileAudit.issues.slice(0, 4).join(' | ')
      : `open-canvas verified (peerChecked=${profileAudit.peerChecked}, peerCardImgs=${profileAudit.cardImgsChecked})`,
  );
  reporter.check(
    'UX-11: Canonical UI System Compliance (4-size orb ladder, 0 square orb impostors, 3px rails, 1 unread red, Cool Porcelain Washi)',
    canonIssues.length === 0,
    canonIssues.length
      ? canonIssues.slice(0, 4).join(' | ')
      : `orbs=${canonDark.orbsChecked}, rails=${canonWashi.railsChecked}, porcelain=${canonWashi.porcelainChecked} verified`,
  );
  reporter.check(
    'UX-12: Couch Party via Profile PFP Right-Click (Zero Dock Bloat, Liquid Glass Popover & Toggle)',
    (couchPartyAudit.issues || []).length === 0,
    (couchPartyAudit.issues || []).length
      ? couchPartyAudit.issues.slice(0, 4).join(' | ')
      : `peers=${couchPartyAudit.peersFound}, zero dock bloat + PFP right-click menu + cool-porcelain popover verified`,
  );
  reporter.check(
    'UX-6b: Zero JS exceptions across all UX aesthetic, viewport, Shift+Hover & theme checks',
    cdp.jsExceptions.length === 0,
    cdp.jsExceptions.length ? cdp.jsExceptions.slice(0, 2).join(' | ') : '0 exceptions',
  );

  reporter.endTier();
}
