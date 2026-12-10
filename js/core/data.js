// Data access. The gene ID encodes its own shard, so there is no index file to load.
//
// MIRRORS scripts/build_data.py:shard_of() EXACTLY. If you change one, change the other --
// the build asserts the Python side against the real annotation, so this side is the one
// that can drift silently.
import { lookupReference, SPECIES_NAME } from './orthologs.js';

const CHR_RE = /^PtXa(TreH|AlbH)\.(\d\d)G(\d+)$/;
const SCAF_RE = /^PtXa(TreH|AlbH)\.T\d+$/;

// Genes are numbered in steps of 100 within a chromosome, so this yields <=250 genes per
// shard (~40 KB gzipped). Whole-chromosome shards reached 3.9 MB raw for a page that renders
// one gene. MIRRORS scripts/build_data.py:BUCKET_SPAN -- change both or neither.
const BUCKET_SPAN = 25000;

export function shardOf(geneId) {
  let m = CHR_RE.exec(geneId);
  if (m) {
    return {
      hap: m[1] === 'TreH' ? 'hap1' : 'hap2',
      key: `Chr${m[2]}/${Math.floor(parseInt(m[3], 10) / BUCKET_SPAN)}`,
    };
  }
  m = SCAF_RE.exec(geneId);
  if (m) return { hap: m[1] === 'TreH' ? 'hap1' : 'hap2', key: 'scaffolds' };
  return null;
}

export const hapLabel = (h) => (h === 'hap1' ? 'HAP1 (TreH)' : 'HAP2 (AlbH)');

// 3D models (TODO 34): a Calpha trace per modelled gene, ten times finer than the gene shards
// (~15 models, ~25 KB per fetch). MIRRORS scripts/patch_structure.py:struct_key and
// validate_data.py:struct_key -- change all three or none. The file format is documented in
// patch_structure.py; this is its only reader.
const STRUCT_SPAN = 2500;
const SCAF_NUM_RE = /^PtXa(TreH|AlbH)\.T(\d+)$/;

export function structKey(geneId) {
  let m = CHR_RE.exec(geneId);
  if (m) return `${m[1] === 'TreH' ? 'hap1' : 'hap2'}/Chr${m[2]}/${Math.floor(parseInt(m[3], 10) / STRUCT_SPAN)}`;
  m = SCAF_NUM_RE.exec(geneId);
  if (m) return `${m[1] === 'TreH' ? 'hap1' : 'hap2'}/scaffolds/${Math.floor(parseInt(m[2], 10) / STRUCT_SPAN)}`;
  return null;
}

const structCache = new Map();
function fetchStructBucket(key) {
  const path = `data/struct/${key}.bin.gz`;
  const cacheKey = dataCacheKey(path);
  if (!structCache.has(cacheKey)) {
    const p = fetch(dataURL(path))
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${path}`);
        return r.arrayBuffer();
      })
      .then((buf) => {
        // Inflate only if the bytes are still gzip: a server that sets Content-Encoding on
        // .gz would already have had the browser inflate them.
        const b = new Uint8Array(buf, 0, 2);
        if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
        return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      })
      .catch((e) => { structCache.delete(cacheKey); throw e; });
    structCache.set(cacheKey, p);
  }
  return structCache.get(cacheKey);
}

/** One gene's model: {n, ca: Float32Array(3n) in Angstrom, pl: Float32Array(n), seq, ss}.
 *  Null when the gene has no ESMFold model. */
export async function loadStructure(geneId) {
  await loadManifest();
  const key = structKey(geneId);
  if (!key) return null;
  const buf = await fetchStructBucket(key);
  const dv = new DataView(buf);
  const h = dv.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, h)));
  const ent = head.genes[geneId];
  if (!ent) return null;
  const [off, n] = ent;
  const p = 4 + h + off;
  const ca = new Float32Array(3 * n);
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < n; i++) {          // residue 0 is absolute, the rest are deltas
    x += dv.getInt16(p + 6 * i, true);
    y += dv.getInt16(p + 6 * i + 2, true);
    z += dv.getInt16(p + 6 * i + 4, true);
    ca[3 * i] = x * head.unit; ca[3 * i + 1] = y * head.unit; ca[3 * i + 2] = z * head.unit;
  }
  const pl = new Float32Array(n);
  for (let i = 0; i < n; i++) pl[i] = dv.getUint16(p + 6 * n + 2 * i, true) / 100;
  const ascii = new TextDecoder('ascii');
  return {
    n, ca, pl,
    seq: ascii.decode(new Uint8Array(buf, p + 8 * n, n)),
    ss: ascii.decode(new Uint8Array(buf, p + 9 * n, n)),
  };
}

const cache = new Map();
const inflight = new Map();

// GitHub Pages serves every file with `cache-control: max-age=600` and no way to change it.
// That is fine for one file at a time and dangerous across a release: for ten minutes after a
// deploy a returning reader can hold a STALE facets.json while fetching FRESH JavaScript, and
// the two disagree silently -- a filter reads a column that moved, or one that does not exist
// yet, and returns a confidently wrong count rather than an error. That is not hypothetical:
// it is how a reader on data 0.11.2 saw 191 from a link that serves 229.
//
// The manifest is fetched with `no-store` once per page load, and every other data URL carries
// the version it reports. A new release changes those URLs, so a stale copy can never be served
// alongside a fresh manifest.
let DATA_VERSION = null;
export const dataVersion = () => DATA_VERSION;

const MANIFEST = 'data/meta/manifest.json';
let SAMPLE_COUNT = null;
let manifestPromise = null;

function dataCacheKey(path) {
  return DATA_VERSION && path.startsWith('data/') ? `${DATA_VERSION}:${path}` : path;
}

function dataURL(path) {
  if (!DATA_VERSION || !path.startsWith('data/')) return path;
  return path + (path.includes('?') ? '&' : '?') + `v=${encodeURIComponent(DATA_VERSION)}`;
}

async function fetchJSON(path, init) {
  if (path === MANIFEST) return loadManifest();
  let key = dataCacheKey(path);
  if (cache.has(key)) return cache.get(key);
  if (inflight.has(key)) return inflight.get(key);
  // Any data fetch that races the manifest would otherwise go out unstamped and could be
  // served from a stale cache. Wait for the version first -- every caller is already async,
  // and the manifest is one fetch that everything else needs anyway.
  if (path !== MANIFEST && path.startsWith('data/') && DATA_VERSION === null) {
    await loadManifest();
    key = dataCacheKey(path);
    if (cache.has(key)) return cache.get(key);
    if (inflight.has(key)) return inflight.get(key);
  }
  const p = fetch(dataURL(path), init)
    .then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${path}`);
      return r.json();
    })
    .then((j) => {
      cache.set(key, j);
      inflight.delete(key);
      return j;
    })
    .catch((e) => {
      inflight.delete(key);
      throw e;
    });
  inflight.set(key, p);
  return p;
}

export const loadShard = (hap, key) => fetchJSON(`data/genes/${hap}/${key}.json`);
export const loadManifest = async () => {
  // The manifest decides which version every other URL asks for. Fetch it fresh once per page
  // load, then share that request among concurrent callers; caching it through fetchJSON would
  // silently defeat `no-store` on later callers.
  if (!manifestPromise) {
    manifestPromise = fetch(MANIFEST, { cache: 'no-store' })
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${MANIFEST}`);
        return r.json();
      })
      .then((man) => {
        if (man && man.data_version) DATA_VERSION = man.data_version;
        SAMPLE_COUNT = man && man.expression && man.expression.n_samples || null;
        return man;
      })
      .catch((error) => {
        manifestPromise = null;
        throw error;
      });
  }
  return manifestPromise;
};

/** One gene, one fetch. Returns null for an ID that does not exist.
 *  Checks the manifest's shard list first so a malformed ID (Chr99) resolves to "not found"
 *  without firing a request that 404s -- the manifest is already cached by the shell. */
export async function getGene(geneId) {
  const s = shardOf(geneId);
  if (!s) return null;
  const man = await loadManifest();
  if (!(`${s.hap}/${s.key}` in man.shards)) return null;
  const shard = await loadShard(s.hap, s.key);
  const g = shard[geneId];
  return g ? { ...g, hap: s.hap } : null;
}

/** The syntelog partner ID in the other haplotype is NOT derivable from the ID -- gene
 *  numbering is independent per haplotype. Callers must use orthogroup/synteny data. */
export async function loadAllShards(onProgress) {
  const man = await loadManifest();
  const keys = Object.keys(man.shards);
  const out = [];
  let done = 0;
  for (const k of keys) {
    const [hap, ...parts] = k.split('/');
    const key = parts.join('/');
    const shard = await loadShard(hap, key);
    for (const id in shard) out.push({ ...shard[id], hap });
    if (onProgress) onProgress(++done, keys.length);
  }
  return out;
}

/* ---------- expression ---------- */
// Tissue groups the site merges wherever it groups samples by tissue (lab rules, 2026-11):
// gall is counted as root, and young and old leaf are counted as leaf (the leaf samples are a
// mixture of ages that cannot be told apart reliably). The original label stays in
// `tissue_original`, which study pages use so each study's own comparisons stay as designed.
// Done once, in place, so every view agrees. Per-gene tissue means and tau are NOT recomputed
// here: they come precomputed from the 222-sample reference panel, with leaf ages separate.
export const TISSUE_MERGE = { gall: 'root', leaf_young: 'leaf', leaf_old: 'leaf' };
export const loadExprSamples = () => fetchJSON('data/expr/samples.json').then((rows) => {
  for (const s of rows) {
    const orig = TISSUE_MERGE[s.tissue_analysis] ? s.tissue_analysis : TISSUE_MERGE[s.tissue] ? s.tissue : null;
    if (!orig) continue;
    s.tissue_original = orig;
    for (const f of ['tissue', 'tissue_analysis', 'tissue_full']) if (TISSUE_MERGE[s[f]]) s[f] = TISSUE_MERGE[s[f]];
  }
  return rows;
});
export const loadExprStudies = () => fetchJSON('data/expr/studies.json').then((st) => {
  for (const s of Object.values(st)) {
    if (Array.isArray(s.tissues) && s.tissues.some((t) => TISSUE_MERGE[t])) {
      s.tissues_original = s.tissues;
      s.tissues = [...new Set(s.tissues.map((t) => TISSUE_MERGE[t] || t))];
    }
  }
  return st;
});
/** One gene's own bytes out of a concatenated blob of per-gene gzip members.
 *
 *  GitHub Pages answers a Range request with a real 206 and serves the range
 *  identity-encoded even when the client offers gzip, so the offsets on the shard record are
 *  stable. The member inflates to exactly the JSON array the old bucket held - this is a
 *  container change, not a quantisation, so nothing downstream needs to know.
 *
 *  ~1.1 KB per gene instead of the 786 KB bucket that carried 250 genes to draw one card. */
async function fetchRangeJSON(path, off, len, validate = isSampleVector) {
  if (DATA_VERSION === null) await loadManifest();
  const key = `${dataCacheKey(path)}#${off}+${len}`;
  if (cache.has(key)) return cache.get(key);
  const end = off + len - 1;
  const r = await fetch(dataURL(path), { headers: { Range: `bytes=${off}-${end}` } });
  // A 206 is REQUIRED, not merely preferred. A server that ignores Range answers 200 with the
  // whole blob, whose first bytes are the FIRST gene's gzip member -- which inflates cleanly
  // and returns another gene's expression profile. Wrong data that renders perfectly is worse
  // than an error, so anything other than a partial response is refused here and the caller
  // falls back to the bucket path.
  if (r.status !== 206) throw new Error(`${r.status} for a Range request on ${path}: the host `
    + 'did not honour Range, so these bytes are not this gene');
  const range = r.headers.get('Content-Range');
  const expectedRange = `bytes ${off}-${end}/`;
  if (!range || !range.startsWith(expectedRange)) {
    throw new Error(`range gave ${range || 'no Content-Range'}, expected ${expectedRange}…`);
  }
  const buf = await r.arrayBuffer();
  if (buf.byteLength !== len) throw new Error(`range gave ${buf.byteLength} B, expected ${len}`);
  const head = new Uint8Array(buf, 0, 2);
  // A host that ignored Range would hand back the whole file; a host that inflated it for us
  // would hand back plain JSON. Sniff rather than assume, exactly as loadStructure does.
  const text = (head[0] === 0x1f && head[1] === 0x8b)
    ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(buf);
  const j = JSON.parse(text);
  const why = validate(j);
  if (why) throw new Error(`range payload for ${path} ${why}`);
  cache.set(key, j);
  return j;
}

/** null when `j` is a valid expression vector, else what is wrong with it. */
function isSampleVector(j) {
  return (!Array.isArray(j) || (SAMPLE_COUNT != null && j.length !== SAMPLE_COUNT)
      || j.some((v) => typeof v !== 'number' || !Number.isFinite(v)))
    ? `is not a ${SAMPLE_COUNT || 'valid'}-sample numeric vector` : null;
}

/** Protein, CDS, transcript and genomic span for one gene (data/seq, one range read). */
export async function loadSequences(gene) {
  if (!gene || !gene.sq) return null;
  const hap = gene.id.startsWith('PtXaTreH') ? 'hap1' : 'hap2';
  return fetchRangeJSON(`data/seq/seq_${hap}.gzb`, gene.sq[0], gene.sq[1], (j) =>
    (j && ['p', 'c', 't', 'g'].every((k) => typeof j[k] === 'string' && j[k].length) ? null
      : 'is not a sequence record'));
}

/** Every transcript of one gene: exons, coding part, lengths (data/tx, one range read).
 *  Primary first. See scripts/build_transcripts.py for the fields. */
export async function loadTranscripts(gene) {
  if (!gene || !gene.tx) return null;
  const hap = gene.id.startsWith('PtXaTreH') ? 'hap1' : 'hap2';
  return fetchRangeJSON(`data/tx/tx_${hap}.gzb`, gene.tx[0], gene.tx[1], (j) =>
    (Array.isArray(j) && j.length === gene.tx[2] && j.every((t) => Number.isInteger(t.n) && Array.isArray(t.x) && t.x.length)
      && j[0].p === 1 ? null : 'is not a transcript list'));
}

export const loadExprBucket =(bucketKey) => fetchJSON(`data/expr/buckets/${bucketKey}.json`);

/** Full 652-sample vector for one gene, fetched on demand (the gene shard only carries the
 *  tissue-baseline summary, not the vector -- see docs/EXPRESSION_DESIGN.md). */
export async function loadExprVector(gene) {
  if (!gene.x) return null;
  // Range first, bucket second. The fallback is not politeness: a reader can hold this
  // script against a cached data tree from before the repack (Pages caches for ten minutes
  // and cannot be told otherwise), and a hard failure there would be a blank expression card
  // rather than a slow one.
  if (gene.x.o) {
    const hap = gene.id.startsWith('PtXaTreH') ? 'hap1' : 'hap2';
    try { return await fetchRangeJSON(`data/expr/raw_${hap}.gzb`, gene.x.o[0], gene.x.o[1]); }
    catch { /* fall through to the bucket */ }
  }
  if (!gene.x.b) return null;
  const bucket = await loadExprBucket(gene.x.b);
  return bucket[gene.id] || null;
}

/** ComBat-seq batch-corrected vector, same 652-sample index as loadExprVector -- but ONLY
 *  for the ~59,600 genes with enough count signal to have been batch-corrected upstream
 *  (see docs and sources/combat_tpm.provenance.json). `gene.x.cb` is absent, not null, on
 *  every gene without one; callers must check it before offering the option at all. */
export const loadCombatBucket = (bucketKey) => fetchJSON(`data/expr/combat_buckets/${bucketKey}.json`);
export async function loadCombatVector(gene) {
  if (!gene.x) return null;
  if (gene.x.co) {
    const hap = gene.id.startsWith('PtXaTreH') ? 'hap1' : 'hap2';
    try { return await fetchRangeJSON(`data/expr/cb_${hap}.gzb`, gene.x.co[0], gene.x.co[1]); }
    catch { /* fall through to the bucket */ }
  }
  if (!gene.x.cb) return null;
  const bucket = await loadCombatBucket(gene.x.cb);
  return bucket[gene.id] || null;
}

/** Homology families, id -> [gene ids]. Lives here rather than in a module because two
 *  modules now need it: #/family walks it, and the duplication figure uses it to find this
 *  gene's counterpart on the OTHER haplotype -- which is not always its allele. A tandem
 *  array can have no 1-to-1 allele at all while its family plainly spans both haplotypes
 *  (PtXaTreH.08G070200 and PtXaAlbH.08G073700 are the worked case: allele null on both,
 *  same family F10956). Cached: it is one file and both callers want all of it. */
let _families = null;
export async function loadFamilies() {
  if (!_families) _families = fetchJSON('data/index/families.json');
  return _families;
}

/* ---------- annotation, allele, search ---------- */
export const loadTerms = () => fetchJSON('data/index/terms.json');
export const loadGeneIndex = () => fetchJSON('data/index/genes.json');
/** One short description per gene, aligned with genes.json (build_facets.py). Browse only. */
export const loadDescIndex = () => fetchJSON('data/index/desc.json')
  .then((d) => (Array.isArray(d) ? d : d.idx.map((i) => d.vocab[i])));   // dictionary-encoded
/** Every gene's [start, end] in bp, aligned with genes.json (build_facets.py writes pos.json
 *  delta-encoded; decoded here). Resets the running start whenever hap or chr changes, which
 *  it reads from the facet index so the two files cannot disagree about the order. */
let _positions = null;
export function loadPositions() {
  if (!_positions) {
    _positions = Promise.all([fetchJSON('data/index/pos.json'), loadFacets()]).then(([p, f]) => {
      const n = p.ds.length;
      const start = new Int32Array(n); const end = new Int32Array(n);
      const hc = f.cols.indexOf('hap'); const cc = f.cols.indexOf('chr');
      let prevKey = null; let prev = 0;
      for (let i = 0; i < n; i++) {
        const key = f.rows[i][hc] + ':' + f.rows[i][cc];
        const s = key === prevKey ? prev + p.ds[i] : p.ds[i];
        start[i] = s; end[i] = s + p.len[i];
        prevKey = key; prev = s;
      }
      return { start, end };
    });
  }
  return _positions;
}
/** Token index is sharded by first character so typing fetches one small file. */
export const loadSearchShard = (c) => fetchJSON(`data/index/search/${c}.json`);

/** Free-text search over descriptions, Arabidopsis loci, Pfam and PANTHER accessions, PLUS
 *  a gene-ID prefix match, merged and ranked in one place so the header dropdown and the
 *  full search-results page (#/search/<query>) can never disagree about what "the results"
 *  are -- one had capped at `limit`, the other needs the true total to decide whether to
 *  offer "see all results".
 *
 *  Returns { ids: ALL matches, ranked, uncapped, total: ids.length }. Callers slice for
 *  display; nothing here silently drops a match the caller didn't ask to drop. Search
 *  shards are small (largest is ~680KB, already fetched once per query) so scanning one
 *  fully for a query is cheap -- the old implementation's `limit*8` scan-break existed only
 *  to bound dropdown latency, not because an accurate count was expensive to get.
 */
/** What a reader pastes is rarely the bare gene ID: transcript suffixes (".1"), lower case,
 *  a P. trichocarpa ID, a gene name. Returns the query as the indexes expect it. */
export function normalizeQuery(query) {
  let q = String(query || '').trim();
  if (/^ptxa(tre|alb)h\./i.test(q)) {
    q = q.replace(/\.\d+(\.p)?$/i, '');                  // transcript / peptide suffix
    q = q.replace(/^ptxa(tre|alb)h\.(.*)$/i, (_m, h, rest) =>
      `PtXa${h[0].toUpperCase()}${h.slice(1).toLowerCase()}H.${rest.toUpperCase()}`);
  }
  return q;
}

let _alias;
/** Gene names, P. trichocarpa IDs and Arabidopsis loci -> positions in index/genes.json. */
export function loadAlias() {
  if (!_alias) _alias = fetchJSON('data/index/alias.json').catch(() => ({ name: {}, potri: {}, at: {} }));
  return _alias;
}

/* ---------- earlier gene IDs ----------
 *  data/index/oldid/<b>.json (scripts/build_old_ids.py): lower-case earlier ID ->
 *  [[gene position, code(, via)], ...]. MIRRORS build_old_ids.py:bucket() and BUCKETS. */
const OLDID_BUCKETS = 128;
export const OLDID_CODE = {
  1: ['v3.1', 'identical protein'], 2: ['v3.1', 'best reciprocal protein match'],
  3: ['v4.1', 'identical protein'], 4: ['v4.1', 'best reciprocal protein match'],
  5: ['v4.1', 'same place on the chromosome'], 6: ['P. trichocarpa', 'older name'],
};
export function oldIdBucket(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
  return h % OLDID_BUCKETS;
}
/** Hits for one earlier ID, or []. Only an ID-shaped query (one token with a digit) is looked up. */
export async function lookupOldId(query) {
  const k = String(query || '').trim().toLowerCase().replace(/\.(g|p|t|\d+)$/, '');
  if (k.length < 6 || /\s/.test(k) || !/\d/.test(k) || /^ptxa/.test(k)) return [];
  const b = await fetchJSON(`data/index/oldid/${oldIdBucket(k)}.json`).catch(() => ({}));
  return b[k] || [];
}
export const loadOldIdMeta = () => fetchJSON('data/index/oldid/meta.json');

/* ---------- KEGG (scripts/build_kegg.py) ---------- */
export const loadKeggPathways = () => fetchJSON('data/kegg/pathways.json');
/** [[KO...], [EC...], koSource] for one gene, or null. */
export async function loadKegg(geneId) {
  const m = /^PtXa(TreH|AlbH)\.(?:(\d\d)G\d+|T\d+)$/.exec(geneId);
  if (!m) return null;
  const key = `${m[1] === 'TreH' ? 'hap1' : 'hap2'}/${m[2] ? 'Chr' + m[2] : 'scaffolds'}`;
  const meta = await loadKeggPathways();
  if (!(meta.files || []).includes(key)) return null;
  const d = await fetchJSON(`data/kegg/${key}.json`);
  return d[geneId] || null;
}

/* ---------- whole-genome downloads (scripts/build_genome_files.py) ---------- */
export const loadGenomeFiles = () => fetchJSON('data/index/genome_files.json');

/* ---------- search ----------
 *  The index (build_search.py) maps each token to the genes it occurs in and, per gene, which
 *  field it came from. A query is split into words; each word is matched as a whole token,
 *  then as a prefix, then within one or two edits (a typo), and each match scores by its
 *  field and by how rare the token is (inverse document frequency). Every word must match
 *  (AND); if no gene matches them all, genes matching some are returned, flagged as partial.
 *  Exact identifiers (a 717 gene ID, a P. trichocarpa ID, an Arabidopsis locus, a gene name)
 *  always rank first. Returns { ids, total, why, partial, missing, corrected }; `why` says,
 *  per gene, what matched, so the dropdown never has to fetch a gene record to explain a row.
 */
export const SEARCH_FIELDS = {
  1: ['description', 1.5], 2: ['Arabidopsis hit description', 1.0], 4: ['Arabidopsis locus', 6],
  8: ['domain accession', 4], 16: ['domain name', 1.0], 32: ['Arabidopsis gene name, by homology', 4],
  64: ['P. trichocarpa ortholog', 6], 128: ['gene name', 6],
};
// An exact token outranks any prefix or close-spelling match of the same field (irx1 before irx10).
const QUALITY = { exact: 1, prefix: 0.35, fuzzy: 0.3 };
const SEARCH_STOP = new Set(['of', 'and', 'the', 'in', 'to', 'a', 'an', 'for', 'with', 'by', 'on', 'or', 'from',
  'like', 'related', 'family', 'protein', 'domain', 'containing', 'putative', 'probable', 'uncharacterized', 'similar']);

let _searchMeta = null;
const searchMeta = () => (_searchMeta ||= loadManifest().then((m) => m.search || { shards: [], split: [] }));

function shardKey(tok, meta) {
  const c = /[a-z0-9]/.test(tok[0]) ? tok[0] : '_';
  const key = (meta.split || []).includes(c) ? tok.slice(0, 2) : c;
  return (meta.shards || []).includes(key) ? key : null;
}

/** Levenshtein distance, giving up (returning k + 1) as soon as it must exceed k. */
function within(a, b, k) {
  if (Math.abs(a.length - b.length) > k) return k + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > k) return k + 1;
    prev = cur;
  }
  return prev[b.length];
}

const posting = (v) => (Array.isArray(v) ? { ids: v, f: v.map(() => 1) } : v);   // pre-0.21 shards held bare arrays

export function searchWords(q) {
  return [...new Set(q.toLowerCase().split(/[\s,;/()]+/)
    .map((w) => w.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''))
    .filter((w) => w.length > 1 && !SEARCH_STOP.has(w)))];
}

/** Candidate tokens for one word: exact, then prefix, then fuzzy if nothing exact. */
function candidates(word, shard) {
  const out = [];
  if (shard[word]) out.push([word, 'exact']);
  if (word.length >= 3) {
    for (const tok in shard) if (tok !== word && tok.startsWith(word)) out.push([tok, 'prefix']);
  }
  if (!shard[word] && word.length >= 4) {
    const k = word.length >= 8 ? 2 : 1;
    for (const tok in shard) if (!tok.startsWith(word) && within(word, tok, k) <= k) out.push([tok, 'fuzzy']);
  }
  return out;
}

export async function searchGenesRanked(query) {
  const q = normalizeQuery(query);
  const empty = { ids: [], total: 0, why: new Map(), partial: false, missing: [], corrected: [] };
  if (q.length < 2) return empty;
  const [ids, alias, meta] = await Promise.all([loadGeneIndex(), loadAlias(), searchMeta()]);
  const N = ids.length;
  const ql = q.toLowerCase();

  // 1. identifiers: a 717 gene ID or its prefix, then exact names and orthologs
  const boost = new Map();
  const why = new Map();
  if (/^PtXa/i.test(q)) {
    const up = q.toUpperCase();
    for (let i = 0; i < N; i++) {
      if (ids[i].toUpperCase().startsWith(up)) {
        boost.set(i, ids[i].toUpperCase() === up ? 1e6 : 1e5);
        why.set(i, { field: 'gene ID', token: ids[i], kind: ids[i].toUpperCase() === up ? 'exact' : 'prefix' });
      }
    }
  }
  const oldHits = await lookupOldId(q);
  for (const [i, code, via] of oldHits) {
    if (boost.has(i)) continue;
    boost.set(i, 4e4);
    const [ver, how] = OLDID_CODE[code] || ['earlier', ''];
    why.set(i, { field: 'earlier ID', token: q, kind: 'exact',
      note: code === 6 ? `an older P. trichocarpa name of ${via}, this gene's ortholog`
        : `the ${ver} ID of this gene (${how})` });
  }
  const potriKey = ql.replace(/\.v\d+(\.\d+)?$/, '').replace(/^(potri\.\d{3}g\d{6})\.\d+$/, '$1');
  const atKey = ql.replace(/^(at[1-5cm]g\d{5})\.\d+$/, '$1');
  for (const [hits, field] of [[alias.name[ql], 'gene name'], [alias.potri[potriKey], 'P. trichocarpa ortholog'],
    [alias.at[atKey], 'Arabidopsis locus']]) {
    for (const i of hits || []) {
      if (!boost.has(i)) { boost.set(i, 5e4); why.set(i, { field, token: q, kind: 'exact' }); }
    }
  }
  // a gene ID from one of the ten reference species -> its 717 orthologs (syntenic or gene tree)
  const ref = await lookupReference(query).catch(() => null);
  if (ref) {
    const pos = new Map(ids.map((id, i) => [id, i]));
    for (const { species, genes } of ref.bySpecies) {
      for (const g of genes) {
        const i = pos.get(g);
        if (i == null || boost.has(i)) continue;
        boost.set(i, 4e4);
        why.set(i, { field: 'ortholog', token: ref.id, kind: 'exact',
          label: `${SPECIES_NAME[species] || species} ortholog: ${ref.id}` });
      }
    }
  }

  // 2. words
  const words = /^PtXa/i.test(q) ? [] : searchWords(q);
  const keys = [...new Set(words.map((w) => shardKey(w, meta)).filter(Boolean))];
  const shards = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await loadSearchShard(k).catch(() => ({}))])));
  const perWord = [];
  const corrected = [];
  for (const w of words) {
    const key = shardKey(w, meta);
    const shard = key ? shards[key] : {};
    const scores = new Map();
    for (const [tok, kind] of candidates(w, shard)) {
      const p = posting(shard[tok]);
      const idf = Math.log(1 + N / p.ids.length);
      if (kind === 'fuzzy') corrected.push([w, tok]);
      for (let j = 0; j < p.ids.length; j++) {
        const bits = p.f[j];
        let fw = 0; let field = null;
        for (const b in SEARCH_FIELDS) if (bits & b && SEARCH_FIELDS[b][1] > fw) { fw = SEARCH_FIELDS[b][1]; field = SEARCH_FIELDS[b][0]; }
        const s = QUALITY[kind] * fw * idf;
        const prev = scores.get(p.ids[j]);
        if (!prev || s > prev.s) scores.set(p.ids[j], { s, field, token: tok, kind });
      }
    }
    perWord.push(scores);
  }
  const total = new Map();
  let partial = false;
  const missing = words.filter((_, k) => perWord[k].size === 0);
  if (perWord.length) {
    const all = perWord.reduce((acc, m) => (acc ? new Set([...acc].filter((i) => m.has(i))) : new Set(m.keys())), null);
    let pool = all;
    if (!all.size && perWord.length > 1) { partial = true; pool = new Set(perWord.flatMap((m) => [...m.keys()])); }
    for (const i of pool) {
      let s = 0; let n = 0; let best = null;
      perWord.forEach((m) => { const h = m.get(i); if (h) { s += h.s; n++; if (!best || h.s > best.s) best = h; } });
      total.set(i, (partial ? n * 1e3 : 0) + s);
      if (!why.has(i)) why.set(i, best);
    }
  }
  for (const [i, b] of boost) total.set(i, (total.get(i) || 0) + b);
  const order = [...total.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([i]) => i);
  const outWhy = new Map(order.map((i) => [ids[i], why.get(i)]));
  return { ids: order.map((i) => ids[i]), total: order.length, why: outWhy, partial, missing,
    // one correction per word, and only for words that matched nothing except by close spelling
    corrected: words.map((w, k) => {
      const hs = [...perWord[k].values()];
      if (!hs.length || hs.some((h) => h.kind !== 'fuzzy')) return null;
      const t = corrected.find(([x]) => x === w);
      return t || null;
    }).filter(Boolean) };
}

/** Back-compat wrapper: the capped, dropdown-shaped call most callers still want. */
export async function searchGenes(query, limit = 30) {
  const { ids } = await searchGenesRanked(query);
  return ids.slice(0, limit);
}

/* ---------- facets (browse) ---------- */
export const loadFacets = () => fetchJSON('data/index/facets.json');

/** Facet rows are positional and share index/genes.json's order. This turns one row into a
 *  named object so filters read as English rather than as column offsets. */
export function facetRow(facets, i) {
  const r = facets.rows[i];
  const c = facets.cols;
  const v = facets.vocab;
  const o = {};
  for (let k = 0; k < c.length; k++) o[c[k]] = r[k];
  return {
    hap: o.hap === 0 ? 'hap1' : 'hap2',
    chr: v.chr[o.chr] ?? null,
    cls: v.cls[o.cls] ?? null,
    ps: o.ps < 0 ? null : o.ps,
    // tau and peak tissue AS IN THE DISSERTATION (222-sample reference panel); per-mille
    tau: o.tau < 0 ? null : o.tau / 1000,
    tok: !!o.tok,         // mean TPM over that panel >= 5, the dissertation's expression filter
    top: v.top[o.top] ?? null,
    allele: !!o.allele,
    at: !!o.at,
    wgd: o.wgd9 | 0,      // the adopted call (kept under this name for older links)
    wgd9: o.wgd9 | 0,     // the adopted call
    dup: (v.dup || [])[o.dup] ?? null,   // duplication class letters
    lsg: o.lsg | 0,       // 1 final LSG set, 2 candidate excluded from it, 0 neither
    // gene-age cross-checks on candidates: 0 agree, 1 search-sensitive, 2 disagree, -1 not a candidate
    xa: o.xa == null ? -1 : o.xa,
    // tandem cross-check: 0 all three callers, 1 some, 2 nearby copy only, 3 none, 4 callers only, -1 nothing
    xt: o.xt == null ? -1 : o.xt,
    qc: !!o.qc,           // gene model flagged by quality control
    psg: o.psg == null || o.psg < 0 ? null : o.psg,   // genEra's own rank
    tandem: !!o.tandem,
    npres: o.npres,   // 0 means OrthoFinder assigned no orthogroup at all
    amb: !!o.amb,
    // Kept as the raw integer per-mille, negatives included: -1 is "no reciprocal-best
    // P. trichocarpa ortholog" and -2 is "pair exists, omega not estimable". Both are real
    // states rather than missing data, so decoding them to null here would let a threshold
    // filter silently treat them as zero.
    w: o.w,
    ms: o.ms,         // datasets (of 5) with a peptide at 1% FDR; -1 if the gene has no record
    // ancestral karyotype (exploratory): chromosome*100 + gamma copy*10 + salicoid copy, a 0 digit
    // where no copy was assigned, -1 when not placed (or when an older index lacks the column)
    aek: o.aek ?? -1,
    // relationship category code (core/relationship.js), null for quality-flagged gene models
    rel: o.rel != null && o.rel >= 0 ? (v.rel || [])[o.rel] ?? null : null,
    // decoded from the file's own vocab rather than a hardcoded order, so the bit meaning
    // can never drift from what build_facets.py wrote
    xin: (v.xin || []).filter((_t, k) => (o.xin >> k) & 1),
  };
}

/* ---------- chromatin profiles (lazy, sharded by P. trichocarpa chromosome) ---------- */
const _chromShards = new Map();
/** 40 bins x 4 marks around a locus's TSS, or null. Values are HUNDREDTHS of a log ratio,
 *  strand-oriented so bin 0 is always upstream. Sharded because 23,465 loci x 160 numbers has
 *  no business in a gene shard -- same reasoning as the 3D structure buckets. */
export function loadChromatinProfile(potriId) {
  // Mirrors patch_chromatin_profiles.py's shard_key() exactly: a P. trichocarpa scaffold ID
  // (no 3-digit chromosome before the "G", e.g. Potri.T170700) falls back to "other", it is
  // not unprofiled. 29 genes live only under that fallback.
  const m = /^Potri\.(\w{3})G/.exec(potriId || '');
  const k = m ? m[1] : 'other';
  if (!_chromShards.has(k)) _chromShards.set(k, fetchJSON(`data/chromatin/${k}.json`));
  return _chromShards.get(k).then((d) => d[potriId] || null).catch(() => null);
}

/** Members of a tandem array, from the curated union set. */
export const loadArrays = () => fetchJSON('data/index/arrays.json');
/** Per counted tandem array: how it relates to the other haplotype (core/relationship.js). */
export const loadArrayStatus = () => fetchJSON('data/index/array_status.json');

let _arrayOfGene = null;
/** gene id -> curated union array id, reversed from arrays.json once per page load. */
async function arrayIndex() {
  if (!_arrayOfGene) {
    _arrayOfGene = loadArrays().then((arrays) => {
      const m = new Map();
      for (const [aid, members] of Object.entries(arrays)) for (const id of members) m.set(id, aid);
      return { arrays, m };
    });
  }
  return _arrayOfGene;
}

/** The allele a tandem gene reaches THROUGH its array when it has no 1:1 syntelog of its own.
 *  This is CJ's tandem rule (v11 `td_array_associated`, 2026-09-23): a tandem gene is not
 *  hemizygous when another member of its array has a syntelog. Returns null when the gene is
 *  in no array. Otherwise { arrayId, members: [{id, allele}], pairedArrays: [ids on the other
 *  haplotype that hold those alleles], counted } -- `counted` is false for a detected array
 *  the pseudogene screen removed entirely (no member carries dup.td), so a caller can say so
 *  instead of treating it like a counted array. Every value is read off the member records;
 *  nothing is inferred. The partners are the 25,931-pair allele map's, not the newer map's. */
export async function arrayAlleles(gene) {
  const { arrays, m } = await arrayIndex();
  const arrayId = m.get(gene.id);
  if (!arrayId) return null;
  const recs = await Promise.all(arrays[arrayId].map((id) => (id === gene.id ? gene : getGene(id))));
  const members = recs.filter(Boolean).map((r) => ({ id: r.id, allele: r.allele ? r.allele.id : null,
    td: !!(r.dup && r.dup.td) }));
  const paired = [...new Set(members.filter((x) => x.allele).map((x) => m.get(x.allele)).filter(Boolean))].sort();
  const counted = recs.some((r) => r && r.dup && r.dup.td);
  return { arrayId, members, pairedArrays: paired, counted };
}

// Locus layer. A tile is one megabase of one chromosome: gene positions, strand,
// longest-isoform exon structure, and the few fields the locus card draws. Built by
// scripts/build_locus.py. Self-sufficient on purpose -- a gene page on a phone should
// not also have to pull a chromosome index.
export const loadLocusTile = (hap, chr, mb) => fetchJSON(`data/locus/tile/${hap}/${chr}/${mb}.json`);

/** 100kb-bin whole-genome overview, both haplotypes, one fetch (~112 KB raw). For the
 *  genome map's zoomed-out view. */
export const loadLocusOverview = () => fetchJSON('data/locus/overview.json');

/** Every gene on one chromosome, position and class only (no structure) -- for the
 *  genome map's per-chromosome zoom. Sorted by start already. */
export const loadLocusIndex = (hap, chr) => fetchJSON(`data/locus/index/${hap}/${chr}.json`);

/** The dissertation's 165 curated contrasts, sample labels already resolved to their fixed index in
 *  samples.json / any raw expression vector. One small fetch, loaded once. */
export const loadContrasts = () => fetchJSON('data/expr/contrasts.json');

/** One copy-search locus (scripts/patch_copies.py): every copy of a tandem array on both
 *  haplotypes, found in the genome sequence. `manifest.copies.genes` says which genes have one. */
export const loadCopies = (slug) => fetchJSON(`data/copies/${slug}.json`);

/* ---------- gene lists: positions, co-expression, enrichment tables ---------- */
let _genePos = null;
/** Gene ID -> position in index/genes.json (the order every positional index shares). */
export function loadGenePositions() {
  if (!_genePos) {
    _genePos = loadGeneIndex().then((ids) => {
      const m = new Map();
      ids.forEach((id, i) => m.set(id, i));
      return { ids, pos: m };
    });
  }
  return _genePos;
}

/** Raw bytes [off, off+len) of a data file, by Range request. A 206 is required, for the same
 *  reason as fetchRangeJSON: a host that ignores Range returns the FIRST record, which would
 *  decode cleanly into another gene's answer. */
async function fetchRangeBytes(path, off, len) {
  if (DATA_VERSION === null) await loadManifest();
  const end = off + len - 1;
  const r = await fetch(dataURL(path), { headers: { Range: `bytes=${off}-${end}` } });
  if (r.status !== 206) throw new Error(`${r.status} for a Range request on ${path}`);
  const range = r.headers.get('Content-Range');
  if (!range || !range.startsWith(`bytes ${off}-${end}/`)) {
    throw new Error(`range gave ${range || 'no Content-Range'}, expected bytes ${off}-${end}/…`);
  }
  const buf = await r.arrayBuffer();
  if (buf.byteLength !== len) throw new Error(`range gave ${buf.byteLength} B, expected ${len}`);
  return buf;
}

export const loadCoexprMeta = () => fetchJSON('data/coexpr/meta.json');

/** A gene's co-expression neighbours, best first: [{ id, r }], or null when the gene is outside
 *  the expression rule (meta.rule). One 200-byte range read. */
export async function loadCoexpr(geneId) {
  const [meta, gp] = await Promise.all([loadCoexprMeta(), loadGenePositions()]);
  if (meta.order.count !== gp.ids.length || gp.ids[0] !== meta.order.first
      || gp.ids[gp.ids.length - 1] !== meta.order.last) {
    throw new Error('co-expression table and gene index are from different releases');
  }
  const i = gp.pos.get(geneId);
  if (i === undefined) return null;
  const size = meta.record.bytes_per_gene;
  const key = `${dataCacheKey('data/coexpr/top50.bin')}#${i}`;
  if (!cache.has(key)) {
    const buf = await fetchRangeBytes('data/coexpr/top50.bin', i * size, size);
    const dv = new DataView(buf);
    const out = [];
    for (let k = 0; k < meta.k; k++) {
      const p = dv.getUint16(k * 4, true);
      if (p === meta.record.empty_position) break;
      out.push({ id: gp.ids[p], r: dv.getInt16(k * 4 + 2, true) / 10000 });
    }
    cache.set(key, out.length ? out : null);
  }
  return cache.get(key);
}

export const loadEnrichMeta = () => fetchJSON('data/enrich/meta.json');

const _enrich = new Map();
/** One gene-to-term table, decoded: { terms: [[acc, name, ns]], genes: Int32Array[] } with
 *  genes aligned to index/genes.json and each gene's term positions ascending. */
export function loadEnrichTable(key) {
  if (!_enrich.has(key)) {
    _enrich.set(key, fetchJSON(`data/enrich/${key}.json`).then((t) => ({
      terms: t.terms,
      genes: t.genes.map((d) => {
        const a = new Int32Array(d.length);
        let v = 0;
        for (let k = 0; k < d.length; k++) { v += d[k]; a[k] = v; }
        return a;
      }),
    })));
  }
  return _enrich.get(key);
}

/* ---------- syntenic anchors (GENESPACE), for the dot plot and the block view ---------- */
/** Genomes, their chromosomes and ID prefixes, and anchor counts per pair. */
export const loadSyntenyIndex = () => fetchJSON('data/synteny/index.json');
/** Anchors of one 717 chromosome against one genome, decoded to rows
 *  {gene, pos, chr, start, end, partner, blk}. Resolves to [] where the pair has none. */
export async function loadAnchors(hap, genome, chr) {
  const idx = await loadSyntenyIndex();
  const pair = idx.pairs[`${hap}/${genome}`];
  if (!pair || !pair.chrs.includes(chr)) return [];
  const d = await fetchJSON(`data/synteny/a/${hap}/${genome}/${chr}.json`);
  const own = idx.genomes[hap].prefix; const other = idx.genomes[genome];
  const rows = new Array(d.g.length);
  let pos = 0;
  for (let i = 0; i < d.g.length; i++) {
    pos += d.p[i];
    rows[i] = { gene: own + d.g[i], pos, chr: other.chrs[d.c[i]], start: d.s[i],
      end: d.s[i] + d.l[i], partner: other.prefix + d.id[i], blk: d.b[i] };
  }
  return rows;
}
