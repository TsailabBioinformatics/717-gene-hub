// "Report a problem": a prefilled GitHub issue on the public repository. The issue form lives
// in .github/ISSUE_TEMPLATE/gene-problem.yml; its field ids (gene, page, version) are filled
// from the query string, so a field renamed there must be renamed here too.
import { REPO_URL, SITE_URL } from './paper.js';

export const ISSUE_TEMPLATE = 'gene-problem.yml';

/** A new-issue link for one gene page, carrying the gene ID, the page address and the data
 *  version the reader was looking at. */
export function reportProblemHref(geneId, version) {
  const q = new URLSearchParams({
    template: ISSUE_TEMPLATE,
    title: `[${geneId}] `,
    gene: geneId,
    page: `${SITE_URL}#/gene/${geneId}`,
    version: version || 'unknown',
  });
  return `${REPO_URL}/issues/new?${q}`;
}
