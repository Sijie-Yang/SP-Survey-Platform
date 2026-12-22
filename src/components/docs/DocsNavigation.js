import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { ChevronRight, ExpandMore } from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import { DOC_GROUPS, DOC_TOPICS } from '../../pages/docsTopics';
import { DOC_SCENES, PAPER_TEMPLATE_DOCS } from '../../pages/paperTemplateDocs';
import { facetLabel } from '../../lib/templateFacets';
import { textOf } from './DocsTopicArticle';
import { sceneDocId } from '../../pages/sceneNotes';

/**
 * Four sections: start here, the research line (studies by scene), tags and
 * methods, using the platform. Contributing is one link at the bottom.
 */
export function docsNavigation(language, communityPages = []) {
  const zh = language === 'zh';
  const leaf = (id, title, href, subtitle) => ({ id, title, href, subtitle });
  const paper = d => leaf(d.id, d.shortCitation, `/docs/${d.id}`, d.name);
  const topics = group => DOC_TOPICS.filter(t => t.group === group && !t.navHidden).map(t => leaf(t.id, textOf(t.title, language), `/docs/${t.id}`));
  const section = id => ({ id, title: textOf(DOC_GROUPS.find(g => g.id === id).title, language), href: `/docs#${id}`, children: topics(id) });
  return [
    leaf('wiki-home', zh ? 'Wiki 总览' : 'Wiki overview', '/docs'),
    section('start'),
    { id: 'research', title: zh ? '研究脉络' : 'Research line', href: '/docs/paper-templates', children: [
      leaf('research-home', zh ? '按场景看代表研究' : 'Studies by scene', '/docs/paper-templates'),
      ...DOC_SCENES.map(scene => ({ id: `scene-${scene}`, title: facetLabel('scene', scene, zh), children: [
        leaf(`scene-${scene}-overview`, zh ? '这条线的来龙去脉' : 'How this line developed', `/docs/${sceneDocId(scene)}`),
        ...PAPER_TEMPLATE_DOCS.filter(d => d.scene === scene).map(paper),
        leaf(`scene-${scene}-library`, zh ? '模板库里的全部研究 →' : 'All studies in the library →', `/templates?scene=${scene}`),
      ] })),
    ] },
    section('methods'),
    section('platform'),
    ...(communityPages.length ? [{ id: 'community', title: zh ? '社区文档' : 'Community docs', children: communityPages.map(p => leaf(p.page_key, p.title, `/docs/${p.page_key}`)) }] : []),
    leaf('contribute', zh ? '投稿与共建' : 'Contribute', '/contribute'),
  ];
}
/** The branch that holds a page. A page opened with a query (/contribute?kind=news) belongs where its plain address does. */
export function navigationPath(nodes, href) {
  const find = (list, target) => {
    for (const node of list) {
      if (node.children) {
        const path = find(node.children, target);
        if (path.length) return [node, ...path];
      } else if (node.href === target) return [node];
    }
    return [];
  };
  const exact = find(nodes, href);
  return exact.length || !String(href).includes('?') ? exact : find(nodes, String(href).split('?')[0]);
}

/** Disclosure buttons only expand; leaf links only navigate. One open sibling at each level. */
export default function DocsNavigation({ nodes, currentHref, language, onNavigate }) {
  const path = navigationPath(nodes, currentHref);
  const ancestors = path.filter(n => n.children).map(n => n.id);
  const routeBranch = JSON.stringify(ancestors);
  const [expanded, setExpanded] = useState(ancestors);
  const scrollRef = useRef(null);
  useEffect(() => { setExpanded(JSON.parse(routeBranch)); }, [currentHref, routeBranch]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const scroller = scrollRef.current;
      const active = scroller?.querySelector('[aria-current="page"]');
      if (!active) return;
      const bounds = scroller.getBoundingClientRect(), item = active.getBoundingClientRect();
      if (item.top < bounds.top || item.bottom > bounds.bottom) scroller.scrollTop += item.top - bounds.top - bounds.height / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, [currentHref, expanded]);
  const renderNodes = (siblings, depth = 0) => siblings.map(node => {
    const active = node === path.at(-1) && !node.children;
    if (!node.children) return <Box key={node.id} component={RouterLink} to={node.href} aria-current={active ? 'page' : undefined} onClick={onNavigate}
      sx={{ display: 'block', px: 1.25, py: 1, my: 0.25, borderRadius: 1, textDecoration: 'none', color: active ? 'primary.main' : 'text.secondary', bgcolor: active ? 'action.selected' : 'transparent', fontSize: 13, lineHeight: 1.55, fontWeight: active ? 650 : 400, '&:hover': { bgcolor: 'action.hover', color: 'text.primary' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
      <Box component="span" sx={{ display: 'block', fontWeight: node.subtitle ? 650 : 'inherit' }}>{node.title}</Box>
      {node.subtitle && <Box component="span" sx={{ display: 'block', fontSize: 12, mt: 0.25 }}>{node.subtitle}</Box>}
    </Box>;
    const open = expanded.includes(node.id);
    const selectedBranch = ancestors.includes(node.id);
    return <Box key={node.id} sx={{ mb: depth === 0 ? 1 : 0.5 }}>
      <Button fullWidth color="inherit" aria-expanded={open} aria-controls={`docs-group-${node.id}`} onClick={() => setExpanded(previous => open ? previous.filter(id => id !== node.id) : [...previous.filter(id => !siblings.some(s => s.id === id)), node.id])}
        sx={{ justifyContent: 'flex-start', textAlign: 'left', gap: 0.75, px: 0.75, py: 1, fontSize: depth === 0 ? 14 : 13, fontWeight: depth === 0 ? 700 : 600, lineHeight: 1.5, color: selectedBranch ? 'primary.main' : 'text.primary', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        {open ? <ExpandMore sx={{ fontSize: 18, flexShrink: 0 }} /> : <ChevronRight sx={{ fontSize: 18, flexShrink: 0 }} />}
        {node.title}
      </Button>
      <Box id={`docs-group-${node.id}`} hidden={!open} sx={{ ml: 1.75, pl: 0.75, borderLeft: 1, borderColor: 'divider' }}>{renderNodes(node.children, depth + 1)}</Box>
    </Box>;
  });
  return <Box component="nav" id="docs-navigation" aria-label="SP-Wiki" ref={scrollRef} sx={{ minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', p: 0.5, height: '100%' }}>
    <Typography variant="overline" color="text.secondary" sx={{ display: 'block', px: 1, mb: 1, fontSize: 10, letterSpacing: '0.1em' }}>SP-Wiki</Typography>
    {renderNodes(nodes)}
  </Box>;
}
