// The gene-list page (#/list): paste a list, see what it resolved to, choose columns, export
// TSV or FASTA, and test the list for over-represented annotation terms. Everything is read from
// the same positional indexes Browse uses (facets, descriptions, positions), so a value here is
// the value Browse and the gene page show.
import { el, clear, fmt } from '../core/dom.js';
import { loadFacets, facetRow, loadDescIndex, loadPositions, getGene, dataVersion,
         loadEnrichMeta, loadEnrichTable, loadGenePositions } from '../core/data.js';
import { KINDS, FASTA_MAX, fastaForIds, fastaFileName, downloadText } from '../core/fasta.js';
import { LIST_MAX, splitEntries, resolveEntries, howLabel, enrichment } from '../core/genelist.js';
import { query } from '../core/router.js';

const PAGE = 100;
const LSG = ['no', 'in the final set', 'candidate, excluded from the set'];
const HAP = { hap1: 'HAP1 (TreH)', hap2: 'HAP2 (AlbH)' };
const NS_LABEL = { P: 'process', F: 'function', C: 'component' };

// Column groups the reader can switch on and off. `cell` returns text (or a node for the page),
// `tsv` the plain value for the export; both read one shared context so they cannot disagree.
const GROUPS = [
  { id: 'annotation', label: 'Annotation', on: true, cols: [
    { id: 'desc', label: 'Description', tsv: (c, i) => (c.desc[i] || '').replace(/[\t\n]/g, ' ') }] },
  { id: 'location', label: 'Location', on: true, cols: [
    { id: 'hap', label: 'Haplotype', tsv: (c, i) => (c.row(i).hap === 'hap1' ? 'HAP1' : 'HAP2') },
    { id: 'chr', label: 'Chromosome', tsv: (c, i) => c.row(i).chr || '' },
    { id: 'start', label: 'Start', num: true, tsv: (c, i) => c.pos.start[i] },
    { id: 'end', label: 'End', num: true, tsv: (c, i) => c.pos.end[i] }] },
  { id: 'duplication', label: 'Duplication', on: true, cols: [
    { id: 'dup', label: 'Class code', tsv: (c, i) => c.row(i).dup || '' },
    { id: 'swgd', label: 'sWGD', tsv: (c, i) => (c.row(i).wgd9 & 1 ? 'yes' : 'no') },
    { id: 'awgt', label: 'aWGT', tsv: (c, i) => (c.row(i).wgd9 & 2 ? 'yes' : 'no') },
    { id: 'tandem', label: 'Tandem array', tsv: (c, i) => (c.row(i).tandem ? 'yes' : 'no') }] },
  { id: 'age', label: 'Gene age', on: true, cols: [
    { id: 'ps', label: 'Phylostratum', num: true, tsv: (c, i) => c.row(i).ps ?? '' },
    { id: 'lsg', label: 'Lineage-specific', tsv: (c, i) => LSG[c.row(i).lsg] }] },
  { id: 'expression', label: 'Expression summary', on: true, cols: [
    { id: 'tau', label: 'τ (tissue specificity)', num: true,
      tsv: (c, i) => (c.row(i).tau == null ? '' : c.row(i).tau.toFixed(2)) },
    { id: 'top', label: 'Peak tissue', tsv: (c, i) => c.row(i).top || '' },
    { id: 'tok', label: 'Mean TPM ≥ 5', tsv: (c, i) => (c.row(i).tok ? 'yes' : 'no') }] },
  { id: 'allele', label: 'Allele', on: false, slow: true, cols: [
    { id: 'allele', label: 'Allele on the other haplotype', mono: true,
      tsv: (c, i) => c.allele.get(c.ids[i]) ?? '' }] },
];

function download(name, text) {
  downloadText(name, text);
}

function enrichCard(ctx, getList) {
  const status = el('p', { class: 'muted', role: 'status', 'aria-live': 'polite', 'data-enrich-status': '' });
  const results = el('div', { 'data-enrich-results': '' });
  const setSel = el('select', { 'aria-label': 'Annotation', 'data-enrich-set': '' });
  const nsSel = el('select', { 'aria-label': 'GO namespace', 'data-enrich-ns': '' },
    el('option', { value: '' }, 'all three'),
    el('option', { value: 'P' }, 'biological process'),
    el('option', { value: 'F' }, 'molecular function'),
    el('option', { value: 'C' }, 'cellular component'));
  const hapSel = el('select', { 'aria-label': 'Haplotype', 'data-enrich-hap': '' },
    el('option', { value: 'hap1' }, HAP.hap1), el('option', { value: 'hap2' }, HAP.hap2));
  const bgSel = el('select', { 'aria-label': 'Background', 'data-enrich-bg': '' },
    el('option', { value: 'hap' }, 'every gene of this haplotype'),
    el('option', { value: 'own' }, 'my own background list'));
  const bgBox = el('textarea', { rows: '3', spellcheck: 'false', hidden: 'hidden', 'aria-label': 'Background gene IDs',
    placeholder: 'Paste the background genes, for example every gene expressed in your experiment' });
  const minIn = el('input', { type: 'number', min: '1', step: '1', value: '5', inputmode: 'numeric',
    'aria-label': 'Smallest term tested', 'data-enrich-min': '', style: 'width:5em' });
  const showAll = el('input', { type: 'checkbox', 'data-enrich-all': '' });
  const runBtn = el('button', { type: 'button', class: 'btn primary', 'data-enrich-run': '' }, 'Test the list');
  let last = null;

  const fill = (meta) => {
    for (const k of ['go', 'pfam', 'panther', 'kog']) {
      if (!meta[k]) continue;
      const only = meta[k].haplotypes.length === 1 ? ` (${meta[k].haplotypes[0].toUpperCase()} only)` : '';
      setSel.append(el('option', { value: k }, meta[k].label + only));
    }
  };
  const syncControls = () => {
    const m = ctx.enrichMeta && ctx.enrichMeta[setSel.value];
    nsSel.disabled = setSel.value !== 'go';
    for (const o of hapSel.options) o.disabled = !!m && !m.haplotypes.includes(o.value);
    if (hapSel.selectedOptions[0]?.disabled) hapSel.value = m.haplotypes[0];
    bgBox.hidden = bgSel.value !== 'own';
  };
  setSel.addEventListener('change', syncControls);
  bgSel.addEventListener('change', syncControls);

  const draw = () => {
    if (!last) return;
    const { rows, table, n, N, nList, notAnnotated, outside, set, hap } = last;
    const sig = rows.filter((r) => r.q < 0.05);
    const shown = (showAll.checked ? rows : sig).slice(0, 200);
    const nsName = (t) => (set === 'go' ? NS_LABEL[table.terms[t][2]] || '' : (table.terms[t][2] || ''));
    clear(results).append(...[
      el('p', { 'data-enrich-summary': '' },
        `${fmt(n)} of your ${fmt(nList)} ${hap.toUpperCase()} genes carry at least one term `
        + `and were tested against ${fmt(N)} background genes that also carry one. `
        + `${fmt(rows.length)} terms were tested; `,
        el('strong', {}, `${fmt(sig.length)} ${sig.length === 1 ? 'has' : 'have'} q < 0.05`), '.',
        notAnnotated ? ` ${fmt(notAnnotated)} list ${notAnnotated === 1 ? 'gene carries' : 'genes carry'} no term and ${notAnnotated === 1 ? 'is' : 'are'} left out.` : '',
        outside ? ` ${fmt(outside)} list ${outside === 1 ? 'gene is' : 'genes are'} not in your background and ${outside === 1 ? 'is' : 'are'} left out.` : ''),
      shown.length ? el('div', { class: 'scroll-x' }, el('table', { class: 'data gl-enrich' },
        el('thead', {}, el('tr', {},
          el('th', {}, 'Term'), el('th', {}, 'Name'),
          el('th', { class: 'num', title: 'list genes carrying the term, of the list genes tested' }, 'In list'),
          el('th', { class: 'num', title: 'background genes carrying the term, of the background' }, 'In background'),
          el('th', { class: 'num', title: 'list genes expected by chance: list size times the term’s share of the background' }, 'Expected'),
          el('th', { class: 'num', title: 'in list divided by expected' }, 'Fold'),
          el('th', { class: 'num', title: 'one-sided hypergeometric test' }, 'p'),
          el('th', { class: 'num', title: 'Benjamini-Hochberg adjusted over every term tested' }, 'q'))),
        el('tbody', {}, ...shown.map((r) => el('tr', {},
          el('td', { class: 'mono' }, table.terms[r.term][0]),
          el('td', {}, table.terms[r.term][1],
            nsName(r.term) ? el('span', { class: 'muted' }, ` · ${nsName(r.term)}`) : null,
            el('details', { class: 'gl-genes' }, el('summary', {}, `${r.k} gene${r.k === 1 ? '' : 's'}`),
              ...r.genes.slice(0, 200).flatMap((g, j) => [j ? ' ' : '',
                el('a', { href: `#/gene/${ctx.allIds[g]}`, class: 'mono' }, ctx.allIds[g])]))),
          el('td', { class: 'num' }, `${fmt(r.k)} / ${fmt(r.n)}`),
          el('td', { class: 'num' }, `${fmt(r.K)} / ${fmt(r.N)}`),
          el('td', { class: 'num' }, r.expected < 10 ? r.expected.toPrecision(2) : r.expected.toFixed(1)),
          el('td', { class: 'num' }, r.fold.toFixed(2)),
          el('td', { class: 'num' }, r.p.toExponential(1)),
          el('td', { class: 'num' }, r.q.toExponential(1))))))) : el('p', { class: 'muted' },
        showAll.checked ? 'No term could be tested.' : 'No term reaches q < 0.05. Tick "show every term tested" to see them all.'),
      rows.length > shown.length ? el('p', { class: 'muted' },
        `Showing the first ${fmt(shown.length)} by p; the download has all ${fmt(rows.length)}.`) : null,
      rows.length ? el('button', { type: 'button', class: 'btn', 'data-enrich-tsv': '', onclick: () => {
        const m = ctx.enrichMeta[set];
        const lines = [
          `# 717 Gene Hub, data v${dataVersion()}, enrichment exported ${new Date().toISOString().slice(0, 10)}`,
          `# annotation: ${m.label}; terms: ${m.names_and_graph}; assignments: ${m.assignments}`,
          m.propagation ? `# ${m.propagation}` : null,
          `# haplotype ${hap.toUpperCase()}; list genes tested ${n}; background genes ${N}; smallest term tested ${last.minSize}`,
          '# one-sided hypergeometric test; q = Benjamini-Hochberg over every term tested',
          ['term', 'name', 'kind', 'in_list', 'list_tested', 'in_background', 'background',
           'expected', 'fold', 'p', 'q', 'list_genes'].join('\t'),
          ...rows.map((r) => [table.terms[r.term][0], table.terms[r.term][1], nsName(r.term), r.k, r.n, r.K, r.N,
            r.expected.toFixed(3), r.fold.toFixed(3), r.p.toExponential(3), r.q.toExponential(3),
            r.genes.map((g) => ctx.allIds[g]).join(';')].join('\t'))].filter((x) => x !== null);
        download(`717genehub_v${dataVersion()}_enrichment_${set}_${hap}.tsv`, lines.join('\n') + '\n');
      } }, 'Download the table (TSV)') : null].filter(Boolean));
  };
  showAll.addEventListener('change', draw);

  runBtn.addEventListener('click', async () => {
    const list = getList();
    if (!list || !list.length) { status.textContent = 'Look up a list first.'; return; }
    const set = setSel.value; const hap = hapSel.value;
    const minSize = Math.max(1, Math.floor(+minIn.value || 1));
    runBtn.disabled = true;
    status.textContent = 'Loading the term table…';
    try {
      const table = await loadEnrichTable(set);
      const ns = set === 'go' ? nsSel.value : '';
      const keepTerm = ns ? (t) => table.terms[t][2] === ns : () => true;
      const has = (g) => table.genes[g].some(keepTerm);
      const prefix = hap === 'hap1' ? 'PtXaTreH' : 'PtXaAlbH';
      let bgPos;
      if (bgSel.value === 'own') {
        const r = await resolveEntries(splitEntries(bgBox.value));
        bgPos = r.genes.filter((id) => id.startsWith(prefix)).map((id) => ctx.posOf.get(id));
        if (!bgPos.length) { status.textContent = `Your background has no ${hap.toUpperCase()} genes.`; runBtn.disabled = false; return; }
      } else {
        bgPos = [];
        for (let i = 0; i < ctx.allIds.length; i++) if (ctx.allIds[i].startsWith(prefix)) bgPos.push(i);
      }
      const bgSet = new Set(bgPos);
      const listHap = list.filter((id) => id.startsWith(prefix)).map((id) => ctx.posOf.get(id));
      const inBg = listHap.filter((g) => bgSet.has(g));
      const universe = bgPos.filter(has);
      const listPos = inBg.filter(has);
      if (!listPos.length) {
        status.textContent = `None of your ${hap.toUpperCase()} genes carries a term of this kind.`;
        clear(results); last = null; runBtn.disabled = false; return;
      }
      const rows = enrichment({ listPos, universePos: universe, geneTerms: table.genes,
        nTerms: table.terms.length, keepTerm, minSize });
      last = { rows, table, n: listPos.length, N: universe.length, nList: listHap.length,
        notAnnotated: inBg.length - listPos.length, outside: listHap.length - inBg.length, set, hap, minSize };
      status.textContent = '';
      draw();
    } catch (e) {
      status.textContent = `Could not run the test: ${e.message}`;
    }
    runBtn.disabled = false;
  });

  const card = el('section', { class: 'card gl-card', 'data-list-enrich': '' },
    el('h2', {}, 'Enrichment'),
    el('p', { class: 'muted' },
      'Which annotation terms are carried by more of your genes than chance would give, '
      + 'for a list of that size drawn from the background. Genes of one haplotype are tested '
      + 'at a time, against genes of the same haplotype; only genes that carry at least one term '
      + 'of the chosen kind count, in the list and in the background. Each term is a one-sided '
      + 'hypergeometric test, and q is the Benjamini-Hochberg false discovery rate over every '
      + 'term tested. Read a term together with its counts: a large fold on two genes is weak evidence.'),
    el('div', { class: 'gl-controls' },
      el('label', {}, 'Annotation ', setSel),
      el('label', {}, 'GO namespace ', nsSel),
      el('label', {}, 'Haplotype ', hapSel),
      el('label', {}, 'Background ', bgSel),
      el('label', { title: 'terms carried by fewer background genes than this are not tested' },
        'Smallest term tested ', minIn, ' genes')),
    bgBox,
    el('div', { class: 'gl-controls' }, runBtn,
      el('label', {}, showAll, ' show every term tested, not only q < 0.05')),
    status, results,
    el('p', { class: 'muted gl-source', 'data-enrich-source': '' }));
  loadEnrichMeta().then((meta) => {
    ctx.enrichMeta = meta;
    fill(meta);
    syncControls();
    const go = meta.go;
    card.querySelector('[data-enrich-source]').textContent = go
      ? `GO term names and the term graph: Gene Ontology release ${go.release} (go-basic). `
        + `GO assignments: ${go.assignments}; ${go.propagation}. `
        + `${fmt(go.obsolete_and_missing.obsolete_dropped)} of ${fmt(go.obsolete_and_missing.direct_annotations)} `
        + 'assignments name a term that release retired without a single replacement, and are not counted. '
        + ['pfam', 'panther', 'kog'].filter((k) => meta[k]).map((k) => `${meta[k].label}: ${meta[k].names_and_graph}`).join('; ')
        + '. The annotation release left Pfam, PANTHER and KOG empty for every HAP2 gene, so those three cover HAP1 only.'
      : '';
  }).catch((e) => { status.textContent = `Could not load the term tables: ${e.message}`; });
  return { card, setHap: (h) => { hapSel.value = h; syncControls(); } };
}

export async function listView(navigation) {
  const [facets, desc, pos, gp] = await Promise.all([loadFacets(), loadDescIndex(), loadPositions(),
    loadGenePositions()]);
  const rowCache = new Map();
  const ctx = {
    allIds: gp.ids, posOf: gp.pos, desc, pos, allele: new Map(), ids: gp.ids, enrichMeta: null,
    row: (i) => { if (!rowCache.has(i)) rowCache.set(i, facetRow(facets, i)); return rowCache.get(i); },
  };
  const state = { genes: [], page: 0, on: new Set(GROUPS.filter((g) => g.on).map((g) => g.id)) };

  const box = el('textarea', { rows: '7', spellcheck: 'false', 'aria-label': 'Gene IDs, one per line',
    'data-list-input': '', placeholder: 'PtXaTreH.05G120200\nPtXaAlbH.05G122300.1\nPotri.010G150700\nAT1G20440\nCCoAOMT1' });
  const note = el('p', { class: 'muted', role: 'status', 'aria-live': 'polite', 'data-list-note': '' },
    `Up to ${fmt(LIST_MAX)} entries, separated by spaces, commas or lines.`);
  const resolved = el('div', { 'data-list-resolved': '' });
  const tableHolder = el('div', {});
  const pager = el('div', { class: 'bz-pager' });
  const actStatus = el('p', { class: 'muted', role: 'status', 'aria-live': 'polite', 'data-list-action-status': '' });
  const picker = el('fieldset', { class: 'gl-picker', 'data-list-columns': '' }, el('legend', {}, 'Columns'));
  const enrich = enrichCard(ctx, () => state.genes);

  const activeCols = () => GROUPS.filter((g) => state.on.has(g.id)).flatMap((g) => g.cols);

  const ensureAlleles = async () => {
    if (!state.on.has('allele')) return;
    const todo = state.genes.filter((id) => !ctx.allele.has(id));
    let k = 0;
    const worker = async () => {
      while (k < todo.length) {
        const id = todo[k++];
        try { const g = await getGene(id); ctx.allele.set(id, g && g.allele ? g.allele.id : ''); }
        catch { ctx.allele.set(id, ''); }
        if (k % 200 === 0) actStatus.textContent = `Reading allele partners: ${fmt(k)} of ${fmt(todo.length)}`;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    actStatus.textContent = '';
  };

  const renderTable = () => {
    if (navigation && !navigation.isCurrent()) return;
    const cols = activeCols();
    const slice = state.genes.slice(state.page * PAGE, (state.page + 1) * PAGE);
    clear(tableHolder).append(el('div', { class: 'scroll-x bz-tablewrap' }, el('table', { class: 'data compare gl-table', 'data-list-table': '' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Gene'),
        ...cols.map((c) => el('th', { scope: 'col', class: c.num ? 'num' : null }, c.label)))),
      el('tbody', {}, ...slice.map((id) => {
        const i = ctx.posOf.get(id);
        return el('tr', {}, el('td', {}, el('a', { href: `#/gene/${id}`, class: 'mono' }, id)),
          ...cols.map((c) => {
            const v = c.tsv(ctx, i);
            if (c.id === 'allele' && v) return el('td', {}, el('a', { href: `#/gene/${v}`, class: 'mono' }, v));
            return el('td', { class: [c.num ? 'num' : '', c.id === 'desc' ? 'bz-desc' : ''].join(' ').trim() || null,
              title: c.id === 'desc' ? v : null },
            v === '' || v == null ? el('span', { class: 'muted' }, '–') : (c.id === 'desc' ? String(v).toLowerCase() : String(v)));
          }));
      })))));
    const pages = Math.ceil(state.genes.length / PAGE);
    clear(pager);
    if (pages > 1) {
      const btn = (label, to, ok) => el('button', { type: 'button', class: 'btn', disabled: ok ? null : 'disabled',
        onclick: () => { state.page = to; renderTable(); } }, label);
      pager.append(btn('← Prev', state.page - 1, state.page > 0),
        el('span', { class: 'muted', style: 'font-size:12.5px' },
          `${fmt(state.page * PAGE + 1)}–${fmt(Math.min((state.page + 1) * PAGE, state.genes.length))} of ${fmt(state.genes.length)}`),
        btn('Next →', state.page + 1, state.page < pages - 1));
    }
  };

  for (const g of GROUPS) {
    const cb = el('input', { type: 'checkbox', 'data-col': g.id, checked: g.on ? 'checked' : null });
    cb.addEventListener('change', async () => {
      if (cb.checked) state.on.add(g.id); else state.on.delete(g.id);
      if (g.slow && cb.checked) await ensureAlleles();
      renderTable();
    });
    picker.append(el('label', { title: g.slow ? 'reads each gene’s record, so it takes a moment for a long list' : null },
      cb, ' ', g.label));
  }

  const kindSel = el('select', { 'aria-label': 'Which sequence', 'data-list-fasta-kind': '' },
    ...KINDS.map(([k, name]) => el('option', { value: k }, name)));
  const faBtn = el('button', { type: 'button', class: 'btn', 'data-list-fasta': '' }, 'FASTA');
  faBtn.addEventListener('click', async () => {
    const ids = state.genes;
    if (ids.length > FASTA_MAX) {
      actStatus.textContent = `FASTA is limited to ${fmt(FASTA_MAX)} genes; this list has ${fmt(ids.length)}.`;
      return;
    }
    faBtn.disabled = true;
    const kind = kindSel.value;
    const { text, n, missing } = await fastaForIds(ids, kind, (d, t) => { faBtn.textContent = `Fetching ${d}/${t}…`; });
    downloadText(fastaFileName('717genehub_list', n, kind), text);
    actStatus.textContent = `Downloaded ${fmt(n)} sequences`
      + (missing.length ? `; ${fmt(missing.length)} could not be fetched and are listed at the end of the file.` : '.');
    faBtn.textContent = 'FASTA';
    faBtn.disabled = false;
  });
  const tsvBtn = el('button', { type: 'button', class: 'btn primary', 'data-list-tsv': '' }, 'Export TSV');
  tsvBtn.addEventListener('click', async () => {
    tsvBtn.disabled = true;
    await ensureAlleles();
    const cols = activeCols();
    const lines = [`# 717 Gene Hub, data v${dataVersion()}, gene list exported ${new Date().toISOString().slice(0, 10)}`,
      '# tau and peak tissue: the reference panel of the expression page; phylostratum: the rank the gene page uses',
      ['gene_id', ...cols.map((c) => c.label)].join('\t'),
      ...state.genes.map((id) => [id, ...cols.map((c) => c.tsv(ctx, ctx.posOf.get(id)))].join('\t'))];
    downloadText(`717genehub_v${dataVersion()}_list_${state.genes.length}genes.tsv`, lines.join('\n') + '\n');
    actStatus.textContent = `Exported ${fmt(state.genes.length)} genes.`;
    tsvBtn.disabled = false;
  });

  const listCard = el('section', { class: 'card gl-card', hidden: 'hidden', 'data-list-results': '' },
    el('h2', {}, 'Your genes'), picker,
    el('div', { class: 'bz-actions' }, tsvBtn, kindSel, faBtn), actStatus, tableHolder, pager);

  const lookup = async () => {
    const entries = splitEntries(box.value);
    if (!entries.length) { note.textContent = 'Paste at least one ID.'; return; }
    if (entries.length > LIST_MAX) {
      note.textContent = `That is ${fmt(entries.length)} entries; the limit is ${fmt(LIST_MAX)}. Split the list.`;
      return;
    }
    note.textContent = 'Looking up…';
    const r = await resolveEntries(entries);
    if (navigation && !navigation.isCurrent()) return;
    state.genes = r.genes; state.page = 0;
    const many = r.rows.filter((x) => x.ids.length > 1);
    const byHow = {};
    for (const x of r.rows) byHow[x.how] = (byHow[x.how] || 0) + 1;
    const nHap1 = r.genes.filter((id) => id.startsWith('PtXaTreH')).length;
    note.textContent = `${fmt(r.rows.length)} of ${fmt(entries.length)} entries found.`;
    clear(resolved).append(...[
      el('div', { class: 'stat-row' },
        el('div', { class: 'stat' }, el('div', { class: 'n' }, fmt(r.rows.length)), el('div', { class: 'l' }, `of ${fmt(entries.length)} entries found`)),
        el('div', { class: 'stat' }, el('div', { class: 'n' }, fmt(r.genes.length)), el('div', { class: 'l' }, '717 genes')),
        el('div', { class: 'stat' }, el('div', { class: 'n' }, fmt(nHap1)), el('div', { class: 'l' }, HAP.hap1)),
        el('div', { class: 'stat' }, el('div', { class: 'n' }, fmt(r.genes.length - nHap1)), el('div', { class: 'l' }, HAP.hap2))),
      el('p', { class: 'muted' }, 'Found as: ', Object.entries(byHow).map(([k, v]) => `${howLabel(k)} ${fmt(v)}`).join(', ') || 'nothing', '.'),
      r.missing.length ? el('details', { class: 'gl-missing', 'data-list-missing': '', open: r.missing.length <= 20 ? 'open' : null },
        el('summary', {}, `Not found: ${fmt(r.missing.length)}`),
        el('p', { class: 'mono gl-idlist' }, r.missing.join(' '))) : null,
      many.length ? el('details', { class: 'gl-many', 'data-list-many': '' },
        el('summary', {}, `${fmt(many.length)} entries matched more than one 717 gene (both alleles, or several copies); all are kept`),
        el('div', { class: 'scroll-x' }, el('table', { class: 'data' },
          el('tbody', {}, ...many.slice(0, 300).map((x) => el('tr', {},
            el('td', { class: 'mono' }, x.entry), el('td', {}, howLabel(x.how)),
            el('td', {}, ...x.ids.flatMap((id, j) => [j ? ', ' : '', el('a', { href: `#/gene/${id}`, class: 'mono' }, id)])))))))) : null]
      .filter(Boolean));
    listCard.hidden = !r.genes.length;
    enrich.card.hidden = !r.genes.length;
    if (r.genes.length) enrich.setHap(nHap1 >= r.genes.length - nHap1 ? 'hap1' : 'hap2');
    await ensureAlleles();
    renderTable();
  };

  const root = el('div', { class: 'gl' },
    el('div', { class: 'page-head' },
      el('div', { class: 'kicker' }, 'Gene list'),
      el('h1', {}, 'Work with a gene list'),
      el('p', { class: 'sub' },
        `Paste up to ${fmt(LIST_MAX)} IDs: 717 genes or transcripts, P. trichocarpa genes, Arabidopsis genes or gene names. `
        + 'See which were found, choose the columns, download the table or the sequences, and test the list for '
        + 'over-represented annotation terms.')),
    el('section', { class: 'card gl-card' },
      box, note,
      el('div', { class: 'bz-actions' },
        el('button', { type: 'button', class: 'btn primary', 'data-list-go': '', onclick: lookup }, 'Look up'),
        el('button', { type: 'button', class: 'btn ghost', onclick: () => { box.value = ''; box.focus(); } }, 'Clear')),
      resolved),
    listCard, enrich.card);
  enrich.card.hidden = true;
  navigation?.track?.(root);

  const q = query();
  if (q.ids) {
    box.value = q.ids.split(',').join('\n');
    lookup();
  }
  return root;
}
