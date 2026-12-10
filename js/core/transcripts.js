// Every transcript's sequences, rebuilt from the gene's genomic span (data/seq) and its exon
// coordinates (data/tx). MIRRORS scripts/build_transcripts.py:splice/coding_parts/translate,
// whose gate requires this rebuild to equal the annotation release's transcript, CDS and
// protein FASTA exactly for all 130,254 transcripts. Change one, change both.
//
// Coordinates: exon offsets count from the gene's first base, in genomic (left-to-right)
// order. Every gene's span is the union of its transcripts (checked at build time), so the
// gene length is the furthest exon end, and its first base on the assembly is end - length + 1
// (the record's `end` is the 1-based last base).

const COMP = { A: 'T', C: 'G', G: 'C', T: 'A', N: 'N', a: 't', c: 'g', g: 'c', t: 'a', n: 'n' };
const revcomp = (s) => { let o = ''; for (let i = s.length - 1; i >= 0; i -= 1) o += COMP[s[i]] || s[i]; return o; };
const B = 'TCAG';
const A = 'FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG';
const CODON = {};
for (let i = 0; i < 4; i += 1) for (let j = 0; j < 4; j += 1) for (let k = 0; k < 4; k += 1) CODON[B[i] + B[j] + B[k]] = A[16 * i + 4 * j + k];

export function translate(c, phase = 0) {
  let p = '';
  const s = c.slice(phase);
  for (let i = 0; i + 2 < s.length; i += 3) p += CODON[s.slice(i, i + 3).toUpperCase()] || 'X';
  return p;
}

/** Gene length in bases (the union of its transcripts). */
export const geneLength = (txs) => Math.max(...txs.map((t) => { const e = t.x[t.x.length - 1]; return e[0] + e[1]; }));

/** 1-based first base of the gene on the assembly. */
export const geneFirstBase = (g, txs) => g.end - geneLength(txs) + 1;

/** Exons clipped to the coding interval, as [offset, length]. */
export function codingParts(t) {
  if (!t.c) return [];
  const [a, b] = t.c;
  const out = [];
  for (const [o, n] of t.x) {
    const lo = Math.max(o, a);
    const hi = Math.min(o + n - 1, b);
    if (lo <= hi) out.push([lo, hi - lo + 1]);
  }
  return out;
}

/** Transcript, CDS and protein (no terminal stop) of one transcript, from the gene's genomic
 *  span `span` (on the gene's own strand, as in data/seq). */
export function rebuild(span, strand, txs, t) {
  const fwd = strand === '-' ? revcomp(span) : span;
  const left = span.length - geneLength(txs);
  const cut = (parts) => {
    const s = [...parts].sort((p, q) => p[0] - q[0]).map(([o, n]) => fwd.slice(left + o, left + o + n)).join('');
    return strand === '-' ? revcomp(s) : s;
  };
  const tr = cut(t.x);
  if (!t.c) return { t: tr, c: '', p: '' };
  const c = cut(codingParts(t));
  return { t: tr, c, p: translate(c, t.ph || 0).replace(/\*+$/, '') };
}

/** [first, last] 1-based assembly coordinates of one transcript. */
export function txSpan(g, txs, t) {
  const g0 = geneFirstBase(g, txs);
  const e = t.x[t.x.length - 1];
  return [g0 + t.x[0][0], g0 + e[0] + e[1] - 1];
}
