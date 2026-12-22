import React from 'react';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { eraOf } from '../../pages/paperTemplateDocs';
import { STUDY_NOTES } from '../../pages/studyNotes';
import { sceneDocId } from '../../pages/sceneNotes';
import { facetLabel, parseFacets } from '../../lib/templateFacets';
import { useTemplateLibrary } from '../templates/TemplateLibrary';

/** Where the paper can be read: its DOI, or an address for a book or a report without one. */
export const paperLink = (doc) => (doc.doi ? `https://doi.org/${doc.doi}` : doc.url);

export function PaperCitation({ doc, language }) {
  const zh = language === 'zh';
  return <Box component="section" aria-label={zh ? '完整文章引用' : 'Full paper citation'} sx={{ pl: 2, my: 2.5, borderLeft: 2, borderColor: 'divider' }}>
    <Typography variant="overline" color="text.secondary" sx={{ fontSize: 10, letterSpacing: '0.08em' }}>{zh ? '文章引用' : 'PAPER CITATION'}</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.75 }}>{doc.citation}</Typography>
    <Box component="a" href={paperLink(doc)} target="_blank" rel="noopener noreferrer" sx={{ display: 'inline-block', mt: 0.75, fontSize: 12, color: 'text.secondary', textUnderlineOffset: '3px', overflowWrap: 'anywhere', '&:hover': { color: 'primary.main' } }}>{zh ? '阅读原文' : 'Read the paper'} ↗{doc.doi ? ` · DOI: ${doc.doi}` : ''}</Box>
  </Box>;
}

/** The tags of the study's template, each one opening the matching studies in the library. */
const TAG_KEYS = ['concept', 'modality', 'task', 'setting', 'participants', 'country'];

function StudyTags({ id, language }) {
  const zh = language === 'zh';
  const { templates } = useTemplateLibrary();
  const template = templates.find(t => t.id === id);
  const facets = template ? parseFacets(template.tags) : {};
  const tags = TAG_KEYS.flatMap(key => (facets[key] || []).slice(0, 4).map(value => [key, value]));
  if (!tags.length) return null;
  return <>
    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{zh ? '模板的标签。点一个标签，打开模板库里同类的研究。' : 'The tags of its template. A tag opens the studies in the library that share it.'}</Typography>
    <Stack component="ul" aria-label={zh ? '研究标签' : 'Study tags'} direction="row" flexWrap="wrap" gap={1} sx={{ p: 0, mt: 2, listStyle: 'none' }}>
      {tags.map(([key, value]) => <Box component="li" key={`${key}:${value}`}><Chip clickable component={RouterLink} to={`/templates?${key}=${encodeURIComponent(value)}`} variant="outlined" size="small" label={facetLabel(key, value, zh)} /></Box>)}
    </Stack>
  </>;
}

/** A picture with its caption; a click opens it at full size. */
function StudyFigure({ src, alt, caption }) {
  return <Box component="figure" sx={{ m: 0, my: 2 }}>
    <Box component="a" href={src} target="_blank" rel="noopener noreferrer" sx={{ display: 'block', border: 1, borderColor: 'divider', borderRadius: 2, overflow: 'hidden', bgcolor: 'background.paper' }}>
      <Box component="img" src={src} alt={alt} loading="lazy" sx={{ display: 'block', width: '100%', maxHeight: 620, objectFit: 'contain' }} />
    </Box>
    <Typography component="figcaption" variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, lineHeight: 1.7 }}>{caption}</Typography>
  </Box>;
}

/**
 * A study on the list without a long illustrated guide: why it is on the list,
 * what the study did (with a figure from the paper where its licence allows),
 * and how its template rebuilds it (with a screenshot, tags and links).
 */
export default function StudyPage({ doc, language }) {
  const zh = language === 'zh';
  const era = eraOf(doc.year);
  const notes = STUDY_NOTES[doc.id];
  const heading = { mt: 4 };
  const body = { lineHeight: 1.85, mt: 1 };
  return <>
    <Typography variant="overline" color="primary.main">{facetLabel('scene', doc.scene, zh)} · {zh ? era.zh : era.en}</Typography>
    <Typography component="h1" variant="h4" fontWeight={800} sx={{ mt: 1, mb: 0.5 }}>{doc.name}</Typography>
    <Typography color="text.secondary">{doc.shortCitation}</Typography>
    <Typography component="h2" variant="h6" fontWeight={700} sx={{ mt: 3 }}>{zh ? '为什么重要' : 'Why it matters'}</Typography>
    <Typography sx={{ fontSize: 17, lineHeight: 1.8, mt: 1 }}>{zh ? doc.why.zh : doc.why.en}</Typography>
    <PaperCitation doc={doc} language={language} />
    {notes && <>
      <Typography component="h2" variant="h6" fontWeight={700} sx={heading}>{zh ? '研究是怎么做的' : 'What the study did'}</Typography>
      <Typography sx={body}>{zh ? notes.how.zh : notes.how.en}</Typography>
      {notes.figure && <StudyFigure src={`/docs/studies/${doc.id}-paper.jpg`} alt={zh ? `论文插图：${notes.figure.caption.zh}` : `Figure from the paper: ${notes.figure.caption.en}`}
        caption={zh ? `论文原图（${notes.figure.label}）：${notes.figure.caption.zh} 来源：${doc.shortCitation}，${notes.figure.licence.zh || notes.figure.licence}。` : `From the paper (${notes.figure.label}): ${notes.figure.caption.en} Source: ${doc.shortCitation}, ${notes.figure.licence.en || notes.figure.licence}.`} />}
    </>}
    <Typography component="h2" variant="h6" fontWeight={700} sx={heading}>{zh ? '平台上的模板' : 'The template on SP-Survey'}</Typography>
    {notes && <>
      <Typography sx={body}>{zh ? notes.template.zh : notes.template.en}</Typography>
      <StudyFigure src={`/docs/studies/${doc.id}-template.jpg`} alt={zh ? `模板截图：${doc.name}` : `Template screenshot: ${doc.name}`}
        caption={zh ? '模板截图：参与者在平台上看到的一个画面（模板题目为英文）。点“预览模板”可以从头到尾走一遍。' : 'Template screenshot: one screen as a participant sees it on the platform. "Preview the template" lets you go through all of it.'} />
    </>}
    <StudyTags id={doc.id} language={language} />
    <Stack direction="row" flexWrap="wrap" gap={1.5} sx={{ mt: 3 }}>
      <Button variant="contained" component={RouterLink} to={`/templates?preview=${doc.id}`}>{zh ? '预览模板' : 'Preview the template'}</Button>
      <Button variant="outlined" component={RouterLink} to={`/studio?template=${doc.id}`}>{zh ? '用这个模板' : 'Use this template'}</Button>
      <Button component={RouterLink} to={`/docs/${sceneDocId(doc.scene)}`}>{zh ? `${facetLabel('scene', doc.scene, true)}的其他代表研究 →` : `Other key studies: ${facetLabel('scene', doc.scene, false)} →`}</Button>
    </Stack>
  </>;
}
