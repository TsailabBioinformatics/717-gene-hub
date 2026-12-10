// Gene card: the syntenic block around this gene, across the panel genomes.
//
// Rows are genomes (the other 717 haplotype, then the eight other panel genomes); columns are
// this gene and its neighbours on its own chromosome, in order. A filled cell means GENESPACE
// placed that neighbour as a syntenic anchor in that genome; an empty one means no anchor, which
// can be a real absence, a gene GENESPACE did not anchor, or a region it did not align. Below the
// grid, one genome at a time is drawn to scale with lines joining each anchor pair.
//
// Data: data/synteny/a/<hap>/<genome>/<chr>.json, every GENESPACE anchor of this chromosome
// (scripts/build_synteny_views.py). The other genomes' genes are known here only as anchors,
// so the to-scale drawing shows anchored genes only on the lower track.
import { el, clear, fmt } from '../core/dom.js';
import { loadSyntenyIndex, loadAnchors } from '../core/data.js';
import { genesIn, svgEl } from '../core/locusfig.js';
import { onDispose } from '../core/lifecycle.js';

const ORDER_FROM = { hap1: ['hap2'], hap2: ['hap1'] };
const OTHERS = ['ptr', 'pdel', 'pnig', 'peu', 'spur', 'egr', 'vvi', 'ath'];
const FLANK = 7;          // neighbours each side of the gene
const short = (name) => {
  const w = name.split(' ');
  return w.length === 2 && !name.startsWith('HAP') && !w[0].endsWith('.') ? `${w[0][0]}. ${w[1]}` : name;
};
const kb = (v) => `${fmt(Math.round(v / 1000))} kb`;
const mb = (v) => `${(v / 1e6).toFixed(2)} Mb`;

/** The block one genome contributes to the window: the (chromosome, block) group holding the
 *  focal gene's anchor if it has one, else the largest group. Others are counted, not drawn. */
function pickBlock(rows, focusId) {
  const groups = new Map();
  for (const r of rows) {
    const k = `${r.chr}\u0001${r.blk}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const all = [...groups.values()].sort((a, b) => b.length - a.length);
  const main = all.find((gr) => gr.some((r) => r.gene === focusId)) || all[0];
  return { main, others: all.filter((gr) => gr !== main) };
}

/** Spearman-free orientation: do partner positions rise or fall along the 717 order? */
function inverted(rows, order) {
  if (rows.length < 2) return false;
  const pts = rows.map((r) => [order.get(r.gene), (r.start + r.end) / 2]);
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n; const my = pts.reduce((s, p) => s + p[1], 0) / n;
  return pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) < 0;
}

function geneCard(g) {
  if (!g.chr) return null;
  // Reserve roughly the drawn height, so the card does not jump the page when the anchors arrive.
  const holder = el('div', { class: 'sb-holder', style: 'min-height:520px' },
    el('p', { class: 'muted' }, 'Loading the syntenic anchors…'));
  const card = el('div', { class: 'card', 'data-card': 'synblock' },
    el('h2', {}, 'Syntenic block', el('span', { class: 'tag' }, 'GENESPACE anchors')),
    el('p', { class: 'sub', style: 'margin:0 0 8px' },
      `This gene and ${FLANK} neighbours on each side (columns), and whether each one is a syntenic `
      + 'anchor in the other haplotype and in eight other genomes (rows). Tap a row to draw that '
      + 'genome to scale below.'),
    holder);
  let started = false;
  const go = () => { if (!started) { started = true; build(g, holder).catch((e) => {
    holder.style.minHeight = '';
    clear(holder).append(el('p', { class: 'muted' }, 'The syntenic anchors could not be loaded.'));
    console.warn('synblock', e);
  }); } };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); go(); } },
      { rootMargin: '600px 0px' });
    io.observe(card);
    onDispose(card, () => io.disconnect());
  } else go();
  return card;
}

async function build(g, holder) {
  const idx = await loadSyntenyIndex();
  const genomes = [...ORDER_FROM[g.hap], ...OTHERS].filter((k) => idx.genomes[k]);
  const [neigh, ...anchorSets] = await Promise.all([
    genesIn(g.hap, g.chr, Math.max(0, g.start - 600000), g.end + 600000).catch(() => []),
    ...genomes.map((k) => loadAnchors(g.hap, k, g.chr).catch(() => [])),
  ]);
  // the window: the gene and FLANK genes either side, from the gene tiles when present
  let ids = neigh.map((r) => r.g);
  let pos = new Map(neigh.map((r) => [r.g, r]));
  if (!ids.includes(g.id)) {        // no tile (an unplaced scaffold): fall back to anchored genes
    const set = new Map([[g.id, { g: g.id, s: g.start, e: g.end, d: g.strand === '-' ? -1 : 1 }]]);
    anchorSets.flat().forEach((r) => { if (!set.has(r.gene)) set.set(r.gene, { g: r.gene, s: r.pos, e: r.pos + 1, d: 1 }); });
    const all = [...set.values()].sort((a, b) => a.s - b.s);
    ids = all.map((r) => r.g); pos = new Map(all.map((r) => [r.g, r]));
  }
  const at = ids.indexOf(g.id);
  const win = ids.slice(Math.max(0, at - FLANK), at + FLANK + 1);
  const order = new Map(win.map((id, i) => [id, i]));
  const inWin = new Set(win);

  const rows = genomes.map((k, i) => {
    const hits = anchorSets[i].filter((r) => inWin.has(r.gene));
    const picked = hits.length ? pickBlock(hits, g.id) : { main: [], others: [] };
    return { k, info: idx.genomes[k], hits, ...picked, inv: inverted(picked.main, order) };
  });
  const nWith = rows.filter((r) => r.hits.some((h) => h.gene === g.id)).length;

  clear(holder);
  holder.style.minHeight = '';
  const width = () => Math.max(300, Math.min(Math.floor(holder.clientWidth || 560), 900));
  let current = null;
  const gridHost = el('div', {});
  const showRow = (r) => { current = r; drawDetail(g, win, pos, r, detail, width()); };
  const drawGrid = () => clear(gridHost).append(grid(g, win, pos, rows, readout, showRow, width()));
  const readout = el('p', { class: 'sb-note', 'aria-live': 'polite' },
    'Tap a filled cell for the gene pair.');
  const detail = el('div', { 'data-sb-detail': '' });
  holder.append(
    el('p', { style: 'margin:0 0 6px' }, el('strong', {}, `${nWith} of ${genomes.length}`),
      ` genomes have an anchor for ${g.id} itself.`),
    gridHost,
    readout, detail,
    el('p', { class: 'muted sb-note' },
      'An empty cell is no anchor: the gene may be absent there, unanchored by GENESPACE, or in a '
      + 'region it did not align. Where a genome holds the window in more than one block (for '
      + 'example both copies from an old genome duplication), the block shown is the one holding '
      + 'this gene, otherwise the largest; the others are listed under the drawing.'),
    el('p', { class: 'sb-note' },
      el('a', { href: `#/dotplot?pair=${g.hap}-ptr&chr=${encodeURIComponent(g.chr)}` },
        `Dot plot of ${g.chr} against P. trichocarpa`), ' · ',
      el('a', { href: `#/dotplot?pair=hap1-hap2&chr=${encodeURIComponent(g.chr)}` },
        'HAP1 against HAP2')));
  const first = rows.find((r) => r.k === 'ptr' && r.main.length) || rows.find((r) => r.main.length);
  drawGrid();
  if (first) showRow(first);
  if ('ResizeObserver' in window) {
    let last = holder.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(holder.clientWidth - last) < 8) return;
      last = holder.clientWidth;
      drawGrid();
      if (current) showRow(current);
    });
    ro.observe(holder);
    onDispose(holder, () => ro.disconnect());
  }
}

/** The presence grid: one row per genome, one column per window gene. */
function grid(g, win, pos, rows, readout, onRow, W) {
  const LW = W < 480 ? 104 : 150; const CH = 28; const TOP = 34;
  const fit = (t, n) => (t.length > n ? '\u2026' + t.slice(t.length - n + 1) : t);
  const cw = (W - LW - 6) / win.length;
  const H = TOP + rows.length * CH + 4;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'sb-svg', 'data-sb-grid': '' });
  // header: this gene's own chromosome, genes as arrows
  svg.append(svgEl('text', { x: 0, y: 14, class: 'sb-name' }, g.hap === 'hap1' ? 'HAP1 (this gene)' : 'HAP2 (this gene)'),
    svgEl('text', { x: 0, y: 28, class: 'sb-coord' }, g.chr));
  win.forEach((id, i) => {
    const x = LW + i * cw; const r = pos.get(id) || {}; const right = (r.d || 1) > 0;
    const y = 12; const w = cw - 4; const h = 12;
    const d = right ? `M${x + 2},${y} h${w - 5} l5,${h / 2} l-5,${h / 2} h${-(w - 5)} Z`
      : `M${x + 2 + w},${y} h${-(w - 5)} l-5,${h / 2} l5,${h / 2} h${w - 5} Z`;
    const a = svgEl('a', { href: `#/gene/${id}`, 'aria-label': id },
      svgEl('path', { d, class: 'sb-gene' + (id === g.id ? ' focus' : '') }, svgEl('title', {}, id)));
    svg.append(a);
  });
  rows.forEach((row, j) => {
    const y = TOP + j * CH;
    const mainSet = new Set(row.main.map((r) => r.gene));
    const label = svgEl('g', { class: 'sb-rowlab', 'data-genome': row.k, tabindex: '0', role: 'button',
      style: 'cursor:pointer', 'aria-label': `Draw ${row.info.name} to scale` },
      svgEl('rect', { x: 0, y: y + 2, width: LW - 6, height: CH - 4, fill: 'transparent' }),
      svgEl('text', { x: 0, y: y + 12, class: 'sb-name' }, short(row.info.name)),
      svgEl('text', { x: 0, y: y + 23, class: 'sb-coord' },
        row.main.length ? (row.inv ? `${fit(row.main[0].chr, W < 480 ? 5 : 8)} (reversed)` : fit(row.main[0].chr, W < 480 ? 15 : 22))
          : 'no anchor here'));
    label.addEventListener('click', () => onRow(row));
    label.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRow(row); } });
    svg.append(label);
    win.forEach((id, i) => {
      const x = LW + i * cw;
      const hit = row.hits.filter((h) => h.gene === id);
      const inMain = mainSet.has(id);
      const cell = svgEl('rect', { x: x + 2, y: y + 4, width: cw - 4, height: CH - 8, rx: 2,
        class: 'sb-gene' + (hit.length ? (id === g.id ? ' focus' : ' anch') : ''),
        'data-cell': `${row.k}:${id}`, opacity: hit.length && !inMain ? 0.5 : 1 });
      if (hit.length) {
        const say = `${id} and ${hit.map((h) => `${h.partner} (${h.chr}:${fmt(h.start)})`).join(', ')}`;
        cell.append(svgEl('title', {}, say));
        cell.style.cursor = 'pointer';
        cell.addEventListener('click', () => { readout.textContent = `${short(row.info.name)}: ${say}.`; onRow(row); });
      }
      svg.append(cell);
    });
  });
  return svg;
}

/** One genome to scale: the window on this haplotype above, the partner block below. */
function drawDetail(g, win, pos, row, host, W) {
  clear(host);
  if (!row.main.length) {
    host.append(el('p', { class: 'muted sb-note' }, `${row.info.name}: no anchor in this window.`));
    return;
  }
  const H = 132; const PAD = 8; const yTop = 40; const yBot = 98;
  const top = win.map((id) => pos.get(id)).filter(Boolean);
  const t0 = Math.min(...top.map((r) => r.s)); const t1 = Math.max(...top.map((r) => r.e));
  const b0 = Math.min(...row.main.map((r) => r.start)); const b1 = Math.max(...row.main.map((r) => r.end));
  const span = (a, b) => Math.max(b - a, 1);
  const xt = (v) => PAD + ((v - t0) / span(t0, t1)) * (W - 2 * PAD);
  const xb = (v) => {
    const f = (v - b0) / span(b0, b1);
    return PAD + (row.inv ? 1 - f : f) * (W - 2 * PAD);
  };
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'sb-svg', 'data-sb-detail-genome': row.k });
  const hapName = g.hap === 'hap1' ? 'HAP1' : 'HAP2';
  svg.append(
    svgEl('text', { x: PAD, y: 14, class: 'sb-name' }, `${hapName} ${g.chr}`),
    svgEl('text', { x: W - PAD, y: 14, 'text-anchor': 'end', class: 'sb-coord' }, W < 480 ? `${mb(t0)} to ${mb(t1)}` : `${mb(t0)} to ${mb(t1)}, ${kb(t1 - t0)}`),
    svgEl('path', { d: `M${PAD},${yTop} L${W - PAD},${yTop}`, class: 'sb-axis' }),
    svgEl('path', { d: `M${PAD},${yBot} L${W - PAD},${yBot}`, class: 'sb-axis' }),
    svgEl('text', { x: PAD, y: H - 4, class: 'sb-name' }, `${short(row.info.name)} ${row.main[0].chr}`),
    svgEl('text', { x: W - PAD, y: H - 4, 'text-anchor': 'end', class: 'sb-coord' },
      `${mb(row.inv ? b1 : b0)} to ${mb(row.inv ? b0 : b1)}${row.inv ? ' (reversed)' : ''}${W < 480 ? '' : `, ${kb(b1 - b0)}`}`));
  const isHap = row.k === 'hap1' || row.k === 'hap2';
  for (const r of row.main) {
    const a = pos.get(r.gene); if (!a) continue;
    const focus = r.gene === g.id;
    svg.append(svgEl('path', { d: `M${xt((a.s + a.e) / 2)},${yTop + 7} L${xb((r.start + r.end) / 2)},${yBot - 7}`,
      class: 'sb-link' + (focus ? ' focus' : '') }));
  }
  for (const r of top) {
    const x0 = xt(r.s); const w = Math.max(xt(r.e) - x0, 3);
    svg.append(svgEl('a', { href: `#/gene/${r.g}`, 'aria-label': r.g },
      svgEl('rect', { x: x0, y: yTop - 7, width: w, height: 14, rx: 2, class: 'sb-gene' + (r.g === g.id ? ' focus' : '') },
        svgEl('title', {}, r.g))));
  }
  for (const r of row.main) {
    const xa = xb(r.start); const xz = xb(r.end);
    const box = svgEl('rect', { x: Math.min(xa, xz), y: yBot - 7, width: Math.max(Math.abs(xz - xa), 3), height: 14, rx: 2,
      class: 'sb-gene anch' + (r.gene === g.id ? ' focus' : '') }, svgEl('title', {}, `${r.partner} (${r.chr}:${fmt(r.start)})`));
    svg.append(isHap ? svgEl('a', { href: `#/gene/${r.partner}`, 'aria-label': r.partner }, box) : box);
  }
  const focusHit = row.main.find((r) => r.gene === g.id);
  host.append(
    el('p', { class: 'sb-note', style: 'margin-top:12px' }, el('strong', {}, row.info.name),
      el('span', { class: 'muted' }, ` (${row.info.assembly})`), ': ',
      `${row.main.length} anchor${row.main.length === 1 ? '' : 's'} in this block`,
      focusHit ? el('span', {}, ', this gene’s partner is ',
        isHap ? el('a', { href: `#/gene/${focusHit.partner}`, class: 'mono' }, focusHit.partner)
          : el('span', { class: 'mono' }, focusHit.partner), '.') : ', none for this gene itself.'),
    svg,
    ...(row.others.length ? [el('p', { class: 'muted sb-note' }, 'Also anchored in ',
      row.others.map((gr) => `${gr[0].chr} (${gr.length} gene${gr.length === 1 ? '' : 's'})`).join(', '), '.')] : []),
    el('p', { class: 'muted sb-note' }, 'Lower track: only the anchored genes of this genome are drawn.'));
}

export default { id: 'synblock', label: 'Syntenic block', geneCard };
