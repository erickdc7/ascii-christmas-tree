/*
 * main.js
 * Animation loop, timeline clock, resizing, and the click on the tree that
 * opens the Christmas card. The animation always starts from the beginning
 * when the page loads (reload the page to watch it again).
 */
(function () {
  'use strict';

  const XM = window.XM;
  const canvas = document.getElementById('ascii');
  const glowCanvas = document.getElementById('glow');

  const renderer = new XM.AsciiRenderer(canvas, glowCanvas);
  const snow = new XM.Snow();

  // Rotation speed: 0.49 rad/s, a turn every ~13 s
  const OMEGA = 0.49;
  const YAW0 = -0.5;

  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let cloud = null;
  let cloudSpacing = 0;
  let t = reduceMotion ? XM.TIMELINE.end : 0;
  let paused = false; // only used from the console (XM.pause) for debugging
  let last = performance.now();

  function layout() {
    renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
    const sp = renderer.idealSpacing();
    if (!cloud || Math.abs(sp - cloudSpacing) / cloudSpacing > 0.2) {
      cloud = XM.buildScene(sp);
      cloudSpacing = sp;
    }
    snow.reset(renderer);
  }

  // On 120/144 Hz screens draw every other refresh (60-72 fps): the animation
  // is driven by time, so it looks the same with half the work. Screens up to
  // ~100 Hz (60, 75, 90 Hz) still draw on every refresh
  const MIN_FRAME_MS = 9.2; // between 120 Hz (8.3 ms) and 100 Hz (10 ms)

  function frame(now) {
    requestAnimationFrame(frame);
    if (now - last < MIN_FRAME_MS) return;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    const clock = now / 1000;
    if (!paused) {
      t += dt;
      snow.update(reduceMotion ? dt * 0.4 : dt, renderer, clock);
    }
    const speed = reduceMotion ? OMEGA * 0.4 : OMEGA;
    renderer.render(cloud, t, YAW0 + speed * t, snow, clock);
  }

  // Console helpers for inspecting a given moment while developing:
  // XM.seek(8); XM.pause(); XM.bench(); XM.stats()
  XM.seek = (s) => { t = s; };
  XM.pause = (on = true) => { paused = on; };
  XM.stats = () => ({ mode: renderer.mode, points: cloud.n, cols: renderer.cols, rows: renderer.rows });
  // Average cost of one frame in ms
  XM.bench = (frames = 60) => {
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) renderer.render(cloud, t + i / 60, YAW0 + OMEGA * (t + i / 60), snow, t);
    return (performance.now() - t0) / frames;
  };

  // ---- the tree is clickable: it opens the Christmas card
  const overTree = (e) => {
    if (!cloud) return false;
    const i = renderer.pick(e.clientX, e.clientY);
    return i >= 0 && cloud.isTree(i);
  };

  canvas.addEventListener('click', (e) => {
    if (overTree(e)) XM.card.open();
  });

  // pointer cursor while hovering the tree (mouse only)
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    canvas.style.cursor = overTree(e) ? 'pointer' : '';
  }, { passive: true });

  document.getElementById('open-card').addEventListener('click', () => XM.card.open());

  // G toggles the soft bloom layer
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || XM.card.isOpen()) return;
    if (e.key.toLowerCase() === 'g') {
      renderer.setGlow(!renderer.glowOn);
    }
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(layout, 120);
  });

  const start = () => {
    layout();
    last = performance.now();
    requestAnimationFrame(frame);
  };

  // Wait for web fonts (if any) so the character width is measured correctly
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(start);
  else start();
})();
