import React from 'react';
import { Box, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { CONCEPT_GROUPS, FACET_DIMENSIONS, facetCounts, facetLabel } from '../../lib/templateFacets';
import { useTemplateLibrary } from '../templates/TemplateLibrary';
import { FILTER_DIMENSIONS, filterTemplates } from '../../pages/TemplatesPage';
import { RelatedDocs, textOf } from './DocsTopicArticle';

const p = (en, zh) => ({ en, zh });

/**
 * The tag categories in reading order: the question each one answers and a
 * line on how to read it. Values and their names come from the shared
 * vocabulary (src/lib/templateFacets.js), counts from the live template library.
 */
export const TAG_CATEGORIES = [
  { key: 'scene', question: p('What kind of place is it?', '是什么样的地方？'), note: p('The place the study is about. SP-Wiki orders its research line by this tag.', '研究针对的场所。SP-Wiki 的研究脉络就按这个标签来分。') },
  { key: 'concept', question: p('What do participants judge or feel?', '参与者判断或感受什么？'), note: p('A study often carries three or four of these. They are sorted into six groups.', '一项研究常常同时有三四个，分成六组。') },
  { key: 'modality', question: p('What are participants shown or played?', '给参与者看什么、听什么？'), note: p('The material itself: street view images, photographs taken on site, rendered or edited pictures, video, sound, or a map.', '指材料本身：街景图片、实地拍的照片、效果图或改过的图、视频、声音，或地图。') },
  { key: 'task', question: p('How do participants answer?', '参与者怎么回答？'), note: p('The answer format decides how results are scored.', '回答的形式决定了结果怎么计分。'), methods: [
    { tag: 'pairwise', docs: ['q-score', 'trueskill'] },
    { tag: 'rating', docs: ['icc'] },
    { label: p('Any task', '所有回答方式'), docs: ['question-types', 'choosing-analysis'] },
  ] },
  { key: 'setting', question: p('Where does the study take place?', '研究在哪里做？'), note: p('Online on the participant’s own device, in a laboratory, in virtual reality, or on site.', '在参与者自己的设备上线上完成、在实验室、在虚拟现实里，或在现场。') },
  { key: 'participants', question: p('Who takes part?', '谁来参加？'), note: p('The kind of people, not how many.', '指人群类型，不是人数。') },
  { key: 'sample', question: p('How many people took part?', '有多少人参加？'), note: p('People, not images. Five bands.', '数的是人，不是图片。分五档。') },
  { key: 'country', question: p('Where was the experiment run?', '实验在哪个国家或地区做？'), note: p('Where participants took part, as the paper states it. It is not where the pictures were taken, and it is left empty when the paper does not say. The twelve most common are listed.', '指参与者在哪里参加，以论文原文为准；不是图片的拍摄地，论文没写就留空。这里列出最常见的十二个。'), top: 12 },
];

const dimension = key => FACET_DIMENSIONS.find(d => d.key === key);

function TagChip({ dimensionKey, value, count, zh, loaded }) {
  const label = facetLabel(dimensionKey, value, zh);
  const linked = FILTER_DIMENSIONS.includes(dimensionKey) && (!loaded || count > 0);
  const style = { display: 'inline-flex', alignItems: 'baseline', gap: 0.75, px: 1.5, py: 0.6, borderRadius: 999, border: 1, borderColor: 'divider', bgcolor: 'background.paper', fontSize: 14, lineHeight: 1.5, color: loaded && !count ? 'text.disabled' : 'text.primary', textDecoration: 'none', ...(linked ? { '&:hover': { borderColor: 'primary.main', color: 'primary.main' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } } : {}) };
  const body = <>{label}{loaded && <Box component="span" sx={{ fontSize: 12, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{count}</Box>}</>;
  return <Box component="li" sx={{ listStyle: 'none' }}>{linked
    ? <Box component={RouterLink} to={`/templates?${dimensionKey}=${encodeURIComponent(value)}`} aria-label={zh ? `${label}：在模板库里看这 ${loaded ? count : ''} 项研究` : `${label}: open ${loaded ? count : 'the'} studies in the template library`} sx={style}>{body}</Box>
    : <Box component="span" sx={style}>{body}</Box>}</Box>;
}

function ChipRow({ children }) {
  return <Box component="ul" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, p: 0, my: 1.5 }}>{children}</Box>;
}

export default function DocsTagsPage({ topic, language }) {
  const zh = language === 'zh';
  const { templates, loading } = useTemplateLibrary();
  const papers = filterTemplates(templates, { source: 'paper' });
  const loaded = papers.length > 0;
  const counts = key => new Map(facetCounts(papers, key));
  return <>
    <Typography variant="overline" color="text.secondary">{zh ? '标签与方法' : 'TAGS & METHODS'}</Typography>
    <Typography component="h1" sx={{ fontSize: { xs: 30, md: 44 }, fontWeight: 800, letterSpacing: '-.035em', lineHeight: 1.2, mt: 1, mb: 2 }}>{textOf(topic.title, language)}</Typography>
    <Typography sx={{ fontSize: 18, lineHeight: 1.8, color: 'text.secondary', mb: 1 }}>{textOf(topic.summary, language)}</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.8 }}>{loaded
      ? (zh ? `数字是模板库里带这个标签的论文复现模板数量，共 ${papers.length} 个，随模板库实时更新。一项研究可以有同一类里的多个标签。` : `Each number is how many of the ${papers.length} paper-replication templates carry the tag. It follows the library as it grows. A study can carry several tags of one kind.`)
      : loading ? (zh ? '正在读取模板库里的数量…' : 'Reading the numbers from the template library…')
        : (zh ? '暂时读不到模板库的数量，标签本身仍然可以点开。' : 'The numbers could not be read from the template library just now. The tags still open.')}</Typography>
    {TAG_CATEGORIES.map((category, index) => {
      const d = dimension(category.key);
      const count = counts(category.key);
      const values = d.open ? [...count.keys()].slice(0, category.top || 12) : d.values.map(v => v.id);
      const chip = value => <TagChip key={value} dimensionKey={category.key} value={value} count={count.get(value) || 0} zh={zh} loaded={loaded} />;
      return <Box component="section" key={category.key} id={category.key} sx={{ scrollMarginTop: 96, borderTop: 1, borderColor: 'divider', pt: 3, mt: 3 }}>
        <Typography variant="overline" color="text.secondary">0{index + 1} · {zh ? d.zh : d.en}</Typography>
        <Typography component="h2" variant="h5" fontWeight={700} sx={{ mb: 1 }}>{textOf(category.question, language)}</Typography>
        <Typography sx={{ lineHeight: 1.9, color: 'text.secondary' }}>{textOf(category.note, language)}</Typography>
        {category.key === 'concept'
          ? CONCEPT_GROUPS.map(group => <Box key={group.id} sx={{ mt: 2 }}>
            <Typography variant="subtitle2" fontWeight={700}>{zh ? group.zh : group.en}</Typography>
            <ChipRow>{d.values.filter(v => v.group === group.id).map(v => chip(v.id))}</ChipRow>
          </Box>)
          : values.length > 0 && <ChipRow>{values.map(chip)}</ChipRow>}
        {category.methods && <Box sx={{ p: 2, mt: 1, bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 2 }}>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>{zh ? '这种题怎么算分' : 'How this kind of answer is scored'}</Typography>
          {category.methods.map(row => <Typography key={row.docs.join()} variant="body2" sx={{ lineHeight: 2 }}>{row.tag ? facetLabel('task', row.tag, zh) : textOf(row.label, language)}{zh ? '：' : ': '}{row.docs.map((id, i) => <React.Fragment key={id}>{i > 0 && (zh ? '、' : ', ')}<Box component={RouterLink} to={`/docs/${id}`} sx={{ color: 'primary.main', textUnderlineOffset: '3px' }}>{textOf(METHOD_NAMES[id], language)}</Box></React.Fragment>)}</Typography>)}
        </Box>}
      </Box>;
    })}
    <RelatedDocs ids={topic.related} language={language} />
  </>;
}

const METHOD_NAMES = {
  'q-score': p('Q-score', 'Q-score'),
  trueskill: p('TrueSkill', 'TrueSkill'),
  icc: p('ICC, rater agreement', 'ICC 评分者一致性'),
  'question-types': p('Choose a question type', '怎么选题型'),
  'choosing-analysis': p('Choose and report an analysis', '怎么选择并报告分析方法'),
};
