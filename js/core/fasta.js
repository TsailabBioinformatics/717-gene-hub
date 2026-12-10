// FASTA helpers shared by the Sequences card, the gene header and Browse.
import { el } from './dom.js';
import { hapLabel, dataVersion, getGene, loadSequences } from './data.js';

export const KINDS = [
  ['p', 'Protein', 'aa', 'faa', 'protein (no terminal stop)'],
  ['c', 'CDS', 'nt', 'fna', 'coding sequence, start codon to stop codon'],
  ['t', 'Transcript', 'nt', 'fna', 'primary transcript, 5′ UTR to 3′ UTR'],
  ['g', 'Genomic', 'nt', 'fna', 'gene span on the assembly, exons and introns, on the gene’s strand'],
];

/** One FASTA record, wrapped at 60, with a header that says what and where it came from. */
export function fastaRecord(g, kind, seq) {
  const k = KINDS.find((x) => x[0] === kind);
  const where = `${g.chr}:${g.start}-${g.end}(${g.strand || '?'})`;
  return `>${g.id} ${k[1].toLowerCase()} len=${seq.length} ${hapLabel(g.hap)} ${where} `
    + `Phytozome v5.1, 717 Gene Hub v${dataVersion()}\n${seq.replace(/(.{60})/g, '$1\n').replace(/\n$/, '')}\n`;
}

export function downloadText(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = el('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}


/** The most genes one FASTA export fetches: one small range read per gene. */
export const FASTA_MAX = 2000;

/** FASTA for a list of gene IDs, in the order given. Shared by Browse and the gene-list page.
 *  Returns { text, n, missing }; a gene whose sequence cannot be fetched is listed at the end of
 *  the text rather than silently dropped. */
export async function fastaForIds(ids, kind, onProgress = () => {}) {
  const out = new Map(); const missing = [];
  let done = 0;
  const queue = [...ids];
  const worker = async () => {
    while (queue.length) {
      const id = queue.shift();
      try {
        const g = await getGene(id);
        const sq = g ? await loadSequences(g) : null;
        if (sq) out.set(id, fastaRecord(g, kind, sq[kind])); else missing.push(id);
      } catch { missing.push(id); }
      done += 1;
      onProgress(done, ids.length);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  const text = ids.filter((id) => out.has(id)).map((id) => out.get(id)).join('')
    + (missing.length ? `; no sequence for ${missing.length} gene(s): ${missing.join(' ')}\n` : '');
  return { text, n: out.size, missing };
}

/** File name for a FASTA export of `n` genes of one sequence kind. */
export function fastaFileName(stem, n, kind) {
  const name = KINDS.find((x) => x[0] === kind)[1];
  return `${stem}_${n}_${name.toLowerCase()}.${kind === 'p' ? 'faa' : 'fna'}`;
}
