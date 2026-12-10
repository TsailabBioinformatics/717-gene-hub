// #/downloads -- the files behind the dissertation, served from this site with their checksums.
// The list is downloads/index.json, written by scripts/make_downloads.py from the release
// bundle; nothing on this page is typed by hand.
import { el, fmt } from '../core/dom.js';
import { SITE_URL, CONTACT, CITE_NOTE } from '../core/paper.js';
import { loadGenomeFiles } from '../core/data.js';

// Groups in the release bundle that are not shown to readers. The supplementary tables belong
// to the maintainer's dissertation; the files stay on disk, only the listing hides them. Delete
// this set (and the filter below) to list them again.
const HIDDEN_GROUPS = new Set(['Supplementary tables']);

const size = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);

/** The whole genome and annotation, the same files the genome browser site reads; sizes and
 *  checksums are computed from the files themselves at release time (scripts/build_genome_files.py). */
function genomeCard(gf) {
  if (!gf || !Array.isArray(gf.files)) return null;
  const cell = (f) => (f.bytes == null ? el('span', { class: 'muted' }, 'not posted yet') : size(f.bytes));
  const mb = (b) => `${(b / 1e6).toFixed(1)} Mb`;
  const genome = gf.files.filter((f) => f.kind === 'genome');
  const kinds = [...new Set(gf.files.map((f) => f.kind))];
  return el('div', { class: 'card', 'data-genome-files': gf.posted },
    el('h2', {}, 'Genome and annotation'),
    el('p', { style: 'margin:0 0 6px;font-size:13.5px' },
      'Both haplotypes of clone 717-1B4: the assembly (v5.0) and the gene annotation (v5.1), compressed with gzip. '
      + 'These are the files the companion ', el('a', { href: 'https://chenhsieh.github.io/717-genome-browser/', target: '_blank', rel: 'noopener' }, 'genome browser'),
      ' reads. Check a download with ', el('span', { class: 'mono' }, 'sha256sum <file>'), ' (', el('span', { class: 'mono' }, 'shasum -a 256 <file>'),
      ' on macOS) against the checksum shown.'),
    genome.length ? el('p', { style: 'margin:0 0 6px;font-size:13px' },
      'Each haplotype\u2019s sequence comes as two files, because the host does not accept files over 100 MB. '
      + 'Joined, they hold the whole haplotype: ',
      el('span', { class: 'mono' }, `zcat ${genome.filter((f) => f.hap === 'HAP1').map((f) => f.name).join(' ')} > HAP1.fa`), '.')
      : el('p', { class: 'muted', style: 'margin:0 0 6px;font-size:13px' }, 'The genome sequence files are not posted yet.'),
    el('div', { class: 'warn', style: 'margin:6px 0 8px', 'data-genome-citation': '' },
      el('strong', {}, 'Please cite the genome paper when you use these files: '), gf.citation, ' ',
      el('a', { href: `https://doi.org/${gf.citation_doi}`, target: '_blank', rel: 'noopener' }, `doi:${gf.citation_doi}`)),
    // One block per kind of file, the two haplotypes side by side, stacking on a phone.
    el('div', { 'data-genome-table': '' }, ...kinds.map((kind) => {
      const all = gf.files.filter((f) => f.kind === kind);
      return el('div', { style: 'border-top:1px solid var(--line-2);padding:8px 0' },
        el('div', { style: 'font-size:13px' }, el('strong', {}, all[0].label), el('span', { class: 'muted' }, `: ${all[0].what}`)),
        el('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:6px 18px;margin-top:4px' },
          ...all.map((f) => el('div', { 'data-genome-file': f.name, style: 'font-size:12px' },
            el('span', { class: 'muted' }, f.hap === 'HAP1' ? 'HAP1 (P. tremula) ' : 'HAP2 (P. alba) '),
            f.bytes == null ? el('span', { class: 'mono muted' }, f.name)
              : el('a', { href: f.href, download: '', class: 'mono' }, f.name),
            ' ', cell(f),
            f.part ? el('div', { class: 'muted', style: 'font-size:11px' },
              `${f.first} to ${f.last}, ${fmt(f.n_sequences)} sequences, ${mb(f.bases)}`) : null,
            f.sha256 ? el('div', { class: 'mono', title: 'SHA-256 checksum',
              style: 'font-size:10.5px;word-break:break-all' }, `SHA-256 ${f.sha256}`) : null))));
    })),
    el('p', { class: 'muted', style: 'margin:6px 0 0;font-size:12px' },
      `Sizes and checksums last checked ${gf.checked}. Protein, coding and transcript sequences for a gene or a list of genes are on the gene pages and in `,
      el('a', { href: '#/browse' }, 'Browse'), '; see also ', el('a', { href: '#/data-access' }, 'reading the hub from a script'), '.'));
}

export async function downloadsView(man) {
  const gf = await loadGenomeFiles().catch(() => null);
  let idx = null;
  try {
    const r = await fetch('downloads/index.json', { cache: 'no-cache' });
    if (r.ok) idx = await r.json();
  } catch { /* shown below */ }
  if (idx && Array.isArray(idx.files)) idx = { ...idx, files: idx.files.filter((f) => !HIDDEN_GROUPS.has(f.group)) };
  const head = [el('h1', {}, 'Downloads'),
    el('p', { class: 'sub' },
      'The genome and its annotation, and the gene duplication, cross-haplotype and lineage-specific gene tables, '
      + `as versioned files with checksums. Site data version ${man.data_version}.`), genomeCard(gf)];
  if (!idx || !(idx.files || []).length) {
    return el('div', { 'data-downloads': 'empty' }, ...head,
      el('div', { class: 'card' },
        el('p', { style: 'margin:0' },
          'The release files are not posted yet. Until they are, the per-gene data of this site can be '
          + 'exported from ', el('a', { href: '#/browse' }, 'Browse'), ' (Export TSV), and requests can be sent to ',
          el('a', { href: `mailto:${CONTACT}` }, CONTACT), '.')));
  }
  const groups = [...new Set(idx.files.map((f) => f.group))];
  return el('div', { 'data-downloads': idx.files.length }, ...head,
    el('div', { class: 'card' },
      el('p', { style: 'margin:0 0 6px;font-size:13.5px' },
        `Release ${idx.release}. ${idx.files.length} files, ${size(idx.files.reduce((a, f) => a + f.bytes, 0))} in total. `
        + 'Check a download with ', el('span', { class: 'mono' }, 'md5sum <file>'), ' (', el('span', { class: 'mono' }, 'md5 <file>'),
        ' on macOS), or all of them against ', el('a', { href: 'downloads/MD5SUMS.txt' }, 'MD5SUMS.txt'), '.'),
      el('p', { style: 'margin:0 0 6px;font-size:13px', 'data-cite-note': '' }, CITE_NOTE),
      el('p', { class: 'muted', style: 'margin:0;font-size:12.5px' },
        'Data are provided for research use; please cite the 717 Gene Hub (see ', el('a', { href: '#/module/about' }, 'About'),
        ') and the underlying study for any expression data. The raw expression matrix is not distributed here; '
        + 'each study’s reads are public under that study’s own accessions.')),
    ...groups.map((g) => el('div', { class: 'card' },
      el('h2', {}, g),
      el('div', { class: 'scroll-x' }, el('table', { class: 'data', 'data-download-table': '' },
        el('thead', {}, el('tr', {}, el('th', {}, 'File'), el('th', { class: 'num' }, 'Size'),
          el('th', {}, 'Version'), el('th', {}, 'What it is'), el('th', {}, 'md5'))),
        el('tbody', {}, ...idx.files.filter((f) => f.group === g).map((f) => el('tr', {},
          el('td', {}, el('a', { href: f.href, download: '', class: 'mono' }, f.name)),
          el('td', { class: 'num' }, size(f.bytes)),
          el('td', {}, f.version || '–'),
          el('td', { style: 'font-size:12.5px' }, f.description || ''),
          el('td', { class: 'mono', style: 'font-size:11px' }, f.md5)))))))),
    el('p', { class: 'muted', style: 'font-size:12px' }, `Permanent address of this page: ${SITE_URL}#/downloads. `,
      'To read single genes from a script, see ', el('a', { href: '#/data-access' }, 'Data access'), '.'));
}
