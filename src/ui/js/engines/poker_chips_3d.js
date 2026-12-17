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
  const CHIP_R = 1.46;
  const CHIP_H = 0.265;
  const CHIP_SEG = 48;
  const MAX_STACK_CHIPS = 192;
  const ACTIVE_CHIP_SCALE = 1.42;
  const REST_TILT_X = 0.08; // Natural seated tilt on the mahogany — high overhead camera shows full crisp circular faces!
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
    halfVisW: 22.0,
    cornerX: 20.2,
    cornerZ: -7.6,
    tableSpanW: 80,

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
    hoverTargetNx: 0,
    hoverTargetNy: 0,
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
    const W = 2048;
    const H = 1024;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    const isWashi = theme === 'washi';

    // Seamless deep warm mahogany / honey hinoki slab base with dramatic front-to-back atmospheric depth falloff!
    const depthGrad = ctx.createLinearGradient(0, 0, 0, H);
    if (isWashi) {
      depthGrad.addColorStop(0, '#BC8954');
      depthGrad.addColorStop(0.28, '#D7A972');
      depthGrad.addColorStop(0.66, '#EAD0A3');
      depthGrad.addColorStop(1, '#F1DAB2');
    } else {
      depthGrad.addColorStop(0, '#130602');
      depthGrad.addColorStop(0.26, '#2D1208');
      depthGrad.addColorStop(0.62, '#572510');
      depthGrad.addColorStop(0.88, '#6B3016');
      depthGrad.addColorStop(1, '#4C200D');
    }
    ctx.fillStyle = depthGrad;
    ctx.fillRect(0, 0, W, H);

    // Warm tungsten lounge lamp pool centered over the foreground playing surface
    const baseGrad = ctx.createRadialGradient(W * 0.5, H * 0.68, 40, W * 0.5, H * 0.62, W * 0.44);
    if (isWashi) {
      baseGrad.addColorStop(0, 'rgba(255,248,230,0.46)');
      baseGrad.addColorStop(0.55, 'rgba(245,214,166,0.16)');
      baseGrad.addColorStop(1, 'rgba(180,120,62,0)');
    } else {
      baseGrad.addColorStop(0, 'rgba(255,152,66,0.30)');
      baseGrad.addColorStop(0.45, 'rgba(196,84,26,0.12)');
      baseGrad.addColorStop(1, 'rgba(18,6,2,0)');
    }
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    // Continuous organic sweeping cathedral wood grain across the ENTIRE solid slab (zero seams, zero boards!)
    const layers = 148;
    for (let g = 0; g < layers; g++) {
      const t = g / layers;
      const baseY = t * H;
      const waveA = 22 + Math.sin(g * 0.7) * 14;
      const waveB = 8 + Math.cos(g * 1.3) * 6;
      const phase = g * 0.27;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 28) {
        const nx = x / W;
        const arch = Math.sin(nx * Math.PI * 3.0 + phase * 0.4) * waveA
          + Math.sin(nx * Math.PI * 7.2 + phase) * waveB
          + Math.cos((nx - 0.5) * 5.2) * 11 * (t - 0.5);
        const wy = baseY + arch;
        if (x === 0) ctx.moveTo(x, wy);
        else ctx.lineTo(x, wy);
      }
      if (isWashi) {
        ctx.strokeStyle = g % 3 === 0 ? 'rgba(130,70,24,0.13)' : 'rgba(176,108,46,0.075)';
      } else {
        ctx.strokeStyle = g % 4 === 0
          ? 'rgba(14,4,1,0.34)'
          : (g % 2 === 0 ? 'rgba(224,116,48,0.12)' : 'rgba(255,162,78,0.06)');
      }
      ctx.lineWidth = g % 5 === 0 ? 3.2 : 1.6;
      ctx.stroke();
    }

    // Architectural brushed-brass inlay rails + central playing-field sanctuary + receding lane lines (amplifies Z depth!)
    ctx.save();
    const brassCol = isWashi ? 'rgba(138,82,30,0.26)' : 'rgba(255,190,116,0.24)';
    const brassSoft = isWashi ? 'rgba(138,82,30,0.13)' : 'rgba(255,190,116,0.11)';
    ctx.strokeStyle = brassCol;
    ctx.lineWidth = 3.2;

    // Front & back full-width brass trim lines running across the massive mahogany table
    ctx.beginPath();
    ctx.moveTo(0, H * 0.91);
    ctx.lineTo(W, H * 0.91);
    ctx.moveTo(0, H * 0.14);
    ctx.lineTo(W, H * 0.14);
    ctx.stroke();

    // Central playing-field sanctuary around the foreground tokens
    ctx.beginPath();
    ctx.roundRect(W * 0.28, H * 0.44, W * 0.44, H * 0.42, 72);
    ctx.strokeStyle = brassCol;
    ctx.lineWidth = 2.8;
    ctx.stroke();

    // Subtle deep-table perspective flank dividers leading out toward the back-corner chip piles!
    ctx.strokeStyle = brassSoft;
    ctx.lineWidth = 2.2;
    [0.24, 0.76].forEach(rx => {
      ctx.beginPath();
      ctx.moveTo(W * rx, H * 0.12);
      ctx.lineTo(W * rx, H * 0.91);
      ctx.stroke();
    });
    ctx.restore();

    // Far-edge seamless atmospheric dissolve — keeps rich mahogany under the back-corner piles, melts softly beyond!
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    const alphaFade = ctx.createLinearGradient(0, 0, 0, H);
    alphaFade.addColorStop(0.00, 'rgba(0,0,0,0)');
    alphaFade.addColorStop(0.10, 'rgba(0,0,0,0.58)');
    alphaFade.addColorStop(0.22, 'rgba(0,0,0,0.98)');
    alphaFade.addColorStop(1.00, 'rgba(0,0,0,1)');
    ctx.fillStyle = alphaFade;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 12;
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
    // IMMERSIVE FULL-WIDTH TOP-VIEW ARCHITECTURAL MAHOGANY TABLE:
    // Fills edge-to-edge across the entire screen width from front lip (z = +7.4) deep past the back corners (z = -18.6)!
    const TABLE_W = 84.0;
    const TABLE_D = 26.0;
    const TABLE_Z = -5.6; // Front lip at z = +7.4 cleanly along the bottom edge; far edge dissolves smoothly at z = -18.6!
    const slabH = 0.74;
    const skirtH = 1.10;
    st.tableSpanW = TABLE_W;
    st.tableDepth = TABLE_D;
    st.tableCenterZ = TABLE_Z;

    const group = new THREE.Group();
    group.name = 'sango_grand_mahogany_table';

    // 1. Massive Full-Bleed Solid Mahogany Deck Plane (flush at y = 0.000, dissolves softly along the far horizon!)
    const deckGeom = new THREE.PlaneGeometry(TABLE_W, TABLE_D, 1, 1);
    const topMat = new THREE.MeshPhysicalMaterial({
      map: woodTex,
      transparent: true,
      roughness: isWashi ? 0.56 : 0.52,
      metalness: 0.03,
      clearcoat: isWashi ? 0.14 : 0.18,
      clearcoatRoughness: 0.42,
      envMapIntensity: 0.42,
    });
    const deckMesh = new THREE.Mesh(deckGeom, topMat);
    deckMesh.rotation.x = -Math.PI * 0.5;
    deckMesh.position.set(0, -0.002, TABLE_Z);
    group.add(deckMesh);

    // 2. Sculpted Thick Mahogany Front Lip & Bevel running 100% full-width along zFront = +6.4
    const zFront = TABLE_Z + TABLE_D * 0.5;
    const frontMat = new THREE.MeshPhysicalMaterial({
      color: isWashi ? 0xB8854E : 0x3F190B,
      roughness: 0.48,
      metalness: 0.06,
      clearcoat: 0.24,
      clearcoatRoughness: 0.34,
      envMapIntensity: 0.42,
    });
    const frontLipGeom = new THREE.BoxGeometry(TABLE_W, slabH, 0.72);
    const frontLip = new THREE.Mesh(frontLipGeom, frontMat);
    frontLip.position.set(0, -slabH * 0.5 - 0.01, zFront - 0.36);
    group.add(frontLip);

    // Smooth rounded bullnose roll along the front mahogany edge (catches warm specular highlight!)
    const noseGeom = new THREE.CylinderGeometry(0.16, 0.16, TABLE_W, 16);
    const noseMesh = new THREE.Mesh(noseGeom, frontMat);
    noseMesh.rotation.z = Math.PI * 0.5;
    noseMesh.position.set(0, -0.16, zFront);
    group.add(noseMesh);

    // 3. Full-Width Recessed Brushed-Brass Architectural Reveal Band beneath the thick front lip
    const revealGeom = new THREE.BoxGeometry(TABLE_W, 0.12, 0.52);
    const revealMat = new THREE.MeshStandardMaterial({
      color: isWashi ? 0xC1904E : 0xC88642,
      roughness: 0.30,
      metalness: 0.68,
    });
    const revealMesh = new THREE.Mesh(revealGeom, revealMat);
    revealMesh.position.set(0, -slabH - 0.07, zFront - 0.16);
    group.add(revealMesh);

    // 4. Heavy Inset Mahogany Under-Apron Skirt (solid grounded luxury furniture mass along foreground!)
    const skirtGeom = new THREE.BoxGeometry(TABLE_W, skirtH, 0.90);
    const skirtMat = new THREE.MeshPhysicalMaterial({
      color: isWashi ? 0x8F6132 : 0x1A0903,
      roughness: 0.64,
      metalness: 0.05,
      clearcoat: 0.12,
      envMapIntensity: 0.26,
    });
    const skirtMesh = new THREE.Mesh(skirtGeom, skirtMat);
    skirtMesh.position.set(0, -slabH - 0.14 - skirtH * 0.5, zFront - 0.42);
    group.add(skirtMesh);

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

    const medR = R * 0.805;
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
      const fontSize = len <= 2 ? S * 0.275
        : (len === 3 ? S * 0.232
          : (len === 4 ? S * 0.190
            : (len === 5 ? S * 0.160
              : (len <= 7 ? S * 0.128 : S * 0.106))));

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${Math.round(fontSize)}px "Zen Kaku Gothic New", "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif`;

      const yWord = subTag ? c - S * 0.048 : c + S * 0.004;
      if (!isWashi) {
        ctx.shadowColor = 'rgba(0,0,0,0.78)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
      }
      ctx.fillStyle = isWashi ? '#0F172A' : '#FFFFFF';
      ctx.fillText(word, c, yWord, medR * 1.66);

      if (subTag) {
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.font = `800 ${Math.round(S * 0.068)}px "Plus Jakarta Sans", "Zen Kaku Gothic New", sans-serif`;
        ctx.fillStyle = isKata
          ? (isWashi ? '#0284C7' : '#7DD3FC')
          : (isWashi ? '#475569' : 'rgba(248,250,252,0.72)');
        ctx.fillText(subTag, c, c + S * 0.168, medR * 1.46);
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
  // Leader gets up to 176 chips across 8 deep-Z skyline stacks receding into the distance!
  function computeProportionalChipCounts() {
    const meN = Math.max(0, Number(st.meCount) || 0);
    const peerN = Math.max(0, Number(st.peerCount) || 0);
    const maxN = Math.max(meN, peerN, 1);
    const leaderBudget = Math.min(176, Math.max(20, Math.round(Math.pow(maxN, 0.66) * 2.45)));
    const meVis = meN <= 0 ? 0 : Math.max(2, Math.min(MAX_STACK_CHIPS, Math.round(leaderBudget * (meN / maxN))));
    const peerVis = peerN <= 0 ? 0 : Math.max(2, Math.min(MAX_STACK_CHIPS, Math.round(leaderBudget * (peerN / maxN))));
    return { meVis, peerVis };
  }

  // Compact corner vault cluster — hugs the far left & right back corners cleanly (ZERO drift into center tokens!)
  const TOWER_COL_OFFSETS = [
    { x: 0.0,   z: 0.0,   w: 1.00 }, // Corner hero stack
    { x: -1.85, z: -2.05, w: 0.96 }, // Outer-back corner tower
    { x: 1.55,  z: -2.25, w: 0.88 }, // Back-edge vault stack
    { x: -2.95, z: 0.75,  w: 0.78 }, // Outer side stack
    { x: -0.75, z: 2.30,  w: 0.56 }, // Near corner splash stack
    { x: -2.35, z: -4.25, w: 0.86 }, // Deep back-corner empire tower
    { x: 0.40,  z: -4.45, w: 0.76 }, // Far back corner anchor
    { x: -3.75, z: -1.95, w: 0.68 }, // Far outer corner flank
  ];

  function computeTowerLayout(totalChips, side) {
    const total = Math.max(0, Math.min(MAX_STACK_CHIPS, Number(totalChips) || 0));
    const sign = side === 'me' ? -1 : 1;

    // Proportional height cap ensures a 3x smaller count is visibly MUCH SHORTER as well as narrower!
    const heroCap = Math.max(5, Math.min(26, Math.round(Math.pow(total, 0.65) * 0.98)));
    const colCaps = TOWER_COL_OFFSETS.map(o => Math.max(3, Math.round(heroCap * o.w)));
    const colCounts = TOWER_COL_OFFSETS.map(() => 0);

    let rem = total;
    let guard = 0;
    while (rem > 0 && guard < 320) {
      guard++;
      for (let c = 0; c < TOWER_COL_OFFSETS.length && rem > 0; c++) {
        if (c > 0 && colCounts[c - 1] < Math.min(5, colCaps[c - 1])) continue;
        if (colCounts[c] < colCaps[c]) {
          colCounts[c]++;
          rem--;
        }
      }
      if (guard > 60 && rem > 0) {
        for (let c = 0; c < TOWER_COL_OFFSETS.length && rem > 0; c++) {
          if (colCounts[c] < 34) { colCounts[c]++; rem--; }
        }
      }
    }

    // Anchor both piles squarely in the far back-left and back-right CORNERS of the mahogany table!
    // Uses dynamic st.cornerX computed from the live camera frustum so they hug the corners at any aspect ratio!
    const baseX = sign * (st.cornerX || 20.2);
    const baseZ = st.cornerZ ?? -7.6;
    const items = [];
    const hash = (a, b) => {
      const s = Math.sin(a * 127.1 + b * 311.7 + (side === 'me' ? 11.3 : 47.9)) * 43758.5453;
      return s - Math.floor(s);
    };

    for (let c = 0; c < TOWER_COL_OFFSETS.length; c++) {
      const h = colCounts[c];
      const cx = baseX + TOWER_COL_OFFSETS[c].x * (sign === -1 ? 1 : -1) * 0.96;
      const cz = baseZ + TOWER_COL_OFFSETS[c].z * 0.96;
      for (let layer = 0; layer < h; layer++) {
        const jx = (hash(c, layer) - 0.5) * 0.06;
        const jz = (hash(c + 7, layer) - 0.5) * 0.06;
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
    return { items, colCounts, baseX, baseZ };
  }

  function buildTowerMesh(THREE, side, accentHex, totalChips) {
    const group = new THREE.Group();
    const layout = computeTowerLayout(totalChips, side);
    const sign = side === 'me' ? -1 : 1;

    layout.colCounts.forEach((h, idx) => {
      if (h <= 0) return;
      const sh = makeShadowMesh(THREE, 1.42);
      sh.position.x = layout.baseX + TOWER_COL_OFFSETS[idx].x * (sign === -1 ? 1 : -1) * 0.96;
      sh.position.z = layout.baseZ + TOWER_COL_OFFSETS[idx].z * 0.96;
      sh.material.opacity = (st.theme === 'washi' ? 0.28 : 0.72) * Math.min(1, 0.58 + h * 0.028);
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

  // 2 GIANT, ultra-readable foreground casino rows centered on the mahogany table!
  function getSlotCoords(idx, totalSlots) {
    const n = Math.max(1, totalSlots);
    const frontSpanW = 20.4;
    if (n <= 5) {
      const step = n > 1 ? frontSpanW / (n - 1) : 0;
      const x = -frontSpanW / 2 + idx * step;
      const u = n > 1 ? (idx / (n - 1)) * 2 - 1 : 0;
      return { x, y: CHIP_H * 0.5, z: 2.20 - (1 - u * u) * 0.34 };
    }
    const frontN = Math.ceil(n / 2);
    const backN = n - frontN;
    const isFront = idx < frontN;
    const rowIdx = isFront ? idx : (idx - frontN);
    const rowCount = isFront ? frontN : backN;
    const rowW = isFront ? frontSpanW : (frontSpanW * 0.94);
    const step = rowCount > 1 ? rowW / (rowCount - 1) : 0;
    const x = -rowW / 2 + rowIdx * step;
    const u = rowCount > 1 ? (rowIdx / (rowCount - 1)) * 2 - 1 : 0;
    const z = isFront
      ? (3.85 - (1 - u * u) * 0.34)
      : (-1.45 - (1 - u * u) * 0.28);
    return { x, y: CHIP_H * 0.5, z };
  }

  function getTowerTopPos(side) {
    const layout = side === 'me' ? st.meTowerLayout : st.peerTowerLayout;
    const vis = side === 'me' ? st.meVisibleChips : st.peerVisibleChips;
    if (layout.length && vis > 0) {
      const top = layout[Math.min(vis - 1, layout.length - 1)];
      return { x: top.x, y: top.y + CHIP_H * 1.15, z: top.z };
    }
    return { x: (side === 'me' ? -1 : 1) * (st.cornerX || 20.2), y: 0.5, z: st.cornerZ ?? -7.6 };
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

  // Exact analytical lowest-rim clearance for a tilted cylinder of radius (CHIP_R * scale)
  // and half-height (CHIP_H * 0.5 * scale) so NO chip vertex can EVER dip below the table surface (y = 0)!
  function minChipClearY(rotX, rotZ, scale = ACTIVE_CHIP_SCALE, pad = 0.04) {
    const cosT = Math.abs(Math.cos(rotX) * Math.cos(rotZ));
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    return (CHIP_H * 0.5 * scale) * cosT + (CHIP_R * scale) * sinT + pad;
  }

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
    st.camera.fov = 40; // Crisp dealer-eye perspective — minimal edge distortion, giant readable chips!
    st.camera.aspect = aspect;

    // HIGH TOP-DOWN OVERHEAD POKER CAMERA (~54° looking straight down over the mahogany table!):
    // Step 1: Frame the giant 2-row foreground token field + front mahogany lip + back corner depth tightly.
    const zFront = (st.tableCenterZ ?? -5.6) + (st.tableDepth || 26.0) * 0.5;
    const targetY = 0.30;
    const targetZ = -0.85;
    const elevSin = 0.81;  // Steep ~54° top-down dealer view — crisp full-circle chip readability!
    const elevCos = Math.sqrt(1 - elevSin * elevSin);
    const probe = new st.THREE.Vector3();

    // Base bounds guarantee huge foreground tokens AND room for tall back-corner stacks!
    const baseExtremes = [
      new st.THREE.Vector3(-12.8, 0.2, 5.9),
      new st.THREE.Vector3(12.8, 0.2, 5.9),
      new st.THREE.Vector3(-12.4, 0.6, -3.5),
      new st.THREE.Vector3(12.4, 0.6, -3.5),
      new st.THREE.Vector3(0.0, -1.65, zFront),
      new st.THREE.Vector3(-14.5, 7.6, -9.8),
      new st.THREE.Vector3(14.5, 7.6, -9.8),
    ];

    let lo = 14.0;
    let hi = 36.0;
    for (let iter = 0; iter < 16; iter++) {
      const mid = (lo + hi) * 0.5;
      st.camera.position.set(0, targetY + mid * elevSin, targetZ + mid * elevCos);
      st.camera.lookAt(0, targetY, targetZ);
      st.camera.updateMatrixWorld(true);
      st.camera.updateProjectionMatrix();
      let maxAbsX = 0;
      let maxAbsY = 0;
      for (const pt of baseExtremes) {
        probe.copy(pt).project(st.camera);
        if (Math.abs(probe.x) > maxAbsX) maxAbsX = Math.abs(probe.x);
        if (Math.abs(probe.y) > maxAbsY) maxAbsY = Math.abs(probe.y);
      }
      if (maxAbsX > 0.90 || maxAbsY > 0.92) lo = mid;
      else hi = mid;
    }
    const finalDist = hi;
    st.camera.position.set(0, targetY + finalDist * elevSin, targetZ + finalDist * elevCos);
    st.camera.lookAt(0, targetY, targetZ);
    st.camera.updateMatrixWorld(true);
    st.camera.updateProjectionMatrix();

    // Step 2: Dynamically snap both chip piles squarely into the FAR TOP-LEFT & TOP-RIGHT CORNERS
    // of the visible mahogany surface at z = -7.4, solving against the OUTERMOST chip rim
    // (baseX + 3.75 + CHIP_R) so even a full-height 192-chip corner vault NEVER clips the screen edge!
    const cornerZ = -7.4;
    const outerOffsetX = 3.75 * 0.96 + CHIP_R * 1.08;
    const rayDir = new st.THREE.Vector3(1, 0, 0);
    let cxLo = 13.0;
    let cxHi = 28.0;
    for (let it = 0; it < 14; it++) {
      const midX = (cxLo + cxHi) * 0.5;
      // Check both outer flank and elevated crown of outermost stack so nothing clips right/left edge!
      rayDir.set(midX + outerOffsetX, 4.6, cornerZ - 1.9).project(st.camera);
      const xOuter = rayDir.x;
      rayDir.set(midX + 2.35 * 0.96 + CHIP_R * 1.05, 6.2, cornerZ - 4.1).project(st.camera);
      const xPeak = Math.max(xOuter, rayDir.x);
      if (xPeak < 0.93) cxLo = midX;
      else cxHi = midX;
    }
    const prevCornerX = st.cornerX || 20.2;
    const nextCornerX = Math.max(14.0, Math.min(24.0, (cxLo + cxHi) * 0.5));
    st.cornerX = nextCornerX;
    st.cornerZ = cornerZ;

    // Also measure visible half-width near center row for generous fling travel range
    let hwLo = 14.0;
    let hwHi = 34.0;
    for (let it = 0; it < 12; it++) {
      const midX = (hwLo + hwHi) * 0.5;
      rayDir.set(midX, 0.5, 0.5).project(st.camera);
      if (rayDir.x < 0.96) hwLo = midX;
      else hwHi = midX;
    }
    st.halfVisW = Math.max(15.5, (hwLo + hwHi) * 0.5);
    if (st.meTowerGroup && Math.abs(nextCornerX - prevCornerX) > 0.35) {
      rebuildTowers();
    }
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

  // Analytical critically-damped 2nd-order spring (C1-continuous velocity, zero overshoot, silky frame-rate independent!)
  function stepSpring(cur, vel, target, omega, dt) {
    const f = 1 + 2 * dt * omega;
    const oo = omega * omega;
    const hoo = dt * oo;
    const hhoo = dt * hoo;
    const detInv = 1 / (f + hhoo);
    const detX = f * cur + dt * vel + hhoo * target;
    const detV = vel + hoo * (target - cur);
    return [detX * detInv, detV * detInv];
  }

  function syncHitTargets() {
    if (!st.hitLayer || !st.camera || !st.canvas || !st.THREE) return;
    const rect = st.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const vCenter = new st.THREE.Vector3();
    const vEdgeX = new st.THREE.Vector3();
    const vEdgeZ = new st.THREE.Vector3();
    const restY = minChipClearY(REST_TILT_X, 0, ACTIVE_CHIP_SCALE, 0.04);

    for (let i = 0; i < st.slots.length; i++) {
      const slot = st.slots[i];
      // CRITICAL: Always project hit targets from the chip's STABLE RESTING table anchor (slot.tx, restY, slot.tz),
      // NEVER from animated lift/tilt `slot.y` — otherwise lifting on hover shifts the hitbox away from a stationary
      // cursor on the rim and triggers a 60Hz enter/leave spazz loop!
      const ax = slot.tx;
      const az = slot.tz;
      vCenter.set(ax, restY, az).project(st.camera);
      vEdgeX.set(ax + CHIP_R * ACTIVE_CHIP_SCALE, restY, az).project(st.camera);
      vEdgeZ.set(ax, restY, az + CHIP_R * ACTIVE_CHIP_SCALE).project(st.camera);

      const cx = (vCenter.x * 0.5 + 0.5) * rect.width;
      const cy = (-vCenter.y * 0.5 + 0.5) * rect.height;
      const rxPx = Math.max(44, Math.min(130, Math.abs((vEdgeX.x - vCenter.x) * 0.5 * rect.width)));
      const ryPx = Math.max(38, Math.min(118, Math.abs((vEdgeZ.y - vCenter.y) * 0.5 * rect.height)));
      slot.screenCx = cx;
      slot.screenCy = cy;
      slot.screenRx = rxPx;
      slot.screenRy = ryPx;

      const el = st.hitLayer.querySelector(`.td-coin[data-cal-chip="${CSS.escape(slot.word)}"]`);
      if (!el) continue;
      const wPx = Math.round(rxPx * 2.04);
      const hPx = Math.round(ryPx * 2.04);
      const lx = Math.round(cx * 2) / 2;
      const ly = Math.round(cy * 2) / 2;
      if (slot._lastHitLx !== lx || slot._lastHitLy !== ly || slot._lastHitW !== wPx || slot._lastHitH !== hPx) {
        slot._lastHitLx = lx;
        slot._lastHitLy = ly;
        slot._lastHitW = wPx;
        slot._lastHitH = hPx;
        el.style.left = `${lx}px`;
        el.style.top = `${ly}px`;
        el.style.width = `${wPx}px`;
        el.style.height = `${hPx}px`;
      }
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
    const hit = clientToTablePos(clientX, clientY, 1.38);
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

  // Reverse a shot chip with a real physical 3D fly-back onto the wooden table (Ctrl+Z / Cmd+Z)!
  function restoreChip(item, fromMode = 'claim', evictedWord = '', insertIdx = 0) {
    if (!st.renderer || !st.scene || !st.THREE || !item || !item.word) return false;
    if (st.slots.some(s => s.word === item.word)) return true;

    // If a replacement chip had been dealt in to fill the 10th slot, fly it cleanly back to peer's stack!
    if (evictedWord) {
      const evIdx = st.slots.findIndex(s => s.word === evictedWord);
      if (evIdx >= 0) {
        const ev = st.slots.splice(evIdx, 1)[0];
        if (st.hoverIdx === evIdx) st.hoverIdx = -1;
        else if (st.hoverIdx > evIdx) st.hoverIdx--;
        const dest = getTowerTopPos('peer');
        st.flyers.push({
          mode: 'return',
          mesh: ev.mesh,
          shadow: ev.shadow,
          t: 0,
          dur: 0.30,
          sx: ev.x, sy: ev.y, sz: ev.z,
          cx: (ev.x + dest.x) * 0.5, cy: Math.max(ev.y, dest.y) + 1.85, cz: Math.min(ev.z, dest.z) - 0.35,
          ex: dest.x, ey: dest.y, ez: dest.z,
          spinV: -9.0,
        });
      }
    }

    const mode = String(fromMode || 'claim');
    let spawn;
    if (mode === 'claim') {
      spawn = getTowerTopPos('me');
      st.peerCount = st.peerCount + 1;
      rebuildTowers();
      st.meImpactBounce = 0.78;
    } else if (mode === 'return') {
      spawn = getTowerTopPos('peer');
      st.peerImpactBounce = 0.78;
    } else {
      // Trashed chip pops smoothly back up over the front mahogany lip!
      const est = getSlotCoords(Math.max(0, Math.min(st.slots.length, insertIdx)), Math.max(1, st.slots.length + 1));
      spawn = { x: est.x, y: 0.6, z: ((st.tableCenterZ ?? -5.6) + (st.tableDepth || 26.0) * 0.5) + 1.6 };
    }

    const accent = item.isLead
      ? '#34D399'
      : (item.isKata ? '#38BDF8' : st.peerCol);
    const mesh = makeChipMesh(st.THREE, item.word, item.sub, accent, item.isKata, item.isLead, st.theme);
    const shadow = makeShadowMesh(st.THREE, 1.28);
    st.scene.add(shadow);
    st.scene.add(mesh);
    mesh.scale.setScalar(ACTIVE_CHIP_SCALE);
    mesh.position.set(spawn.x, spawn.y, spawn.z);

    const safeIdx = Math.max(0, Math.min(st.slots.length, Number.isFinite(insertIdx) ? insertIdx : 0));
    const slot = {
      word: item.word,
      sub: item.sub,
      isKata: !!item.isKata,
      isLead: !!item.isLead,
      mesh,
      shadow,
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      tx: 0, ty: CHIP_H * 0.5, tz: 0.5,
      rotY: REST_ROT_Y + (mode === 'claim' ? -1.4 : 1.4),
      spinV: mode === 'claim' ? 8.2 : -8.2,
      wobbleAmp: 0.28,
      wobblePhase: 0,
      lift: mode === 'trash' ? 0.55 : 0.85,
      vLift: 0,
      vx: 0,
      vz: 0,
      curSc: ACTIVE_CHIP_SCALE,
      vSc: 0,
      tiltX: REST_TILT_X,
      vTiltX: 0,
      tiltZ: mode === 'claim' ? -0.26 : (mode === 'return' ? 0.26 : 0),
      vTiltZ: 0,
    };
    st.slots.splice(safeIdx, 0, slot);

    const n = st.slots.length;
    st.slots.forEach((s, i) => {
      const pos = getSlotCoords(i, n);
      s.tx = pos.x;
      s.ty = pos.y;
      s.tz = pos.z;
      s.isLead = i === 0;
    });

    startLoop();
    return true;
  }

  function moveGrab(clientX, clientY) {
    const g = st.grab;
    if (!g) return '';
    g.movedPx = Math.max(g.movedPx, Math.hypot(clientX - g.startClientX, clientY - g.startClientY));
    const hit = clientToTablePos(clientX, clientY, 1.38);
    if (!hit) return g.zone;

    const now = performance.now();
    const maxDragX = Math.max(st.halfVisW * 1.05, (st.cornerX || 20.2) + 3.2);
    g.targetX = Math.max(-maxDragX, Math.min(maxDragX, hit.x));
    g.targetZ = Math.max(-11.5, Math.min(9.2, hit.z));
    g.samples.push({ x: g.targetX, z: g.targetZ, t: now });
    while (g.samples.length > 6 && now - g.samples[0].t > 120) g.samples.shift();
    if (g.samples.length >= 2) {
      const first = g.samples[0];
      const last = g.samples[g.samples.length - 1];
      const dtS = Math.max(0.016, (last.t - first.t) / 1000);
      g.vx = (last.x - first.x) / dtS;
      g.vz = (last.z - first.z) / dtS;
    }

    // Evaluate live drop/fling zone — generously accepts flings straight toward either back-corner pile!
    const cornerZoneX = Math.max(10.6, (st.cornerX || 20.2) * 0.62);
    const inLeftCorner = g.targetX < -cornerZoneX || (g.targetX < -8.6 && g.targetZ < -3.2);
    const inRightCorner = g.targetX > cornerZoneX || (g.targetX > 8.6 && g.targetZ < -3.2);
    let zone = '';
    if (g.movedPx >= 12) {
      if (inLeftCorner || g.vx < -9.5) zone = 'claim';
      else if (g.targetZ > 6.35 || g.vz > 8.5) zone = 'trash';
      else if (inRightCorner || g.vx > 9.5) zone = 'return';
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
    const cornerZoneX = Math.max(10.2, (st.cornerX || 20.2) * 0.60);
    const inLeftCorner = g.targetX < -cornerZoneX || (g.targetX < -8.4 && g.targetZ < -3.0);
    const inRightCorner = g.targetX > cornerZoneX || (g.targetX > 8.4 && g.targetZ < -3.0);
    if (inLeftCorner || g.vx < -9.0) {
      return { action: 'claim', word: g.word, vx: g.vx, vz: g.vz };
    }
    if (g.targetZ > 6.10 || g.vz > 8.2) {
      return { action: 'trash', word: g.word, vx: g.vx, vz: g.vz };
    }
    if (inRightCorner || g.vx > 9.0) {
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

    // Smooth pointer-tilt vector so micro hand jitter never causes twitchy tilt
    const kHov = 1 - Math.exp(-dt * 9.5);
    st.hoverNx += (st.hoverTargetNx - st.hoverNx) * kHov;
    st.hoverNy += (st.hoverTargetNy - st.hoverNy) * kHov;

    // 1. Update Active Center Poker Chips (grab tracking OR critically-damped spring hover/slide + smooth gyroscopic wobble!)
    for (let i = 0; i < st.slots.length; i++) {
      const s = st.slots[i];
      const isGrabbed = !!(st.grab && st.grab.slot === s && st.grab.movedPx >= 8);
      const isHov = !st.grab && st.hoverIdx === i;

      if (isGrabbed) {
        const [nx, nvx] = stepSpring(s.x, s.vx || 0, st.grab.targetX, 24, dt);
        const [nz, nvz] = stepSpring(s.z, s.vz || 0, st.grab.targetZ, 24, dt);
        s.x = nx; s.vx = nvx;
        s.z = nz; s.vz = nvz;
        const [nl, nvl] = stepSpring(s.lift, s.vLift || 0, 0.72, 16, dt);
        s.lift = nl; s.vLift = nvl;
        const velTiltZ = Math.max(-0.38, Math.min(0.38, -st.grab.vx * 0.028));
        const velTiltX = Math.max(-0.24, Math.min(0.38, 0.20 + st.grab.vz * 0.022));
        const [ntx, nvtx] = stepSpring(s.tiltX, s.vTiltX || 0, velTiltX, 15, dt);
        const [ntz, nvtz] = stepSpring(s.tiltZ, s.vTiltZ || 0, velTiltZ, 15, dt);
        s.tiltX = ntx; s.vTiltX = nvtx;
        s.tiltZ = ntz; s.vTiltZ = nvtz;
        s.wobbleAmp = 0;
        const diff = s.rotY - REST_ROT_Y;
        s.rotY -= Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-dt * 10));
      } else {
        const [nx, nvx] = stepSpring(s.x, s.vx || 0, s.tx, 12.5, dt);
        const [nz, nvz] = stepSpring(s.z, s.vz || 0, s.tz, 12.5, dt);
        s.x = nx; s.vx = nvx;
        s.z = nz; s.vz = nvz;

        if (s.wobbleAmp > 0.0015) {
          s.wobblePhase += dt * 16.5;
          s.wobbleAmp *= Math.exp(-dt * 4.8);
        } else {
          s.wobbleAmp = 0;
        }

        if (Math.abs(s.spinV) > 0.02) {
          s.rotY += s.spinV * dt;
          s.spinV *= Math.exp(-dt * 5.2);
        } else {
          const diff = s.rotY - REST_ROT_Y;
          const rem = Math.atan2(Math.sin(diff), Math.cos(diff));
          s.rotY -= rem * (1 - Math.exp(-dt * 8.5));
        }

        const targetLift = isHov ? 0.28 : (s.isLead ? 0.06 : 0.03);
        const [nl, nvl] = stepSpring(s.lift, s.vLift || 0, targetLift, 13.5, dt);
        s.lift = nl; s.vLift = nvl;

        const targetTiltX = isHov ? (REST_TILT_X + 0.11 + st.hoverNy * 0.10) : (s.isLead ? (REST_TILT_X + 0.02) : REST_TILT_X);
        const targetTiltZ = isHov ? (-st.hoverNx * 0.13) : 0;
        const [ntx, nvtx] = stepSpring(s.tiltX, s.vTiltX || 0, targetTiltX, 11.5, dt);
        const [ntz, nvtz] = stepSpring(s.tiltZ, s.vTiltZ || 0, targetTiltZ, 11.5, dt);
        s.tiltX = ntx; s.vTiltX = nvtx;
        s.tiltZ = ntz; s.vTiltZ = nvtz;
      }

      const wobX = Math.cos(s.wobblePhase) * s.wobbleAmp;
      const wobZ = Math.sin(s.wobblePhase) * s.wobbleAmp;
      const wobLift = Math.abs(Math.sin(s.wobblePhase * 0.5)) * s.wobbleAmp * 0.20;
      const idleFloat = s.isLead && !isHov && !isGrabbed ? Math.sin(nowSec * 2.2 + i) * 0.016 : 0;

      const targetSc = ACTIVE_CHIP_SCALE * (isGrabbed ? 1.10 : (isHov ? 1.07 : (s.isLead ? 1.03 : 1.0)));
      const [curSc, nextVSc] = stepSpring(s.curSc ?? s.mesh.scale.x, s.vSc || 0, targetSc, 13.5, dt);
      s.curSc = curSc;
      s.vSc = nextVSc;
      s.mesh.scale.setScalar(curSc);

      const finalRotX = s.tiltX + wobX;
      const finalRotZ = s.tiltZ + wobZ;
      const floorY = minChipClearY(finalRotX, finalRotZ, curSc, 0.04);
      s.y = Math.max(floorY, floorY + s.lift + wobLift + idleFloat);
      s.mesh.position.set(s.x, s.y, s.z);
      s.mesh.rotation.set(finalRotX, s.rotY, finalRotZ);

      if (s.shadow) {
        const hoverHeight = Math.max(0, s.y - CHIP_H * 0.5 * curSc);
        s.shadow.position.set(s.x, 0.008, s.z + hoverHeight * 0.14);
        const shScale = CHIP_R * curSc * 2 * (1.16 + hoverHeight * 0.22);
        s.shadow.scale.set(shScale, shScale, 1);
        const baseOp = st.theme === 'washi' ? 0.30 : 0.68;
        s.shadow.material.opacity = Math.max(0.14, baseOp * Math.max(0.28, 1 - hoverHeight * 0.28));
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

      if (f.mode === 'claim' || f.mode === 'return') {
        const bank = Math.sin(u * Math.PI);
        const dir = f.mode === 'claim' ? 1 : -1;
        f.mesh.rotation.set(bank * 0.30, f.mesh.rotation.y + f.spinV * dt, dir * bank * 0.48);
        const clearY = minChipClearY(f.mesh.rotation.x, f.mesh.rotation.z, f.mesh.scale.x, 0.04);
        f.mesh.position.set(px, Math.max(py, clearY), pz);
      } else {
        // Tumbling cleanly over the front beveled mahogany lip before dropping into the trash!
        f.mesh.rotation.x += 9.2 * dt;
        f.mesh.rotation.z += 5.5 * dt;
        const fade = Math.max(0, 1 - u * 1.15);
        const sc = 0.55 + fade * 0.45;
        f.mesh.scale.setScalar(sc);
        const zFrontEdge = (st.tableCenterZ ?? -5.6) + (st.tableDepth || 26.0) * 0.5 + 0.55;
        const safeY = pz < zFrontEdge
          ? Math.max(py, minChipClearY(f.mesh.rotation.x, f.mesh.rotation.z, sc, 0.04))
          : py;
        f.mesh.position.set(px, safeY, pz);
      }
      if (f.shadow) {
        f.shadow.position.set(px, 0.005, pz);
        f.shadow.visible = pz < ((st.tableCenterZ ?? -5.6) + (st.tableDepth || 26.0) * 0.5);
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
        vLift: 0,
        vx: 0,
        vz: 0,
        curSc: ACTIVE_CHIP_SCALE,
        vSc: 0,
        tiltX: REST_TILT_X,
        vTiltX: 0,
        tiltZ: 0,
        vTiltZ: 0,
      };
      mesh.scale.setScalar(ACTIVE_CHIP_SCALE);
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

    // Warm amber-orange lounge pendant lighting (symmetric overhead pool — zero off-axis glare!)
    const hemi = new THREE.HemisphereLight(0xFFE7C8, 0x261006, 1.15);
    st.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xFFB469, 2.55);
    key.position.set(0.0, 14.5, 9.0);
    st.scene.add(key);

    const warmFill = new THREE.DirectionalLight(0xFF833A, 1.15);
    warmFill.position.set(0.0, 9.5, -12.0);
    st.scene.add(warmFill);

    const pointLamp = new THREE.PointLight(0xFFA048, 2.8, 38, 1.3);
    pointLamp.position.set(0, 6.8, 1.8);
    st.scene.add(pointLamp);

    // Subtle deep-horizon warm rim light catching the crowns of the distant left/right chip empires!
    const backRim = new THREE.PointLight(0xFF7A30, 2.1, 36, 1.25);
    backRim.position.set(0, 6.6, -12.5);
    st.scene.add(backRim);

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
      // Peer's unique lead shrinks by 1 (moving word into shared_known); your gold pile catches & bounces cleanly
      // while staying proportional to your true unique count (`only_me_count`)!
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
        cx: midX, cy: Math.max(slot.y, dest.y) + 2.35, cz: midZ,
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
        cx: midX, cy: Math.max(slot.y, dest.y) + 2.15, cz: midZ,
        ex: dest.x, ey: dest.y, ez: dest.z,
        spinV: -10.5,
        onDone: () => {
          st.peerImpactBounce = 0.95;
        },
      });
    } else {
      // Fling chip cleanly DOWN off the front beveled mahogany edge into the trash!
      st.flyers.push({
        mode: 'trash',
        mesh: slot.mesh,
        shadow: slot.shadow,
        t: 0,
        dur: 0.34,
        sx: slot.x, sy: slot.y, sz: slot.z,
        cx: slot.x * 1.04, cy: Math.max(slot.y + 0.95, 1.85), cz: Math.max(slot.z + 2.8, 7.8),
        ex: slot.x * 1.08, ey: -3.6, ez: Math.max(slot.z + 5.6, 10.8),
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
        vLift: 0,
        vx: 0,
        vz: 0,
        curSc: ACTIVE_CHIP_SCALE,
        vSc: 0,
        tiltX: REST_TILT_X,
        vTiltX: 0,
        tiltZ: 0,
        vTiltZ: 0,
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

  // Reverse a shot chip with a real physical 3D fly-back onto the wooden table (Ctrl+Z / Cmd+Z)!
  function restoreChip(item, fromMode = 'claim', evictedWord = '', insertIdx = 0) {
    if (!st.renderer || !st.scene || !st.THREE || !item || !item.word) return false;
    if (st.slots.some(s => s.word === item.word)) return true;

    // If a replacement chip had been dealt in to fill the 10th slot, fly it cleanly back to peer's stack!
    if (evictedWord) {
      const evIdx = st.slots.findIndex(s => s.word === evictedWord);
      if (evIdx >= 0) {
        const ev = st.slots.splice(evIdx, 1)[0];
        if (st.hoverIdx === evIdx) st.hoverIdx = -1;
        else if (st.hoverIdx > evIdx) st.hoverIdx--;
        const dest = getTowerTopPos('peer');
        st.flyers.push({
          mode: 'return',
          mesh: ev.mesh,
          shadow: ev.shadow,
          t: 0,
          dur: 0.30,
          sx: ev.x, sy: ev.y, sz: ev.z,
          cx: (ev.x + dest.x) * 0.5, cy: Math.max(ev.y, dest.y) + 1.85, cz: Math.min(ev.z, dest.z) - 0.35,
          ex: dest.x, ey: dest.y, ez: dest.z,
          spinV: -9.0,
        });
      }
    }

    const mode = String(fromMode || 'claim');
    let spawn;
    if (mode === 'claim') {
      spawn = getTowerTopPos('me');
      st.peerCount = st.peerCount + 1;
      rebuildTowers();
      st.meImpactBounce = 0.78;
    } else if (mode === 'return') {
      spawn = getTowerTopPos('peer');
      st.peerImpactBounce = 0.78;
    } else {
      // Trashed chip pops smoothly back up over the front mahogany lip!
      const est = getSlotCoords(Math.max(0, Math.min(st.slots.length, insertIdx)), Math.max(1, st.slots.length + 1));
      spawn = { x: est.x, y: 0.6, z: ((st.tableCenterZ ?? -5.6) + (st.tableDepth || 26.0) * 0.5) + 1.6 };
    }

    const accent = item.isLead
      ? '#34D399'
      : (item.isKata ? '#38BDF8' : st.peerCol);
    const mesh = makeChipMesh(st.THREE, item.word, item.sub, accent, item.isKata, item.isLead, st.theme);
    const shadow = makeShadowMesh(st.THREE, 1.28);
    st.scene.add(shadow);
    st.scene.add(mesh);
    mesh.scale.setScalar(ACTIVE_CHIP_SCALE);
    mesh.position.set(spawn.x, spawn.y, spawn.z);

    const safeIdx = Math.max(0, Math.min(st.slots.length, Number.isFinite(insertIdx) ? insertIdx : 0));
    const slot = {
      word: item.word,
      sub: item.sub,
      isKata: !!item.isKata,
      isLead: !!item.isLead,
      mesh,
      shadow,
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      tx: 0, ty: CHIP_H * 0.5, tz: 0.5,
      rotY: REST_ROT_Y + (mode === 'claim' ? -1.4 : 1.4),
      spinV: mode === 'claim' ? 8.2 : -8.2,
      wobbleAmp: 0.28,
      wobblePhase: 0,
      lift: mode === 'trash' ? 0.55 : 0.85,
      vLift: 0,
      vx: 0,
      vz: 0,
      curSc: ACTIVE_CHIP_SCALE,
      vSc: 0,
      tiltX: REST_TILT_X,
      vTiltX: 0,
      tiltZ: mode === 'claim' ? -0.26 : (mode === 'return' ? 0.26 : 0),
      vTiltZ: 0,
    };
    st.slots.splice(safeIdx, 0, slot);

    const n = st.slots.length;
    st.slots.forEach((s, i) => {
      const pos = getSlotCoords(i, n);
      s.tx = pos.x;
      s.ty = pos.y;
      s.tz = pos.z;
      s.isLead = i === 0;
    });

    startLoop();
    return true;
  }

  function setHover(word, nx = 0, ny = 0) {
    if (!word) {
      st.hoverIdx = -1;
      st.hoverTargetNx = 0;
      st.hoverTargetNy = 0;
      return;
    }
    st.hoverIdx = st.slots.findIndex(s => s.word === word);
    st.hoverTargetNx = Math.max(-1, Math.min(1, Number(nx) || 0));
    st.hoverTargetNy = Math.max(-1, Math.min(1, Number(ny) || 0));
    startLoop();
  }

  // Elliptical resting-anchor hit-test with 12% deadband hysteresis — makes rim-hover spazzing impossible!
  function setHoverFromPointer(clientX, clientY) {
    if (st.grab || !st.canvas || !st.slots.length) return;
    const rect = st.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const px = clientX - rect.left;
    const py = clientY - rect.top;

    // Quick out-of-stage bounds guard
    if (px < -16 || px > rect.width + 16 || py < -16 || py > rect.height + 16) {
      if (st.hoverIdx !== -1) setHover('');
      return;
    }

    const normDist = s => {
      if (!s || !s.screenRx || !s.screenRy) return Infinity;
      const dx = (px - s.screenCx) / s.screenRx;
      const dy = (py - s.screenCy) / s.screenRy;
      return Math.hypot(dx, dy);
    };

    let bestIdx = -1;
    let bestD = Infinity;
    for (let i = 0; i < st.slots.length; i++) {
      const d = normDist(st.slots[i]);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }

    const ENTER_R = 0.96;
    const STAY_R = 1.08;
    let nextIdx = -1;
    if (st.hoverIdx >= 0 && st.hoverIdx < st.slots.length) {
      const curD = normDist(st.slots[st.hoverIdx]);
      if (bestIdx !== st.hoverIdx && bestD <= ENTER_R * 0.94 && bestD + 0.10 < curD) {
        nextIdx = bestIdx;
      } else if (curD <= STAY_R) {
        nextIdx = st.hoverIdx;
      } else if (bestD <= ENTER_R) {
        nextIdx = bestIdx;
      }
    } else if (bestD <= ENTER_R) {
      nextIdx = bestIdx;
    }

    if (nextIdx >= 0) {
      const s = st.slots[nextIdx];
      const nx = Math.max(-1, Math.min(1, (px - s.screenCx) / s.screenRx));
      const ny = Math.max(-1, Math.min(1, (py - s.screenCy) / s.screenRy));
      st.hoverIdx = nextIdx;
      st.hoverTargetNx = nx;
      st.hoverTargetNy = ny;
      startLoop();
    } else if (st.hoverIdx !== -1) {
      setHover('');
    }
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
    restoreChip,
    beginGrab,
    moveGrab,
    endGrab,
    setHover,
    setHoverFromPointer,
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
