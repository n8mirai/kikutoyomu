/**
 * Tier 5: 3D WebGL Arena, Unified SangoWorldEngine, Mt. Fuji, Week Scrubber & FPS Verification
 */
import { sleep } from '../lib/http.mjs';

export async function runArena3dSuite(ctx) {
  const { cdp, reporter } = ctx;
  reporter.beginTier('arena3d', '3D WebGL Arena, Mt. Fuji, Week Scrubber, Comet & GPU Budgets');
  cdp.resetErrorLogs();

  await cdp.setViewport(1440, 900, 2);
  await cdp.gotoView('profile', 'arena');
  const ready = await cdp.waitFor(`window.__arena3dReady === true && typeof arena3d !== 'undefined' && arena3d.inited`, 15000);
  reporter.check('Arena WebGL2 3D engine initializes & sets __arena3dReady', !!ready);
  if (!ready) {
    reporter.endTier();
    return;
  }

  // 1. Unified SangoWorldEngine & Locked Mt. Fuji Composition
  const worldState = await cdp.eval(`(() => {
    const we = window.SangoWorldEngine;
    const fm = arena3d.fujiMesh;
    return {
      hasWorldEngine: !!we && typeof we.registerStratum === 'function',
      hasSkyStratum: !!we && arena3d.strata && arena3d.strata.has('sky'),
      fujiVisible: !!arenaDev.fujiVisible && !!fm,
      fujiScale: arenaDev.fujiScale,
      fujiPos: [arenaDev.fujiPosX, arenaDev.fujiPosY, arenaDev.fujiPosZ],
      fujiOpaque: !!fm && fm.material && fm.material.transparent === false && fm.material.depthWrite === true,
      shadowAutoUpdate: arena3d.renderer.shadowMap.autoUpdate,
      cloudW: arena3d.rtCloud ? arena3d.rtCloud.width : 0,
      canvasW: arena3d.renderer.domElement.width,
      hasBackdropTex: !!arena3d.backdropTex,
    };
  })()`);
  reporter.check(
    'Unified SangoWorldEngine & locked opaque Mt. Fuji horizon composition',
    worldState.hasWorldEngine && worldState.hasSkyStratum && worldState.fujiVisible && worldState.fujiOpaque &&
    Math.abs(worldState.fujiScale - 1.79) < 0.01 && worldState.fujiPos[0] === -60 && worldState.fujiPos[1] === -30 && worldState.fujiPos[2] === -143,
    `scale=${worldState.fujiScale}, pos=[${worldState.fujiPos.join(',')}], opaque=${worldState.fujiOpaque}`,
  );

  const finish = await cdp.eval(`(() => {
    const ranks = [...document.querySelectorAll('#arena-3d-ranks .arena-3d-rank-emblem')];
    const ridges = arena3d.sanctuary.children;
    const normals = arena3d.fujiMesh.geometry.getAttribute('normal');
    let upward = 0;
    for (let i = 0; i < normals.count; i++) {
      if (normals.getY(i) > 0) upward++;
    }
    return {
      fade: ranks.length === 7 && ranks.every(el => {
        const style = getComputedStyle(el);
        return style.maskImage.includes('linear-gradient') && style.backgroundImage === 'none' &&
          style.fontStyle === 'italic' && parseFloat(style.opacity) < 0.6;
      }),
      fuji: upward > normals.count * 0.99 &&
        ['uBlueNoise', 'uDither', 'uBrush', 'uBrushScale', 'uSunDir'].every(key =>
          arena3d.fujiUniforms[key] && arena3d.fujiUniforms[key] === arena3d.pillarFxUniforms[key]),
      lit: ridges.length === 2 && ridges.every(mesh =>
        mesh.material.isMeshStandardMaterial && mesh.geometry.hasAttribute('normal') &&
        mesh.geometry.hasAttribute('aLamp') && mesh.material.customProgramCacheKey().startsWith('marbleLookDev')),
    };
  })()`);
  reporter.check('Sky ranks retain the original unboxed altitude fade', finish.fade);
  reporter.check('Fuji faces upward and shares the arena lighting, brush and grain controls', finish.fuji);
  reporter.check('Ridge landmarks share the podium lighting and grain shader', finish.lit);

  // 2. WebGL Optimization Invariants + Metal GPU FPS Budget (Day 13:45)
  await cdp.eval(`window.__setArenaDev({ hour: 13.75 })`);
  await sleep(550);
  const fps = await cdp.measureFps(40);
  const steadyFlags = await cdp.eval(`({ depthDirty: arena3d.depthDirty, backdropDirty: arena3d.backdropDirty, running: arena3d.running })`);
  reporter.recordPerf({
    name: 'Arena 3D WebGL Frame Time (1440x900 @ 2x)',
    medMs: fps.medMs,
    p95Ms: fps.p95Ms,
    budgetMs: 25,
    wireKB: 0,
    rawKB: 0,
    enc: `${fps.fps}fps`,
    ok: fps.medMs <= 25 && steadyFlags.depthDirty === false && steadyFlags.backdropDirty === false,
  });
  reporter.check(
    'WebGL GPU optimizations active (event-driven shadows, half-res clouds, cached backdrop)',
    worldState.shadowAutoUpdate === false &&
    worldState.cloudW > 0 && worldState.cloudW <= Math.ceil(worldState.canvasW * 0.55) &&
    worldState.hasBackdropTex && steadyFlags.depthDirty === false && steadyFlags.backdropDirty === false,
    `canvas=${worldState.canvasW}px, rtCloud=${worldState.cloudW}px, shadowAuto=${worldState.shadowAutoUpdate}, dirty=(depth:${steadyFlags.depthDirty}, bg:${steadyFlags.backdropDirty})`,
  );
  reporter.check(
    'Arena 3D steady-state frame time <= 25ms (>= 40fps headless, ~60fps live)',
    fps.medMs <= 25,
    `fps=${fps.fps}, avg=${fps.avgMs}ms, med=${fps.medMs}ms, p95=${fps.p95Ms}ms`,
  );

  // 3. Time-of-Day transitions & S+ Oni Mask Eclipse/Blood Moon (zero WebGL/JS errors)
  for (const [label, opts] of [
    ['Sunset 18:20', { hour: 18.3 }],
    ['Night 22:30', { hour: 22.5 }],
    ['S+ Oni Eclipse', { hour: 13.5, rankOverride: 'S+', rankScope: 'top1' }],
    ['Reset Live', { hour: 'live', rankOverride: '', rankScope: 'all' }],
  ]) {
    await cdp.eval(`window.__setArenaDev(${JSON.stringify(opts)})`);
    await sleep(260);
  }
  reporter.check(
    'Time-of-Day & S+ Oni Eclipse/Blood Moon transitions error-free',
    cdp.jsExceptions.length === 0,
    `exceptions=${cdp.jsExceptions.length}`,
  );

  // 4. Off-tab WebGL suspension & resume (0% off-tab GPU burn!)
  await cdp.gotoView('anime');
  await sleep(250);
  const offTab = await cdp.eval(`({ running: arena3d.running, raf: arena3d.raf })`);
  await cdp.gotoView('profile', 'arena');
  await sleep(300);
  const resumed = await cdp.eval(`({ running: arena3d.running, raf: arena3d.raf })`);
  reporter.check(
    'Off-tab GPU suspension (stops rAF on Anime, resumes on Arena)',
    offTab.running === false && offTab.raf === 0 && resumed.running === true,
    `offTab.running=${offTab.running}, resumed.running=${resumed.running}`,
  );

  // 5. Monday–Sunday Week Scrubber & Earliest-History Clamp
  const weekTest = await cdp.eval(`(async () => {
    const prevBtn = () => document.getElementById('arena-week-prev');
    const nextBtn = () => document.getElementById('arena-week-next');
    const lbl = () => document.getElementById('arena-week-range')?.textContent?.trim() || '';
    const startLabel = lbl();
    const startNextDisabled = !!nextBtn()?.disabled;
    const minOff = arenaData?.week?.min_offset ?? 0;

    // Click Prev until reaching minOff + 1 extra safety click to verify clamp holds
    const steps = [];
    for (let i = 0; i < Math.abs(minOff) + 2; i++) {
      const btn = prevBtn();
      if (!btn || btn.disabled) break;
      btn.click();
      await new Promise(r => setTimeout(r, 650));
      steps.push({ off: arenaWeekOffset, label: lbl(), prevDisabled: !!prevBtn()?.disabled });
    }
    const clampedAtMin = arenaWeekOffset === minOff && !!prevBtn()?.disabled;
    // Return cleanly to current week (offset 0)
    const rngBtn = document.getElementById('arena-week-range');
    if (rngBtn && arenaWeekOffset !== 0) {
      rngBtn.click();
      await new Promise(r => setTimeout(r, 650));
    }
    return {
      startLabel,
      startNextDisabled,
      minOff,
      stepsCount: steps.length,
      clampedAtMin,
      returnedToZero: arenaWeekOffset === 0,
    };
  })()`);
  reporter.check(
    'Arena Mon–Sun Week Scrubber swoops & stops cleanly at earliest history',
    weekTest.startNextDisabled && weekTest.clampedAtMin && weekTest.returnedToZero,
    `start="${weekTest.startLabel}", minOff=${weekTest.minOff}, steps=${weekTest.stepsCount}, clamped=${weekTest.clampedAtMin}`,
  );

  // 6. Connected Comet Line & Pivot Star Hover Tooltip
  const hoverTest = await cdp.eval(`(async () => {
    const cv = document.getElementById('arena-webgl-canvas');
    if (!cv) return { ok: false, err: 'no canvas' };
    const r = cv.getBoundingClientRect();
    const hit = (arena3d.deltaHits && arena3d.deltaHits[0]) || (arena3d.lineHits && arena3d.lineHits[0]);
    if (!hit) return { ok: false, err: 'no deltaHits or lineHits' };
    const u = hit.u ?? hit.u1 ?? 0.25;
    const v = hit.v ?? hit.v1 ?? 0.72;
    const px = r.left + u * r.width;
    const py = r.top + (1 - v) * r.height;
    cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: px, clientY: py }));
    await new Promise(res => setTimeout(res, 120));
    const tip = document.getElementById('arena-graph-tip');
    const tipOn = !!tip && tip.classList.contains('on');
    const tipText = tip ? tip.textContent.trim().slice(0, 60) : '';
    cv.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
    await new Promise(res => setTimeout(res, 80));
    const tipOff = !tip || !tip.classList.contains('on');
    return { ok: tipOn && tipOff, tipOn, tipOff, tipText };
  })()`);
  reporter.check(
    'Comet line & pivot hover reveals #arena-graph-tip and clears on leave',
    hoverTest.ok,
    hoverTest.ok ? `tip="${hoverTest.tipText}"` : JSON.stringify(hoverTest),
  );

  // 7. NASDAQ Banner Drag Scrubber + Direct Tap + Hover Slow + Circus Mode
  const scrubber = await cdp.eval(`(async () => {
    const shell = document.getElementById('arena-awards-shell');
    if (!shell) return { ok: false, err: 'missing #arena-awards-shell' };
    const r = shell.getBoundingClientRect();
    const beforeOffset = arenaTicker.offset;
    const beforeMetric = arenaMetric;
    const cx = r.left + r.width * 0.6, cy = r.top + r.height * 0.5;
    shell.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: cx, clientY: cy }));
    for (let i = 1; i <= 8; i++) {
      shell.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: cx - i * 30, clientY: cy }));
      await new Promise(res => setTimeout(res, 16));
    }
    shell.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: cx - 240, clientY: cy }));
    const larpCard = shell.querySelector('.arena-award-card[data-arena-select-metric="larp_count"]');
    if (larpCard) larpCard.click();
    await new Promise(res => setTimeout(res, 60));
    const suppressed = arenaMetric === beforeMetric;
    const moved = Math.abs(arenaTicker.offset - beforeOffset);
    await new Promise(res => setTimeout(res, 380));

    // Direct tap on visible card switches metric
    const visCard = [...shell.querySelectorAll('.arena-award-card')].find(el => {
      const cr = el.getBoundingClientRect();
      return cr.left > 120 && cr.right < 1340 && el.dataset.arenaSelectMetric && el.dataset.arenaSelectMetric !== arenaMetric;
    });
    let realClickOk = false;
    if (visCard) {
      const picked = visCard.dataset.arenaSelectMetric;
      const vr = visCard.getBoundingClientRect();
      visCard.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 12, clientX: vr.left + vr.width * 0.5, clientY: vr.top + vr.height * 0.5 }));
      await new Promise(res => setTimeout(res, 30));
      visCard.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 12, clientX: vr.left + vr.width * 0.5 + 1, clientY: vr.top + vr.height * 0.5 }));
      await new Promise(res => setTimeout(res, 180));
      realClickOk = arenaMetric === picked;
    }

    // Hover slows ticker instead of halting
    shell.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false, pointerId: 13 }));
    await new Promise(res => setTimeout(res, 380));
    const hoverSpd = arenaTicker.curSpeed;
    const hoverSlowsNotStops = hoverSpd > 3 && hoverSpd < arenaTicker.autoSpeed * 0.65;
    shell.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false, pointerId: 13 }));

    // Switch to Circus mode via real card coordinates & back to grade
    const tapCardMetric = async (m, pid) => {
      const el = [...shell.querySelectorAll('.arena-award-card[data-arena-select-metric="' + m + '"]')].find(c => {
        const b = c.getBoundingClientRect();
        return b.width > 10 && b.right > 0 && b.left < window.innerWidth;
      }) || shell.querySelector('.arena-award-card[data-arena-select-metric="' + m + '"]');
      if (!el) return;
      const b = el.getBoundingClientRect();
      const x = Math.max(40, Math.min(window.innerWidth - 40, b.left + b.width * 0.5));
      const y = b.top + b.height * 0.5;
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: pid, clientX: x, clientY: y }));
      await new Promise(res => setTimeout(res, 24));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: pid, clientX: x, clientY: y }));
    };
    await tapCardMetric('larp_count', 14);
    await new Promise(res => setTimeout(res, 450));
    const circusOn = arenaMetric === 'larp_count' && !!document.getElementById('arena-hero')?.classList.contains('is-circus-mode');

    await tapCardMetric('grade', 15);
    await new Promise(res => setTimeout(res, 300));
    return { ok: moved > 120 && suppressed && realClickOk && hoverSlowsNotStops && circusOn, moved: Math.round(moved), suppressed, realClickOk, hoverSpd: +hoverSpd.toFixed(1), circusOn };
  })()`);
  reporter.check(
    'NASDAQ Banner scrubber (drag suppresses click, direct tap, hover slow, Circus mode)',
    scrubber.ok,
    JSON.stringify(scrubber),
  );

  reporter.check(
    'Zero JS exceptions during Arena 3D suite',
    cdp.jsExceptions.length === 0,
    cdp.jsExceptions.length ? cdp.jsExceptions[0] : '0 exceptions',
  );

  reporter.endTier();
}
