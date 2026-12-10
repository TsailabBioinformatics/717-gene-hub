// Orthologs of 717 genes in the ten reference species of the GENESPACE panel, and the reverse
// lookup that lets search take a reference gene ID (Potri.010G150700, AT1G20440) to its 717
// orthologs. Shared here because the gene card (modules/orthologs.js) and search (data.js) both
// need it, and modules do not import each other.
//
// Data: data/ortho/ (scripts/build_orthologs.py). Two claims are kept apart throughout:
//   syntenic   a GENESPACE syntenic anchor: homologous AND in conserved gene order
//   gene tree  an OrthoFinder orthologue: the two genes split at the speciation node of their
//              gene tree. Stronger than orthogroup co-membership, which also takes in paralogs.
// Each stored id carries a one-character tag: '=' both, 's' syntenic only, 't' gene tree only;
// a list cut at the cap ends with the two full counts [n_syntenic, n_tree].

const BASE = 'data/ortho/';
const cache = new Map();
const json = (path) => {
  if (!cache.has(path)) {
    cache.set(path, fetch(BASE + path).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${path}`);
      return r.json();
    }).catch((e) => { cache.delete(path); throw e; }));
  }
  return cache.get(path);
};

export const loadOrthoMeta = () => json('meta.json');

/** Display names. The table order is the order meta.json lists the species in. */
export const SPECIES_NAME = {
  Ptrichocarpa: 'Populus trichocarpa', Pdeltoides: 'Populus deltoides', Pnigra: 'Populus nigra',
  Peuphratica: 'Populus euphratica', Spurpurea: 'Salix purpurea', Egrandis: 'Eucalyptus grandis',
  Vvinifera: 'Vitis vinifera', Athaliana: 'Arabidopsis thaliana', Osativa: 'Oryza sativa',
  Ppatens: 'Physcomitrium patens',
};

// Link-outs: TAIR's locus page (also used by the Function card), Phytozome's gene report with
// the genome of the release used in the panel, and NCBI Gene (RefSeq "LOC" ids are "LOC" + the
// NCBI Gene id). P. euphratica (Genome Warehouse ids) has no stable gene page to link to.
// Only species whose Phytozome link was opened and seen to resolve are listed in PHYTOZOME.
const PHYTOZOME = {
  Ptrichocarpa: 'Ptrichocarpa_v4_1', Spurpurea: 'Spurpurea_v5_1', Pdeltoides: 'PdeltoidesWV94_v2_1',
  Egrandis: 'Egrandis_v2_0', Vvinifera: 'Vvinifera_v2_1',
};
const NCBI_ORG = { Pnigra: 'Populus nigra', Osativa: 'Oryza sativa Japonica Group', Ppatens: 'Physcomitrium patens' };
export function refLink(species, id) {
  if (species === 'Athaliana') return `https://www.arabidopsis.org/locus?name=${encodeURIComponent(id)}`;
  if (PHYTOZOME[species]) return `https://phytozome-next.jgi.doe.gov/report/gene/${PHYTOZOME[species]}/${encodeURIComponent(id)}`;
  if (NCBI_ORG[species]) {
    const m = /^LOC(\d+)$/.exec(id);
    if (m) return `https://www.ncbi.nlm.nih.gov/gene/${m[1]}`;
    return `https://www.ncbi.nlm.nih.gov/gene/?term=${encodeURIComponent(`${id}[sym] AND "${NCBI_ORG[species]}"[orgn]`)}`;
  }
  return null;
}
export const refSite = (species) => (species === 'Athaliana' ? 'TAIR'
  : PHYTOZOME[species] ? 'Phytozome' : NCBI_ORG[species] ? 'NCBI Gene' : null);

/** One gene's orthologs: [{ species, name, release, synteny (was synteny run for it),
 *  syn: [ids], tree: [ids], nSyn, nTree }] in panel order, one entry per species. */
export async function loadOrthologs(geneId) {
  const meta = await loadOrthoMeta();
  const key = geneId.split('G')[0];
  const shard = meta.shards.includes(key) ? await json(`${key}.json`) : {};
  const rec = shard[geneId] || {};
  return meta.species.map((sp) => {
    const raw = rec[sp.key] || [];
    const ids = raw.filter((x) => typeof x === 'string');
    const nums = raw.filter((x) => typeof x === 'number');
    const syn = ids.filter((x) => x[0] === '=' || x[0] === 's').map((x) => x.slice(1));
    const tree = ids.filter((x) => x[0] === '=' || x[0] === 't').map((x) => x.slice(1));
    return { species: sp.id, name: SPECIES_NAME[sp.id] || sp.label, release: sp.label, synteny: sp.synteny,
      syn, tree, nSyn: nums.length ? nums[0] : syn.length, nTree: nums.length ? nums[1] : tree.length };
  });
}

/** FNV-1a 32-bit over the upper-cased id; must equal fnv1a() in scripts/build_orthologs.py. */
function bucketOf(id, n) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(id.toUpperCase())) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h % n;
}

// Reference gene IDs as the panel spells them. Anything else never triggers a lookup, so an
// ordinary word search costs no extra request.
const REF_ID = /^(potri\.|podel\.|sapur\.|eucgr\.|vit_|at[1-5cm]g\d|loc\d|gwhg)/i;
export const looksLikeReferenceId = (q) => REF_ID.test(String(q || '').trim());

/** A reference-species gene ID -> { id (as stored), bySpecies: [{ species, genes }], genes: [all
 *  717 ids] } or null. Accepts the suffixes readers paste (AT1G20440.1, Potri.010G150700.v4.1). */
export async function lookupReference(query) {
  const raw = String(query || '').trim();
  if (!looksLikeReferenceId(raw) || /\s/.test(raw)) return null;
  const meta = await loadOrthoMeta();
  const noVer = raw.replace(/\.v\d+(\.\d+)?$/i, '');
  const tries = [...new Set([raw, noVer, raw.replace(/\.\d+$/, ''), noVer.replace(/\.\d+$/, '')])];
  for (const t of tries) {
    const bucket = await json(`rev/${bucketOf(t, meta.nbucket)}.json`);
    const up = t.toUpperCase();
    const hit = Object.keys(bucket).find((k) => k.toUpperCase() === up);
    if (!hit) continue;
    const bySpecies = bucket[hit].map(([key, ...genes]) => {
      const sp = meta.species.find((x) => x.key === key);
      return { species: sp ? sp.id : key, genes };
    });
    return { id: hit, bySpecies, genes: [...new Set(bySpecies.flatMap((x) => x.genes))].sort() };
  }
  return null;
}
