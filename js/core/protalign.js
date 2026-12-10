// Protein comparison: a pairwise alignment of two genes' proteins, drawn on the allele pair and
// tandem array pages. Shared here because modules do not import each other.
//
// The aligner is the affine-gap dynamic programme from the tandem criteria explorer (its
// JavaScript path, which agreed with that page's WebAssembly path on 486 alignments): BLOSUM62,
// gap open 11 and extend 1 in BLAST's convention (a gap of length k costs 11 + k). Global mode
// aligns the whole of both proteins (Needleman-Wunsch); local mode keeps the best-scoring
// stretch (Smith-Waterman). The sequences are the primary-transcript proteins the Sequences card
// serves, so nothing new is published.
import { el, fmt } from './dom.js';
import { loadSequences } from './data.js';
import { downloadText } from './fasta.js';

const AL = 'ARNDCQEGHILKMFPSTWYVBZX*';
const M = [[4,-1,-2,-2,0,-1,-1,0,-2,-1,-1,-1,-1,-2,-1,1,0,-3,-2,0,-2,-1,0,-4],[-1,5,0,-2,-3,1,0,-2,0,-3,-2,2,-1,-3,-2,-1,-1,-3,-2,-3,-1,0,-1,-4],[-2,0,6,1,-3,0,0,0,1,-3,-3,0,-2,-3,-2,1,0,-4,-2,-3,3,0,-1,-4],[-2,-2,1,6,-3,0,2,-1,-1,-3,-4,-1,-3,-3,-1,0,-1,-4,-3,-3,4,1,-1,-4],[0,-3,-3,-3,9,-3,-4,-3,-3,-1,-1,-3,-1,-2,-3,-1,-1,-2,-2,-1,-3,-3,-2,-4],[-1,1,0,0,-3,5,2,-2,0,-3,-2,1,0,-3,-1,0,-1,-2,-1,-2,0,3,-1,-4],[-1,0,0,2,-4,2,5,-2,0,-3,-3,1,-2,-3,-1,0,-1,-3,-2,-2,1,4,-1,-4],[0,-2,0,-1,-3,-2,-2,6,-2,-4,-4,-2,-3,-3,-2,0,-2,-2,-3,-3,-1,-2,-1,-4],[-2,0,1,-1,-3,0,0,-2,8,-3,-3,-1,-2,-1,-2,-1,-2,-2,2,-3,0,0,-1,-4],[-1,-3,-3,-3,-1,-3,-3,-4,-3,4,2,-3,1,0,-3,-2,-1,-3,-1,3,-3,-3,-1,-4],[-1,-2,-3,-4,-1,-2,-3,-4,-3,2,4,-2,2,0,-3,-2,-1,-2,-1,1,-4,-3,-1,-4],[-1,2,0,-1,-3,1,1,-2,-1,-3,-2,5,-1,-3,-1,0,-1,-3,-2,-2,0,1,-1,-4],[-1,-1,-2,-3,-1,0,-2,-3,-2,1,2,-1,5,0,-2,-1,-1,-1,-1,1,-3,-1,-1,-4],[-2,-3,-3,-3,-2,-3,-3,-3,-1,0,0,-3,0,6,-4,-2,-2,1,3,-1,-3,-3,-1,-4],[-1,-2,-2,-1,-3,-1,-1,-2,-2,-3,-3,-1,-2,-4,7,-1,-1,-4,-3,-2,-2,-1,-2,-4],[1,-1,1,0,-1,0,0,0,-1,-2,-2,0,-1,-2,-1,4,1,-3,-2,-2,0,0,0,-4],[0,-1,0,-1,-1,-1,-1,-2,-2,-1,-1,-1,-1,-2,-1,1,5,-2,-2,0,-1,-1,0,-4],[-3,-3,-4,-4,-2,-2,-3,-2,-2,-3,-2,-3,-1,1,-4,-3,-2,11,2,-3,-4,-3,-2,-4],[-2,-2,-2,-3,-2,-1,-2,-3,2,-1,-1,-2,-1,3,-3,-2,-2,2,7,-1,-3,-2,-1,-4],[0,-3,-3,-3,-1,-2,-2,-3,-3,3,1,-2,1,-1,-2,-2,0,-3,-1,4,-3,-2,-1,-4],[-2,-1,3,4,-3,0,1,-1,0,-3,-4,0,-3,-3,-2,0,-1,-4,-3,-3,4,1,-1,-4],[-1,0,0,1,-3,3,4,-2,0,-3,-3,1,-1,-3,-1,0,-1,-3,-2,-2,1,4,-1,-4],[0,-1,-1,-1,-2,-1,-1,-1,-1,-1,-1,-1,-1,-1,-2,0,0,-2,-1,-1,-1,-1,-1,-4],[-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,1]];
const NA = AL.length;
const X = AL.indexOf('X');
const BM = new Int8Array(NA * NA);
M.forEach((r, i) => r.forEach((v, j) => { BM[i * NA + j] = v; }));
const CODE = new Uint8Array(128).fill(X);
[...AL].forEach((c, i) => { CODE[c.charCodeAt(0)] = i; CODE[c.toLowerCase().charCodeAt(0)] = i; });
const GO = 12; // open + first extension, so a gap of length k costs 11 + k
const GE = 1;
// Above this many matrix cells the trace-back table gets large (one byte a cell); the page
// switches to local mode and asks before starting.
export const CELLS = 25e6;

const enc = (s) => { const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = CODE[s.charCodeAt(i) & 127]; return o; };

/** Affine-gap alignment. ops: 0 = both residues, 1 = gap in a, 2 = gap in b.
 *  i, j: 0-based start of the aligned stretch in a and b. */
export function alignProteins(sa, sb, local) {
  const a = enc(sa), b = enc(sb), n = a.length, m = b.length, w = m + 1;
  const H = new Int32Array(w), F = new Int32Array(w), T = new Uint8Array((n + 1) * w), NEG = -1e9;
  F[0] = NEG; T[0] = 3;
  for (let j = 1; j <= m; j++) { H[j] = local ? 0 : -(GO + (j - 1) * GE); F[j] = NEG; T[j] = local ? 3 : (1 | (j > 1 ? 4 : 0)); }
  let best = 0, bi = 0, bj = 0;
  for (let i = 1; i <= n; i++) {
    let diag = H[0], left = local ? 0 : -(GO + (i - 1) * GE); H[0] = left; let E = NEG;
    const row = i * w; T[row] = local ? 3 : (2 | (i > 1 ? 8 : 0)); const mat = NA * a[i - 1];
    for (let j = 1; j <= m; j++) {
      const up = H[j]; let t = 0; const e1 = left - GO, e2 = E - GE; if (e2 > e1) { E = e2; t |= 4; } else E = e1;
      const f1 = up - GO, f2 = F[j] - GE; let f = f1; if (f2 > f1) { f = f2; t |= 8; } F[j] = f;
      let h = diag + BM[mat + b[j - 1]]; if (E > h) { h = E; t |= 1; } if (f > h) { h = f; t = (t & ~3) | 2; }
      if (local && h <= 0) { h = 0; t |= 3; }
      T[row + j] = t; if (local && h > best) { best = h; bi = i; bj = j; } diag = up; left = h; H[j] = h;
    }
  }
  if (!local) { best = H[m]; bi = n; bj = m; }
  let i = bi, j = bj, st = 0; const o = [];
  while (i > 0 || j > 0) {
    const t = T[i * w + j];
    if (st === 0) { const s = t & 3; if (s === 3) break; if (s === 0) { o.push(0); i--; j--; continue; } st = s; }
    if (st === 1) { o.push(1); if (!(t & 4)) st = 0; j--; } else { o.push(2); if (!(t & 8)) st = 0; i--; }
  }
  return { score: best, ops: o.reverse(), i, j };
}

/** Identity, similarity and coverage of one alignment, plus its text in blocks of `width`. */
export function describe(sa, sb, r, width = 60) {
  let i = r.i, j = r.j, id = 0, pos = 0, both = 0, gaps = 0, gapCols = 0, prev = -1;
  const la = [], lm = [], lb = [];
  for (const op of r.ops) {
    if (op === 0) {
      const x = sa[i], y = sb[j], s = BM[CODE[x.charCodeAt(0)] * NA + CODE[y.charCodeAt(0)]];
      la.push(x); lb.push(y); both++;
      if (x === y) { id++; pos++; lm.push('|'); } else if (s > 0) { pos++; lm.push('+'); } else lm.push(' ');
      i++; j++;
    } else {
      gapCols++; if (op !== prev) gaps++;
      if (op === 1) { la.push('-'); lb.push(sb[j]); j++; } else { la.push(sa[i]); lb.push('-'); i++; }
      lm.push(' ');
    }
    prev = op;
  }
  const L = r.ops.length;
  const spanA = [r.i + 1, i], spanB = [r.j + 1, j];
  let text = '', ia = r.i, ib = r.j;
  for (let k = 0; k < L; k += width) {
    const A = la.slice(k, k + width).join(''), B = lb.slice(k, k + width).join(''), Mm = lm.slice(k, k + width).join('');
    const na = A.replace(/-/g, '').length, nb = B.replace(/-/g, '').length;
    text += `a ${String(ia + 1).padStart(5)} ${A} ${ia + na}\n          ${Mm}\nb ${String(ib + 1).padStart(5)} ${B} ${ib + nb}\n\n`;
    ia += na; ib += nb;
  }
  return { L, id, pos, both, gaps, gapCols, spanA, spanB, text };
}

const pc = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '–');

/**
 * The comparison card body. `genes` are gene records in the order a reader should see them;
 * with two genes the pair is fixed, with more the reader picks any two.
 */
export function proteinCompare(genes, { title = 'Protein comparison', pick = [0, 1] } = {}) {
  const usable = genes.filter((g) => g && g.sq);
  const out = el('div', { 'data-protcmp-out': '' });
  const card = el('div', { class: 'card', 'data-protcmp': '' }, el('h2', {}, title, el('span', { class: 'tag' }, 'BLOSUM62, aligned in your browser')));
  if (usable.length < 2) {
    card.append(el('p', { class: 'muted', style: 'margin:0' }, usable.length
      ? 'Only one of these genes has a protein sequence, so there is nothing to align.'
      : 'None of these genes has a protein sequence.'));
    return card;
  }
  const state = { a: Math.min(pick[0], usable.length - 1), b: Math.min(pick[1], usable.length - 1), local: false };
  if (state.a === state.b) state.b = (state.a + 1) % usable.length;
  const label = (g) => g.id;
  const controls = el('div', { class: 'protcmp-controls' });
  const mkSel = (key) => {
    const s = el('select', { 'aria-label': key === 'a' ? 'First protein' : 'Second protein', 'data-protcmp-pick': key },
      ...usable.map((g, k) => el('option', { value: String(k) }, label(g))));
    s.value = String(state[key]);
    s.addEventListener('change', () => { state[key] = Number(s.value); run(); });
    return s;
  };
  if (usable.length > 2) controls.append(el('label', {}, 'Compare ', mkSel('a')), el('label', {}, ' with ', mkSel('b')));
  const gBtn = el('button', { type: 'button', class: 'btn', 'data-protcmp-mode': 'global', 'aria-pressed': 'true' }, 'Whole proteins');
  const lBtn = el('button', { type: 'button', class: 'btn', 'data-protcmp-mode': 'local', 'aria-pressed': 'false' }, 'Best matching stretch');
  gBtn.addEventListener('click', () => { state.local = false; run(); });
  lBtn.addEventListener('click', () => { state.local = true; run(); });
  controls.append(el('span', { class: 'protcmp-mode' }, gBtn, lBtn));
  card.append(controls, out,
    el('p', { class: 'arr-note' },
      'Identity is identical positions over all columns of the alignment, gaps included; similar counts '
      + 'pairs with a positive BLOSUM62 score. "Whole proteins" aligns both from end to end; '
      + '"Best matching stretch" keeps only the highest-scoring region, so its identity is higher and its coverage lower. '
      + 'Gap open 11, extend 1. These values describe this alignment only; the tandem and allele calls '
      + 'on the hub come from their own searches and can differ.'));

  const seqs = new Map();
  const get = (g) => { if (!seqs.has(g.id)) seqs.set(g.id, loadSequences(g).then((s) => s && s.p)); return seqs.get(g.id); };
  let token = 0;
  async function run(force) {
    const my = ++token;
    if (state.a === state.b) { out.replaceChildren(el('p', { class: 'muted' }, 'Pick two different genes.')); return; }
    const A = usable[state.a], B = usable[state.b];
    out.replaceChildren(el('p', { class: 'muted' }, 'Fetching the two proteins…'));
    let sa, sb;
    try { [sa, sb] = await Promise.all([get(A), get(B)]); }
    catch (e) { if (my === token) out.replaceChildren(el('p', { class: 'muted' }, `Could not fetch the proteins: ${e.message}`)); return; }
    if (my !== token) return;
    if (!sa || !sb) { out.replaceChildren(el('p', { class: 'muted' }, 'One of the proteins is missing.')); return; }
    const big = sa.length * sb.length > CELLS;
    const local = state.local || big;
    gBtn.setAttribute('aria-pressed', String(!local)); lBtn.setAttribute('aria-pressed', String(local));
    gBtn.disabled = big;
    if (big && !force) {
      const go = el('button', { type: 'button', class: 'btn', 'data-protcmp-go': '' }, 'Align');
      go.addEventListener('click', () => run(true));
      out.replaceChildren(el('p', {}, `These proteins are long (${fmt(sa.length)} and ${fmt(sb.length)} aa), `
        + 'so only the best matching stretch is aligned, and only on request. ', go));
      return;
    }
    out.replaceChildren(el('p', { class: 'muted' }, 'Aligning…'));
    await new Promise((r) => setTimeout(r, 20));
    if (my !== token) return;
    const r = alignProteins(sa, sb, local);
    const d = describe(sa, sb, r);
    const pre = el('pre', { class: 'mono seq-pre protcmp-pre', 'data-protcmp-aln': '' }, d.L ? d.text : 'No stretch scores above zero.');
    const header = `# ${A.id} (a, ${sa.length} aa) vs ${B.id} (b, ${sb.length} aa), ${local ? 'best matching stretch (local)' : 'whole proteins (global)'}, `
      + `BLOSUM62, gap open 11, extend 1. Identity ${pc(d.id, d.L)}, similar ${pc(d.pos, d.L)}, score ${r.score}.\n\n`;
    const dl = el('button', { type: 'button', class: 'btn ghost', 'data-protcmp-dl': '' }, 'Download the alignment');
    dl.addEventListener('click', () => downloadText(`${A.id}_vs_${B.id}.${local ? 'local' : 'global'}.txt`, header + d.text));
    out.replaceChildren(
      el('p', { style: 'margin:4px 0 8px' }, el('span', { class: 'mono' }, 'a'), ' ', el('a', { href: `#/gene/${A.id}`, class: 'mono' }, A.id),
        ` (${fmt(sa.length)} aa)  ·  `, el('span', { class: 'mono' }, 'b'), ' ', el('a', { href: `#/gene/${B.id}`, class: 'mono' }, B.id), ` (${fmt(sb.length)} aa)`),
      el('p', { class: 'protcmp-sum', 'data-protcmp-stats': '' },
        el('strong', {}, `${pc(d.id, d.L)} identical`), `, ${pc(d.pos, d.L)} similar, over ${fmt(d.L)} alignment columns. `
        + `${pc(d.both, sa.length)} of a and ${pc(d.both, sb.length)} of b are paired with a residue; `
        + `${fmt(d.gaps)} gap${d.gaps === 1 ? '' : 's'} (${fmt(d.gapCols)} position${d.gapCols === 1 ? '' : 's'}).`),
      el('details', { class: 'seq-peek', open: '' }, el('summary', {}, 'The alignment'),
        el('p', { class: 'muted', style: 'font-size:12px;margin:4px 0' }, '| identical, + similar. Numbers are positions in each protein.'),
        pre),
      el('div', { style: 'margin-top:6px' }, dl));
  }
  run();
  return card;
}
