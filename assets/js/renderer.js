/*
 * renderer.js
 * Projects the point cloud into a character grid with a z-buffer, shades each
 * cell (diffuse + specular), detects edges from depth jumps and paints the
 * grid as coloured characters. Painting uses WebGL (one draw call with a glyph
 * atlas) and falls back to Canvas 2D text. Also owns the falling snow.
 */
(function (global) {
  'use strict';

  const XM = (global.XM = global.XM || {});

  const FONT_STACK = '"Cascadia Mono", Consolas, "DejaVu Sans Mono", Menlo, "Liberation Mono", "Courier New", monospace';

  // Fill characters from dark to bright, one ramp per material
  const RAMP_SOLID = '.:-=+*oaeuS%$8Q0@';
  const RAMPS = [
    // foliage: shaded and upper parts are thin strokes
    // (| l ! / \ ( )), lit clumps mix round and heavy glyphs (c o e 0 $ S 8)
    '..::;!!ii|l|1()|l/\\!|tj(f)1lrxcoea0$SB8@',
    '.,:;-~<>(){}ceounaQ0@', // snow ground
    RAMP_SOLID, // shiny objects (gifts, ornaments)
    // glowing star: filled with $ 8 S @ 0 up to the tips
    '.:-=+*oaeuS$8$S8$0@',
    RAMP_SOLID, // garland tinsel
  ].map((s) => Uint8Array.from(Array.from(s, (ch) => ch.charCodeAt(0))));
  // extra brightness per material
  const LUM_BOOST = [0, 0.14, 0.2, 0.23, 0.08];
  // where the luminance lands on each ramp: ~2/3 of the foliage
  // cells are thin strokes and the snow is mostly a e n o u, few heavy glyphs;
  // the star's shaded facets get u S $ and its lit ones 8 $ 0 @
  const RAMP_SCALE = [0.88, 0.85, 1, 0.73, 1];
  // per-point jitter of the luminance, so evenly lit areas show a mix of
  // neighbouring glyphs ("$$00o8") instead of a uniform block: the foliage,
  // and the star, whose flat facets would otherwise be blocks of one glyph
  const JITTER = [0.13, 0, 0, 0.16, 0];
  const MAT_GLOW = 3;
  // Star colour = its orange-gold x brightness: STAR_DARK on the facets turned
  // away from the light up to 1 on the lit ones (its darkest cells end up
  // ~0.4-0.55 of the brightest). The highlight blends it towards
  // STAR_SHINE
  const STAR_DARK = 0.4;
  const STAR_LIGHT = 1.13; // diff >= 0.88 (the lit facets) reaches full brightness
  const STAR_SHINE = [255, 214, 110];
  const STAR_SHINE_K = 1.2;
  const MAT_TINSEL = 4;
  const TINSEL_GOLD = [246, 184, 58];

  // Camera: slightly above the tree's middle; the snow disc is seen ~18 deg from
  // above (its depth on screen is 0.30 of its width)
  const CAM = { pos: [0, 2.6, 7.6], target: [0, 1.5, 0] };

  // Character cell height / width: a monospace font 0.6 em wide with
  // line-height 1
  const CELL_ASPECT = 1.67;

  // Depth jump that counts as an edge, in "cell widths" of world distance so
  // coarse grids (phones) are not all outlines
  const THR_SAME_CELLS = 3.2; // inside the same object (foliage clumps, tiers)
  const THR_DIFF_CELLS = 1.1; // between different objects (ornament over tree...)

  const D = 0.7071;
  const NB_DC = [-1, 1, 0, 0, -1, 1, -1, 1];
  const NB_DR = [0, 0, -1, 1, -1, -1, 1, 1];
  const NB_W = [1, 1, 1, 1, D, D, D, D];

  const CH = { pipe: 124, under: 95, dash: 45, slash: 47, back: 92, star: 42, plus: 43, x: 120, dot: 46, caret: 94 };

  function norm3(x, y, z) {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  }

  // Outline character from the direction that points towards the background.
  // pipeA / flatA: how far (deg) from horizontal / vertical that direction can
  // be and still give | or - _ (everything in between is / or \)
  function edgeChar(ex, ey, pipeA = 24, flatA = 24) {
    const a = (Math.atan2(ey, ex) * 180) / Math.PI; // screen space, y down
    const aa = a < 0 ? -a : a;
    if (aa < pipeA || aa > 180 - pipeA) return CH.pipe;
    if (aa > 90 - flatA && aa < 90 + flatA) return a > 0 ? CH.under : CH.dash;
    if (a > 0) return a < 90 ? CH.slash : CH.back;
    return a > -90 ? CH.back : CH.slash;
  }

  const LIGHT = norm3(-0.4, 0.66, 0.66);

  // Tree growth: linear (the height grows ~0.58 of the
  // final size per second) until full size at 79 % of the time, then a small
  // C1-continuous bump that peaks at +2.8 % and settles back to 1
  const GROW_END = 0.79;
  const GROW_BUMP = (1 / GROW_END) * (1 - GROW_END);
  function growCurve(p) {
    if (p < GROW_END) return p / GROW_END;
    const q = (p - GROW_END) / (1 - GROW_END);
    const w = 1 - q;
    return 1 + GROW_BUMP * q * w * w * w;
  }

  // While growing, the width lags behind the height and then overshoots it a
  // little: width/height is 0.5 at 10-17 % of the
  // growth, 0.65 at 30 %, 0.67 at 40 %, 0.72 at 50 % and settles at 0.76
  // (radial factor relative to the height; the egg shape and the clumps add
  // their own width on top in the first frames)
  function growRadial(p) {
    if (p < 0.35) return 0.06 + 1.88 * p;
    if (p < 0.5) return 0.35 + 1.05 * p;
    const u = (p - 0.5) / 0.5, w = 1 - u;
    return 1 + 0.05 * Math.sin(Math.PI * u) - 0.125 * w * w * w;
  }

  // Size of the foliage clumps when the tree starts growing (relative to their
  // final size); they reach full size together with the tree
  const CLUMP_MIN = 0.25;

  // The first frames of the tree are a rounded "egg" (round top,
  // widest at ~60 % of the height) that turns into the cone between 10 % and
  // 65 % of the growth. eggFactor: radial stretch that turns the cone profile
  // r = h * rBase into that egg, for h = 0 (apex) .. 1 (base)
  function eggFactor(h) {
    const e = (h - 0.56) / 0.52;
    const re = 1.35 * Math.sqrt(Math.max(0, 1 - e * e));
    return re / Math.max(h, 0.06);
  }
  function eggMix(p) {
    const u = Math.min(1, Math.max(0, (p - 0.1) / 0.55));
    return 1 - u * u * (3 - 2 * u); // 1 = egg, 0 = cone
  }

  // Pop with overshoot; c1 = 1.70158 is the classic easeOutBack (+10 %)
  function easeOutBack(p, c1) {
    const q = p - 1;
    return 1 + (c1 + 1) * q * q * q + c1 * q * q;
  }

  // ------------------------------------------------------------ WebGL painter

  const VS = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uCells;
uniform sampler2D uAtlas;
uniform vec2 uGrid;      // cols, rows
uniform vec2 uCell;      // cell size in device px
uniform vec2 uOrigin;    // grid top-left in device px
uniform float uHeight;   // drawing buffer height
uniform vec2 uAtlasSize; // atlas size in px
void main() {
  vec2 p = vec2(gl_FragCoord.x - 0.5, uHeight - gl_FragCoord.y - 0.5) - uOrigin;
  vec2 cell = floor(p / uCell);
  if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= uGrid.x || cell.y >= uGrid.y) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec4 c = texture2D(uCells, (cell + 0.5) / uGrid);
  float g = floor(c.a * 255.0 + 0.5);
  if (g < 32.5) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  g -= 32.0;
  vec2 inCell = p - cell * uCell;
  vec2 texel = vec2(mod(g, 16.0), floor(g / 16.0)) * uCell + inCell + 0.5;
  float m = texture2D(uAtlas, texel / uAtlasSize).a;
  gl_FragColor = vec4(c.rgb * m, 1.0);
}`;

  class GLPainter {
    constructor(canvas) {
      // the drawing buffer is not preserved: the glow layer copies the canvas
      // in the same frame, right after it is painted
      const opts = { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false };
      const gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
      if (!gl) throw new Error('WebGL not available');
      this.gl = gl;
      this.lost = false;
      this.r = null;
      this._init();

      // The browser can drop the GPU context (phones switching apps, laptops
      // switching graphics cards). Ask for it back and rebuild everything,
      // instead of leaving the canvas black until the page is reloaded
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.lost = true;
      });
      canvas.addEventListener('webglcontextrestored', () => {
        this._init();
        this.lost = false;
        if (this.r) this.setup(this.r);
      });
    }

    // Shader program, full-screen triangle and textures
    _init() {
      const gl = this.gl;
      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      this.prog = prog;

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      this.u = {};
      for (const n of ['uCells', 'uAtlas', 'uGrid', 'uCell', 'uOrigin', 'uHeight', 'uAtlasSize']) {
        this.u[n] = gl.getUniformLocation(prog, n);
      }
      this.cellsTex = this._tex(0);
      this.atlasTex = this._tex(1);
      gl.uniform1i(this.u.uCells, 0);
      gl.uniform1i(this.u.uAtlas, 1);
    }

    _tex(unit) {
      const gl = this.gl;
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }

    setup(r) {
      this.r = r;
      if (this.lost) return; // done again when the context comes back
      const gl = this.gl;
      // glyph atlas: printable ASCII in a 16 x 6 grid of cells, white on transparent
      const atlas = document.createElement('canvas');
      atlas.width = r.cwDev * 16;
      atlas.height = r.chDev * 6;
      const a = atlas.getContext('2d');
      a.fillStyle = '#fff';
      a.font = r.fontDev;
      a.textBaseline = 'middle';
      a.textAlign = 'center';
      for (let i = 0; i < 95; i++) {
        const col = i % 16, row = (i / 16) | 0;
        // fonts wider than the cell (over 0.6 em) are squeezed horizontally
        a.setTransform(r.glyphSX, 0, 0, 1, col * r.cwDev + r.cwDev / 2, row * r.chDev + r.chDev / 2);
        a.fillText(String.fromCharCode(32 + i), 0, 0);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.cellsTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, r.cols, r.rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      gl.viewport(0, 0, r.canvas.width, r.canvas.height);
      gl.uniform2f(this.u.uGrid, r.cols, r.rows);
      gl.uniform2f(this.u.uCell, r.cwDev, r.chDev);
      gl.uniform2f(this.u.uOrigin, r.offXDev, r.offYDev);
      gl.uniform1f(this.u.uHeight, r.canvas.height);
      gl.uniform2f(this.u.uAtlasSize, atlas.width, atlas.height);
    }

    paint(r) {
      if (this.lost) return;
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.cellsTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, r.cols, r.rows, gl.RGBA, gl.UNSIGNED_BYTE, r.cells);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  // ------------------------------------------------------- Canvas 2D fallback

  class TextPainter {
    constructor(canvas) {
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.colorStr = new Map();
      this.charStr = [];
      for (let i = 0; i < 128; i++) this.charStr.push(String.fromCharCode(i));
      this.order = null;
    }

    setup(r) {
      this.order = new Uint32Array(r.cols * r.rows);
    }

    paint(r) {
      const ctx = this.ctx;
      const cells = r.cells, cols = r.cols, N = cols * r.rows;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, r.canvas.width, r.canvas.height);
      const sx = r.glyphSX;
      ctx.setTransform(sx, 0, 0, 1, 0, 0);
      ctx.font = r.fontDev;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      // batch by colour (5 bits per channel) to limit fillStyle changes
      const order = this.order;
      let m = 0;
      for (let k = 0; k < N; k++) {
        const o = k * 4;
        if (cells[o + 3] > 32) order[m++] = (((cells[o] >> 3) << 10) | ((cells[o + 1] >> 3) << 5) | (cells[o + 2] >> 3)) * 65536 + k;
      }
      const list = order.subarray(0, m).sort();
      let lastKey = -1;
      for (let j = 0; j < m; j++) {
        const v = list[j];
        const key = v >>> 16, k = v & 0xffff;
        if (key !== lastKey) {
          lastKey = key;
          let s = this.colorStr.get(key);
          if (!s) {
            s = `rgb(${((key >> 10) & 31) * 8.23 | 0},${((key >> 5) & 31) * 8.23 | 0},${(key & 31) * 8.23 | 0})`;
            this.colorStr.set(key, s);
          }
          ctx.fillStyle = s;
        }
        const row = (k / cols) | 0, col = k - row * cols;
        ctx.fillText(this.charStr[cells[k * 4 + 3]], (r.offXDev + (col + 0.5) * r.cwDev) / sx, r.offYDev + (row + 0.5) * r.chDev);
      }
    }
  }

  // ----------------------------------------------------------------- renderer

  class AsciiRenderer {
    constructor(canvas, glowCanvas) {
      this.canvas = canvas;
      this.glow = glowCanvas || null;
      this.gctx = glowCanvas ? glowCanvas.getContext('2d') : null;
      this.glowOn = true;
      try {
        this.painter = new GLPainter(canvas);
        this.mode = 'webgl';
      } catch (e) {
        this.painter = new TextPainter(canvas);
        this.mode = 'canvas2d';
      }
    }

    resize(cssW, cssH, dpr) {
      dpr = Math.min(Math.max(dpr || 1, 1), 2);
      this.cssW = cssW;
      this.cssH = cssH;
      // ~92 rows on landscape screens, smaller cells on narrow (phone) screens
      const cellH = Math.max(4.5, Math.min(22, Math.min(cssH / 92, cssW / 68)));
      const fontDevPx = Math.max(6, Math.round(cellH * 0.98 * dpr));
      this.fontDev = `${fontDevPx}px ${FONT_STACK}`;

      const m = document.createElement('canvas').getContext('2d');
      m.font = this.fontDev;
      // integer device-pixel cells keep every glyph crisp; glyphs wider than
      // the cell (fonts over 0.6 em) are squeezed to fit
      this.chDev = Math.max(6, Math.round(cellH * dpr));
      this.cwDev = Math.max(3, Math.round(this.chDev / CELL_ASPECT));
      this.glyphSX = Math.min(1, this.cwDev / m.measureText('M').width);

      const W = Math.round(cssW * dpr), H = Math.round(cssH * dpr);
      this.canvas.width = W;
      this.canvas.height = H;
      this.canvas.style.width = cssW + 'px';
      this.canvas.style.height = cssH + 'px';

      this.cellW = this.cwDev / dpr;
      this.cellH = this.chDev / dpr;
      this.aspect = this.chDev / this.cwDev;
      this.cols = Math.max(20, Math.floor(W / this.cwDev));
      this.rows = Math.max(12, Math.floor(H / this.chDev));
      if (this.cols * this.rows > 65000) this.rows = Math.floor(65000 / this.cols);
      this.offXDev = Math.floor((W - this.cols * this.cwDev) / 2);
      this.offYDev = Math.floor((H - this.rows * this.chDev) / 2);

      const N = this.cols * this.rows;
      this.depth = new Float32Array(N);
      this.idx = new Int32Array(N);
      this.fade = new Float32Array(N);
      this.cells = new Uint8Array(N * 4);

      if (this.glow) {
        // half resolution is plenty for a blurred bloom layer
        this.glow.width = Math.max(1, Math.round(cssW / 2));
        this.glow.height = Math.max(1, Math.round(cssH / 2));
        this.glow.style.width = cssW + 'px';
        this.glow.style.height = cssH + 'px';
      }
      this.painter.setup(this);
      this._setupCamera();
    }

    _setupCamera() {
      const [px, py, pz] = CAM.pos;
      const [tx, ty, tz] = CAM.target;
      const f = norm3(tx - px, ty - py, tz - pz);
      const r = norm3(-f[2], 0, f[0]); // forward x world-up
      const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
      this.cam = { p: CAM.pos, f, r, u };
      // Blinn half vector (view direction approximated as -forward)
      this.half = norm3(LIGHT[0] - f[0], LIGHT[1] - f[1], LIGHT[2] - f[2]);

      // Fit the finished scene inside the grid
      let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
      for (const [x, y, z] of XM.sceneBounds()) {
        const dx = x - px, dy = y - py, dz = z - pz;
        const cz = dx * f[0] + dy * f[1] + dz * f[2];
        const uu = (dx * r[0] + dy * r[1] + dz * r[2]) / cz;
        const vv = (dx * u[0] + dy * u[1] + dz * u[2]) / cz;
        uMin = Math.min(uMin, uu); uMax = Math.max(uMax, uu);
        vMin = Math.min(vMin, vv); vMax = Math.max(vMax, vv);
      }
      // the scene fills the height, with a small margin above
      // the star and the snow disc almost touching the bottom edge
      const F = Math.min((this.cols * 0.94) / (uMax - uMin), (this.rows * 0.93 * this.aspect) / (vMax - vMin));
      this.F = F;
      this.Fy = F / this.aspect;
      this.col0 = this.cols / 2 - (F * (uMin + uMax)) / 2;
      const free = this.rows - this.Fy * (vMax - vMin);
      const top = Math.max(free * 0.5, Math.min(free, this.rows * 0.06));
      this.row0 = top + this.Fy * vMax;
      this.worldPerCol = Math.hypot(tx - px, ty - py, tz - pz) / F;
      this.thrSame = THR_SAME_CELLS * this.worldPerCol;
      this.thrDiff = THR_DIFF_CELLS * this.worldPerCol;
    }

    // Point spacing that leaves no holes at the current grid resolution
    idealSpacing() {
      return Math.max(0.011, Math.min(0.06, this.worldPerCol * 0.72));
    }

    render(P, t, yaw, snow, clock) {
      const cols = this.cols, rows = this.rows, N = cols * rows;
      const depth = this.depth, idx = this.idx, fade = this.fade;
      depth.fill(1e9);
      idx.fill(-1);

      const cam = this.cam;
      const cpx = cam.p[0], cpy = cam.p[1], cpz = cam.p[2];
      const fx = cam.f[0], fy = cam.f[1], fz = cam.f[2];
      const rx = cam.r[0], rz = cam.r[2];
      const ux = cam.u[0], uy = cam.u[1], uz = cam.u[2];
      const F = this.F, Fy = this.Fy, c0 = this.col0, r0 = this.row0;
      const thrSame = this.thrSame, thrDiff = this.thrDiff;
      const cosY = Math.cos(yaw), sinY = Math.sin(yaw);

      const px = P.px, py = P.py, pz = P.pz, nx = P.nx, ny = P.ny, nz = P.nz;
      const lx = P.lx, ly = P.ly, lz = P.lz;
      const treeHInv = 1 / (XM.TREE.yTop - XM.TREE.yBot);
      const grp = P.grp, del = P.delay, obj = P.obj;
      const gT0 = P.gT0, gDur = P.gDur, gKind = P.gKind, gRot = P.gRot;
      const gAx = P.gAx, gAy = P.gAy, gAz = P.gAz, gBack = P.gBack;

      // ---- 1. project points into the z-buffer
      for (let i = 0, n = P.n; i < n; i++) {
        const g = grp[i];
        const lt = t - gT0[g] - del[i];
        if (lt < 0) continue;
        let x = px[i], y = py[i], z = pz[i];
        let fd = 1;
        const dur = gDur[g];
        if (lt < dur) {
          const p = lt / dur;
          const kind = gKind[g];
          let s = 1, sr = 1;
          if (kind === 0) {
            s = growCurve(p); sr = s * growRadial(p);
            // clump centres follow the tree, the clumps themselves start at
            // CLUMP_MIN of their size: a lumpy blob that turns into the cone
            const ax = gAx[g], ay = gAy[g], az = gAz[g];
            const kc = CLUMP_MIN + (1 - CLUMP_MIN) * Math.min(1, s);
            const ox = lx[i], oy = ly[i], oz = lz[i];
            let rs = sr;
            const em = eggMix(p);
            if (em > 0) {
              const h = (ay - (y - oy)) * treeHInv;
              if (h > 0 && h < 1.05) rs *= 1 + (eggFactor(h) - 1) * em;
            }
            x = ax + (x - ox - ax) * rs + ox * kc;
            y = ay + (y - oy - ay) * s + oy * kc;
            z = az + (z - oz - az) * rs + oz * kc;
          } else if (kind === 1) {
            s = easeOutBack(p, gBack[g]); sr = s;
            if (s !== 1) {
              const ax = gAx[g], ay = gAy[g], az = gAz[g];
              x = ax + (x - ax) * s;
              y = ay + (y - ay) * s;
              z = az + (z - az) * s;
            }
          }
          // short fade-in: things show at full brightness almost from
          // their first frame
          fd = lt * 12;
          if (fd > 1) fd = 1;
        }
        let wnx = nx[i], wnz = nz[i];
        if (gRot[g] === 1) {
          const xr = x * cosY + z * sinY;
          z = z * cosY - x * sinY;
          x = xr;
          const nr = wnx * cosY + wnz * sinY;
          wnz = wnz * cosY - wnx * sinY;
          wnx = nr;
        }
        // back-face culling (normal pointing away from the camera)
        if (wnx * fx + ny[i] * fy + wnz * fz > 0.35) continue;

        const dx = x - cpx, dy = y - cpy, dz = z - cpz;
        const cz = dx * fx + dy * fy + dz * fz;
        if (cz < 0.3) continue;
        const inv = 1 / cz;
        const col = Math.floor(c0 + F * (dx * rx + dz * rz) * inv);
        if (col < 0 || col >= cols) continue;
        const row = Math.floor(r0 - Fy * (dx * ux + dy * uy + dz * uz) * inv);
        if (row < 0 || row >= rows) continue;
        const k = row * cols + col;
        if (cz < depth[k]) {
          depth[k] = cz;
          idx[k] = i;
          fade[k] = fd;
        }
      }

      // ---- 2. fill single-cell holes left by the point sampling
      for (let row = 0; row < rows; row++) {
        const base = row * cols;
        for (let col = 1; col < cols - 1; col++) {
          const k = base + col;
          if (idx[k] !== -1) continue;
          const a = idx[k - 1], b = idx[k + 1];
          if (a >= 0 && b >= 0 && obj[a] === obj[b] && Math.abs(depth[k - 1] - depth[k + 1]) < thrSame) {
            idx[k] = a; depth[k] = (depth[k - 1] + depth[k + 1]) * 0.5; fade[k] = fade[k - 1];
          }
        }
      }
      for (let row = 1; row < rows - 1; row++) {
        const base = row * cols;
        for (let col = 0; col < cols; col++) {
          const k = base + col;
          if (idx[k] !== -1) continue;
          const a = idx[k - cols], b = idx[k + cols];
          if (a >= 0 && b >= 0 && obj[a] === obj[b] && Math.abs(depth[k - cols] - depth[k + cols]) < thrSame) {
            idx[k] = a; depth[k] = (depth[k - cols] + depth[k + cols]) * 0.5; fade[k] = fade[k - cols];
          }
        }
      }

      // ---- 3. snow flakes (only where nothing nearer is drawn); the whole
      // snowfall switches on at once shortly after the page starts
      if (snow && t >= XM.TIMELINE.snow) {
        const sx = snow.x, sy = snow.y, sz = snow.z;
        for (let j = 0, n = snow.n; j < n; j++) {
          const cz = sz[j];
          const col = Math.floor(c0 + (F * sx[j]) / cz);
          if (col < 0 || col >= cols) continue;
          const row = Math.floor(r0 - (Fy * sy[j]) / cz);
          if (row < 0 || row >= rows) continue;
          const k = row * cols + col;
          if (cz < depth[k]) {
            depth[k] = cz;
            idx[k] = -2 - j;
          }
        }
      }

      // ---- 4. shade, choose characters, detect edges -> RGBA cell buffer
      const cells = this.cells;
      cells.fill(0);
      const cr = P.cr, cg = P.cg, cb = P.cb, spec = P.spec, mat = P.mat;
      const Lx = LIGHT[0], Ly = LIGHT[1], Lz = LIGHT[2];
      const Hx = this.half[0], Hy = this.half[1], Hz = this.half[2];
      const cw = this.cwDev, chh = this.chDev;

      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const k = row * cols + col;
          const i = idx[k];
          if (i === -1) continue;
          const o4 = k * 4;
          if (i < -1) {
            // snow flake: character and brightness from its depth
            const j = -2 - i;
            const z = snow.z[j];
            let br = 1.25 - z / 11;
            br = br < 0.32 ? 0.32 : br > 1 ? 1 : br;
            br *= 0.82 + 0.18 * Math.sin(clock * 3 + snow.phase[j] * 7);
            cells[o4] = 235 * br;
            cells[o4 + 1] = 244 * br;
            cells[o4 + 2] = 255 * br;
            cells[o4 + 3] = z < 4.6 ? CH.star : z < 7.2 ? (snow.phase[j] > 3.1 ? CH.x : CH.plus) : CH.dot;
            continue;
          }

          const d = depth[k];
          const o = obj[i];
          const m = mat[i];
          // the foliage has no outline against the background:
          // its silhouette is just the ragged edge of the clumps
          const bgEdge = m !== 0;
          // the star is outlined only where something touches a side of the
          // cell (corners still set the direction): a single line of / \ | -
          // around a star filled up to its tips, instead of a
          // double outline on its narrow points
          const glow = m === MAT_GLOW;

          // edges: second difference of depth in the 8-neighbourhood, so tilted
          // planes (the ground seen from the side) are not outlined
          let ex = 0, ey = 0, sides = 0;
          for (let q = 0; q < 8; q++) {
            const dc = NB_DC[q], dr = NB_DR[q];
            const cc = col + dc, rr = row + dr;
            let dn = 1e9, same = false;
            if (cc >= 0 && cc < cols && rr >= 0 && rr < rows) {
              const kk = rr * cols + cc;
              const j = idx[kk];
              if (j < -1) continue; // snow flake: unknown, ignore
              if (j >= 0) {
                dn = depth[kk];
                same = obj[j] === o;
              } else if (!bgEdge) continue;
            } else if (!bgEdge) continue;
            let slope = 0;
            const oc = col - dc, orr = row - dr;
            if (oc >= 0 && oc < cols && orr >= 0 && orr < rows) {
              const ko = orr * cols + oc;
              const jo = idx[ko];
              if (jo >= 0 && obj[jo] === o) slope = d - depth[ko];
            }
            if (dn - d - slope > (same ? thrSame : thrDiff)) {
              ex += dc * NB_W[q] * cw;
              ey += dr * NB_W[q] * chh;
              if (q < 4) sides |= 1 << q; // left, right, up, down
            }
          }
          if (glow && sides === 0) ex = ey = 0; // only a corner: keep it filled

          // lighting with the (possibly rotated) normal
          let wx = nx[i], wz = nz[i];
          const wy = ny[i];
          if (gRot[grp[i]] === 1) {
            const t1 = wx * cosY + wz * sinY;
            wz = wz * cosY - wx * sinY;
            wx = t1;
          }
          let diff = wx * Lx + wy * Ly + wz * Lz;
          if (diff < 0) diff = 0;
          let sh = wx * Hx + wy * Hy + wz * Hz;
          if (sh > 0) {
            sh *= sh; sh *= sh; sh *= sh; sh *= sh; sh *= sh; // ^32
            sh *= spec[i] / 255;
          } else sh = 0;
          // fairly flat lighting, so the foliage is evenly bright
          const lum = 0.26 + 0.74 * diff + LUM_BOOST[m];
          const fd = fade[k];

          let shade;
          if (ex * ex + ey * ey > 1e-6) {
            // the star's slanted sides are / and \ up to the tips, and its
            // very top, open on the left, right and above, is ^
            cells[o4 + 3] = !glow ? edgeChar(ex, ey) : (sides & 7) === 7 ? CH.caret : edgeChar(ex, ey, 14, 12);
            shade = (0.5 + 0.75 * lum) * fd;
          } else {
            const ramp = RAMPS[m];
            let li = (lum + sh) * (0.45 + 0.55 * fd) * RAMP_SCALE[m];
            const jt = JITTER[m];
            if (jt) li += (((Math.imul(i, 2654435761) >>> 24) / 255) - 0.5) * jt;
            if (li < 0) li = 0;
            if (li > 1) li = 1;
            cells[o4 + 3] = ramp[Math.round(li * (ramp.length - 1))];
            shade = (0.3 + 0.9 * lum) * fd;
          }
          const hl = sh * 255 * fd;
          let r0 = cr[i], g0 = cg[i], b0 = cb[i];
          if (m === MAT_TINSEL) {
            // red where the rope faces the camera, gold where it is seen
            // edge-on at the sides of the tree
            const ax = wx < 0 ? -wx : wx, az = wz < 0 ? -wz : wz;
            let gq = (ax / (ax + az + 1e-3) - 0.5) * 3.3;
            gq = gq < 0 ? 0 : gq > 1 ? 1 : gq;
            r0 += (TINSEL_GOLD[0] - r0) * gq;
            g0 += (TINSEL_GOLD[1] - g0) * gq;
            b0 += (TINSEL_GOLD[2] - b0) * gq;
          }
          let R = r0 * shade + hl, G = g0 * shade + hl, B = b0 * shade + hl;
          if (m === MAT_GLOW) {
            // Faceted gold lit by the same light as the rest of the tree: each
            // point of the star has a bright half and a shaded amber half. Only
            // the brightness changes, never the hue (letting each channel clip
            // on its own turned it lemon yellow), and the highlight shines
            // towards a paler gold
            let k = STAR_DARK + (1 - STAR_DARK) * diff * STAR_LIGHT;
            k = (k > 1 ? 1 : k) * fd;
            R = r0 * k; G = g0 * k; B = b0 * k;
            let hs = sh * STAR_SHINE_K * fd;
            if (hs > 1) hs = 1;
            R += (STAR_SHINE[0] - R) * hs;
            G += (STAR_SHINE[1] - G) * hs;
            B += (STAR_SHINE[2] - B) * hs;
          }
          cells[o4] = R > 255 ? 255 : R;
          cells[o4 + 1] = G > 255 ? 255 : G;
          cells[o4 + 2] = B > 255 ? 255 : B;
        }
      }

      // ---- 5. paint
      this.painter.paint(this);
      if (this.gctx && this.glowOn) {
        this.gctx.globalCompositeOperation = 'copy';
        this.gctx.drawImage(this.canvas, 0, 0, this.glow.width, this.glow.height);
      }
    }

    // Point drawn at a screen position (CSS px) in the last frame, or -1.
    // Looks at the cell under the pointer first, then at the cells around it
    // (gaps between glyphs, snow flakes in front)
    pick(x, y) {
      if (!this.idx || !this.cssW) return -1;
      const dpr = this.canvas.width / this.cssW;
      const col = Math.floor((x * dpr - this.offXDev) / this.cwDev);
      const row = Math.floor((y * dpr - this.offYDev) / this.chDev);
      for (let ring = 0; ring <= 1; ring++) {
        for (let dr = -ring; dr <= ring; dr++) {
          for (let dc = -ring; dc <= ring; dc++) {
            if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
            const c = col + dc, r = row + dr;
            if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
            const i = this.idx[r * this.cols + c];
            if (i >= 0) return i;
          }
        }
      }
      return -1;
    }

    setGlow(on) {
      this.glowOn = on;
      if (this.glow) this.glow.style.display = on ? '' : 'none';
    }

    // Visible area at a given camera depth, in camera-space units
    frustum(cz) {
      return {
        x0: ((0 - this.col0) / this.F) * cz,
        x1: ((this.cols - this.col0) / this.F) * cz,
        y0: ((this.row0 - this.rows) / this.Fy) * cz,
        y1: (this.row0 / this.Fy) * cz,
      };
    }
  }

  // Falling snow, stored directly in camera space
  class Snow {
    constructor() {
      this.n = 0;
    }

    reset(renderer, rnd = Math.random) {
      const n = Math.max(120, Math.min(800, Math.round((renderer.cols * renderer.rows) / 48)));
      this.n = n;
      this.x = new Float32Array(n);
      this.y = new Float32Array(n);
      this.z = new Float32Array(n);
      this.v = new Float32Array(n);
      this.phase = new Float32Array(n);
      for (let j = 0; j < n; j++) this._spawn(renderer, j, rnd, false);
    }

    _spawn(renderer, j, rnd, atTop) {
      const z = 2.4 + rnd() * 10.5;
      const fr = renderer.frustum(z);
      this.z[j] = z;
      this.x[j] = fr.x0 + rnd() * (fr.x1 - fr.x0);
      this.y[j] = atTop ? fr.y1 + rnd() * 0.2 : fr.y0 + rnd() * (fr.y1 - fr.y0);
      // median fall speed ~0.3 tree heights per second
      this.v[j] = 0.45 + rnd() * 0.55;
      this.phase[j] = rnd() * Math.PI * 2;
    }

    update(dt, renderer, clock) {
      const bottom = (renderer.row0 - renderer.rows) / renderer.Fy;
      for (let j = 0; j < this.n; j++) {
        this.y[j] -= this.v[j] * dt;
        this.x[j] += Math.sin(clock * 0.9 + this.phase[j]) * 0.08 * dt;
        if (this.y[j] < bottom * this.z[j]) this._spawn(renderer, j, Math.random, true);
      }
    }
  }

  XM.AsciiRenderer = AsciiRenderer;
  XM.Snow = Snow;
})(window);
