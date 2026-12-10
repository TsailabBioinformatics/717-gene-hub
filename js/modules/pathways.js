// Module: KEGG pathways. The KEGG orthology (KO) and enzyme (EC) numbers the v5.1 annotation
// gives a gene, and the KEGG reference pathways those numbers sit on, each linked to KEGG's own
// map with this gene's numbers highlighted. Nothing is drawn here. Data: scripts/build_kegg.py.
// A gene without a KO or EC number gets no card.
import { el, fmt } from '../core/dom.js';
import { loadKegg, loadKeggPathways } from '../core/data.js';

const KEGG = 'https://www.kegg.jp';
const entry = (id) => `${KEGG}/entry/${id.startsWith('K') ? id : 'ec:' + id}`;
const mapUrl = (map, ids) => `${KEGG}/kegg-bin/show_pathway?${map}+${ids.join('+')}`;

function geneCard(g) {
  const body = el('div', {}, el('p', { class: 'muted', style: 'margin:0' }, 'Looking up KEGG numbers…'));
  const card = el('div', { class: 'card', 'data-card': 'pathways' },
    el('h2', {}, 'Pathways', el('span', { class: 'tag' }, 'KEGG')), body);
  Promise.all([loadKegg(g.id), loadKeggPathways()]).then(([rec, meta]) => {
    if (!rec) { card.remove(); return; }
    const [kos, ecs, src] = rec;
    // pathway -> the numbers of this gene that place it there
    const via = new Map();
    for (const k of kos) for (const p of meta.ko[k] || []) via.set(p, [...(via.get(p) || []), k]);
    for (const e of ecs) for (const p of meta.ec[e] || []) via.set(p, [...(via.get(p) || []), e]);
    const paths = [...via.entries()].sort((a, b) => (meta.names[a[0]] || a[0]).localeCompare(meta.names[b[0]] || b[0]));
    const idLinks = (ids) => ids.flatMap((id, i) => [i ? ', ' : '',
      el('a', { href: entry(id), target: '_blank', rel: 'noopener', class: 'mono' }, id)]);
    const counts = meta.counts || {};
    const hapKey = g.hap === 'hap1' ? 'hap1' : 'hap2';
    const n = (counts.genes_with_a_number || {})[hapKey];
    body.replaceChildren(
      el('dl', { class: 'kv' },
        el('dt', {}, 'KEGG orthology'), el('dd', {}, kos.length ? idLinks(kos)
          : el('span', { class: 'muted' }, 'none given')),
        el('dt', {}, 'Enzyme (EC)'), el('dd', {}, ecs.length ? idLinks(ecs)
          : el('span', { class: 'muted' }, 'none given'))),
      paths.length
        ? el('ul', { class: 'kegg-paths', style: 'margin:8px 0 0;padding-left:18px', 'data-kegg-paths': paths.length },
          ...paths.map(([p, ids]) => el('li', { style: 'margin:0 0 3px' },
            el('a', { href: mapUrl(p, [...new Set(ids)]), target: '_blank', rel: 'noopener', 'data-kegg-map': p },
              meta.names[p] || p),
            el('span', { class: 'muted', style: 'font-size:12px' }, ` ${p} · through ${[...new Set(ids)].join(', ')}`))))
        : el('p', { class: 'muted', style: 'margin:8px 0 0' },
          'These numbers are on no KEGG reference pathway (other than the genome-wide overview maps).'),
      el('p', { class: 'muted', style: 'font-size:12px;margin:8px 0 0' },
        'Numbers from the v5.1 annotation release, assigned by homology',
        src === 2 ? ' (here, the orthology number named in the gene description)' : '', '. ',
        g.hap === 'hap2' ? 'On the P. alba haplotype the release gives orthology numbers only where a gene’s '
          + 'description names one, so fewer HAP2 genes have them. ' : '',
        `${n != null ? fmt(n) + ' genes of this haplotype have a KEGG number. ' : ''}`
        + `Each link opens KEGG’s reference map with this gene’s numbers highlighted; the genome-wide overview maps are left out. `
        + `Pathway membership from KEGG, ${meta.kegg_release ? meta.kegg_release.toLowerCase() : 'retrieved ' + meta.retrieved}.`));
  }).catch((e) => { body.replaceChildren(el('p', { class: 'muted' }, `Could not look up KEGG numbers: ${e.message}`)); });
  return card;
}

export default { id: 'pathways', label: 'Pathways', geneCard };
