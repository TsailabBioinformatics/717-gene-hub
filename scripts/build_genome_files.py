#!/usr/bin/env python3
"""The whole-genome downloads, as the genome-browser site serves them: size and SHA-256 per file.

Writes data/index/genome_files.json for the Downloads page. The files themselves live on the
genome-browser site (too large for this one), under download/:

    HAP1.genome.fa.gz  HAP1.genes.gff3.gz  HAP1.protein.fa.gz  HAP1.cds.fa.gz  HAP1.transcript.fa.gz
    (and the same five for HAP2), each with a .sha256 file beside it.

Nothing is typed by hand: the size is the served Content-Length of each file (HEAD request) and
the checksum is read from its .sha256 file. A file that is not posted yet is listed with null
size and checksum, which the page shows as "not posted yet" -- the list never invents a value.
Set GENOME_FILES_BASE to read another copy (a local checkout's docs/download/ folder or a URL).
"""
# Citation checked against Crossref (DOI 10.1111/tpj.16454) on 2026-12-10.
import json, os, re, sys, time, urllib.error, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roots  # noqa: E402

BASE = os.environ.get("GENOME_FILES_BASE", "https://chenhsieh.github.io/717-genome-browser/download/")
PUBLIC = "https://chenhsieh.github.io/717-genome-browser/download/"
KINDS = [("genome", "Genome sequence", "the assembled chromosomes and scaffolds, assembly v5.0"),
         ("genes", "Gene models (GFF3)", "every gene, transcript, exon and coding segment, annotation v5.1, all transcripts"),
         ("protein", "Proteins", "one protein per gene (the primary transcript), annotation v5.1"),
         ("cds", "Coding sequences", "one coding sequence per gene (the primary transcript), annotation v5.1"),
         ("transcript", "Transcripts", "one transcript per gene (the primary transcript), annotation v5.1")]
EXT = {"genome": "fa.gz", "genes": "gff3.gz", "protein": "fa.gz", "cds": "fa.gz", "transcript": "fa.gz"}
SHA = re.compile(r"\b([0-9a-f]{64})\b")


def probe(name):
    """(bytes, sha256) of one file, or (None, None) if either is not available."""
    if not re.match(r"^https?://", BASE):
        path = os.path.join(BASE, name)
        if not (os.path.isfile(path) and os.path.isfile(path + ".sha256")):
            return None, None
        m = SHA.search(open(path + ".sha256").read())
        return os.path.getsize(path), (m.group(1) if m else None)
    try:
        req = urllib.request.Request(BASE + name, method="HEAD", headers={"User-Agent": "gene-hub-build"})
        with urllib.request.urlopen(req, timeout=60) as r:
            size = int(r.headers.get("Content-Length") or 0) or None
        with urllib.request.urlopen(urllib.request.Request(BASE + name + ".sha256",
                                    headers={"User-Agent": "gene-hub-build"}), timeout=60) as r:
            m = SHA.search(r.read().decode())
        return size, (m.group(1) if m else None)
    except (urllib.error.URLError, ValueError):
        return None, None


def main():
    files = []
    for hap in ("HAP1", "HAP2"):
        for kind, label, what in KINDS:
            name = f"{hap}.{kind}.{EXT[kind]}"
            size, sha = probe(name)
            if (size is None) != (sha is None):
                size = sha = None          # half a record is not a record
            files.append({"hap": hap, "kind": kind, "label": label, "what": what, "name": name,
                          "href": PUBLIC + name, "sha256_href": PUBLIC + name + ".sha256",
                          "bytes": size, "sha256": sha})
    posted = sum(f["bytes"] is not None for f in files)
    out = {"checked": time.strftime("%Y-%m-%d"), "base": PUBLIC, "posted": posted, "files": files,
           "citation": "Zhou R, Jenkins JW, Zeng Y, Shu S, Jang H, Harding SA, Williams M, Plott C, Barry KW, "
                       "Koriabine M, Amirebrahimi M, Talag J, Rajasekar S, Grimwood J, Schmitz RJ, Dawe RK, Schmutz J, "
                       "Tsai CJ (2023). Haplotype-resolved genome assembly of Populus tremula \u00d7 P. alba reveals "
                       "aspen-specific megabase satellite DNA. The Plant Journal 116(4): 1003-1017.",
           "citation_doi": "10.1111/tpj.16454"}
    path = os.path.join(roots.path("atlas", "data"), "index", "genome_files.json")
    with open(path, "w") as fh:
        json.dump(out, fh, indent=1)
    print(f"genome files: {posted} of {len(files)} posted with size and checksum (read from {BASE})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
