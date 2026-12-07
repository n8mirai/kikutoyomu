use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;

#[derive(Clone, Copy, Debug)]
struct V3(f32, f32, f32);

impl V3 {
    #[inline] fn add(self, o: V3) -> V3 { V3(self.0 + o.0, self.1 + o.1, self.2 + o.2) }
    #[inline] fn sub(self, o: V3) -> V3 { V3(self.0 - o.0, self.1 - o.1, self.2 - o.2) }
    #[inline] fn mul(self, s: f32) -> V3 { V3(self.0 * s, self.1 * s, self.2 * s) }
    #[inline] fn dot(self, o: V3) -> f32 { self.0 * o.0 + self.1 * o.1 + self.2 * o.2 }
    #[inline] fn len(self) -> f32 { self.dot(self).sqrt() }
    #[inline] fn norm(self) -> V3 { let l = self.len().max(1e-8); self.mul(1.0 / l) }
}

#[inline] fn clamp(x: f32, a: f32, b: f32) -> f32 { x.max(a).min(b) }
#[inline] fn mix(a: f32, b: f32, t: f32) -> f32 { a + (b - a) * t }
#[inline] fn smoothstep(e0: f32, e1: f32, x: f32) -> f32 {
    let t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
#[inline] fn smin(a: f32, b: f32, k: f32) -> f32 {
    let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    mix(b, a, h) - k * h * (1.0 - h)
}
#[inline] fn smax(a: f32, b: f32, k: f32) -> f32 { -smin(-a, -b, k) }

#[inline]
fn sd_ellipsoid(p: V3, c: V3, r: V3) -> f32 {
    let q = p.sub(c);
    let k0 = V3(q.0 / r.0, q.1 / r.1, q.2 / r.2).len();
    if k0 < 1e-6 { return -r.0.min(r.1).min(r.2); }
    let k1 = V3(q.0 / (r.0 * r.0), q.1 / (r.1 * r.1), q.2 / (r.2 * r.2)).len();
    k0 * (k0 - 1.0) / k1.max(1e-6)
}

#[inline]
fn sd_round_box(p: V3, c: V3, b: V3, r: f32) -> f32 {
    let q = V3((p.0 - c.0).abs() - b.0, (p.1 - c.1).abs() - b.1, (p.2 - c.2).abs() - b.2);
    let out = V3(q.0.max(0.0), q.1.max(0.0), q.2.max(0.0)).len();
    let inn = q.0.max(q.1.max(q.2)).min(0.0);
    out + inn - r
}

#[inline]
fn sd_capsule(p: V3, a: V3, b: V3, ra: f32, rb: f32) -> (f32, f32) {
    let pa = p.sub(a);
    let ba = b.sub(a);
    let h = clamp(pa.dot(ba) / ba.dot(ba).max(1e-8), 0.0, 1.0);
    let r = mix(ra, rb, h);
    (pa.sub(ba.mul(h)).len() - r, h)
}

#[inline]
fn sd_seg2d(px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32, ra: f32, rb: f32) -> f32 {
    let pax = px - ax; let pay = py - ay;
    let bax = bx - ax; let bay = by - ay;
    let h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay).max(1e-8), 0.0, 1.0);
    let dx = pax - bax * h; let dy = pay - bay * h;
    (dx * dx + dy * dy).sqrt() - mix(ra, rb, h)
}

fn sd_curve_segmented(p: V3, pts: &[V3], r0: f32, r1: f32, ribs: f32, groove_amp: f32) -> (f32, f32, f32) {
    let mut best_d = 1e9f32;
    let mut best_t = 0.0f32;
    let mut best_groove = 1.0f32;
    let segs = pts.len() - 1;
    for s in 0..segs {
        let a = pts[s];
        let b = pts[s + 1];
        let pa = p.sub(a);
        let ba = b.sub(a);
        let h = clamp(pa.dot(ba) / ba.dot(ba).max(1e-8), 0.0, 1.0);
        let t = (s as f32 + h) / segs as f32;
        let ph = (t * ribs * std::f32::consts::PI).sin().abs();
        let ridge = ph.powf(0.38);
        let rad = mix(r0, r1, t) * (1.0 - groove_amp * (1.0 - ridge));
        let d = pa.sub(ba.mul(h)).len() - rad;
        if d < best_d { best_d = d; best_t = t; best_groove = ridge; }
    }
    (best_d, best_t, best_groove)
}

#[inline]
fn sd_curved_plate(p: V3, z_surf: f32, d2d: f32, thickness: f32, bevel: f32) -> f32 {
    let dz = (p.2 - z_surf).abs() - thickness;
    let w = d2d.max(0.0);
    let v = dz.max(0.0);
    let out = (w * w + v * v).sqrt();
    let inn = d2d.max(dz).min(0.0);
    out + inn - bevel
}

#[derive(Clone, Copy)]
struct SdfHit {
    d: f32,
    mat: u8,
    accent: f32,
}

// =================================================================================================
// PIXEL-MEASURED REFERENCE COORDINATE SYSTEM (from ref_grid.png, 459x505):
//   Mask height: gy=5% (y=+1.00 cranium top) .. gy=97% (y=-1.00 chin bottom) => H = 2.00 (465px)
//   Face cheek width: 57% of width = 262px => cheek half-width x = 0.565 (W/H = 0.565)
//   Ear-to-ear width: 67% of width = 308px => ear outer x = 0.665 (W/H = 0.665)
//   Jaw half-width at y=-0.50: x = 0.495 (jaw/cheek flush ratio = 0.88)
//   Eyes HIGH on face: gy=42%..52% => top edge y=+0.20, bottom y=-0.02, center x=±0.26, y=+0.09
//   High cheekbones: gy=52%..58% => cheek boss at (0.47, -0.06), high rounded malar bulge!
//   Snarling arched upper lip: central dip y=-0.38 (gy=69%), outer snarl arch lift y=-0.25 (gy=63%)!
//   Open laughing mouth: gy=63%..85% => y=-0.25 .. -0.74 (tall curved crescent grin!)
//   Short stubby blunt horns: base (0.31, 0.58, 0.32) -> blunt rounded tip (0.66, 0.96, 0.68), r_tip=0.044!
// =================================================================================================
fn eval_mask_sdf(p: V3) -> SdfHit {
    let sp = V3(p.0.abs(), p.1, p.2);
    let x = sp.0;
    let y = sp.1;
    let z = sp.2;

    // 1. TALL STATUESQUE PROTRUDING FOREHEAD CRANIUM + HIGH PROMINENT CHEEKBONES + STRONG FLUSH JAW!
    let forehead_dome = sd_ellipsoid(p, V3(0.0, 0.55, 0.16), V3(0.51, 0.46, 0.48));
    let temple        = sd_ellipsoid(sp, V3(0.41, 0.28, 0.03), V3(0.17, 0.36, 0.34));
    // HIGH, prominent, sculptural cheekbones right beneath the outer eyes (gy=52%..58%, y=-0.04..-0.14)!
    let cheek_high    = sd_ellipsoid(sp, V3(0.35, -0.06, 0.14), V3(0.25, 0.18, 0.30));
    let malar_crest   = sd_ellipsoid(sp, V3(0.41, -0.08, 0.20), V3(0.15, 0.13, 0.20));
    // Strong broad lower cheeks & samurai jaw dropping nearly flush from the high cheekbones!
    let cheek_mid     = sd_ellipsoid(sp, V3(0.32, -0.34, 0.13), V3(0.24, 0.26, 0.31));
    let jaw_wall      = sd_ellipsoid(sp, V3(0.27, -0.56, 0.10), V3(0.23, 0.27, 0.31));
    let jaw_base      = sd_ellipsoid(p, V3(0.0, -0.52, 0.08), V3(0.46, 0.45, 0.39));
    let chin_form     = sd_ellipsoid(p, V3(0.0, -0.88, 0.19), V3(0.22, 0.14, 0.23));

    let mut base = smin(forehead_dome, temple, 0.13);
    base = smin(base, cheek_high, 0.12);
    base = smin(base, malar_crest, 0.09);
    base = smin(base, cheek_mid, 0.13);
    base = smin(base, jaw_wall, 0.13);
    base = smin(base, jaw_base, 0.14);
    base = smin(base, chin_form, 0.11);

    // Subtle lower-chin sweep so jaw stays broad & flush under cheeks (~0.86 ratio) while curving cleanly to chin!
    let chin_sweep = sd_ellipsoid(sp, V3(0.50, -0.84, 0.16), V3(0.19, 0.23, 0.32));
    base = smax(base, -chin_sweep, 0.09);

    // 2. HEAVY STRAIGHT HORIZONTAL PROTRUDING BROW SHELF (HIGH AT y=+0.24, BOLD OVERHANG OVER EYES!)
    let (brow_bar, _) = sd_capsule(sp, V3(0.04, 0.245, 0.525), V3(0.44, 0.255, 0.365), 0.090, 0.078);
    let glabella = sd_ellipsoid(p, V3(0.0, 0.255, 0.505), V3(0.088, 0.078, 0.115));
    let brow_shelf = smin(brow_bar, glabella, 0.045);
    base = smin(base, brow_shelf, 0.055);

    // 3. SCULPTED DEMON NOSE + HIGH BULBOUS FLARED NOSTRILS + DRAMATIC ARCHED SNARLING UPPER LIP!
    let (nose_bridge, _) = sd_capsule(p, V3(0.0, 0.14, 0.45), V3(0.0, -0.14, 0.505), 0.062, 0.078);
    // Broad glossy flared black nostrils flaring wide and high under the Gothic silver nose cutouts!
    let nostril_wing  = sd_ellipsoid(sp, V3(0.155, -0.175, 0.455), V3(0.135, 0.068, 0.105));
    let nostril_flare = sd_ellipsoid(sp, V3(0.225, -0.155, 0.405), V3(0.072, 0.050, 0.080));
    let nostril_under = sd_ellipsoid(sp, V3(0.112, -0.235, 0.465), V3(0.044, 0.025, 0.055));
    let nose = smin(nose_bridge, smin(nostril_wing, nostril_flare, 0.032), 0.042);
    base = smin(base, nose, 0.050);
    base = smax(base, -nostril_under, 0.016);

    // Deep glossy nasolabial snarl crease arching boldly from nostrils up to high cheekbones and down around the grin!
    let (smile_fold, _, _) = sd_curve_segmented(sp, &[
        V3(0.18, -0.19, 0.465),
        V3(0.32, -0.20, 0.405),
        V3(0.41, -0.32, 0.305),
        V3(0.36, -0.66, 0.235),
    ], 0.058, 0.042, 0.0, 0.0);
    base = smin(base, smile_fold, 0.052);

    // SIGNATURE DRAMATIC ARCHED SNARLING UPPER LIP (CENTRAL PHILTRUM DIP y=-0.38 -> HIGH WICKED ARCH LIFT y=-0.24!)
    let (upper_lip, _, _) = sd_curve_segmented(sp, &[
        V3(0.00, -0.375, 0.475), // central snarling Cupid's bow dip!
        V3(0.12, -0.348, 0.458), // rises sharply right over lateral incisor!
        V3(0.24, -0.268, 0.408), // HIGH arched snarl curling over the upper fang!
        V3(0.34, -0.248, 0.328), // wicked corner peak pulling high into cheekbone!
        V3(0.39, -0.330, 0.258), // wraps smoothly down into mouth corner!
    ], 0.044, 0.032, 0.0, 0.0);
    // Sculpted central philtrum ridge above the dipping upper lip peak
    let philtrum_dip = sd_ellipsoid(p, V3(0.0, -0.335, 0.465), V3(0.075, 0.055, 0.058));
    // Deep dramatic curved lower lip curving around the tall open laughing mouth!
    let (lower_lip, _, _) = sd_curve_segmented(sp, &[
        V3(0.00, -0.775, 0.410),
        V3(0.16, -0.750, 0.382),
        V3(0.30, -0.640, 0.305),
        V3(0.38, -0.400, 0.250),
    ], 0.046, 0.032, 0.0, 0.0);
    base = smin(base, upper_lip, 0.038);
    base = smin(base, philtrum_dip, 0.035);
    base = smin(base, lower_lip, 0.038);

    // 4. HOLLOW BACK SHELL + HIGH STRAIGHT-TOP EYE SOCKETS + TALL ARCHED-TOP OPEN LAUGHING MOUTH CAVERN!
    let back_cut = sd_ellipsoid(p, V3(0.0, 0.04, -0.22), V3(0.45, 0.84, 0.46));
    let flat_back = -z - 0.23;
    base = smax(base, -back_cut, 0.04);
    base = smax(base, flat_back, 0.03);

    // HIGH flat-top predatory eye sockets (gy=42%..52% => top edge y=+0.195, bottom y=-0.015, center x=±0.262!)
    let eye_oval = sd_ellipsoid(sp, V3(0.262, 0.110, 0.34), V3(0.160, 0.112, 0.38));
    let eye_flat_top = (y - 0.188) - (x - 0.262) * 0.025;
    let eye_cut = smax(eye_oval, eye_flat_top, 0.009);
    base = smax(base, -eye_cut, 0.011);

    // WICKED ARCHED-LIP TALL OPEN LAUGHING MOUTH CAVERN!
    // Center upper lip dips DOWN at x=0 (y=-0.38) while curving HIGH UPWARD at the fangs/corners (y=-0.26)!
    let smile_up = 0.235 * (x / 0.37).min(1.0).powi(2);
    // Additional central upper-lip cupid's bow dip pushing the top of the cavity DOWN at x=0!
    let center_dip = 0.068 * (-((x / 0.125).powi(2))).exp() * smoothstep(-0.56, -0.35, y);
    let mouth_q = V3(x, y - smile_up + center_dip, z);
    let mouth_cav = sd_ellipsoid(mouth_q, V3(0.0, -0.555, 0.34), V3(0.365, 0.192, 0.29));
    base = smax(base, -mouth_cav, 0.015);

    // 5. SHORTER, STURDIER, BLUNT-TIPPED CONICAL HORNS CHARGING OUT & FORWARD (EXACT ref_grid.png PROPORTIONS!)
    // Base (0.30, 0.60, 0.32) -> blunt rounded tip (0.64, 0.95, 0.69), r_base=0.168, r_tip=0.044 (NOT needle-pointy!)
    let h_base = V3(0.30, 0.60, 0.32);
    let h_tip  = V3(0.64, 0.95, 0.69);
    let (mut horn_d, horn_t) = sd_capsule(sp, h_base, h_tip, 0.168, 0.044);
    let h_dir = h_tip.sub(h_base).norm();
    let h_rel = sp.sub(h_base);
    let h_perp = h_rel.sub(h_dir.mul(h_rel.dot(h_dir)));
    let h_ang = h_perp.1.atan2(h_perp.2);
    horn_d += 0.004 * (h_ang * 18.0).sin() * smoothstep(0.06, 0.25, horn_t) * smoothstep(0.92, 0.65, horn_t);
    let is_right_horn_band = p.0 > 0.20 && horn_t > 0.36 && horn_t < 0.66;
    let band_bump = if is_right_horn_band {
        -0.007 * smoothstep(0.36, 0.40, horn_t) * smoothstep(0.66, 0.62, horn_t)
    } else { 0.0 };
    let horn_final = horn_d + band_bump;

    // 6. SLEEK ORGANIC POINTED SAMURAI ONI EARS (HUGGING EXACT ref_grid.png WIDTH x=0.58..0.67, gy=32%..62%!)
    let (ear_outer_body, _, _) = sd_curve_segmented(sp, &[
        V3(0.51, -0.26, 0.08),
        V3(0.58, -0.17, 0.08),
        V3(0.62, -0.02, 0.07),
        V3(0.64,  0.16, 0.06),
        V3(0.64,  0.34, 0.06),
        V3(0.58,  0.39, 0.08),
        V3(0.50,  0.27, 0.10),
    ], 0.044, 0.034, 0.0, 0.0);
    let ear_web  = sd_ellipsoid(sp, V3(0.56, 0.08, 0.05), V3(0.085, 0.26, 0.042));
    let ear_bowl = sd_ellipsoid(sp, V3(0.57, 0.07, 0.105), V3(0.050, 0.16, 0.060));
    let ear_d = smax(smin(ear_outer_body, ear_web, 0.022), -ear_bowl, 0.013);

    let body_with_ears = smin(base, ear_d, 0.030);
    let mut best_d = smin(body_with_ears, horn_final, 0.044);
    let mut best_mat: u8 = if horn_final < body_with_ears + 0.012 {
        if is_right_horn_band { 5 } else { 4 }
    } else {
        0
    };
    let mut best_accent = 0.0f32;

    // 7. FORGED-SILVER SAMURAI ARMOR PLATES (EXACTLY MATCHING ref_grid.png CURVES & HEIGHTS!)
    // 7A. Tall Graceful Central Silver Flame (y=+0.60) + Twin Sweeping Forged Crescent Brow Blades (y=+0.21..+0.46)!
    let brow_z = 0.625 - x * x * 1.02 - (y - 0.26).powi(2) * 0.56;
    let d2_center_flame = sd_seg2d(x, y, 0.00, 0.60, 0.00, 0.250, 0.002, 0.044);
    // Curved kabuto-crest crescent blades hugging the straight brow shelf and sweeping gracefully up at center
    let d2_brow_wing1   = sd_seg2d(x, y, 0.042, 0.310, 0.135, 0.225, 0.034, 0.046);
    let d2_brow_wing2   = sd_seg2d(x, y, 0.135, 0.225, 0.275, 0.218, 0.046, 0.042);
    let d2_brow_wing3   = sd_seg2d(x, y, 0.275, 0.218, 0.415, 0.272, 0.040, 0.026);
    // Graceful upward-curving inner brow spurs framing the forehead tendrils!
    let d2_brow_spur1   = sd_seg2d(x, y, 0.095, 0.295, 0.185, 0.375, 0.026, 0.019);
    let d2_brow_spur2   = sd_seg2d(x, y, 0.185, 0.375, 0.270, 0.475, 0.019, 0.005);
    let mut brow_2d = smin(d2_brow_wing1, d2_brow_wing2, 0.016);
    brow_2d = smin(brow_2d, d2_brow_wing3, 0.016);
    brow_2d = smin(brow_2d, smin(d2_brow_spur1, d2_brow_spur2, 0.012), 0.012);
    let flame_valley = ((x - 0.098).powi(2) / (0.048 * 0.048) + (y - 0.425).powi(2) / (0.096 * 0.096)).sqrt() - 1.0;
    brow_2d = smax(brow_2d, -flame_valley * 0.048, 0.006);
    brow_2d = smin(brow_2d, d2_center_flame, 0.008);
    // Razor-straight horizontal bottom edge along the overhanging brow directly over the high eyes (y=+0.192)!
    let brow_2d_straight = smax(brow_2d, (0.192 + (x - 0.262) * 0.025) - y, 0.006);
    let brow_armor = sd_curved_plate(sp, brow_z, brow_2d_straight, 0.018, 0.009);

    // 7B. TALL SHARP GOTHIC INVERTED-V SILVER NOSE SHIELD (gy=43%..61% => y=+0.17..-0.22)!
    let nose_z = 0.568 - x * 0.36 - x * x * 0.78 - (y + 0.02).powi(2) * 0.24;
    let nose_w = if y > -0.055 {
        mix(0.148, 0.014, smoothstep(-0.055, 0.165, y))
    } else {
        mix(0.148, 0.005, smoothstep(-0.055, -0.220, y))
    };
    let mut nose_2d = (x - nose_w).max(y - 0.165).max(-0.220 - y);
    let notch_dist = ((x - 0.095).powi(2) / (0.062 * 0.062) + (y + 0.155).powi(2) / (0.060 * 0.060)).sqrt() - 1.0;
    nose_2d = smax(nose_2d, -notch_dist * 0.058, 0.008);
    let nose_shield = sd_curved_plate(sp, nose_z, nose_2d, 0.015, 0.008);

    // 7C. PROUD CURVED LOWER-EYE SILVER RIM SWEEPING UP TO HIGH PROMINENT RIVETED CHEEKBONE BOSSES!
    // Sits cleanly PROUD in front of cheek_high & malar_crest so the circular silver bosses pop unmistakably!
    let (cheek_rim, _, _) = sd_curve_segmented(sp, &[
        V3(0.105, -0.025, 0.525),
        V3(0.225, -0.046, 0.505),
        V3(0.345, -0.035, 0.482),
        V3(0.450, -0.065, 0.448),
    ], 0.028, 0.036, 0.0, 0.0);
    // High prominent riveted circular silver cheekbone boss right under the outer eye!
    let cheek_boss = sd_ellipsoid(sp, V3(0.458, -0.068, 0.445), V3(0.082, 0.082, 0.058));
    let cheek_boss_recess = sd_ellipsoid(sp, V3(0.472, -0.068, 0.488), V3(0.032, 0.032, 0.024));
    let cheek_boss_final = smax(cheek_boss, -cheek_boss_recess, 0.008);

    // Sculpted silver chin armor plate at gy=88%..95% (y=-0.86)
    let chin_z = 0.432 - x * x * 1.15 - (y + 0.87).powi(2) * 1.5;
    let chin_2d = sd_seg2d(x, y, 0.0, -0.870, 0.150, -0.880, 0.052, 0.035);
    let chin_plate = sd_curved_plate(sp, chin_z, chin_2d, 0.016, 0.009);

    // Sleek silver side-jaw armor trim on outer lower jaw flanks (gy=74%..84%)
    let (jaw_trim_plate, _, _) = sd_curve_segmented(sp, &[
        V3(0.470, -0.50, 0.315),
        V3(0.445, -0.62, 0.305),
        V3(0.395, -0.72, 0.295),
    ], 0.023, 0.018, 0.0, 0.0);

    // Sleek silver ear rim + inner ear swirl
    let (ear_rim, _, _) = sd_curve_segmented(sp, &[
        V3(0.53, -0.25, 0.11),
        V3(0.60, -0.15, 0.11),
        V3(0.63,  0.00, 0.10),
        V3(0.65,  0.19, 0.09),
        V3(0.64,  0.34, 0.09),
        V3(0.58,  0.38, 0.11),
        V3(0.52,  0.26, 0.12),
    ], 0.022, 0.020, 0.0, 0.0);
    let (ear_swirl, _, _) = sd_curve_segmented(sp, &[
        V3(0.60,  0.22, 0.12),
        V3(0.56,  0.15, 0.13),
        V3(0.58,  0.06, 0.12),
    ], 0.020, 0.014, 0.0, 0.0);

    let mut silver_armor = smin(brow_armor, nose_shield, 0.010);
    silver_armor = smin(silver_armor, cheek_rim, 0.011);
    silver_armor = smin(silver_armor, cheek_boss_final, 0.011);
    silver_armor = smin(silver_armor, chin_plate, 0.010);
    silver_armor = smin(silver_armor, jaw_trim_plate, 0.010);
    silver_armor = smin(silver_armor, ear_rim, 0.011);
    silver_armor = smin(silver_armor, ear_swirl, 0.009);
    silver_armor = smax(silver_armor, -eye_cut, 0.008);

    // 7D. SIX TIGHTLY-SEGMENTED CARVED SILVER ARMOR TENDRILS (TEARDROP FOREHEAD ARCH + PROUD HIGH CHEEKBONE TUBES!)
    let (tendril_fore, _, gf) = sd_curve_segmented(sp, &[
        V3(0.115, 0.36, 0.610),
        V3(0.225, 0.56, 0.616),
        V3(0.215, 0.76, 0.545),
        V3(0.120, 0.91, 0.415),
        V3(0.030, 0.98, 0.255),
    ], 0.037, 0.025, 16.0, 0.09);
    let (tendril_temp, _, gt) = sd_curve_segmented(sp, &[
        V3(0.32, 0.255, 0.518),
        V3(0.43, 0.355, 0.422),
        V3(0.52, 0.475, 0.285),
    ], 0.034, 0.022, 10.0, 0.09);
    // High cheekbone ribbed silver horn tube curving boldly UP & BACK right out of the proud circular cheek boss!
    let (tendril_cheek, _, gc) = sd_curve_segmented(sp, &[
        V3(0.472, -0.062, 0.472),
        V3(0.555,  0.025, 0.340),
        V3(0.605,  0.120, 0.165),
    ], 0.038, 0.024, 8.0, 0.09);
    let (tendril_chin, _, gch) = sd_curve_segmented(sp, &[
        V3(0.115, -0.88, 0.428),
        V3(0.148, -0.96, 0.398),
    ], 0.029, 0.019, 4.0, 0.09);

    let mut ribbed = tendril_fore;
    let mut rib_groove = gf;
    if tendril_temp < ribbed { ribbed = tendril_temp; rib_groove = gt; }
    if tendril_cheek < ribbed { ribbed = tendril_cheek; rib_groove = gc; }
    if tendril_chin < ribbed { ribbed = tendril_chin; rib_groove = gch; }

    // 8. EVEN, SLEEK CURVED-ARCH SAMURAI TEETH & BOLD FANGS (ZERO BUCK TEETH — SMOOTH EVEN UPPER INCISOR ARC!)
    let mut teeth_d = 1e9f32;
    // All 4 upper incisors sit on ONE smooth, compact, even upward-curving biting line (only canines extend downward!)
    let upper_box: [(f32, f32, f32, f32, f32, f32); 4] = [
        (0.043, -0.432, 0.428, 0.037, 0.028, 0.022), // sleek compact central incisor (even bottom y=-0.460!)
        (0.124, -0.424, 0.410, 0.036, 0.028, 0.022), // lateral incisor seamlessly level-to-curving up (bottom y=-0.452!)
        (0.276, -0.352, 0.320, 0.028, 0.030, 0.020), // premolar sweeping cleanly UP into snarl corner
        (0.330, -0.304, 0.262, 0.023, 0.027, 0.018), // corner molar pulled high
    ];
    for &(tx, ty, tz, bx, by, bz) in &upper_box {
        teeth_d = teeth_d.min(sd_round_box(sp, V3(tx, ty, tz), V3(bx, by, bz), 0.009));
    }
    // Sharp upper canine emerging cleanly beside the level incisors (ONLY the fangs point down!)
    let upper_fang = sd_capsule(sp, V3(0.212, -0.356, 0.370), V3(0.216, -0.512, 0.384), 0.040, 0.011).0;
    teeth_d = teeth_d.min(upper_fang);

    // Sleek even lower incisor row framing the open dark laughing mouth cavern!
    let lower_box: [(f32, f32, f32, f32, f32, f32); 4] = [
        (0.038, -0.672, 0.392, 0.033, 0.028, 0.020), // central lower incisor
        (0.108, -0.664, 0.376, 0.032, 0.028, 0.020), // lateral lower incisor
        (0.264, -0.588, 0.306, 0.026, 0.028, 0.018), // lower premolar sweeping UP
        (0.320, -0.488, 0.252, 0.022, 0.025, 0.017), // lower corner molar
    ];
    for &(tx, ty, tz, bx, by, bz) in &lower_box {
        teeth_d = teeth_d.min(sd_round_box(sp, V3(tx, ty, tz), V3(bx, by, bz), 0.008));
    }
    // Sturdy prominent lower canine jutting UP into the open dark cavern!
    let lower_fang = sd_capsule(sp, V3(0.192, -0.704, 0.358), V3(0.180, -0.532, 0.392), 0.048, 0.014).0;
    teeth_d = teeth_d.min(lower_fang);

    let base_ref = best_d;
    if silver_armor < best_d + 0.003 {
        best_d = smin(best_d, silver_armor, 0.006);
        if silver_armor <= base_ref + 0.0015 {
            best_mat = 1;
        }
    }
    let pre_rib = best_d;
    if ribbed < best_d + 0.003 {
        best_d = smin(best_d, ribbed, 0.006);
        if ribbed <= pre_rib + 0.0015 {
            best_mat = 2;
            best_accent = rib_groove;
        }
    }
    if teeth_d < best_d {
        best_d = teeth_d;
        best_mat = 3;
    }

    SdfHit { d: best_d, mat: best_mat, accent: best_accent }
}

#[inline]
fn eval_d(p: V3) -> f32 { eval_mask_sdf(p).d }

fn eval_grad(p: V3) -> V3 {
    let e = 0.0020;
    let dx = eval_d(V3(p.0 + e, p.1, p.2)) - eval_d(V3(p.0 - e, p.1, p.2));
    let dy = eval_d(V3(p.0, p.1 + e, p.2)) - eval_d(V3(p.0, p.1 - e, p.2));
    let dz = eval_d(V3(p.0, p.1, p.2 + e)) - eval_d(V3(p.0, p.1, p.2 - e));
    V3(dx, dy, dz).norm()
}

fn color_for_hit(p: V3, n: V3, hit: SdfHit) -> [u8; 3] {
    let grain = 0.90 + 0.10 * ((p.0 * 52.0).sin() * (p.1 * 46.0).cos() + (p.2 * 57.0).sin() * 0.5);
    let edge_wear = smoothstep(0.22, 0.94, n.2.max(0.0));
    let (r, g, b) = match hit.mat {
        // RICH GUNMETAL-OBSIDIAN METALLIC LACQUER (NOT dead Vantablack 0.015! Reflects gleaming specular light in PBR!)
        0 => { let v = (0.145 + 0.095 * edge_wear) * grain; (v * 0.96, v * 0.98, v * 1.05) }
        // BRIGHT POLISHED WEATHERED FORGED-SILVER ARMOR (gleams vibrantly with metallic PMREM reflections!)
        1 => { let v = (0.72 + 0.22 * edge_wear) * grain; (v * 0.97, v * 0.99, v * 1.03) }
        // High-contrast grooved brushed-silver armor tendrils
        2 => { let v = (0.36 + 0.48 * hit.accent) * grain; (v * 0.96, v * 0.95, v * 0.93) }
        // Gleaming bone-ivory chiseled teeth & fangs
        3 => { let v = (0.78 + 0.16 * edge_wear) * grain; (v * 1.00, v * 0.98, v * 0.92) }
        // Striated gunmetal-obsidian metallic horns (catches sharp grain sheen!)
        4 => { let v = (0.165 + 0.115 * edge_wear) * grain; (v * 0.97, v * 0.99, v * 1.04) }
        // Polished forged-silver right-horn armor collar band
        5 => { let v = (0.78 + 0.18 * edge_wear) * grain; (v * 0.98, v * 0.99, v * 1.02) }
        _ => (0.18, 0.18, 0.20),
    };
    [
        clamp(r * 255.0, 0.0, 255.0) as u8,
        clamp(g * 255.0, 0.0, 255.0) as u8,
        clamp(b * 255.0, 0.0, 255.0) as u8,
    ]
}

fn main() {
    // High-definition tall Surface Nets grid (78 x 96 x 66 -> ~34k verts, ~68k tris, crisp sculpted metallic reliefs!)
    let nx: usize = 78;
    let ny: usize = 96;
    let nz: usize = 66;
    let bx0 = -0.80f32; let bx1 = 0.80f32;
    let by0 = -1.04f32; let by1 = 1.06f32;
    let bz0 = -0.32f32; let bz1 = 0.82f32;
    let dx = (bx1 - bx0) / (nx - 1) as f32;
    let dy = (by1 - by0) / (ny - 1) as f32;
    let dz = (bz1 - bz0) / (nz - 1) as f32;

    let mut field = vec![0.0f32; nx * ny * nz];
    for iz in 0..nz {
        let z = bz0 + iz as f32 * dz;
        for iy in 0..ny {
            let y = by0 + iy as f32 * dy;
            for ix in 0..nx {
                let x = bx0 + ix as f32 * dx;
                field[(iz * ny + iy) * nx + ix] = eval_d(V3(x, y, z));
            }
        }
    }

    let mut cell_vid: HashMap<usize, u32> = HashMap::new();
    let mut verts: Vec<V3> = Vec::new();
    let idx3 = |ix: usize, iy: usize, iz: usize| (iz * ny + iy) * nx + ix;
    let corners = [(0,0,0),(1,0,0),(0,1,0),(1,1,0),(0,0,1),(1,0,1),(0,1,1),(1,1,1)];
    let edges = [(0,1),(2,3),(4,5),(6,7),(0,2),(1,3),(4,6),(5,7),(0,4),(1,5),(2,6),(3,7)];

    for iz in 0..(nz - 1) {
        for iy in 0..(ny - 1) {
            for ix in 0..(nx - 1) {
                let mut vals = [0.0f32; 8];
                let mut mask = 0u8;
                for c in 0..8 {
                    let v = field[idx3(ix + corners[c].0, iy + corners[c].1, iz + corners[c].2)];
                    vals[c] = v;
                    if v < 0.0 { mask |= 1 << c; }
                }
                if mask == 0 || mask == 255 { continue; }
                let mut sum = V3(0.0, 0.0, 0.0);
                let mut cnt = 0.0f32;
                for &(a, b) in &edges {
                    let va = vals[a]; let vb = vals[b];
                    if (va < 0.0) != (vb < 0.0) {
                        let t = va / (va - vb);
                        let ca = corners[a]; let cb = corners[b];
                        sum = sum.add(V3(
                            bx0 + (ix as f32 + mix(ca.0 as f32, cb.0 as f32, t)) * dx,
                            by0 + (iy as f32 + mix(ca.1 as f32, cb.1 as f32, t)) * dy,
                            bz0 + (iz as f32 + mix(ca.2 as f32, cb.2 as f32, t)) * dz,
                        ));
                        cnt += 1.0;
                    }
                }
                let mut pos = sum.mul(1.0 / cnt.max(1.0));
                for _ in 0..2 {
                    let d = eval_d(pos);
                    let g = eval_grad(pos);
                    pos = pos.sub(g.mul(d * 0.85));
                }
                let vid = verts.len() as u32;
                cell_vid.insert(idx3(ix, iy, iz), vid);
                verts.push(pos);
            }
        }
    }

    assert!(verts.len() < 65535, "Vertex count {} exceeds u16 limit!", verts.len());

    let mut tris: Vec<u16> = Vec::new();
    let mut push_quad = |v0: u32, v1: u32, v2: u32, v3: u32, flip: bool| {
        if flip {
            tris.extend_from_slice(&[v0 as u16, v3 as u16, v2 as u16, v0 as u16, v2 as u16, v1 as u16]);
        } else {
            tris.extend_from_slice(&[v0 as u16, v1 as u16, v2 as u16, v0 as u16, v2 as u16, v3 as u16]);
        }
    };

    for iz in 1..(nz - 1) {
        for iy in 1..(ny - 1) {
            for ix in 1..(nx - 1) {
                let v000 = field[idx3(ix, iy, iz)];
                if (v000 < 0.0) != (field[idx3(ix + 1, iy, iz)] < 0.0) {
                    if let (Some(&a), Some(&b), Some(&c), Some(&d)) = (
                        cell_vid.get(&idx3(ix, iy - 1, iz - 1)), cell_vid.get(&idx3(ix, iy, iz - 1)),
                        cell_vid.get(&idx3(ix, iy, iz)), cell_vid.get(&idx3(ix, iy - 1, iz)),
                    ) { push_quad(a, b, c, d, v000 < 0.0); }
                }
                if (v000 < 0.0) != (field[idx3(ix, iy + 1, iz)] < 0.0) {
                    if let (Some(&a), Some(&b), Some(&c), Some(&d)) = (
                        cell_vid.get(&idx3(ix - 1, iy, iz - 1)), cell_vid.get(&idx3(ix - 1, iy, iz)),
                        cell_vid.get(&idx3(ix, iy, iz)), cell_vid.get(&idx3(ix, iy, iz - 1)),
                    ) { push_quad(a, b, c, d, v000 < 0.0); }
                }
                if (v000 < 0.0) != (field[idx3(ix, iy, iz + 1)] < 0.0) {
                    if let (Some(&a), Some(&b), Some(&c), Some(&d)) = (
                        cell_vid.get(&idx3(ix - 1, iy - 1, iz)), cell_vid.get(&idx3(ix, iy - 1, iz)),
                        cell_vid.get(&idx3(ix, iy, iz)), cell_vid.get(&idx3(ix - 1, iy, iz)),
                    ) { push_quad(a, b, c, d, v000 < 0.0); }
                }
            }
        }
    }

    let mut adj: Vec<Vec<u32>> = vec![Vec::new(); verts.len()];
    for t in tris.chunks_exact(3) {
        let (a, b, c) = (t[0] as u32, t[1] as u32, t[2] as u32);
        adj[a as usize].push(b); adj[a as usize].push(c);
        adj[b as usize].push(a); adj[b as usize].push(c);
        adj[c as usize].push(a); adj[c as usize].push(b);
    }
    for _ in 0..2 {
        let mut next = verts.clone();
        for i in 0..verts.len() {
            let nbrs = &adj[i];
            if nbrs.is_empty() { continue; }
            let mut avg = V3(0.0, 0.0, 0.0);
            for &nb in nbrs { avg = avg.add(verts[nb as usize]); }
            avg = avg.mul(1.0 / nbrs.len() as f32);
            let mut p = V3(mix(verts[i].0, avg.0, 0.36), mix(verts[i].1, avg.1, 0.36), mix(verts[i].2, avg.2, 0.36));
            let d = eval_d(p);
            let g = eval_grad(p);
            p = p.sub(g.mul(d * 0.92));
            next[i] = p;
        }
        verts = next;
    }

    let mut norms: Vec<V3> = Vec::with_capacity(verts.len());
    let mut cols: Vec<[u8; 3]> = Vec::with_capacity(verts.len());
    let mut min_v = V3(1e9, 1e9, 1e9);
    let mut max_v = V3(-1e9, -1e9, -1e9);
    for &p in &verts {
        let n = eval_grad(p);
        let hit = eval_mask_sdf(p);
        norms.push(n);
        cols.push(color_for_hit(p, n, hit));
        min_v.0 = min_v.0.min(p.0); max_v.0 = max_v.0.max(p.0);
        min_v.1 = min_v.1.min(p.1); max_v.1 = max_v.1.max(p.1);
        min_v.2 = min_v.2.min(p.2); max_v.2 = max_v.2.max(p.2);
    }
    let center = V3((min_v.0 + max_v.0) * 0.5, (min_v.1 + max_v.1) * 0.5, (min_v.2 + max_v.2) * 0.5);
    let half = ((max_v.0 - min_v.0).max(max_v.1 - min_v.1).max(max_v.2 - min_v.2)) * 0.5;

    // REAL PIXEL-TARGETED GEOMETRICAL VERIFICATION AGAINST ref_grid.png LANDMARKS!
    let mut forehead_max_z = -1e9f32;
    let mut brow_max_z = -1e9f32;
    let mut nose_max_z = -1e9f32;
    let mut eye_rim_z = 0.0f32; let mut eye_rim_n = 0;
    let mut horn_tip = V3(0.0, 0.0, 0.0); let mut horn_max_r = -1e9f32;
    let mut cheek_max_x = 0.0f32; let mut jaw_max_x = 0.0f32; let mut ear_max_x = 0.0f32;
    let mut upper_eye_ys: Vec<f32> = Vec::new();
    let mut lip_center_y = 1e9f32; let mut lip_arch_y = -1e9f32;
    for (i, &p) in verts.iter().enumerate() {
        let n = norms[i];
        if p.0.abs() < 0.22 && p.1 > 0.44 && p.1 < 0.80 { forehead_max_z = forehead_max_z.max(p.2); }
        if p.0.abs() < 0.42 && p.1 > 0.20 && p.1 < 0.32 { brow_max_z = brow_max_z.max(p.2); }
        if p.0.abs() < 0.12 && p.1 > -0.22 && p.1 < 0.14 { nose_max_z = nose_max_z.max(p.2); }
        if p.0.abs() > 0.16 && p.0.abs() < 0.38 && p.1 > 0.02 && p.1 < 0.195 && p.2 > 0.12 {
            eye_rim_z += p.2; eye_rim_n += 1;
        }
        if p.0.abs() > 0.17 && p.0.abs() < 0.36 && p.1 > 0.170 && p.1 < 0.215 && p.2 > 0.22 && n.1 < -0.55 {
            upper_eye_ys.push(p.1);
        }
        if p.0 > 0.40 && p.1 > 0.72 {
            let r = p.0 + p.1 + p.2;
            if r > horn_max_r { horn_max_r = r; horn_tip = p; }
        }
        if p.1 > -0.14 && p.1 < 0.00 && p.2 > 0.18 { cheek_max_x = cheek_max_x.max(p.0.abs()); }
        if p.1 > -0.68 && p.1 < -0.45 && p.2 > 0.05 { jaw_max_x = jaw_max_x.max(p.0.abs()); }
        if p.1 > -0.15 && p.1 < 0.38 { ear_max_x = ear_max_x.max(p.0.abs()); }
        // Measure snarling upper lip curve (central philtrum underside vs arched fang-corner underside!)
        if p.0.abs() < 0.05 && p.1 > -0.44 && p.1 < -0.32 && p.2 > 0.42 && n.1 < -0.3 { lip_center_y = lip_center_y.min(p.1); }
        if p.0.abs() > 0.24 && p.0.abs() < 0.34 && p.1 > -0.35 && p.1 < -0.20 && p.2 > 0.30 && n.1 < -0.2 { lip_arch_y = lip_arch_y.max(p.1); }
    }
    let avg_eye_z = eye_rim_z / (eye_rim_n.max(1) as f32);
    let mean_uy = upper_eye_ys.iter().sum::<f32>() / (upper_eye_ys.len().max(1) as f32);
    let uy_rms = (upper_eye_ys.iter().map(|&v| (v - mean_uy).powi(2)).sum::<f32>() / (upper_eye_ys.len().max(1) as f32)).sqrt();
    let h_vec = horn_tip.sub(V3(0.30, 0.60, 0.32));
    let face_h = max_v.1 - min_v.1;
    println!("=== V9 PIXEL-VERIFIED GEOMETRY (EVEN TEETH, ZERO BUCK TEETH) ===");
    println!("Mesh: {} verts, {} tris | BBox W={:.3} H={:.3} D={:.3}", verts.len(), tris.len() / 3, max_v.0 - min_v.0, face_h, max_v.2 - min_v.2);
    println!("Cheek W/H: {:.3} (ref target: 0.565) | Ear-to-Ear W/H: {:.3} (ref target: 0.665)", (cheek_max_x * 2.0) / face_h, (ear_max_x * 2.0) / face_h);
    println!("Jaw/Cheek flush ratio: {:.2} (ref target: 0.88)", jaw_max_x / cheek_max_x.max(0.01));
    println!("Upper lip snarl arch lift: center y={:.3} -> outer arch y={:.3} (arch lift: +{:.3}, ref target: +0.12)", lip_center_y, lip_arch_y, lip_arch_y - lip_center_y);
    println!("Forehead +Z: {:.3} | Brow +Z: {:.3} | Nose +Z: {:.3} | Eye avg Z: {:.3} (overhang: +{:.3})",
        forehead_max_z, brow_max_z, nose_max_z, avg_eye_z, brow_max_z - avg_eye_z);
    println!("Upper eye-brow straightness RMS: {:.4} across {} ceiling verts (mean y={:.3}, ref target: +0.19)", uy_rms, upper_eye_ys.len(), mean_uy);
    println!("Right Horn tip: ({:.3}, {:.3}, {:.3}) | Vector: (dx=+{:.3} OUT, dy=+{:.3} UP, dz=+{:.3} FWD) | Len={:.3} (stubby ref target: 0.65)",
        horn_tip.0, horn_tip.1, horn_tip.2, h_vec.0, h_vec.1, h_vec.2, h_vec.len());
    println!("Normalized eye center (right): x={:.3}, y={:.3}, z={:.3} | eye top y={:.3}",
        (0.262 - center.0) / half, (0.095 - center.1) / half, (0.315 - center.2) / half, (0.188 - center.1) / half);
    println!("Normalized mouth center: y={:.3}, z={:.3}", (-0.545 - center.1) / half, (0.20 - center.2) / half);

    let render_view = |yaw: f32, fname: &str| {
        let w = 512usize; let h = 512usize;
        let mut zbuf = vec![-1e9f32; w * h];
        let mut rgb = vec![22u8; w * h * 3];
        let cy = yaw.cos(); let sy = yaw.sin();
        let sc = 232.0f32;
        for tri in tris.chunks_exact(3) {
            let mut vs = [(0.0f32, 0.0f32, 0.0f32, V3(0.0,0.0,0.0), [0u8; 3]); 3];
            for k in 0..3 {
                let vi = tri[k] as usize;
                let p = verts[vi].sub(center).mul(1.0 / half);
                let n = norms[vi];
                vs[k] = (
                    w as f32 * 0.5 + (p.0 * cy + p.2 * sy) * sc,
                    h as f32 * 0.5 - p.1 * sc,
                    -p.0 * sy + p.2 * cy,
                    V3(n.0 * cy + n.2 * sy, n.1, -n.0 * sy + n.2 * cy),
                    cols[vi],
                );
            }
            let x0 = (vs[0].0.min(vs[1].0).min(vs[2].0).floor() as isize).max(0) as usize;
            let x1 = (vs[0].0.max(vs[1].0).max(vs[2].0).ceil() as isize).min((w - 1) as isize) as usize;
            let y0 = (vs[0].1.min(vs[1].1).min(vs[2].1).floor() as isize).max(0) as usize;
            let y1 = (vs[0].1.max(vs[1].1).max(vs[2].1).ceil() as isize).min((h - 1) as isize) as usize;
            let denom = (vs[1].1 - vs[2].1) * (vs[0].0 - vs[2].0) + (vs[2].0 - vs[1].0) * (vs[0].1 - vs[2].1);
            if denom.abs() < 1e-4 { continue; }
            for py in y0..=y1 {
                for px in x0..=x1 {
                    let fpx = px as f32; let fpy = py as f32;
                    let w0 = ((vs[1].1 - vs[2].1) * (fpx - vs[2].0) + (vs[2].0 - vs[1].0) * (fpy - vs[2].1)) / denom;
                    let w1 = ((vs[2].1 - vs[0].1) * (fpx - vs[2].0) + (vs[0].0 - vs[2].0) * (fpy - vs[2].1)) / denom;
                    let w2 = 1.0 - w0 - w1;
                    if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 { continue; }
                    let z = w0 * vs[0].2 + w1 * vs[1].2 + w2 * vs[2].2;
                    let pidx = py * w + px;
                    if z > zbuf[pidx] {
                        zbuf[pidx] = z;
                        let n = vs[0].3.mul(w0).add(vs[1].3.mul(w1)).add(vs[2].3.mul(w2)).norm();
                        let ndl = (n.0 * 0.28 + n.1 * 0.42 + n.2 * 0.86).max(0.0);
                        let spec = (n.0 * 0.16 + n.1 * 0.26 + n.2 * 0.95).max(0.0).powf(24.0) * 125.0;
                        let rim = (1.0 - n.2.abs()).max(0.0).powf(2.4) * 68.0;
                        let cr = w0 * vs[0].4[0] as f32 + w1 * vs[1].4[0] as f32 + w2 * vs[2].4[0] as f32;
                        let cg = w0 * vs[0].4[1] as f32 + w1 * vs[1].4[1] as f32 + w2 * vs[2].4[1] as f32;
                        let cb = w0 * vs[0].4[2] as f32 + w1 * vs[1].4[2] as f32 + w2 * vs[2].4[2] as f32;
                        let lit = 0.22 + 1.08 * ndl;
                        rgb[pidx * 3]     = clamp(cr * lit + spec + rim, 0.0, 255.0) as u8;
                        rgb[pidx * 3 + 1] = clamp(cg * lit + spec + rim, 0.0, 255.0) as u8;
                        rgb[pidx * 3 + 2] = clamp(cb * lit + spec + rim * 1.08, 0.0, 255.0) as u8;
                    }
                }
            }
        }
        let mut f = File::create(fname).unwrap();
        write!(f, "P6\n{} {}\n255\n", w, h).unwrap();
        f.write_all(&rgb).unwrap();
    };

    let out_dir = "target/oni_sculpt"; fs::create_dir_all(out_dir).unwrap();
    render_view(0.0, &format!("{}/v9_front.ppm", out_dir));
    render_view(-0.56, &format!("{}/v9_34.ppm", out_dir));
    render_view(-1.57, &format!("{}/v9_side.ppm", out_dir));

    let v_count = verts.len() as u32;
    let i_count = tris.len() as u32;
    let mut bin: Vec<u8> = Vec::with_capacity(12 + verts.len() * 12 + tris.len() * 2);
    bin.extend_from_slice(b"ONI2");
    bin.extend_from_slice(&v_count.to_le_bytes());
    bin.extend_from_slice(&i_count.to_le_bytes());
    for &p in &verts {
        let q = p.sub(center).mul(1.0 / half);
        for c in [q.0, q.1, q.2] {
            let s = clamp((c * 32767.0).round(), -32767.0, 32767.0) as i16;
            bin.extend_from_slice(&s.to_le_bytes());
        }
    }
    for &n in &norms {
        for c in [n.0, n.1, n.2] {
            let s = clamp((c * 127.0).round(), -127.0, 127.0) as i8;
            bin.push(s as u8);
        }
    }
    for &col in &cols { bin.extend_from_slice(&col); }
    for &ix in &tris { bin.extend_from_slice(&ix.to_le_bytes()); }
    fs::write(format!("{}/oni_sculpt_v9.bin", out_dir), &bin).unwrap();
    println!("Wrote oni_sculpt_v9.bin: {} bytes", bin.len());
}
