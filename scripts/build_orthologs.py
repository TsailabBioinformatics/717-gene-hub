#!/usr/bin/env python3
"""Orthologs of every 717 gene in the reference species of the GENESPACE panel.

Two different claims, kept apart all the way to the page:

  syntenic   the pair is a syntenic anchor in the 717 Gene Hub's own GENESPACE run
             (job 47798208, `syntenicHits/*.synHits.txt.gz`, isAnchor == TRUE): the two genes
             are homologous AND sit in collinear blocks of gene order. Eight species; rice and
             moss were run as orthogroup-only outgroups and have no synteny.
  gene tree  OrthoFinder 2.5.5's orthologue calls from the same run's gene trees
             (`results/<species>__v__Ptrxalhap{1,2}.tsv`): the two genes descend from one
             ancestral gene at the speciation node. This is stronger than sharing an
             orthogroup (the Panel presence card), which also includes paralogs.

Neither set is resolved to a single "best" ortholog. Where a 717 gene has several orthologs in
a species (salicoid WGD on the poplar side, the Arabidopsis alpha/beta WGDs on the other), all
are kept up to CAP ids and the full count is recorded, so a truncated list is never mistaken
for a complete one.

WHAT IT EMITS (nothing in data/genes is touched, so this stage does not depend on, or
disturb, the shard patchers)
  data/ortho/<717 chromosome prefix>.json   {gene: {species key: [tagged ids..., (n_syn,
                                             n_tree) only when a list was cut]}}
                                             one file per 717 chromosome. Each id carries a
                                             one-character tag: '=' both methods, 's'
                                             syntenic only, 't' gene tree only.
  data/ortho/rev/<bucket>.json              {reference id: [[species key, 717 gene ids...]]}
                                             for search. The species is stored, not guessed:
                                             RefSeq LOC ids are spelt alike in three species,
                                             and organelle gene symbols (atpH) recur outright.
  data/ortho/meta.json                      species list, sources and counts

Bucket = FNV-1a 32-bit hash of the upper-cased reference id, mod NBUCKET. js/core/orthologs.js
implements the same function; scripts/check.mjs exercises it through search.

Deterministic: every list is sorted, every file written with sort_keys.
"""
import csv, gzip, json, os, sys
from collections import defaultdict

import roots

RUN = roots.path('scratch', 'ms2_genespace/workdir_local_47798208')
ATLAS = roots.root('atlas')
OUT = os.path.join(ATLAS, 'data', 'ortho')
CAP = 12          # ids kept per gene per species per method; the count is always the full one
NBUCKET = 64
HAPS = ('Ptrxalhap1', 'Ptrxalhap2')

# Order is the order of the table on the page: closest relatives first.
SPECIES = [
    # id, label, synteny run?
    ('Ptrichocarpa', 'Populus trichocarpa v4.1', True),
    ('Pdeltoides', 'Populus deltoides WV94 v2.1', True),
    ('Pnigra', 'Populus nigra (RefSeq)', True),
    ('Peuphratica', 'Populus euphratica', True),
    ('Spurpurea', 'Salix purpurea v5.1', True),
    ('Egrandis', 'Eucalyptus grandis v2.0', True),
    ('Vvinifera', 'Vitis vinifera v2.1', True),
    ('Athaliana', 'Arabidopsis thaliana Araport11', True),
    ('Osativa', 'Oryza sativa (RefSeq)', False),
    ('Ppatens', 'Physcomitrium patens (RefSeq)', False),
]


KEY = {'Ptrichocarpa': 'pt', 'Pdeltoides': 'pd', 'Pnigra': 'pn', 'Peuphratica': 'pe',
       'Spurpurea': 'sp', 'Egrandis': 'eg', 'Vvinifera': 'vv', 'Athaliana': 'at',
       'Osativa': 'os', 'Ppatens': 'pp'}


def fnv1a(s):
    h = 0x811C9DC5
    for b in s.upper().encode():
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def syn_path(sp, hap):
    for a, b in ((sp, hap), (hap, sp)):
        p = f"{RUN}/syntenicHits/{a}_vs_{b}.synHits.txt.gz"
        if os.path.exists(p):
            return p
    return None


def read_synteny():
    syn = defaultdict(lambda: defaultdict(set))
    for sp, _, has in SPECIES:
        if not has:
            continue
        for hap in HAPS:
            p = syn_path(sp, hap)
            if not p:
                print(f"MISSING synHits {sp} x {hap}", file=sys.stderr)
                sys.exit(1)
            n = 0
            with gzip.open(p, 'rt') as fh:
                for r in csv.DictReader(fh, delimiter='\t'):
                    if r['isAnchor'] != 'TRUE':
                        continue
                    if r['genome1'] == hap and r['genome2'] == sp:
                        g, o = r['id1'], r['id2']
                    elif r['genome2'] == hap and r['genome1'] == sp:
                        g, o = r['id2'], r['id1']
                    else:
                        continue
                    syn[g][sp].add(o)
                    n += 1
            print(f"  synteny {sp} x {hap}: {n:,} anchor pairs")
    return syn


def read_trees():
    tree = defaultdict(lambda: defaultdict(set))
    for sp, _, _ in SPECIES:
        for hap in HAPS:
            p = f"{RUN}/results/{hap}__v__{sp}.tsv"
            if not os.path.exists(p):
                print(f"MISSING {p}", file=sys.stderr)
                sys.exit(1)
            n = 0
            with open(p) as fh:
                rd = csv.reader(fh, delimiter='\t')
                head = next(rd)
                assert head[1] == hap and head[2] == sp, head
                for row in rd:
                    mine = [x.strip() for x in row[1].split(',') if x.strip()]
                    theirs = [x.strip() for x in row[2].split(',') if x.strip()]
                    for g in mine:
                        tree[g][sp].update(theirs)
                    n += 1
            print(f"  gene tree {sp} x {hap}: {n:,} orthologue groups")
    return tree


def main():
    syn = read_synteny()
    tree = read_trees()
    genes = sorted(set(syn) | set(tree))
    genes = [g for g in genes if g.startswith(('PtXaTreH.', 'PtXaAlbH.'))]

    shards = defaultdict(dict)
    rev = defaultdict(lambda: defaultdict(set))
    counts = {sp: {'syn': 0, 'tree': 0, 'either': 0} for sp, _, _ in SPECIES}
    capped = 0
    for g in genes:
        rec = {}
        for sp, _, _ in SPECIES:
            s = sorted(syn.get(g, {}).get(sp, ()))
            t = sorted(tree.get(g, {}).get(sp, ()))
            if not s and not t:
                continue
            counts[sp]['syn'] += bool(s)
            counts[sp]['tree'] += bool(t)
            counts[sp]['either'] += 1
            capped += (len(s) > CAP) + (len(t) > CAP)
            both = set(s) & set(t)
            ids = [('=' if o in both else 's') + o for o in s[:CAP]]
            ids += ['t' + o for o in t if o not in both][:max(0, CAP - len(ids))]
            if len(s) > CAP or len(set(s) | set(t)) > CAP:
                ids += [len(s), len(t)]
            rec[KEY[sp]] = ids
            for o in set(s) | set(t):
                rev[fnv1a(o) % NBUCKET][(o, KEY[sp])].add(g)
        if rec:
            shards[g.split('G', 1)[0]][g] = rec    # PtXaTreH.01G000100 -> PtXaTreH.01

    if os.path.isdir(OUT):
        for dp, _, fs in os.walk(OUT):
            for f in fs:
                if f.endswith('.json'):
                    os.remove(os.path.join(dp, f))
    os.makedirs(os.path.join(OUT, 'rev'), exist_ok=True)
    for key, d in sorted(shards.items()):
        with open(os.path.join(OUT, f'{key}.json'), 'w') as fh:
            json.dump(d, fh, separators=(',', ':'), sort_keys=True)
    for b in range(NBUCKET):
        d = defaultdict(list)
        for (o, key), gs in sorted(rev.get(b, {}).items()):
            d[o].append([key] + sorted(gs))
        with open(os.path.join(OUT, 'rev', f'{b}.json'), 'w') as fh:
            json.dump(d, fh, separators=(',', ':'), sort_keys=True)

    meta = {
        'species': [{'id': sp, 'key': KEY[sp], 'label': lab, 'synteny': has, **counts[sp]} for sp, lab, has in SPECIES],
        'n_genes': len(genes), 'cap': CAP, 'nbucket': NBUCKET, 'shards': sorted(shards),
        'n_reference_ids': len({o for v in rev.values() for o, _ in v}),
        'source': "GENESPACE 1.4.0 run 47798208 with OrthoFinder 2.5.5 (12-genome panel)",
    }
    with open(os.path.join(OUT, 'meta.json'), 'w') as fh:
        json.dump(meta, fh, indent=1, sort_keys=True)
    print(f"717 genes with any ortholog: {len(genes):,}; lists cut at {CAP}: {capped:,}")
    for sp, _, _ in SPECIES:
        print(f"  {sp:12s} syntenic {counts[sp]['syn']:6,}  gene tree {counts[sp]['tree']:6,}")
    print(f"reference ids indexed for search: {meta['n_reference_ids']:,}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
