#!/usr/bin/env python3
"""Gene-to-term tables for the gene-list page's enrichment test (computed in the browser).

  data/enrich/go.json       GO, both haplotypes
  data/enrich/pfam.json     Pfam domains, HAP1 only
  data/enrich/panther.json  PANTHER families, HAP1 only
  data/enrich/kog.json      KOG groups, HAP1 only
  data/enrich/meta.json     releases, counts per haplotype, the propagation rule

Each table: {"terms": [[accession, name, namespace], ...],
             "genes": [[d0, d1, ...], ...]}   aligned with data/index/genes.json; each gene's
             term positions sorted ascending and DELTA-ENCODED (first value absolute).

GO. Gene-to-GO assignments are the lab-built per-locus files h{1,2}.custom.GO (the same
assignments the gene page shows), for both haplotypes. Term names, namespaces and the graph
come from a dated GO release (go-basic.obo, whose header states its data-version). Each gene
is credited with every ancestor of its terms along is_a and part_of (the true-path rule), so a
test on a broad term counts genes annotated to its children. Obsolete terms are replaced by
their `replaced_by` term where there is exactly one, and dropped otherwise; the counts are
recorded. The three root terms are dropped (every annotated gene would carry them).

Pfam / PANTHER / KOG. From the v5.1 annotation_info.txt. The release left these columns EMPTY
for every HAP2 gene, so these three tables cover HAP1 only, and the page says so. PANTHER is
tested at family level (subfamily suffix removed). Names: Pfam-A.clans.tsv (Pfam release in
its relnotes), PANTHER HMM classifications file, NCBI KOG definitions; an accession the name
file does not list keeps its accession as its name.

Reference files are passed in --refs (download once; see REFERENCE FILES below):
  go-basic.obo  Pfam-A.clans.tsv.gz  pfam_relnotes.txt  PANTHER*_HMM_classifications  kog.txt
"""
import roots
import argparse, csv, glob, gzip, json, os, re, sys
from collections import defaultdict

ANN = roots.path('scratch', 'genome_resources/pangenome/input/717Official/annotation')
HAPFILE = {"hap1": "PtremulaxPopulusalbaHAP1_717_v5.1", "hap2": "PtremulaxPopulusalbaHAP2_716_v5.1"}
ROOTS_GO = {"GO:0008150", "GO:0003674", "GO:0005575"}
NS = {"biological_process": "P", "molecular_function": "F", "cellular_component": "C"}

# REFERENCE FILES (public, dated by their own headers):
#   https://purl.obolibrary.org/obo/go/go-basic.obo
#   https://ftp.ebi.ac.uk/pub/databases/Pfam/current_release/Pfam-A.clans.tsv.gz  (+ relnotes.txt)
#   http://data.pantherdb.org/ftp/hmm_classifications/current_release/PANTHER<v>_HMM_classifications
#   https://ftp.ncbi.nih.gov/pub/COG/KOG/kog
DEFAULT_REFS = roots.path('scratch', 'caches/go_release_20261210')


def read_obo(path):
    terms, cur, version = {}, None, None
    alt = {}
    with open(path) as fh:
        for line in fh:
            line = line.rstrip('\n')
            if line.startswith('data-version:'):
                version = line.split(':', 1)[1].strip()
            if line == '[Term]':
                cur = {'parents': set(), 'obsolete': False, 'replaced_by': []}
                continue
            if line.startswith('[') and line.endswith(']'):
                cur = None
                continue
            if cur is None or ':' not in line:
                continue
            k, v = line.split(':', 1)
            v = v.strip()
            if k == 'id':
                terms[v] = cur
                cur['id'] = v
            elif k == 'name':
                cur['name'] = v
            elif k == 'namespace':
                cur['ns'] = NS[v]
            elif k == 'is_a':
                cur['parents'].add(v.split()[0])
            elif k == 'relationship' and v.startswith('part_of '):
                cur['parents'].add(v.split()[1])
            elif k == 'is_obsolete' and v == 'true':
                cur['obsolete'] = True
            elif k == 'replaced_by':
                cur['replaced_by'].append(v.split()[0])
            elif k == 'alt_id':
                alt[v] = cur
    for a, t in alt.items():
        terms.setdefault(a, t)
    return terms, version


def ancestors_fn(terms):
    memo = {}

    def anc(t):
        if t in memo:
            return memo[t]
        out = {t}
        for p in terms[t]['parents']:
            if p in terms:
                out |= anc(p)
        memo[t] = out
        return out
    return anc


def read_custom_go(hap):
    per_gene = {}
    h = "h1" if hap == "hap1" else "h2"
    with open(f"{ANN}/GO/{h}.custom.GO") as fh:
        for r in csv.DictReader(fh, delimiter="\t"):
            ids = set()
            for ns in ("P", "F", "C"):
                for item in (r.get(ns) or "").split("||"):
                    item = item.strip()
                    if item and "|" in item:
                        ids.add(item.split("|", 1)[0])
            ids -= ROOTS_GO
            if ids:
                per_gene[r["geneID"]] = ids
    return per_gene


def read_annotation_info(hap):
    out = defaultdict(lambda: {"pfam": set(), "panther": set(), "kog": set()})
    with open(f"{ANN}/{HAPFILE[hap]}.annotation_info.txt") as fh:
        for r in csv.DictReader(fh, delimiter="\t"):
            if not r["transcriptName"].endswith(".1"):
                continue
            g = out[r["locusName"]]
            g["pfam"] |= {p for p in r["Pfam"].split() if p.startswith("PF")}
            g["panther"] |= {p.split(":")[0] for p in r["Panther"].split() if p.startswith("PTHR")}
            g["kog"] |= {p for p in r["KOG"].split() if p.startswith("KOG")}
    return out


def encode(order, per_gene, names):
    """per_gene: id -> set of accessions. names: accession -> (name, ns)."""
    used = sorted({a for s in per_gene.values() for a in s})
    pos = {a: i for i, a in enumerate(used)}
    genes = []
    for g in order:
        s = sorted(pos[a] for a in per_gene.get(g, ()))
        genes.append([s[0]] + [b - a for a, b in zip(s, s[1:])] if s else [])
    terms = [[a, *names.get(a, (a, ''))] for a in used]
    return {"terms": terms, "genes": genes}


def counts(order, per_gene):
    c = {"hap1": 0, "hap2": 0}
    for g in order:
        if per_gene.get(g):
            c["hap1" if g.startswith("PtXaTreH") else "hap2"] += 1
    return c


def write(out, name, obj):
    p = os.path.join(out, name)
    with open(p, "w") as fh:
        json.dump(obj, fh, separators=(",", ":"))
    return os.path.getsize(p)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=roots.path('atlas', 'data'))
    ap.add_argument("--refs", default=DEFAULT_REFS)
    a = ap.parse_args()
    order = json.load(open(os.path.join(a.data, "index", "genes.json")))
    known = set(order)
    out = os.path.join(a.data, "enrich")
    os.makedirs(out, exist_ok=True)
    meta = {}

    # ---- GO ----
    terms, version = read_obo(os.path.join(a.refs, "go-basic.obo"))
    if not version:
        sys.exit("go-basic.obo has no data-version header")
    anc = ancestors_fn(terms)
    stats = {"direct_annotations": 0, "obsolete_replaced": 0, "obsolete_dropped": 0,
             "not_in_release": 0}
    go_gene = {}
    for hap in ("hap1", "hap2"):
        for g, ids in read_custom_go(hap).items():
            if g not in known:
                continue
            full = set()
            for t in ids:
                stats["direct_annotations"] += 1
                if t not in terms:
                    stats["not_in_release"] += 1
                    continue
                rec = terms[t]
                if rec["obsolete"]:
                    if len(rec["replaced_by"]) == 1 and rec["replaced_by"][0] in terms \
                            and not terms[rec["replaced_by"][0]]["obsolete"]:
                        rec = terms[rec["replaced_by"][0]]
                        stats["obsolete_replaced"] += 1
                    else:
                        stats["obsolete_dropped"] += 1
                        continue
                full |= anc(rec["id"])
            full = {terms[t]["id"] for t in full} - ROOTS_GO
            if full:
                go_gene[g] = full
    go_names = {t["id"]: (t["name"], t["ns"]) for t in terms.values() if "name" in t}
    enc = encode(order, go_gene, go_names)
    meta["go"] = {"label": "GO terms", "haplotypes": ["hap1", "hap2"],
                  "genes_with_terms": counts(order, go_gene), "n_terms": len(enc["terms"]),
                  "assignments": "lab-built per-gene GO assignments for the v5.1 annotation "
                                 "(the ones the gene page shows)",
                  "names_and_graph": f"Gene Ontology go-basic.obo, release {version.split('/')[-1]}",
                  "release": version.split('/')[-1],
                  "propagation": "each gene also counts toward every ancestor of its terms "
                                 "(is_a and part_of)",
                  "obsolete_and_missing": stats,
                  "bytes": write(out, "go.json", enc)}

    # ---- Pfam / PANTHER / KOG, HAP1 only ----
    info = read_annotation_info("hap1")
    pf_names = {}
    with gzip.open(os.path.join(a.refs, "Pfam-A.clans.tsv.gz"), "rt") as fh:
        for line in fh:
            f = line.rstrip("\n").split("\t")
            pf_names[f[0]] = (f"{f[3]}: {f[4]}", "")
    rel = open(os.path.join(a.refs, "pfam_relnotes.txt")).read()
    m = re.search(r"RELEASE\s+([\d.]+)", rel)
    pfam_release = m.group(1) if m else "unknown"
    pth_file = sorted(glob.glob(os.path.join(a.refs, "PANTHER*_HMM_classifications")))[-1]
    pth_version = re.search(r"PANTHER([\d.]+)_", os.path.basename(pth_file)).group(1)
    pth_names = {}
    with open(pth_file) as fh:
        for line in fh:
            f = line.rstrip("\n").split("\t")
            if ":" not in f[0]:
                pth_names[f[0]] = (f[1].capitalize() if f[1].isupper() else f[1], "")
    kog_names = {}
    with open(os.path.join(a.refs, "kog.txt")) as fh:
        for line in fh:
            mm = re.match(r"^\[(\w+)\]\s+(KOG\d+)\s+(.*)$", line)
            if mm:
                kog_names[mm.group(2)] = (mm.group(3).strip(), mm.group(1))
    for key, label, names, src in (
            ("pfam", "Pfam domains", pf_names, f"Pfam release {pfam_release}"),
            ("panther", "PANTHER families", pth_names, f"PANTHER {pth_version} family names"),
            ("kog", "KOG groups", kog_names, "NCBI KOG definitions")):
        per = {g: v[key] for g, v in info.items() if v[key] and g in known}
        enc = encode(order, per, names)
        unnamed = sum(1 for t in enc["terms"] if t[1] == t[0])
        meta[key] = {"label": label, "haplotypes": ["hap1"],
                     "genes_with_terms": counts(order, per), "n_terms": len(enc["terms"]),
                     "assignments": "v5.1 annotation release (HAP1 only: the release left this "
                                    "column empty for every HAP2 gene)",
                     "names_and_graph": src, "terms_without_a_name": unnamed,
                     "bytes": write(out, f"{key}.json", enc)}

    meta["order"] = {"first": order[0], "last": order[-1], "count": len(order)}
    with open(os.path.join(out, "meta.json"), "w") as fh:
        json.dump(meta, fh, indent=1)
    print(json.dumps(meta, indent=1))


if __name__ == "__main__":
    main()
