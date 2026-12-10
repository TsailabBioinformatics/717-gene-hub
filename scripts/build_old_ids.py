#!/usr/bin/env python3
"""Earlier gene IDs -> hub genes, for search, from the committed sources (make_old_ids_source.py).

Writes, without touching the gene shards or the other search files:
    data/index/oldid/<b>.json   {lower-case earlier ID: [[gene position, code(, via)], ...]}
    data/index/oldid/meta.json  what each code means, the method, and the counts
<b> is a 32-bit string hash of the lower-case ID modulo BUCKETS; js/core/data.js:oldIdBucket()
MIRRORS it -- change both or neither. Every bucket file is written, empty or not, so a lookup
never asks for a file that does not exist.

Codes (gene position = index in data/index/genes.json):
  1  v3.1 ID, identical protein        3  v4.1 ID, identical protein
  2  v3.1 ID, reciprocal best protein  4  v4.1 ID, reciprocal best protein
                                       5  v4.1 ID, same place on an unchanged chromosome
  6  an older P. trichocarpa name (Phytozome synonym table) of `via`, a P. trichocarpa v4.1 gene
     that the hub already lists as this gene's ortholog (data/index/alias.json)
Runs after patch_dissertation_layer.py, which writes alias.json.
"""
import gzip, json, os, shutil, sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roots  # noqa: E402

ATLAS = roots.path("atlas")
DATA = os.path.join(ATLAS, "data")
BUCKETS = 128
CODE = {("v3", "identical"): 1, ("v3", "protein"): 2, ("v4", "identical"): 3, ("v4", "protein"): 4,
        ("v4", "place"): 5}


def bucket(s):
    h = 0
    for ch in s:
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return h % BUCKETS


def main():
    ids = json.load(open(os.path.join(DATA, "index", "genes.json")))
    pos = {g: i for i, g in enumerate(ids)}
    potri = json.load(open(os.path.join(DATA, "index", "alias.json")))["potri"]
    prov = json.load(open(os.path.join(ATLAS, "sources", "old_ids.provenance.json")))
    table = defaultdict(list)
    n = defaultdict(int)
    with gzip.open(os.path.join(ATLAS, "sources", "old_ids.tsv.gz"), "rt") as fh:
        next(fh)
        for line in fh:
            old, ver, hap, new, tier = line.rstrip("\n").split("\t")[:5]
            if new not in pos:
                sys.exit(f"REFUSING: {old} maps to {new}, which is not a hub gene")
            table[old.lower()].append([pos[new], CODE[(ver, tier)]])
            n[f"{ver}_{tier}"] += 1
    shadow = 0
    with gzip.open(os.path.join(ATLAS, "sources", "ptri_synonyms.tsv.gz"), "rt") as fh:
        next(fh)
        for line in fh:
            gene, older = line.rstrip("\n").split("\t")
            hits = potri.get(gene.lower())
            if not hits:
                continue
            key = older.lower()
            if key in potri:          # an older name that is itself a current ID: never shadow it
                shadow += 1
                continue
            for i in hits:
                table[key].append([i, 6, gene])
            n["ptri_older_name"] += 1
    out = defaultdict(dict)
    for k, v in table.items():
        out[bucket(k)][k] = sorted(v, key=lambda x: (x[1], x[0]))
    root = os.path.join(DATA, "index", "oldid")
    if os.path.isdir(root):
        shutil.rmtree(root)
    os.makedirs(root)
    for b in range(BUCKETS):
        with open(os.path.join(root, f"{b}.json"), "w") as fh:
            json.dump(out.get(b, {}), fh, separators=(",", ":"), sort_keys=True)
    genes_reached = {g for v in table.values() for g, *_ in v}
    meta = {"buckets": BUCKETS,
            "codes": {"1": "v3.1 ID, identical protein", "2": "v3.1 ID, reciprocal best protein match",
                      "3": "v4.1 ID, identical protein", "4": "v4.1 ID, reciprocal best protein match",
                      "5": "v4.1 ID, same place on an unchanged chromosome",
                      "6": "older P. trichocarpa name of an ortholog"},
            "method": prov["method"], "tool": prov["tool"], "counts_by_annotation": prov["counts"],
            "indexed": dict(n), "earlier_ids": len(table), "hub_genes_reached": len(genes_reached),
            "ptri_older_names_skipped_as_current_ids": shadow}
    with open(os.path.join(root, "meta.json"), "w") as fh:
        json.dump(meta, fh, indent=1, sort_keys=True)
    size = sum(os.path.getsize(os.path.join(root, f)) for f in os.listdir(root))
    print(f"old ids: {len(table):,} earlier IDs -> {len(genes_reached):,} hub genes; {dict(n)}; "
          f"{BUCKETS} buckets, {size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
