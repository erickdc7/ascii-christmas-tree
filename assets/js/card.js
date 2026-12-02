/*
 * card.js
 * Christmas card drawn with ASCII characters, opened by clicking the tree.
 * The animation keeps running behind it; a click outside the card, the [x]
 * or Escape closes it.
 */
(function (global) {
  'use strict';

  const XM = (global.XM = global.XM || {});

  const MESSAGE = {
    greeting: 'Para ti:',
    body:
      'Que esta Navidad llene tu hogar de alegría, tu corazón de paz y tus días de ' +
      'momentos especiales. Gracias por cada momento compartido. Que el nuevo año ' +
      'llegue con mucha salud, nuevos sueños y motivos para sonreír. ¡Felices fiestas!',
    closing: 'Con cariño,',
    signature: '-- Erick',
  };

  const IW = 52; // inner width of the frame, in characters
  const TW = IW - 4; // text width (2 spaces of margin on each side)

  // "small" banner letters, 4 rows each
  const FONT = {
    F: [' ___ ', '| __|', '| _| ', '|_|  '],
    E: [' ___ ', '| __|', '| _| ', '|___|'],
    L: [' _    ', '| |   ', '| |__ ', '|____|'],
    I: [' ___ ', '|_ _|', ' | | ', '|___|'],
    Z: [' ____', '|_  /', ' / / ', '/___|'],
    N: [' _  _ ', '| \\| |', '| .` |', '|_|\\_|'],
    A: ['   _   ', '  /_\\  ', ' / _ \\ ', '/_/ \\_\\'],
    V: ['__   __', '\\ \\ / /', ' \\ V / ', '  \\_/  '],
    D: [' ___  ', '|   \\ ', '| |) |', '|___/ '],
  };

  function banner(word) {
    return [0, 1, 2, 3].map((r) => Array.from(word, (ch) => FONT[ch][r]).join(' '));
  }

  function wrap(text, width) {
    const lines = [];
    let line = '';
    for (const w of text.split(/\s+/)) {
      if (line && line.length + 1 + w.length > width) {
        lines.push(line);
        line = w;
      } else line = line ? line + ' ' + w : w;
    }
    if (line) lines.push(line);
    return lines;
  }

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const span = (text, cls) => (cls ? `<span class="${cls}">${esc(text)}</span>` : esc(text));

  // A row of sky: stars that twinkle at different times
  function sky(seed) {
    const segs = [];
    let x = 0;
    const marks = ['*', '.', '+', '.', '*', '.', '+', '*'];
    let k = seed;
    while (x < IW) {
      const gap = 3 + ((k * 7) % 6);
      const n = Math.min(gap, IW - x);
      segs.push([' '.repeat(n)]);
      x += n;
      if (x >= IW) break;
      const ch = marks[k % marks.length];
      segs.push([ch, ch === '.' ? 'c-dim' : 'c-star', `--tw:${((k * 0.37) % 2).toFixed(2)}s`]);
      x += 1;
      k += 1;
    }
    return segs;
  }

  // A garland of tinsel with coloured balls
  function garland() {
    const balls = ['c-gold', 'c-blue', 'c-red', 'c-pink', 'c-gold', 'c-orange'];
    const segs = [['  ']];
    for (let i = 0; i < TW; i++) {
      if (i % 6 === 2) segs.push(['o', balls[((i / 6) | 0) % balls.length]]);
      else segs.push([i % 2 ? '~' : '-', 'c-tinsel']);
    }
    segs.push(['  ']);
    return segs;
  }

  function buildArt() {
    const rows = []; // each row: list of [text, class, style]
    const center = (text, cls) => {
      const l = Math.floor((IW - text.length) / 2);
      return [[' '.repeat(l)], [text, cls], [' '.repeat(IW - l - text.length)]];
    };
    const text = (t, cls = 'c-text', align = 'left') => {
      const pad = TW - t.length;
      return align === 'right'
        ? [['  ' + ' '.repeat(pad)], [t, cls], ['  ']]
        : [['  '], [t, cls], [' '.repeat(pad + 2)]];
    };
    const blank = () => [[' '.repeat(IW)]];

    rows.push(sky(1));
    rows.push(blank());
    banner('FELIZ').forEach((l) => rows.push(center(l, 'c-feliz')));
    rows.push(blank());
    banner('NAVIDAD').forEach((l) => rows.push(center(l, 'c-navidad')));
    rows.push(blank());
    rows.push(garland());
    rows.push(blank());
    rows.push(text(MESSAGE.greeting, 'c-text'));
    rows.push(blank());
    wrap(MESSAGE.body, TW).forEach((l) => rows.push(text(l)));
    rows.push(blank());

    // closing: a tiny tree on the left, the signature on the right
    const tree = [
      [['    '], ['*', 'c-star', '--tw:0.4s']],
      [['   '], ['/', 'c-green'], ['.', 'c-dim'], ['\\', 'c-green']],
      [['  '], ['/', 'c-green'], ['.', 'c-dim'], ['o', 'c-red'], ['.', 'c-dim'], ['\\', 'c-green']],
      [[' '], ['/', 'c-green'], ['o', 'c-gold'], ['...', 'c-dim'], ['o', 'c-blue'], ['\\', 'c-green']],
      [['   '], ['[_]', 'c-trunk']],
    ];
    const sign = [null, MESSAGE.closing, MESSAGE.signature, null, null];
    tree.forEach((segs, r) => {
      const used = segs.reduce((n, s) => n + s[0].length, 0);
      const row = [['  '], ...segs];
      const s = sign[r];
      if (s) {
        row.push([' '.repeat(TW - used - s.length)], [s, r === 2 ? 'c-sign' : 'c-text'], ['  ']);
      } else row.push([' '.repeat(TW - used + 2)]);
      rows.push(row);
    });
    rows.push(sky(4));

    // frame
    const top = '.' + '-'.repeat(IW) + '.';
    const bottom = "'" + '-'.repeat(IW) + "'";
    const out = [];
    const line = (html, n) => `<span class="ln" style="--d:${n * 22}ms">${html}</span>`;
    out.push(line(span(top, 'c-frame'), 0));
    rows.forEach((segs, n) => {
      const inner = segs
        .map(([t, cls, style]) => (style ? `<span class="${cls}" style="${style}">${esc(t)}</span>` : span(t, cls)))
        .join('');
      out.push(line(span('|', 'c-frame') + inner + span('|', 'c-frame'), n + 1));
    });
    out.push(line(span(bottom, 'c-frame'), rows.length + 1));
    return out.join('\n');
  }

  const dialog = document.getElementById('card');
  const art = dialog.querySelector('.card-art');
  const closeBtn = dialog.querySelector('.card-x');
  const plain = document.getElementById('card-text');

  art.innerHTML = buildArt();
  plain.innerHTML = [MESSAGE.greeting, MESSAGE.body, MESSAGE.closing + ' ' + MESSAGE.signature.replace(/^-+\s*/, '')]
    .map((p) => `<p>${esc(p)}</p>`)
    .join('');

  let closing = 0;

  function open() {
    if (dialog.open) return;
    clearTimeout(closing);
    dialog.classList.remove('closing');
    dialog.showModal();
  }

  function close() {
    if (!dialog.open || dialog.classList.contains('closing')) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      dialog.close();
      return;
    }
    dialog.classList.add('closing');
    closing = setTimeout(() => {
      dialog.classList.remove('closing');
      dialog.close();
    }, 160);
  }

  // the dialog box is exactly the card, so a click whose target is the
  // dialog itself landed on the backdrop, outside the card
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  closeBtn.addEventListener('click', close);
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault(); // Escape: close with the same short animation
    close();
  });

  XM.card = { open, close, isOpen: () => dialog.open };
})(window);
