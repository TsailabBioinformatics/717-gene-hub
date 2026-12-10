// Module: co-expression neighbours. The 50 genes whose expression across the RNA-seq samples
// correlates most strongly with this gene's (data/coexpr, build_coexpr.py), read by one small
// range request. The caveats on the card are numbers from the same calculation, not prose.
import { el, fmt } from '../core/dom.js';
import { loadCoexpr, loadCoexprMeta, loadDescIndex, loadGenePositions } from '../core/data.js';

const SHOW = 10;

function geneCard(g) {
  const body = el('div', {}, el('p', { class: 'muted', style: 'margin:0' }, 'Fetching the co-expressed genes…'));
  const card = el('div', { class: 'card', 'data-card': 'coexpr' },
    el('h2', {}, 'Co-expressed genes', el('span', { class: 'tag' }, 'Pearson r')), body);

  Promise.all([loadCoexprMeta(), loadCoexpr(g.id), loadDescIndex(), loadGenePositions()]).then(([meta, nb, desc, gp]) => {
    const s = meta.sanity;
    const basis = el('p', { class: 'muted', style: 'font-size:12.5px;margin:0 0 8px' },
      `The ${meta.k} genes whose expression across the ${fmt(meta.n_samples)} RNA-seq samples rises and falls `
      + 'most closely with this gene’s, by Pearson correlation of log2(TPM + 1) over every sample, '
      + 'without batch correction. Genes of both haplotypes are compared. '
      + `Only genes with ${meta.rule.text.replace(' (a parameter, not a published cutoff)', '')} are included `
      + `(${fmt(meta.n_genes_included)} of ${fmt(meta.n_genes)}); that threshold is a choice, not a published cutoff.`);
    if (!nb) {
      body.replaceChildren(basis, el('p', { 'data-coexpr-none': '' },
        'This gene is below that expression threshold, so no co-expressed genes are listed: correlations '
        + 'over a few samples where it is on would describe those samples rather than the gene.'));
      return;
    }
    const mates = new Set(((g.td && g.td.mem) || []).flat());
    const alleleId = g.allele && g.allele.id;
    const rel = (id) => (id === alleleId ? 'its allele'
      : mates.has(id) ? 'same tandem array'
        : (id.slice(0, 8) !== g.id.slice(0, 8) ? 'other haplotype' : ''));
    const row = (x, k) => {
      const d = desc[gp.pos.get(x.id)] || '';
      const tag = rel(x.id);
      return el('tr', {},
        el('td', { class: 'num muted coexpr-rank' }, String(k + 1)),
        el('td', {}, el('a', { href: `#/gene/${x.id}`, class: 'mono' }, x.id),
          tag ? el('span', { class: tag === 'other haplotype' ? 'muted' : 'coexpr-flag' }, ` ${tag}`) : null),
        el('td', { class: 'bz-desc', title: d }, d ? d.toLowerCase() : el('span', { class: 'muted' }, '–')),
        el('td', { class: 'num mono coexpr-r' }, x.r.toFixed(3)));
    };
    const tbody = el('tbody', {}, ...nb.slice(0, SHOW).map(row));
    const more = nb.length > SHOW ? el('button', { type: 'button', class: 'btn ghost', 'data-coexpr-more': '',
      onclick: (e) => { tbody.replaceChildren(...nb.map(row)); e.currentTarget.remove(); } },
    `Show all ${nb.length}`) : null;
    const ids = [g.id, ...nb.map((x) => x.id)];
    const send = el('a', { class: 'btn', href: `#/list?ids=${ids.join(',')}`, 'data-coexpr-send': '' },
      'Send these to the gene-list page');
    const nAllele = nb.some((x) => x.id === alleleId);
    const nMates = nb.filter((x) => mates.has(x.id)).length;
    body.replaceChildren(basis,
      el('div', { class: 'scroll-x' }, el('table', { class: 'data', 'data-coexpr-table': '' },
        el('thead', {}, el('tr', {}, el('th', { class: 'num coexpr-rank' }, '#'), el('th', {}, 'Gene'),
          el('th', {}, 'Description'), el('th', { class: 'num' }, 'r'))),
        tbody)),
      el('div', { class: 'bz-actions', style: 'margin-top:8px' }, more, send),
      el('p', { class: 'muted', style: 'font-size:12.5px;margin:10px 0 0', 'data-coexpr-caveat': '' },
        'Read these with two cautions. First, the samples come from many separate studies, and genes that '
        + 'simply differ between studies correlate without sharing any regulation: for two genes picked at random, '
        + `the median r is ${s.random_pairs_median_r.toFixed(2)} and one pair in twenty exceeds `
        + `${s.random_pairs_p95_r.toFixed(2)}. Second, the two alleles of a gene, and close copies in a tandem array, `
        + 'share sequence, so some reads cannot be told apart and are split between them when expression is counted; '
        + `their correlation is partly that sharing. A gene’s own allele is among its ${meta.k} neighbours for `
        + `${fmt(s.allele_among_the_50)} of the ${fmt(s.genes_whose_allele_is_also_included)} genes whose allele is also included`
        + (alleleId ? (nAllele ? ', and for this one.' : ', but not for this one.') : '.')
        + (nMates ? ` ${nMates} of this gene’s neighbours are in its tandem array.` : '')));
  }).catch((e) => { body.replaceChildren(el('p', { class: 'muted' }, `Could not fetch the co-expressed genes: ${e.message}`)); });
  return card;
}

export default { id: 'coexpr', label: 'Co-expression', geneCard };
