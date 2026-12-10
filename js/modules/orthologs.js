// Module: orthologs in the reference species. For each of the ten other genomes in the
// GENESPACE panel, the genes this 717 gene is orthologous to, by two separate methods that make
// two different claims (js/core/orthologs.js):
//
//   in conserved gene order   GENESPACE syntenic anchor (homologous AND collinear)
//   by gene tree              OrthoFinder orthologue (the pair split at a speciation node)
//
// They are two columns, never merged into one "ortholog" call, because they disagree in
// informative ways: a tandem copy usually has gene-tree orthologs but no syntenic one, and a
// gene moved by transposition keeps its tree relationship while losing its position. Neither
// list is cut to a "best" ortholog; where there are several (the salicoid duplication on the
// poplar side, the Arabidopsis duplications on the other) every one is listed up to a cap, and
// the full count is printed whenever the cap was reached.
//
// The orthogroup (Panel presence card) is a third, looser claim: it also takes in paralogs.
import { el, fmt } from '../core/dom.js';
import { loadOrthologs, loadOrthoMeta, refLink, refSite } from '../core/orthologs.js';

function idList(sp, ids, n, method) {
  if (!n) {
    return el('span', { class: 'muted' }, method === 'syn' && !sp.synteny ? 'not compared' : 'none');
  }
  const links = ids.map((id) => {
    const href = refLink(sp.species, id);
    return href
      ? el('a', { href, target: '_blank', rel: 'noopener', class: 'mono', title: `Open in ${refSite(sp.species)}` }, id)
      : el('span', { class: 'mono' }, id);
  });
  const out = [];
  links.forEach((a, i) => { if (i) out.push(' '); out.push(a); });
  if (n > ids.length) out.push(el('span', { class: 'muted' }, ` and ${fmt(n - ids.length)} more (${fmt(n)} in all)`));
  return el('span', { class: 'ortho-ids' }, ...out);
}

function geneCard(g) {
  const body = el('div', {}, el('p', { class: 'muted', style: 'margin:0' }, 'Fetching the orthologs…'));
  const tag = el('span', { class: 'tag' }, 'ten reference genomes');
  const card = el('div', { class: 'card', 'data-card': 'orthologs' },
    el('h2', {}, 'Orthologs in other species', tag), body);
  Promise.all([loadOrthologs(g.id), loadOrthoMeta()]).then(([rows, meta]) => {
    const withAny = rows.filter((r) => r.nSyn || r.nTree).length;
    tag.textContent = `${withAny} of ${rows.length} species`;
    body.replaceChildren(
      el('div', { class: 'scroll-x' }, el('table', { class: 'data ortho-table' },
        el('thead', {}, el('tr', {},
          el('th', {}, 'Species'),
          el('th', {}, 'In conserved gene order'),
          el('th', {}, 'By gene tree'))),
        el('tbody', {}, ...rows.map((r) => el('tr', { 'data-ortho-species': r.species },
          el('td', {}, el('em', {}, r.name), el('div', { class: 'muted', style: 'font-size:11px' }, r.release.replace(r.name, '').replace(/[()]/g, '').trim() || '')),
          el('td', {}, idList(r, r.syn, r.nSyn, 'syn')),
          el('td', {}, idList(r, r.tree, r.nTree, 'tree'))))))),
      el('p', { class: 'muted', style: 'font-size:12px;margin:10px 0 0' },
        el('strong', {}, 'In conserved gene order'),
        ' means the two genes are similar in sequence and sit in matching runs of neighbouring genes '
        + '(syntenic orthologs, from a GENESPACE comparison of the panel). ',
        el('strong', {}, 'By gene tree'),
        ' means the two genes trace back to one ancestral gene at the split between the species, '
        + 'in a tree built from the protein sequences (OrthoFinder orthologs). The two often agree; '
        + 'where they do not, that is information: a tandem copy usually has tree orthologs but no '
        + 'syntenic one, and a gene that has moved keeps its tree relationship but loses its '
        + 'position. Rice and moss were compared by gene tree only. Several orthologs in one '
        + 'species are expected after a duplication on either side, and no single "best" one is '
        + `picked. Lists stop at ${meta.cap}; the full count is given when they do. `
        + 'Type a gene ID from any of these species into search to find its 717 orthologs.'));
  }).catch((e) => { body.replaceChildren(el('p', { class: 'muted' }, `Could not fetch the orthologs: ${e.message}`)); });
  return card;
}

export default { id: 'orthologs', label: 'Orthologs in other species', geneCard };
