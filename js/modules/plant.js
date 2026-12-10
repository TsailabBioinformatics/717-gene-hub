// Gene card: the tissue means drawn on a poplar plant, in the manner of an eFP browser picture.
//
// The values are exactly the Tissues view's: the gene record's mean TPM in each of the 9 tissue
// groups of the 222-sample reference panel (`x.p.t`), the same groups in the same names. Nothing
// is recomputed or merged here, so the picture and the table cannot disagree.
//
// The plant is drawn by hand for this site (simple paths, no traced image). Each organ is one
// SVG group carrying data-tissue, filled from a viridis ramp; every organ is also labelled with
// its group name and value beside the drawing, so colour is never the only carrier.
//
// Both alleles: the gene and its allele on the other haplotype can be switched, and the colour
// scale is shared between them by default so the two pictures can be compared by eye.
import { el, clear } from '../core/dom.js';
import { getGene } from '../core/data.js';
import { svgEl } from '../core/locusfig.js';
import { viridis } from '../core/palette.js';
import { PAPER_TISSUES } from '../core/paper.js';

const NAME = {
  leaf_young: 'young leaf', leaf: 'leaf', leaf_old: 'old leaf', xylem: 'xylem', bark: 'bark',
  root: 'root', stem: 'stem', bud: 'bud', catkin: 'catkin',
};
const W = 400;
const H = 440;
const GROUND = 330;

const tpm = (v) => (v == null ? '–' : v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const hapName = (id) => (id.startsWith('PtXaTreH') ? 'HAP1' : 'HAP2');

/** A poplar leaf: broad, rounded at the base, drawn to a point; base at (0,0) pointing along +x. */
function leaf(x, y, size, angle, tissue) {
  const blade = 'M0,0 C-0.08,-0.62 0.58,-0.78 1,0 C0.58,0.78 -0.08,0.62 0,0 Z';
  return svgEl('g', { transform: `translate(${x},${y}) rotate(${angle}) scale(${size})`, 'data-organ': tissue },
    svgEl('path', { d: blade, class: 'pl-fill', 'vector-effect': 'non-scaling-stroke' }),
    svgEl('path', { d: 'M0.04,0 L0.9,0', class: 'pl-vein', 'vector-effect': 'non-scaling-stroke' }));
}
/** A short leaf stalk from the stem to a leaf base. */
const petiole = (x1, y1, x2, y2) => svgEl('path', { d: `M${x1},${y1} L${x2},${y2}`, class: 'pl-petiole' });
/** A bud: a small pointed teardrop, tip at (x, y - h). */
const bud = (x, y, w, h, angle = 0) => svgEl('path', {
  d: `M${x},${y} C${x - w},${y - h * 0.35} ${x - w * 0.4},${y - h * 0.8} ${x},${y - h} `
    + `C${x + w * 0.4},${y - h * 0.8} ${x + w},${y - h * 0.35} ${x},${y} Z`,
  transform: angle ? `rotate(${angle} ${x} ${y})` : null, class: 'pl-fill' });

/** The plant, organ groups left unfilled; returns {svg, organs: {tissue: [groups]}, anchors}. */
function drawPlant() {
  const organs = {};
  const g = (tissue, ...kids) => {
    const n = svgEl('g', { 'data-tissue': tissue, class: 'pl-organ', tabindex: '0', role: 'img' }, ...kids);
    (organs[tissue] ||= []).push(n);
    return n;
  };
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'pl-svg', role: 'group',
    'aria-label': 'Poplar plant with each organ coloured by this gene’s mean expression' });

  // soil, neutral
  svg.append(svgEl('rect', { x: 20, y: GROUND, width: 230, height: H - GROUND - 6, rx: 6, class: 'pl-soil' }),
    svgEl('path', { d: `M16,${GROUND} L254,${GROUND}`, class: 'pl-ground' }));

  // roots
  const roots = [
    `M150,${GROUND} C148,350 140,372 120,392`, `M120,392 C108,402 92,404 78,412`,
    `M150,${GROUND} C153,355 160,378 186,398`, `M186,398 C200,406 214,404 226,414`,
    `M150,${GROUND} C150,360 151,392 148,424`, `M135,368 C120,366 104,360 92,350`,
    `M160,372 C176,368 192,360 206,348`, `M148,404 C138,410 130,420 126,428`,
  ];
  svg.append(g('root', ...roots.map((d, i) => svgEl('path', { d, class: 'pl-root', 'stroke-width': i < 3 ? 7 : 4 }))));

  // trunk: bark on the outside, xylem within, drawn as a cut-open stem
  svg.append(g('bark',
    svgEl('path', { d: `M136,${GROUND} L141,200 L146,200 L144,${GROUND} Z`, class: 'pl-fill' }),
    svgEl('path', { d: `M156,${GROUND} L154,200 L159,200 L164,${GROUND} Z`, class: 'pl-fill' })));
  svg.append(g('xylem', svgEl('path', { d: `M144,${GROUND} L146,200 L154,200 L156,${GROUND} Z`, class: 'pl-fill' })));

  // side branch with a hanging catkin
  svg.append(svgEl('path', { d: 'M141,232 C122,226 104,222 90,224', class: 'pl-twig' }));
  const catkin = [];
  for (let k = 0; k < 9; k++) {
    const cy = 234 + k * 7.2; const cx = 88 + Math.sin(k / 2.4) * 3;
    catkin.push(svgEl('ellipse', { cx, cy, rx: 7 - k * 0.32, ry: 5.2, class: 'pl-fill' }));
  }
  svg.append(g('catkin', ...catkin));

  // old leaves, low on the plant
  svg.append(petiole(142, 220, 108, 214), petiole(158, 214, 186, 214));
  svg.append(g('leaf_old', leaf(108, 214, 56, 196, 'leaf_old'), leaf(186, 214, 62, 14, 'leaf_old')));

  // young stem
  svg.append(g('stem', svgEl('path', { d: 'M146,201 L148,62 L152,62 L154,201 Z', class: 'pl-fill' })));

  // mature leaves
  svg.append(petiole(148, 162, 122, 146), petiole(152, 128, 178, 116));
  svg.append(g('leaf', leaf(122, 146, 48, 212, 'leaf'), leaf(178, 116, 52, -20, 'leaf')));

  // young leaves near the tip
  svg.append(petiole(149, 92, 132, 82), petiole(151, 80, 166, 72));
  svg.append(g('leaf_young', leaf(132, 82, 26, 220, 'leaf_young'), leaf(166, 72, 24, -35, 'leaf_young')));

  // buds: the shoot tip and one in a leaf axil
  svg.append(g('bud', bud(150, 64, 7, 22), bud(153, 130, 4.5, 13, 40)));

  // where each label's leader line starts
  const anchors = {
    bud: [150, 46], leaf_young: [178, 64], leaf: [214, 104], stem: [152, 176],
    leaf_old: [232, 216], bark: [161, 262], xylem: [150, 296], root: [210, 352], catkin: [80, 290],
  };
  return { svg, organs, anchors };
}

/** Label column: tissue name and value, joined to its organ by a leader line. */
function labels(svg, anchors) {
  const rightY = { bud: 40, leaf_young: 72, leaf: 108, stem: 160, leaf_old: 208, bark: 250, xylem: 292, root: 352 };
  const out = {};
  for (const [t, y] of Object.entries(rightY)) {
    const [ax, ay] = anchors[t];
    svg.append(svgEl('path', { d: `M${ax},${ay} L${262},${y}`, class: 'pl-leader' }));
    const txt = svgEl('text', { x: 266, y: y + 4, class: 'pl-label', 'data-label': t },
      svgEl('tspan', { class: 'pl-name' }, NAME[t] + ' '), svgEl('tspan', { class: 'pl-val' }, ''));
    svg.append(txt);
    out[t] = txt;
  }
  // the catkin hangs on the left, so its label sits below it
  const [cx, cy] = anchors.catkin;
  svg.append(svgEl('path', { d: `M${cx},${cy} L${54},${312}`, class: 'pl-leader' }));
  const txt = svgEl('text', { x: 10, y: 324, class: 'pl-label', 'data-label': 'catkin' },
    svgEl('tspan', { class: 'pl-name' }, 'catkin '), svgEl('tspan', { class: 'pl-val' }, ''));
  svg.append(txt);
  out.catkin = txt;
  return out;
}

/** Colour bar with numbers: linear TPM or log2(TPM + 1), labelled in TPM either way. */
function scaleBar(max, log) {
  const w = 300; const h = 12;
  const svg = svgEl('svg', { viewBox: `0 0 ${w + 40} 40`, class: 'pl-scale', role: 'img',
    'aria-label': `Colour scale from 0 to ${tpm(max)} TPM${log ? ', logarithmic' : ''}` });
  const id = 'pl-grad-' + Math.random().toString(36).slice(2, 8);
  const grad = svgEl('linearGradient', { id, x1: 0, x2: 1, y1: 0, y2: 0 });
  for (let k = 0; k <= 8; k++) grad.append(svgEl('stop', { offset: `${k * 12.5}%`, 'stop-color': viridis(k / 8) }));
  svg.append(svgEl('defs', {}, grad), svgEl('rect', { x: 20, y: 2, width: w, height: h, fill: `url(#${id})`, class: 'pl-bar' }));
  const ticks = [0, 0.5, 1].map((f) => (log ? 2 ** (f * Math.log2(max + 1)) - 1 : f * max));
  ticks.forEach((v, k) => {
    const x = 20 + (k / 2) * w;
    svg.append(svgEl('path', { d: `M${x},${2 + h} L${x},${h + 7}`, class: 'pl-tick' }),
      svgEl('text', { x, y: h + 20, 'text-anchor': k === 0 ? 'start' : k === 2 ? 'end' : 'middle', class: 'pl-tickl' },
        tpm(v)));
  });
  return svg;
}

function geneCard(g, man) {
  const p = g.x && g.x.p;
  if (!p || !p.t) return null;
  const panelN = (((man || {}).dissertation || {}).tau || {}).panel_n || {};
  const holder = el('div', { class: 'pl-holder' });
  const readout = el('p', { class: 'pl-readout', 'aria-live': 'polite' },
    'Tap or hover an organ for its value.');
  const switches = el('div', { class: 'pl-switch', role: 'group', 'aria-label': 'Which allele' });
  const scaleSw = el('div', { class: 'pl-switch', role: 'group', 'aria-label': 'Colour scale' });
  const card = el('div', { class: 'card', 'data-card': 'plant' },
    el('h2', {}, 'Expression picture', el('span', { class: 'tag' }, 'tissue means')),
    el('p', { class: 'sub', style: 'margin:0 0 8px' },
      'The mean TPM in each tissue group, the same values as the Tissues table, painted onto a '
      + 'drawn poplar. Darker purple is lower, yellow is higher. The trunk is drawn cut open: '
      + 'bark outside, xylem within. Leaf ages are separate groups.'),
    el('div', { class: 'pl-controls' }, switches, scaleSw),
    holder, readout,
    el('p', { class: 'muted', style: 'font-size:12.5px;margin:6px 0 0' },
      'The drawing places each tissue group; it is not a map of where in the organ the samples '
      + 'were taken.'));

  const state = { gene: g, other: null, log: false, shared: true };

  function paint() {
    clear(holder);
    const cur = state.gene; const t = cur.x.p.t;
    const genes = state.shared && state.other && state.other.x && state.other.x.p ? [g, state.other] : [cur];
    const max = Math.max(0.1, ...genes.flatMap((x) => PAPER_TISSUES.map((k) => x.x.p.t[k] || 0)));
    const f = (v) => (state.log ? Math.log2((v || 0) + 1) / Math.log2(max + 1) : (v || 0) / max);
    const { svg, organs, anchors } = drawPlant();
    const lab = labels(svg, anchors);
    for (const tis of PAPER_TISSUES) {
      const v = t[tis];
      const fill = viridis(f(v));
      for (const n of organs[tis] || []) {
        n.querySelectorAll('.pl-fill').forEach((s) => s.setAttribute('fill', fill));
        n.querySelectorAll('.pl-root').forEach((s) => s.setAttribute('stroke', fill));
        n.setAttribute('data-value', v == null ? '' : String(v));
        n.setAttribute('aria-label', `${NAME[tis]}: ${tpm(v)} TPM`);
        n.append(svgEl('title', {}, `${NAME[tis]}: ${tpm(v)} TPM`));
        const say = () => {
          svg.querySelectorAll('.pl-organ.on').forEach((x) => x.classList.remove('on'));
          (organs[tis] || []).forEach((x) => x.classList.add('on'));
          readout.textContent = `${cur.id}, ${NAME[tis]}: mean ${tpm(v)} TPM`
            + (panelN[tis] != null ? ` over ${panelN[tis]} samples` : '') + '.';
        };
        n.addEventListener('pointerenter', say);
        n.addEventListener('focus', say);
        n.addEventListener('click', say);
      }
      lab[tis].querySelector('.pl-val').textContent = tpm(v);
      if (cur.x.p.top === tis) lab[tis].classList.add('pl-top');
    }
    holder.append(el('div', { class: 'pl-which mono' }, `${cur.id} · ${hapName(cur.id)}`), svg,
      el('div', { class: 'pl-scalewrap' }, el('span', { class: 'pl-unit' }, 'Mean TPM'), scaleBar(max, state.log)),
      el('p', { class: 'muted', style: 'font-size:12.5px;margin:2px 0 0' },
        genes.length > 1
          ? `One scale for both alleles, up to the highest tissue mean of either (${tpm(max)} TPM).`
          : `Scale up to this gene’s highest tissue mean (${tpm(max)} TPM).`));
  }

  function chip(label, pressed, onClick, attrs = {}) {
    const b = el('button', { type: 'button', class: 'cv-chip', 'aria-pressed': String(pressed), ...attrs }, label);
    b.addEventListener('click', () => {
      b.parentNode.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      onClick();
    });
    return b;
  }
  switches.append(chip(`${hapName(g.id)} ${g.id}`, true, () => { state.gene = g; paint(); }, { 'data-pl-allele': g.id }));
  scaleSw.append(
    chip('Linear', true, () => { state.log = false; paint(); }, { 'data-pl-scale': 'linear' }),
    chip('Log scale', false, () => { state.log = true; paint(); }, { 'data-pl-scale': 'log' }));
  paint();

  if (g.allele && g.allele.id) {
    getGene(g.allele.id).catch(() => null).then((o) => {
      if (!o || !o.x || !o.x.p || !o.x.p.t) {
        switches.append(el('span', { class: 'muted', style: 'font-size:12.5px' },
          `The allele ${g.allele.id} has no tissue means.`));
        return;
      }
      state.other = { ...o, hap: o.hap };
      switches.append(chip(`${hapName(o.id)} ${o.id}`, false, () => { state.gene = state.other; paint(); },
        { 'data-pl-allele': o.id }));
      paint();
    });
  } else {
    switches.append(el('span', { class: 'muted', style: 'font-size:12.5px' }, 'No allele on the other haplotype.'));
  }
  return card;
}

export default { id: 'plant', label: 'Expression picture', geneCard };
