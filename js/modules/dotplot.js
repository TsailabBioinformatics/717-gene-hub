// Route: #/dotplot -- whole-genome dot plots from the GENESPACE syntenic anchors.
//
// Three comparisons: HAP1 against HAP2, and each haplotype against P. trichocarpa. Each dot is
// one anchor: a 717 gene (across) and its syntenic partner (up), both at their gene starts.
//
//   #/dotplot?pair=hap1-ptr                 every chromosome against every chromosome
//   #/dotplot?pair=hap1-ptr&chr=Chr05       one 717 chromosome against its partners
//   #/dotplot?pair=hap1-ptr&chr=Chr05&vs=Chr05   one chromosome against one
//
// In the whole-genome view a click opens that pair of chromosomes; in a chromosome view a click
// opens the 717 gene under the dot. A table of the blocks in view follows the chromosome view,
// so every dot is also reachable without a pointer.
import { el, clear, fmt } from '../core/dom.js';
import { loadSyntenyIndex, loadAnchors } from '../core/data.js';
import { query, setQuery, navigate } from '../core/router.js';
import { palette } from '../core/palette.js';
import { onDispose } from '../core/lifecycle.js';

const PAIRS = {
  'hap1-hap2': { a: 'hap1', b: 'hap2', label: 'HAP1 against HAP2' },
  'hap1-ptr': { a: 'hap1', b: 'ptr', label: 'HAP1 against P. trichocarpa' },
  'hap2-ptr': { a: 'hap2', b: 'ptr', label: 'HAP2 against P. trichocarpa' },
};
const isChrom = (c) => /^chr\d+$/i.test(c);
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const mbFmt = (v) => `${(v / 1e6).toFixed(1)} Mb`;

export async function dotplotView() {
  const idx = await loadSyntenyIndex();
  const q = query();
  const st = { pair: PAIRS[q.pair] ? q.pair : 'hap1-hap2', chr: q.chr || '', vs: q.vs || '' };

  const pairSel = el('select', { 'aria-label': 'Comparison', 'data-dp-pair': '' },
    ...Object.entries(PAIRS).map(([k, p]) => el('option', { value: k }, p.label)));
  const chrSel = el('select', { 'aria-label': '717 chromosome', 'data-dp-chr': '' });
  const vsSel = el('select', { 'aria-label': 'Against', 'data-dp-vs': '' });
  const wrap = el('div', { class: 'dp-wrap' });
  const picked = el('p', { class: 'dp-picked', 'aria-live': 'polite' });
  const below = el('div', {});
  const summary = el('p', { class: 'sub' });

  const view = el('div', { 'data-dotplot': '' },
    el('h1', {}, 'Dot plot'),
    el('p', { class: 'sub' },
      'Whole-genome synteny from the syntenic anchors GENESPACE placed between the two 717 '
      + 'haplotypes and P. trichocarpa. Each dot is one anchor: a 717 gene across, its syntenic '
      + 'partner up. A diagonal run of dots is a syntenic block; one running down to the right is '
      + 'in reverse orientation.'),
    el('div', { class: 'dp-controls' },
      el('label', {}, 'Compare ', pairSel), el('label', {}, 'Chromosome ', chrSel), el('label', {}, 'against ', vsSel)),
    summary, wrap, picked, below);

  function fillSelects() {
    const p = PAIRS[st.pair];
    const A = idx.genomes[p.a]; const B = idx.genomes[p.b];
    pairSel.value = st.pair;
    clear(chrSel).append(el('option', { value: '' }, 'all chromosomes'),
      ...A.chrs.filter(isChrom).sort(natural).map((c) => el('option', { value: c }, c)));
    if (st.chr && !A.chrs.includes(st.chr)) st.chr = '';
    chrSel.value = st.chr;
    clear(vsSel).append(el('option', { value: '' }, 'every chromosome'),
      ...B.chrs.filter(isChrom).sort(natural).map((c) => el('option', { value: c }, c)));
    if (st.vs && !B.chrs.includes(st.vs)) st.vs = '';
    vsSel.value = st.vs;
    vsSel.disabled = !st.chr;
  }

  let token = 0;
  async function draw() {
    const my = ++token;
    setQuery({ pair: st.pair, chr: st.chr, vs: st.vs });
    fillSelects();
    const p = PAIRS[st.pair];
    const A = idx.genomes[p.a]; const B = idx.genomes[p.b];
    const xs = st.chr ? [st.chr] : A.chrs.filter(isChrom).sort(natural);
    clear(wrap).append(el('p', { class: 'muted' }, 'Loading anchors…'));
    const sets = await Promise.all(xs.map((c) => loadAnchors(p.a, p.b, c)));
    if (my !== token) return;
    let rows = sets.flat();
    const offChrom = rows.filter((r) => !isChrom(r.chr)).length;
    rows = rows.filter((r) => isChrom(r.chr));
    let ys = B.chrs.filter(isChrom).sort(natural);
    if (st.chr) {
      const used = new Set(rows.map((r) => r.chr));
      ys = st.vs ? [st.vs] : ys.filter((c) => used.has(c));
      if (st.vs) rows = rows.filter((r) => r.chr === st.vs);
    }
    const spanA = (c) => A.span[A.chrs.indexOf(c)];
    const spanB = (c) => B.span[B.chrs.indexOf(c)];
    const total = (idx.pairs[`${p.a}/${p.b}`] || {}).anchors;
    summary.textContent = st.chr
      ? `${fmt(rows.length)} anchors on ${A.name.split(' ')[0]} ${st.chr}`
        + (st.vs ? ` against ${B.name} ${st.vs}` : ` against ${ys.length} ${B.name} chromosome${ys.length === 1 ? '' : 's'}`)
        + (rows.length ? '. Tap or click a dot to open the 717 gene.' : '. No anchors join these two chromosomes.')
      : `${fmt(rows.length)} of ${fmt(total)} anchors, on the 19 chromosomes of each genome`
        + (offChrom ? ` (${fmt(offChrom)} on unplaced scaffolds are not drawn)` : '')
        + '. Tap or click a chromosome pair to open it.';
    plot(rows, xs, ys, spanA, spanB, A, B);
    clear(below);
    if (st.chr) below.append(blockTable(rows, p));
  }

  function plot(rows, xs, ys, spanA, spanB, A, B) {
    clear(wrap);
    const canvas = el('canvas', { class: 'dp-canvas', 'data-dp-canvas': '', role: 'img',
      'aria-label': `Dot plot, ${fmt(rows.length)} anchors` });
    const tip = el('div', { class: 'dp-tip', hidden: '' });
    wrap.append(canvas, tip);
    const xOff = new Map(); let xt = 0;
    xs.forEach((c) => { xOff.set(c, xt); xt += spanA(c); });
    const yOff = new Map(); let yt = 0;
    ys.forEach((c) => { yOff.set(c, yt); yt += spanB(c); });
    const L = 52; const R = 10; const T = 10; const Bm = 40;
    let pts = []; let W = 0; let H = 0;

    function render() {
      const cssW = Math.max(300, Math.min(wrap.clientWidth || 600, 860));
      const cssH = Math.round(cssW * (st.chr ? 0.85 : 1));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = cssW * dpr; canvas.height = cssH * dpr;
      canvas.style.height = cssH + 'px';
      W = cssW; H = cssH;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const pal = palette();
      ctx.clearRect(0, 0, W, H);
      const pw = W - L - R; const ph = H - T - Bm;
      const X = (c, v) => L + ((xOff.get(c) + v) / xt) * pw;
      const Y = (c, v) => T + ph - ((yOff.get(c) + v) / yt) * ph;
      // chromosome boundaries and labels
      ctx.strokeStyle = pal.line; ctx.lineWidth = 1;
      ctx.fillStyle = pal.ink; ctx.font = '12px "Source Sans 3", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      const xStep = xs.length > 10 && W < 600 ? 2 : 1;
      xs.forEach((c, i) => {
        const x0 = X(c, 0);
        ctx.beginPath(); ctx.moveTo(x0, T); ctx.lineTo(x0, T + ph); ctx.stroke();
        if (i % xStep === 0 && xs.length > 1) ctx.fillText(c.replace(/^chr0?/i, ''), x0 + (X(c, spanA(c)) - x0) / 2, T + ph + 4);
      });
      ctx.beginPath(); ctx.moveTo(L + pw, T); ctx.lineTo(L + pw, T + ph); ctx.stroke();
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const yStep = ys.length > 10 && H < 600 ? 2 : 1;
      ys.forEach((c, i) => {
        const y0 = Y(c, 0);
        ctx.beginPath(); ctx.moveTo(L, y0); ctx.lineTo(L + pw, y0); ctx.stroke();
        if (i % yStep === 0 && ys.length > 1) ctx.fillText(ys.length <= 3 ? c : c.replace(/^chr0?/i, ''), L - 5, y0 - (y0 - Y(c, spanB(c))) / 2);
      });
      ctx.beginPath(); ctx.moveTo(L, T); ctx.lineTo(L + pw, T); ctx.stroke();
      // Mb ticks along a single chromosome
      const step = (span) => [1e6, 2e6, 5e6, 10e6, 20e6].find((st0) => span / st0 <= 6) || 50e6;
      ctx.fillStyle = pal.ink3; ctx.font = '11px "Source Sans 3", sans-serif';
      if (xs.length === 1) {
        const c = xs[0]; const st0 = step(spanA(c));
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        for (let v = st0; v < spanA(c); v += st0) {
          const x = X(c, v);
          ctx.beginPath(); ctx.moveTo(x, T + ph); ctx.lineTo(x, T + ph + 4); ctx.stroke();
          ctx.fillText(`${v / 1e6}`, x, T + ph + 5);
        }
      }
      if (ys.length === 1) {
        const c = ys[0]; const st0 = step(spanB(c));
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        for (let v = st0; v < spanB(c); v += st0) {
          const y = Y(c, v);
          ctx.beginPath(); ctx.moveTo(L - 4, y); ctx.lineTo(L, y); ctx.stroke();
          ctx.fillText(`${v / 1e6}`, L - 5, y);
        }
      }
      ctx.fillStyle = pal.ink; ctx.font = '12px "Source Sans 3", sans-serif';
      // axis titles
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(`${A.name} ${xs.length === 1 ? `${xs[0]} (Mb)` : 'chromosomes'}`, L + pw / 2, H - 2);
      ctx.save(); ctx.translate(12, T + ph / 2); ctx.rotate(-Math.PI / 2);
      ctx.textBaseline = 'middle';
      ctx.fillText(`${B.name}${ys.length === 1 ? ` ${ys[0]} (Mb)` : ''}`, 0, 0); ctx.restore();
      // dots
      ctx.fillStyle = pal.accent;
      const r = st.chr ? 2.1 : 1.3;
      ctx.globalAlpha = st.chr ? 0.8 : 0.6;
      pts = rows.filter((a) => xOff.has(xs.length === 1 ? xs[0] : chrOfGene(a.gene)) && yOff.has(a.chr)).map((a) => {
        const xc = xs.length === 1 ? xs[0] : chrOfGene(a.gene);
        const p = { a, xc, x: X(xc, a.pos), y: Y(a.chr, a.start) };
        ctx.fillRect(p.x - r, p.y - r, 2 * r, 2 * r);
        return p;
      });
      ctx.globalAlpha = 1;
      canvas.dataset.dots = String(pts.length);
      canvas._dp = { X, Y, xs, ys, xOff, yOff, xt, yt, L, T, pw, ph, pts };
    }
    // 717 chromosome of a gene ID: PtXaTreH.05G... -> Chr05; scaffold genes never reach here
    const chrOfGene = (id) => { const m = /\.(\d\d)G/.exec(id); return m ? 'Chr' + m[1] : ''; };

    const nearest = (ev) => {
      const b = canvas.getBoundingClientRect();
      const mx = ev.clientX - b.left; const my = ev.clientY - b.top;
      let best = null; let bd = (ev.pointerType === 'touch' ? 16 : 10) ** 2;
      for (const p of pts) { const d = (p.x - mx) ** 2 + (p.y - my) ** 2; if (d < bd) { bd = d; best = p; } }
      return { best, mx, my };
    };
    const cellAt = (mx, my) => {
      const g = canvas._dp;
      const fx = ((mx - g.L) / g.pw) * g.xt; const fy = ((g.T + g.ph - my) / g.ph) * g.yt;
      const xc = g.xs.find((c) => fx >= g.xOff.get(c) && fx < g.xOff.get(c) + spanA(c));
      const yc = g.ys.find((c) => fy >= g.yOff.get(c) && fy < g.yOff.get(c) + spanB(c));
      return xc && yc ? [xc, yc] : null;
    };
    const say = (p) => `${p.a.gene} (${p.xc}:${fmt(p.a.pos)}) and ${p.a.partner} (${p.a.chr}:${fmt(p.a.start)})`;
    canvas.addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'touch') return;
      const { best, mx, my } = nearest(ev);
      if (!st.chr) {
        const cell = cellAt(mx, my);
        if (!cell) { tip.hidden = true; return; }
        tip.textContent = `${A.name.split(' ')[0]} ${cell[0]} against ${B.name} ${cell[1]}`;
      } else if (best) tip.textContent = say(best);
      else { tip.hidden = true; canvas.style.cursor = 'crosshair'; return; }
      tip.hidden = false;
      canvas.style.cursor = 'pointer';
      tip.style.left = Math.min(mx + 12, W - tip.offsetWidth - 4) + 'px';
      tip.style.top = (my + 14) + 'px';
    });
    canvas.addEventListener('pointerleave', () => { tip.hidden = true; });
    canvas.addEventListener('click', (ev) => {
      const { best, mx, my } = nearest(ev);
      if (!st.chr) {
        const cell = cellAt(mx, my);
        if (!cell) return;
        st.chr = cell[0]; st.vs = cell[1];
        draw();
        return;
      }
      if (!best) { picked.textContent = 'No dot there. Tap closer to a dot.'; return; }
      picked.textContent = say(best);
      navigate('/gene/' + best.a.gene);
    });
    render();
    if ('ResizeObserver' in window) {
      let last = wrap.clientWidth;
      const ro = new ResizeObserver(() => { if (Math.abs(wrap.clientWidth - last) > 4) { last = wrap.clientWidth; render(); } });
      ro.observe(wrap);
      onDispose(wrap, () => ro.disconnect());
    }
  }

  function blockTable(rows, p) {
    const by = new Map();
    for (const r of rows) {
      const k = `${r.chr}\u0001${r.blk}`;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(r);
    }
    const blocks = [...by.values()].map((rs) => {
      rs.sort((a, b) => a.pos - b.pos);
      const n = rs.length; const mx = rs.reduce((s, r) => s + r.pos, 0) / n; const my = rs.reduce((s, r) => s + r.start, 0) / n;
      const cov = rs.reduce((s, r) => s + (r.pos - mx) * (r.start - my), 0);
      return { rs, n, chr: rs[0].chr, from: rs[0].pos, to: rs[n - 1].pos,
        bFrom: Math.min(...rs.map((r) => r.start)), bTo: Math.max(...rs.map((r) => r.end)), rev: cov < 0 };
    }).sort((a, b) => a.from - b.from);
    const B = idx.genomes[p.b];
    return el('div', { class: 'card', style: 'margin-top:14px' },
      el('h2', {}, 'Blocks in view', el('span', { class: 'tag' }, `${blocks.length} block${blocks.length === 1 ? '' : 's'}`)),
      el('div', { class: 'scroll-x' }, el('table', { class: 'data dp-blocks' },
        el('thead', {}, el('tr', {}, el('th', {}, `${st.chr} from`), el('th', {}, 'to'),
          el('th', { class: 'num' }, 'Anchors'), el('th', {}, B.name), el('th', {}, 'Orientation'))),
        el('tbody', {}, ...blocks.map((b) => el('tr', {},
          el('td', {}, el('a', { href: `#/gene/${b.rs[0].gene}`, class: 'mono' }, b.rs[0].gene)),
          el('td', {}, el('a', { href: `#/gene/${b.rs[b.n - 1].gene}`, class: 'mono' }, b.rs[b.n - 1].gene)),
          el('td', { class: 'num' }, fmt(b.n)),
          el('td', { class: 'mono' }, `${b.chr}:${mbFmt(b.bFrom)} to ${mbFmt(b.bTo)}`),
          el('td', {}, b.rev ? 'reverse' : 'same')))))));
  }

  pairSel.addEventListener('change', () => { st.pair = pairSel.value; st.vs = ''; draw(); });
  chrSel.addEventListener('change', () => { st.chr = chrSel.value; st.vs = ''; draw(); });
  vsSel.addEventListener('change', () => { st.vs = vsSel.value; draw(); });
  fillSelects();
  draw();
  return view;
}
