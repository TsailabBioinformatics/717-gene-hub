// #/data-access -- the files every page reads, documented as a read-only interface for scripts.
// Addresses and examples are computed from the live data (the release record, the gene index
// and the shard rule in core/data.js), so the page cannot drift from what is served.
import { el, fmt } from '../core/dom.js';
import { SITE_URL, REPO_URL } from '../core/paper.js';
import { shardOf, loadGeneIndex, loadOldIdMeta, oldIdBucket } from '../core/data.js';

const RAW = REPO_URL.replace('https://github.com/', 'https://raw.githubusercontent.com/');

const code = (text) => el('pre', { class: 'mono seq-pre', style: 'max-height:none', 'data-example': '' }, text);
const row = (what, path, note) => el('tr', {},
  el('td', { style: 'font-size:13px' }, what),
  el('td', { class: 'mono', style: 'font-size:11.5px;word-break:break-all' }, path),
  el('td', { style: 'font-size:12.5px' }, note));

export async function dataAccessView(man) {
  const [ids, oldMeta] = await Promise.all([loadGeneIndex(), loadOldIdMeta().catch(() => null)]);
  const ex = ids[0];
  const sh = shardOf(ex);
  const geneFile = `data/genes/${sh.hap}/${sh.key}.json`;
  const v = man.data_version;
  const oldEx = 'PtaTv41000004m';

  return el('div', { 'data-data-access': v },
    el('h1', {}, 'Data access'),
    el('p', { class: 'sub' },
      'Every page of the hub is drawn from plain files on this site. The same files can be read by a script, '
      + `with no account and no key. This page describes them for data version ${v}.`),

    el('div', { class: 'card' },
      el('h2', {}, 'The ground rules'),
      el('ul', { style: 'margin:0;padding-left:18px;font-size:13.5px' },
        el('li', {}, 'Read only. Files are served as they are; there is nothing to log in to and nothing to send.'),
        el('li', {}, 'Any web page or script may read them (cross-origin requests are allowed).'),
        el('li', {}, 'The addresses below are kept from one data version to the next. A field that is renamed or removed is announced on ',
          el('a', { href: '#/changes' }, 'What changed'), '.'),
        el('li', {}, 'For questions about every gene at once, the tables on ', el('a', { href: '#/downloads' }, 'Downloads'),
          ' are quicker and gentler than thousands of single requests. Please keep scripts to a few requests per second.'),
        el('li', {}, 'Cite the hub with its data version, as on the ', el('a', { href: '#/module/about' }, 'About'), ' page.'))),

    el('div', { class: 'card' },
      el('h2', {}, 'Which version am I reading?'),
      el('p', { style: 'margin:0 0 6px;font-size:13.5px' },
        'The release record states the data version. Check it first, and again before you reuse a saved copy.'),
      code(`curl -s ${SITE_URL}data/meta/manifest.json | jq -r .data_version\n# ${v}`),
      el('p', { style: 'margin:8px 0 6px;font-size:13.5px' },
        'The site always serves the current version. To pin a script to one version, read the same paths from the '
        + 'repository at the commit that version was published from; the deployed site names that commit:'),
      code(`commit=$(curl -s ${SITE_URL}data/meta/site-release.json | jq -r .git_commit)\n`
        + `curl -s ${RAW}/$commit/${geneFile} | jq '."${ex}"'`)),

    el('div', { class: 'card' },
      el('h2', {}, 'One gene'),
      el('p', { style: 'margin:0 0 6px;font-size:13.5px' },
        'Genes are stored in small blocks, and the gene ID says which block: ', el('span', { class: 'mono' }, 'hap1'),
        ' for PtXaTreH genes and ', el('span', { class: 'mono' }, 'hap2'), ' for PtXaAlbH genes, then the chromosome, then the gene number ',
        '(the digits after the G) divided by 25,000 and rounded down. Genes on unplaced scaffolds are in ',
        el('span', { class: 'mono' }, 'scaffolds.json'), '. Each block maps gene IDs to records.'),
      code(`curl -s ${SITE_URL}${geneFile} | jq -c '."${ex}" | [.chr, .start, .["end"], .strand]'`),
      el('p', { style: 'margin:8px 0 6px;font-size:13.5px' },
        'A record carries what the gene page shows. The keys most scripts need: ',
        ...[['id, chr, start, end, strand', 'position on the v5.0 assembly (start counted from 0, as in a BED file; end as in the annotation)'], ['ann', 'functional annotation and best Arabidopsis hit'],
          ['allele', 'the allele on the other haplotype, with Ka and Ks'], ['dup', 'duplication classes'],
          ['td', 'tandem array membership'], ['syn', 'synteny class'], ['rel', 'cross-haplotype relationship category'],
          ['ps', 'gene age (phylostratum)'], ['x', 'expression summary'], ['ord', 'neighbouring genes'],
          ['sq', 'where the sequences are (below)']]
          .flatMap(([k, d], i) => [i ? '; ' : '', el('span', { class: 'mono' }, k), ` ${d}`]),
        '. The ', el('strong', {}, 'Download record'), ' button on any gene page saves the same record.'),
      el('p', { style: 'margin:8px 0 6px;font-size:13.5px' },
        'Sequences (protein, coding, transcript and genomic span) sit in one large file per haplotype, one compressed '
        + 'record per gene. The record\u2019s ', el('span', { class: 'mono' }, 'sq'),
        ' field gives the starting byte and the length, so one ranged request fetches exactly one gene:'),
      code(`read off len < <(curl -s ${SITE_URL}${geneFile} | jq -r '."${ex}".sq | "\\(.[0]) \\(.[1])"')\n`
        + `curl -s -r $off-$((off + len - 1)) ${SITE_URL}data/seq/seq_${sh.hap}.gzb | gunzip | jq -r .p`)),

    el('div', { class: 'card' },
      el('h2', {}, 'Lists and lookups'),
      el('div', { class: 'scroll-x' }, el('table', { class: 'data', 'data-access-table': '' },
        el('thead', {}, el('tr', {}, el('th', {}, 'What'), el('th', {}, 'Address (after the site address)'), el('th', {}, 'Shape'))),
        el('tbody', {},
          row('Every gene ID', 'data/index/genes.json', `a list of ${fmt(ids.length)} IDs; other lookups refer to genes by their place in this list (counting from 0)`),
          row('Gene names, P. trichocarpa orthologs, Arabidopsis loci', 'data/index/alias.json',
            'three tables (name, potri, at): lower-case name or ID to a list of places in the gene list'),
          row('Earlier gene IDs', 'data/index/oldid/<n>.json',
            'lower-case earlier ID to [place in the gene list, kind of match]; n is computed from the ID (below)'),
          row('KEGG numbers of one chromosome', 'data/kegg/hap1/Chr01.json',
            'gene ID to [KEGG orthology numbers, enzyme numbers, where the orthology number came from]'),
          row('KEGG pathways', 'data/kegg/pathways.json', 'orthology or enzyme number to KEGG reference pathways, and pathway names'),
          row('Whole-genome files', 'data/index/genome_files.json', 'the genome and annotation downloads with their sizes and SHA-256'),
          row('Master tables', 'downloads/index.json', 'the files on the Downloads page, with sizes and MD5'))))),

    el('div', { class: 'card' },
      el('h2', {}, 'Translating earlier gene IDs'),
      el('p', { style: 'margin:0 0 6px;font-size:13.5px' },
        'The search box accepts gene IDs from the earlier 717 annotations (v3.1 and v4.1) and older P. trichocarpa names. '
        + (oldMeta ? `${fmt(oldMeta.earlier_ids)} earlier IDs lead to ${fmt(oldMeta.hub_genes_reached)} genes of the hub. ` : '')
        + 'To translate a list in a script, find each ID\u2019s file with this rule (shown in Python):'),
      code(`import json, urllib.request\nsite = "${SITE_URL}"\n`
        + `def bucket(s, n=${oldMeta ? oldMeta.buckets : 128}):\n    h = 0\n    for ch in s:\n        h = (h * 31 + ord(ch)) & 0xFFFFFFFF\n    return h % n\n`
        + `genes = json.load(urllib.request.urlopen(site + "data/index/genes.json"))\n`
        + `old = "${oldEx}".lower()\n`
        + `hits = json.load(urllib.request.urlopen(f"{site}data/index/oldid/{bucket(old)}.json")).get(old, [])\n`
        + `print([(genes[h[0]], h[1]) for h in hits])`),
      el('p', { class: 'muted', style: 'margin:6px 0 0;font-size:12.5px', 'data-oldid-example-bucket': oldIdBucket(oldEx.toLowerCase()) },
        'Kinds of match: ', ...(oldMeta ? Object.entries(oldMeta.codes).flatMap(([c, t], i) => [i ? '; ' : '', `${c} ${t}`]) : []),
        '. How each kind was decided is stated on the search page for any earlier ID.')));
}
