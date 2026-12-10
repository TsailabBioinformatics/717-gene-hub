#!/usr/bin/env python3
"""KEGG numbers and pathway links per gene, from the committed sources (make_kegg_source.py).

Writes, without touching the gene shards:
    data/kegg/<hap>/<ChrNN or scaffolds>.json   {gene id: [[KO...], [EC...], ko_source]}
    data/kegg/pathways.json                     {ko: {K: [map...]}, ec: {EC: [map...]},
                                                 names: {map: name}, retrieved, kegg_release,
                                                 counts}
ko_source is 1 when a KO came from the annotation's KO column, 2 when only from the gene
description, 0 without a KO. One file per chromosome keeps a gene page's fetch near 20 KB.
Refuses to write if a gene in the source is not a gene of the hub.
"""
import gzip, json, os, re, shutil, sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roots  # noqa: E402

ATLAS = roots.path("atlas")
DATA = os.path.join(ATLAS, "data")
GENE_RE = re.compile(r"^PtXa(TreH|AlbH)\.(?:(\d\d)G\d+|T\d+)$")


def file_key(gene):
    m = GENE_RE.match(gene)
    return ("hap1" if m.group(1) == "TreH" else "hap2", f"Chr{m.group(2)}" if m.group(2) else "scaffolds")


def main():
    genes = set(json.load(open(os.path.join(DATA, "index", "genes.json"))))
    paths = json.load(open(os.path.join(ATLAS, "sources", "kegg_pathways.json")))
    prov = json.load(open(os.path.join(ATLAS, "sources", "kegg.provenance.json")))
    out = defaultdict(dict)
    unknown = []
    with gzip.open(os.path.join(ATLAS, "sources", "kegg_genes.tsv.gz"), "rt") as fh:
        next(fh)
        for line in fh:
            g, ko, ec, src = line.rstrip("\n").split("\t")
            if g not in genes:
                unknown.append(g)
                continue
            ko, ec = [k for k in ko.split(",") if k], [e for e in ec.split(",") if e]
            code = 1 if "annotation" in src else (2 if ko else 0)
            out[file_key(g)][g] = [ko, ec, code]
    if unknown:
        sys.exit(f"REFUSING: {len(unknown)} genes in the KEGG source are not hub genes, e.g. {unknown[:3]}")
    root = os.path.join(DATA, "kegg")
    if os.path.isdir(root):
        shutil.rmtree(root)
    for (hap, key), d in sorted(out.items()):
        os.makedirs(os.path.join(root, hap), exist_ok=True)
        with open(os.path.join(root, hap, f"{key}.json"), "w") as fh:
            json.dump(d, fh, separators=(",", ":"), sort_keys=True)
    n = {h: sum(len(d) for (hh, _), d in out.items() if hh == h) for h in ("hap1", "hap2")}
    with_path = {h: sum(1 for (hh, _), d in out.items() if hh == h for v in d.values()
                        if any(paths["ko"].get(k) for k in v[0]) or any(paths["ec"].get(e) for e in v[1]))
                 for h in ("hap1", "hap2")}
    meta = {"retrieved": paths["retrieved"], "kegg_release": paths["kegg_release"],
            "ko": paths["ko"], "ec": paths["ec"], "names": paths["names"],
            "counts": {"genes_with_a_number": n, "genes_with_a_pathway": with_path,
                       "source": prov["counts"]},
            "files": sorted(f"{h}/{k}" for h, k in out)}
    with open(os.path.join(root, "pathways.json"), "w") as fh:
        json.dump(meta, fh, separators=(",", ":"), sort_keys=True)
    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(root) for f in fs)
    print(f"kegg: {n} genes with a KO or EC number, {with_path} with at least one pathway; "
          f"{len(meta['files'])} files, {size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
