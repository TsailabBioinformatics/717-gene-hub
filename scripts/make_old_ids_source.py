#!/usr/bin/env python3
"""Earlier 717 gene IDs (annotations v3.1 and v4.1) matched to the v5.1 genes, plus the
P. trichocarpa synonym table, as committed source files for build_old_ids.py.

    python3 scripts/make_old_ids_source.py            (about 5 minutes on 8 cores; run it as a job)

NOT A BUILD STAGE. It reads the lab's copies of the preliminary v3.1 and v4.1 annotations and
the Phytozome P. trichocarpa v4.1 synonym table (cluster-local), runs DIAMOND, and writes:

    sources/old_ids.tsv.gz              one row per earlier gene ID that was matched
    sources/ptri_synonyms.tsv.gz        P. trichocarpa v4.1 gene -> its older names (Phytozome)
    sources/old_ids.provenance.json     inputs, method, tool version and the counts below

NO EXISTING MAPPING. JGI shipped the v3.1 and v4.1 annotations without a table linking them to
v5.1, and none was found in the lab's folders, so the match is made here, with one documented
rule per tier (stated on the hub's search page through build_old_ids.py):

  identical  the same protein sequence on the same chromosome. Where several v5.1 genes on that
             chromosome carry the same protein (tandem copies), the tie is broken by position: on a
             chromosome unchanged between assemblies v4.0 and v5.0 the gene at the same place wins;
             elsewhere the copies are paired in chromosome order when the old and new copy counts
             are equal (order taken in the chromosome's own direction, see orientation below), and
             left unmatched otherwise. Never by DIAMOND's arbitrary choice between equal hits.
  protein    reciprocal best protein hit (DIAMOND blastp, highest bit score each way), same
             chromosome name, proteins differ. A best hit tied with another subject is not used.
  place      v4.1 only, on chromosomes whose length is identical in assemblies v4.0 and v5.0:
             the proteins differ and are not each other's best match, but the old gene and one
             v5.1 gene on the same strand have the same coordinates, or exactly one v5.1 gene on
             the same strand overlaps by at least half of the longer of the two.

On unchanged chromosomes position decides first (exact coordinates, else one >=50% overlap), and the
tier then records what the proteins say. Orientation: on other chromosomes, the direction of a
chromosome in the new assembly relative to the old is read from the uniquely matched identical
proteins (sign of the rank correlation of their starts) before copies are paired in order.
GATE: on unchanged chromosomes, every old gene whose coordinates equal a v5.1 gene's must point to
that gene, and no v5.1 gene may be claimed by two earlier IDs of the same annotation in the
identical tier; the script refuses to write otherwise.

An earlier ID that meets none of the three is left unmatched rather than guessed.

The primary (longest) transcript stands for each gene on both sides: the old protein FASTA and
primaryTrs GFF3 share their mRNA names, which are the IDs indexed. A handful of v3.1 genes were
renamed by hand in the lab's copy (PAVtrev31...); their mRNA names are indexed like any other,
and four of them occur on both haplotypes, which is why one ID may carry two rows.
"""
import gzip, json, os, re, subprocess, sys, tempfile, time
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roots  # noqa: E402

ATLAS = roots.path("atlas")
WORK = roots.path("work")
DIAMOND = os.environ.get("DIAMOND", "/apps/eb/DIAMOND/2.1.12-GCC-13.3.0/bin/diamond")
THREADS = os.environ.get("SLURM_CPUS_PER_TASK", "8")

V5 = {
    "hap1": dict(pep="717Official/annotation/PtremulaxPopulusalbaHAP1_717_v5.1.protein_primaryTranscriptOnly.fa",
                 gff="717Official/annotation/PtremulaxPopulusalbaHAP1_717_v5.1.gene.gff3",
                 fai="717Official/PtremulaxPopulusalbaHAP1_717_v5.0.fa.fai"),
    "hap2": dict(pep="717Official/annotation/PtremulaxPopulusalbaHAP2_716_v5.1.protein_primaryTranscriptOnly.fa",
                 gff="717Official/annotation/PtremulaxPopulusalbaHAP2_716_v5.1.gene.gff3",
                 fai="717Official/PtremulaxPopulusalbaHAP2_716_v5.0.fa.fai"),
}
OLD = {
    ("v3", "hap1"): dict(dir="717genomeV3/PtremulaxPopulusalbaHAP1.v3.1.prelim.annot",
                         pep="PtremulaxPopulusalbav3.1.primaryTrs.pep.fa", gff="PtremulaxPopulusalbav3.1.primaryTrs.gff3"),
    ("v3", "hap2"): dict(dir="717genomeV3/PtremulaxPopulusalbaHAP2.v3.1.prelim.annot",
                         pep="PtremulaxPopulusalbaHAP2v3.1.primaryTrs.pep.fa", gff="PtremulaxPopulusalbaHAP2v3.1.primaryTrs.gff3"),
    ("v4", "hap1"): dict(dir="717genomeV4/PtremulaxPopulusalbaHAP1.v4.1.prelim.annot",
                         pep="PtremulaxPopulusalbav4.1.primaryTrs.pep.fa", gff="PtremulaxPopulusalbav4.1.primaryTrs.gff3",
                         fai="717genomeV4/Populus_tremula_x_alba_var_717_IB4_V4_HAP1_TREMULA_release/"
                             "Populus_tremula_x_alba_var_717_IB4.HAP1.mainGenome.fasta.fai"),
    ("v4", "hap2"): dict(dir="717genomeV4/PtremulaxPopulusalbaHAP2.v4.1.prelim.annot",
                         pep="PtremulaxPopulusalbaHAP2v4.1.primaryTrs.pep.fa", gff="PtremulaxPopulusalbaHAP2v4.1.primaryTrs.gff3",
                         fai="717genomeV4/Populus_tremula_x_alba_var_717_IB4_V4_HAP2_ALBA_release/"
                             "Populus_tremula_x_alba_var_717_IB4.HAP2.mainGenome.fasta.fai"),
}
PTRI_SYN = "popv4.1_Phytozome/annotation/Ptrichocarpa_533_v4.1.synonym.txt"


def w(rel):
    return os.path.join(WORK, rel)


def read_fasta(path, key):
    seqs, name, buf = {}, None, []
    with open(path) as fh:
        for line in fh:
            if line.startswith(">"):
                if name:
                    seqs[name] = "".join(buf).rstrip("*")
                name, buf = key(line[1:].split()[0]), []
            else:
                buf.append(line.strip())
    if name:
        seqs[name] = "".join(buf).rstrip("*")
    return seqs


def read_mrna(path, name_of):
    """{name: (chr, start, end, strand)} for primary mRNAs (longest=1 where the file says so)."""
    out = {}
    with open(path) as fh:
        for line in fh:
            f = line.rstrip("\n").split("\t")
            if len(f) < 9 or f[2] != "mRNA":
                continue
            a = dict(x.split("=", 1) for x in f[8].split(";") if "=" in x)
            if a.get("longest", "1") != "1":
                continue
            out[name_of(a)] = (f[0], int(f[3]), int(f[4]), f[6])
    return out


def fai(path):
    return {f[0]: int(f[1]) for f in (l.split("\t") for l in open(path))}


def diamond(q, d, tmp, tag):
    """{query: (best bit score, set of subjects tied at it)}. Raw hits cached under OLD_IDS_CACHE."""
    cache = os.environ.get("OLD_IDS_CACHE")
    out = os.path.join(cache, tag + ".tsv") if cache else os.path.join(tmp, tag + ".tsv")
    if not (cache and os.path.exists(out)):
        db = os.path.join(tmp, tag + ".dmnd")
        subprocess.run([DIAMOND, "makedb", "--in", d, "-d", db, "--quiet"], check=True)
        subprocess.run([DIAMOND, "blastp", "-q", q, "-d", db, "-o", out + ".part", "-k", "5", "--threads", THREADS,
                        "--quiet", "--outfmt", "6", "qseqid", "sseqid", "pident", "length", "qlen", "slen", "bitscore"],
                       check=True)
        os.replace(out + ".part", out)
    best = {}
    for line in open(out):
        qq, ss, pid, ln, ql, sl, bit = line.rstrip("\n").split("\t")
        bit = float(bit)
        if qq not in best or bit > best[qq][0]:
            best[qq] = (bit, {ss: (float(pid), int(ln), int(ql), int(sl))})
        elif bit == best[qq][0]:
            best[qq][1][ss] = (float(pid), int(ln), int(ql), int(sl))
    return best


def spearman_sign(pairs):
    """+1 or -1: direction of new starts against old starts over uniquely matched genes."""
    if len(pairs) < 3:
        return 1
    def ranks(v):
        order = sorted(range(len(v)), key=lambda i: v[i])
        r = [0] * len(v)
        for k, i in enumerate(order):
            r[i] = k
        return r
    a, b = ranks([x for x, _ in pairs]), ranks([y for _, y in pairs])
    m = (len(pairs) - 1) / 2
    return 1 if sum((x - m) * (y - m) for x, y in zip(a, b)) >= 0 else -1


def write_fasta(seqs, path):
    with open(path, "w") as fh:
        for k, s in seqs.items():
            fh.write(f">{k}\n{s}\n")


def main():
    t0 = time.time()
    version = subprocess.run([DIAMOND, "version"], capture_output=True, text=True).stdout.strip()
    rows, counts = [], {}
    v5 = {}
    for hap, p in V5.items():
        seqs = read_fasta(w(p["pep"]), key=lambda s: re.sub(r"\.\d+\.p$", "", s))
        pos = read_mrna(w(p["gff"]), name_of=lambda a: re.sub(r"\.\d+$", "", a["Name"]))
        v5[hap] = (seqs, pos, fai(w(p["fai"])))
    with tempfile.TemporaryDirectory(dir=roots.path("scratch", "caches")) as tmp:
        for (ver, hap), p in OLD.items():
            nseqs, npos, nlen = v5[hap]
            oseqs = read_fasta(w(os.path.join(p["dir"], p["pep"])), key=lambda s: s)
            opos = read_mrna(w(os.path.join(p["dir"], p["gff"])), name_of=lambda a: a["Name"])
            missing_pos = [k for k in oseqs if k not in opos]
            if len(missing_pos) > 0.01 * len(oseqs):
                sys.exit(f"REFUSING: {ver} {hap}: {len(missing_pos)} proteins have no position in the GFF3")
            qa, qb = os.path.join(tmp, f"{ver}{hap}.old.fa"), os.path.join(tmp, f"{hap}.new.fa")
            write_fasta(oseqs, qa)
            write_fasta(nseqs, qb)
            fwd = diamond(qa, qb, tmp, f"{ver}{hap}.fwd")
            rev = diamond(qb, qa, tmp, f"{ver}{hap}.rev")
            same_len = set()
            if "fai" in p:
                olen = fai(w(p["fai"]))
                same_len = {c for c in olen if c in nlen and olen[c] == nlen[c]}
            c = defaultdict(int)
            c["old_genes"] = len(oseqs)
            c["chromosomes_identical_in_both_assemblies"] = len(same_len)
            by_chr = defaultdict(list)
            exact = {}
            for n, (ch, s_, e_, st) in npos.items():
                by_chr[ch].append((s_, e_, st, n))
                exact[(ch, s_, e_, st)] = n
            new_by_seq, old_by_seq = defaultdict(list), defaultdict(list)
            for n, sq in nseqs.items():
                if n in npos:
                    new_by_seq[(npos[n][0], sq)].append(n)
            for o, sq in oseqs.items():
                if o in opos:
                    old_by_seq[(opos[o][0], sq)].append(o)

            def place_of(o):
                ch, s_, e_, st = opos[o]
                if (ch, s_, e_, st) in exact:
                    return exact[(ch, s_, e_, st)], True
                hits = [n for (ns, ne, nst, n) in by_chr[ch] if nst == st and
                        min(e_, ne) - max(s_, ns) + 1 >= 0.5 * max(e_ - s_ + 1, ne - ns + 1)]
                return (hits[0], False) if len(hits) == 1 else (None, False)

            def rbh(o):
                """(v5.1 gene, None) for a single reciprocal best hit, else (None, why)."""
                f = fwd.get(o)
                if not f:
                    return None, "no_protein_hit"
                if len(f[1]) != 1:
                    return None, "best_hit_tied"
                n = next(iter(f[1]))
                r = rev.get(n)
                if not r or o not in r[1]:
                    return None, "best_hit_not_reciprocal"
                if len(r[1]) != 1:
                    return None, "best_hit_tied"
                return n, None

            def row(o, n, tier):
                f = fwd.get(o)
                st = f[1].get(n) if f else None
                if st:
                    pid, ln, ql, sl = st
                    rows.append((o, ver, hap, n, tier, f"{pid:.1f}", f"{100 * ln / ql:.0f}", f"{100 * ln / sl:.0f}"))
                elif tier == "identical":
                    rows.append((o, ver, hap, n, tier, "100.0", "100", "100"))
                else:
                    rows.append((o, ver, hap, n, tier, "", "", ""))
                c[tier] += 1

            # orientation of each chromosome, from uniquely identical genes
            uniq = defaultdict(list)
            for (ch, sq), news in new_by_seq.items():
                olds = old_by_seq.get((ch, sq), [])
                if len(news) == 1 and len(olds) == 1:
                    uniq[ch].append((opos[olds[0]][1], npos[news[0]][1]))
            sign = {ch: spearman_sign(v) for ch, v in uniq.items()}
            c["chromosomes_reversed"] = sum(1 for v in sign.values() if v < 0)

            # pass 1: position on unchanged chromosomes
            placed, used_new = {}, set()
            for o in sorted(oseqs):
                if o in opos and opos[o][0] in same_len:
                    n, _ = place_of(o)
                    if n is not None:
                        placed[o] = n
                        used_new.add(n)
            for o, n in sorted(placed.items()):
                if oseqs[o] == nseqs.get(n):
                    row(o, n, "identical")
                elif rbh(o)[0] == n:
                    row(o, n, "protein")
                else:
                    row(o, n, "place")
            # pass 2: sequence, then reciprocal best hit, for everything not placed
            for o in sorted(oseqs):
                if o not in opos or o in placed:
                    continue
                ch, sq = opos[o][0], oseqs[o]
                news = [n for n in new_by_seq.get((ch, sq), []) if n not in used_new]
                olds = [x for x in old_by_seq.get((ch, sq), []) if x not in placed]
                if news:
                    if len(olds) == len(news):
                        sg = sign.get(ch, 1)
                        olds = sorted(olds, key=lambda x: opos[x][1])
                        news = sorted(news, key=lambda x: sg * npos[x][1])
                        row(o, news[olds.index(o)], "identical")
                        if len(news) > 1:
                            c["identical_by_copy_order"] += 1
                    else:
                        c["identical_copies_unresolved"] += 1
                    continue
                n, why = rbh(o)
                if n is None:
                    c[why] += 1
                    continue
                if n in used_new:
                    c["best_match_already_placed"] += 1
                    continue
                if npos.get(n, ("!",))[0] != ch:
                    c["rbh_other_chromosome"] += 1
                    continue
                row(o, n, "protein")

            # GATE 1: exact coordinates on unchanged chromosomes are ground truth
            mine = {r[0]: r[3] for r in rows if r[1] == ver and r[2] == hap}
            bad = [o for o in oseqs if o in opos and opos[o][0] in same_len and tuple(opos[o]) in exact
                   and mine.get(o) != exact[tuple(opos[o])]]
            c["same_coordinates_checked"] = sum(1 for o in oseqs if o in opos and opos[o][0] in same_len
                                                and tuple(opos[o]) in exact)
            if bad:
                sys.exit(f"REFUSING: {ver} {hap}: {len(bad)} genes with v5.1 coordinates point elsewhere, e.g. {bad[:3]}")
            # GATE 2: identical tier is one-to-one
            claimed = defaultdict(list)
            for r in rows:
                if r[1] == ver and r[2] == hap and r[4] == "identical":
                    claimed[r[3]].append(r[0])
            dup = {k: v for k, v in claimed.items() if len(v) > 1}
            if dup:
                sys.exit(f"REFUSING: {ver} {hap}: {len(dup)} v5.1 genes claimed twice in the identical tier, "
                         f"e.g. {list(dup.items())[:3]}")
            c["v5_genes_reached"] = len({r[3] for r in rows if r[1] == ver and r[2] == hap})
            c["unmatched"] = c["old_genes"] - c["identical"] - c["protein"] - c["place"]
            counts[f"{ver}_{hap}"] = dict(c)
            print(ver, hap, dict(c), flush=True)
    rows.sort()
    with gzip.open(os.path.join(ATLAS, "sources", "old_ids.tsv.gz"), "wt") as fh:
        fh.write("old_id\tannotation\thaplotype\tv5_gene\ttier\tprotein_identity\told_covered\tnew_covered\n")
        for r in rows:
            fh.write("\t".join(r) + "\n")
    # P. trichocarpa: Phytozome's own synonym table, transcript rows collapsed to genes
    syn = defaultdict(set)
    for line in open(w(PTRI_SYN)):
        f = line.rstrip("\n").split("\t")
        gene = re.sub(r"\.\d+$", "", f[0])
        for s in f[1:]:
            if s and s != gene:
                syn[gene].add(s)
    with gzip.open(os.path.join(ATLAS, "sources", "ptri_synonyms.tsv.gz"), "wt") as fh:
        fh.write("potri_v4_1\tolder_name\n")
        for g in sorted(syn):
            for s in sorted(syn[g]):
                fh.write(f"{g}\t{s}\n")
    prov = {
        "what": "Earlier 717 gene IDs (preliminary annotations v3.1 and v4.1, JGI) matched to v5.1 genes; "
                "P. trichocarpa older gene names from Phytozome's synonym table.",
        "generated_by": "scripts/make_old_ids_source.py",
        "generated": time.strftime("%Y-%m-%d"),
        "inputs": {**{f"{v}_{h}": [os.path.join(p["dir"], p["pep"]), os.path.join(p["dir"], p["gff"])] for (v, h), p in OLD.items()},
                   **{f"v5.1_{h}": [p["pep"], p["gff"]] for h, p in V5.items()},
                   "ptri_synonyms": PTRI_SYN},
        "inputs_root": "the lab's shared reference folder",
        "tool": version,
        "method": {
            "identical": "same protein sequence, same chromosome; ties between copies broken by position "
                         "(same place on an unchanged chromosome, else copy order when old and new copy counts are equal)",
            "protein": "reciprocal best DIAMOND blastp hit (highest bit score each way, -k 5, ties not used), "
                       "same chromosome name, proteins differ",
            "place": "v4.1 only, chromosomes of identical length in assemblies v4.0 and v5.0; proteins differ and are "
                     "not each other's best match; same coordinates and strand, or exactly one v5.1 gene on the same "
                     "strand overlapping at least half of the longer of the two",
            "order_of_rules": "on unchanged chromosomes position is decided first and the tier records what the "
                              "proteins say; elsewhere sequence identity first, then reciprocal best hit",
        },
        "counts": counts,
        "ptri_genes_with_older_names": len(syn),
        "ptri_older_names": sum(map(len, syn.values())),
        "seconds": round(time.time() - t0),
    }
    with open(os.path.join(ATLAS, "sources", "old_ids.provenance.json"), "w") as fh:
        json.dump(prov, fh, indent=1)
    print(json.dumps(prov["counts"], indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
