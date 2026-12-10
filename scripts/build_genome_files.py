#!/usr/bin/env python3
"""The whole-genome downloads, as the genome-browser site serves them: size and SHA-256 per file.

Writes data/index/genome_files.json for the Downloads page. The files are the ones the genome
browser itself reads (too large for this site), so nothing is copied twice:

    data/genome/parts.json                         which sequences sit in which genome file
    data/genome/HAP{1,2}.part{1,2}.fa.gz           the assembly, bgzip, two files per haplotype
                                                   (the host refuses files over 100 MB)
    data/tracks/HAP{1,2}.genes.gff3.gz             gene models, every transcript (annotation v5.1)
    data/tracks/HAP{1,2}.repeats.gff3.gz           repeat annotation

The genome files are taken from parts.json, never from a typed list. Size and SHA-256 are computed
from the bytes themselves (a full read of each file, about 300 MB in all). A file that cannot be
read is listed with null size and checksum, shown as "not posted yet"; the list never invents a
value.

    python3 scripts/build_genome_files.py
        reads the live genome-browser site
    GENOME_FILES_BASE=<a checkout of the genome-browser site>/docs python3 scripts/build_genome_files.py
        reads a local copy of the same files (identical bytes once that copy is published)
The links written are always the public addresses.
"""
# Citation checked against Crossref (DOI 10.1111/tpj.16454) on 2026-12-10.
import hashlib, json, os, re, sys, time, urllib.error, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roots  # noqa: E402

PUBLIC = "https://chenhsieh.github.io/717-genome-browser/"
BASE = os.environ.get("GENOME_FILES_BASE", PUBLIC)
TRACKS = [("genes", "Gene models (GFF3)",
           "every gene, transcript, exon and coding segment of annotation v5.1, all transcripts of each gene"),
          ("repeats", "Repeats (GFF3)", "the repeat annotation of assembly v5.0")]
UA = {"User-Agent": "gene-hub-build"}


def is_url(s):
    return bool(re.match(r"^https?://", s))


def opener(rel):
    if is_url(BASE):
        return urllib.request.urlopen(urllib.request.Request(BASE.rstrip("/") + "/" + rel, headers=UA), timeout=120)
    return open(os.path.join(BASE, rel), "rb")


def probe(rel):
    """(bytes, sha256) of one file, or (None, None) if it cannot be read."""
    try:
        h, n = hashlib.sha256(), 0
        with opener(rel) as fh:
            while True:
                chunk = fh.read(1 << 20)
                if not chunk:
                    break
                h.update(chunk)
                n += len(chunk)
        return (n, h.hexdigest()) if n else (None, None)
    except (urllib.error.URLError, OSError, ValueError):
        return None, None


def main():
    try:
        with opener("data/genome/parts.json") as fh:
            parts = json.load(fh)
    except (urllib.error.URLError, OSError, ValueError):
        parts = None
    files = []
    for hap in ("HAP1", "HAP2"):
        for i, part in enumerate((parts or {}).get(hap, []), 1):
            names = [r[0] for r in part["refs"]]
            rel = f"data/genome/{part['file']}"
            size, sha = probe(rel)
            files.append({"hap": hap, "kind": "genome", "label": "Genome sequence (FASTA)",
                          "what": "assembly v5.0, bgzip-compressed; each haplotype comes as two files, "
                                  "which together hold every chromosome and scaffold",
                          "part": i, "first": names[0], "last": names[-1], "n_sequences": len(names),
                          "bases": sum(r[1] for r in part["refs"]),
                          "name": part["file"], "href": PUBLIC + rel, "bytes": size, "sha256": sha})
        for kind, label, what in TRACKS:
            rel = f"data/tracks/{hap}.{kind}.gff3.gz"
            size, sha = probe(rel)
            files.append({"hap": hap, "kind": kind, "label": label, "what": what,
                          "name": f"{hap}.{kind}.gff3.gz", "href": PUBLIC + rel, "bytes": size, "sha256": sha})
    posted = sum(f["bytes"] is not None for f in files)
    out = {"checked": time.strftime("%Y-%m-%d"), "base": PUBLIC, "parts_found": parts is not None,
           "posted": posted, "files": files,
           "citation": "Zhou R, Jenkins JW, Zeng Y, Shu S, Jang H, Harding SA, Williams M, Plott C, Barry KW, "
                       "Koriabine M, Amirebrahimi M, Talag J, Rajasekar S, Grimwood J, Schmitz RJ, Dawe RK, Schmutz J, "
                       "Tsai CJ (2023). Haplotype-resolved genome assembly of Populus tremula × P. alba reveals "
                       "aspen-specific megabase satellite DNA. The Plant Journal 116(4): 1003-1017.",
           "citation_doi": "10.1111/tpj.16454"}
    path = os.path.join(roots.path("atlas", "data"), "index", "genome_files.json")
    with open(path, "w") as fh:
        json.dump(out, fh, indent=1)
    src = "the live genome browser site" if is_url(BASE) else "a local copy of the genome browser site"
    print(f"genome files: {posted} of {len(files)} read with size and checksum (from {src}); "
          f"genome file list {'found' if parts else 'NOT found'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
