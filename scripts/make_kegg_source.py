#!/usr/bin/env python3
"""KEGG orthology (KO) and enzyme (EC) numbers of the v5.1 genes, and the KEGG pathways they
belong to, as committed source files for build_kegg.py.

    python3 scripts/make_kegg_source.py          (seconds; needs the network for KEGG)

NOT A BUILD STAGE. It reads the v5.1 annotation (cluster-local) and KEGG's public REST service,
and writes:

    sources/kegg_genes.tsv.gz           gene, KO numbers, EC numbers, where each came from
    sources/kegg_pathways.json          KO -> pathways, EC -> pathways and pathway names, ONLY
                                        for the numbers 717 genes carry, with KEGG's release line
    sources/kegg.provenance.json        inputs, retrieval date, counts

Where the numbers come from, per haplotype, because the release is not symmetric:
  KO  HAP1: the KO column of annotation_info.txt, and the K number a description was taken from
           (defline.txt, "(1 of 5) K00423 - ..."). HAP2's KO column is EMPTY in the release, so
           HAP2 genes carry only the K numbers named in their descriptions. Expect fewer HAP2 KOs;
           that is the release, not biology.
  EC  both haplotypes: the ec column of annotation_info.txt.
Primary transcript only (the transcript in protein_primaryTranscriptOnly.fa), as everywhere on
the hub.

Pathways: KEGG reference maps (map#####). Global and overview maps (map011##, map012##) are
dropped: every enzyme sits on them, so they say nothing about one gene. Nothing is drawn; the
hub links to KEGG's own pathway page with the gene's KO or EC highlighted.
"""
import gzip, json, os, re, sys, time, urllib.request
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roots  # noqa: E402

ATLAS = roots.path("atlas")
ANN = roots.path("work", "717Official/annotation")
FILES = {"hap1": "PtremulaxPopulusalbaHAP1_717_v5.1", "hap2": "PtremulaxPopulusalbaHAP2_716_v5.1"}
REST = "https://rest.kegg.jp"
KO_RE = re.compile(r"\bK\d{5}\b")
EC_RE = re.compile(r"^(?:EC:)?(\d+\.[\d-]+\.[\d-]+\.[\d-]+)$")
DEF_RE = re.compile(r"^\(\d+ of \d+\)\s+(\S+)\s+-")
OVERVIEW = re.compile(r"^map01[12]\d\d$")


def get(path):
    req = urllib.request.Request(REST + path, headers={"User-Agent": "gene-hub-build"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read().decode()


def primary(hap):
    with open(f"{ANN}/{FILES[hap]}.protein_primaryTranscriptOnly.fa") as fh:
        return {t.split("=", 1)[1] for l in fh if l.startswith(">")
                for t in l.split() if t.startswith("transcript=")}


def main():
    genes = {}
    src_counts = {}
    for hap in FILES:
        prim = primary(hap)
        ko, ec, ko_src = defaultdict(set), defaultdict(set), defaultdict(set)
        with open(f"{ANN}/{FILES[hap]}.annotation_info.txt") as fh:
            next(fh)
            for line in fh:
                f = line.rstrip("\n").split("\t")
                if f[2] not in prim:
                    continue
                for k in KO_RE.findall(f[8]):
                    ko[f[1]].add(k); ko_src[f[1]].add("annotation")
                for e in re.split(r"[\s,]+", f[6]):
                    m = EC_RE.match(e)
                    if m:
                        ec[f[1]].add(m.group(1))
        with open(f"{ANN}/{FILES[hap]}.defline.txt") as fh:
            for line in fh:
                f = line.rstrip("\n").split("\t")
                if len(f) < 3 or f[0] not in prim:
                    continue
                m = DEF_RE.match(f[2])
                if m:
                    locus = re.sub(r"\.\d+$", "", f[0])
                    for k in KO_RE.findall(m.group(1)):
                        ko[locus].add(k); ko_src[locus].add("description")
        for g in set(ko) | set(ec):
            genes[g] = (sorted(ko.get(g, ())), sorted(ec.get(g, ())), sorted(ko_src.get(g, ())))
        src_counts[hap] = {"genes_with_ko": len(ko), "genes_with_ec": len(ec),
                           "genes_with_either": len(set(ko) | set(ec)),
                           "ko_from_annotation_column": sum("annotation" in s for s in ko_src.values()),
                           "ko_from_description_only": sum(s == {"description"} for s in ko_src.values())}
        print(hap, src_counts[hap])

    used_ko = {k for v in genes.values() for k in v[0]}
    used_ec = {e for v in genes.values() for e in v[1]}
    release = get("/info/pathway").strip().splitlines()
    ko_path, ec_path = defaultdict(set), defaultdict(set)
    for line in get("/link/pathway/ko").splitlines():
        a, b = line.split("\t")
        k, p = a.split(":")[1], b.split(":")[1]
        if k in used_ko and p.startswith("map") and not OVERVIEW.match(p):
            ko_path[k].add(p)
    for line in get("/link/pathway/ec").splitlines():
        a, b = line.split("\t")
        e, p = a.split(":")[1], b.split(":")[1]
        if e in used_ec and p.startswith("map") and not OVERVIEW.match(p):
            ec_path[e].add(p)
    names = {}
    for line in get("/list/pathway").splitlines():
        p, n = line.split("\t", 1)
        names[p] = n
    used_paths = set().union(*ko_path.values(), *ec_path.values())
    out = {"retrieved": time.strftime("%Y-%m-%d"),
           "kegg_release": next((l.strip() for l in release if "Last update" in l), release[0]),
           "ko": {k: sorted(v) for k, v in sorted(ko_path.items())},
           "ec": {e: sorted(v) for e, v in sorted(ec_path.items())},
           "names": {p: names[p] for p in sorted(used_paths) if p in names}}
    with open(os.path.join(ATLAS, "sources", "kegg_pathways.json"), "w") as fh:
        json.dump(out, fh, indent=0, sort_keys=True)
    with gzip.open(os.path.join(ATLAS, "sources", "kegg_genes.tsv.gz"), "wt") as fh:
        fh.write("gene\tko\tec\tko_source\n")
        for g in sorted(genes):
            k, e, s = genes[g]
            fh.write(f"{g}\t{','.join(k)}\t{','.join(e)}\t{','.join(s)}\n")
    prov = {"what": "KEGG KO and EC numbers of v5.1 genes (primary transcript) and their KEGG reference pathways",
            "generated_by": "scripts/make_kegg_source.py", "generated": out["retrieved"],
            "inputs": [f"717Official/annotation/{FILES[h]}.{x}" for h in FILES
                       for x in ("annotation_info.txt", "defline.txt", "protein_primaryTranscriptOnly.fa")],
            "inputs_root": "the lab's shared reference folder",
            "kegg": {"service": REST, "release": out["kegg_release"], "retrieved": out["retrieved"],
                     "dropped": "global and overview maps map011##, map012##"},
            "counts": src_counts,
            "ko_numbers": len(used_ko), "ec_numbers": len(used_ec),
            "ko_with_a_pathway": len(ko_path), "ec_with_a_pathway": len(ec_path), "pathways": len(out["names"])}
    with open(os.path.join(ATLAS, "sources", "kegg.provenance.json"), "w") as fh:
        json.dump(prov, fh, indent=1)
    print(json.dumps({k: prov[k] for k in ("ko_numbers", "ec_numbers", "ko_with_a_pathway", "ec_with_a_pathway", "pathways")}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
