// Multiple protein alignment and a gene tree for a set of 717 genes, run in the reader's
// browser on request: Kalign 3.3.1 aligns, FastTree 2.1.11 builds an approximately-maximum-
// likelihood tree from that alignment. Both are biowasm WebAssembly builds vendored in
// js/vendor/biowasm (nothing is fetched from another site, and nothing loads until the button
// is pressed). Used by the descent group page and the tandem array page; shared here because
// modules do not import each other.
//
// What the tree is and is not, and the card says so:
//   * it is built from the alignment alone (protein sequence), so it can disagree with the
//     duplication calls, which also use gene order and synonymous divergence;
//   * FastTree returns an UNROOTED tree. It is drawn from the point FastTree happens to write
//     first, and that drawing root means nothing; there is no outgroup among 717 genes;
//   * the numbers at the forks are FastTree's local support values (0 to 1), not bootstraps;
//   * the drawing is a cladogram: branching order only, every branch the same length. Branch
//     lengths are in the downloadable tree text.
import { el, fmt } from './dom.js';
import { loadSequences } from './data.js';
import { downloadText } from './fasta.js';

export const MSA_CAP = 50;
const VENDOR = 'js/vendor/biowasm/';

let aioliP = null;
function loadAioli() {
  if (!aioliP) {
    aioliP = new Promise((resolve, reject) => {
      if (globalThis.Aioli) { resolve(globalThis.Aioli); return; }
      const s = document.createElement('script');
      s.src = VENDOR + 'aioli.js';
      s.onload = () => (globalThis.Aioli ? resolve(globalThis.Aioli) : reject(new Error('the aligner did not load')));
      s.onerror = () => reject(new Error('the aligner could not be downloaded'));
      document.head.append(s);
    }).catch((e) => { aioliP = null; throw e; });
  }
  return aioliP;
}

let cliP = null;
function cli() {
  if (!cliP) {
    cliP = loadAioli().then((Aioli) => {
      const at = (t) => new URL(VENDOR + t, location.href).href;
      return new Aioli([
        { tool: 'kalign', program: 'kalign', version: '3.3.1', urlPrefix: at('kalign') },
        { tool: 'fasttree', program: 'fasttree', version: '2.1.11', urlPrefix: at('fasttree') },
      ], { printInterleaved: false });
    }).catch((e) => { cliP = null; throw e; });
  }
  return cliP;
}

let runNo = 0;
const stdout = (r) => (typeof r === 'string' ? r : (r && r.stdout) || '');

/** records [{id, seq}] -> { aln: [{id, seq}], newick, ms } */
export async function alignAndTree(records, onStep = () => {}) {
  onStep('Loading the aligner (about 0.6 MB, once per visit)…');
  const CLI = await cli();
  const n = ++runNo;
  const fasta = records.map((r) => `>${r.id}\n${r.seq.replace(/\*$/, '')}\n`).join('');
  const t0 = performance.now();
  await CLI.mount([{ name: `in_${n}.fa`, data: fasta }]);
  onStep(`Aligning ${records.length} proteins…`);
  // written to a file: Kalign also prints its banner on standard output
  await CLI.exec('kalign', ['-i', `/shared/data/in_${n}.fa`, '-o', `/shared/data/aln_${n}.fa`]);
  const alnText = await CLI.cat(`/shared/data/aln_${n}.fa`);
  // Kalign reorders its output; put the rows back in the order the page listed the genes
  const order = new Map(records.map((r, k) => [r.id, k]));
  const aln = parseFasta(alnText).sort((x, y) => (order.get(x.id) ?? 1e9) - (order.get(y.id) ?? 1e9));
  if (aln.length !== records.length) throw new Error(`the aligner returned ${aln.length} of ${records.length} sequences`);
  onStep('Building the tree…');
  const res = await CLI.exec('fasttree', ['-quiet', '-nopr', `/shared/data/aln_${n}.fa`]);
  const newick = stdout(res).trim();
  if (!newick.endsWith(';')) {
    const why = ((res && res.stderr) || '').trim().split('\n').pop();
    throw new Error(`the tree program returned no tree${why ? ` (${why})` : ''}`);
  }
  return { aln, newick, ms: performance.now() - t0 };
}

export function parseFasta(text) {
  const out = [];
  for (const block of text.split('>').slice(1)) {
    const nl = block.indexOf('\n');
    out.push({ id: block.slice(0, nl).trim().split(/\s+/)[0], seq: block.slice(nl + 1).replace(/\s+/g, '') });
  }
  return out;
}

/** Newick -> { name, len, support, children } (a plain recursive-descent reader). */
export function parseNewick(s) {
  let i = 0;
  const node = () => {
    const nd = { name: '', len: null, support: null, children: [] };
    if (s[i] === '(') {
      i++;
      nd.children.push(node());
      while (s[i] === ',') { i++; nd.children.push(node()); }
      if (s[i] !== ')') throw new Error('unbalanced tree text');
      i++;
    }
    let lab = '';
    while (i < s.length && !',():;'.includes(s[i])) lab += s[i++];
    if (nd.children.length) { if (lab) nd.support = Number(lab); } else nd.name = lab.trim();
    if (s[i] === ':') { i++; let L = ''; while (i < s.length && !',();'.includes(s[i])) L += s[i++]; nd.len = Number(L); }
    return nd;
  };
  return node();
}

const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
};

/** Rectangular cladogram. Leaves in tree order, forks at their depth in edges. */
export function cladogram(tree, { focal = null, href = (id) => `#/gene/${id}` } = {}) {
  const leaves = [];
  let maxDepth = 0;
  (function walk(nd, d) {
    nd.depth = d;
    if (!nd.children.length) { nd.row = leaves.length; leaves.push(nd); maxDepth = Math.max(maxDepth, d); return; }
    nd.children.forEach((c) => walk(c, d + 1));
    nd.row = (nd.children[0].row + nd.children[nd.children.length - 1].row) / 2;
  })(tree, 0);
  const ROW = 18, STEP = Math.max(12, Math.min(26, 360 / Math.max(1, maxDepth))), LABEL = 170, PAD = 8;
  const W = PAD * 2 + maxDepth * STEP + LABEL, H = PAD * 2 + leaves.length * ROW;
  const x = (nd) => PAD + (nd.children.length ? nd.depth : maxDepth) * STEP;
  const y = (nd) => PAD + nd.row * ROW + ROW / 2;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'msa-tree', role: 'img',
    'aria-label': `Cladogram of ${leaves.length} genes` });
  (function draw(nd) {
    if (!nd.children.length) {
      const hap = /^PtXaTreH/.test(nd.name) ? 'hap1' : /^PtXaAlbH/.test(nd.name) ? 'hap2' : '';
      svg.append(sv('line', { x1: PAD + nd.depth * STEP, x2: x(nd), y1: y(nd), y2: y(nd), class: 'msa-dots' }));
      const a = sv('a', { href: href(nd.name) },
        sv('text', { x: x(nd) + 5, y: y(nd) + 4, class: `msa-leaf ${hap}${nd.name === focal ? ' focal' : ''}`, 'data-tree-leaf': nd.name }, nd.name));
      svg.append(a);
      return;
    }
    const ys = nd.children.map(y);
    svg.append(sv('line', { x1: x(nd), x2: x(nd), y1: Math.min(...ys), y2: Math.max(...ys), class: 'msa-edge' }));
    for (const c of nd.children) {
      const cx = c.children.length ? x(c) : PAD + c.depth * STEP;
      svg.append(sv('line', { x1: x(nd), x2: cx, y1: y(c), y2: y(c), class: 'msa-edge' }));
      draw(c);
    }
    if (nd.support != null && nd !== tree) {
      svg.append(sv('text', { x: x(nd) - 2, y: y(nd) - 3, class: 'msa-sup', 'text-anchor': 'end' }, nd.support.toFixed(2)));
    }
  })(tree);
  return svg;
}

/** Aligned rows as text blocks of 60 columns with a line marking fully identical columns. */
function alignmentText(aln, width = 60) {
  const L = aln[0].seq.length;
  const pad = Math.max(...aln.map((r) => r.id.length)) + 2;
  const mark = [];
  for (let c = 0; c < L; c++) {
    const ch = aln[0].seq[c];
    mark.push(ch !== '-' && aln.every((r) => r.seq[c] === ch) ? '*' : ' ');
  }
  const lines = [];
  for (let s = 0; s < L; s += width) {
    for (const r of aln) lines.push(r.id.padEnd(pad) + r.seq.slice(s, s + width));
    lines.push(' '.repeat(pad) + mark.slice(s, s + width).join(''), '');
  }
  return { text: lines.join('\n'), L, ident: mark.filter((m) => m === '*').length };
}

/** The card. genes: gene records in the order to keep when the cap applies (most relevant first).
 *  context: a short phrase for the caption, e.g. "this descent group". */
export function alignmentCard(genes, { title = 'Alignment and tree', context = 'these genes', focal = null, file = 'genes' } = {}) {
  const usable = genes.filter((g) => g && g.sq);
  const card = el('div', { class: 'card', 'data-msa': '' },
    el('h2', {}, title, el('span', { class: 'tag' }, 'Kalign and FastTree, run in your browser')));
  if (usable.length < 3) {
    card.append(el('p', { class: 'muted', style: 'margin:0' },
      `A tree needs at least three proteins; ${usable.length === 1 ? 'one' : usable.length === 0 ? 'none' : 'two'} of ${context} `
      + `${usable.length === 1 ? 'has' : 'have'} a protein sequence.`));
    return card;
  }
  const take = usable.slice(0, MSA_CAP);
  const capNote = usable.length > MSA_CAP
    ? `Only the first ${MSA_CAP} of the ${fmt(usable.length)} genes with a protein are used, in the order of the table above. `
    : '';
  const out = el('div', { 'data-msa-out': '' });
  const status = el('p', { class: 'muted', 'data-msa-status': '', style: 'margin:6px 0 0' });
  const btn = el('button', { type: 'button', class: 'btn', 'data-msa-run': '' },
    `Align ${take.length} proteins and draw a tree`);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    out.replaceChildren();
    try {
      status.textContent = 'Fetching the proteins…';
      const seqs = await Promise.all(take.map((g) => loadSequences(g).then((s) => ({ id: g.id, seq: (s && s.p) || '' }))));
      const recs = seqs.filter((r) => r.seq);
      if (recs.length < 3) throw new Error('fewer than three proteins could be fetched');
      const { aln, newick, ms } = await alignAndTree(recs, (t) => { status.textContent = t; });
      const { text, L, ident } = alignmentText(aln);
      status.textContent = `${recs.length} proteins aligned over ${fmt(L)} columns, ${fmt(ident)} of them identical in every protein. `
        + `Took ${(ms / 1000).toFixed(1)} s on this device.`;
      const tree = parseNewick(newick);
      out.replaceChildren(
        el('h3', { class: 'msa-h' }, 'Tree'),
        el('div', { class: 'scroll-x msa-tree-wrap' }, cladogram(tree, { focal })),
        el('p', { class: 'arr-note' },
          'Branching order only: every branch is drawn the same length. The tree is built from the protein '
          + 'alignment alone, so it can disagree with the duplication calls, which also use gene order and '
          + 'synonymous-site divergence. It has no root. The program returns an unrooted tree and it is drawn '
          + 'from an arbitrary point, so "which split came first" cannot be read from it; that needs an outgroup '
          + 'from another species. Numbers at the forks are local support values from 0 to 1, not bootstrap '
          + 'percentages. Branch lengths are in the tree text.'),
        el('div', { class: 'msa-actions' },
          el('button', { type: 'button', class: 'btn', 'data-msa-dl': 'tree', onclick: () => downloadText(`717genehub_${file}_tree.nwk`, newick + '\n') }, 'Download tree (Newick)'),
          el('button', { type: 'button', class: 'btn', 'data-msa-dl': 'aln', onclick: () => downloadText(`717genehub_${file}_alignment.fa`, aln.map((r) => `>${r.id}\n${r.seq}\n`).join('')) }, 'Download alignment (FASTA)')),
        el('details', { class: 'msa-aln' }, el('summary', {}, `Show the alignment (${fmt(L)} columns; * = identical in all)`),
          el('pre', { class: 'mono seq-pre msa-pre' }, text)));
    } catch (e) {
      status.textContent = `Could not align: ${e.message || e}`;
    } finally {
      btn.disabled = false;
    }
  });
  card.append(
    el('p', { style: 'margin:0 0 8px;font-size:13.5px' },
      `Aligns the proteins of ${context} and builds a gene tree from the alignment. ${capNote}`
      + 'Nothing is sent anywhere: both programs run on this device.'),
    btn, status, out);
  return card;
}
