#!/usr/bin/env python3
"""Co-expression neighbours: for every expressed gene, its 50 most correlated genes.

WHAT IS COMPUTED
  Pearson correlation of log2(TPM + 1) across all 652 samples of the expression matrix the gene
  pages draw (combined_tpm_k21_rounded_20260814_study_sorted.csv: kallisto TPM on the combined
  HAP1 + HAP2 transcriptome, NOT batch-corrected). Every gene that passes the expression rule
  is compared with every other gene that passes it, on both haplotypes at once.

THE EXPRESSION RULE (a parameter, recorded in the output; not a published cutoff)
  A gene enters the calculation only if TPM >= --min-tpm in at least --min-samples samples.
  A gene that is on in a handful of samples correlates with anything else that happens to be
  on in the same handful, so its "neighbours" would describe the sampling, not the gene.

WHAT THE NEIGHBOURS ARE NOT
  The 652 samples come from 38 studies; genes that differ between studies correlate even when
  they share no regulation. And kallisto shares reads between an allele pair and between close
  tandem copies, which raises their correlation by construction. The gene card says both.

OUTPUT (range-readable, no per-gene offsets needed)
  data/coexpr/top50.bin   one fixed-size record per gene, in data/index/genes.json order:
                          K x (uint16 neighbour position in genes.json, int16 r x 10000),
                          little-endian. A gene outside the rule has every neighbour 65535.
  data/coexpr/meta.json   parameters, counts, the source file's checksum, sanity numbers.

RUNNING
  Whole thing in one process:      build_coexpr.py
  As a job array (cluster):        build_coexpr.py --chunk I --nchunks N --work DIR   (each task)
                                   build_coexpr.py --merge --nchunks N --work DIR     (after)
  Each chunk needs ~4 GB and a few minutes on 8 cores; the single-process run needs the same
  memory and N times as long.
"""
import roots
import argparse, hashlib, json, os, sys, time

import numpy as np

ATLAS = roots.root('atlas')
TPM = roots.path('scratch', 'ms2_genespace/expression/combined_tpm_k21_rounded_20260814_study_sorted.csv')
K = 50
EMPTY = 65535


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for b in iter(lambda: fh.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def load_matrix(order):
    """TPM rows reordered to genes.json order. Hard stop unless the two gene sets are equal."""
    pos = {g: i for i, g in enumerate(order)}
    X = np.full((len(order), 0), 0.0)
    with open(TPM) as fh:
        header = fh.readline().rstrip('\n').split(',')
        n = len(header) - 1
        X = np.zeros((len(order), n), dtype=np.float32)
        seen = np.zeros(len(order), dtype=bool)
        for line in fh:
            f = line.rstrip('\n').split(',')
            gid = f[0]
            if gid not in pos:
                sys.exit(f'{gid} is in the TPM matrix but not in genes.json')
            i = pos[gid]
            X[i] = np.asarray(f[1:], dtype=np.float32)
            seen[i] = True
    if not seen.all():
        sys.exit(f'{(~seen).sum()} genes of genes.json have no TPM row')
    return X, n


def prepare(args):
    order = json.load(open(os.path.join(args.data, 'index', 'genes.json')))
    if len(order) >= EMPTY:
        sys.exit('more genes than a uint16 position can address')
    X, n = load_matrix(order)
    keep = (X >= args.min_tpm).sum(axis=1) >= args.min_samples
    L = np.log2(X.astype(np.float64) + 1.0)
    sd = L.std(axis=1)
    keep &= sd > 0
    Z = (L - L.mean(axis=1, keepdims=True)) / np.where(sd > 0, sd, 1)[:, None]
    return order, X, n, keep, (Z / np.sqrt(n)).astype(np.float32)


def top_for(rows, Zk, kept_idx, Z):
    """Top-K neighbours (highest r) of each gene position in `rows`, among the kept genes."""
    out_i = np.full((len(rows), K), EMPTY, dtype=np.uint16)
    out_r = np.zeros((len(rows), K), dtype=np.int16)
    step = 1000
    where = {g: j for j, g in enumerate(kept_idx)}
    for s in range(0, len(rows), step):
        blk = rows[s:s + step]
        R = Z[blk] @ Zk.T                                   # (blk, kept)
        for b, g in enumerate(blk):
            R[b, where[g]] = -np.inf                         # not its own neighbour
        part = np.argpartition(-R, K, axis=1)[:, :K]
        vals = np.take_along_axis(R, part, axis=1)
        o = np.argsort(-vals, axis=1, kind='stable')
        part = np.take_along_axis(part, o, axis=1)
        vals = np.take_along_axis(vals, o, axis=1)
        out_i[s:s + len(blk)] = kept_idx[part]
        out_r[s:s + len(blk)] = np.round(np.clip(vals, -1, 1) * 10000).astype(np.int16)
    return out_i, out_r


def chunk_rows(kept_idx, i, nchunks):
    return np.array_split(kept_idx, nchunks)[i]


def run_chunk(args, prepared, i):
    order, X, n, keep, Z = prepared
    kept_idx = np.flatnonzero(keep)
    rows = chunk_rows(kept_idx, i, args.nchunks)
    t = time.time()
    oi, orr = top_for(rows, Z[kept_idx], kept_idx, Z)
    print(f'chunk {i}/{args.nchunks}: {len(rows)} genes in {time.time() - t:.0f}s', flush=True)
    return rows, oi, orr


def relatives(data):
    """gene -> its allele, and gene -> its tandem-array mates, from the gene records."""
    import glob
    allele, mates = {}, {}
    for f in glob.glob(os.path.join(data, 'genes', '**', '*.json'), recursive=True):
        for gid, g in json.load(open(f)).items():
            a = g.get('allele')
            if a and a.get('id'):
                allele[gid] = a['id']
            td = g.get('td')
            if td and td.get('mem'):
                flat = set()
                for m in td['mem']:
                    flat |= set(m if isinstance(m, list) else [m])
                mates[gid] = flat - {gid}
    return allele, mates


def merge(args, prepared, parts):
    order, X, n, keep, Z = prepared
    G = len(order)
    idx = np.full((G, K), EMPTY, dtype=np.uint16)
    rr = np.zeros((G, K), dtype=np.int16)
    for rows, oi, orr in parts:
        idx[rows] = oi
        rr[rows] = orr
    kept_idx = np.flatnonzero(keep)
    missing = [g for g in kept_idx if idx[g, 0] == EMPTY]
    if missing:
        sys.exit(f'{len(missing)} kept genes have no neighbours: a chunk is missing')

    # Sanity numbers, from the same Z the neighbours came from.
    rng = np.random.default_rng(717)
    a = rng.choice(kept_idx, 4000); b = rng.choice(kept_idx, 4000)
    rand_r = np.einsum('ij,ij->i', Z[a], Z[b])
    top1 = rr[kept_idx, 0] / 10000
    top50 = rr[kept_idx, K - 1] / 10000

    # How much of the neighbour lists is a gene's own allele or tandem copies: the pairs whose
    # correlation kallisto's read-sharing can raise. Measured, and stated on the card.
    allele, mates = relatives(args.data)
    pos = {g: i for i, g in enumerate(order)}
    with_allele = [g for g in kept_idx if order[g] in allele and keep[pos[allele[order[g]]]]]
    allele_top = sum(1 for g in with_allele if pos[allele[order[g]]] in set(idx[g].tolist()))
    in_array = [g for g in kept_idx if mates.get(order[g])]
    mate_share = [len({pos[m] for m in mates[order[g]] if m in pos} & set(idx[g].tolist())) / K
                  for g in in_array]

    out = os.path.join(args.data, 'coexpr')
    os.makedirs(out, exist_ok=True)
    rec = np.empty((G, K, 2), dtype='<u2')
    rec[:, :, 0] = idx
    rec[:, :, 1] = rr.view('<u2')
    with open(os.path.join(out, 'top50.bin'), 'wb') as fh:
        fh.write(rec.astype('<u2').tobytes(order='C'))
    hap1 = np.array([g.startswith('PtXaTreH') for g in order])
    meta = {
        'what': 'For each gene, the 50 genes whose expression across the samples correlates '
                'most strongly with it (highest Pearson r).',
        'basis': 'Pearson correlation of log2(TPM + 1), raw TPM (not batch-corrected), kallisto on '
                 'the combined HAP1 + HAP2 transcriptome; both haplotypes compared at once',
        'n_samples': int(n),
        'rule': {'min_tpm': args.min_tpm, 'min_samples': args.min_samples,
                 'text': f'TPM of at least {args.min_tpm:g} in at least {args.min_samples} of the '
                         f'{n} samples (a parameter, not a published cutoff)'},
        'k': K,
        'n_genes': G,
        'n_genes_included': int(keep.sum()),
        'n_included_hap1': int((keep & hap1).sum()),
        'n_included_hap2': int((keep & ~hap1).sum()),
        'record': {'bytes_per_gene': K * 4, 'layout': 'K x (uint16 position in index/genes.json, '
                   'int16 r x 10000), little-endian', 'empty_position': EMPTY},
        'order': {'first': order[0], 'last': order[-1], 'count': G},
        'source': {'file': os.path.basename(TPM), 'sha256': sha256(TPM)[:16]},
        'sanity': {
            'random_pairs_median_r': round(float(np.median(rand_r)), 3),
            'random_pairs_p95_r': round(float(np.quantile(rand_r, 0.95)), 3),
            'first_neighbour_median_r': round(float(np.median(top1)), 3),
            'fiftieth_neighbour_median_r': round(float(np.median(top50)), 3),
            'genes_whose_allele_is_also_included': len(with_allele),
            'allele_among_the_50': allele_top,
            'tandem_array_genes_included': len(in_array),
            'tandem_array_genes_with_a_mate_among_the_50': int(sum(1 for x in mate_share if x > 0)),
        },
        'built': time.strftime('%Y-%m-%dT%H:%M:%S%z'),
    }
    with open(os.path.join(out, 'meta.json'), 'w') as fh:
        json.dump(meta, fh, indent=1)
    print(json.dumps(meta, indent=1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', default=roots.path('atlas', 'data'))
    ap.add_argument('--min-tpm', type=float, default=1.0)
    ap.add_argument('--min-samples', type=int, default=20)
    ap.add_argument('--chunk', type=int)
    ap.add_argument('--nchunks', type=int, default=1)
    ap.add_argument('--merge', action='store_true')
    ap.add_argument('--work', help='directory for per-chunk results (job-array mode)')
    a = ap.parse_args()

    t = time.time()
    prepared = prepare(a)
    print(f'matrix ready in {time.time() - t:.0f}s; {int(prepared[3].sum())} of '
          f'{len(prepared[0])} genes pass the rule', flush=True)
    if a.chunk is not None:
        rows, oi, orr = run_chunk(a, prepared, a.chunk)
        os.makedirs(a.work, exist_ok=True)
        np.savez(os.path.join(a.work, f'chunk_{a.chunk:03d}.npz'), rows=rows, idx=oi, r=orr)
        return
    if a.merge:
        parts = []
        for i in range(a.nchunks):
            d = np.load(os.path.join(a.work, f'chunk_{i:03d}.npz'))
            parts.append((d['rows'], d['idx'], d['r']))
    else:
        parts = [run_chunk(a, prepared, i) for i in range(a.nchunks)]
    merge(a, prepared, parts)


if __name__ == '__main__':
    main()
