import React from 'react';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { DOC_ERAS, DOC_SCENES, PAPER_TEMPLATE_DOCS, eraOf } from '../../pages/paperTemplateDocs';
import { RESEARCH_GUIDES } from '../../pages/researchGuides';
import { STUDY_NOTES } from '../../pages/studyNotes';
import { SCENE_NOTES, sceneDocId } from '../../pages/sceneNotes';
import { facetCounts, facetLabel } from '../../lib/templateFacets';
import { useTemplateLibrary } from '../templates/TemplateLibrary';
import { filterTemplates } from '../../pages/TemplatesPage';
import { cardStyle } from './DocsTopicArticle';

/** The picture on a study card: the template screenshot, or the guide's preview picture. */
export const studyThumb = (id) => (STUDY_NOTES[id] ? `/docs/studies/${id}-template.jpg` : `/docs/research/${id}-preview.png`);

/** What the library's studies of this scene most often measure, show and ask; each chip opens them. */
const COMMON = [
  { key: 'concept', en: 'What participants judge', zh: '参与者判断什么' },
  { key: 'modality', en: 'What they are shown', zh: '给他们看什么' },
  { key: 'task', en: 'How they answer', zh: '他们怎么回答' },
];

function CommonTags({ scene, zh }) {
  const { templates } = useTemplateLibrary();
  const inScene = filterTemplates(templates, { source: 'paper', scene });
  if (!inScene.length) return null;
  return <Box component="section" sx={{ mt: 5 }}>
    <Typography component="h2" variant="h5" fontWeight={750}>{zh ? '模板库里这类研究通常怎么做' : 'How studies of this scene are usually run'}</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.8, mt: 1 }}>{zh
      ? `模板库里有 ${inScene.length} 个这类场景的论文复现模板。下面是它们最常见的标签，数字是模板数量，点一个标签打开对应的模板。`
      : `The library holds ${inScene.length} paper-replication templates of this scene. These are their most common tags with the number of templates; a tag opens them.`}</Typography>
    {COMMON.map(row => <Box key={row.key} sx={{ mt: 2 }}>
      <Typography variant="body2" fontWeight={650}>{zh ? row.zh : row.en}</Typography>
      <Stack component="ul" direction="row" flexWrap="wrap" gap={1} sx={{ p: 0, mt: 1, listStyle: 'none' }}>
        {facetCounts(inScene, row.key).slice(0, 6).map(([value, count]) => <Box component="li" key={value}>
          <Chip clickable component={RouterLink} to={`/templates?scene=${scene}&${row.key}=${encodeURIComponent(value)}`} variant="outlined" size="small" label={`${facetLabel(row.key, value, zh)} ${count}`} />
        </Box>)}
      </Stack>
    </Box>)}
    <Button component={RouterLink} to={`/templates?scene=${scene}`} variant="outlined" sx={{ mt: 2.5 }}>{zh ? `打开这 ${inScene.length} 个模板 →` : `Open these ${inScene.length} templates →`}</Button>
  </Box>;
}

/**
 * One scene of the research line: what researchers ask about this kind of
 * place, then its key studies stage by stage with a paragraph that connects
 * them, and what the library's studies of the scene most often do.
 */
export default function ScenePage({ scene, language }) {
  const zh = language === 'zh';
  const t = value => (zh ? value.zh : value.en);
  const notes = SCENE_NOTES[scene];
  const studies = PAPER_TEMPLATE_DOCS.filter(d => d.scene === scene);
  const others = DOC_SCENES.filter(s => s !== scene);
  return <>
    <Typography variant="overline" color="primary.main">{zh ? '研究脉络' : 'RESEARCH LINE'}</Typography>
    <Typography component="h1" sx={{ fontSize: { xs: 30, md: 44 }, fontWeight: 800, letterSpacing: '-.035em', lineHeight: 1.2, mt: 1, mb: 2 }}>{facetLabel('scene', scene, zh)}</Typography>
    <Typography sx={{ fontSize: 18, lineHeight: 1.85, color: 'text.secondary' }}>{t(notes.lead)}</Typography>
    <Stack direction="row" flexWrap="wrap" gap={1} sx={{ my: 3 }}>
      <Chip color="primary" variant="outlined" label={zh ? `${studies.length} 项代表研究` : `${studies.length} key studies`} />
      <Chip variant="outlined" label={`${studies[0].year}–${studies[studies.length - 1].year}`} />
    </Stack>
    {DOC_ERAS.map(era => {
      const inEra = studies.filter(d => eraOf(d.year) === era);
      if (!inEra.length) return null;
      return <Box component="section" key={era.id} id={era.id} sx={{ mt: 5, scrollMarginTop: 96 }}>
        <Typography component="h2" variant="h5" fontWeight={750}>{zh ? era.zh : era.en}</Typography>
        <Typography sx={{ lineHeight: 1.9, mt: 1.5 }}>{t(notes.eras[era.id])}</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, mt: 2.5 }}>
          {inEra.map(doc => <Box key={doc.id} component={RouterLink} to={`/docs/${doc.id}`} sx={{ ...cardStyle, p: 0, overflow: 'hidden', display: 'block' }}>
            <Box component="img" src={studyThumb(doc.id)} alt="" loading="lazy" sx={{ display: 'block', width: '100%', height: 170, objectFit: 'cover', objectPosition: 'top', borderBottom: 1, borderColor: 'divider', bgcolor: 'action.hover' }} />
            <Box sx={{ p: 2 }}>
              <Typography variant="caption" color="text.secondary">{doc.shortCitation}{RESEARCH_GUIDES[doc.id] ? (zh ? ' · 图文详解' : ' · Illustrated guide') : ''}</Typography>
              <Typography component="h3" sx={{ fontSize: 17, fontWeight: 700, mt: 0.25 }}>{doc.name}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.75, mt: 0.75 }}>{t(doc.why)}</Typography>
            </Box>
          </Box>)}
        </Box>
      </Box>;
    })}
    <Box component="section" sx={{ mt: 5, p: 2.5, border: 1, borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper' }}>
      <Typography component="h2" variant="h6" fontWeight={700}>{zh ? '自己做这类研究时' : 'When you plan a study of this scene'}</Typography>
      <Typography sx={{ lineHeight: 1.85, mt: 1 }}>{t(notes.takeaway)}</Typography>
    </Box>
    <CommonTags scene={scene} zh={zh} />
    <Box sx={{ mt: 5, pt: 3, borderTop: 1, borderColor: 'divider' }}>
      <Typography component="h2" variant="h6" fontWeight={700}>{zh ? '其他场景' : 'Other scenes'}</Typography>
      <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mt: 1 }}>
        {others.map(s => <Button key={s} component={RouterLink} to={`/docs/${sceneDocId(s)}`}>{facetLabel('scene', s, zh)} →</Button>)}
        <Button component={RouterLink} to="/docs/research-timeline">{zh ? '研究脉络总览 →' : 'The whole research line →'}</Button>
      </Stack>
    </Box>
  </>;
}
