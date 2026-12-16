/* ============================================================================
 * SANGO 3D WOODEN POKER TABLE & CHIP EXCHANGE ENGINE (Three.js r170 WebGL2)
 * - Grounded on a procedural 3D Dark Walnut / Warm Hinoki beveled wooden table
 * - True 1:1 linear proportional 3D stacked chip towers (feel the exact Flex gap!)
 * - 2 staggered casino rows of up to 10 clay-composite chips with inlaid edge spots
 * - Full physical 3D grab & fling: throw left into your pile (Yes), fling down off
 *   table into trash or throw right back onto peer's pile (No), drop mid to wobble home
 * - Dual-theme Dark Obsidian & Washi Paper parity, off-tab GPU pause, zero leaks
 * ============================================================================ */

const SangoPoker3D = (() => {
  const CHIP_R = 0.86;
  const CHIP_H = 0.182;
  const CHIP_SEG = 44;
  const MAX_STACK_CHIPS = 160;
  const ACTIVE_CHIP_SCALE = 1.26;
  const REST_TILT_X = 0.38; // Angled clearly toward the user for effortless Japanese legibility!
  const REST_ROT_Y = Math.PI * 0.5; // Aligns CylinderGeometry top-cap UV upright toward camera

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
    halfVisW: 11.4,
    tableSpanW: 26,

    // Shared geometries & caches
    chipGeom: null,
    shadowGeom: null,
    shadowTex: null,
    tableMesh: null,
    tableRimMesh: null,
    woodTexCache: new Map(),
    sideTexCache: new Map(),
    faceTexCache: new Map(),

    // 3D Stack Towers (InstancedMesh — 1 draw call per player!)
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

    // Active center poker chips (up to 10 in 2 staggered rows!) + flying chips
    slots: [],
    flyers: [],
    hoverIdx: -1,
    hoverNx: 0,
    hoverNy: 0,

    // Physical 3D Grab & Fling state
    grab: null, // { word, slot, startClientX, startClientY, movedPx, targetX, targetZ, vx, vz, samples:[], zone: '' }
    raycaster: null,
    grabPlane: null,
    ndcVec: null,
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
    g.addColorStop(0, 'rgba(0,0,0,0.68)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.38)');
    g.addColorStop(0.84, 'rgba(0,0,0,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    st.shadowTex = tex;
    return tex;
  }

  // Procedural seamless solid Warm Amber Mahogany (Dark) or Honey Hinoki (Washi) luxury tabletop — ZERO plank boards!
  function getWoodTex(THREE, theme) {
    if (st.woodTexCache.has(theme)) return st.woodTexCache.get(theme);
    const W = 1024;
    const H = 512;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    const isWashi = theme === 'washi';

    // Seamless warm glowing mahogany / cherry wood slab base (warm tungsten lamp pool in center!)
    const baseGrad = ctx.createRadialGradient(W * 0.5, H * 0.48, 30, W * 0.5, H * 0.5, W * 0.56);
    if (isWashi) {
      baseGrad.addColorStop(0, '#F3DAB0');
      baseGrad.addColorStop(0.52, '#E5BF89');
      baseGrad.addColorStop(0.85, '#CF9E64');
      baseGrad.addColorStop(1, '#B8834B');
    } else {
      baseGrad.addColorStop(0, '#6A3116');
      baseGrad.addColorStop(0.38, '#4E220E');
      baseGrad.addColorStop(0.76, '#341509');
      baseGrad.addColorStop(1, '#200C05');
    }
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    // Continuous organic sweeping cathedral wood grain across the ENTIRE solid slab (zero seams, zero boards!)
    const layers = 96;
    for (let g = 0; g < layers; g++) {
      const t = g / layers;
      const baseY = t * H;
      const waveA = 14 + Math.sin(g * 0.7) * 9;
      const waveB = 5 + Math.cos(g * 1.3) * 4;
      const phase = g * 0.31;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 20) {
        const nx = x / W;
        // Subtle organic hardwood cathedral arch near center-left & center-right
        const arch = Math.sin(nx * Math.PI * 2.2 + phase * 0.4) * waveA
          + Math.sin(nx * Math.PI * 5.8 + phase) * waveB
          + Math.cos((nx - 0.5) * 4.5) * 7 * (t - 0.5);
        const wy = baseY + arch;
        if (x === 0) ctx.moveTo(x, wy);
        else ctx.lineTo(x, wy);
      }
      if (isWashi) {
        ctx.strokeStyle = g % 3 === 0 ? 'rgba(138,76,28,0.14)' : 'rgba(180,112,50,0.08)';
      } else {
        ctx.strokeStyle = g % 4 === 0
          ? 'rgba(18,5,1,0.30)'
          : (g % 2 === 0 ? 'rgba(218,112,48,0.11)' : 'rgba(255,156,74,0.055)');
      }
      ctx.lineWidth = g % 5 === 0 ? 2.6 : 1.3;
      ctx.stroke();
    }

    // Subtle inlaid warm brass rectangular sanctuary border inside the recessed mahogany deck
    ctx.save();
    const padX = W * 0.055;
    const padY = H * 0.095;
    const r = 24;
    ctx.beginPath();
    ctx.roundRect(padX, padY, W - padX * 2, H - padY * 2, r);
    ctx.strokeStyle = isWashi ? 'rgba(146,88,36,0.24)' : 'rgba(255,184,108,0.22)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();

    // Warm orange tungsten overhead pool highlight
    const lamp = ctx.createRadialGradient(W * 0.5, H * 0.48, 24, W * 0.5, H * 0.48, W * 0.46);
    if (isWashi) {
      lamp.addColorStop(0, 'rgba(255,244,218,0.34)');
      lamp.addColorStop(0.65, 'rgba(255,220,165,0.08)');
      lamp.addColorStop(1, 'rgba(140,80,30,0)');
    } else {
      lamp.addColorStop(0, 'rgba(255,164,76,0.26)');
      lamp.addColorStop(0.55, 'rgba(220,104,34,0.08)');
      lamp.addColorStop(1, 'rgba(0,0,0,0)');
    }
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, W, H);

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    st.woodTexCache.set(theme, tex);
    return tex;
  }

  function makeRoundedRectShape(THREE, w, d, r) {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const cr = Math.min(r, hw * 0.45, hd * 0.45);
    const shape = new THREE.Shape();
    shape.moveTo(-hw + cr, -hd);
    shape.lineTo(hw - cr, -hd);
    shape.quadraticCurveTo(hw, -hd, hw, -hd + cr);
    shape.lineTo(hw, hd - cr);
    shape.quadraticCurveTo(hw, hd, hw - cr, hd);
    shape.lineTo(-hw + cr, hd);
    shape.quadraticCurveTo(-hw, hd, -hw, hd - cr);
    shape.lineTo(-hw, -hd + cr);
    shape.quadraticCurveTo(-hw, -hd, -hw + cr, -hd);
    return shape;
  }

  function makeRoundedRectHole(THREE, w, d, r) {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const cr = Math.min(r, hw * 0.45, hd * 0.45);
    const path = new THREE.Path();
    // Clockwise hole inside counter-clockwise outer shape
    path.moveTo(-hw + cr, -hd);
    path.quadraticCurveTo(-hw, -hd, -hw, -hd + cr);
    path.lineTo(-hw, hd - cr);
    path.quadraticCurveTo(-hw, hd, -hw + cr, hd);
    path.lineTo(hw - cr, hd);
    path.quadraticCurveTo(hw, hd, hw, hd - cr);
    path.lineTo(hw, -hd + cr);
    path.quadraticCurveTo(hw, -hd, hw - cr, -hd);
    path.lineTo(-hw + cr, -hd);
    return path;
  }

  // Grand Architectural Rectangular Mahogany Game Table with Sculpted Raised Outer Ridge!
  // Modular Three.js Group designed cleanly to plug directly into Sango's Sky-to-Table 3D Arena!
  function buildWoodenTable(THREE) {
    if (st.tableMesh) {
      st.scene.remove(st.tableMesh);
      st.tableMesh.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
          else o.material.dispose();
        }
      });
      st.tableMesh = null;
    }
    if (st.tableRimMesh) {
      st.scene.remove(st.tableRimMesh);
      st.tableRimMesh.geometry.dispose();
      st.tableRimMesh.material.dispose();
      st.tableRimMesh = null;
    }

    const isWashi = st.theme === 'washi';
    const woodTex = getWoodTex(THREE, st.theme);
    // Grand Architectural Rectangular Mahogany Table — flush top at y = 0, deep z-perspective,
    // substantial multi-tiered wood thickness + brass reveal + tapered legs descending into shadow!
    const TABLE_W = 24.4;
    const TABLE_D = 12.6;
    const TABLE_Z = -0.35;
    const cornerR = 0.72;
    const slabH = 0.58;
    const skirtH = 0.74;
    st.tableSpanW = TABLE_W;
    st.tableDepth = TABLE_D;
    st.tableCenterZ = TABLE_Z;

    const group = new THREE.Group();
    group.name = 'sango_grand_mahogany_table';

    // 1. Thick Flush-Topped Solid Mahogany Slab (top rests smoothly at y = 0.000, NO raised lip blocking throws!)
    const slabShape = makeRoundedRectShape(THREE, TABLE_W, TABLE_D, cornerR);
    const slabGeom = new THREE.ExtrudeGeometry(slabShape, {
      depth: slabH,
      bevelEnabled: true,
      bevelThickness: 0.11,
      bevelSize: 0.13,
      bevelSegments: 5,
      curveSegments: 24,
    });
    const posAttr = slabGeom.attributes.position;
    const uvAttr = slabGeom.attributes.uv;
    for (let i = 0; i < posAttr.count; i++) {
      const px = posAttr.getX(i);
      const py = posAttr.getY(i);
      uvAttr.setXY(i, (px + TABLE_W * 0.5) / TABLE_W, (py + TABLE_D * 0.5) / TABLE_D);
    }
    uvAttr.needsUpdate = true;

    const topMat = new THREE.MeshPhysicalMaterial({
      map: woodTex,
      roughness: isWashi ? 0.54 : 0.48,
      metalness: 0.03,
      clearcoat: isWashi ? 0.16 : 0.22,
      clearcoatRoughness: 0.36,
      envMapIntensity: 0.52,
    });
    const sideMat = new THREE.MeshPhysicalMaterial({
      color: isWashi ? 0xB07D47 : 0x3A170A,
      roughness: 0.52,
      metalness: 0.07,
      clearcoat: 0.26,
      clearcoatRoughness: 0.32,
      envMapIntensity: 0.45,
    });
    const slabMesh = new THREE.Mesh(slabGeom, [topMat, sideMat]);
    // Extrude goes 0..slabH plus bevelThickness on both ends; top sits cleanly at y = -0.004!
    slabMesh.rotation.x = Math.PI * 0.5;
    slabMesh.position.set(0, -0.114, TABLE_Z);
    group.add(slabMesh);

    // 2. Recessed Warm Brushed-Brass Architectural Reveal Band beneath the thick mahogany slab
    const revealShape = makeRoundedRectShape(THREE, TABLE_W - 0.52, TABLE_D - 0.52, Math.max(0.24, cornerR - 0.18));
    const revealGeom = new THREE.ExtrudeGeometry(revealShape, { depth: 0.10, bevelEnabled: false, curveSegments: 20 });
    const revealMat = new THREE.MeshStandardMaterial({
      color: isWashi ? 0xB88746 : 0xB37638,
      roughness: 0.34,
      metalness: 0.62,
    });
    const revealMesh = new THREE.Mesh(revealGeom, revealMat);
    revealMesh.rotation.x = Math.PI * 0.5;
    revealMesh.position.set(0, -slabH - 0.20, TABLE_Z);
    group.add(revealMesh);

    // 3. Deep Inset Mahogany Under-Apron Skirt (gives true heavy luxury furniture height!)
    const skirtShape = makeRoundedRectShape(THREE, TABLE_W - 1.10, TABLE_D - 1.10, Math.max(0.24, cornerR - 0.26));
    const skirtGeom = new THREE.ExtrudeGeometry(skirtShape, {
      depth: skirtH,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.06,
      bevelSegments: 3,
      curveSegments: 20,
    });
    const skirtMat = new THREE.MeshPhysicalMaterial({
      color: isWashi ? 0x8F6132 : 0x1E0B04,
      roughness: 0.62,
      metalness: 0.06,
      clearcoat: 0.14,
      envMapIntensity: 0.32,
    });
    const skirtMesh = new THREE.Mesh(skirtGeom, skirtMat);
    skirtMesh.rotation.x = Math.PI * 0.5;
    skirtMesh.position.set(0, -slabH - 0.30, TABLE_Z);
    group.add(skirtMesh);

    // 4. Four Architectural Tapered Mahogany Legs Descending Beneath the Apron (grounded 3D furniture!)
    const legGeom = new THREE.CylinderGeometry(0.42, 0.28, 3.2, 16);
    const legX = TABLE_W * 0.5 - 1.85;
    const legZFront = TABLE_Z + TABLE_D * 0.5 - 1.65;
    const legZBack = TABLE_Z - TABLE_D * 0.5 + 1.65;
    const legY = -slabH - skirtH - 1.65;
    [
      [-legX, legZFront],
      [legX, legZFront],
      [-legX, legZBack],
      [legX, legZBack],
    ].forEach(([lx, lz]) => {
      const leg = new THREE.Mesh(legGeom, skirtMat);
      leg.position.set(lx, legY, lz);
      group.add(leg);
    });

    st.scene.add(group);
    st.tableMesh = group;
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

    ctx.fillStyle = isWashi ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.045)';
    for (let x = 0; x < 512; x += 6) ctx.fillRect(x, 0, 2, 64);

    const spots = 6;
    const step = 512 / spots;
    for (let i = 0; i < spots; i++) {
      const cx = i * step + step * 0.5;
      ctx.fillStyle = accentHex;
      ctx.fillRect(cx - 19, 0, 38, 64);
      ctx.fillStyle = pinCol;
      ctx.fillRect(cx - 5, 0, 10, 64);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(cx - 20, 0, 1.5, 64);
      ctx.fillRect(cx + 19, 0, 1.5, 64);
    }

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

      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, R + 2, a0 - 0.055, a0 + 0.055);
      ctx.closePath();
      ctx.fillStyle = isWashi ? '#FFFFFF' : 'rgba(248,250,252,0.92)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(c, c, R * 0.96, 0, Math.PI * 2);
    ctx.strokeStyle = isWashi ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = S * 0.012;
    ctx.stroke();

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

    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, medR * 0.875, 0, Math.PI * 2);
    ctx.setLineDash([S * 0.022, S * 0.022]);
    ctx.lineWidth = S * 0.0055;
    ctx.strokeStyle = isWashi ? 'rgba(15,23,42,0.18)' : mixHex('#FFFFFF', accentHex, 0.45);
    ctx.globalAlpha = isWashi ? 0.55 : 0.36;
    ctx.stroke();
    ctx.restore();

    if (isStackCap) {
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

    const gloss = ctx.createLinearGradient(0, 0, S * 0.72, S * 0.72);
    gloss.addColorStop(0, isWashi ? 'rgba(255,255,255,0.30)' : 'rgba(255,255,255,0.12)');
    gloss.addColorStop(0.45, 'rgba(255,255,255,0)');
    ctx.fillStyle = gloss;
    ctx.fillRect(0, 0, S, S);
    ctx.restore();

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    if (st.faceTexCache.size > 180) {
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
    return new THREE.Mesh(st.chipGeom, mats);
  }

  function disposeChipMesh(mesh) {
    if (!mesh) return;
    if (Array.isArray(mesh.material)) mesh.material.forEach(m => m.dispose());
    else if (mesh.material) mesh.material.dispose();
  }

  function makeShadowMesh(THREE, radiusMul = 1.28) {
    const mat = new THREE.MeshBasicMaterial({
      map: getShadowTex(THREE),
      transparent: true,
      opacity: st.theme === 'washi' ? 0.30 : 0.68,
      depthWrite: false,
    });
    const m = new THREE.Mesh(st.shadowGeom, mat);
    m.rotation.x = -Math.PI / 2;
    m.scale.setScalar(CHIP_R * 2 * radiusMul);
    m.position.y = 0.005;
    return m;
  }

  // TRUE 1:1 LINEAR FLEX RATIO!
  // Leader gets up to 144 chips across 6 towering stacks (up to 28 chips high);
  // Trailing player gets strictly linear `leaderChips * (myCount / maxCount)` AND proportional height cap!
  function computeProportionalChipCounts() {
    const meN = Math.max(0, Number(st.meCount) || 0);
    const peerN = Math.max(0, Number(st.peerCount) || 0);
    const maxN = Math.max(meN, peerN, 1);
    const leaderBudget = Math.min(144, Math.max(18, Math.round(Math.pow(maxN, 0.64) * 2.15)));
    const meVis = meN <= 0 ? 0 : Math.max(2, Math.min(MAX_STACK_CHIPS, Math.round(leaderBudget * (meN / maxN))));
    const peerVis = peerN <= 0 ? 0 : Math.max(2, Math.min(MAX_STACK_CHIPS, Math.round(leaderBudget * (peerN / maxN))));
    return { meVis, peerVis };
  }

  const TOWER_COL_OFFSETS = [
    { x: 0.0,   z: 0.10,  w: 1.00 }, // Primary hero column
    { x: -1.10, z: -0.95, w: 0.90 }, // Back-outer tall column
    { x: 0.92,  z: -1.18, w: 0.80 }, // Back-inner column
    { x: -1.85, z: 0.35,  w: 0.72 }, // Far-outer column
    { x: -0.45, z: 1.48,  w: 0.62 }, // Front splash stack
    { x: -1.95, z: -1.45, w: 0.68 }, // Deep empire column (for huge stacks!)
  ];

  function computeTowerLayout(totalChips, side) {
    const total = Math.max(0, Math.min(MAX_STACK_CHIPS, Number(totalChips) || 0));
    const sign = side === 'me' ? -1 : 1;

    // Proportional height cap ensures a 3x smaller count is visibly MUCH SHORTER as well as narrower!
    const heroCap = Math.max(5, Math.min(24, Math.round(Math.pow(total, 0.65) * 0.96)));
    const colCaps = TOWER_COL_OFFSETS.map(o => Math.max(3, Math.round(heroCap * o.w)));
    const colCounts = TOWER_COL_OFFSETS.map(() => 0);

    let rem = total;
    let guard = 0;
    while (rem > 0 && guard < 260) {
      guard++;
      for (let c = 0; c < TOWER_COL_OFFSETS.length && rem > 0; c++) {
        if (c === 1 && colCounts[0] < Math.min(6, colCaps[0])) continue;
        if (c === 2 && colCounts[1] < Math.min(6, colCaps[1])) continue;
        if (c === 3 && colCounts[2] < Math.min(5, colCaps[2])) continue;
        if (c === 4 && colCounts[3] < Math.min(5, colCaps[3])) continue;
        if (c === 5 && colCounts[4] < Math.min(5, colCaps[4])) continue;
        if (colCounts[c] < colCaps[c]) {
          colCounts[c]++;
          rem--;
        }
      }
      if (guard > 60 && rem > 0) {
        for (let c = 0; c < TOWER_COL_OFFSETS.length && rem > 0; c++) {
          if (colCounts[c] < 32) { colCounts[c]++; rem--; }
        }
      }
    }

    // Place piles way out near the far left & right flanks of the deep mahogany table
    // giving a wide, inviting mahogany throwing runway between the center tokens & both stacks!
    const baseX = sign * 9.55;
    const items = [];
    const hash = (a, b) => {
      const s = Math.sin(a * 127.1 + b * 311.7 + (side === 'me' ? 11.3 : 47.9)) * 43758.5453;
      return s - Math.floor(s);
    };

    for (let c = 0; c < TOWER_COL_OFFSETS.length; c++) {
      const h = colCounts[c];
      const cx = baseX + TOWER_COL_OFFSETS[c].x * (sign === -1 ? 1 : -1) * 0.88;
      const cz = TOWER_COL_OFFSETS[c].z * 0.86 - 0.10;
      for (let layer = 0; layer < h; layer++) {
        const jx = (hash(c, layer) - 0.5) * 0.05;
        const jz = (hash(c + 7, layer) - 0.5) * 0.05;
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

  function buildTowerMesh(THREE, side, accentHex, totalChips) {
    const group = new THREE.Group();
    const layout = computeTowerLayout(totalChips, side);
    const sign = side === 'me' ? -1 : 1;

    layout.colCounts.forEach((h, idx) => {
      if (h <= 0) return;
      const sh = makeShadowMesh(THREE, 1.38);
      sh.position.x = layout.baseX + TOWER_COL_OFFSETS[idx].x * (sign === -1 ? 1 : -1) * 0.88;
      sh.position.z = TOWER_COL_OFFSETS[idx].z * 0.86 - 0.10;
      sh.material.opacity = (st.theme === 'washi' ? 0.28 : 0.68) * Math.min(1, 0.58 + h * 0.028);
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
    if (!inst || !st.THREE) return;
    const dummy = new st.THREE.Object3D();
    const count = Math.min(visibleCount, layout.length);
    inst.count = count;
    const topIdx = count - 1;
    for (let i = 0; i < count; i++) {
      const it = layout[i];
      let dy = 0;
      let rx = 0;
      let rz = 0;
      const distFromTop = topIdx - i;
      if (distFromTop <= 4 && (bounce > 0.002 || ruffle > 0.002)) {
        const w = 1 - distFromTop * 0.20;
        dy += bounce * w * 0.24 + ruffle * w * (0.10 + Math.sin(nowSec * 9.5 - distFromTop * 0.9) * 0.045);
        rx += Math.sin(nowSec * 18 + i) * bounce * w * 0.16;
        rz += Math.cos(nowSec * 16 + i) * bounce * w * 0.14;
      }
      dummy.position.set(it.x, it.y + dy, it.z);
      dummy.rotation.set(rx, it.ry + ruffle * (distFromTop === 0 ? 0.32 : 0), rz);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  }

  // 2 spacious staggered rows in the foreground/midground of the deep mahogany table
  function getSlotCoords(idx, totalSlots) {
    const n = Math.max(1, totalSlots);
    const centerClearW = 9.4;
    if (n <= 5) {
      const step = n > 1 ? centerClearW / (n - 1) : 0;
      const x = -centerClearW / 2 + idx * step;
      const u = n > 1 ? (idx / (n - 1)) * 2 - 1 : 0;
      return { x, y: CHIP_H * 0.5, z: 2.35 - (1 - u * u) * 0.28 };
    }
    const frontN = Math.ceil(n / 2);
    const backN = n - frontN;
    const isFront = idx < frontN;
    const rowIdx = isFront ? idx : (idx - frontN);
    const rowCount = isFront ? frontN : backN;
    const rowW = isFront ? centerClearW : (centerClearW * 0.88);
    const step = rowCount > 1 ? rowW / (rowCount - 1) : 0;
    const x = -rowW / 2 + rowIdx * step;
    const u = rowCount > 1 ? (rowIdx / (rowCount - 1)) * 2 - 1 : 0;
    const z = isFront
      ? (3.20 - (1 - u * u) * 0.28)
      : (0.72 - (1 - u * u) * 0.22);
    return { x, y: CHIP_H * 0.5, z };
  }

  function getTowerTopPos(side) {
    const layout = side === 'me' ? st.meTowerLayout : st.peerTowerLayout;
    const vis = side === 'me' ? st.meVisibleChips : st.peerVisibleChips;
    if (layout.length && vis > 0) {
      const top = layout[Math.min(vis - 1, layout.length - 1)];
      return { x: top.x, y: top.y + CHIP_H * 1.1, z: top.z };
    }
    return { x: (side === 'me' ? -1 : 1) * 9.55, y: 0.4, z: 0 };
  }

  function setupEnvironment(THREE, renderer, scene) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(st.theme === 'washi' ? 0xF3E6D3 : 0x1A0C06);
    const addPanel = (x, y, z, w, h, col) => {
      const p = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
      );
      p.position.set(x, y, z);
      p.lookAt(0, 0, 0);
      envScene.add(p);
    };
    // Pure warm amber-orange lounge softboxes (ZERO cold blue panels!)
    addPanel(0, 12, 4, 22, 10, st.theme === 'washi' ? 0xFFF7E8 : 0xFFD9A6);
    addPanel(-12, 6, 8, 10, 6, 0xFFBC70);
    addPanel(12, 6, 8, 10, 6, 0xFF9C54);
    addPanel(0, 5, -10, 16, 5, 0xFF833A);
    const rt = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    if (st.pmremTex) st.pmremTex.dispose();
    st.pmremTex = rt.texture;
    scene.environment = st.pmremTex;
  }

  function degToRad(d) { return (d * Math.PI) / 180; }

  function resizeRenderer() {
    if (!st.renderer || !st.canvas || !st.camera || !st.THREE) return;
    const rect = st.canvas.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width));
    const h = Math.max(220, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (st.canvas.width !== Math.round(w * dpr) || st.canvas.height !== Math.round(h * dpr)) {
      st.renderer.setPixelRatio(dpr);
      st.renderer.setSize(w, h, false);
    }
    const aspect = w / h;
    st.camera.fov = 38;
    st.camera.aspect = aspect;

    // MATHEMATICAL ZERO-CLIPPING CAMERA SOLVER:
    // Checks ALL 10 critical extreme 3D corners (front-left/right slab, back-left/right slab,
    // thick apron bottom, AND tallest 24-chip tower crown!) and solves exact camera distance
    // so EVERY SINGLE PIXEL stays strictly inside NDC [-0.92, +0.92] at ANY viewport or split width!
    const halfW = (st.tableSpanW || 24.4) * 0.5 + 0.35;
    const zFront = (st.tableCenterZ ?? -0.35) + (st.tableDepth || 12.6) * 0.5 + 0.35;
    const zBack = (st.tableCenterZ ?? -0.35) - (st.tableDepth || 12.6) * 0.5 - 0.35;
    const extremes = [
      new st.THREE.Vector3(-halfW, 0.0, zFront),
      new st.THREE.Vector3(halfW, 0.0, zFront),
      new st.THREE.Vector3(-halfW, -1.65, zFront),
      new st.THREE.Vector3(halfW, -1.65, zFront),
      new st.THREE.Vector3(-halfW, 0.0, zBack),
      new st.THREE.Vector3(halfW, 0.0, zBack),
      new st.THREE.Vector3(-11.4, 5.1, -1.3),
      new st.THREE.Vector3(11.4, 5.1, -1.3),
    ];
    const targetY = 0.85;
    const targetZ = 0.35;
    const elevSin = 0.44; // Lower, deeper cinematic 3D room perspective!
    const elevCos = Math.sqrt(1 - elevSin * elevSin);
    const probe = new st.THREE.Vector3();

    let lo = 14.0;
    let hi = 46.0;
    for (let iter = 0; iter < 16; iter++) {
      const mid = (lo + hi) * 0.5;
      st.camera.position.set(0, targetY + mid * elevSin, targetZ + mid * elevCos);
      st.camera.lookAt(0, targetY, targetZ);
      st.camera.updateMatrixWorld(true);
      st.camera.updateProjectionMatrix();
      let maxAbsX = 0;
      let maxAbsY = 0;
      for (const pt of extremes) {
        probe.copy(pt).project(st.camera);
        if (Math.abs(probe.x) > maxAbsX) maxAbsX = Math.abs(probe.x);
        if (Math.abs(probe.y) > maxAbsY) maxAbsY = Math.abs(probe.y);
      }
      if (maxAbsX > 0.91 || maxAbsY > 0.90) lo = mid;
      else hi = mid;
    }
    const finalDist = hi;
    st.camera.position.set(0, targetY + finalDist * elevSin, targetZ + finalDist * elevCos);
    st.camera.lookAt(0, targetY, targetZ);
    st.camera.updateMatrixWorld(true);
    st.camera.updateProjectionMatrix();
    st.halfVisW = halfW;
  }

  function clientToTablePos(clientX, clientY, planeY = 0.92) {
    if (!st.canvas || !st.camera || !st.THREE) return null;
    const rect = st.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return null;
    if (!st.raycaster) st.raycaster = new st.THREE.Raycaster();
    if (!st.ndcVec) st.ndcVec = new st.THREE.Vector2();
    if (!st.grabPlane) st.grabPlane = new st.THREE.Plane(new st.THREE.Vector3(0, 1, 0), -planeY);
    st.grabPlane.constant = -planeY;
    st.ndcVec.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    st.raycaster.setFromCamera(st.ndcVec, st.camera);
    const hit = new st.THREE.Vector3();
    return st.raycaster.ray.intersectPlane(st.grabPlane, hit) ? hit : null;
  }

  function syncHitTargets() {
    if (!st.hitLayer || !st.camera || !st.canvas || !st.THREE) return;
    const rect = st.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const vCenter = new st.THREE.Vector3();
    const vEdge = new st.THREE.Vector3();

    for (let i = 0; i < st.slots.length; i++) {
      const slot = st.slots[i];
      const el = st.hitLayer.querySelector(`.td-coin[data-cal-chip="${CSS.escape(slot.word)}"]`);
      if (!el) continue;
      vCenter.set(slot.x, slot.y + CHIP_H * 0.5, slot.z).project(st.camera);
      vEdge.set(slot.x + CHIP_R * ACTIVE_CHIP_SCALE, slot.y + CHIP_H * 0.5, slot.z).project(st.camera);
      const cx = (vCenter.x * 0.5 + 0.5) * rect.width;
      const cy = (-vCenter.y * 0.5 + 0.5) * rect.height;
      const rxPx = Math.abs((vEdge.x - vCenter.x) * 0.5 * rect.width);
      const diam = Math.max(72, Math.min(138, Math.round(rxPx * 2.12)));
      el.style.left = `${cx.toFixed(1)}px`;
      el.style.top = `${cy.toFixed(1)}px`;
      el.style.width = `${diam}px`;
      el.style.height = `${Math.round(diam * 0.88)}px`;
    }
  }

  function setGrabZoneUi(zone) {
    if (!st.host) return;
    st.host.dataset.grabZone = zone || '';
    st.meTowerHover = zone === 'claim';
    st.peerTowerHover = zone === 'return';
  }

  function beginGrab(word, clientX, clientY) {
    if (!st.renderer || !st.scene) return false;
    const slot = st.slots.find(s => s.word === word);
    if (!slot) return false;
    const hit = clientToTablePos(clientX, clientY, 0.92);
    st.grab = {
      word,
      slot,
      startClientX: clientX,
      startClientY: clientY,
      movedPx: 0,
      targetX: hit ? hit.x : slot.x,
      targetZ: hit ? hit.z : slot.z,
      vx: 0,
      vz: 0,
      samples: hit ? [{ x: hit.x, z: hit.z, t: performance.now() }] : [],
      zone: '',
    };
    startLoop();
    return true;
  }

  function moveGrab(clientX, clientY) {
    const g = st.grab;
    if (!g) return '';
    g.movedPx = Math.max(g.movedPx, Math.hypot(clientX - g.startClientX, clientY - g.startClientY));
    const hit = clientToTablePos(clientX, clientY, 0.92);
    if (!hit) return g.zone;

    const now = performance.now();
    g.targetX = Math.max(-st.halfVisW * 0.96, Math.min(st.halfVisW * 0.96, hit.x));
    g.targetZ = Math.max(-5.8, Math.min(7.2, hit.z));
    g.samples.push({ x: g.targetX, z: g.targetZ, t: now });
    while (g.samples.length > 6 && now - g.samples[0].t > 120) g.samples.shift();
    if (g.samples.length >= 2) {
      const first = g.samples[0];
      const last = g.samples[g.samples.length - 1];
      const dtS = Math.max(0.016, (last.t - first.t) / 1000);
      g.vx = (last.x - first.x) / dtS;
      g.vz = (last.z - first.z) / dtS;
    }

    // Evaluate live drop/fling zone!
    const leftThresh = -6.2;
    const rightThresh = 6.2;
    let zone = '';
    if (g.movedPx >= 12) {
      if (g.targetX < leftThresh || g.vx < -8.5) zone = 'claim';
      else if (g.targetZ > 4.65 || g.vz > 7.5) zone = 'trash';
      else if (g.targetX > rightThresh || g.vx > 8.5) zone = 'return';
    }
    if (zone !== g.zone) {
      g.zone = zone;
      setGrabZoneUi(zone);
    }
    return zone;
  }

  // Returns { action: 'click'|'claim'|'trash'|'return'|'cancel', word }
  function endGrab() {
    const g = st.grab;
    st.grab = null;
    setGrabZoneUi('');
    if (!g) return { action: 'cancel', word: '' };
    if (g.movedPx < 10) {
      return { action: 'click', word: g.word };
    }
    const leftThresh = -6.0;
    const rightThresh = 6.0;
    if (g.targetX < leftThresh || g.vx < -8.0) {
      return { action: 'claim', word: g.word, vx: g.vx, vz: g.vz };
    }
    if (g.targetZ > 4.45 || g.vz > 7.0) {
      return { action: 'trash', word: g.word, vx: g.vx, vz: g.vz };
    }
    if (g.targetX > rightThresh || g.vx > 8.0) {
      return { action: 'return', word: g.word, vx: g.vx, vz: g.vz };
    }
    // Dropped in neutral center -> wobble gently back onto the wooden table!
    if (g.slot) {
      g.slot.wobbleAmp = 0.24;
      g.slot.wobblePhase = 0;
      g.slot.spinV = Math.max(-5, Math.min(5, g.vx * 0.4));
    }
    return { action: 'cancel', word: g.word };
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

    const curTheme = getCurTheme();
    if (curTheme !== st.theme) {
      st.theme = curTheme;
      rebuildThemeVisuals();
    }

    // 1. Update Active Center Poker Chips (grab tracking OR wooden-table slide + gyroscopic wobble!)
    for (let i = 0; i < st.slots.length; i++) {
      const s = st.slots[i];
      const isGrabbed = !!(st.grab && st.grab.slot === s && st.grab.movedPx >= 8);
      const isHov = !st.grab && st.hoverIdx === i;

      if (isGrabbed) {
        const kGrab = Math.min(1, dt * 22);
        s.x += (st.grab.targetX - s.x) * kGrab;
        s.z += (st.grab.targetZ - s.z) * kGrab;
        s.lift += (0.98 - s.lift) * Math.min(1, dt * 18);
        const velTiltZ = Math.max(-0.46, Math.min(0.46, -st.grab.vx * 0.036));
        const velTiltX = Math.max(-0.34, Math.min(0.44, 0.28 + st.grab.vz * 0.028));
        s.tiltX += (velTiltX - s.tiltX) * Math.min(1, dt * 16);
        s.tiltZ += (velTiltZ - s.tiltZ) * Math.min(1, dt * 16);
        s.wobbleAmp = 0;
        const diff = s.rotY - REST_ROT_Y;
        s.rotY -= Math.atan2(Math.sin(diff), Math.cos(diff)) * Math.min(1, dt * 10);
      } else {
        const kSlide = Math.min(1, dt * 11.5);
        s.x += (s.tx - s.x) * kSlide;
        s.z += (s.tz - s.z) * kSlide;

        if (s.wobbleAmp > 0.0015) {
          s.wobblePhase += dt * 18.5;
          s.wobbleAmp *= Math.exp(-dt * 4.2);
        } else {
          s.wobbleAmp = 0;
        }

        if (Math.abs(s.spinV) > 0.02) {
          s.rotY += s.spinV * dt;
          s.spinV *= Math.exp(-dt * 5.2);
        } else {
          const diff = s.rotY - REST_ROT_Y;
          const rem = Math.atan2(Math.sin(diff), Math.cos(diff));
          s.rotY -= rem * Math.min(1, dt * 8.5);
        }

        const targetLift = isHov ? 0.62 : (s.isLead ? 0.30 : 0.22);
        s.lift += (targetLift - s.lift) * Math.min(1, dt * 13);

        const targetTiltX = isHov ? (0.54 + st.hoverNy * 0.18) : (s.isLead ? (REST_TILT_X + 0.05) : REST_TILT_X);
        const targetTiltZ = isHov ? (-st.hoverNx * 0.24) : 0;
        s.tiltX += (targetTiltX - s.tiltX) * Math.min(1, dt * 12);
        s.tiltZ += (targetTiltZ - s.tiltZ) * Math.min(1, dt * 12);
      }

      const wobX = Math.cos(s.wobblePhase) * s.wobbleAmp;
      const wobZ = Math.sin(s.wobblePhase) * s.wobbleAmp;
      const wobLift = Math.abs(Math.sin(s.wobblePhase * 0.5)) * s.wobbleAmp * 0.34;
      const idleFloat = s.isLead && !isHov && !isGrabbed ? Math.sin(nowSec * 2.4 + i) * 0.025 : 0;

      s.y = CHIP_H * 0.5 + s.lift + wobLift + idleFloat;
      s.mesh.position.set(s.x, s.y, s.z);
      s.mesh.rotation.set(s.tiltX + wobX, s.rotY, s.tiltZ + wobZ);
      const targetSc = ACTIVE_CHIP_SCALE * (isGrabbed ? 1.14 : (isHov ? 1.10 : (s.isLead ? 1.04 : 1.0)));
      s.mesh.scale.setScalar(s.mesh.scale.x + (targetSc - s.mesh.scale.x) * Math.min(1, dt * 14));

      if (s.shadow) {
        s.shadow.position.set(s.x, 0.006, s.z + s.lift * 0.16);
        const shScale = CHIP_R * ACTIVE_CHIP_SCALE * 2 * (1.22 + s.lift * 0.28);
        s.shadow.scale.set(shScale, shScale, 1);
        const baseOp = st.theme === 'washi' ? 0.30 : 0.68;
        s.shadow.material.opacity = Math.max(0.10, baseOp * (1 - s.lift * 0.35));
      }
    }

    // 2. Update Flying Claimed / Returned / Trashed Chips
    for (let i = st.flyers.length - 1; i >= 0; i--) {
      const f = st.flyers[i];
      f.t += dt / f.dur;
      const u = Math.min(1, f.t);
      const e = (f.mode === 'claim' || f.mode === 'return') ? (1 - Math.pow(1 - u, 3)) : (u * u);
      const inv = 1 - e;
      const px = inv * inv * f.sx + 2 * inv * e * f.cx + e * e * f.ex;
      const py = inv * inv * f.sy + 2 * inv * e * f.cy + e * e * f.ey;
      const pz = inv * inv * f.sz + 2 * inv * e * f.cz + e * e * f.ez;

      f.mesh.position.set(px, py, pz);
      if (f.mode === 'claim' || f.mode === 'return') {
        const bank = Math.sin(u * Math.PI);
        const dir = f.mode === 'claim' ? 1 : -1;
        f.mesh.rotation.set(bank * 0.30, f.mesh.rotation.y + f.spinV * dt, dir * bank * 0.48);
      } else {
        // Tumbling off the wooden table lip into the trash!
        f.mesh.rotation.x += 9.2 * dt;
        f.mesh.rotation.z += 5.5 * dt;
        const fade = Math.max(0, 1 - u * 1.15);
        f.mesh.scale.setScalar(0.55 + fade * 0.45);
      }
      if (f.shadow) {
        f.shadow.position.set(px, 0.005, pz);
        f.shadow.visible = pz < 4.5;
        f.shadow.material.opacity = Math.max(0, (st.theme === 'washi' ? 0.24 : 0.56) * (1 - u * 0.72));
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

    // 3. Update Both Players' 3D Chip Stack Towers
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
    const { meVis, peerVis } = computeProportionalChipCounts();
    const meT = buildTowerMesh(st.THREE, 'me', st.meCol, meVis);
    st.meTowerGroup = meT.group;
    st.meInst = meT.inst;
    st.meTowerLayout = meT.layout;
    st.meVisibleChips = meT.layout.length;
    st.scene.add(st.meTowerGroup);

    const peerT = buildTowerMesh(st.THREE, 'peer', st.peerCol, peerVis);
    st.peerTowerGroup = peerT.group;
    st.peerInst = peerT.inst;
    st.peerTowerLayout = peerT.layout;
    st.peerVisibleChips = peerT.layout.length;
    st.scene.add(st.peerTowerGroup);
  }

  function rebuildThemeVisuals() {
    if (!st.scene || !st.THREE || !st.renderer) return;
    setupEnvironment(st.THREE, st.renderer, st.scene);
    buildWoodenTable(st.THREE);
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
    const list = (items || []).slice(0, 10);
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
        wobbleAmp: animateDeal ? (0.24 + (idx % 5) * 0.025) : 0.08,
        wobblePhase: idx * 0.9,
        lift: 0,
        tiltX: 0.14,
        tiltZ: 0,
      };
      mesh.position.set(slot.x, slot.y, slot.z);
      st.slots.push(slot);
    });
  }

  function dispose() {
    st.disposed = true;
    st.grab = null;
    if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
    if (st.ro) { try { st.ro.disconnect(); } catch {} st.ro = null; }
    if (st.io) { try { st.io.disconnect(); } catch {} st.io = null; }
    clearSlots();
    clearTowers();
    if (st.tableMesh && st.scene) {
      st.scene.remove(st.tableMesh);
      st.tableMesh.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
          else o.material.dispose();
        }
      });
      st.tableMesh = null;
    }
    if (st.tableRimMesh && st.scene) {
      st.scene.remove(st.tableRimMesh);
      st.tableRimMesh.geometry.dispose();
      st.tableRimMesh.material.dispose();
      st.tableRimMesh = null;
    }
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

    if (st.canvas !== canvas) dispose();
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
    st.grab = null;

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
      renderer.toneMappingExposure = 1.20;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      st.renderer = renderer;
    } catch (err) {
      console.warn('[SangoPoker3D] WebGL unavailable; keeping CSS fallback', err);
      return;
    }

    st.scene = new THREE.Scene();
    st.camera = new THREE.PerspectiveCamera(34, 16 / 6, 0.5, 90);

    if (!st.chipGeom) st.chipGeom = new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_H, CHIP_SEG, 1, false);
    if (!st.shadowGeom) st.shadowGeom = new THREE.PlaneGeometry(1, 1);

    // Warm amber-orange lounge pendant lighting (rich cozy poker room feel — ZERO cold blue glare!)
    const hemi = new THREE.HemisphereLight(0xFFE7C8, 0x2A1208, 1.15);
    st.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xFFB469, 2.85);
    key.position.set(-2.5, 12.5, 7.5);
    st.scene.add(key);

    const warmFill = new THREE.DirectionalLight(0xFF7F3F, 1.35);
    warmFill.position.set(7.5, 6.2, -4.5);
    st.scene.add(warmFill);

    const pointLamp = new THREE.PointLight(0xFF9F4A, 2.2, 26, 1.4);
    pointLamp.position.set(0, 5.8, 1.2);
    st.scene.add(pointLamp);

    setupEnvironment(THREE, st.renderer, st.scene);
    buildWoodenTable(THREE);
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

  // mode: 'claim' | 'trash' | 'return'
  function shootChip(word, modeOrClaim, replacementItem) {
    if (!st.renderer || !st.scene || !st.THREE) return false;
    const mode = typeof modeOrClaim === 'string'
      ? modeOrClaim
      : (modeOrClaim ? 'claim' : 'trash');
    const idx = st.slots.findIndex(s => s.word === word);
    if (idx < 0) return false;
    const slot = st.slots[idx];
    st.slots.splice(idx, 1);
    if (st.hoverIdx === idx) st.hoverIdx = -1;
    else if (st.hoverIdx > idx) st.hoverIdx--;

    if (mode === 'claim') {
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
        dur: 0.36,
        sx: slot.x, sy: slot.y, sz: slot.z,
        cx: midX, cy: Math.max(slot.y, dest.y) + 1.65, cz: midZ,
        ex: dest.x, ey: dest.y, ez: dest.z,
        spinV: 11.5,
        onDone: () => {
          rebuildTowers();
          st.meImpactBounce = 1.0;
        },
      });
      st.peerImpactBounce = 0.52;
    } else if (mode === 'return') {
      // Throw chip cleanly RIGHT back onto Peer's 3D stack ("keep it / no thanks")!
      const dest = getTowerTopPos('peer');
      const midX = (slot.x + dest.x) * 0.5;
      const midZ = Math.min(slot.z, dest.z) - 0.45;
      st.flyers.push({
        mode: 'return',
        mesh: slot.mesh,
        shadow: slot.shadow,
        t: 0,
        dur: 0.34,
        sx: slot.x, sy: slot.y, sz: slot.z,
        cx: midX, cy: Math.max(slot.y, dest.y) + 1.45, cz: midZ,
        ex: dest.x, ey: dest.y, ez: dest.z,
        spinV: -10.5,
        onDone: () => {
          st.peerImpactBounce = 0.95;
        },
      });
    } else {
      // Fling chip cleanly DOWN off the front beveled wooden edge into the trash!
      st.flyers.push({
        mode: 'trash',
        mesh: slot.mesh,
        shadow: slot.shadow,
        t: 0,
        dur: 0.32,
        sx: slot.x, sy: slot.y, sz: slot.z,
        cx: slot.x * 1.04, cy: slot.y + 0.55, cz: Math.max(slot.z + 2.2, 4.4),
        ex: slot.x * 1.08, ey: -2.6, ez: Math.max(slot.z + 4.8, 7.2),
        spinV: 8.5,
      });
    }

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
        tiltX: 0.14,
        tiltZ: 0,
      });
    }

    const n = st.slots.length;
    st.slots.forEach((s, i) => {
      const pos = getSlotCoords(i, n);
      s.tx = pos.x;
      s.ty = pos.y;
      s.tz = pos.z;
      const wasLead = s.isLead;
      s.isLead = i === 0;
      if (!wasLead && s.isLead) s.wobbleAmp = Math.max(s.wobbleAmp, 0.16);
    });

    startLoop();
    return true;
  }

  function setHover(word, nx = 0, ny = 0) {
    if (!word) {
      st.hoverIdx = -1;
      return;
    }
    st.hoverIdx = st.slots.findIndex(s => s.word === word);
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
    beginGrab,
    moveGrab,
    endGrab,
    setHover,
    setTowerHover,
    startLoop,
    getState: () => ({
      ready: !!(st.renderer && st.scene),
      slots: st.slots.length,
      meChips: st.meVisibleChips,
      peerChips: st.peerVisibleChips,
      flyers: st.flyers.length,
      hasWoodTable: !!st.tableMesh,
    }),
  };
})();

window.SangoPoker3D = SangoPoker3D;
