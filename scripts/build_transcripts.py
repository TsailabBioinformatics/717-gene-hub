#!/usr/bin/env python3
"""Every transcript of every gene: exon structure, coding part and lengths.

The hub's other layers describe one transcript per gene (the release's primary transcript).
The v5.1 annotation has 65,042 HAP1 and 65,212 HAP2 transcripts. This stage reads them all
from the release's gene_exons.gff3 and writes, per haplotype, data/tx/tx_<hap>.gzb: one gzip
member per gene, concatenated, each a JSON list with one entry per transcript, primary first:

    {"n": 2,                     transcript number (PtXaTreH.01G000200.2 -> 2)
     "p": 1,                     present only on the primary transcript
     "x": [[off, len], ...],     exons, offsets from the gene's first base, genomic order
     "c": [a, b] | absent,       coding part, first and last coding base as offsets (inclusive)
     "ph": 1|2 | absent,         phase of the 5'-most coding segment when it is not 0
     "lp", "lc", "lt"}           protein, CDS and transcript lengths, from the release's FASTA

and stamps each gene record with `tx = [offset, length, number of transcripts]`, so a gene page
fetches only its own structures with one HTTP range request (the scheme of data/seq).

No sequence is added. Every transcript's sequences can be rebuilt from the genomic span already
in data/seq plus these coordinates, and that is what the gene page does. So the gate is that
rebuild, done here exactly as the page does it, against the release's own FASTA:

  - every gene's transcripts in the GFF are exactly its records in transcript.fa, cds.fa and
    protein.fa (the all-transcript files), and its primary is the one in the primary files;
  - every exon lies inside the gene span, exons do not overlap, all on the gene's strand;
  - every coding segment lies inside an exon, and the coding segments are exactly the exons
    clipped to [first coding base, last coding base] (so storing two numbers loses nothing);
  - the gene span is exactly the union of its transcripts (the page relies on it);
  - the transcript spliced out of the genomic span equals transcript.fa, the CDS equals cds.fa,
    and the CDS translated (from its phase) equals protein.fa without the terminal stop.

Positive controls: shifting one exon by one base must fail the transcript gate, and a strand
flip must fail it too.

Depends on build_sequences.py (it reads data/seq for the genomic spans).
"""
import gzip
import hashlib
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roots  # noqa: E402

DATA = roots.path("atlas", "data")
ANN = "717Official/annotation"
REL = {"hap1": "PtremulaxPopulusalbaHAP1_717_v5.1", "hap2": "PtremulaxPopulusalbaHAP2_716_v5.1"}
B, A = "TCAG", "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG"
CODON = {a + b + c: A[16 * i + 4 * j + k] for i, a in enumerate(B) for j, b in enumerate(B) for k, c in enumerate(B)}
COMP = str.maketrans("ACGTNacgtn", "TGCANtgcan")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 22), b""):
            h.update(b)
    return h.hexdigest()


def read_fasta(path):
    """{first header token: sequence}."""
    out, key, buf = {}, None, []
    with open(path) as fh:
        for line in fh:
            if line.startswith(">"):
                if key is not None:
                    out[key] = "".join(buf)
                key, buf = line[1:].split()[0], []
            else:
                buf.append(line.strip())
    if key is not None:
        out[key] = "".join(buf)
    return out


def read_gff(path):
    """{gene: {"chr","start","end","strand","tx": {name: {"exon": [...], "cds": [...]}}}}."""
    genes, tx2gene = {}, {}
    with open(path) as fh:
        for line in fh:
            if line.startswith("#"):
                continue
            f = line.rstrip("\n").split("\t")
            if len(f) < 9:
                continue
            a = dict(x.split("=", 1) for x in f[8].split(";") if "=" in x)
            kind, s, e, st = f[2], int(f[3]), int(f[4]), f[6]
            if kind == "gene":
                genes[a["Name"]] = {"chr": f[0], "start": s, "end": e, "strand": st, "tx": {}}
            elif kind == "mRNA":
                g = a["Parent"].removesuffix(".v5.1")
                tx2gene[a["ID"]] = (g, a["Name"])
                genes[g]["tx"][a["Name"]] = {"chr": f[0], "strand": st, "exon": [], "cds": []}
            elif kind in ("exon", "CDS"):
                g, name = tx2gene[a["Parent"]]
                genes[g]["tx"][name]["exon" if kind == "exon" else "cds"].append((s, e, st, f[0], f[7]))
    return genes


def splice(g, left, parts, strand):
    """Sequence of `parts` [(off, len), ...] out of span `g` whose genomic-left base is at
    offset `left` from the gene's first base, 5' to 3'. MIRRORED in js/core/transcripts.js."""
    if strand == "-":
        fwd = g.translate(COMP)[::-1]
    else:
        fwd = g
    s = "".join(fwd[left + o:left + o + n] for o, n in sorted(parts))
    return s.translate(COMP)[::-1] if strand == "-" else s


def translate(c, phase=0):
    c = c[phase:]
    return "".join(CODON.get(c[i:i + 3].upper(), "X") for i in range(0, len(c) - 2, 3))


def coding_parts(exons, c):
    """Exons clipped to the coding interval [a, b] (offsets, inclusive), as (off, len)."""
    a, b = c
    out = []
    for o, n in exons:
        lo, hi = max(o, a), min(o + n - 1, b)
        if lo <= hi:
            out.append((lo, hi - lo + 1))
    return out


def rebuild(g, left, t, strand):
    """(transcript, cds, protein) for one stored transcript record."""
    tr = splice(g, left, t["x"], strand)
    if "c" not in t:
        return tr, "", ""
    cds = splice(g, left, coding_parts(t["x"], t["c"]), strand)
    return tr, cds, translate(cds, t.get("ph", 0)).rstrip("*")


def main():
    sources, manifest_tx, stamp = {}, {"haplotypes": {}}, {}
    for hap, code in REL.items():
        gff_path = roots.path("work", f"{ANN}/{code}.gene_exons.gff3")
        fa = {k: roots.path("work", f"{ANN}/{code}.{k}.fa") for k in ("transcript", "cds", "protein")}
        prim_path = roots.path("work", f"{ANN}/{code}.transcript_primaryTranscriptOnly.fa")
        gff = read_gff(gff_path)
        tfa, cfa = read_fasta(fa["transcript"]), read_fasta(fa["cds"])
        pfa = {k.removesuffix(".p"): v.rstrip("*") for k, v in read_fasta(fa["protein"]).items()}
        primary = {}
        for name in read_fasta(prim_path):
            primary[name.rsplit(".", 1)[0]] = name

        recs = {}
        for dp, _, fs in os.walk(os.path.join(DATA, "genes", hap)):
            for fn in fs:
                if fn.endswith(".json"):
                    for gid, r in json.load(open(os.path.join(dp, fn))).items():
                        recs[gid] = r
        if set(recs) != set(gff):
            sys.exit(f"REFUSING {hap}: hub genes and GFF genes differ "
                     f"({len(set(recs) - set(gff))} hub-only, {len(set(gff) - set(recs))} GFF-only)")
        all_tx = {n for g in gff.values() for n in g["tx"]}
        for k, d in (("transcript", tfa), ("cds", cfa), ("protein", pfa)):
            if set(d) != all_tx:
                sys.exit(f"REFUSING {hap}: {k} FASTA and the GFF name different transcripts "
                         f"({len(set(d) - all_tx)} FASTA-only, {len(all_tx - set(d))} GFF-only)")

        seqblob = open(os.path.join(DATA, "seq", f"seq_{hap}.gzb"), "rb").read()
        blob, index, problems, n_tx = io.BytesIO(), {}, [], 0
        built = {}
        for gid in sorted(recs):
            r, G = recs[gid], gff[gid]
            gstart, gend, strand = G["start"], G["end"], G["strand"]
            if (r["chr"], r["end"], r["strand"]) != (G["chr"], gend, strand):
                problems.append(f"{gid}: hub record and GFF gene disagree on position")
                continue
            g = json.loads(gzip.decompress(seqblob[r["sq"][0]:sum(r["sq"])]))["g"]
            # g runs from 1-based position (gend - len(g) + 1) to gend on the assembly, on the
            # gene's strand; `left` is where the gene's first base sits inside it.
            left = gstart - (gend - len(g) + 1)
            if left < 0:
                problems.append(f"{gid}: genomic span is shorter than the gene")
                continue
            if gid not in primary or primary[gid] not in G["tx"]:
                problems.append(f"{gid}: no primary transcript among its transcripts")
                continue
            out = []
            for name, T in G["tx"].items():
                bad = []
                if T["chr"] != G["chr"] or T["strand"] != strand:
                    bad.append("transcript off the gene's chromosome or strand")
                ex = sorted((s, e) for s, e, st, c, _ in T["exon"])
                if any(st != strand or c != G["chr"] for _, _, st, c, _ in T["exon"] + T["cds"]):
                    bad.append("a feature off the gene's strand")
                if not ex or ex[0][0] < gstart or ex[-1][1] > gend:
                    bad.append("an exon outside the gene span")
                if any(ex[i + 1][0] <= ex[i][1] for i in range(len(ex) - 1)):
                    bad.append("overlapping exons")
                t = {"n": int(name.rsplit(".", 1)[1]), "x": [[s - gstart, e - s + 1] for s, e in ex]}
                if name == primary[gid]:
                    t["p"] = 1
                cds = sorted((s, e) for s, e, *_ in T["cds"])
                if cds:
                    t["c"] = [cds[0][0] - gstart, cds[-1][1] - gstart]
                    if coding_parts(t["x"], t["c"]) != [(s - gstart, e - s + 1) for s, e in cds]:
                        bad.append("coding segments are not the exons clipped to the coding interval")
                    five = cds[-1] if strand == "-" else cds[0]
                    ph = [p for s, e, st, c, p in T["cds"] if (s, e) == five][0]
                    if ph not in (".", "0"):
                        t["ph"] = int(ph)
                t["lp"], t["lc"], t["lt"] = len(pfa[name]), len(cfa[name]), len(tfa[name])
                if not bad:
                    tr, c, p = rebuild(g, left, t, strand)
                    if tr != tfa[name].upper():
                        bad.append("transcript not rebuilt exactly")
                    if c != cfa[name].upper():
                        bad.append("CDS not rebuilt exactly")
                    if p != pfa[name]:
                        bad.append("protein not rebuilt exactly")
                if bad:
                    problems.append(f"{name}: {', '.join(bad)}")
                out.append(t)
            # The page finds the gene's first base as end - (furthest exon end) + 1, so the
            # gene span must be exactly the union of its transcripts.
            if out and (min(t["x"][0][0] for t in out) != 0
                        or max(t["x"][-1][0] + t["x"][-1][1] for t in out) != gend - gstart + 1):
                problems.append(f"{gid}: gene span is not the union of its transcripts")
            out.sort(key=lambda t: (0 if t.get("p") else 1, t["n"]))
            n_tx += len(out)
            built[gid] = (g, left, strand, out)
            raw = json.dumps(out, separators=(",", ":")).encode()
            member = io.BytesIO()
            with gzip.GzipFile(fileobj=member, mode="wb", mtime=0, compresslevel=9) as z:
                z.write(raw)
            m = member.getvalue()
            index[gid] = [blob.tell(), len(m), len(out)]
            blob.write(m)
        if problems:
            sys.exit(f"REFUSING {hap}: {len(problems)} problems, e.g. {problems[:5]}")
        if n_tx != len(all_tx):
            sys.exit(f"REFUSING {hap}: wrote {n_tx} transcripts, the release has {len(all_tx)}")

        # positive controls on the first multi-exon transcript
        gid = next(k for k in sorted(built) if len(built[k][3][0]["x"]) > 1)
        g, left, strand, out = built[gid]
        t0 = out[0]
        name = f"{gid}.{t0['n']}"
        shifted = dict(t0, x=[[t0["x"][0][0] + 1, t0["x"][0][1]]] + t0["x"][1:])
        flip = "+" if strand == "-" else "-"
        if rebuild(g, left, shifted, strand)[0] == tfa[name].upper() or rebuild(g, left, t0, flip)[0] == tfa[name].upper():
            sys.exit("REFUSING: a planted change was not caught by the transcript gate")

        os.makedirs(os.path.join(DATA, "tx"), exist_ok=True)
        with open(os.path.join(DATA, "tx", f"tx_{hap}.gzb"), "wb") as fh:
            fh.write(blob.getvalue())
        stamp[hap] = index
        for k, p in list(fa.items()) + [("gff", gff_path), ("primary", prim_path)]:
            sources[f"{hap}_{k}"] = {"file": os.path.basename(p), "sha256": sha256(p)}
        multi = sum(1 for v in index.values() if v[2] > 1)
        manifest_tx["haplotypes"][hap] = {"genes": len(index), "transcripts": n_tx,
                                          "genes_with_alternatives": multi, "bytes": blob.tell()}
        print(f"{hap}: {len(index)} genes, {n_tx} transcripts ({multi} genes with more than one), "
              f"{blob.tell() / 1e6:.2f} MB; every transcript, CDS and protein rebuilt exactly; planted changes caught")

    for hap, index in stamp.items():
        for dp, _, fs in os.walk(os.path.join(DATA, "genes", hap)):
            for fn in fs:
                if not fn.endswith(".json"):
                    continue
                p = os.path.join(dp, fn)
                shard = json.load(open(p))
                for gid, rec in shard.items():
                    rec["tx"] = index[gid]
                with open(p, "w") as fh:
                    json.dump(shard, fh, separators=(",", ":"), sort_keys=True)
    man_path = os.path.join(DATA, "meta", "manifest.json")
    man = json.load(open(man_path))
    manifest_tx.update({
        "what": "every transcript of every gene (exons, coding part, lengths) from the Phytozome v5.1 "
                "annotation; sequences are rebuilt on the page from the genomic span in data/seq",
        "fields": {"n": "transcript number", "p": "1 on the primary transcript",
                   "x": "exons as [offset from gene start, length], genomic order",
                   "c": "first and last coding base, offsets from gene start", "ph": "5' coding phase when not 0",
                   "lp": "protein length (aa, no stop)", "lc": "CDS length (nt)", "lt": "transcript length (nt)"},
        "sources": sources})
    man["transcripts"] = manifest_tx
    with open(man_path, "w") as fh:
        json.dump(man, fh, indent=1, sort_keys=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
