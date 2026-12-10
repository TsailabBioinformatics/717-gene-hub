#!/usr/bin/env python3
"""
Syntenic anchors for the dot plot page (#/dotplot) and the gene page's block view.

Source is the same GENESPACE run the cross-species ortholog layer reads (job 47798208, default
DIAMOND), its `syntenicHits/*.synHits.txt.gz` tables. Only rows GENESPACE marks as anchors
(isAnchor TRUE) are kept: those are the collinear hits that define the syntenic blocks. Hits that
merely fall inside a block's search buffer are left out, so every dot and every line drawn is an
anchor GENESPACE itself placed.

Writes, and touches nothing else:

  data/synteny/index.json                       genomes, their chromosomes, ID prefixes, counts
  data/synteny/a/<hap>/<genome>/<chr>.json      anchors of one 717 chromosome against one genome

One anchor file, columns aligned by position:
  g  717 gene ID without its prefix (PtXaTreH. / PtXaAlbH.)
  p  717 gene start (bp, as on the gene page), delta-encoded: the first value is the start of
     the first row, each later value the difference from the row before (rows are sorted)
  c  index into index.json's chromosome list for <genome>
  s  partner gene start (bp)        l  partner gene length (end - start, bp)
  id    partner gene ID without its genome's common prefix (index.json `prefix`)
  b     GENESPACE block number within this pair of genomes

The 717 HAP1-vs-HAP2 anchors are written once per direction (hap1/hap2 and hap2/hap1), so a
gene page on either haplotype reads one file per genome.

GATES (nothing is written unless all pass):
  * every 717 gene in an anchor exists in the gene index, and its chromosome and start in the
    GENESPACE bed equal the gene record's (so a dot opens the gene it was drawn for);
  * anchors written == anchors read, per pair;
  * the HAP1-vs-HAP2 anchor count read back from both directions agrees.

`sapelo2` stage: reads /scratch. Independent of the gene shards' contents except for the check,
so it may run any time after build_data.py.
"""
import roots
import csv, gzip, json, os, shutil, sys
from collections import defaultdict

GS = roots.path('scratch', 'ms2_genespace/workdir_local_47798208')
ATLAS = roots.root('atlas')
OUT = os.path.join(ATLAS, 'data', 'synteny')

# key, GENESPACE genome, reader name, assembly. Order is the block view's row order.
GENOMES = [
    ('hap1', 'Ptrxalhap1', 'HAP1 (TreH)', '717 v5.1'),
    ('hap2', 'Ptrxalhap2', 'HAP2 (AlbH)', '717 v5.1'),
    ('ptr', 'Ptrichocarpa', 'P. trichocarpa', 'v4.1'),
    ('pdel', 'Pdeltoides', 'P. deltoides', 'WV94 v2.1'),
    ('pnig', 'Pnigra', 'P. nigra', 'RefSeq GCF_951802175.1'),
    ('peu', 'Peuphratica', 'P. euphratica', 'GWHAAYU00000000.1'),
    ('spur', 'Spurpurea', 'Salix purpurea', '94006 v5.1'),
    ('egr', 'Egrandis', 'Eucalyptus grandis', 'v2.0'),
    ('vvi', 'Vvinifera', 'Vitis vinifera', '12X v2.1'),
    ('ath', 'Athaliana', 'Arabidopsis thaliana', 'Araport11'),
]
GS_NAME = {k: g for k, g, _, _ in GENOMES}
HAPS = ('hap1', 'hap2')
PREFIX717 = {'hap1': 'PtXaTreH.', 'hap2': 'PtXaAlbH.'}


def read_bed(gname):
    rows = []
    with open(f'{GS}/bed/{gname}.bed') as fh:
        for line in fh:
            c, s, e, i = line.rstrip('\n').split('\t')[:4]
            rows.append((c, int(s), int(e), i))
    return rows


def common_prefix(ids):
    p = os.path.commonprefix(list(ids))
    # never strip into the variable part: keep at least one character of every ID
    m = min(len(i) for i in ids)
    return p[:max(0, min(len(p), m - 1))]


def chr717(c):
    return c.split('-', 1)[1]          # HAP1-Chr05 -> Chr05, HAP1-scaffold_33 -> scaffold_33


def hits_file(a, b):
    """Path and whether the 717 genome `a` is column 1."""
    p1 = f'{GS}/syntenicHits/{GS_NAME[a]}_vs_{GS_NAME[b]}.synHits.txt.gz'
    p2 = f'{GS}/syntenicHits/{GS_NAME[b]}_vs_{GS_NAME[a]}.synHits.txt.gz'
    if os.path.exists(p1):
        return p1, True
    if os.path.exists(p2):
        return p2, False
    return None, None


def read_anchors(a, b):
    path, a_first = hits_file(a, b)
    if path is None:
        raise SystemExit(f'MISSING synHits for {a} vs {b}')
    x, y = ('1', '2') if a_first else ('2', '1')
    out = []
    with gzip.open(path, 'rt') as fh:
        for r in csv.DictReader(fh, delimiter='\t'):
            if r['isAnchor'] != 'TRUE':
                continue
            blk = r['blkID'].rsplit(':', 1)[1].strip()
            out.append({'chrA': r['chr' + x], 'startA': int(r['start' + x]), 'idA': r['id' + x],
                        'chrB': r['chr' + y], 'startB': int(r['start' + y]), 'endB': int(r['end' + y]),
                        'idB': r['id' + y], 'blk': int(blk)})
    return out


def main():
    if not os.path.isdir(GS):
        print(f'MISSING {GS}', file=sys.stderr)
        return 1
    # gene index: id -> (hap, chr, start), read from the shards via the index files
    gene_ids = set(json.load(open(os.path.join(ATLAS, 'data/index/genes.json'))))
    beds = {k: read_bed(g) for k, g, _, _ in GENOMES}
    errors = []

    # gate 1: 717 bed agrees with the gene records (chromosome, start)
    shard_pos = {}
    for hap in HAPS:
        root = os.path.join(ATLAS, 'data/genes', hap)
        for dp, _, fs in os.walk(root):
            for f in fs:
                if f.endswith('.json'):
                    for gid, g in json.load(open(os.path.join(dp, f))).items():
                        shard_pos[gid] = (g.get('chr'), g.get('start'))
    for hap in HAPS:
        bad = 0
        for c, s, _, i in beds[hap]:
            if i not in gene_ids or shard_pos.get(i) != (chr717(c), s):
                bad += 1
                if bad <= 3:
                    errors.append(f'{hap} bed {i} {c}:{s} vs record {shard_pos.get(i)}')
        if bad:
            errors.append(f'{hap}: {bad} bed genes disagree with the gene records')

    index = {'source': 'GENESPACE syntenic anchors, 12-genome panel', 'genomes': {}, 'pairs': {}}
    chr_lists = {}
    for k, g, name, asm in GENOMES:
        bed = beds[k]
        chrs, span, ng = [], {}, defaultdict(int)
        for c, s, e, i in bed:
            cc = chr717(c) if k in HAPS else c
            if cc not in span:
                chrs.append(cc)
                span[cc] = 0
            span[cc] = max(span[cc], e)
            ng[cc] += 1
        chr_lists[k] = {c: n for n, c in enumerate(chrs)}
        index['genomes'][k] = {
            'name': name, 'assembly': asm,
            'prefix': PREFIX717[k] if k in HAPS else common_prefix([r[3] for r in bed]),
            'chrs': chrs, 'span': [span[c] for c in chrs], 'ngenes': [ng[c] for c in chrs],
        }

    files = {}
    hap12_count = {}
    for hap in HAPS:
        for k, _, _, _ in GENOMES:
            if k == hap:
                continue
            anchors = read_anchors(hap, k)
            pre = index['genomes'][k]['prefix']
            per_chr = defaultdict(list)
            for a in anchors:
                if a['idA'] not in gene_ids or shard_pos.get(a['idA'], (None, None))[1] != a['startA']:
                    errors.append(f'{hap} vs {k}: anchor gene {a["idA"]} not on the gene page as placed')
                    continue
                per_chr[chr717(a['chrA'])].append(a)
            written = 0
            for c, rows in per_chr.items():
                rows.sort(key=lambda a: (a['startA'], a['startB']))
                cidx = chr_lists[k]
                bchr = (lambda x: chr717(x)) if k in HAPS else (lambda x: x)
                files[(hap, k, c)] = {
                    'g': [a['idA'][len(PREFIX717[hap]):] for a in rows],
                    'p': [a['startA'] - (rows[n - 1]['startA'] if n else 0) for n, a in enumerate(rows)],
                    'c': [cidx[bchr(a['chrB'])] for a in rows],
                    's': [a['startB'] for a in rows],
                    'l': [a['endB'] - a['startB'] for a in rows],
                    'id': [a['idB'][len(pre):] for a in rows],
                    'b': [a['blk'] for a in rows],
                }
                written += len(rows)
            if written != len(anchors):
                errors.append(f'{hap} vs {k}: wrote {written} of {len(anchors)} anchors')
            index['pairs'][f'{hap}/{k}'] = {'anchors': written, 'chrs': sorted(per_chr)}
            if k in HAPS:
                hap12_count[hap] = written
    if hap12_count.get('hap1') != hap12_count.get('hap2'):
        errors.append(f'HAP1/HAP2 anchors differ by direction: {hap12_count}')

    # Keep only chromosomes some anchor lands on (two genomes list over 1,000 small contigs),
    # renumbering the `c` column to the shortened list. The 717 haplotypes keep every one.
    for k, _, _, _ in GENOMES:
        if k in HAPS:
            continue
        used = sorted({c for (h, kk, _), cols in files.items() if kk == k for c in cols['c']})
        remap = {old: new for new, old in enumerate(used)}
        gi = index['genomes'][k]
        for key in ('chrs', 'span', 'ngenes'):
            gi[key] = [gi[key][i] for i in used]
        for (h, kk, _), cols in files.items():
            if kk == k:
                cols['c'] = [remap[c] for c in cols['c']]

    if errors:
        print('REFUSING TO WRITE:', *errors[:20], sep='\n  ', file=sys.stderr)
        return 1

    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    for (hap, k, c), cols in files.items():
        d = os.path.join(OUT, 'a', hap, k)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, f'{c}.json'), 'w') as fh:
            json.dump(cols, fh, separators=(',', ':'))
    with open(os.path.join(OUT, 'index.json'), 'w') as fh:
        json.dump(index, fh, separators=(',', ':'), sort_keys=True)
    total = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(OUT) for f in fs)
    print(f'synteny views: {len(files)} anchor files, '
          f'{sum(p["anchors"] for p in index["pairs"].values()):,} anchors, {total / 1e6:.1f} MB')
    for p, v in index['pairs'].items():
        print(f'  {p:12s} {v["anchors"]:>7,}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
