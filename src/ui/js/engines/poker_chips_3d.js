/* ============================================================================
 * SANGO 3D POKER CHIP EXCHANGE ENGINE (Three.js r170 WebGL2)
 * - Sculpted clay-composite poker chips with 6 inlaid casino edge spots,
 *   metallic inner track, clearcoat sheen, and 2x-DPI CanvasTexture Japanese faces
 * - Real proportional 3D stacked chip towers for both players (feel the flex!)
 * - Table-slide deceleration + damped gyroscopic coin-wobble physics
 * - Dual-theme Dark Obsidian & Washi Paper parity, off-tab GPU pause, zero leaks
 * ============================================================================ */

const SangoPoker3D = (() => {
  const CHIP_R = 0.94;
  const CHIP_H = 0.175;
  const CHIP_SEG = 44;
  const MAX_STACK_CHIPS = 88;
  const REST_ROT_Y = Math.PI * 0.5; // Aligns CylinderGeometry top-cap UV upright toward camera!

  const st = {
    THREE: null,
    canvas: null,
    host: null,
    hitLayer: null,
    renderer: null,
    scene: null,
    camera: null,
    pmremTex: null,
    ro: null,
    io: null,
    inView: true,
    raf: 0,
    lastTs: 0,
    theme: 'dark',
    meCol: '#F59E0B',
    peerCol: '#F43F5E',
    meCount: 0,
    peerCount: 0,
    meName: '',
    peerName: '',

    // Shared geometries & materials
    chipGeom: null,
    shadowGeom: null,
    shadowTex: null,
    sideTexCache: new Map(),
    backTexCache: new Map(),
    faceTexCache: new Map(),

    // 3D Stack Towers (InstancedMesh — 1 draw call per player pile!)
    meTowerGroup: null,
    peerTowerGroup: null,
    meInst: null,
    peerInst: null,
    meTowerLayout: [],
    peerTowerLayout: [],
    meVisibleChips: 0,
    peerVisibleChips: 0,
    meImpactBounce: 0,
    peerImpactBounce: 0,
    meTowerHover: false,
    peerTowerHover: false,
    meTowerRuffle: 0,
    peerTowerRuffle: 0,

    // 6 active center table chips + flying claimed/skipped chips
    slots: [],   // [{ word, sub, isKata, isLead, mesh, shadow, x,y,z, tx,ty,tz, vx,vy,vz, rotY, spinV, wobbleAmp, wobblePhase, lift, tiltX, tiltZ, entering }]
    flyers: [],  // [{ mode, mesh, shadow, t, dur, sx,sy,sz, cx,cy,cz, ex,ey,ez, spinV, onDone }]
    hoverIdx: -1,
    hoverNx: 0,
    hoverNy: 0,
    tableW: 12.8,
    disposed: false,
  };

  function getCurTheme() {
    return document.documentElement.dataset.theme === 'washi' ? 'washi' : 'dark';
  }

  function loadThree() {
    if (st.THREE) return Promise.resolve(st.THREE);
    if (typeof ensureArenaThree === 'function') {
      return ensureArenaThree().then(mod => { st.THREE = mod; return mod; });
    }
    return import('/vendor/three.module.min.js').then(mod => { st.THREE = mod; return mod; });
  }

  function hexToRgb(hex) {
    const clean = String(hex || '#F59E0B').replace('#', '').trim();
    const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
    const n = parseInt(full, 16) || 0xF59E0B;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function mixHex(hexA, hexB, t) {
    const a = hexToRgb(hexA);
    const b = hexToRgb(hexB);
    const r = Math.round(a.r + (b.r - a.r) * t);
    const g = Math.round(a.g + (b.g - a.g) * t);
    const bl = Math.round(a.b + (b.b - a.b) * t);
    return `rgb(${r},${g},${bl})`;
  }

  function getShadowTex(THREE) {
    if (st.shadowTex) return st.shadowTex;
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 128;
    const ctx = cv.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
    g.addColorStop(0, 'rgba(0,0,0,0.62)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.34)');
    g.addColorStop(0.84, 'rgba(0,0,0,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    st.shadowTex = tex;
    return tex;
  }

  // Procedural casino clay side-edge texture: 6 alternating inlaid stripes + subtle milled grip
  function getSideTex(THREE, accentHex, theme) {
    const key = `${accentHex}|${theme}`;
    if (st.sideTexCache.has(key)) return st.sideTexCache.get(key);
    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = 64;
    const ctx = cv.getContext('2d');
    const isWashi = theme === 'washi';
    const baseCol = isWashi ? '#EFECE4' : '#171B2C';
    const pinCol = isWashi ? '#FFFFFF' : '#F8FAFC';

    ctx.fillStyle = baseCol;
    ctx.fillRect(0, 0, 512, 64);

    // Subtle vertical clay-composite edge milling lines
    ctx.fillStyle = isWashi ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.045)';
    for (let x = 0; x < 512; x += 6) {
      ctx.fillRect(x, 0, 2, 64);
    }

    // 6 bold radial inlaid casino edge stripes (classic Monte Carlo / Paulson pattern)
    const spots = 6;
    const step = 512 / spots;
    for (let i = 0; i < spots; i++) {
      const cx = i * step + step * 0.5;
      // Wide main color clay inlay
      ctx.fillStyle = accentHex;
      ctx.fillRect(cx - 19, 0, 38, 64);
      // Crisp twin ivory/platinum micro-pins flanking center
      ctx.fillStyle = pinCol;
      ctx.fillRect(cx - 5, 0, 10, 64);
      // Hairline bevel shadows on inlay seams
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(cx - 20, 0, 1.5, 64);
      ctx.fillRect(cx + 19, 0, 1.5, 64);
    }

    // Top & bottom chamfer specular bands
    const topGrad = ctx.createLinearGradient(0, 0, 0, 12);
    topGrad.addColorStop(0, 'rgba(255,255,255,0.42)');
    topGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, 512, 12);

    const botGrad = ctx.createLinearGradient(0, 52, 0, 64);
    botGrad.addColorStop(0, 'rgba(0,0,0,0)');
    botGrad.addColorStop(1, 'rgba(0,0,0,0.42)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, 52, 512, 12);

    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    st.sideTexCache.set(key, tex);
    return tex;
  }

  // Procedural luxury top face texture for stacked & active chips
  function createFaceTex(THREE, word, subTag, accentHex, isKata, isLead, theme, isStackCap = false) {
    const key = `${word}|${subTag}|${accentHex}|${isKata ? 1 : 0}|${isLead ? 1 : 0}|${theme}|${isStackCap ? 1 : 0}`;
    if (st.faceTexCache.has(key)) return st.faceTexCache.get(key);

    const S = isStackCap ? 256 : 512;
    const cv = document.createElement('canvas');
    cv.width = S;
    cv.height = S;
    const ctx = cv.getContext('2d');
    const c = S / 2;
    const R = S * 0.495;
    const isWashi = theme === 'washi';

    // 1. Outer molded clay body
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, R, 0, Math.PI * 2);
    ctx.clip();

    const bodyGrad = ctx.createRadialGradient(c * 0.78, c * 0.74, R * 0.08, c, c, R);
    if (isWashi) {
      bodyGrad.addColorStop(0, '#FFFFFF');
      bodyGrad.addColorStop(0.72, '#EDE8DE');
      bodyGrad.addColorStop(1, '#D5CFC3');
    } else {
      bodyGrad.addColorStop(0, mixHex('#232942', accentHex, isKata ? 0.22 : 0.14));
      bodyGrad.addColorStop(0.72, '#141827');
      bodyGrad.addColorStop(1, '#0B0D18');
    }
    ctx.fillStyle = bodyGrad;
    ctx.fillRect(0, 0, S, S);

    // 2. 6 Radial Casino Edge Spots wrapping onto the top rim (aligned with side stripes!)
    const spots = 6;
    for (let i = 0; i < spots; i++) {
      const a0 = (i / spots) * Math.PI * 2;
      const halfSpan = 0.225;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, R + 2, a0 - halfSpan, a0 + halfSpan);
      ctx.closePath();
      ctx.fillStyle = accentHex;
      ctx.fill();

      // Inner white/platinum center pinstripe
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, R + 2, a0 - 0.055, a0 + 0.055);
      ctx.closePath();
      ctx.fillStyle = isWashi ? '#FFFFFF' : 'rgba(248,250,252,0.92)';
      ctx.fill();
    }

    // 3. Outer molded lip bevel ring
    ctx.beginPath();
    ctx.arc(c, c, R * 0.96, 0, Math.PI * 2);
    ctx.strokeStyle = isWashi ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = S * 0.012;
    ctx.stroke();

    // 4. Recessed Center Medallion (covers the inner portion of edge spots cleanly)
    const medR = R * 0.775;
    ctx.beginPath();
    ctx.arc(c, c, medR, 0, Math.PI * 2);
    const medGrad = ctx.createRadialGradient(c * 0.82, c * 0.76, medR * 0.06, c, c, medR);
    if (isWashi) {
      medGrad.addColorStop(0, isKata ? '#F4FAFF' : '#FFFEFC');
      medGrad.addColorStop(0.82, isKata ? '#E4F3FE' : '#F3F0E9');
      medGrad.addColorStop(1, isKata ? '#CDE8FB' : '#E5E0D6');
    } else {
      medGrad.addColorStop(0, isKata ? '#1B2A42' : (isLead ? '#162A29' : '#1E2236'));
      medGrad.addColorStop(0.75, '#111423');
      medGrad.addColorStop(1, '#090B15');
    }
    ctx.fillStyle = medGrad;
    ctx.fill();

    // Recessed rim inner shadow + subtle metallic collar
    ctx.lineWidth = S * 0.016;
    ctx.strokeStyle = isWashi ? 'rgba(15,23,42,0.16)' : 'rgba(0,0,0,0.62)';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(c, c, medR * 0.945, 0, Math.PI * 2);
    ctx.lineWidth = S * 0.006;
    ctx.strokeStyle = isLead
      ? (isWashi ? 'rgba(16,185,129,0.72)' : 'rgba(110,231,183,0.75)')
      : (isKata
        ? (isWashi ? 'rgba(2,132,199,0.58)' : 'rgba(125,211,252,0.62)')
        : (isWashi ? 'rgba(15,23,42,0.20)' : 'rgba(255,255,255,0.22)'));
    ctx.stroke();

    // 5. Fine Dashed Casino Micro-Track Inside Medallion
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, medR * 0.875, 0, Math.PI * 2);
    ctx.setLineDash([S * 0.022, S * 0.022]);
    ctx.lineWidth = S * 0.0055;
    ctx.strokeStyle = isWashi
      ? 'rgba(15,23,42,0.18)'
      : mixHex('#FFFFFF', accentHex, 0.45);
    ctx.globalAlpha = isWashi ? 0.55 : 0.36;
    ctx.stroke();
    ctx.restore();

    // 6. Crisp Typography or Stack Emblem
    if (isStackCap) {
      // Elegant minimalist Sango diamond + coral crest on stack caps
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(Math.PI / 4);
      const d = medR * 0.28;
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = S * 0.02;
      ctx.strokeRect(-d, -d, d * 2, d * 2);
      ctx.fillStyle = isWashi ? 'rgba(15,23,42,0.10)' : 'rgba(255,255,255,0.08)';
      ctx.fillRect(-d * 0.55, -d * 0.55, d * 1.1, d * 1.1);
      ctx.restore();
    } else if (word) {
      const len = [...word].length;
      const fontSize = len <= 2 ? S * 0.22
        : (len === 3 ? S * 0.185
          : (len === 4 ? S * 0.15
            : (len === 5 ? S * 0.128
              : (len <= 7 ? S * 0.105 : S * 0.086))));

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${Math.round(fontSize)}px "Zen Kaku Gothic New", "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif`;

      const yWord = subTag ? c - S * 0.044 : c + S * 0.004;
      if (!isWashi) {
        ctx.shadowColor = 'rgba(0,0,0,0.72)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
      }
      ctx.fillStyle = isWashi ? '#0F172A' : '#FFFFFF';
      ctx.fillText(word, c, yWord, medR * 1.56);

      if (subTag) {
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.font = `800 ${Math.round(S * 0.062)}px "Plus Jakarta Sans", "Zen Kaku Gothic New", sans-serif`;
        ctx.fillStyle = isKata
          ? (isWashi ? '#0284C7' : '#7DD3FC')
          : (isWashi ? '#475569' : 'rgba(248,250,252,0.68)');
        ctx.fillText(subTag, c, c + S * 0.15, medR * 1.40);
      }
    }

    // Subtle specular sheen across upper-left arc
    const gloss = ctx.createLinearGradient(0, 0, S * 0.72, S * 0.72);
    gloss.addColorStop(0, isWashi ? 'rgba(255,255,255,0.30)' : 'rgba(255,255,255,0.12)');
    gloss.addColorStop(0.45, 'rgba(255,255,255,0)');
    ctx.fillStyle = gloss;
    ctx.fillRect(0, 0, S, S);

    ctx.restore();

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    // Cap cache size cleanly so memory stays bounded during marathon sessions
    if (st.faceTexCache.size > 160) {
      const firstKey = st.faceTexCache.keys().next().value;
      const old = st.faceTexCache.get(firstKey);
      if (old) old.dispose();
      st.faceTexCache.delete(firstKey);
    }
    st.faceTexCache.set(key, tex);
    return tex;
  }

  function makeChipMesh(THREE, word, subTag, accentHex, isKata, isLead, theme) {
    const sideTex = getSideTex(THREE, accentHex, theme);
    const faceTex = createFaceTex(THREE, word, subTag, accentHex, isKata, isLead, theme, false);
    const backTex = createFaceTex(THREE, '', '', accentHex, isKata, false, theme, true);

    const common = {
      roughness: theme === 'washi' ? 0.36 : 0.28,
      metalness: theme === 'washi' ? 0.08 : 0.20,
      clearcoat: 0.62,
      clearcoatRoughness: 0.22,
    };
    const mats = [
      new THREE.MeshPhysicalMaterial({ map: sideTex, ...common, roughness: 0.42 }),
      new THREE.MeshPhysicalMaterial({ map: faceTex, ...common }),
      new THREE.MeshPhysicalMaterial({ map: backTex, ...common }),
    ];
    const mesh = new THREE.Mesh(st.chipGeom, mats);
    return mesh;
  }

  function disposeChipMesh(mesh) {
    if (!mesh) return;
    if (Array.isArray(mesh.material)) {
      mesh.material.forEach(m => m.dispose());
    } else if (mesh.material) {
      mesh.material.dispose();
    }
  }

  function makeShadowMesh(THREE, radiusMul = 1.28) {
    const mat = new THREE.MeshBasicMaterial({
      map: getShadowTex(THREE),
      transparent: true,
      opacity: st.theme === 'washi' ? 0.24 : 0.62,
      depthWrite: false,
    });
    const m = new THREE.Mesh(st.shadowGeom, mat);
    m.rotation.x = -Math.PI / 2;
    m.scale.setScalar(CHIP_R * 2 * radiusMul);
    m.position.y = 0.004;
    return m;
  }

  // Compute organic multi-column poker chip tower layout reflecting real count magnitude!
  function computeTowerLayout(count, side) {
    const n = Math.max(0, Number(count) || 0);
    // Dramatic visual Flex scaling: 20 -> 11 chips, 278 -> 49 chips, 712 -> 84 chips!
    const total = n === 0 ? 0 : Math.max(3, Math.min(MAX_STACK_CHIPS, Math.round(Math.pow(n, 0.56) * 2.12)));
    const sign = side === 'me' ? -1 : 1;

    // Cluster anchor positions (up to 5 tight high-roller poker columns in a full-width semi-cluster!)
    const colOffsets = [
      { x: 0.0,   z: 0.15,  maxH: 22 }, // Hero front-inner tower
      { x: -1.15, z: -0.95, maxH: 20 }, // Back-outer tall tower
      { x: 0.92,  z: -1.25, maxH: 17 }, // Back-inner tower
      { x: -1.85, z: 0.45,  maxH: 15 }, // Far-outer front tower
      { x: -0.35, z: 1.55,  maxH: 10 }, // Low front splash stack
    ];

    const colCounts = colOffsets.map(() => 0);
    let rem = total;
    // Distribute in weighted rounds so larger counts visibly spawn taller AND more towers!
    let guard = 0;
    while (rem > 0 && guard < 200) {
      guard++;
      for (let c = 0; c < colOffsets.length && rem > 0; c++) {
        // Only unlock outer towers once inner towers have real height
        if (c === 1 && colCounts[0] < 7) continue;
        if (c === 2 && colCounts[1] < 6) continue;
        if (c === 3 && colCounts[2] < 5) continue;
        if (c === 4 && colCounts[3] < 4) continue;
        if (colCounts[c] < colOffsets[c].maxH) {
          colCounts[c]++;
          rem--;
        }
      }
      if (guard > 60 && rem > 0) {
        // Fill any remaining capacity
        for (let c = 0; c < colOffsets.length && rem > 0; c++) {
          if (colCounts[c] < colOffsets[c].maxH) { colCounts[c]++; rem--; }
        }
      }
    }

    const baseX = sign * 7.65;
    const items = [];
    // Deterministic seeded jitter per chip so stacks look hand-stacked (never robotic!)
    const hash = (a, b) => {
      const s = Math.sin(a * 127.1 + b * 311.7 + (side === 'me' ? 11.3 : 47.9)) * 43758.5453;
      return s - Math.floor(s);
    };

    for (let c = 0; c < colOffsets.length; c++) {
      const h = colCounts[c];
      const cx = baseX + colOffsets[c].x * (sign === -1 ? 1 : -1) * 0.92;
      const cz = colOffsets[c].z * 0.88 - 0.15;
      for (let layer = 0; layer < h; layer++) {
        const jx = (hash(c, layer) - 0.5) * 0.055;
        const jz = (hash(c + 7, layer) - 0.5) * 0.055;
        const ry = hash(c + 19, layer) * Math.PI * 2;
        items.push({
          col: c,
          layer,
          x: cx + jx,
          y: CHIP_H * 0.5 + layer * (CHIP_H * 1.015),
          z: cz + jz,
          ry,
        });
      }
    }
    return { items, colCounts, baseX };
  }

  function buildTowerMesh(THREE, side, accentHex, count) {
    const group = new THREE.Group();
    const layout = computeTowerLayout(count, side);

    // Base soft contact shadow under each populated column
    const colOffsets = [
      { x: 0.0,   z: 0.15 },
      { x: -1.15, z: -0.95 },
      { x: 0.92,  z: -1.25 },
      { x: -1.85, z: 0.45 },
      { x: -0.35, z: 1.55 },
    ];
    const sign = side === 'me' ? -1 : 1;
    layout.colCounts.forEach((h, idx) => {
      if (h <= 0) return;
      const sh = makeShadowMesh(THREE, 1.34);
      sh.position.x = layout.baseX + colOffsets[idx].x * (sign === -1 ? 1 : -1) * 0.92;
      sh.position.z = colOffsets[idx].z * 0.88 - 0.15;
      sh.material.opacity = (st.theme === 'washi' ? 0.22 : 0.58) * Math.min(1, 0.55 + h * 0.03);
      group.add(sh);
    });

    const sideTex = getSideTex(THREE, accentHex, st.theme);
    const capTex = createFaceTex(THREE, '', '', accentHex, false, false, st.theme, true);
    const common = {
      roughness: st.theme === 'washi' ? 0.36 : 0.28,
      metalness: st.theme === 'washi' ? 0.08 : 0.22,
      clearcoat: 0.58,
      clearcoatRoughness: 0.24,
    };
    const mats = [
      new THREE.MeshPhysicalMaterial({ map: sideTex, ...common, roughness: 0.42 }),
      new THREE.MeshPhysicalMaterial({ map: capTex, ...common }),
      new THREE.MeshPhysicalMaterial({ map: capTex, ...common }),
    ];

    const inst = new THREE.InstancedMesh(st.chipGeom, mats, MAX_STACK_CHIPS);
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(inst);

    return { group, inst, layout: layout.items };
  }

  function updateTowerMatrices(inst, layout, visibleCount, bounce, ruffle, nowSec) {
    if (!inst) return;
    const THREE = st.THREE;
    if (!THREE) return;
    const dummy = new THREE.Object3D();
    const count = Math.min(visibleCount, layout.length);
    inst.count = count;
    const topIdx = count - 1;
    for (let i = 0; i < count; i++) {
      const it = layout[i];
      let dy = 0;
      let rx = 0;
      let rz = 0;
      // Top 4 chips respond to landing impact bounce & playful hover ruffle!
      const distFromTop = topIdx - i;
      if (distFromTop <= 3 && (bounce > 0.002 || ruffle > 0.002)) {
        const w = 1 - distFromTop * 0.24;
        dy += bounce * w * 0.22 + ruffle * w * (0.08 + Math.sin(nowSec * 9 - distFromTop * 0.9) * 0.04);
        rx += Math.sin(nowSec * 18 + i) * bounce * w * 0.16;
        rz += Math.cos(nowSec * 16 + i) * bounce * w * 0.14;
      }
      dummy.position.set(it.x, it.y + dy, it.z);
      dummy.rotation.set(rx, it.ry + ruffle * (distFromTop === 0 ? 0.28 : 0), rz);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  }

  function getSlotCoords(idx, totalSlots) {
    const n = Math.max(1, totalSlots);
    // Generous, crisp casino crescent across the full center table with clean separation from both towers!
    const spreadW = 10.6;
    const step = n > 1 ? spreadW / (n - 1) : 0;
    const x = -spreadW / 2 + idx * step;
    const u = n > 1 ? (idx / (n - 1)) * 2 - 1 : 0; // -1..1
    const z = 1.05 - (1 - u * u) * 0.55;
    return { x, y: CHIP_H * 0.5, z };
  }

  function getTowerTopPos(side) {
    const layout = side === 'me' ? st.meTowerLayout : st.peerTowerLayout;
    const vis = side === 'me' ? st.meVisibleChips : st.peerVisibleChips;
    if (layout.length && vis > 0) {
      const top = layout[Math.min(vis - 1, layout.length - 1)];
      return { x: top.x, y: top.y + CHIP_H * 1.1, z: top.z };
    }
    return { x: (side === 'me' ? -1 : 1) * 7.65, y: 0.4, z: 0 };
  }

  function setupEnvironment(THREE, renderer, scene) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(st.theme === 'washi' ? 0xEAE6DE : 0x0B0E1A);
    const addPanel = (x, y, z, w, h, col) => {
      const p = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
      );
      p.position.set(x, y, z);
      p.lookAt(0, 0, 0);
      envScene.add(p);
    };
    addPanel(0, 12, 4, 18, 10, st.theme === 'washi' ? 0xFFFFFF : 0xDCE8FF);
    addPanel(-10, 6, 8, 8, 6, 0xFFF3D6);
    addPanel(10, 6, 8, 8, 6, 0xBAE6FD);
    addPanel(0, 4, -10, 14, 5, 0xA5B4FC);
    const rt = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    if (st.pmremTex) st.pmremTex.dispose();
    st.pmremTex = rt.texture;
    scene.environment = st.pmremTex;
  }

  function resizeRenderer() {
    if (!st.renderer || !st.canvas || !st.camera) return;
    const rect = st.canvas.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width));
    const h = Math.max(180, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (st.canvas.width !== Math.round(w * dpr) || st.canvas.height !== Math.round(h * dpr)) {
      st.renderer.setPixelRatio(dpr);
      st.renderer.setSize(w, h, false);
    }
    const aspect = w / h;
    st.camera.aspect = aspect;
    // Dynamically adapt framing so wide ultrawides AND narrow split tiles frame both 22-chip towers + all 6 chips with zero top clipping!
    const targetHalfW = 10.6;
    const fovRad = THREE_DEG2RAD(st.camera.fov);
    const tanHalfH = Math.tan(fovRad / 2);
    const tanHalfW = tanHalfH * aspect;
    const distForW = targetHalfW / Math.max(0.45, tanHalfW) + 1.2;
    const distForH = 14.2;
    const neededDist = Math.max(distForH, Math.min(23.5, distForW));
    st.camera.position.set(0, neededDist * 0.56, neededDist * 0.86);
    st.camera.lookAt(0, 1.05, 0.05);
    st.camera.updateProjectionMatrix();
  }

  function THREE_DEG2RAD(d) { return (d * Math.PI) / 180; }

  function syncHitTargets() {
    if (!st.hitLayer || !st.camera || !st.canvas) return;
    const rect = st.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const THREE = st.THREE;
    if (!THREE) return;
    const vCenter = new THREE.Vector3();
    const vEdge = new THREE.Vector3();

    for (let i = 0; i < st.slots.length; i++) {
      const slot = st.slots[i];
      const el = st.hitLayer.querySelector(`.td-coin[data-cal-chip="${CSS.escape(slot.word)}"]`);
      if (!el) continue;
      vCenter.set(slot.x, slot.y + CHIP_H * 0.5, slot.z).project(st.camera);
      vEdge.set(slot.x + CHIP_R, slot.y + CHIP_H * 0.5, slot.z).project(st.camera);
      const cx = (vCenter.x * 0.5 + 0.5) * rect.width;
      const cy = (-vCenter.y * 0.5 + 0.5) * rect.height;
      const rxPx = Math.abs((vEdge.x - vCenter.x) * 0.5 * rect.width);
      const diam = Math.max(66, Math.min(126, Math.round(rxPx * 2.12)));
      el.style.left = `${cx.toFixed(1)}px`;
      el.style.top = `${cy.toFixed(1)}px`;
      el.style.width = `${diam}px`;
      el.style.height = `${Math.round(diam * 0.84)}px`;
    }
  }

  function tick(now) {
    if (st.disposed || !st.renderer || !st.scene || !st.camera) {
      st.raf = 0;
      return;
    }
    const profView = document.getElementById('v-profile');
    const visible = st.inView && profView && !profView.hidden && !profView.classList.contains('arena-mode') && !profView.classList.contains('dms-mode') && st.canvas && st.canvas.isConnected;
    if (!visible) {
      st.raf = 0;
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - (st.lastTs || now)) / 1000));
    st.lastTs = now;
    const nowSec = now * 0.001;

    // Live theme switch check (Dark Obsidian <-> Washi Paper)
    const curTheme = getCurTheme();
    if (curTheme !== st.theme) {
      st.theme = curTheme;
      rebuildThemeVisuals();
    }

    // 1. Update 6 Active Center Poker Chips (table-slide + gyroscopic wobble + hover lift & tilt!)
    for (let i = 0; i < st.slots.length; i++) {
      const s = st.slots[i];
      const isHov = st.hoverIdx === i;

      // Smooth damped slide toward target tabletop position
      const kSlide = Math.min(1, dt * 11.5);
      s.x += (s.tx - s.x) * kSlide;
      s.z += (s.tz - s.z) * kSlide;

      // Damped gyroscopic settle wobble (authentic clay chip nutation on felt!)
      if (s.wobbleAmp > 0.0015) {
        s.wobblePhase += dt * 18.5;
        s.wobbleAmp *= Math.exp(-dt * 4.2);
      } else {
        s.wobbleAmp = 0;
      }

      // Spin deceleration as chip settles onto the table
      if (Math.abs(s.spinV) > 0.02) {
        s.rotY += s.spinV * dt;
        s.spinV *= Math.exp(-dt * 5.2);
      } else {
        // Gently ease face upright (REST_ROT_Y = PI/2) so Japanese text is always crisp & upright!
        const diff = s.rotY - REST_ROT_Y;
        const rem = Math.atan2(Math.sin(diff), Math.cos(diff));
        s.rotY -= rem * Math.min(1, dt * 8.5);
      }

      // Hover lift + responsive pointer tilt
      const targetLift = isHov ? 0.52 : (s.isLead ? 0.14 : 0.02);
      s.lift += (targetLift - s.lift) * Math.min(1, dt * 13);

      const targetTiltX = isHov ? (0.44 + st.hoverNy * 0.22) : (s.isLead ? 0.24 : 0.18);
      const targetTiltZ = isHov ? (-st.hoverNx * 0.24) : 0;
      s.tiltX += (targetTiltX - s.tiltX) * Math.min(1, dt * 12);
      s.tiltZ += (targetTiltZ - s.tiltZ) * Math.min(1, dt * 12);

      const wobX = Math.cos(s.wobblePhase) * s.wobbleAmp;
      const wobZ = Math.sin(s.wobblePhase) * s.wobbleAmp;
      const wobLift = Math.abs(Math.sin(s.wobblePhase * 0.5)) * s.wobbleAmp * 0.34;
      const idleFloat = s.isLead && !isHov ? Math.sin(nowSec * 2.4 + i) * 0.03 : 0;

      s.y = CHIP_H * 0.5 + s.lift + wobLift + idleFloat;

      s.mesh.position.set(s.x, s.y, s.z);
      s.mesh.rotation.set(s.tiltX + wobX, s.rotY, s.tiltZ + wobZ);
      const hoverScale = isHov ? 1.12 : (s.isLead ? 1.07 : 1.03);
      s.mesh.scale.setScalar(s.mesh.scale.x + (hoverScale - s.mesh.scale.x) * Math.min(1, dt * 12));

      if (s.shadow) {
        s.shadow.position.set(s.x, 0.004, s.z + s.lift * 0.18);
        const shScale = CHIP_R * 2 * (1.28 + s.lift * 0.42);
        s.shadow.scale.set(shScale, shScale, 1);
        const baseOp = st.theme === 'washi' ? 0.24 : 0.62;
        s.shadow.material.opacity = Math.max(0.08, baseOp * (1 - s.lift * 0.45));
      }
    }

    // 2. Update Flying Claimed / Skipped Chips (smooth curved table slide + spin + landing clack!)
    for (let i = st.flyers.length - 1; i >= 0; i--) {
      const f = st.flyers[i];
      f.t += dt / f.dur;
      const u = Math.min(1, f.t);
      // Smooth cubic ease-out for claim slide, ease-in for skip flick
      const e = f.mode === 'claim' ? (1 - Math.pow(1 - u, 3)) : (u * u);
      const inv = 1 - e;
      // Quadratic Bezier arc across the table
      const px = inv * inv * f.sx + 2 * inv * e * f.cx + e * e * f.ex;
      const py = inv * inv * f.sy + 2 * inv * e * f.cy + e * e * f.ey;
      const pz = inv * inv * f.sz + 2 * inv * e * f.cz + e * e * f.ez;

      f.mesh.position.set(px, py, pz);
      if (f.mode === 'claim') {
        const bank = Math.sin(u * Math.PI);
        f.mesh.rotation.set(bank * 0.32, f.mesh.rotation.y + f.spinV * dt, bank * 0.48);
      } else {
        f.mesh.rotation.x += 7.5 * dt;
        f.mesh.rotation.z += 5.2 * dt;
        const fade = Math.max(0, 1 - u * 1.1);
        f.mesh.scale.setScalar(0.55 + fade * 0.45);
      }
      if (f.shadow) {
        f.shadow.position.set(px, 0.004, pz);
        f.shadow.material.opacity = Math.max(0, (st.theme === 'washi' ? 0.20 : 0.50) * (1 - u * 0.7));
      }

      if (u >= 1) {
        st.scene.remove(f.mesh);
        disposeChipMesh(f.mesh);
        if (f.shadow) {
          st.scene.remove(f.shadow);
          f.shadow.material.dispose();
        }
        st.flyers.splice(i, 1);
        if (typeof f.onDone === 'function') f.onDone();
      }
    }

    // 3. Update Both Players' 3D Chip Stack Towers (impact bounce + playful hover ruffle!)
    st.meImpactBounce *= Math.exp(-dt * 8.5);
    st.peerImpactBounce *= Math.exp(-dt * 8.5);
    st.meTowerRuffle += ((st.meTowerHover ? 1 : 0) - st.meTowerRuffle) * Math.min(1, dt * 9);
    st.peerTowerRuffle += ((st.peerTowerHover ? 1 : 0) - st.peerTowerRuffle) * Math.min(1, dt * 9);

    updateTowerMatrices(st.meInst, st.meTowerLayout, st.meVisibleChips, st.meImpactBounce, st.meTowerRuffle, nowSec);
    updateTowerMatrices(st.peerInst, st.peerTowerLayout, st.peerVisibleChips, st.peerImpactBounce, st.peerTowerRuffle, nowSec);

    st.renderer.render(st.scene, st.camera);
    syncHitTargets();
    st.raf = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (st.raf || st.disposed || !st.renderer) return;
    st.lastTs = performance.now();
    st.raf = requestAnimationFrame(tick);
  }

  function clearSlots() {
    if (!st.scene) return;
    st.slots.forEach(s => {
      st.scene.remove(s.mesh);
      disposeChipMesh(s.mesh);
      if (s.shadow) {
        st.scene.remove(s.shadow);
        s.shadow.material.dispose();
      }
    });
    st.slots = [];
  }

  function clearTowers() {
    if (!st.scene) return;
    if (st.meTowerGroup) {
      st.scene.remove(st.meTowerGroup);
      st.meTowerGroup.traverse(o => {
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
          else o.material.dispose();
        }
      });
      st.meTowerGroup = null;
      st.meInst = null;
    }
    if (st.peerTowerGroup) {
      st.scene.remove(st.peerTowerGroup);
      st.peerTowerGroup.traverse(o => {
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
          else o.material.dispose();
        }
      });
      st.peerTowerGroup = null;
      st.peerInst = null;
    }
  }

  function rebuildTowers() {
    if (!st.scene || !st.THREE) return;
    clearTowers();
    const meT = buildTowerMesh(st.THREE, 'me', st.meCol, st.meCount);
    st.meTowerGroup = meT.group;
    st.meInst = meT.inst;
    st.meTowerLayout = meT.layout;
    st.meVisibleChips = meT.layout.length;
    st.scene.add(st.meTowerGroup);

    const peerT = buildTowerMesh(st.THREE, 'peer', st.peerCol, st.peerCount);
    st.peerTowerGroup = peerT.group;
    st.peerInst = peerT.inst;
    st.peerTowerLayout = peerT.layout;
    st.peerVisibleChips = peerT.layout.length;
    st.scene.add(st.peerTowerGroup);
  }

  function rebuildThemeVisuals() {
    if (!st.scene || !st.THREE || !st.renderer) return;
    setupEnvironment(st.THREE, st.renderer, st.scene);
    rebuildTowers();
    const saved = st.slots.map(s => ({
      word: s.word,
      sub: s.sub,
      isKata: s.isKata,
      isLead: s.isLead,
    }));
    populateSlots(saved, false);
  }

  function populateSlots(items, animateDeal = true) {
    if (!st.scene || !st.THREE) return;
    clearSlots();
    const list = (items || []).slice(0, 6);
    const peerSpawn = getTowerTopPos('peer');

    list.forEach((item, idx) => {
      const target = getSlotCoords(idx, list.length);
      const accent = item.isLead
        ? '#34D399'
        : (item.isKata ? '#38BDF8' : st.peerCol);
      const mesh = makeChipMesh(st.THREE, item.word, item.sub, accent, item.isKata, item.isLead, st.theme);
      const shadow = makeShadowMesh(st.THREE, 1.28);
      st.scene.add(shadow);
      st.scene.add(mesh);

      const startX = animateDeal ? peerSpawn.x : target.x;
      const startZ = animateDeal ? peerSpawn.z : target.z;
      const slot = {
        word: item.word,
        sub: item.sub,
        isKata: !!item.isKata,
        isLead: !!item.isLead,
        mesh,
        shadow,
        x: startX,
        y: CHIP_H * 0.5,
        z: startZ,
        tx: target.x,
        ty: target.y,
        tz: target.z,
        rotY: animateDeal ? REST_ROT_Y + (Math.random() - 0.5) * 1.4 : REST_ROT_Y,
        spinV: animateDeal ? (Math.random() > 0.5 ? 5.2 : -5.2) : 0,
        wobbleAmp: animateDeal ? (0.24 + idx * 0.025) : 0.08,
        wobblePhase: idx * 1.1,
        lift: 0,
        tiltX: 0.18,
        tiltZ: 0,
      };
      mesh.position.set(slot.x, slot.y, slot.z);
      st.slots.push(slot);
    });
  }

  function dispose() {
    st.disposed = true;
    if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
    if (st.ro) { try { st.ro.disconnect(); } catch {} st.ro = null; }
    if (st.io) { try { st.io.disconnect(); } catch {} st.io = null; }
    clearSlots();
    clearTowers();
    st.flyers.forEach(f => {
      if (st.scene) {
        st.scene.remove(f.mesh);
        if (f.shadow) st.scene.remove(f.shadow);
      }
      disposeChipMesh(f.mesh);
      if (f.shadow) f.shadow.material.dispose();
    });
    st.flyers = [];
    if (st.renderer) {
      try { st.renderer.dispose(); } catch {}
      st.renderer = null;
    }
    st.scene = null;
    st.camera = null;
    st.canvas = null;
    st.host = null;
    st.hitLayer = null;
    st.hoverIdx = -1;
  }

  async function mount(cfg) {
    const canvas = document.getElementById('td-poker-canvas');
    const host = document.getElementById('td-poker-stage');
    const hitLayer = document.getElementById('td-coin-lane');
    if (!canvas || !host || !hitLayer) return;

    // Tear down any previous WebGL context cleanly before re-mounting on a new canvas
    if (st.canvas !== canvas) {
      dispose();
    }
    st.disposed = false;
    st.canvas = canvas;
    st.host = host;
    st.hitLayer = hitLayer;
    st.theme = getCurTheme();
    st.meCol = cfg.meCol || '#F59E0B';
    st.peerCol = cfg.peerCol || '#F43F5E';
    st.meCount = Number(cfg.meCount) || 0;
    st.peerCount = Number(cfg.peerCount) || 0;
    st.meName = cfg.meName || '';
    st.peerName = cfg.peerName || '';
    st.hoverIdx = -1;

    let THREE;
    try {
      THREE = await loadThree();
    } catch (err) {
      console.warn('[SangoPoker3D] Three.js load failed; keeping CSS fallback', err);
      return;
    }
    if (st.disposed || st.canvas !== canvas || !canvas.isConnected) return;

    try {
      const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      st.renderer = renderer;
    } catch (err) {
      console.warn('[SangoPoker3D] WebGL unavailable; keeping CSS fallback', err);
      return;
    }

    st.scene = new THREE.Scene();
    st.camera = new THREE.PerspectiveCamera(34, 16 / 6, 0.5, 80);

    // Shared geometries (allocated once)
    if (!st.chipGeom) {
      st.chipGeom = new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_H, CHIP_SEG, 1, false);
    }
    if (!st.shadowGeom) {
      st.shadowGeom = new THREE.PlaneGeometry(1, 1);
    }

    // Studio casino lighting: warm key + cool rim + soft zenith hemisphere
    const hemi = new THREE.HemisphereLight(0xF8FAFC, 0x1E293B, 1.05);
    st.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xFFF9EE, 2.35);
    key.position.set(-4.5, 11, 7.5);
    st.scene.add(key);

    const rim = new THREE.DirectionalLight(0xBAE6FD, 1.45);
    rim.position.set(6.5, 6.5, -5.5);
    st.scene.add(rim);

    setupEnvironment(THREE, st.renderer, st.scene);
    resizeRenderer();
    rebuildTowers();
    populateSlots(cfg.items || [], true);

    host.classList.add('is-3d-ready');
    window.__poker3dReady = true;

    st.ro = new ResizeObserver(() => resizeRenderer());
    st.ro.observe(canvas);
    if (typeof IntersectionObserver !== 'undefined') {
      st.io = new IntersectionObserver(entries => {
        st.inView = entries.some(e => e.isIntersecting);
        if (st.inView) startLoop();
      }, { threshold: 0.02 });
      st.io.observe(host);
    } else {
      st.inView = true;
    }
    startLoop();
  }

  function shootChip(word, isClaim, replacementItem) {
    if (!st.renderer || !st.scene || !st.THREE) return false;
    const idx = st.slots.findIndex(s => s.word === word);
    if (idx < 0) return false;
    const slot = st.slots[idx];
    st.slots.splice(idx, 1);
    if (st.hoverIdx === idx) st.hoverIdx = -1;
    else if (st.hoverIdx > idx) st.hoverIdx--;

    if (isClaim) {
      st.meCount++;
      st.peerCount = Math.max(0, st.peerCount - 1);
      const dest = getTowerTopPos('me');
      const midX = (slot.x + dest.x) * 0.5;
      const midZ = Math.min(slot.z, dest.z) - 0.55;
      st.flyers.push({
        mode: 'claim',
        mesh: slot.mesh,
        shadow: slot.shadow,
        t: 0,
        dur: 0.38,
        sx: slot.x, sy: slot.y, sz: slot.z,
        cx: midX, cy: Math.max(slot.y, dest.y) + 1.55, cz: midZ,
        ex: dest.x, ey: dest.y, ez: dest.z,
        spinV: 11.5,
        onDone: () => {
          // Physically grow Nathan's 3D stack + impact clack wobble!
          st.meImpactBounce = 1.0;
          if (st.meVisibleChips < st.meTowerLayout.length) {
            st.meVisibleChips++;
          } else {
            rebuildTowers();
            st.meImpactBounce = 1.0;
          }
        },
      });
      // Peer pile nudges as a chip pops out
      st.peerImpactBounce = 0.55;
      if (st.peerVisibleChips > 1 && st.peerCount < 900) {
        const expected = Math.max(1, Math.min(MAX_STACK_CHIPS, Math.round(Math.pow(Math.max(1, st.peerCount), 0.56) * 2.12)));
        st.peerVisibleChips = Math.min(st.peerVisibleChips, expected);
      }
    } else {
      // Flick off the near edge of the table with a tumble!
      st.flyers.push({
        mode: 'skip',
        mesh: slot.mesh,
        shadow: slot.shadow,
        t: 0,
        dur: 0.30,
        sx: slot.x, sy: slot.y, sz: slot.z,
        cx: slot.x * 1.06, cy: slot.y + 0.55, cz: slot.z + 2.2,
        ex: slot.x * 1.15, ey: -1.6, ez: slot.z + 4.8,
        spinV: 8,
      });
    }

    // Deal replacement chip sliding & wobbling onto the table from Peer's towering stack!
    if (replacementItem && replacementItem.word) {
      const peerSpawn = getTowerTopPos('peer');
      const accent = replacementItem.isKata ? '#38BDF8' : st.peerCol;
      const mesh = makeChipMesh(st.THREE, replacementItem.word, replacementItem.sub, accent, replacementItem.isKata, false, st.theme);
      const shadow = makeShadowMesh(st.THREE, 1.28);
      st.scene.add(shadow);
      st.scene.add(mesh);
      mesh.position.set(peerSpawn.x, peerSpawn.y, peerSpawn.z);
      st.slots.push({
        word: replacementItem.word,
        sub: replacementItem.sub,
        isKata: !!replacementItem.isKata,
        isLead: false,
        mesh,
        shadow,
        x: peerSpawn.x,
        y: peerSpawn.y,
        z: peerSpawn.z,
        tx: 0, ty: CHIP_H * 0.5, tz: 0.5,
        rotY: REST_ROT_Y + (Math.random() - 0.5) * 1.6,
        spinV: -6.8,
        wobbleAmp: 0.30,
        wobblePhase: 0,
        lift: 0,
        tiltX: 0.18,
        tiltZ: 0,
      });
    }

    // Smoothly slide remaining chips left to fill the table arc & promote new lead chip
    const n = st.slots.length;
    st.slots.forEach((s, i) => {
      const pos = getSlotCoords(i, n);
      s.tx = pos.x;
      s.ty = pos.y;
      s.tz = pos.z;
      const wasLead = s.isLead;
      s.isLead = i === 0;
      if (!wasLead && s.isLead && st.THREE) {
        // Subtle green shimmer bump when promoted to lead
        s.wobbleAmp = Math.max(s.wobbleAmp, 0.16);
      }
    });

    startLoop();
    return true;
  }

  function setHover(word, nx = 0, ny = 0) {
    if (!word) {
      st.hoverIdx = -1;
      return;
    }
    const idx = st.slots.findIndex(s => s.word === word);
    st.hoverIdx = idx;
    st.hoverNx = nx;
    st.hoverNy = ny;
    startLoop();
  }

  function setTowerHover(side, on) {
    if (side === 'me') st.meTowerHover = !!on;
    else st.peerTowerHover = !!on;
    if (on) startLoop();
  }

  return {
    mount,
    dispose,
    shootChip,
    setHover,
    setTowerHover,
    startLoop,
    getState: () => ({
      ready: !!(st.renderer && st.scene),
      slots: st.slots.length,
      meChips: st.meVisibleChips,
      peerChips: st.peerVisibleChips,
      flyers: st.flyers.length,
    }),
  };
})();

window.SangoPoker3D = SangoPoker3D;
