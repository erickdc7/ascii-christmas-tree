/*
 * scene.js
 * Builds the 3D point cloud of the scene: tiered tree (foliage clumps + trunk),
 * star, garland, ornaments, gift boxes and the snowy ground.
 *
 * Every point stores a position, a normal, a base colour and the animation
 * group it belongs to. The renderer projects these points into a character grid.
 */
(function (global) {
  'use strict';

  const XM = (global.XM = global.XM || {});

  const TAU = Math.PI * 2;
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));

  // Animation kinds understood by the renderer
  const KIND = { GROW: 0, POP: 1, DRAW: 2 };
  // Character ramps (see renderer.js)
  const MAT = { DEFAULT: 0, SNOW: 1, SHINY: 2, GLOW: 3, TINSEL: 4 };

  // Timeline in seconds (t = 0 when the page starts):
  //   snow        appears all at once          0.28
  //   tree        grows from the apex           0.31 -> 2.51 (height linear until ~2.1 s, +3 % bump at ~2.3 s)
  //   ground      pops, ~10 % overshoot         1.80 -> 2.55
  //   star        pops slowly, ~4 % overshoot   2.71 -> 3.56
  //   gifts       pop every ~0.8 s              3.46 / 4.21 / 5.02 / 5.85 / 6.62
  //   garland     drawn from the top down       3.72 -> 5.17
  //   ornaments   pop from the top down         6.50 -> ~9.7 (front moves ~0.3 H/s)
  const TL = {
    snow: 0.28,
    tree: 0.31, treeDur: 2.2,
    // the first frames are faded in; peak +10 % at 2.23-2.33 s, settled at 2.53 s
    ground: 1.8, groundDur: 0.75,
    star: 2.71, starDur: 0.85, starBack: 1.0,
    gifts: [3.46, 4.21, 5.02, 5.85, 6.62], giftDur: 0.4,
    garland: 3.72, garlandDur: 1.45, garlandPop: 0.25,
    ornaments: 6.5, ornamentsSpan: 3.0, ornamentsEase: 1.12, ornamentDur: 0.4,
    end: 10.4,
  };

  // Proportions (relative to the tree height on screen):
  // a slender cone (base radius ~0.39 of the foliage height), the snow disc
  // ~1.5x the tree base and only a hint of trunk under the lowest branches.
  const TREE = { yBot: 0.16, yTop: 3.06, rBase: 1.12, tiers: 8, tip: 0.05 };
  const TIER_IN = 0.9; // radius ratio at the top of each tier (small overhang)
  // The snow disc reaches ~0.56 H to the left of the trunk and
  // ~0.53 H to the right, so it is a bit wider and sits slightly to the left
  const GROUND_R = 1.74;
  const GROUND_X = -0.08;
  const FRAME_R = 1.69; // radius used to frame the camera (keeps the fitted zoom)
  // Five-pointed star: outer and inner radius and depth of its faceted front
  // and back. A bit plumper than a regular star (inner radius 0.45 of the
  // outer one instead of 0.38), so its points are wide enough on screen to be
  // filled with glyphs up to the tips
  const STAR = { Ro: 0.265, Ri: 0.12, H: 0.05 };

  const FOLIAGE = [
    [40, 172, 62],
    [54, 192, 72],
    [32, 146, 52],
    [74, 204, 84],
    [92, 206, 66],
  ];

  // Colour mix of the finished tree: orange ~27 %, red ~28 %, gold ~37 %,
  // blue + pink ~8 % (the garland adds red and gold). Used as a repeating pattern along the spiral of balls,
  // so every side of the tree shows the same mix. The orange is a reddish one
  // (hue 20 deg) so it stays orange when the highlight clips the red channel.
  const O_ = [240, 100, 30], R_ = [232, 40, 44], G_ = [246, 176, 46];
  const ORNAMENT_COLORS = [
    O_, R_, G_, O_, [46, 112, 238] /* blue */, R_, O_, G_,
    O_, R_, [242, 120, 178] /* pink */, G_, O_, R_, G_, O_,
  ];

  const GOLD = [246, 184, 58];

  // Gifts: angle (deg), radius, size (w, h, d), yaw, colour — listed in the
  // order they pop (blue first, small red one last).
  const GIFTS = [
    [66, 1.37, [0.39, 0.26, 0.44], -0.4, [44, 92, 226]],
    [35, 1.53, [0.37, 0.36, 0.34], 0.3, [236, 78, 36]],
    [177, 1.56, [0.26, 0.4, 0.26], 0.1, [152, 86, 228]],
    [131, 1.37, [0.34, 0.46, 0.3], 0.25, [56, 172, 72]],
    [96, 1.42, [0.24, 0.2, 0.24], 0.8, [226, 46, 46]],
  ];

  // ---------------------------------------------------------------- helpers

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash3(i, j, k) {
    let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1440662683)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }

  // Smooth 3D value noise in [0, 1]
  function noise3(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const w = zf * zf * (3 - 2 * zf);
    const a = hash3(xi, yi, zi), b = hash3(xi + 1, yi, zi);
    const c = hash3(xi, yi + 1, zi), d = hash3(xi + 1, yi + 1, zi);
    const e = hash3(xi, yi, zi + 1), f = hash3(xi + 1, yi, zi + 1);
    const g = hash3(xi, yi + 1, zi + 1), h = hash3(xi + 1, yi + 1, zi + 1);
    const x1 = a + (b - a) * u, x2 = c + (d - c) * u;
    const x3 = e + (f - e) * u, x4 = g + (h - g) * u;
    const y1 = x1 + (x2 - x1) * v, y2 = x3 + (x4 - x3) * v;
    return y1 + (y2 - y1) * w;
  }

  // ------------------------------------------------------------ point cloud

  const FIELDS = [
    ['px', Float32Array], ['py', Float32Array], ['pz', Float32Array],
    ['nx', Float32Array], ['ny', Float32Array], ['nz', Float32Array],
    ['delay', Float32Array],
    // offset from the centre of the foliage clump the point belongs to (0 for
    // other points): clumps keep part of their size while the tree grows
    ['lx', Float32Array], ['ly', Float32Array], ['lz', Float32Array],
    ['cr', Uint8Array], ['cg', Uint8Array], ['cb', Uint8Array],
    ['spec', Uint8Array], ['mat', Uint8Array],
    ['obj', Uint16Array], ['grp', Uint16Array],
  ];

  class PointCloud {
    constructor() {
      this.n = 0;
      this.cap = 0;
      this.groups = [];
      this.objCount = 0;
      this.treeObj = [false]; // per object: part of the clickable tree?
      // "brush": attributes applied to the next points added
      this.brush = { r: 255, g: 255, b: 255, spec: 0, obj: 0, grp: 0, delay: 0, mat: MAT.DEFAULT, local: null };
      this._grow(1 << 16);
    }

    _grow(cap) {
      for (const [name, Ctor] of FIELDS) {
        const next = new Ctor(cap);
        if (this[name]) next.set(this[name].subarray(0, this.n));
        this[name] = next;
      }
      this.cap = cap;
    }

    // back: overshoot of the "pop" easing (1.70158 = classic easeOutBack)
    group(t0, dur, kind, ax, ay, az, rot, back = 1.70158) {
      this.groups.push({ t0, dur, kind, ax, ay, az, rot, back });
      return this.groups.length - 1;
    }

    // tree = part of the clickable tree (foliage, star, garland, balls)
    newObj(tree = false) {
      this.treeObj[++this.objCount] = tree;
      return this.objCount;
    }

    // Does point i belong to the tree (and its decorations)?
    isTree(i) {
      return this.objTree[this.obj[i]] === 1;
    }

    color(rgb, k = 1) {
      const b = this.brush;
      b.r = Math.min(255, rgb[0] * k);
      b.g = Math.min(255, rgb[1] * k);
      b.b = Math.min(255, rgb[2] * k);
    }

    add(x, y, z, nx, ny, nz) {
      if (this.n === this.cap) this._grow(this.cap * 2);
      const i = this.n++;
      const len = Math.hypot(nx, ny, nz) || 1;
      const b = this.brush;
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.nx[i] = nx / len; this.ny[i] = ny / len; this.nz[i] = nz / len;
      this.delay[i] = b.delay;
      const L = b.local;
      if (L) { this.lx[i] = x - L[0]; this.ly[i] = y - L[1]; this.lz[i] = z - L[2]; }
      else { this.lx[i] = 0; this.ly[i] = 0; this.lz[i] = 0; }
      this.cr[i] = b.r; this.cg[i] = b.g; this.cb[i] = b.b;
      this.spec[i] = Math.round(b.spec * 255);
      this.mat[i] = b.mat;
      this.obj[i] = b.obj;
      this.grp[i] = b.grp;
    }

    // Pack groups into typed arrays for the renderer's hot loop
    finalize() {
      const n = this.groups.length;
      this.gT0 = new Float32Array(n); this.gDur = new Float32Array(n);
      this.gKind = new Uint8Array(n); this.gRot = new Uint8Array(n);
      this.gAx = new Float32Array(n); this.gAy = new Float32Array(n); this.gAz = new Float32Array(n);
      this.gBack = new Float32Array(n);
      this.groups.forEach((g, i) => {
        this.gT0[i] = g.t0; this.gDur[i] = g.dur; this.gKind[i] = g.kind; this.gRot[i] = g.rot ? 1 : 0;
        this.gAx[i] = g.ax; this.gAy[i] = g.ay; this.gAz[i] = g.az;
        this.gBack[i] = g.back;
      });
      this.objTree = Uint8Array.from(this.treeObj, (v) => (v ? 1 : 0));
      return this;
    }
  }

  // --------------------------------------------------------------- sampling

  // Fibonacci points on the unit sphere
  function fibSphere(n, cb) {
    for (let i = 0; i < n; i++) {
      const y = 1 - (2 * (i + 0.5)) / n;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const th = i * GOLDEN;
      cb(Math.cos(th) * r, y, Math.sin(th) * r);
    }
  }

  function addSphere(c, cx, cy, cz, rad, sp, sy = 1) {
    const n = Math.max(12, Math.ceil((4 * Math.PI * rad * rad) / (sp * sp)));
    fibSphere(n, (ux, uy, uz) => c.add(cx + ux * rad, cy + uy * rad * sy, cz + uz * rad, ux, uy / sy, uz));
  }

  function addCylinder(c, cx, cz, rad, y0, y1, sp, nyTilt = 0) {
    const m = Math.max(6, Math.ceil((TAU * rad) / sp));
    for (let y = y0; y <= y1 + 1e-6; y += sp * 0.85) {
      for (let j = 0; j < m; j++) {
        const th = (j * TAU) / m;
        const cs = Math.cos(th), sn = Math.sin(th);
        c.add(cx + rad * cs, y, cz + rad * sn, cs, nyTilt, sn);
      }
    }
  }

  function addTriangle(c, a, b, d, n, sp) {
    const lab = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const lad = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const steps = Math.max(2, Math.ceil(Math.max(lab, lad) / sp));
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps - i; j++) {
        const u = i / steps, v = j / steps;
        c.add(
          a[0] + u * (b[0] - a[0]) + v * (d[0] - a[0]),
          a[1] + u * (b[1] - a[1]) + v * (d[1] - a[1]),
          a[2] + u * (b[2] - a[2]) + v * (d[2] - a[2]),
          n[0], n[1], n[2]
        );
      }
    }
  }

  // Box made of 5 faces (no bottom)
  function boxFaces(sx, sy, sz, sp, cb) {
    const faces = [
      [[-sx / 2, sy, -sz / 2], [sx, 0, 0], [0, 0, sz], [0, 1, 0]],
      [[sx / 2, 0, -sz / 2], [0, sy, 0], [0, 0, sz], [1, 0, 0]],
      [[-sx / 2, 0, -sz / 2], [0, sy, 0], [0, 0, sz], [-1, 0, 0]],
      [[-sx / 2, 0, sz / 2], [sx, 0, 0], [0, sy, 0], [0, 0, 1]],
      [[-sx / 2, 0, -sz / 2], [sx, 0, 0], [0, sy, 0], [0, 0, -1]],
    ];
    for (const [o, ua, ub, n] of faces) {
      const na = Math.ceil(Math.hypot(ua[0], ua[1], ua[2]) / sp) + 1;
      const nb = Math.ceil(Math.hypot(ub[0], ub[1], ub[2]) / sp) + 1;
      for (let i = 0; i < na; i++) {
        for (let j = 0; j < nb; j++) {
          const s = i / (na - 1), v = j / (nb - 1);
          cb(o[0] + s * ua[0] + v * ub[0], o[1] + s * ua[1] + v * ub[1], o[2] + s * ua[2] + v * ub[2], n);
        }
      }
    }
  }

  function rotY(x, z, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [x * c + z * s, -x * s + z * c];
  }

  // ------------------------------------------------------------ tree shape

  const tierB = [];
  for (let k = 0; k <= TREE.tiers; k++) {
    const f = k / TREE.tiers;
    tierB.push(TREE.yBot + (TREE.yTop - TREE.yBot) * (1 - Math.pow(1 - f, 1.35)));
  }

  function tierOf(y) {
    for (let k = 0; k < TREE.tiers; k++) if (y <= tierB[k + 1]) return k;
    return TREE.tiers - 1;
  }

  // Straight cone envelope; the top few percent are a thin spike
  function coneR(y) {
    const h = Math.max(0, Math.min(1, (TREE.yTop - y) / (TREE.yTop - TREE.yBot)));
    const k = (h - TREE.tip) / (1 - TREE.tip);
    if (k <= 0) return (0.015 * h) / TREE.tip;
    // the lowest branches flare out a little (the base ends up ~7 % wider)
    const fl = h > 0.8 ? (h - 0.8) / 0.2 : 0;
    return (TREE.rBase * k + 0.015) * (1 + 0.1 * fl * fl * (3 - 2 * fl));
  }

  // dr/dy of the straight part of the cone (the small flare at the base is
  // left out)
  const CONE_DR = -TREE.rBase / (1 - TREE.tip) / (TREE.yTop - TREE.yBot);

  // Saw-tooth radius: every tier flares out towards its bottom edge
  function tierR(y) {
    const k = tierOf(y);
    const f = (tierB[k + 1] - y) / (tierB[k + 1] - tierB[k]); // 0 top .. 1 bottom
    return coneR(y) * (TIER_IN + (1 - TIER_IN) * f);
  }

  function tierDr(y) {
    const k = tierOf(y);
    const h = tierB[k + 1] - tierB[k];
    const f = (tierB[k + 1] - y) / h;
    return CONE_DR * (TIER_IN + (1 - TIER_IN) * f) - (coneR(y) * (1 - TIER_IN)) / h;
  }

  // lower parts of the tree start growing a little later (blob-like first frames)
  const treeDelay = (y) => 0.08 * Math.max(0, (TREE.yTop - y) / TREE.yTop);

  // ----------------------------------------------------------------- builders

  // Height of the snow on the ground: two octaves of noise, soft drifts plus
  // small lumps of snow
  const snowH = (u, v) => noise3(u * 4, 0.5, v * 4) + 0.5 * noise3(u * 11, 7.3, v * 11);

  function buildGround(c, sp) {
    const X0 = GROUND_X;
    const grp = c.group(TL.ground, TL.groundDur, KIND.POP, X0, 0, 0, false);
    const b = c.brush;
    Object.assign(b, { grp, obj: c.newObj(), spec: 0.1, mat: MAT.SNOW, delay: 0 });
    const R = GROUND_R;
    const n = Math.ceil((Math.PI * R * R) / (sp * sp));
    const e = 0.04;
    for (let i = 0; i < n; i++) {
      const r = R * Math.sqrt((i + 0.5) / n);
      const th = i * GOLDEN;
      const x = r * Math.cos(th), z = r * Math.sin(th);
      const h = snowH(x, z);
      const gx = (snowH(x + e, z) - h) / e;
      const gz = (snowH(x, z + e) - h) / e;
      const tint = 0.9 + 0.16 * noise3(x * 1.7, 3.1, z * 1.7);
      c.color([184, 222, 242], tint); // pale icy blue

      c.add(X0 + x, 0.025 * h, z, -0.09 * gx, 1, -0.09 * gz);
    }
    // rim of the snow disc
    c.color([150, 192, 220]);
    addCylinder(c, X0, 0, R, -0.09, 0.0, sp, -0.1);
  }

  function buildTree(c, sp, rnd) {
    const grp = c.group(TL.tree, TL.treeDur, KIND.GROW, 0, TREE.yTop, 0, true);
    const b = c.brush;
    Object.assign(b, { grp, obj: c.newObj(true), mat: MAT.DEFAULT, spec: 0.05 });

    // 1) tiered cone surface (base layer, slightly darker)
    for (let y = TREE.yBot; y < TREE.yTop; y += sp * 0.85) {
      const r = tierR(y), slope = tierDr(y);
      const m = Math.max(3, Math.ceil((TAU * r) / sp));
      const off = rnd() * TAU;
      b.delay = treeDelay(y);
      for (let j = 0; j < m; j++) {
        const th = off + (j * TAU) / m;
        const cs = Math.cos(th), sn = Math.sin(th);
        const x = r * cs, z = r * sn;
        const v = noise3(x * 6, y * 6, z * 6);
        c.color(FOLIAGE[2], 0.6 + 0.5 * v);
        c.add(x, y, z, cs, -slope, sn);
      }
    }

    // 2) underside of every tier overhang (visible from the low camera)
    for (let k = 1; k < TREE.tiers; k++) {
      const y = tierB[k];
      const rO = coneR(y), rI = rO * TIER_IN;
      b.delay = treeDelay(y);
      c.color(FOLIAGE[2], 0.45);
      for (let r = rI; r <= rO; r += sp) {
        const m = Math.max(3, Math.ceil((TAU * r) / sp));
        for (let j = 0; j < m; j++) {
          const th = (j * TAU) / m;
          c.add(r * Math.cos(th), y - 0.004, r * Math.sin(th), 0.25 * Math.cos(th), -1, 0.25 * Math.sin(th));
        }
      }
    }

    // 3) foliage clumps: flattened half-ellipsoids that give the bushy look.
    // They stick out of the cone (ragged silhouette, no clean outline) and
    // keep part of their size while the tree grows, so the first frames are a
    // rounded blob
    const NCL = 560;
    for (let q = 0; q < NCL; q++) {
      let y;
      do {
        y = TREE.yBot + 0.03 + rnd() * (TREE.yTop - TREE.yBot - 0.14);
      } while (rnd() > coneR(y) / TREE.rBase + 0.08);
      const th = rnd() * TAU;
      const cs = Math.cos(th), sn = Math.sin(th);
      const rel = coneR(y) / TREE.rBase;
      const a = (0.048 + 0.068 * rel) * (0.75 + 0.5 * rnd());
      const cr = tierR(y) + 0.05 * a;
      const cx = cr * cs, cz = cr * sn;
      const pal = FOLIAGE[(rnd() * FOLIAGE.length) | 0];
      const shade = 0.78 + 0.4 * rnd();
      b.delay = treeDelay(y);
      b.local = [cx, y, cz];
      const cnt = Math.ceil((4 * Math.PI * a * a * 0.8) / (sp * sp));
      for (let i = 0; i < cnt; i++) {
        const uy = 1 - (2 * (i + 0.5)) / cnt;
        const rr = Math.sqrt(Math.max(0, 1 - uy * uy));
        const phi = i * GOLDEN;
        const ux = Math.cos(phi) * rr, uz = Math.sin(phi) * rr;
        if (ux * cs + uz * sn < -0.2 || uy < -0.85) continue; // hidden inside the tree
        const px = cx + ux * a, py = y + uy * a * 0.7, pz = cz + uz * a;
        const v = noise3(px * 9, py * 9, pz * 9);
        c.color(pal, shade * (0.8 + 0.4 * v));
        c.add(px, py, pz, ux, uy / 0.7, uz);
      }
    }
    b.local = null;

    // 4) trunk
    b.spec = 0.04;
    c.color([112, 62, 30]);
    const tr = 0.14;
    for (let y = -0.02; y < TREE.yBot + 0.12; y += sp * 0.85) {
      b.delay = treeDelay(y);
      addCylinder(c, 0, 0, tr, y, y, sp);
    }
  }

  function buildStar(c, sp) {
    // centred just above the apex: on screen the star spans -0.10 .. +0.05 of
    // the tree height around the tip
    const cy = TREE.yTop + 0.06;
    const grp = c.group(TL.star, TL.starDur, KIND.POP, 0, cy, 0, false, TL.starBack);
    const b = c.brush;
    // bright orange-gold
    Object.assign(b, { grp, obj: c.newObj(true), mat: MAT.GLOW, spec: 0.55, delay: 0 });
    c.color([255, 172, 38]);
    const { Ro, Ri, H } = STAR;
    const pts = [];
    for (let k = 0; k < 10; k++) {
      const ang = Math.PI / 2 + (k * Math.PI) / 5;
      const r = k % 2 ? Ri : Ro;
      pts.push([r * Math.cos(ang), cy + r * Math.sin(ang), 0]);
    }
    // two faceted pyramids (front and back), 10 facets each
    for (const side of [1, -1]) {
      const apex = [0, cy, side * H];
      for (let k = 0; k < 10; k++) {
        const p1 = pts[k], p2 = pts[(k + 1) % 10];
        const e1 = [p1[0] - apex[0], p1[1] - apex[1], p1[2] - apex[2]];
        const e2 = [p2[0] - apex[0], p2[1] - apex[1], p2[2] - apex[2]];
        let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        if (n[2] * side < 0) n = [-n[0], -n[1], -n[2]];
        addTriangle(c, apex, p1, p2, n, sp * 0.8);
      }
    }
  }

  function buildGarland(c, sp) {
    const grp = c.group(TL.garland, TL.garlandPop, KIND.DRAW, 0, 0, 0, true);
    const b = c.brush;
    Object.assign(b, { grp, obj: c.newObj(true), mat: MAT.TINSEL, spec: 0.45 });
    // The rope starts 0.13 of the tree height under the
    // tip (to the right of the star), its front bands are 0.14-0.15 of the
    // height apart, rise to the right (slope -0.15 on screen) and the lowest
    // one is at ~0.74 of the height.
    const yS = TREE.yTop - 0.38, yE = 0.62;
    const turns = 4.7, th0 = 1.92, rt = 0.048;
    const at = (u) => {
      const y = yS + (yE - yS) * u;
      const th = th0 + TAU * turns * u;
      const r = coneR(y) + 0.035;
      return [r * Math.cos(th), y, r * Math.sin(th), th];
    };
    // approximate length to choose the sampling step
    let len = 0, prev = at(0);
    for (let s = 1; s <= 400; s++) {
      const p = at(s / 400);
      len += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
      prev = p;
    }
    const steps = Math.ceil(len / (sp * 0.8));
    const m = Math.max(8, Math.ceil((TAU * rt) / (sp * 0.9)));
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const [x, y, z, th] = at(u);
      const q = at(Math.min(1, u + 1e-3)), p = at(Math.max(0, u - 1e-3));
      let tx = q[0] - p[0], ty = q[1] - p[1], tz = q[2] - p[2];
      const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
      // radial direction made perpendicular to the tangent
      let rx = Math.cos(th), ry = 0, rz = Math.sin(th);
      const d = rx * tx + ry * ty + rz * tz;
      rx -= d * tx; ry -= d * ty; rz -= d * tz;
      const rl = Math.hypot(rx, ry, rz); rx /= rl; ry /= rl; rz /= rl;
      // binormal = t x r
      const bx = ty * rz - tz * ry, by = tz * rx - tx * rz, bz = tx * ry - ty * rx;
      b.delay = u * TL.garlandDur;
      // red rope edged with gold tinsel above and below; the renderer also
      // turns it gold where it is seen edge-on (at the sides of the tree)
      for (let j = 0; j < m; j++) {
        const ph = (j * TAU) / m;
        const cp = Math.cos(ph), spn = Math.sin(ph);
        const dx = rx * cp + bx * spn, dy = ry * cp + by * spn, dz = rz * cp + bz * spn;
        if (cp < -0.4) continue; // buried in the foliage
        c.color(dy > 0.62 || dy < -0.72 ? GOLD : [226, 40, 34]);
        c.add(x + rt * dx, y + rt * dy, z + rt * dz, dx, dy, dz);
      }
    }
  }

  function buildGifts(c, sp) {
    const b = c.brush;
    GIFTS.forEach(([deg, rad, size, yaw, color], gi) => {
      const a = (deg * Math.PI) / 180;
      const at = [rad * Math.cos(a), 0.005, rad * Math.sin(a)];
      const [sx, sy, sz] = size;
      // boxes scale about their centre, which stays put
      const anchor = [at[0], at[1] + sy / 2, at[2]];
      const t0 = TL.gifts[gi];

      const grp = c.group(t0, TL.giftDur, KIND.POP, anchor[0], anchor[1], anchor[2], false);
      Object.assign(b, { grp, obj: c.newObj(), mat: MAT.SHINY, spec: 0.22, delay: 0 });
      const rw = 0.035;
      boxFaces(sx, sy, sz, sp * 0.9, (x, y, z, n) => {
        const rib = (n[0] === 0 && Math.abs(x) < rw) || (n[2] === 0 && Math.abs(z) < rw);
        c.color(rib ? GOLD : color);
        const [rx, rz] = rotY(x, z, yaw);
        const [nx, nz] = rotY(n[0], n[2], yaw);
        c.add(rx + at[0], y + at[1], rz + at[2], nx, n[1], nz);
      });

      // bow: two loops and a knot
      const bgrp = c.group(t0 + 0.1, TL.giftDur, KIND.POP, anchor[0], anchor[1], anchor[2], false);
      Object.assign(b, { grp: bgrp, obj: c.newObj(), spec: 0.5 });
      c.color(GOLD);
      const bows = [[-0.05, sy + 0.03, 0, 0.05], [0.05, sy + 0.03, 0, 0.05], [0, sy + 0.02, 0, 0.035]];
      for (const [bx, by, bz, br] of bows) {
        const [rx, rz] = rotY(bx, bz, yaw);
        addSphere(c, rx + at[0], by + at[1], rz + at[2], br, sp * 0.8, 0.8);
      }
    });
  }

  function addBell(c, cx, cy, cz, rad, sp) {
    const hb = rad * 2.1;
    const top = cy + hb * 0.5;
    const steps = Math.ceil(hb / (sp * 0.8)) + 1;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const r = rad * (0.34 + 0.55 * t * t + 0.3 * Math.pow(t, 8));
      const drdt = rad * (1.1 * t + 2.4 * Math.pow(t, 7));
      const y = top - t * hb;
      const m = Math.max(6, Math.ceil((TAU * r) / sp));
      for (let j = 0; j < m; j++) {
        const th = (j * TAU) / m;
        const cs = Math.cos(th), sn = Math.sin(th);
        c.add(cx + r * cs, y, cz + r * sn, cs, drdt / hb, sn);
      }
    }
    addSphere(c, cx, top, cz, rad * 0.36, sp, 0.6);
  }

  function buildOrnaments(c, sp, rnd) {
    const b = c.brush;
    // ~half of them face the camera at any time: once finished, the front of
    // the tree shows about 55-60 balls of 0.08 x the tree height
    const N = 116;
    const y0 = TREE.yTop - 0.36, y1 = TREE.yBot + 0.1;
    for (let k = 0; k < N; k++) {
      const h = Math.pow((k + 0.2 + 0.6 * rnd()) / N, 0.72); // 0 = top, 1 = bottom
      const y = y0 - h * (y0 - y1);
      const th = k * GOLDEN * 2.0 + rnd() * 0.5;
      const rad = (0.11 + 0.038 * rnd()) * (0.78 + 0.3 * h);
      const rr = coneR(y) + rad * 0.62; // hanging on the branches, mostly outside
      const cx = rr * Math.cos(th), cz = rr * Math.sin(th);
      // the fill front moves ~0.31 H/s at first and ~0.24 H/s near the bottom
      const t0 = TL.ornaments + Math.pow(h, TL.ornamentsEase) * TL.ornamentsSpan + rnd() * 0.2;
      const grp = c.group(t0, TL.ornamentDur, KIND.POP, cx, y, cz, true);
      Object.assign(b, { grp, obj: c.newObj(true), mat: MAT.SHINY, delay: 0 });

      if (rnd() < 0.06) {
        b.spec = 0.6;
        c.color(rnd() < 0.75 ? GOLD : R_);
        addBell(c, cx, y, cz, rad * 0.95, sp * 0.85);
      } else {
        b.spec = 0.9;
        rnd(); // keeps the random sequence (positions) of earlier versions
        c.color(ORNAMENT_COLORS[k % ORNAMENT_COLORS.length]);
        addSphere(c, cx, y, cz, rad, sp * 0.85);
        // little metal cap
        b.spec = 0.6;
        c.color([206, 178, 96]);
        addCylinder(c, cx, cz, rad * 0.3, y + rad * 0.82, y + rad * 1.12, sp * 0.7);
      }
    }
  }

  // ------------------------------------------------------------------- public

  function buildScene(spacing) {
    const sp = spacing;
    const rnd = mulberry32(20251224);
    const c = new PointCloud();
    buildGround(c, sp);
    buildTree(c, sp, rnd);
    buildStar(c, sp);
    buildGarland(c, sp);
    buildGifts(c, sp);
    buildOrnaments(c, sp, rnd);
    return c.finalize();
  }

  // Points that enclose the finished scene, used to fit the camera to the screen
  function sceneBounds() {
    const pts = [[0, TREE.yTop + 0.33, 0], [0, -0.1, 0]];
    for (let k = 0; k < 32; k++) {
      const a = (k * TAU) / 32;
      pts.push([FRAME_R * Math.cos(a), -0.09, FRAME_R * Math.sin(a)]);
      pts.push([FRAME_R * Math.cos(a), 0.36, FRAME_R * Math.sin(a)]);
    }
    return pts;
  }

  XM.KIND = KIND;
  XM.MAT = MAT;
  XM.TIMELINE = TL;
  XM.TREE = TREE;
  XM.STAR = STAR;
  XM.buildScene = buildScene;
  XM.sceneBounds = sceneBounds;
})(window);
