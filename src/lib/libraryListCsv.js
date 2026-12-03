/**
 * Public "Download list" for /papers and /templates: the whole library as one
 * CSV (Excel-friendly), one row per item, one column per tag dimension, tag
 * names in the page's language. Built from what the page already loaded.
 */
import { rowsToCsv, exportDateStamp } from './csvUtil';
import {
  TEMPLATE_DIMENSIONS, dimensionLabel, facetLabel, parseFacets, templateSource,
} from './templateFacets';
import { PAPER_FACET_KEYS, paperFacets } from './paperFacets';

function authorList(authors) {
  return (Array.isArray(authors) ? authors : [authors])
    .map((a) => (a && typeof a === 'object' ? (a.name || [a.given, a.family].filter(Boolean).join(' ')) : a))
    .filter(Boolean)
    .join('; ');
}

function tagCell(key, values, zh) {
  return (values || []).map((v) => facetLabel(key, v, zh)).join('; ');
}

const L = (zh, en, cn) => (zh ? cn : en);

export function papersListCsv(papers, { zh = false, origin = '' } = {}) {
  const header = [
    L(zh, 'Title', '标题'), L(zh, 'Authors', '作者'), L(zh, 'Year', '年份'), L(zh, 'Journal', '期刊'),
    'DOI', L(zh, 'Link', '链接'),
    L(zh, 'Asks people (survey)', '是否调查'), L(zh, 'Sample size (n)', '样本量（人数）'),
    ...PAPER_FACET_KEYS.map((k) => dimensionLabel(k, zh)),
    L(zh, 'Template', '模板'),
  ];
  const rows = (papers || []).map((p) => {
    const f = paperFacets(p);
    const survey = f.survey === 'yes' ? L(zh, 'yes', '是') : f.survey === 'no' ? L(zh, 'no', '否') : '';
    return [
      p.title, authorList(p.authors), p.year || '', p.venue || '',
      p.doi || '', p.paper_url || (p.doi ? `https://doi.org/${p.doi}` : ''),
      survey, f.sample_n || '',
      ...PAPER_FACET_KEYS.map((k) => tagCell(k, f[k], zh)),
      p.template_id ? `${origin}/templates?preview=${encodeURIComponent(p.template_id)}` : '',
    ];
  });
  return rowsToCsv([header, ...rows]);
}

export function templatesListCsv(templates, { zh = false, origin = '' } = {}) {
  const header = [
    L(zh, 'Template', '模板'), L(zh, 'Paper title', '论文标题'), L(zh, 'Authors', '作者'), L(zh, 'Year', '年份'),
    L(zh, 'Journal', '期刊'), 'DOI', L(zh, 'Paper link', '论文链接'), L(zh, 'Preview link', '预览链接'),
    ...TEMPLATE_DIMENSIONS.map((d) => dimensionLabel(d.key, zh)),
  ];
  const rows = (templates || []).map((tpl) => {
    const paper = tpl.paper || {};
    const facets = parseFacets(tpl.tags);
    return [
      tpl.name || tpl.id, paper.title || '', authorList(paper.authors?.length ? paper.authors : tpl.author),
      paper.year || tpl.year || '', paper.venue || '', paper.doi || '',
      paper.paper_url || (paper.doi ? `https://doi.org/${paper.doi}` : (tpl.paper_url || '')),
      `${origin}/templates?preview=${encodeURIComponent(tpl.id)}`,
      ...TEMPLATE_DIMENSIONS.map((d) => (d.key === 'source'
        ? facetLabel('source', templateSource(tpl), zh)
        : tagCell(d.key, facets[d.key], zh))),
    ];
  });
  return rowsToCsv([header, ...rows]);
}

export function downloadCsv(text, baseName) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}-${exportDateStamp()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
