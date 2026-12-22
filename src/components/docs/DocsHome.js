import React, { useState } from 'react';
import { Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { DOC_GROUPS, DOC_TOPICS, docTopic, topicMatches } from '../../pages/docsTopics';
import { DOC_SCENES } from '../../pages/paperTemplateDocs';
import { sceneDocId } from '../../pages/sceneNotes';
import { facetLabel } from '../../lib/templateFacets';
import { RESEARCH_GUIDES } from '../../pages/researchGuides';
import { PAPER_TEMPLATE_DOCS } from '../../pages/paperTemplateDocs';
import { cardStyle, CaseGallery, textOf } from './DocsTopicArticle';
export default function DocsHome({ language, communityPages = [] }) {
  const zh = language === 'zh';
  const [query, setQuery] = useState('');
  const topics = DOC_TOPICS.filter(t => !t.navHidden && topicMatches(t, query));
  const listed = DOC_TOPICS.filter(t => !t.navHidden && t.group !== 'contributing').length;
  const papers = PAPER_TEMPLATE_DOCS.filter(d => `${d.name} ${d.citation} ${d.shortCitation} ${d.why.en} ${d.why.zh} ${JSON.stringify(RESEARCH_GUIDES[d.id] || {})}`.toLowerCase().includes(query.trim().toLowerCase()));
  const research = papers.length > 0 && <Box id="research" sx={{ mb: 4, scrollMarginTop: 96 }}>
    <Typography component="h2" variant="h5" fontWeight={750}>{zh ? '研究脉络' : 'Research line'}</Typography>
    <Typography color="text.secondary" variant="body2" sx={{ mt: 1, mb: 2 }}>{zh ? '每类场所一条时间线，只列最重要的研究。每项都说明为什么重要，都能预览模板、拿去使用。下面是已经写成图文详解的几项。' : 'One timeline per kind of place, with only the studies that matter most. Each says why it matters and has a template to preview and use. The ones below already have an illustrated guide.'}</Typography>
    {!query.trim() && <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' }, gap: 1, mb: 2 }}>{DOC_SCENES.map(scene => { const inScene = PAPER_TEMPLATE_DOCS.filter(d => d.scene === scene); return <Box key={scene} component={RouterLink} to={`/docs/${sceneDocId(scene)}`} sx={{ ...cardStyle, p: 2 }}><Typography variant="body2" fontWeight={600}>{facetLabel('scene', scene, zh)} →</Typography><Typography variant="caption" color="text.secondary">{zh ? `${inScene.length} 项 · ${inScene[0].year}–${inScene[inScene.length - 1].year}` : `${inScene.length} studies · ${inScene[0].year}–${inScene[inScene.length - 1].year}`}</Typography></Box>; })}</Box>}
    <CaseGallery language={language} ids={papers.filter(d => RESEARCH_GUIDES[d.id]).map(d => d.id)} />
    {query.trim() && papers.filter(d => !RESEARCH_GUIDES[d.id]).map(d => <Button key={d.id} component={RouterLink} to={`/docs/${d.id}`}>{d.name}</Button>)}
    <Button component={RouterLink} to="/docs/paper-templates" variant="outlined">{zh ? '按场景看全部代表研究 →' : 'All key studies by scene →'}</Button>
  </Box>;
  return <>
    <Typography variant="overline" color="text.secondary">SP-WIKI / SP-SURVEY</Typography>
    <Typography component="h1" sx={{ fontSize: { xs: 34, md: 50 }, fontWeight: 800, letterSpacing: '-.04em', lineHeight: 1.2, mt: 1, mb: 2 }}>{zh ? '理解感知，设计研究。' : 'Understand perception. Design a study.'}</Typography>
    <Typography sx={{ fontSize: 18, lineHeight: 1.8, color: 'text.secondary' }}>{zh ? '四个部分：入门讲清空间感知研究是什么；研究脉络按场景读代表研究；标签与方法说明每项研究怎么描述、回答怎么计分；平台使用带你把研究做出来。' : 'Four parts. Start here explains what spatial perception research is. The research line reads the key studies scene by scene. Tags and methods show how every study is described and how answers become scores. Using SP-Survey takes you through running your own.'}</Typography>
    <Stack direction="row" flexWrap="wrap" gap={1} sx={{ my: 3 }}><Chip variant="outlined" label={zh ? `${listed} 篇概念、方法与操作指南` : `${listed} concept, method & workflow guides`} /><Chip variant="outlined" label={zh ? `${DOC_SCENES.length} 类场景 · ${PAPER_TEMPLATE_DOCS.length} 项代表研究` : `${PAPER_TEMPLATE_DOCS.length} key studies in ${DOC_SCENES.length} scenes`} /><Chip variant="outlined" label={zh ? `${PAPER_TEMPLATE_DOCS.filter(d => RESEARCH_GUIDES[d.id]).length} 篇图文详解` : `${PAPER_TEMPLATE_DOCS.filter(d => RESEARCH_GUIDES[d.id]).length} illustrated guides`} /></Stack>
    <TextField fullWidth size="small" label={zh ? '搜索论文、概念或方法' : 'Search papers, concepts or methods'} value={query} onChange={e => setQuery(e.target.value)} sx={{ mb: 3 }} />
    {!query.trim() && <Box sx={{ mb: 4 }}><Typography component="h2" variant="h6" fontWeight={700}>{zh ? '第一次使用？沿这条路径开始' : 'New here? Start with this path'}</Typography><Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' }, gap: 1, mt: 2 }}>{['urban-spatial-perception', 'research-timeline', 'study-design', 'tags', 'question-types', 'platform-workflow'].map((id, i) => <Box key={id} component={RouterLink} to={`/docs/${id}`} sx={{ ...cardStyle, p: 2 }}><Typography variant="caption" color="text.secondary">0{i + 1} →</Typography><Typography variant="body2" fontWeight={600} sx={{ mt: 1 }}>{textOf(docTopic(id).title, language)}</Typography></Box>)}</Box></Box>}
    {DOC_GROUPS.filter(group => group.id !== 'contributing').map(group => { const matches = topics.filter(t => t.group === group.id); return <React.Fragment key={group.id}>{matches.length > 0 && <Box id={group.id} sx={{ mb: 4, scrollMarginTop: 96 }}><Typography component="h2" variant="h5" fontWeight={750}>{textOf(group.title, language)}</Typography><Typography color="text.secondary" variant="body2" sx={{ mt: 1, mb: 2 }}>{textOf(group.description, language)}</Typography><Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>{matches.map(t => <Box key={t.id} component={RouterLink} to={`/docs/${t.id}`} sx={cardStyle}><Typography component="h3" variant="subtitle1" fontWeight={700}>{textOf(t.title, language)} →</Typography><Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.8, mt: 1 }}>{textOf(t.summary, language)}</Typography></Box>)}</Box></Box>}{group.id === 'start' && research}</React.Fragment>; })}
    {communityPages.filter(p => `${p.title} ${p.summary}`.toLowerCase().includes(query.toLowerCase())).map(p => <Box key={p.page_key} component={RouterLink} to={`/docs/${p.page_key}`} sx={{ ...cardStyle, display: 'block', mb: 2 }}><Typography variant="overline">{zh ? '社区文档' : 'Community doc'} · {p.language.toUpperCase()}</Typography><Typography component="h3" variant="h6">{p.title}</Typography><Typography>{p.summary}</Typography></Box>)}
    {!topics.length && !papers.length && !communityPages.some(p => `${p.title} ${p.summary}`.toLowerCase().includes(query.toLowerCase())) && <Typography sx={{ py: 4 }}>{zh ? '没有匹配的文档，请尝试其他关键词。' : 'No matching documents. Try another search.'}</Typography>}
    <Box sx={{ p: 2.5, mb: 4, bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 2 }}><Typography component="h2" variant="h6">{zh ? '共同建设 SP-Wiki' : 'Contribute to SP-Wiki'}</Typography><Typography sx={{ my: 1 }}>{zh ? '登录后可提交页面修改、模板教程和研究新闻，管理员审核后发布。' : 'Sign in to propose edits, template tutorials and research news for administrator review.'}</Typography><Button component={RouterLink} to="/docs/doc-news-submission">Doc / News Submission →</Button></Box>
  </>;
}
