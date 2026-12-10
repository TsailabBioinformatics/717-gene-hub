// Shared helpers for working with a list of genes: turning what a reader pastes into 717 gene
// IDs, and the enrichment arithmetic. Kept in core so Browse, the list page and gene cards can
// all use them without importing one another.
import { loadGenePositions, loadAlias } from './data.js';

/** Most entries one pasted list may hold. */
export const LIST_MAX = 5000;

/** Split pasted text into distinct entries, in first-seen order. */
export function splitEntries(text) {
  return [...new Set(String(text || '').split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean))];
}

const HOW = {
  gene: '717 gene',
  transcript: '717 transcript or protein',
  potri: 'P. trichocarpa gene',
  at: 'Arabidopsis gene',
  name: 'gene name',
};
export const howLabel = (k) => HOW[k] || k;

/** Resolve entries to 717 genes. Returns
 *  { rows: [{ entry, how, ids: [gene id...] }], genes: [unique gene ids, first-seen order],
 *    missing: [entries], positions } -- `rows` only for entries that matched. A P. trichocarpa
 *  or Arabidopsis ID can match several 717 genes (both alleles, or several copies); all are kept
 *  and the row says how many. */
export async function resolveEntries(entries) {
  const [{ ids, pos }, alias] = await Promise.all([loadGenePositions(), loadAlias()]);
  const rows = []; const missing = []; const seen = new Set(); const genes = [];
  const add = (row) => {
    rows.push(row);
    for (const id of row.ids) if (!seen.has(id)) { seen.add(id); genes.push(id); }
  };
  for (const entry of entries) {
    const t = entry.trim();
    const m = /^ptxa(tre|alb)h\.(.+)$/i.exec(t);
    if (m) {
      const canon = `PtXa${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}H.`;
      const rest = m[2].toUpperCase();
      if (pos.has(canon + rest)) { add({ entry, how: 'gene', ids: [canon + rest] }); continue; }
      const bare = rest.replace(/\.P$/, '').replace(/\.\d+$/, '');
      if (pos.has(canon + bare)) { add({ entry, how: 'transcript', ids: [canon + bare] }); continue; }
      missing.push(entry); continue;
    }
    const low = t.toLowerCase();
    const potri = low.replace(/\.v\d.*$/, '').replace(/(\.\d+)+$/, '');
    if (/^potri\./.test(potri) && alias.potri[potri]) {
      add({ entry, how: 'potri', ids: alias.potri[potri].map((i) => ids[i]) }); continue;
    }
    const at = low.replace(/\.\d+$/, '');
    if (/^at[1-5cm]g\d{5}$/.test(at) && alias.at[at]) {
      add({ entry, how: 'at', ids: alias.at[at].map((i) => ids[i]) }); continue;
    }
    if (alias.name && alias.name[low]) {
      add({ entry, how: 'name', ids: alias.name[low].map((i) => ids[i]) }); continue;
    }
    missing.push(entry);
  }
  return { rows, genes, missing, positions: pos };
}

/* ---------- enrichment ---------- */

let _lf = new Float64Array([0]);
/** log(n!) for 0..n, grown on demand. */
function logFact(n) {
  if (n >= _lf.length) {
    const next = new Float64Array(n + 1);
    next.set(_lf);
    for (let i = _lf.length; i <= n; i++) next[i] = next[i - 1] + Math.log(i);
    _lf = next;
  }
  return _lf;
}
const lchoose = (lf, n, k) => lf[n] - lf[k] - lf[n - k];

/** P(X >= k) for X hypergeometric: N genes in the universe, K of them in the term, n drawn. */
export function hyperUpper(k, N, K, n) {
  if (k <= 0) return 1;
  const hi = Math.min(K, n);
  if (k > hi) return 0;
  const lf = logFact(N);
  const denom = lchoose(lf, N, n);
  // log-sum-exp over the tail; the pmf rises to its mode then falls, so stop once a term past
  // the largest is negligible.
  let max = -Infinity; const lps = [];
  for (let x = k; x <= hi; x++) {
    const lp = lchoose(lf, K, x) + lchoose(lf, N - K, n - x) - denom;
    lps.push(lp);
    if (lp > max) max = lp;
    else if (lp < max - 40) break;
  }
  let sum = 0;
  for (const lp of lps) sum += Math.exp(lp - max);
  return Math.min(1, Math.exp(max) * sum);
}

/** Benjamini-Hochberg q-values for an array of p-values (same order). */
export function bhAdjust(ps) {
  const m = ps.length;
  const order = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]);
  const q = new Array(m);
  let min = 1;
  for (let r = m - 1; r >= 0; r--) {
    const [p, i] = order[r];
    min = Math.min(min, (p * m) / (r + 1));
    q[i] = min;
  }
  return q;
}

/** Over-representation test of `listPos` against `universePos` (both arrays of gene positions;
 *  the list must already be inside the universe). `geneTerms[pos]` is a sorted Int32Array of
 *  term positions, `keepTerm(t)` limits which terms count (a GO namespace, say).
 *  Tests every term with at least `minSize` universe genes and at least one list gene, and
 *  never one that covers the whole universe. Returns rows sorted by p. */
export function enrichment({ listPos, universePos, geneTerms, nTerms, keepTerm = () => true, minSize = 5 }) {
  const bg = new Int32Array(nTerms);
  const hit = new Int32Array(nTerms);
  const hitGenes = new Map();
  for (const g of universePos) for (const t of geneTerms[g]) if (keepTerm(t)) bg[t] += 1;
  for (const g of listPos) {
    for (const t of geneTerms[g]) {
      if (!keepTerm(t)) continue;
      hit[t] += 1;
      if (!hitGenes.has(t)) hitGenes.set(t, []);
      hitGenes.get(t).push(g);
    }
  }
  const N = universePos.length; const n = listPos.length;
  const rows = [];
  for (let t = 0; t < nTerms; t++) {
    if (hit[t] < 1 || bg[t] < minSize || bg[t] >= N) continue;
    const expected = (n * bg[t]) / N;
    rows.push({ term: t, k: hit[t], K: bg[t], n, N, expected, fold: hit[t] / expected,
      p: hyperUpper(hit[t], N, bg[t], n), genes: hitGenes.get(t) });
  }
  const q = bhAdjust(rows.map((r) => r.p));
  rows.forEach((r, i) => { r.q = q[i]; });
  rows.sort((a, b) => a.p - b.p || b.fold - a.fold);
  return rows;
}
