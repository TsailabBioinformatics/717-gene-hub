// Module: transcripts. Every transcript of the gene in the v5.1 annotation, drawn one row each
// with the primary marked, with per-transcript lengths, links to the genome browser and to the
// region's sequence, and FASTA of every transcript. The structures come from data/tx (one range
// read); the sequences are rebuilt here from the genomic span in data/seq (core/transcripts.js),
// which the data build checks base for base against the annotation release.
import { el, fmt } from '../core/dom.js';
import { loadTranscripts, loadSequences, dataVersion } from '../core/data.js';
import { downloadText } from '../core/fasta.js';
import { rebuild, txSpan, geneLength, codingParts } from '../core/transcripts.js';
import { svgEl } from '../core/locusfig.js';

const BROWSER = 'https://chenhsieh.github.io/717-genome-browser/';
const BLAST = 'https://chenhsieh.github.io/717-blast-wasm/';
const HAP = (g) => (g.hap === 'hap1' ? 'HAP1' : 'HAP2');

/** The transcript number asked for in the address (…/gene/PtXaTreH.05G186800.2), or null. */
function askedFor(g) {
  let h = '';
  try { h = decodeURIComponent(location.hash || ''); } catch { return null; }
  const m = h.match(/^#\/gene\/(.+?)\.(\d+)(\.p)?$/i);
  return m && m[1].toLowerCase() === g.id.toLowerCase() ? Number(m[2]) : null;
}

function figure(g, txs, asked) {
  const L = geneLength(txs);
  // Sized to the screen when drawn, so the labels stay readable on a phone instead of
  // shrinking with a fixed-width drawing.
  const W = Math.round(Math.min(720, Math.max(300, (window.innerWidth || 720) - 60)));
  const left = W < 520 ? 82 : 118;
  const right = 14;
  const rowH = 26;
  const top = 6;
  const H = top + txs.length * rowH + 34;
  const X = (v) => left + (v / L) * (W - left - right);
  // reverse-strand genes are flipped so every row reads 5' to 3', left to right
  const five = (o, n) => (g.strand === '-' ? L - o - n : o);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'tx-svg', style: `max-width:${W}px`, role: 'img', 'data-tx-figure': '',
    'aria-label': `Exon structure of the ${txs.length} transcript${txs.length === 1 ? '' : 's'} of ${g.id}, drawn 5′ to 3′` });
  txs.forEach((t, i) => {
    const y = top + i * rowH;
    const row = svgEl('g', { class: `tx-row${t.p ? ' primary' : ''}${asked === t.n ? ' asked' : ''}`, 'data-tx': t.n });
    if (asked === t.n) row.append(svgEl('rect', { x: 0, y: y - 2, width: W, height: rowH - 2, class: 'tx-hilite' }));
    row.append(svgEl('text', { x: 4, y: y + 14, class: 'tx-lab' }, `.${t.n}`));
    if (t.p) row.append(svgEl('text', { x: 30, y: y + 14, class: 'tx-prim' }, 'primary'));
    const a = five(t.x[0][0], 0);
    const lastEx = t.x[t.x.length - 1];
    const b = five(lastEx[0] + lastEx[1], 0);
    row.append(svgEl('line', { x1: X(Math.min(a, b)), x2: X(Math.max(a, b)), y1: y + 10, y2: y + 10, class: 'tx-intron' }));
    for (const [o, n] of t.x) {
      const s = five(o, n);
      row.append(svgEl('rect', { x: X(s), y: y + 6, width: Math.max(1, X(s + n) - X(s)), height: 8, class: 'tx-utr' }));
    }
    for (const [o, n] of codingParts(t)) {
      const s = five(o, n);
      row.append(svgEl('rect', { x: X(s), y: y + 2, width: Math.max(1, X(s + n) - X(s)), height: 16, class: 'tx-cds' }));
    }
    svg.append(row);
  });
  const ay = top + txs.length * rowH + 8;
  svg.append(svgEl('line', { x1: left, x2: W - right, y1: ay, y2: ay, class: 'tx-axis' }));
  svg.append(svgEl('text', { x: left, y: ay + 18, class: 'tx-tick' }, '5′   0 kb'));
  svg.append(svgEl('text', { x: W - right, y: ay + 18, class: 'tx-tick', 'text-anchor': 'end' }, `${(L / 1000).toFixed(2)} kb   3′`));
  return svg;
}

function header(g, txs, t, kind, len) {
  const [a, b] = txSpan(g, txs, t);
  return `>${g.id}.${t.n} ${kind} len=${len} gene=${g.id}${t.p ? ' primary' : ''} ${HAP(g)} `
    + `${g.chr}:${a}-${b}(${g.strand}) Phytozome v5.1, 717 Gene Hub v${dataVersion()}`;
}
const wrap = (s) => s.replace(/(.{60})/g, '$1\n').replace(/\n$/, '');

function geneCard(g) {
  if (!g.tx) return null;
  const body = el('div', {}, el('p', { class: 'muted', style: 'margin:0' }, 'Fetching the transcripts…'));
  const card = el('div', { class: 'card', 'data-card': 'transcripts' },
    el('h2', {}, 'Transcripts', el('span', { class: 'tag' }, 'Phytozome v5.1')), body);
  loadTranscripts(g).then((txs) => {
    const asked = askedFor(g);
    const n = txs.length;
    const [pa, pb] = txSpan(g, txs, txs[0]);
    const intro = n === 1
      ? el('p', { class: 'tx-intro' }, 'This gene has one transcript in the annotation.')
      : el('p', { class: 'tx-intro' }, `This gene has ${n} transcripts in the annotation. The primary one `
        + `(.${txs[0].n}) is the transcript every other card on this page describes.`);
    const note = asked != null && !txs.some((t) => t.n === asked)
      ? el('p', { class: 'warn', 'data-tx-missing': '' }, `There is no transcript ${g.id}.${asked}; this gene has `
        + `${n === 1 ? 'one' : n}: ${txs.map((t) => `.${t.n}`).join(', ')}.`)
      : null;

    const rows = txs.map((t) => {
      const [a, b] = txSpan(g, txs, t);
      const loc = `${BROWSER}?loc=${HAP(g)}:${g.chr}:${a}-${b}`;
      const region = `${BROWSER}region.html?hap=${HAP(g)}&chr=${encodeURIComponent(g.chr)}&start=${a}&end=${b}&strand=${g.strand}`;
      const blast = el('a', { class: 'tx-link', 'data-tx-blast': t.n, target: '_blank', rel: 'noopener', 'aria-disabled': 'true' }, 'BLAST protein');
      const tr = el('tr', { class: `${t.p ? 'primary' : ''}${asked === t.n ? ' asked' : ''}`, 'data-tx-row': t.n },
        el('td', { class: 'mono' }, `${g.id}.${t.n}`, t.p ? el('span', { class: 'badge tx-badge' }, 'primary') : null),
        el('td', { class: 'num', 'data-label': 'Exons' }, String(t.x.length)),
        el('td', { class: 'num mono', 'data-label': 'Protein (aa)' }, fmt(t.lp)),
        el('td', { class: 'num mono', 'data-label': 'CDS (nt)' }, fmt(t.lc)),
        el('td', { class: 'num mono', 'data-label': 'Transcript (nt)' }, fmt(t.lt)),
        el('td', { class: 'tx-links' },
          el('a', { class: 'tx-link', href: loc, target: '_blank', rel: 'noopener', 'data-tx-browser': t.n }, 'Genome browser'),
          el('a', { class: 'tx-link', href: region, target: '_blank', rel: 'noopener', 'data-tx-region': t.n }, 'Region sequence'),
          blast));
      return [tr, t, blast];
    });

    const fastaBtns = [['p', 'Protein', 'protein', 'faa'], ['c', 'CDS', 'cds', 'fna'], ['t', 'Transcript', 'transcript', 'fna']]
      .map(([k, label, word, ext]) => {
        const b = el('button', { type: 'button', class: 'btn', 'data-tx-fasta': k }, label);
        b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            const s = await loadSequences(g);
            const text = txs.map((t) => { const r = rebuild(s.g, g.strand, txs, t); return `${header(g, txs, t, word, r[k].length)}\n${wrap(r[k])}\n`; }).join('');
            downloadText(`${g.id}.all_transcripts.${word}.${ext}`, text);
          } catch (e) { b.textContent = `Could not fetch the sequence: ${e.message}`; }
          b.disabled = false;
        });
        return b;
      });

    body.replaceChildren(intro, ...(note ? [note] : []),
      el('div', { class: 'scroll-x' }, figure(g, txs, asked)),
      el('p', { class: 'arr-note' }, 'Each row is one transcript, drawn 5′ to 3′ on one axis in base pairs. Tall blocks are '
        + 'coding exons, short blocks untranslated parts of exons, lines introns.'),
      el('div', { class: 'tx-table-wrap' }, el('table', { class: 'data tx-table' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Transcript'), el('th', { class: 'num' }, 'Exons'),
          el('th', { class: 'num' }, 'Protein (aa)'), el('th', { class: 'num' }, 'CDS (nt)'),
          el('th', { class: 'num' }, 'Transcript (nt)'), el('th', {}, ''))),
        el('tbody', {}, ...rows.map((r) => r[0])))),
      el('p', { class: 'tx-dl' }, el('span', {}, `All ${n === 1 ? '' : `${n} `}transcript${n === 1 ? '' : 's'} as FASTA: `), ...fastaBtns),
      el('p', { class: 'muted', style: 'font-size:12px;margin:8px 0 0' },
        `Positions are on ${HAP(g)} ${g.chr}, counted from 1; the primary transcript runs from ${fmt(pa)} to ${fmt(pb)}. `
        + 'The genome browser and the region sequence open on a separate site; the region sequence is the '
        + 'stretch of genome under the transcript, introns included. The FASTA and BLAST sequences are the spliced ones.'));

    // BLAST links carry the protein itself, so they are filled in once the sequence is here.
    loadSequences(g).then((s) => {
      for (const [, t, a] of rows) {
        const p = rebuild(s.g, g.strand, txs, t).p;
        const q = `>${g.id}.${t.n}\n${p}`;
        a.href = `${BLAST}#program=blastp&db=717_protein&q=${encodeURIComponent(q)}`;
        a.removeAttribute('aria-disabled');
      }
    }).catch(() => rows.forEach(([, , a]) => a.remove()));

    if (asked != null) requestAnimationFrame(() => card.scrollIntoView({ block: 'start' }));
  }).catch((e) => { body.replaceChildren(el('p', { class: 'muted' }, `Could not fetch the transcripts: ${e.message}`)); });
  return card;
}

export default { id: 'transcripts', label: 'Transcripts', geneCard };
