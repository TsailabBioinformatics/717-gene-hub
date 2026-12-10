// #/changes -- what changed for a reader, release by release. CHANGELOG.md is the build record
// (scripts, sources, checks); this page says what a visitor will notice, in plain words. Keep the
// newest release first, and add an entry with every release that a reader could see.
import { el } from '../core/dom.js';

const RELEASES = [
  ['0.23.0', '2026-12-10', 'Transcripts, orthologs, gene lists and links to BLAST and the genome browser', [
    'Every gene page draws and lists all of the gene\u2019s transcripts, with their exons, coding part and lengths, a FASTA download, and a link to each transcript\u2019s region sequence. Search also accepts a transcript ID.',
    'An Orthologs card lists each gene\u2019s orthologs in ten other species, found through conserved gene order across the 12-genome panel and through gene trees. Search accepts gene IDs from those species, such as Potri or AT IDs. Descent group and tandem array pages can align the members\u2019 proteins and draw a gene tree, right on the page.',
    'A new Gene list page takes up to 5,000 gene IDs, lets you choose the columns, exports a table or FASTA, and tests the list for enriched GO terms (both haplotypes) and Pfam, PANTHER and KOG terms (HAP1 only).',
    'A Co-expressed genes card lists the 50 genes whose expression across the 652 samples follows each gene\u2019s most closely, and can send them to the Gene list page.',
    'The Expression section shows a drawing of a poplar coloured by where the gene is expressed. Under the locus view, a card shows the syntenic block around the gene in the other haplotype and the panel genomes, and a new dot plot page compares HAP1 with HAP2 and the 717 genome with P. trichocarpa.',
    'Downloads lists the genome and annotation files, with checksums, from the genome browser site. Search finds genes by their earlier 717 gene IDs. Gene pages with a KEGG number have a Pathways card linking to KEGG, a new Data access page explains how to fetch the hub\u2019s files directly, and every gene page has a link for reporting a problem.',
    'Gene, allele pair and tandem array pages link to the gene in the genome browser, to its region sequence and to BLAST, and a Tools menu in the header opens those sites.',
    'Allele pair pages and tandem array pages can align two proteins side by side and report how much of them is identical or similar. On an array page, pick any two members (2026-12-10).',
  ]],
  ['0.22.1', '2026-10-17', 'Study labels, read counts and expression statistics', [
    'On a gene page, hovering a study number in the \u201cWhere the samples come from\u201d grid shows a small card with the study name, author, year and key facts; clicking keeps it open, and its link opens the study page. The long list under the grid is gone (2026-11-13).',
    'Young leaf, old leaf and whole-leaf samples are now grouped as one leaf wherever samples are grouped by tissue. Study pages keep the original labels (2026-11-13).',
    'On the gene map, genes too small to show exons are drawn as arrow-shaped blocks, so the strand shows at most zooms. Dragging with the mouse or swiping sideways now moves along the chromosome; hold Shift while dragging to zoom (2026-11-13).',
    'The Download page no longer lists the supplementary tables, and the header reads \u201c717 gene hub\u201d (2026-11-13).',
    'The word \u201clayer\u201d is now \u201cdata type\u201d in the menu, About page and Browse. On the gene page, the three kinds of duplication are now called origins (2026-11-13).',
    'The gene map draws gene structure the way genome browsers do: coding exons as thick boxes, untranslated parts thinner, introns as thin lines with small arrowheads showing the strand, and an arrow at the end of each gene (2026-11-13).',
    'Gall samples (6 samples, all from one study) are now counted as root wherever samples are grouped by tissue; study 20\u2019s own page still names them, because its comparisons set gall against root (2026-11-13).',
    'The site is now called 717 Gene Hub, at tsailabbioinformatics.github.io/717-gene-hub. The old address forwards to it, and file names exported from the site begin 717genehub_ (2026-11-06).',
    'The Browse export now lists, for every gene, its partner on the other haplotype (with that partner\u2019s chromosome) and its duplicate partners, and says where the full pair tables are on the Downloads page (2026-10-29).',
    'Pages no longer carry internal labels about how each value was produced; the Duplication page is now the Duplicated gene catalog (2026-10-20).',
    'Studies with two authors are named by both (Kins & Janz rather than Kins et al.), and every study shows its journal correctly. Five studies without a published paper now link their deposited data set instead of showing a dash.',
    'Read counts that were missing for 27 samples in two studies are filled in from the sequence archive.',
    'The Tissues view shows median, range and the number of samples and studies beside each mean, and can be ordered by the highest mean. The contrast view shows each group\u2019s mean expression and can be sorted by expression. Text in both views is larger.',
  ]],
  ['0.22.0', '2026-10-15', 'Curated comparisons', [
    'Study pages, the Expression card’s contrast view and the expression scrubber now use 165 curated comparisons instead of an older panel of 191. The 149 treatment comparisons among them are the ones behind each gene’s stress responsiveness, which the contrast view now states.',
    'In the two xylem studies, every comparison now stays within developing or within mature xylem, 4 samples against 4. The older panel had pooled the two sites in six comparisons.',
    'The contrast view can be filtered by kind of comparison, tissue, treatment comparisons only, expression level and replication, and sorted five ways; each comparison links to its study (2026-10-16).',
  ]],
  ['0.21.0', '2026-10-14', 'Sequences for every gene, and a better search', [
    'Every gene page has a Sequences card: protein, coding sequence (CDS), transcript and genomic span, from the Phytozome v5.1 annotation, each with Copy and FASTA buttons. Before this, only the 40,686 proteins with a predicted structure could be downloaded.',
    'Browse downloads FASTA of any of the four kinds for a selection of up to 2,000 genes.',
    'Search finds poplar genes by an Arabidopsis gene name such as CESA8, IRX1 or COR47, through each gene’s best Arabidopsis hit (31,032 genes can be found this way). Gene names and IDs rank above words in a description, every word must match, and a misspelled word is matched to its closest spelling, with a note saying so.',
    'The search list works from the keyboard (arrow keys, Enter, Escape) and announces how many results it found.',
    'Each page has its own title in the browser tab; after following a link, keyboard focus moves to the new page’s heading, and a “Skip to content” link is the first thing Tab reaches. Section links on a gene page move focus to the section. Scrolling is not animated when the system asks for reduced motion.',
    'Saving a Browse selection as a set now says so beside the button. This page is new.',
    'The 3D model draws helices and strands as ribbons and arrows, following the model’s own assignment, instead of a plain line through the chain (2026-10-15).',
    'The two xylem studies (drought and short days; abscisic acid) show developing and mature xylem as separate groups of 4, as deposited, instead of pooled groups of 8 (2026-10-15).',
  ]],
  ['0.20.0', '2026-10-14', 'Do other methods agree?', [
    'Gene-age and tandem-duplication cards say whether independent methods agree with the call: a second gene-age program and deeper searches for the young genes, three published tandem callers for tandem genes. These are cross-checks; no call changed.',
    'Each RNA-seq study has a page with its design drawn (tissues, treatments, time points), and any gene can be laid onto it. Time courses sit on a time axis.',
    'The tissue table on a gene page lights the reference-panel samples behind each row.',
  ]],
  ['0.19.0', '2026-10-14', 'Stress response, and search by the Arabidopsis hit', [
    'Each gene’s stress responsiveness is taken over the 149 curated treatment contrasts (was 117); 49,492 genes carry a value.',
    'The 222 reference-panel samples behind the tissue-specificity values are marked.',
    'Every gene with an Arabidopsis hit is found in search by the locus its page shows (was 39,253 of 59,534).',
  ]],
  ['0.18', '2026-10-13', 'One set of numbers', [
    'Calls and counts follow one set of final tables throughout, with one tissue-specificity score (tau).',
    'Gene pages link to their tandem array; About says how to cite the site. The old address forwards here.',
  ]],
  ['0.17', '2026-10-03', 'Final duplication, allele and presence-absence tables', [
    'Duplication classes, allele pairs, presence-absence calls and the relationship of each gene to the other haplotype come from the final tables, with wording that states what each call can and cannot show.',
  ]],
  ['0.16', '2026-09-26 to 2026-10-02', 'A redesigned site', [
    'A new look, Browse with grouped filters, faster gene pages, and one locus browser shared by every page.',
    'The set of young (lineage-specific) gene candidates was updated to 776 HAP1 and 835 HAP2.',
  ]],
  ['0.13 to 0.15', '2026-09-19 to 2026-09-21', 'Families, pairs and evidence', [
    'Pages for a gene family, an allele pair and the ancestral karyotype. A status page lists every check the published data passed.',
    'Every gene card says what kind of evidence it rests on, and copies of a gene are drawn on both haplotypes.',
    'Expression is fetched per gene, about 1 KB instead of 786 KB.',
  ]],
  ['0.9 to 0.12', '2026-09-16 to 2026-09-19', 'Duplication in depth', [
    'Which whole-genome duplication a gene belongs to and with which partner, where it sits on the ancestral eudicot karyotype, and every duplicate of a gene drawn and measured.',
    'The home page starts from questions a reader might ask.',
  ]],
  ['0.5 to 0.8', '2026-09-10 to 2026-09-12', 'Structure, chromatin and gene models', [
    'A 3D model of the predicted protein on every modelled gene, chromatin marks from the P. trichocarpa ortholog, and what RNA-seq says about each gene model.',
  ]],
  ['0.1 to 0.4', '2026-09-01 to 2026-09-10', 'First releases', [
    'Gene pages for all 63,960 genes of both haplotypes, Browse, the genome map and the expression scrubber.',
  ]],
];

export function changesView() {
  return el('div', { 'data-changes': '' },
    el('h1', {}, 'What changed'),
    el('p', { class: 'sub' },
      'Changes a reader will notice, newest first. The data version you are looking at is in About.'),
    el('ol', { class: 'changes' }, ...RELEASES.map(([v, date, title, notes]) =>
      el('li', { class: 'change' },
        el('div', { class: 'change-when' }, el('span', { class: 'mono' }, v), el('span', { class: 'muted' }, date)),
        el('div', {},
          el('h2', {}, title),
          el('ul', {}, ...notes.map((n) => el('li', {}, n))))))));
}

export const LATEST_CHANGE = RELEASES[0][0];
