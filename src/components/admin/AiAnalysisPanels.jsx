/**
 * "AI 分析面板" on the Results page: pick questions, say what you want to
 * know, get one saved section for them. Single-choice questions among the
 * picks become the groups the others are compared by; a question in the
 * page's own format gets its plan from the model (as in 生成分析); every
 * number is computed by the platform (src/lib/analysisPanels.js), except the
 * last section, which the model writes for what the researcher typed and
 * which says so.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Autocomplete, createFilterOptions, Box, Button, Chip, CircularProgress, Divider, IconButton, TextField, Typography } from '@mui/material';
import { AutoAwesome, ExpandLess, ExpandMore } from '@mui/icons-material';
import { useRegion } from '../../contexts/RegionContext';
import { isChineseLanguage } from '../../lib/uiLanguages';
import { PANEL_ASK, PANEL_MAX_QUESTIONS, PANEL_MAX_SAVED, evaluatePanel, generatePanel, panelQuestions, questionTitle } from '../../lib/analysisPanels';
import { runAnalysisInSandbox } from '../../lib/aiAnalysisSandbox';
import { writeQuestionAnalysis } from '../../lib/agentApi';
import { AiAnalysisBlocks } from './AiQuestionAnalysis';

const failureText = (error, zh) => {
  if (error === 'no answers') return zh ? '这道题还没有回答。' : 'No answers to this question yet.';
  if (error === 'not analysed') return zh ? '这道题没有生成成功，点“重新生成”再试一次。' : 'This question was not analysed. Use "Regenerate" to try again.';
  return zh ? `这道题没有生成成功：${error}` : `This question was not analysed: ${error}`;
};

function SectionTitle({ children }) {
  return <Typography variant="subtitle1" sx={{ fontWeight: 700, mt: 1, mb: 1 }}>{children}</Typography>;
}

/** One saved panel: computed when it is opened, and again when the responses change. */
function PanelView({ panel, questions, rows, people, site, pageHtmlOf, zh, busy, onRegenerate, onRemove, onReverse, expanded, onToggle }) {
  const [state, setState] = useState({ status: 'idle', result: null, error: '' });
  const picked = useMemo(() => panelQuestions(panel, questions, rows), [panel, questions, rows]);
  useEffect(() => {
    if (!expanded) return undefined;
    let cancelled = false;
    setState((prev) => ({ ...prev, status: 'running' }));
    evaluatePanel(panel, { questions, rows, site, pageHtmlOf, runner: runAnalysisInSandbox, zh, people })
      .then((result) => { if (!cancelled) setState({ status: 'done', result, error: '' }); })
      .catch((err) => { if (!cancelled) setState({ status: 'error', result: null, error: err?.message || String(err) }); });
    return () => { cancelled = true; };
  }, [expanded, panel, questions, rows, people, site, pageHtmlOf, zh]);
  const [redo, setRedo] = useState(null);

  const title = picked.picked.length ? picked.picked.map(questionTitle).join(' + ') : (zh ? '题目已不在问卷里' : 'Questions no longer in the survey');
  const result = state.result;
  const askFailure = (panel.failed || []).find((f) => f.name === PANEL_ASK);
  // The pictures the pages showed, for what the model drew from the people's own records (e.g. gaze points).
  const allMedia = useMemo(() => {
    const out = new Map();
    (result?.sections || []).forEach((section) => { if (section.media?.forEach) section.media.forEach((url, name) => { if (!out.has(name)) out.set(name, url); }); });
    return out;
  }, [result]);
  return <Accordion expanded={expanded} onChange={(_, open) => onToggle(open)} disableGutters variant="outlined" data-testid="ai-panel" sx={{ mb: 1.5, '&:before': { display: 'none' } }}>
    <AccordionSummary expandIcon={<ExpandMore />}>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{title}</Typography>
        {panel.ask && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>{panel.ask}</Typography>}
      </Box>
    </AccordionSummary>
    <AccordionDetails>
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
        {picked.groups.length > 0 && <Chip size="small" variant="outlined" label={`${zh ? '分组' : 'Groups'}：${picked.groups.map(questionTitle).join('、')}`} />}
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1, minWidth: 180 }}>
          {panel.extra
            ? (zh ? '除最后一段外，数字都由平台算出，同样的回答每次结果一样。' : 'Except for the last section, every number is computed by the platform: the same responses give the same result.')
            : (zh ? '数字都由平台算出，同样的回答每次结果一样。' : 'Every number is computed by the platform: the same responses give the same result.')}
          {panel.model ? ` · ${zh ? '字段含义由模型读出' : 'fields read by'} ${panel.model}` : ''}
        </Typography>
        <Button size="small" onClick={() => onRegenerate(panel.ask || '')} disabled={busy} data-testid="ai-panel-regenerate">{zh ? '重新生成' : 'Regenerate'}</Button>
        <Button size="small" onClick={() => setRedo(panel.ask || '')} disabled={busy} data-testid="ai-panel-redo">{zh ? '改要求重做' : 'Change the request'}</Button>
        <Button size="small" color="error" onClick={onRemove} disabled={busy} data-testid="ai-panel-remove">{zh ? '删除' : 'Remove'}</Button>
      </Box>
      {redo !== null && <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', mb: 1.5 }} data-testid="ai-panel-redo-box">
        <TextField size="small" fullWidth multiline minRows={1} maxRows={4} value={redo} onChange={(e) => setRedo(e.target.value)} autoFocus
          placeholder={zh ? '想换个看法就写在这里，例如：把每个人骑的路线画在地图上' : 'Say what to show instead, e.g. draw each person\'s route on a map'} inputProps={{ 'data-testid': 'ai-panel-redo-ask' }} />
        <Button size="small" variant="contained" disabled={busy} onClick={() => { onRegenerate(redo.trim()); setRedo(null); }} data-testid="ai-panel-redo-go">{zh ? '重做' : 'Redo'}</Button>
        <Button size="small" onClick={() => setRedo(null)}>{zh ? '取消' : 'Cancel'}</Button>
      </Box>}
      {state.status === 'running' && <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
        <CircularProgress size={18} />
        <Typography variant="body2" color="text.secondary">{zh ? '正在计算…' : 'Computing…'}</Typography>
      </Box>}
      {state.status === 'error' && <Alert severity="warning" sx={{ mb: 2 }}>{state.error}</Alert>}
      {result && <>
        {result.missing.length > 0 && <Alert severity="info" sx={{ mb: 2 }}>
          {zh ? `这些题已不在问卷里，没有算：${result.missing.join('、')}` : `No longer in the survey, left out: ${result.missing.join(', ')}`}
        </Alert>}
        {result.groups.length > 0 && <Box data-testid="ai-panel-groups">
          <SectionTitle>{picked.groups.length ? (zh ? '分组' : 'Groups') : (zh ? '各题的选择' : 'Choices')}</SectionTitle>
          <AiAnalysisBlocks blocks={result.groups} />
        </Box>}
        {result.sections.map((section) => <Box key={section.name} data-testid="ai-panel-section">
          <Divider sx={{ my: 1.5 }} />
          <SectionTitle>{section.title}</SectionTitle>
          {!section.error && section.statements?.length > 0 && <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75, mb: 1.5 }} data-testid="ai-panel-statements">
            <Typography variant="caption" color="text.secondary" sx={{ flexBasis: '100%' }}>
              {zh
                ? '下面是问卷里的原句。哪几句是反着问的由你来定：点一下切换，反着问的会反向计分，结果马上重算。'
                : 'These are the survey\'s own statements. You say which are worded the other way round: click to switch; those are reverse-scored and the results are computed again at once.'}
            </Typography>
            {section.statements.map((item) => <Chip key={item.name} size="small" clickable disabled={busy} data-testid="ai-panel-statement"
              color={item.reverse ? 'primary' : 'default'} variant={item.reverse ? 'filled' : 'outlined'}
              label={`${item.title}${item.reverse ? (zh ? ' · 反向' : ' · reversed') : ''}`}
              onClick={() => onReverse(item.name, !item.reverse)} sx={{ maxWidth: 360 }} />)}
          </Box>}
          {section.error
            ? <Alert severity="warning" sx={{ mb: 2 }}>{failureText(section.error, zh)}</Alert>
            : <AiAnalysisBlocks blocks={section.blocks} media={section.media} />}
        </Box>)}
        {result.cross.length > 0 && <Box data-testid="ai-panel-together">
          <Divider sx={{ my: 1.5 }} />
          <SectionTitle>{zh ? '放在一起看' : 'Together'}</SectionTitle>
          <AiAnalysisBlocks blocks={result.cross} />
        </Box>}
        {result.scale && <Box data-testid="ai-panel-scale">
          <Divider sx={{ my: 1.5 }} />
          <SectionTitle>{result.scale.title}</SectionTitle>
          <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75, mb: 1.5 }}>
            <Typography variant="caption" color="text.secondary">
              {zh ? '哪几题是反着问的（点一下切换，反着问的会反向计分）：' : 'Which statements are worded the other way round (click to switch; those are reverse-scored):'}
            </Typography>
            {result.scale.items.map((item) => <Chip key={item.name} size="small" clickable disabled={busy} data-testid="ai-panel-reverse"
              color={item.reverse ? 'primary' : item.against ? 'warning' : 'default'} variant={item.reverse ? 'filled' : 'outlined'}
              label={`${item.title}${item.reverse ? (zh ? ' · 反向' : ' · reversed') : ''}`}
              onClick={() => onReverse(item.name, !item.reverse)} sx={{ maxWidth: 320 }} />)}
          </Box>
          <AiAnalysisBlocks blocks={result.scale.blocks} />
        </Box>}
        {result.extra && <Box data-testid="ai-panel-ask-answer">
          <Divider sx={{ my: 1.5 }} />
          <SectionTitle>{zh ? '按你写的要求补充' : 'For what you asked'}</SectionTitle>
          <Alert severity="info" sx={{ mb: 1.5 }}>
            {zh
              ? `这一段是${result.extra.model ? ` ${result.extra.model} ` : '模型'}为你写的要求写代码算出来的，平台没有核对这些数字。代码在导出文件里，重要的结论请自己核对。`
              : `This section was computed by code that ${result.extra.model || 'the model'} wrote for your request. The platform has not checked these numbers. The code is in the export: check what matters.`}
          </Alert>
          {result.extra.error
            ? <Alert severity="warning" sx={{ mb: 2 }}>{zh ? `这段代码在现在的回答上没有跑通：${result.extra.error}。点“重新生成”再试一次。` : `The code did not run on the current responses: ${result.extra.error}. Use "Regenerate" to try again.`}</Alert>
            : <AiAnalysisBlocks blocks={result.extra.blocks} media={allMedia} />}
        </Box>}
        {!panel.extra && askFailure && <Alert severity="info" sx={{ mt: 1.5 }} data-testid="ai-panel-ask-failed">
          {zh
            ? '你写的要求没有生成补充分析：上面的结果可能已经回答了它，或者模型没有写出能用的代码。把想知道的事写具体些，再点“重新生成”。'
            : 'Nothing was added for what you asked: the results above may already answer it, or the model wrote no usable code. Say more precisely what you want to know and use "Regenerate".'}
        </Alert>}
      </>}
    </AccordionDetails>
  </Accordion>;
}

/**
 * questions: the survey's answerable questions. rows: the responses in view.
 * panels: saved list. onChange(change) persists `change(list)`.
 */
export default function AiAnalysisPanels({ questions, rows, people = null, site = false, panels, onChange, pageHtmlOf, numberOf = () => null, folded = false, making: makingProp, onMakingChange = null }) {
  // Folded: the box to make a panel starts as one button. With `making` and `onMakingChange`
  // that button lives in the caller's row.
  const [makingOwn, setMakingOwn] = useState(!folded);
  const controlled = typeof onMakingChange === 'function';
  const making = controlled ? Boolean(makingProp) : makingOwn;
  const setMaking = controlled ? onMakingChange : setMakingOwn;
  const { language } = useRegion();
  const zh = isChineseLanguage(language);
  const [picked, setPicked] = useState([]);
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  // Which panels are open: saved panels start folded; a panel just made opens by itself.
  const [open, setOpen] = useState(() => new Set());
  const preview = useMemo(() => panelQuestions({ questions: picked.map((q) => q.name) }, questions, rows), [picked, questions, rows]);
  const full = panels.length >= PANEL_MAX_SAVED;
  const label = (q) => `${numberOf(q.name) ? `${numberOf(q.name)}. ` : ''}${questionTitle(q)}`;
  // Found by its title or by its name in the data.
  const filterOptions = useMemo(() => createFilterOptions({ stringify: (q) => `${questionTitle(q)} ${q.name}` }), []);

  const run = async (names, text, replaceId = '', reverse = null) => {
    setBusy(true);
    setError('');
    try {
      const made = await generatePanel({
        questions, picked: names, rows, site, ask: text, pageHtmlOf, reverse, zh, people,
        request: (body) => writeQuestionAnalysis(body),
        runner: runAnalysisInSandbox,
        onProgress: ({ index, total, question }) => setProgress(zh ? `第 ${index + 1}/${total} 题：${questionTitle(question)}` : `Question ${index + 1} of ${total}: ${questionTitle(question)}`),
      });
      if (!made.ok) {
        setError(made.error === 'no answers'
          ? (zh ? '选的题还没有回答。' : 'The picked questions have no answers yet.')
          : (zh ? `没有生成成功：${made.error}。可以把想知道的事写具体些，再试一次。` : `Not generated: ${made.error}. Say more precisely what you want to know and try again.`));
        return;
      }
      const panel = replaceId ? { ...made.panel, id: replaceId } : made.panel;
      await onChange((list) => (replaceId ? list.map((p) => (p.id === replaceId ? panel : p)) : [panel, ...list].slice(0, PANEL_MAX_SAVED)));
      setOpen((prev) => new Set(prev).add(panel.id));
      if (!replaceId) { setPicked([]); setAsk(''); }
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const remove = async (id) => {
    setBusy(true);
    setError('');
    try { await onChange((list) => list.filter((p) => p.id !== id)); } catch (err) { setError(err?.message || String(err)); } finally { setBusy(false); }
  };

  return <Box data-testid="ai-panels" sx={{ mb: 3 }}>
    {!making && !controlled && <Button size="small" variant="outlined" startIcon={<AutoAwesome />} onClick={() => setMaking(true)} data-testid="ai-panel-open" sx={{ mb: 1.5, textTransform: 'none' }}>
      {zh ? '选几道题一起分析' : 'Pick questions to analyse together'}
    </Button>}
    <Box sx={{ display: making ? 'block' : 'none', p: 1.5, mb: 1.5, border: '1px dashed', borderColor: 'primary.light', borderRadius: 1, bgcolor: 'background.paper' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
        <AutoAwesome fontSize="small" color="primary" />
        <Typography variant="subtitle2" sx={{ fontWeight: 700, flex: 1 }}>{zh ? 'AI 分析面板' : 'AI analysis panels'}</Typography>
        {folded && <IconButton size="small" aria-label={zh ? '收起' : 'Fold'} disabled={busy} onClick={() => setMaking(false)} data-testid="ai-panel-fold"><ExpandLess /></IconButton>}
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {zh
          ? '选几道题一起分析。选进来的单选题（如性别、实验条件）会用来分组，比较其他题；几道题用了同样的图片，会按图片放在一起比；几道同样分值的打分题会合成一个量表得分。可以换不同的题生成多个面板。'
          : 'Pick questions to analyse together. Single-choice questions among them (gender, condition) become groups the others are compared by; questions that use the same images are put side by side per image; rating statements on the same range are also put together as one scale score. Make as many panels as you need.'}
      </Typography>
      <Autocomplete multiple size="small" disabled={busy} options={questions} value={picked}
        onChange={(_, value) => setPicked(value.slice(0, PANEL_MAX_QUESTIONS))}
        getOptionLabel={label} isOptionEqualToValue={(a, b) => a.name === b.name} filterOptions={filterOptions}
        getOptionDisabled={() => picked.length >= PANEL_MAX_QUESTIONS}
        renderInput={(params) => <TextField {...params} placeholder={picked.length ? '' : (zh ? `选题目（最多 ${PANEL_MAX_QUESTIONS} 道）` : `Pick questions (up to ${PANEL_MAX_QUESTIONS})`)} inputProps={{ ...params.inputProps, 'data-testid': 'ai-panel-pick' }} />}
        sx={{ mb: 1 }} />
      {picked.length > 0 && <Typography variant="caption" color="text.secondary" data-testid="ai-panel-roles" sx={{ display: 'block', mb: 1 }}>
        {preview.groups.length > 0 && `${zh ? '用来分组' : 'Groups'}：${preview.groups.map(questionTitle).join('、')}　`}
        {preview.outcomes.length > 0 && `${zh ? '要分析' : 'Analysed'}：${preview.outcomes.map(questionTitle).join('、')}`}
        {!preview.outcomes.length && (preview.crossOnly.length > 1
          ? (zh ? '都是选择题：列出各题人数，并两两交叉。' : 'All are choice questions: counts for each, and each pair against each other.')
          : (zh ? '只选了一道选择题：列出各选项人数。再选一道题可以按它分组比较。' : 'One choice question: counts per option. Pick another question to compare by it.'))}
      </Typography>}
      <TextField size="small" fullWidth multiline minRows={1} maxRows={4} value={ask} disabled={busy} onChange={(e) => setAsk(e.target.value)}
        placeholder={zh ? '想知道什么（可选，AI 会为这句话补一段分析），例如：年龄越大，舒适度评分是不是越低' : 'What do you want to know (optional; the AI adds a section for it), e.g. do older people rate comfort lower'}
        inputProps={{ 'data-testid': 'ai-panel-ask' }} sx={{ mb: 1 }} />
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
        <Button size="small" variant="contained" startIcon={<AutoAwesome />} disabled={busy || !picked.length || full || !(rows.length || people?.length)} data-testid="ai-panel-generate"
          onClick={() => run(picked.map((q) => q.name), ask.trim())}>
          {zh ? '生成分析面板' : 'Generate panel'}
        </Button>
        {busy && <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <CircularProgress size={16} />
          <Typography variant="caption" color="text.secondary">{progress || (zh ? '正在生成…' : 'Generating…')}</Typography>
        </Box>}
        {full && <Typography variant="caption" color="text.secondary">{zh ? `最多保存 ${PANEL_MAX_SAVED} 个面板，先删掉一个再生成。` : `Up to ${PANEL_MAX_SAVED} panels are kept: remove one first.`}</Typography>}
      </Box>
      {error && <Alert severity="warning" sx={{ mt: 1.5 }} data-testid="ai-panel-error">{error}</Alert>}
    </Box>
    {panels.map((panel) => <PanelView key={`${panel.id}-${panel.createdAt}`} panel={panel} questions={questions} rows={rows} people={people} site={site} pageHtmlOf={pageHtmlOf} zh={zh} busy={busy}
      expanded={open.has(panel.id)} onToggle={(on) => setOpen((prev) => { const next = new Set(prev); if (on) next.add(panel.id); else next.delete(panel.id); return next; })}
      onRegenerate={(text) => run(panel.questions, text, panel.id, panel.reverse || null)} onRemove={() => remove(panel.id)}
      onReverse={(name, on) => Promise.resolve(onChange((list) => list.map((p) => (p.id === panel.id ? { ...p, reverse: { ...(p.reverse || {}), [name]: on } } : p)))).catch((err) => setError(err?.message || String(err)))} />)}
  </Box>;
}
