// Links from the hub to its two companion sites: the genome browser (with its region-sequence
// page) and BLAST in the browser. Every address the hub writes to either site is built here, so
// the agreed address forms live in one place:
//
//   genome browser   <BROWSER>?loc=<HAP1|HAP2>:<chr>:<start>-<end>
//   region sequence  <BROWSER>region.html?hap=&chr=&start=&end=&strand=&up=&down=
//   BLAST            <BLAST>#program=<program>&db=<database>&q=<URL-encoded FASTA>
//
// The companion sites take 1-based, inclusive coordinates. The hub's gene and array records keep
// BED-style spans (0-based start, end inclusive in 1-based terms), so every start passed in here
// is a record start and is shifted by one on the way out (oneBased). Chromosome names are spelled
// exactly as the gene records spell them.
import { el } from './dom.js';

export const GENOME_BROWSER_URL = 'https://chenhsieh.github.io/717-genome-browser/';
export const BLAST_URL = 'https://chenhsieh.github.io/717-blast-wasm/';

/** Padding either side of a gene when it is opened in the genome browser. */
export const BROWSER_PAD = 2000;
/** Default upstream length for a region-sequence request: a typical promoter window. */
export const DEFAULT_UPSTREAM = 2000;

const HAP = (h) => (String(h).toLowerCase() === 'hap2' ? 'HAP2' : 'HAP1');
const int = (n) => Math.max(0, Math.round(Number(n) || 0));
/** A record (BED, 0-based) start as the 1-based first base the companion sites expect. */
export const oneBased = (bedStart) => int(bedStart) + 1;

/** The genome browser opened on a record span (BED start, end), widened by `pad` bases each side. */
export function browserHref(hap, chr, start, end, pad = 0) {
  const s = Math.max(1, oneBased(start) - int(pad));
  const e = Math.max(s, int(end) + int(pad));
  return `${GENOME_BROWSER_URL}?loc=${HAP(hap)}:${encodeURIComponent(chr)}:${s}-${e}`;
}

/** The genome browser opened on one gene, with BROWSER_PAD either side. */
export const geneBrowserHref = (g, pad = BROWSER_PAD) => browserHref(g.hap, g.chr, g.start, g.end, pad);

/** The region-sequence page for a gene's span, with extra bases upstream and downstream taken
 *  relative to the gene's strand. */
export function regionHref(g, up = 0, down = 0) {
  const p = new URLSearchParams({
    hap: HAP(g.hap), chr: g.chr, start: String(oneBased(g.start)), end: String(int(g.end)),
    strand: g.strand === '-' ? '-' : '+',
  });
  if (int(up)) p.set('up', String(int(up)));
  if (int(down)) p.set('down', String(int(down)));
  return `${GENOME_BROWSER_URL}region.html?${p.toString()}`;
}

/** BLAST with the query box filled in. `fasta` is a whole FASTA record. */
export function blastHref(program, db, fasta) {
  return `${BLAST_URL}#program=${encodeURIComponent(program)}&db=${encodeURIComponent(db)}`
    + `&q=${encodeURIComponent(fasta)}`;
}

/** One unwrapped FASTA record for a BLAST query: shortest form that still names the gene. */
export const queryFasta = (g, what, seq) => `>${g.id} ${what}\n${seq}\n`;

/** A link to one of the companion sites; they open in a new tab so the gene page stays put. */
export const outLink = (href, text, attrs = {}) =>
  el('a', { href, target: '_blank', rel: 'noopener', ...attrs }, text);

/** "View both in the genome browser": one link per haplotype. `sides` is a list of
 *  { hap, chr, start, end, label } spans; a side may be null while it is still being worked out. */
export function bothInBrowser(sides, pad = BROWSER_PAD) {
  const box = el('p', { class: 'site-out', 'data-browser-both': '' });
  const fill = (list) => {
    const ok = list.filter(Boolean);
    box.replaceChildren(el('span', { class: 'site-out-lead' }, 'View both in the genome browser: '),
      ...ok.flatMap((s, i) => [i ? ' · ' : '',
        outLink(browserHref(s.hap, s.chr, s.start, s.end, pad), s.label || `${HAP(s.hap)} ${s.chr}`,
          { class: 'mono', 'data-browser-hap': HAP(s.hap) })]));
    box.hidden = !ok.length;
  };
  fill(sides);
  box.update = fill;
  return box;
}

/** The header's Tools menu: the two companion sites, one line each. */
export function toolsMenu() {
  const item = (href, name, what, key) => el('a', { href, target: '_blank', rel: 'noopener', 'data-tool': key },
    el('span', { class: 'tool-name' }, name), el('span', { class: 'tool-what' }, what));
  const panel = el('div', { class: 'navmenu-panel tools-panel' },
    item(BLAST_URL, 'BLAST', 'Search a protein or DNA sequence against the genes of both haplotypes, in your browser.', 'blast'),
    item(GENOME_BROWSER_URL, 'Genome browser', 'Both haplotype assemblies with their gene models, and sequence for any region.', 'browser'));
  const menu = el('details', { class: 'navmenu', 'data-tools-menu': '' }, el('summary', {}, 'Tools'), panel);
  panel.addEventListener('click', () => { menu.open = false; });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') menu.open = false; });
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.open = false; });
  return menu;
}
