# Enhancements

Planned or wished-for improvements to 717 Gene Hub. Suggestions are welcome: open
an issue, or tell the Tsai lab.

## Pages and figures
- [ ] A short "how to read this page" note on each page type (gene, array, allele pair, map, karyotype).
- [ ] Units and sample size (n) beside every percentage and on every plot axis, checked page by page.
- [ ] Phone layout pass on the wider tables (Browse, array members, allele pair comparison).
- [ ] Downloadable full-atom 3D models next to the C-alpha trace on the protein card.

## Data layers
- [ ] Presence of each gene across more Populus genomes (a pangenome view), once the searches are combined into one call per gene.
- [ ] Population-level constraint on each gene, once the variant calls are ready.
- [ ] Gene-model support from the larger RNA-seq panel, once it is reviewed.
- [ ] Extra evidence for the youngest genes (phylostratum 19), such as protein-coding potential scores.

## Housekeeping
- [ ] **Licence for the hub's own data: PLACEHOLDER, not decided.** The Downloads and Data access pages state no licence on purpose. The lab chooses one (the README says CC BY 4.0 is intended at publication); then add it to README, the Downloads page and the Data access page.
- [ ] Tag each release in the repository (for example `v0.22.1`) so a script can pin a data version by name rather than by commit.
- [ ] Once the genome browser site is live, rerun `scripts/build_genome_files.py` against it (no `GENOME_FILES_BASE`) and confirm the checksums are unchanged.
- [ ] When the 717 Gene Hub paper is on bioRxiv, replace the "Hsieh et al., unpublished" citation (About page, README, CITATION.cff) with the preprint and its DOI.
- [ ] Tidy the formatting of two study citations on the study pages.
- [ ] Keep the public copy of 717 Gene Hub in step with each release.
