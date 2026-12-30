import ChoiceOutcomeSummary from './ChoiceOutcomeSummary';
import { isChineseLanguage, uiPair } from '../../lib/uiLanguages';
import { readAllResponsePages } from '../../lib/responsePagination';
import { recordedRevisionSelection, recordedSurveyConfig, revisionNewestVersion, revisionVersionLabels, severalVersions, togetherVersions, withLiveTitles } from '../../lib/recordedSurvey';
import { responseWithinDateRange } from '../../lib/responseIdentity';
import { dimensionDisplayName, sliderScale } from '../../lib/sliderScale';
import { allocationStatus } from '../../lib/allocationStats';
import { mediaIdentityKey, mediaUploadName, resolveMediaAnswerKey, stimulusUnitKey, stimulusUnitLabel, stimulusUnitLabels } from '../../lib/mediaIdentity';
import { linkSameScreenMedia } from '../../lib/sameScreenMedia';
import { questionTitleMap } from '../../lib/pairwiseRecords';
import { countOwnerResponses, createResponseLoadSession, fetchAdminResponsePage, fetchOwnerResponsePage } from '../../lib/adminResults';
import React, { useState, useEffect, useMemo, useCallback, useContext, useRef } from 'react';
import { Box, Typography, Paper, Card, CardContent, Button, IconButton, Chip, CircularProgress, Alert, Divider, Tooltip, Grid, Table, TableBody, TableCell, TableContainer, TablePagination, TableHead, TableRow, Collapse, TextField, InputAdornment, Switch, FormControlLabel, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, Tabs, Tab } from '@mui/material';
import { Refresh, Download, Assessment, ExpandMore, ExpandLess, Search, QuestionAnswer, Image as ImageIcon, TextFields, Star, CheckBox, RadioButtonChecked, LinearScale, TableChart, VerifiedUser, Description, DeleteOutline, InfoOutlined } from '@mui/icons-material';
import { supabase as platformSupabase } from '../../lib/supabase';
import AnnotationAnalysis from './AnnotationAnalysis';
import { getPresetSkill } from '../../lib/presetSkills';
import { ImageResolverContext } from './imageResolverContext';
import { summarizeQuality, QUALITY_FLAG_LABELS, attentionCheckQuestionStats } from '../../lib/quality';
import { isTestFill, rowCountsForQuestion, rowIsResult } from '../../lib/practiceRows';
import { isPreviewFill } from '../../lib/previewFills';
import { ALL_VERSIONS, mergeVersionRows } from '../../lib/mergedVersions';
import { computeQuestionIrr } from '../../lib/reliability';
import { expandQuestionAnswerUnits, normalizeBooleanAnswer } from '../../lib/responseAnswerUnits';
import { siteMatchLevel } from '../../lib/spSite';
import { SP_SITE_REQUESTS_KEY, SP_SITE_STATE_KEY } from '../SpSiteSurvey';
import { supportsTrialCount } from '../../lib/questionTypeConstraints';
import { computeTrueSkillFromMatches, matchesFromOrderedRanking, attachMatchCategory, splitsTrueSkillByCategory, trueSkillBoards } from '../../lib/trueskill';
import { average, pct, stdDev, wilsonCI } from '../../lib/stats';
import { useL } from '../studio/studioUi';
import { computeBordaScores, kendallW, interpretKendallW, topNRanking, rankCountOf } from '../../lib/rankingStats';
import { wordFrequency, textLengthStats } from '../../lib/textStats';
import { createAnalysisScope, defaultAnalysisTimezone } from '../../lib/analysisScope';
import { rowMatchesDemographicFilters, listStudyAreas, resolveEvaluativeMapPair } from '../../lib/mapAnnotation';
import DemographicFilterBar from './DemographicFilterBar';
import GeographicEvaluativePanel, { AnalysisProgressBar, useGeographicEvaluativeMaps } from './GeographicEvaluativePanel';
import { computeResultsOverview } from '../../lib/resultsWorkbench';
import { createResultsReport, deleteResultsReport, readResultsReport, reportStaleness, writeResultsReport } from '../../lib/resultsReportStore';
import { ResultsFilterForm, ResultsFilterShell, ResultsReportCard, ResultsScopeChips, ResultsToolbar, ResultsVersionSwitch, ResultsPillToggle, ResultsViewTabs } from './ResultsWorkbenchChrome';
import useMediaQuery from '@mui/material/useMediaQuery';
import { buildResponsesWideCsv, downloadResponsesWideCsv } from '../../lib/responsesWideExport';
import { collectShownStimuli, downloadQuestionExportZip, downloadResultsExportZip, downloadSiteResultsZip, downloadDataQualityCsv } from '../../lib/questionSummaryExport';
import { methodsFacts } from '../../lib/journalMethods';
import { DensityHistogramChart, DescriptiveStatsLine, SemanticProfileChart, WordFrequencyChart } from './analysisCharts';
import { getPresetSkillAnalysis } from './skillAnalysis';
import { TrueSkillMuChart, TrueSkillTable, TrueSkillBoardStack, TRUESKILL_SORT_COLUMNS, RANKING_EXTRA_COLUMNS } from './trueSkillAnalysisUi';
import { enrichSkillAnswers, buildResponseMediaUrlMap, buildShownIdUrlMap, stripSkillAnswerContext, formatSkillAnswerForDisplay, filterAnswersForSkill, imageStimulusKey, mediaFilenameKey } from '../../lib/skillMediaUtils';
import SkillArchetypeFieldSummary from './SkillArchetypeFieldSummary';
import { ARCHETYPE_SKILL_RESULT_TYPES, canonicalizeSkillResultType, checkAnswerAgainstResultSchema } from '../../lib/skillResultTypes';
import { getSkillById } from '../../lib/skillManager';
import { deleteSurveyResponse, responseRecordKey } from '../../lib/surveyResponses';
import { AdminPageHeader } from './AdminPageLayout';
import { useRegion } from '../../contexts/RegionContext';
import PaperMethodsPanel, { PairwiseAnalysis } from './PaperMethodsPanel';
import ConditionWordingSummary from './ConditionWordingSummary';
import { tf } from '../../contexts/adminI18n';
import AiQuestionAnalysis, { PlatformSummaryBlocks } from './AiQuestionAnalysis';

import AiAnalysisPanels from './AiAnalysisPanels';
import StudyProgressSection, { useStudyProgress } from './StudyProgressSection';
import { ParticipantFilesContext } from './ProgressBlocks';
import { studySavesProgress } from '../../lib/participantServices';
import { inProgressRows, progressExportFiles } from '../../lib/studyProgress';
import { plainSurveyTexts } from '../../lib/surveyTexts';
import PerImageAnswers from './PerImageAnswers';
import { aiAnalysisExportFiles, buildAnalysisRecords, companionPairwiseBlock, computeAnalysisBlocks, evaluateAnalysis, readSavedAnalyses } from '../../lib/aiQuestionAnalysis';
import { runAnalysisInSandbox } from '../../lib/aiAnalysisSandbox';
import { saveAnalysisPanels, saveQuestionAnalysis } from '../../lib/aiQuestionAnalysisStore';
import { evaluatePanel, panelExportFiles, readSavedPanels } from '../../lib/analysisPanels';
import DatasetPackageDialog from './DatasetPackageDialog';
import FigureDownloadButton from './FigureDownloadButton';
import { figureSvgFiles, figureZipFiles, figuresForSurvey } from '../../lib/journalFigures';
import { downloadZip } from '../../lib/zipDownload';
import SiliconAgreementCard from './SiliconAgreementCard';
import SpBenchTaskCard from './SpBenchTaskCard';
import VariantContrastCard from './VariantContrastCard';
import CitePlatformButton from './CitePlatformButton';
import { recordUserStep } from '../../lib/userSteps';
import { answeredYes, collectStimuli, downloadDatasetPackage, fetchStimulusFiles, freeTextQuestionNames, reuseConsentQuestions } from '../../lib/datasetPackage';
import { saveDatasetRelease } from '../../lib/datasetReleaseStore';
import { adaptResponsesForSkillField, adaptSkillAnswerEntries, skillFieldNativeQuestion } from '../../lib/skillNativeAdapter.mjs';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const NO_EXTRA_MEDIA = new Map();
const RATING_COLORS = ['#f44336', '#ff9800', '#ffc107', '#8bc34a', '#4caf50'];

/** One colour per scale point, spread over the red→green stops, for scales of any length. */
export function ratingColors(count) {
  const n = Math.max(1, Math.floor(count) || 1);
  if (n === 1) return [RATING_COLORS[RATING_COLORS.length - 1]];
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  return Array.from({ length: n }, (_, i) => {
    const pos = (i / (n - 1)) * (RATING_COLORS.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(RATING_COLORS.length - 1, lo + 1);
    const f = pos - lo;
    const a = hex(RATING_COLORS[lo]);
    const b = hex(RATING_COLORS[hi]);
    return `#${a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, '0')).join('')}`;
  });
}

function plainLabel(value) {
  if (value == null) return '';
  if (typeof value === 'object') return String(value.en || value.default || Object.values(value)[0] || '');
  return String(value);
}

/** The label of one scale point: the number, with the question's own end label at the two ends. */
export function ratingPointLabel(score, { rateMin = 1, rateMax = 5, minLabel = '', maxLabel = '' } = {}) {
  const n = Number(score);
  const end = n === Number(rateMin) ? plainLabel(minLabel) : n === Number(rateMax) ? plainLabel(maxLabel) : '';
  return end ? `${score} · ${end}` : String(score);
}
const BAR_COLORS = ['#1976d2', '#2196f3', '#0288d1', '#0097a7', '#00838f', '#388e3c', '#689f38', '#f57c00', '#e64a19', '#7b1fa2'];
/** High-contrast palette for matrix stacked distributions (avoid similar blues). */
const MATRIX_DIST_COLORS = ['#1565c0', '#c62828', '#2e7d32', '#f9a825', '#6a1b9a', '#00838f', '#ef6c00', '#ad1457', '#4527a0', '#558b2f'];
function matrixDistColor(index) {
  return MATRIX_DIST_COLORS[index % MATRIX_DIST_COLORS.length];
}
function columnKeysAreNumeric(colKeys) {
  return (colKeys || []).length > 0 && colKeys.every(c => c !== '' && c != null && !Number.isNaN(Number(c)));
}

/** Weighted mean from column-value → count map when column keys are numeric. */
function meanFromColumnCounts(cols, colKeys) {
  let sum = 0;
  let n = 0;
  (colKeys || []).forEach(c => {
    const count = cols?.[c] || 0;
    if (!count) return;
    sum += Number(c) * count;
    n += count;
  });
  return n > 0 ? sum / n : null;
}

/** Questions that show content only — excluded from coverage stats. */
const DISPLAY_ONLY_QUESTION_TYPES = new Set(['expression',
// Text Instruction
'image', 'html', 'mediadisplay']);
function isDisplayOnlyQuestion(question) {
  return DISPLAY_ONLY_QUESTION_TYPES.has(question?.type);
}
function isAnswerableQuestion(question) {
  return !!question?.name && !isDisplayOnlyQuestion(question);
}

/**
 * Responses that count toward a question's completion denominator / analysis pool.
 * Full survey submissions count for every question (a test fill on sample images
 * too, once practice rows are included); researcher practice rows only count for
 * the single question they practiced. See practiceRows.js.
 */
export function responsesEligibleForQuestion(questionName, responses) {
  return (responses || []).filter(row => rowCountsForQuestion(row, questionName));
}

// Collect answers for a question from all responses.
// Multi-trial → one analysis unit per answered trial (paired with that trial's media).
// Single-answer → one unit (legacy + enriched).
export function collectAnswers(questionName, responses) {
  const result = [];
  for (const row of responsesEligibleForQuestion(questionName, responses)) {
    result.push(...expandQuestionAnswerUnits(row, questionName, {
      requireAnswer: true
    }));
  }
  return result;
}

/** Collect shown_media even when there is no answer (e.g. mediadisplay). */
export function collectShownMedia(questionName, responses) {
  const result = [];
  for (const row of responsesEligibleForQuestion(questionName, responses)) {
    result.push(...expandQuestionAnswerUnits(row, questionName, {
      requireAnswer: false
    }));
  }
  return result;
}

/**
 * One canonical input contract for QuestionCard. Results Analysis and
 * Researcher Practice both use this so answer units, denominators, Skill
 * adapters, media context, and per-question exports cannot drift.
 */
export function buildQuestionCardProps(question, responses, {
  questionNumber = null,
  surveyConfig = null,
  exportResponses = responses
} = {}) {
  if (!question?.name) return null;
  const pool = responsesEligibleForQuestion(question.name, responses);
  const answers = question.type === 'mediadisplay' ? collectShownMedia(question.name, responses) : collectAnswers(question.name, responses);
  return {
    question: {
      ...question,
      _allResponses: pool
    },
    answers,
    totalResponses: pool.length,
    questionNumber,
    allResponses: pool,
    exportResponses,
    surveyConfig
  };
}

// Frequency map: { choice: count }
function frequencyMap(answers, getValue) {
  const freq = {};
  for (const {
    answer
  } of answers) {
    const vals = Array.isArray(answer) ? answer : [answer];
    for (const v of vals) {
      const key = getValue ? getValue(v) : String(v);
      freq[key] = (freq[key] || 0) + 1;
    }
  }
  return freq;
}
function imageKeyFromShown(entry) {
  return mediaIdentityKey(entry);
}
function resolveImageChoiceKey(value, shownImages) {
  return resolveMediaAnswerKey(value, shownImages);
}
function resolveImageChoiceUrl(value, shownImages) {
  if (value == null || value === '') return null;
  const str = String(value);
  const match = str.match(/^(?:image|media)_(\d+)$/);
  if (match && Array.isArray(shownImages) && shownImages.length) {
    const img = shownImages[Number(match[1])];
    if (img == null) return null;
    return typeof img === 'string' ? img : img.url || img.name || null;
  }
  if (str.startsWith('http') || str.startsWith('/')) return str;
  const fromShown = (shownImages || []).find(s => imageKeyFromShown(s) === imageKeyFromShown(str));
  if (fromShown) return typeof fromShown === 'string' ? fromShown : fromShown.url || null;
  return str;
}
function typeIcon(type) {
  const icons = {
    rating: <Star fontSize="small" />,
    text: <TextFields fontSize="small" />,
    comment: <TextFields fontSize="small" />,
    radiogroup: <RadioButtonChecked fontSize="small" />,
    checkbox: <CheckBox fontSize="small" />,
    dropdown: <RadioButtonChecked fontSize="small" />,
    boolean: <CheckBox fontSize="small" />,
    matrix: <TableChart fontSize="small" />,
    image_rating: <ImageIcon fontSize="small" />,
    image_ranking: <ImageIcon fontSize="small" />,
    image_boolean: <ImageIcon fontSize="small" />,
    image_matrix: <ImageIcon fontSize="small" />,
    slidergroup: <LinearScale fontSize="small" />,
    imageslidergroup: <ImageIcon fontSize="small" />,
    imagepointallocation: <ImageIcon fontSize="small" />
  };
  return icons[type] || <QuestionAnswer fontSize="small" />;
}
function HorizontalBar({
  label,
  count,
  total,
  color,
  index
}) {
  const width = pct(count, total);
  return <Box sx={{
    mb: 1
  }}>
      <Box sx={{
      display: 'flex',
      justifyContent: 'space-between',
      mb: 0.3
    }}>
        <Typography variant="body2" sx={{
        maxWidth: '60%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap'
      }}>
          {label}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {count} ({width}%)
        </Typography>
      </Box>
      <Box sx={{
      height: 14,
      bgcolor: 'grey.100',
      borderRadius: 1,
      overflow: 'hidden'
    }}>
        <Box sx={{
        height: '100%',
        width: `${width}%`,
        bgcolor: color || BAR_COLORS[index % BAR_COLORS.length],
        borderRadius: 1,
        transition: 'width 0.6s ease'
      }} />
      </Box>
    </Box>;
}
function RatingDistribution({
  answers,
  rateMin = 1,
  rateMax = 5,
  minLabel = '',
  maxLabel = ''
}) {
  const nums = answers.map(a => Number(a.answer)).filter(n => !isNaN(n));
  const avg = average(nums);
  const freq = {};
  for (let i = rateMin; i <= rateMax; i++) freq[i] = 0;
  nums.forEach(n => {
    if (freq[n] !== undefined) freq[n]++;
  });
  const colorStops = ratingColors(Object.keys(freq).length);
  return <Box>
      {avg !== null && <Box sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1,
      mb: 1
    }}>
          <Typography variant="h4" sx={{
        fontWeight: 'bold',
        color: 'primary.main'
      }}>
            {avg.toFixed(2)}
          </Typography>
          <Typography variant="body2" color="text.secondary">/ {rateMax} average</Typography>
        </Box>}
      <DescriptiveStatsLine nums={nums} />
      {nums.length >= 3 && <DensityHistogramChart scores={nums} domainMin={rateMin} domainMax={rateMax} title="Rating distribution" xLabel={`Rating (${rateMin}–${rateMax})`} padB={48} chartH={220} />}
      {Object.entries(freq).map(([score, count], idx) => <HorizontalBar key={score} label={ratingPointLabel(score, { rateMin, rateMax, minLabel, maxLabel })} count={count} total={nums.length} color={colorStops[idx]} />)}
    </Box>;
}
function ChoiceDistribution({
  answers,
  choices,
  isCheckbox = false
}) {
  const freq = frequencyMap(answers);
  const sorted = Object.entries(freq).sort((a, b) => b[1] - a[1]);
  const respondentCount = answers.length;
  const totalSelections = sorted.reduce((s, [, c]) => s + c, 0);
  const labelMap = {};
  if (choices) {
    for (const c of choices) {
      const val = typeof c === 'object' ? c.value : c;
      const text = typeof c === 'object' ? c.text || c.value : c;
      labelMap[String(val)] = String(text);
    }
  }
  return <Box>
      <Typography variant="caption" color="text.secondary" sx={{
      display: 'block',
      mb: 1
    }}>
        n={respondentCount} responses
        {isCheckbox && totalSelections > 0 && <> · {totalSelections} total selections · avg {(totalSelections / respondentCount).toFixed(1)} per person</>}
      </Typography>
      {sorted.map(([value, count], idx) => <HorizontalBar key={value} label={`${labelMap[value] || value}${isCheckbox ? ` (${pct(count, totalSelections)}% of selections)` : ''}`} count={count} total={isCheckbox ? respondentCount : respondentCount} index={idx} />)}
      {sorted.length === 0 && <Typography variant="body2" color="text.secondary">No responses yet.</Typography>}
    </Box>;
}

// ── imagepicker distribution ──────────────────────────────────────────────────
// Choices: { value, imageLink?, text? }. Answer = value (may be a URL or filename).
function IrrSummary({
  responses,
  question
}) {
  const {
    alpha,
    agreement,
    interpretation,
    dimensions
  } = computeQuestionIrr(responses, question);
  if (dimensions) return <Box>{dimensions.map(d => <Typography key={d.id} variant="caption" display="block">
      {d.label}: {d.alpha == null ? 'Insufficient overlapping ratings' : 'α = ' + d.alpha.toFixed(3)}
    </Typography>)}<Typography variant="caption">Repeated ratings by the same participant are averaged per stimulus and dimension.</Typography></Box>;
  if (alpha == null && agreement == null) return null;
  return <Alert severity={alpha != null && alpha >= 0.667 ? 'success' : 'info'} sx={{
    mb: 2
  }}>
      <Typography variant="body2" sx={{
      fontWeight: 600
    }}>Inter-rater reliability</Typography>
      {alpha != null && <Typography variant="body2">Krippendorff&apos;s α = {alpha.toFixed(3)} — {interpretation}</Typography>}
      {agreement != null && <Typography variant="caption" color="text.secondary" display="block">
          Units with complete agreement among raters: {(agreement * 100).toFixed(1)}%
        </Typography>}
    </Alert>;
}
function CompactImageRanking({
  title,
  items,
  getImageUrl,
  formatLabel,
  maxValue
}) {
  if (!items?.length) return null;
  const peak = maxValue ?? Math.max(...items.map(i => i.value), 0.001);
  // Uploaded names; two files of one name get their folder in front.
  const names = stimulusUnitLabels(items.map(i => i.key));
  return <Box sx={{
    mb: 3
  }}>
      {title && <Typography variant="subtitle2" sx={{
      fontWeight: 600,
      mb: 1
    }}>{title}</Typography>}
      {items.map(({
      key,
      url,
      value,
      label
    }, idx) => <Box key={key} sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1.5,
      mb: 1.5
    }}>
          {getImageUrl?.(url || key) ? <Box component="img" src={getImageUrl(url || key)} alt={key} sx={{
        width: 48,
        height: 48,
        objectFit: 'cover',
        borderRadius: 1
      }} /> : <Box sx={{
        width: 48,
        height: 48,
        bgcolor: 'grey.100',
        borderRadius: 1
      }} />}
          <Box sx={{
        flex: 1
      }}>
            <Box sx={{
          display: 'flex',
          justifyContent: 'space-between',
          mb: 0.3
        }}>
              <Typography variant="body2" noWrap sx={{
            maxWidth: '50%'
          }}>{names.get(key) || shortName(url || key)}</Typography>
              <Typography variant="caption" color="text.secondary">
                {formatLabel ? formatLabel(value, label) : `${(value * 100).toFixed(0)}%`}
              </Typography>
            </Box>
            <Box sx={{
          height: 12,
          bgcolor: 'grey.100',
          borderRadius: 1,
          overflow: 'hidden'
        }}>
              <Box sx={{
            height: '100%',
            width: `${Math.round(value / peak * 100)}%`,
            bgcolor: BAR_COLORS[idx % BAR_COLORS.length],
            borderRadius: 1
          }} />
            </Box>
          </Box>
        </Box>)}
    </Box>;
}
function compareByColumnProportions(a, b, colKeys) {
  for (let i = colKeys.length - 1; i >= 0; i -= 1) {
    const col = colKeys[i];
    const pa = a.total > 0 ? (a.cols[col] || 0) / a.total : 0;
    const pb = b.total > 0 ? (b.cols[col] || 0) / b.total : 0;
    if (Math.abs(pa - pb) > 1e-9) return pb - pa;
  }
  return 0;
}

/** One bottom tab per matrix attribute (row); ranking inside is by image only. */
function ImageMatrixAttributeTabs({
  question,
  answers,
  getImageUrl
}) {
  const perImage = useMemo(() => {
    const map = {};
    for (const {
      answer,
      shown_images
    } of answers || []) {
      if (typeof answer !== 'object' || !answer || !shown_images?.length) continue;
      const img = shown_images[0];
      const key = stimulusUnitKey(shown_images);
      if (!map[key]) map[key] = {
        url: img,
        rows: {}
      };
      for (const [row, val] of Object.entries(answer)) {
        if (!map[key].rows[row]) map[key].rows[row] = {};
        const colKey = String(val);
        map[key].rows[row][colKey] = (map[key].rows[row][colKey] || 0) + 1;
      }
    }
    return map;
  }, [answers]);
  const rowDefs = question.rows || [];
  const colDefs = question.columns || [];
  const rowKeys = rowDefs.length ? rowDefs.map(r => typeof r === 'object' ? r.value : r) : [...new Set(Object.values(perImage).flatMap(d => Object.keys(d.rows)))];
  const colKeys = colDefs.length ? colDefs.map(c => typeof c === 'object' ? c.value : c) : [...new Set(Object.values(perImage).flatMap(d => Object.values(d.rows).flatMap(r => Object.keys(r))))];
  const [tab, setTab] = useState(0);
  const safeTab = Math.min(tab, Math.max(0, rowKeys.length - 1));
  if (!rowKeys.length || !Object.keys(perImage).length) {
    return <Typography variant="body2" color="text.secondary">No responses yet.</Typography>;
  }
  const lastCol = colKeys[colKeys.length - 1];
  const numericCols = columnKeysAreNumeric(colKeys);
  const row = rowKeys[safeTab];
  const rowDef = rowDefs.find(r => (typeof r === 'object' ? r.value : r) === row);
  const rowLabel = rowDef ? typeof rowDef === 'object' ? rowDef.text || rowDef.value : rowDef : row;
  const imageStats = Object.entries(perImage).map(([key, data]) => {
    const cols = data.rows[row] || {};
    const total = Object.values(cols).reduce((s, v) => s + v, 0);
    const mean = numericCols ? meanFromColumnCounts(cols, colKeys) : null;
    return {
      key,
      url: data.url,
      cols,
      total,
      mean
    };
  }).filter(s => s.total > 0);
  const sorted = [...imageStats].sort((a, b) => {
    if (numericCols) {
      const diff = (b.mean ?? -Infinity) - (a.mean ?? -Infinity);
      if (Math.abs(diff) > 1e-9) return diff;
    }
    return compareByColumnProportions(a, b, colKeys);
  });
  const maxMean = numericCols ? Math.max(...sorted.map(s => s.mean ?? 0), Number(colKeys[colKeys.length - 1]) || 1) : 1;
  const rankedItems = sorted.map(({
    key,
    url,
    cols,
    total,
    mean
  }) => {
    const colParts = colKeys.map(c => {
      const colDef = colDefs.find(col => (typeof col === 'object' ? col.value : col) === c);
      const cLabel = colDef ? typeof colDef === 'object' ? colDef.text || colDef.value : colDef : c;
      return `${cLabel}: ${pct(cols[c] || 0, total)}%`;
    });
    const meanPart = numericCols && mean != null ? `avg ${mean.toFixed(2)} · ` : '';
    return {
      key,
      url,
      value: numericCols ? mean ?? 0 : total > 0 ? (cols[lastCol] || 0) / total : 0,
      label: `${meanPart}${colParts.join(' · ')}`
    };
  });
  return <Box>
      {numericCols && <Typography variant="caption" color="text.secondary" display="block" sx={{
      mb: 1
    }}>
          Column values are numeric — images ranked by mean on this attribute.
        </Typography>}
      <CompactImageRanking title={null} items={rankedItems} getImageUrl={getImageUrl} maxValue={numericCols ? maxMean : 1} formatLabel={(_, label) => label} />
      <Tabs value={safeTab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{
      mt: 1,
      borderTop: 1,
      borderColor: 'divider',
      minHeight: 40,
      '& .MuiTab-root': {
        minHeight: 40,
        textTransform: 'none',
        fontSize: 13
      }
    }}>
        {rowKeys.map(rk => {
        const def = rowDefs.find(r => (typeof r === 'object' ? r.value : r) === rk);
        const label = def ? typeof def === 'object' ? def.text || def.value : def : rk;
        return <Tab key={rk} label={label} />;
      })}
      </Tabs>
      <Typography variant="caption" color="text.secondary" sx={{
      mt: 0.5,
      display: 'block'
    }}>
        Attribute: {rowLabel}
      </Typography>
    </Box>;
}
function ImagePickerDistribution({
  question,
  allResponses,
  surveyConfig
}) {
  return <Box>
      <ChoiceOutcomeSummary units={collectAnswers(question.name, allResponses)} enabled={question.allowTie} />
      <PairwiseAnalysis question={question} responses={allResponses} surveyConfig={surveyConfig} />
    </Box>;
}
function NumberDistribution({
  answers,
  question
}) {
  const nums = answers.map(a => Number(a.answer)).filter(n => !Number.isNaN(n));
  if (!nums.length) {
    return <Typography variant="body2" color="text.secondary">No numeric responses yet.</Typography>;
  }
  const domainMin = question?.min != null && question.min !== '' ? Number(question.min) : Math.min(...nums);
  const domainMax = question?.max != null && question.max !== '' ? Number(question.max) : Math.max(...nums);
  const lo = Number.isFinite(domainMin) ? domainMin : Math.min(...nums);
  const hi = Number.isFinite(domainMax) && domainMax > lo ? domainMax : Math.max(...nums, lo + 1);
  return <Box>
      <DescriptiveStatsLine nums={nums} unit="" />
      <DensityHistogramChart scores={nums} domainMin={lo} domainMax={hi} title="Numeric response distribution" xLabel={question?.title || 'Value'} />
    </Box>;
}
function AttentionCheckPassRate({
  question,
  allResponses
}) {
  if (!question?.isAttentionCheck) return null;
  const stats = attentionCheckQuestionStats(question, allResponses || []);
  if (stats.answered === 0) {
    return <Alert severity="info" sx={{
      mb: 2
    }}>
        Attention check — no answered responses yet (expected: {String(question.expectedAnswer)}).
      </Alert>;
  }
  const ratePct = Math.round((stats.passRate || 0) * 100);
  const severity = ratePct >= 80 ? 'success' : ratePct >= 50 ? 'warning' : 'error';
  return <Alert severity={severity} sx={{
    mb: 2
  }}>
      <Typography variant="body2" sx={{
      fontWeight: 600
    }}>Attention check pass rate</Typography>
      <Typography variant="body2">
        {stats.passed} / {stats.answered} passed ({ratePct}%) · {stats.failed} failed
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block">
        Expected answer: {String(question.expectedAnswer)}
      </Typography>
    </Alert>;
}
function TextAnswers({
  answers,
  maxVisible = 5,
  showWordFreq = true
}) {
  const [showAll, setShowAll] = useState(false);
  const texts = answers.map(a => String(a.answer)).filter(Boolean);
  const visible = showAll ? texts : texts.slice(0, maxVisible);
  const lenStats = textLengthStats(texts);
  const words = showWordFreq ? wordFrequency(texts, 20) : [];
  return <Box>
      {lenStats.n > 0 && <Typography variant="caption" color="text.secondary" sx={{
      display: 'block',
      mb: 1
    }}>
          Length: mean {lenStats.mean?.toFixed(0)} chars · median {lenStats.median?.toFixed(0)} chars · n={lenStats.n}
        </Typography>}
      {words.length > 0 && <WordFrequencyChart words={words} totalResponses={texts.length} />}
      {visible.map((text, idx) => <Paper key={idx} variant="outlined" sx={{
      p: 1.5,
      mb: 1,
      bgcolor: 'grey.50',
      borderRadius: 1
    }}>
          <Typography variant="body2">{text}</Typography>
        </Paper>)}
      {texts.length === 0 && <Typography variant="body2" color="text.secondary">No responses yet.</Typography>}
      {texts.length > maxVisible && <Button size="small" onClick={() => setShowAll(v => !v)} sx={{
      mt: 0.5
    }}>
          {showAll ? `Show less` : `Show all ${texts.length} responses`}
        </Button>}
    </Box>;
}
function BooleanDistribution({
  answers,
  showWilson = true
}) {
  const trueCount = answers.filter(a => normalizeBooleanAnswer(a.answer) === 1).length;
  const falseCount = answers.filter(a => normalizeBooleanAnswer(a.answer) === 0).length;
  const total = trueCount + falseCount;
  const ci = wilsonCI(trueCount, total);
  return <Box>
      {showWilson && total > 0 && <Typography variant="caption" color="text.secondary" sx={{
      display: 'block',
      mb: 1
    }}>
          Yes rate: {(ci.p * 100).toFixed(1)}% · 95% CI [{(ci.low * 100).toFixed(1)}%, {(ci.high * 100).toFixed(1)}%] · n={total}
        </Typography>}
      <HorizontalBar label="Yes / True" count={trueCount} total={total} color="#4caf50" />
      <HorizontalBar label="No / False" count={falseCount} total={total} color="#f44336" />
    </Box>;
}
function MatrixDistribution({
  answers,
  rows,
  columns
}) {
  const rowData = {};
  for (const {
    answer
  } of answers) {
    if (typeof answer !== 'object' || !answer) continue;
    for (const [row, val] of Object.entries(answer)) {
      if (!rowData[row]) rowData[row] = {};
      const key = String(val);
      rowData[row][key] = (rowData[row][key] || 0) + 1;
    }
  }
  const rowKeys = rows ? rows.map(r => typeof r === 'object' ? r.value : r) : Object.keys(rowData);
  const colKeys = columns ? columns.map(c => typeof c === 'object' ? c.value : c) : [];
  if (!colKeys.length) {
    const seen = new Set();
    for (const row of Object.values(rowData)) {
      Object.keys(row).forEach(k => seen.add(k));
    }
    colKeys.push(...seen);
  }
  const colLabel = col => {
    if (!columns) return String(col);
    const def = columns.find(c => (typeof c === 'object' ? c.value : c) === col);
    if (!def) return String(col);
    return typeof def === 'object' ? def.text || def.value : def;
  };
  const allNumeric = columnKeysAreNumeric(colKeys);
  const rowMeans = allNumeric ? rowKeys.map(row => {
    const counts = rowData[row] || {};
    const mean = meanFromColumnCounts(counts, colKeys);
    const n = Object.values(counts).reduce((s, v) => s + v, 0);
    return {
      row,
      mean,
      n
    };
  }).sort((a, b) => (b.mean ?? 0) - (a.mean ?? 0)) : [];
  if (!rowKeys.length) return <Typography variant="body2" color="text.secondary">No data.</Typography>;
  return <Box>
      {allNumeric && rowMeans.length > 0 && <Box sx={{
      mb: 2
    }}>
          <Typography variant="subtitle2" sx={{
        fontWeight: 600,
        mb: 1
      }}>Row means (numeric columns)</Typography>
          {rowMeans.map(({
        row,
        mean,
        n
      }) => {
        const rowLabel = rows ? rows.find(r => (typeof r === 'object' ? r.value : r) === row) || row : row;
        const label = typeof rowLabel === 'object' ? rowLabel.text || rowLabel.value : rowLabel;
        return <Box key={row} sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          mb: 0.8
        }}>
                <Typography variant="body2" sx={{
            width: 140,
            flexShrink: 0
          }} noWrap>{label}</Typography>
                <Typography variant="body2" color="primary.main" sx={{
            width: 60
          }}>{mean?.toFixed(2) ?? '—'}</Typography>
                <Typography variant="caption" color="text.secondary">n={n}</Typography>
              </Box>;
      })}
        </Box>}
      <Box sx={{
      display: 'flex',
      flexWrap: 'wrap',
      gap: 1.5,
      mb: 1.5
    }}>
        {colKeys.map((col, idx) => <Box key={col} sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.75
      }}>
            <Box sx={{
          width: 12,
          height: 12,
          borderRadius: 0.5,
          bgcolor: matrixDistColor(idx),
          flexShrink: 0
        }} />
            <Typography variant="caption" color="text.secondary">{colLabel(col)}</Typography>
          </Box>)}
      </Box>
      <TableContainer component={Paper} variant="outlined" sx={{
      maxWidth: '100%',
      overflowX: 'auto'
    }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={{
              fontWeight: 'bold'
            }}>Question Row</TableCell>
              {colKeys.map(col => <TableCell key={col} align="center" sx={{
              fontWeight: 'bold'
            }}>{colLabel(col)}</TableCell>)}
              <TableCell align="center" sx={{
              fontWeight: 'bold',
              minWidth: 160
            }}>Distribution</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rowKeys.map(row => {
            const rowLabel = rows ? rows.find(r => (typeof r === 'object' ? r.value : r) === row) || row : row;
            const label = typeof rowLabel === 'object' ? rowLabel.text || rowLabel.value : rowLabel;
            const total = Object.values(rowData[row] || {}).reduce((a, b) => a + b, 0);
            return <TableRow key={row}>
                  <TableCell>{label}</TableCell>
                  {colKeys.map(col => {
                const count = rowData[row]?.[col] || 0;
                return <TableCell key={col} align="center">
                        <Typography variant="body2">{count}</Typography>
                        {total > 0 && <Typography variant="caption" color="text.secondary">
                            {pct(count, total)}%
                          </Typography>}
                      </TableCell>;
              })}
                  <TableCell align="center">
                    <Box sx={{
                  display: 'flex',
                  height: 16,
                  borderRadius: 1,
                  overflow: 'hidden',
                  bgcolor: 'grey.200',
                  border: '1px solid',
                  borderColor: 'grey.300'
                }}>
                      {colKeys.map((col, idx) => {
                    const count = rowData[row]?.[col] || 0;
                    const w = total > 0 ? count / total * 100 : 0;
                    return w > 0 ? <Tooltip key={col} title={`${colLabel(col)}: ${pct(count, total)}% (${count})`}>
                            <Box sx={{
                        width: `${w}%`,
                        bgcolor: matrixDistColor(idx),
                        minWidth: w > 0 ? 2 : 0
                      }} />
                          </Tooltip> : null;
                  })}
                    </Box>
                  </TableCell>
                </TableRow>;
          })}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>;
}

// Context: carries a resolver function (filename | url) → displayable URL
// value is a Map<name, url> built from currentProject.preloadedImages
// (lives in its own module so AnnotationAnalysis can import it without cycles)

// Detect whether a string is a usable URL
function isUrl(str) {
  return str && (str.startsWith('http://') || str.startsWith('https://') || str.startsWith('/'));
}

// Extract a short display name from a URL or filename
// Extract a short display name from a URL or filename: the name the file was uploaded with
function shortName(str) {
  if (!str) return '(unknown)';
  return mediaUploadName(str) || str;
}

// Resolve a value (URL or filename) to a displayable image URL
function useResolvedUrl(value) {
  const nameToUrl = useContext(ImageResolverContext);
  if (!value) return null;
  if (isUrl(value)) return value;
  // Look up from preloadedImages name→url map
  if (nameToUrl && nameToUrl.has(value)) return nameToUrl.get(value);
  return null; // can't resolve → show as text chip
}

// Single image item — thumbnail if resolvable, name chip otherwise
function ImageItem({
  value,
  badge
}) {
  const resolvedUrl = useResolvedUrl(value);
  const [hover, setHover] = useState(false);
  const [imgError, setImgError] = useState(false);
  const name = shortName(value);
  if (resolvedUrl && !imgError) {
    return <Box sx={{
      position: 'relative',
      display: 'inline-flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: 0.5
    }}>
        <Box component="img" src={resolvedUrl} alt={name} onError={() => setImgError(true)} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} sx={{
        width: 100,
        height: 100,
        objectFit: 'cover',
        borderRadius: 1.5,
        border: '2px solid',
        borderColor: hover ? 'primary.main' : 'divider',
        cursor: 'zoom-in',
        transition: 'all 0.2s',
        boxShadow: hover ? 3 : 1,
        transform: hover ? 'scale(1.05)' : 'scale(1)'
      }} />
        {badge !== undefined && <Chip label={badge} size="small" color="primary" sx={{
        fontSize: '0.7rem',
        height: 20
      }} />}
        <Typography variant="caption" color="text.secondary" sx={{
        maxWidth: 100,
        textOverflow: 'ellipsis',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        fontSize: '0.65rem',
        textAlign: 'center'
      }}>
          {name}
        </Typography>
      </Box>;
  }

  // Fallback: display as labelled name chip (when URL can't be resolved or image fails)
  return <Chip icon={<ImageIcon fontSize="small" />} label={badge !== undefined ? `${badge} ${name}` : name} size="small" variant="outlined" color="primary" sx={{
    maxWidth: 220,
    fontSize: '0.72rem'
  }} />;
}

// Image group header — shows all images in a set, with an optional title
function ShownImagesContext({
  imageUrls,
  label
}) {
  if (!imageUrls || imageUrls.length === 0) return null;
  return <Box sx={{
    mb: 2
  }}>
      <Typography variant="caption" color="text.secondary" sx={{
      display: 'block',
      mb: 1
    }}>
        {label || 'Image(s) shown:'}
      </Typography>
      <Box sx={{
      display: 'flex',
      flexWrap: 'wrap',
      gap: 2,
      alignItems: 'flex-start'
    }}>
        {imageUrls.map((v, i) => <ImageItem key={v + i} value={v} index={i} />)}
      </Box>
    </Box>;
}
function ImageRankingTrueSkillAnalysis({
  answers,
  question,
  type
}) {
  const mediaLabel = type === 'mediaranking' ? 'Media' : 'Image';
  const {
    matches,
    rankings,
    boards,
    kendallWVal
  } = useMemo(() => {
    const imageRankPositions = {};
    const imageUrls = {};
    const rankingLists = [];
    const allMatches = [];
    for (const {
      answer,
      shown_images: shown,
      shown_media_categories: categories
    } of answers || []) {
      const ranked = Array.isArray(answer) ? answer : [];
      if (!ranked.length) continue;
      const keys = ranked.map(val => {
        const key = resolveImageChoiceKey(val, shown);
        if (!key) return null;
        const url = resolveImageChoiceUrl(val, shown);
        if (url && !imageUrls[key]) imageUrls[key] = url;
        return key;
      }).filter(Boolean);
      if (keys.length < 2) continue;
      rankingLists.push(keys);
      allMatches.push(...attachMatchCategory(matchesFromOrderedRanking(keys), categories));
      keys.forEach((key, rankIdx) => {
        if (!imageRankPositions[key]) imageRankPositions[key] = [];
        imageRankPositions[key].push(rankIdx + 1);
      });
    }
    const items = Object.keys(imageRankPositions);
    const nItems = items.length;
    const w = kendallW(rankingLists, items);
    const bordaMap = computeBordaScores(imageRankPositions, nItems);
    const fitted = computeTrueSkillFromMatches(allMatches, {
      splitByCategory: splitsTrueSkillByCategory(question)
    });
    const {
      matches: m,
      rankings: tsRows
    } = fitted;
    const byKey = new Map((tsRows || []).map(r => [r.imageKey, r]));
    // Include images that only appear in rank stats (edge case: single-item lists)
    items.forEach(key => {
      if (!byKey.has(key)) {
        byKey.set(key, {
          imageKey: key,
          mu: null,
          muStd5: null,
          sigma: null,
          conservative: null,
          wins: 0,
          losses: 0,
          games: 0
        });
      }
    });
    const merged = [...byKey.values()].map(row => {
      const ranks = imageRankPositions[row.imageKey] || [];
      const avg = ranks.length ? average(ranks) : null;
      const sd = stdDev(ranks) ?? 0;
      return {
        ...row,
        displayUrl: imageUrls[row.imageKey] || null,
        avgRank: avg,
        rankSd: sd,
        borda: bordaMap[row.imageKey]?.borda ?? null,
        nRanks: ranks.length
      };
    });
    const boards = trueSkillBoards(fitted).map(board => ({
      ...board,
      rankings: (board.rankings || []).map(row => merged.find(item => item.imageKey === row.imageKey) || row)
    }));
    if (!fitted.splitByCategory) {
      boards[0] = {
        ...boards[0],
        rankings: merged
      };
    }
    return {
      matches: m,
      rankings: merged,
      boards,
      kendallWVal: w
    };
  }, [answers, question]);
  if (!answers?.length || !rankings.length && !matches.length) {
    return <Typography variant="body2" color="text.secondary">No responses yet.</Typography>;
  }
  const rankingColumns = [...RANKING_EXTRA_COLUMNS, ...TRUESKILL_SORT_COLUMNS];
  return <Box>
      <Typography variant="subtitle2" sx={{
      fontWeight: 600,
      mb: 1
    }}>
        {mediaLabel} ranking — TrueSkill
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{
      mb: 1
    }}>
        From each full ranking, every higher-ranked image beats every lower-ranked image
        ({matches.length} pairwise outcomes).
      </Typography>
      {kendallWVal == null && <Alert severity="info" sx={{
      mb: 2
    }}>{interpretKendallW(null)}. Ranks and Borda scores are descriptive within the shown sets.</Alert>}
      {kendallWVal != null && <Alert severity={kendallWVal >= 0.5 ? 'success' : 'info'} sx={{
      mb: 2
    }}>
          Kendall&apos;s W = {kendallWVal.toFixed(3)} — {interpretKendallW(kendallWVal)}
        </Alert>}
      {matches.length === 0 ? <Alert severity="warning">Not enough ranking comparisons for TrueSkill yet.</Alert> : <TrueSkillBoardStack boards={boards} renderBoard={board => <>
              <TrueSkillMuChart rankings={(board.rankings || []).filter(r => r.mu != null)} title={board.label ? `Relative μ in ${board.label} (0–5)` : undefined} caption={board.label ? 'Min-max of μ inside this category. Blue: density histogram. Orange: fitted normal PDF.' : undefined} xLabel={board.label ? `Relative μ in ${board.label} (0–5)` : undefined} />
              <TrueSkillTable rankings={board.rankings} columns={rankingColumns} title={board.label ? `${mediaLabel} TrueSkill — ${board.label}` : `${mediaLabel} TrueSkill + ranking stats`} caption={board.label ? 'TrueSkill rank and relative μ stay inside this category. Avg rank and Borda describe the recorded ranks.' : 'Higher rank beats lower rank in each trial. Avg rank / Borda / n are classical ranking summaries. Default sort: μ descending.'} />
            </>} />}
    </Box>;
}
function ImageQuestionAnalysis({
  answers,
  type,
  question
}) {
  const resolvedUrl = useContext(ImageResolverContext);
  const getImageUrl = value => {
    if (!value) return null;
    if (resolvedUrl?.has(value)) return resolvedUrl.get(value);
    if (typeof value === 'string' && (value.startsWith('http') || value.startsWith('/'))) return value;
    const key = imageKeyFromShown(value);
    return resolvedUrl?.get(key) || resolvedUrl?.get(value) || null;
  };

  // ── image_ranking / media_ranking → TrueSkill (+ avg rank / Borda columns) ─
  if (type === 'image_ranking' || type === 'imageranking' || type === 'mediaranking') {
    return <ImageRankingTrueSkillAnalysis answers={answers} question={question} type={type} />;
  }

  // ── image_rating / media_rating ───────────────────────────────────────────
  if (type === 'image_rating' || type === 'imagerating' || type === 'mediarating') {
    const rateMax = question.rateMax ?? 5;
    const rateMin = question.rateMin ?? 1;
    const perImage = {};
    for (const {
      answer,
      shown_images
    } of answers) {
      const rating = Number(answer);
      if (Number.isNaN(rating) || !shown_images?.length) continue;
      for (const img of [shown_images[0]]) {
        const key = stimulusUnitKey(shown_images);
        if (!perImage[key]) perImage[key] = {
          url: img,
          ratings: []
        };
        perImage[key].ratings.push(rating);
      }
    }
    if (question.numericMeasure) {
      return <Box>{Object.entries(perImage).map(([key, block]) => <Box key={key} sx={{
          mb: 2
        }}>
        <Typography variant="subtitle2">{stimulusUnitLabel(key)}</Typography>
        <NumberDistribution question={question} answers={block.ratings.map(answer => ({
            answer
          }))} />
      </Box>)}</Box>;
    }
    const rankedItems = Object.entries(perImage).map(([key, {
      url,
      ratings
    }]) => {
      const avg = average(ratings);
      return {
        key,
        url,
        value: avg ?? rateMin,
        label: (avg?.toFixed(2) ?? '–') + (question.numericMeasure ? '' : ' / ' + rateMax) + ' · n=' + ratings.length
      };
    }).sort((a, b) => b.value - a.value);
    const mediaNoun = type === 'mediarating' ? 'media' : 'image';
    return <Box>
        <CompactImageRanking title={`Average rating by ${mediaNoun}`} items={rankedItems} getImageUrl={getImageUrl} maxValue={question.numericMeasure ? undefined : rateMax} formatLabel={(_, label) => label} />
        {rankedItems.length === 0 && <Typography variant="body2" color="text.secondary">No responses yet.</Typography>}
      </Box>;
  }

  // ── image_boolean / media_boolean ─────────────────────────────────────────
  if (type === 'image_boolean' || type === 'imageboolean' || type === 'mediaboolean') {
    const perImage = {};
    for (const {
      answer,
      shown_images
    } of answers) {
      if (!shown_images?.length) continue;
      for (const img of [shown_images[0]]) {
        const key = stimulusUnitKey(shown_images);
        if (!perImage[key]) perImage[key] = {
          url: img,
          yes: 0,
          no: 0
        };
        if (normalizeBooleanAnswer(answer) === 1) perImage[key].yes += 1;else if (normalizeBooleanAnswer(answer) === 0) perImage[key].no += 1;
      }
    }
    const rankedItems = Object.entries(perImage).map(([key, {
      url,
      yes,
      no
    }]) => {
      const total = yes + no;
      const rate = total > 0 ? yes / total : 0;
      return {
        key,
        url,
        value: rate,
        label: `${pct(yes, total)}% yes (${yes}/${total})`
      };
    }).sort((a, b) => b.value - a.value);
    const mediaNoun = type === 'mediaboolean' ? 'media' : 'image';
    return <Box>
        <CompactImageRanking title={`Yes rate by ${mediaNoun}`} items={rankedItems} getImageUrl={getImageUrl} maxValue={1} formatLabel={(_, label) => label} />
        {rankedItems.length === 0 && <Typography variant="body2" color="text.secondary">No responses yet.</Typography>}
      </Box>;
  }

  // ── imagecheckbox / mediacheckbox: stimulus × text-tag select rates ────────
  if (type === 'image_checkbox' || type === 'imagecheckbox' || type === 'mediacheckbox') {
    const choiceMeta = {};
    (question?.choices || []).forEach(c => {
      const v = typeof c === 'object' ? String(c.value ?? c.text ?? '') : String(c);
      if (!v) return;
      choiceMeta[v] = typeof c === 'object' ? String(c.text ?? c.label ?? c.value ?? v) : v;
    });
    const perImage = {};
    for (const {
      answer,
      shown_images
    } of answers) {
      const selected = Array.isArray(answer) ? answer.map(String) : answer == null || answer === '' ? [] : [String(answer)];
      const stims = shown_images?.length ? shown_images : ['(no_media)'];
      for (const img of [stims[0]]) {
        const key = stimulusUnitKey(stims);
        if (!perImage[key]) perImage[key] = {
          url: img,
          n: 0,
          counts: {}
        };
        perImage[key].n += 1;
        selected.forEach(opt => {
          perImage[key].counts[opt] = (perImage[key].counts[opt] || 0) + 1;
          if (!choiceMeta[opt]) choiceMeta[opt] = opt;
        });
      }
    }
    const mediaNoun = type === 'mediacheckbox' ? 'media' : 'image';
    const blocks = Object.entries(perImage).map(([key, block]) => {
      const items = Object.keys(choiceMeta).map(opt => {
        const count = block.counts[opt] || 0;
        const rate = block.n > 0 ? count / block.n : 0;
        return {
          key: opt,
          url: null,
          value: rate,
          label: `${choiceMeta[opt]} · ${pct(count, block.n)}% (${count}/${block.n})`
        };
      }).sort((a, b) => b.value - a.value);
      return {
        key,
        url: block.url,
        n: block.n,
        items
      };
    }).sort((a, b) => String(a.key).localeCompare(String(b.key)));
    if (!blocks.length) {
      return <Typography variant="body2" color="text.secondary">No responses yet.</Typography>;
    }
    return <Box>
        {blocks.map(block => <Box key={block.key} sx={{
        mb: 2.5
      }}>
            <Typography variant="caption" sx={{
          overflowWrap: 'anywhere'
        }}>{stimulusUnitLabel(block.key)}</Typography>
            {typeof block.url === 'string' && (block.url.startsWith('http') || block.url.startsWith('/')) ? <Box component="img" src={getImageUrl(block.url) || block.url} alt="" sx={{
          width: 72,
          height: 72,
          objectFit: 'cover',
          borderRadius: 1,
          mb: 1,
          display: 'block'
        }} /> : <Typography variant="caption" color="text.secondary" sx={{
          display: 'block',
          mb: 0.5
        }}>
                {block.key}
              </Typography>}
            <CompactImageRanking title={`Select rate by tag · ${mediaNoun} n=${block.n}`} items={block.items} getImageUrl={() => null} maxValue={1} formatLabel={(_, label) => label} />
          </Box>)}
      </Box>;
  }

  // ── image_matrix / mediamatrix ────────────────────────────────────────────
  if (type === 'image_matrix' || type === 'imagematrix' || type === 'mediamatrix') {
    return <ImageMatrixAttributeTabs question={question} answers={answers} getImageUrl={getImageUrl} />;
  }

  // ── fallback ──────────────────────────────────────────────────────────────
  const allShownImages = [...new Set(answers.flatMap(a => a.shown_images || []))];
  return <Box>
      <ShownImagesContext imageUrls={allShownImages} />
      <ChoiceDistribution answers={answers} />
    </Box>;
}

// ─── Skill question analysis ──────────────────────────────────────────────────
// Skills declare a resultSchema ([{ key, label, type }]) describing how each
// answer field should be summarized. Supported types:
//   number | boolean | choice | text | count | color | scaleGroup
//   points | path | allocation | rankedList  (reuse native analyses)
// Without a schema we auto-infer one from the answer shape, so results are
// never shown as raw JSON dumps.

function getPath(obj, path) {
  if (!obj || typeof obj !== 'object') return undefined;
  return String(path).split('.').reduce((o, k) => o && typeof o === 'object' ? o[k] : undefined, obj);
}
function skillFieldStimulusMeta(entry) {
  const key = skillAnswerStimulusKey(entry);
  if (!key || key === '(no_media)') return null;
  const answer = entry?.answer;
  const shown = entry?.shown_images || [];
  const url = answer?.imageUrl || answer?.videoUrl || (typeof shown[0] === 'string' ? shown[0] : shown[0]?.url) || key;
  return {
    key,
    url
  };
}
function SkillFieldSummary({
  field,
  answers
}) {
  const resolvedUrl = useContext(ImageResolverContext);
  const getImageUrl = value => {
    if (!value) return null;
    if (resolvedUrl?.has(value)) return resolvedUrl.get(value);
    if (typeof value === 'string' && (value.startsWith('http') || value.startsWith('/'))) return value;
    const key = imageKeyFromShown(value);
    return resolvedUrl?.get(key) || resolvedUrl?.get(value) || null;
  };
  const values = answers.map(a => getPath(a.answer, field.key)).filter(v => v !== undefined && v !== null);
  const header = <Typography variant="subtitle2" sx={{
    fontWeight: 600,
    mb: 1
  }}>
      {field.label || field.key}
      <Typography component="span" variant="caption" color="text.secondary" sx={{
      ml: 1
    }}>
        n={values.length}
      </Typography>
    </Typography>;
  if (!values.length) {
    return <Box sx={{
      mb: 2.5
    }}>
        {header}
        <Typography variant="body2" color="text.secondary">No data.</Typography>
      </Box>;
  }
  const archetypeBody = <SkillArchetypeFieldSummary field={field} answers={answers} />;
  if (archetypeBody && ARCHETYPE_SKILL_RESULT_TYPES.includes(canonicalizeSkillResultType(field.type))) {
    return <Box sx={{
      mb: 2.5
    }}>
        {header}
        {archetypeBody}
      </Box>;
  }

  // Media-native ranking (same pattern as imagerating / mediaboolean), not text histograms.
  const perMedia = {};
  answers.forEach(entry => {
    const stim = skillFieldStimulusMeta(entry);
    if (!stim) return;
    const raw = getPath(entry.answer, field.key);
    if (raw === undefined || raw === null) return;
    if (!perMedia[stim.key]) perMedia[stim.key] = {
      url: stim.url,
      vals: []
    };
    perMedia[stim.key].vals.push(raw);
  });
  const mediaKeys = Object.keys(perMedia);
  let body = null;
  if (mediaKeys.length > 1 && (field.type === 'number' || field.type === 'count')) {
    const rankedItems = mediaKeys.map(key => {
      const {
        url,
        vals
      } = perMedia[key];
      const nums = field.type === 'count' ? vals.map(v => Array.isArray(v) ? v.length : Number(v)).filter(n => !Number.isNaN(n)) : vals.map(Number).filter(n => !Number.isNaN(n));
      const avg = average(nums);
      return {
        key,
        url,
        value: avg ?? 0,
        label: `${avg?.toFixed(2) ?? '–'} · n=${nums.length}`
      };
    }).sort((a, b) => b.value - a.value);
    const maxValue = Math.max(...rankedItems.map(i => i.value), 1);
    body = <CompactImageRanking title={`${field.label || field.key} by media`} items={rankedItems} getImageUrl={getImageUrl} maxValue={maxValue} formatLabel={(_, label) => label} />;
  } else if (mediaKeys.length > 1 && field.type === 'boolean') {
    const rankedItems = mediaKeys.map(key => {
      const {
        url,
        vals
      } = perMedia[key];
      const yes = vals.filter(v => v === true || v === 'true').length;
      const total = vals.length;
      const rate = total > 0 ? yes / total : 0;
      return {
        key,
        url,
        value: rate,
        label: `${pct(yes, total)}% yes (${yes}/${total})`
      };
    }).sort((a, b) => b.value - a.value);
    body = <CompactImageRanking title={`${field.label || field.key} — yes rate by media`} items={rankedItems} getImageUrl={getImageUrl} maxValue={1} formatLabel={(_, label) => label} />;
  } else if (field.type === 'number') {
    const nums = values.map(Number).filter(n => !isNaN(n));
    const distinct = [...new Set(nums)].sort((a, b) => a - b);
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    body = <Box>
        <DescriptiveStatsLine nums={nums} />
        {nums.length >= 3 && <DensityHistogramChart scores={nums} domainMin={min} domainMax={max} padB={40} chartH={180} />}
        {distinct.length > 1 && distinct.length <= 10 && distinct.map((v, idx) => <HorizontalBar key={v} label={String(v)} count={nums.filter(n => n === v).length} total={nums.length} index={idx} />)}
      </Box>;
  } else if (field.type === 'boolean') {
    const yes = values.filter(v => v === true || v === 'true').length;
    body = <Box>
        <HorizontalBar label="Yes" count={yes} total={values.length} color="#4caf50" />
        <HorizontalBar label="No" count={values.length - yes} total={values.length} color="#f44336" />
      </Box>;
  } else if (field.type === 'count') {
    const lengths = values.map(v => Array.isArray(v) ? v.length : Number(v)).filter(n => !Number.isNaN(n));
    const avg = average(lengths);
    body = <Typography variant="body2" color="text.secondary">
        {lengths.reduce((a, b) => a + b, 0)} items total · avg {avg !== null ? avg.toFixed(1) : '—'} per participant
      </Typography>;
  } else if (field.type === 'color') {
    const freq = {};
    for (const v of values) {
      const hex = typeof v === 'string' ? v : v?.hex;
      if (hex) freq[hex] = (freq[hex] || 0) + 1;
    }
    const sorted = Object.entries(freq).sort((a, b) => b[1] - a[1]);
    body = <Box sx={{
      display: 'flex',
      flexWrap: 'wrap',
      gap: 1
    }}>
        {sorted.map(([hex, count]) => <Chip key={hex} size="small" label={`${hex} × ${count}`} sx={{
        bgcolor: hex,
        color: '#fff',
        textShadow: '0 0 3px rgba(0,0,0,0.7)',
        fontFamily: 'monospace'
      }} />)}
      </Box>;
  } else if (field.type === 'scaleGroup') {
    // value = [{ id, left, right, label?, value }] OR { dimensionId: number }
    const dims = {}; // id → { left, right, label, values: [] }
    for (const v of values) {
      if (Array.isArray(v)) {
        for (const d of v) {
          if (!d || d.value === undefined) continue;
          const id = d.id || d.label || `${d.left}/${d.right}`;
          if (!dims[id]) dims[id] = {
            left: d.left,
            right: d.right,
            label: d.label,
            values: []
          };
          const n = Number(d.value);
          if (!isNaN(n)) dims[id].values.push(n);
        }
      } else if (v && typeof v === 'object') {
        Object.entries(v).forEach(([id, raw]) => {
          const n = Number(raw);
          if (!Number.isFinite(n)) return;
          if (!dims[id]) dims[id] = {
            label: id,
            values: []
          };
          dims[id].values.push(n);
        });
      }
    }
    const allVals = Object.values(dims).flatMap(d => d.values);
    const scaleMax = Math.max(7, ...allVals);
    body = <Box>
        {Object.entries(dims).map(([id, d]) => {
        const avg = average(d.values);
        const w = avg !== null ? Math.round((avg - 1) / (scaleMax - 1) * 100) : 0;
        return <Box key={id} sx={{
          mb: 1.2
        }}>
              <Box sx={{
            display: 'flex',
            justifyContent: 'space-between',
            mb: 0.3
          }}>
                <Typography variant="body2">
                  {dimensionDisplayName(d)}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {avg !== null ? avg.toFixed(2) : '—'} / {scaleMax}
                </Typography>
              </Box>
              <Box sx={{
            height: 10,
            bgcolor: 'grey.100',
            borderRadius: 1,
            overflow: 'hidden'
          }}>
                <Box sx={{
              height: '100%',
              width: `${w}%`,
              bgcolor: 'primary.main',
              borderRadius: 1
            }} />
              </Box>
            </Box>;
      })}
      </Box>;
  } else if (field.type === 'text') {
    body = <TextAnswers answers={values.map(v => ({
      answer: String(v)
    }))} />;
  } else {
    // 'choice' and anything else: frequency distribution of stringified values
    const freq = {};
    for (const v of values) {
      const key = typeof v === 'object' ? JSON.stringify(v) : String(v);
      freq[key] = (freq[key] || 0) + 1;
    }
    const sorted = Object.entries(freq).sort((a, b) => b[1] - a[1]);
    body = <Box>
        {sorted.map(([value, count], idx) => <HorizontalBar key={value} label={value} count={count} total={values.length} index={idx} />)}
      </Box>;
  }
  return <Box sx={{
    mb: 2.5
  }}>
      {header}
      {body}
    </Box>;
}

// Keys that carry media context rather than measurements — excluded from
// the auto-inferred schema.
function inferSkillResultSchema(sampleAnswer) {
  if (!sampleAnswer || typeof sampleAnswer !== 'object') return [];
  return Object.entries(stripSkillAnswerContext(sampleAnswer)).map(([k, v]) => {
    if (typeof v === 'number') return {
      key: k,
      label: k,
      type: 'number'
    };
    if (typeof v === 'boolean') return {
      key: k,
      label: k,
      type: 'boolean'
    };
    if (Array.isArray(v)) {
      if (v.length >= 1 && v.every(p => p && typeof p === 'object' && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))) {
        const kl = k.toLowerCase();
        if (/bbox|bounding|\brect\b|\bbox\b/.test(kl) || /(^|_)box(_|$)/.test(kl)) {
          return {
            key: k,
            label: k,
            type: 'bbox'
          };
        }
        if (/polygon|poly|region|area|mask/.test(kl)) {
          return {
            key: k,
            label: k,
            type: 'polygon'
          };
        }
        if (v.some(p => p.t != null) || /path|route|trace|line/.test(kl)) {
          return {
            key: k,
            label: k,
            type: 'path'
          };
        }
        if (v.length >= 3) return {
          key: k,
          label: k,
          type: 'polygon'
        };
        if (v.length === 2) return {
          key: k,
          label: k,
          type: 'bbox'
        };
        return {
          key: k,
          label: k,
          type: 'points'
        };
      }
      if (v.length >= 1 && v.every(x => typeof x === 'string' || typeof x === 'number')) {
        if (/rank|order|priority/i.test(k) || v.length >= 3) {
          return {
            key: k,
            label: k,
            type: 'rankedList'
          };
        }
      }
      return {
        key: k,
        label: k,
        type: 'count'
      };
    }
    if (v && typeof v === 'object') {
      const vals = Object.values(v);
      if (vals.length && vals.every(x => Number.isFinite(Number(x)))) {
        if (/alloc|budget|weight|points/i.test(k)) {
          return {
            key: k,
            label: k,
            type: 'allocation'
          };
        }
        return {
          key: k,
          label: k,
          type: 'scaleGroup'
        };
      }
    }
    if (typeof v === 'string') {
      if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v)) {
        return {
          key: k,
          label: k,
          type: 'color'
        };
      }
      return {
        key: k,
        label: k,
        type: 'choice'
      };
    }
    return null;
  }).filter(Boolean);
}
function inferSkillResultSchemaFromAnswers(answers) {
  const votes = new Map();
  (answers || []).forEach(entry => {
    inferSkillResultSchema(entry?.answer).forEach(field => {
      if (!votes.has(field.key)) votes.set(field.key, new Map());
      const byType = votes.get(field.key);
      byType.set(field.type, (byType.get(field.type) || 0) + 1);
    });
  });
  let winningVotes = 0;
  let totalVotes = 0;
  const schema = [...votes.entries()].map(([key, byType]) => {
    const sorted = [...byType.entries()].sort((a, b) => b[1] - a[1]);
    winningVotes += sorted[0][1];
    totalVotes += sorted.reduce((sum, [, count]) => sum + count, 0);
    return {
      key,
      label: key,
      type: sorted[0][0]
    };
  });
  return {
    schema,
    confidence: totalVotes ? winningVotes / totalVotes : 0
  };
}
function SkillRawResponses({
  answers,
  maxVisible = 10
}) {
  const {
    t
  } = useRegion();
  const [showAll, setShowAll] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const visible = showAll ? answers : answers.slice(0, maxVisible);
  if (!answers.length) {
    return <Typography variant="body2" color="text.secondary">{t.resultsSkillNoResponses}</Typography>;
  }
  return <Box sx={{
    mt: 1
  }}>
      <Typography variant="caption" color="text.secondary" sx={{
      display: 'block',
      mb: 1
    }}>
        {t.resultsSkillRawHint}
      </Typography>
      {showJson && visible.map((entry, idx) => {
      const shown = entry.shown_images?.length ? entry.shown_images : [];
      return <Paper key={idx} variant="outlined" sx={{
        p: 1.5,
        mb: 1,
        bgcolor: 'grey.50',
        borderRadius: 1
      }}>
            <Typography variant="caption" color="text.secondary" sx={{
          display: 'block',
          mb: 0.5
        }}>
              {tf(t.resultsSkillResponseN, {
            n: idx + 1
          })}
            </Typography>
            {showJson && <Typography component="pre" variant="body2" sx={{
          m: 0,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          fontFamily: 'monospace',
          fontSize: '0.8rem'
        }}>
                {formatSkillAnswerForDisplay(entry.answer)}
              </Typography>}
            {shown.length > 0 && <Typography variant="caption" color="text.secondary" sx={{
          display: 'block',
          mt: 1
        }}>
                {t.resultsSkillStimulusMedia}{' '}
                {shown.map(u => shortName(u)).join(' · ')}
              </Typography>}
          </Paper>;
    })}
      <Box sx={{
      display: 'flex',
      gap: 1,
      flexWrap: 'wrap',
      mt: 0.5
    }}>
        <Button size="small" onClick={() => setShowJson(v => !v)}>
          {showJson ? t.resultsSkillHideRawJson : t.resultsSkillShowRawJson}
        </Button>
        {showJson && answers.length > maxVisible && <Button size="small" onClick={() => setShowAll(v => !v)}>
            {showAll ? t.resultsSkillShowLess : tf(t.resultsSkillShowAllN, {
          n: answers.length
        })}
          </Button>}
      </Box>
    </Box>;
}
function skillAnswerStimulusKey(entry) {
  const answer = entry?.answer;
  const shown = entry?.shown_images || [];
  const key = imageStimulusKey(answer, shown);
  if (key && key !== '(unknown_image)') return key;
  const video = answer?.videoUrl || answer?.video_url;
  if (video) return mediaFilenameKey(typeof video === 'string' ? video : video?.url || '');
  return '(no_media)';
}

/** The single native analysis renderer used by native questions and Skill fields. */
function renderNativeQuestionAnalysisBody(question, answers, allResponses, surveyConfig) {
  const type = question?.type || 'text';
  // A plain question answered about an image (same screen as an image question) also gets a table per image.
  const byImage = <PerImageAnswers question={question} answers={answers} surveyConfig={surveyConfig} />;
  if (type === 'rating') return <><IrrSummary responses={allResponses} question={question} /><RatingDistribution answers={answers} rateMin={question.rateMin ?? 1} rateMax={question.rateMax ?? 5} minLabel={question.minRateDescription} maxLabel={question.maxRateDescription} />{byImage}</>;
  if (type === 'number') return <><NumberDistribution answers={answers} question={question} />{byImage}</>;
  if (type === 'radiogroup' || type === 'dropdown') return <><ChoiceDistribution answers={answers} choices={question.choices} />{byImage}</>;
  if (type === 'checkbox') return <><ChoiceDistribution answers={answers} choices={question.choices} isCheckbox />{byImage}</>;
  if (type === 'boolean') return <><BooleanDistribution answers={answers} />{byImage}</>;
  if (type === 'consent') return <BooleanDistribution answers={answers} />;
  if (type === 'comment' || type === 'text') return question.inputType === 'number' ? <NumberDistribution answers={answers} question={question} /> : <TextAnswers answers={answers} />;
  if (type === 'matrix') return <MatrixDistribution answers={answers} rows={question.rows} columns={question.columns} />;
  if (type === 'ranking') return rankCountOf(question) ? <TopNRanking answers={answers} choices={question.choices} top={rankCountOf(question)} /> : <RankingDistribution answers={answers} choices={question.choices} />;
  if (type === 'slidergroup') return <><IrrSummary responses={allResponses} question={question} /><SliderGroupAnalysis question={question} answers={answers} /></>;
  if (type === 'imageslidergroup' || type === 'mediaslidergroup') return <><IrrSummary responses={allResponses} question={question} /><ImageSliderGroupAnalysis question={question} answers={answers} /></>;
  if (type === 'pointallocation') return <PointAllocationAnalysis question={question} answers={answers} />;
  if (type === 'imagepointallocation' || type === 'mediapointallocation') return <ImagePointAllocationAnalysis question={question} answers={answers} />;
  if (type === 'imageannotation') return <AnnotationAnalysis answers={answers} questionName={question.name} responses={allResponses} />;
  if (type === 'mapannotation') return null;
  if (type === 'imagepicker' || type === 'mediapicker') return <><IrrSummary responses={allResponses} question={question} /><ImagePickerDistribution question={question} allResponses={allResponses} surveyConfig={surveyConfig} /></>;
  if (['image_rating', 'imagerating', 'image_ranking', 'imageranking', 'mediaranking', 'image_boolean', 'imageboolean', 'image_checkbox', 'imagecheckbox', 'mediacheckbox', 'image_matrix', 'imagematrix', 'mediamatrix', 'mediarating', 'mediaboolean'].includes(type)) return <>
      {['imagerating', 'image_rating', 'mediarating'].includes(type) && <IrrSummary responses={allResponses} question={question} />}
      <ImageQuestionAnalysis answers={answers} type={type} question={question} />
    </>;
  return null;
}

/**
 * A question an SP-Scheme page records in its own format: the platform keeps
 * the values and exports them, and says plainly that it does not analyse them.
 */
const SITE_RECORD_SHOW_CHARS = 60000;
function recordText(value) {
  const text = JSON.stringify(value, null, 2) ?? '';
  return text.length > SITE_RECORD_SHOW_CHARS ? `${text.slice(0, SITE_RECORD_SHOW_CHARS)}\n…` : text;
}

/** What an SP-Scheme page saved and sent for one participant, as recorded. */
export function SitePageRecords({ row, zh = false }) {
  const state = row?.responses?.[SP_SITE_STATE_KEY];
  const stateKeys = state && typeof state === 'object' ? Object.keys(state) : [];
  const requests = Array.isArray(row?.responses?.[SP_SITE_REQUESTS_KEY]) ? row.responses[SP_SITE_REQUESTS_KEY] : [];
  if (!stateKeys.length && !requests.length) return null;
  const pre = { m: 0, p: 1, maxHeight: 320, overflow: 'auto', fontSize: '0.8rem', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', bgcolor: 'grey.50', borderRadius: 1 };
  return <Box sx={{ mt: 2 }} data-testid="results-site-records">
    <Typography fontWeight={700}>{zh ? '页面记录' : 'Page records'}</Typography>
    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
      {zh ? '页面自己保存和发出的数据，原样记录，也在导出的原始 JSON 里。' : 'What the page saved and sent, as recorded; also in the raw JSON of the export.'}
    </Typography>
    {stateKeys.map(key => <Box key={key} sx={{ mb: 1.5 }}>
      <Typography variant="body2" sx={{ fontWeight: 600, fontFamily: 'monospace' }}>
        {key.startsWith('sp-media:') ? (zh ? `媒体库图片（${key.slice(9)}）` : `Media library images (${key.slice(9)})`) : key}
      </Typography>
      <Box component="pre" sx={pre}>{recordText(state[key])}</Box>
    </Box>)}
    {requests.length > 0 && <Box sx={{ mb: 1.5 }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{zh ? `页面发出的请求（${requests.length} 条）` : `Requests the page sent (${requests.length})`}</Typography>
      <Box component="pre" sx={pre}>{recordText(requests)}</Box>
    </Box>}
  </Box>;
}

function CustomRecordAnalysis({ question, answers, allResponses, site = false, task = false, hideNotice = false }) {
  const { language } = useRegion();
  const zh = isChineseLanguage(language);
  const records = (answers || []).filter((a) => a !== undefined && a !== null);
  const sample = records.slice(0, 5).map((a) => {
    try { return JSON.stringify(a); } catch { return String(a); }
  });
  return <Box data-testid="custom-record-analysis">
      {!hideNotice && <Alert severity="warning" sx={{ mb: 1.5 }}>
        {task ? (zh
          ? `这是高级自定义任务：交互由你自己的 HTML 定义，平台不知道它的含义，所以不做分析也不做统计。回答已原样记录，请导出 CSV 或 JSON 后自行分析。共 ${records.length} 条记录。`
          : `This is an advanced custom task: its interaction is your own HTML, so the platform does not know what the answers mean and does not analyse or summarise them. Answers are recorded as sent; export the CSV or JSON and analyse them yourself. ${records.length} record(s).`) : site ? (zh
          ? `这份问卷是原样导入的页面（不符合 SP-Scheme），平台不知道它的题目含义，所以不分析也不统计。页面保存和发出的数据已原样记录，请导出 CSV 或 JSON 后自行分析。共 ${records.length} 条记录。`
          : `This survey is a page imported as it is (it does not match SP-Scheme), so the platform does not know what its answers mean and does not analyse or summarise them. What the page saved and sent is recorded as it is; export the CSV or JSON and analyse it yourself. ${records.length} record(s).`) : zh
          ? `这道题由页面按自己的格式记录（custom），平台不做任何分析，也不做统计。请导出 CSV 或 JSON 后自行处理。共 ${records.length} 条记录。`
          : `This question is recorded in the page's own format (custom). The platform does not analyse or summarise it; export the CSV or JSON and process it yourself. ${records.length} record(s).`}
      </Alert>}
      {sample.length > 0 && <Box component="pre" sx={{ m: 0, p: 1, bgcolor: 'grey.50', border: '1px solid', borderColor: 'divider', borderRadius: 1, fontSize: 12, maxHeight: 200, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
          {sample.join('\n')}
          {records.length > sample.length ? `\n… ${records.length - sample.length} more` : ''}
        </Box>}
    </Box>;
}

/** Render an adapted Skill field through the same chart components as its native question type. */
function NativeSkillFieldAnalysis({
  sourceQuestion,
  field,
  answers,
  allResponses,
  surveyConfig,
  showHeader = true
}) {
  const question = skillFieldNativeQuestion(sourceQuestion, field);
  const adaptedAnswers = adaptSkillAnswerEntries(sourceQuestion, field, answers);
  const adaptedStored = adaptResponsesForSkillField(sourceQuestion, field, allResponses || []);
  const type = question?.type;
  let body = null;
  if (question && adaptedAnswers.length) {
    body = renderNativeQuestionAnalysisBody(question, adaptedAnswers, adaptedStored.responses, surveyConfig);
    if (!body && type === 'skillquestion') {
      const PresetAnalysis = getPresetSkillAnalysis(question.skillId);
      body = PresetAnalysis ? <PresetAnalysis answers={adaptedAnswers} question={question} /> : null;
    }
  }
  // Adapter miss / unsupported native mapping → archetype summary (never silent blank).
  if (!body) {
    body = <SkillArchetypeFieldSummary field={field} answers={answers} />;
  }
  if (!showHeader) return body;
  return <Box sx={{
    mb: 2.5
  }}>
      <Typography variant="subtitle2" sx={{
      fontWeight: 700,
      mb: 1
    }}>
        {field.label || field.key}
        <Typography component="span" variant="caption" color="text.secondary" sx={{
        ml: 1
      }}>
          {type || field.type || 'field'} · n={adaptedAnswers.length || answers.length}
        </Typography>
      </Typography>
      {body}
    </Box>;
}
function SkillQuestionAnalysis({
  question,
  answers,
  allResponses,
  surveyConfig
}) {
  const {
    t
  } = useRegion();
  const [resolvedSchema, setResolvedSchema] = useState(() => Array.isArray(question.skillResultSchema) ? question.skillResultSchema : []);
  useEffect(() => {
    let cancelled = false;
    const skillId = question.skillId;
    if (!skillId || skillId.startsWith('preset_') || question.skillResultSchema?.length) {
      return undefined;
    }
    (async () => {
      try {
        const skill = await getSkillById(skillId, question.skillRevision || null);
        if (!cancelled) {
          if (!question.skillResultSchema?.length) setResolvedSchema(skill?.resultSchema || []);
        }
      } catch {
        // The frozen schema/raw answer remains usable if the library entry is unavailable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [question.skillId, question.skillRevision, question.skillResultSchema]);
  const enrichedAnswers = useMemo(() => filterAnswersForSkill(enrichSkillAnswers(answers), question.skillId), [answers, question.skillId]);
  const droppedCount = answers.length - enrichedAnswers.length;
  // Historical contracts allowed scalar/array answers. Preserve the raw value,
  // but wrap it in memory so typed analysis can use the normal object pipeline.
  const objAnswers = enrichedAnswers.map(entry => ({
    ...entry,
    originalAnswer: entry.answer,
    answer: entry.answer && typeof entry.answer === 'object' && !Array.isArray(entry.answer) ? entry.answer : {
      value: entry.answer
    }
  }));
  const PresetAnalysis = getPresetSkillAnalysis(question.skillId);
  if (PresetAnalysis) {
    if (!objAnswers.length) {
      return <Typography variant="body2" color="text.secondary">{t.resultsSkillNoResponses}</Typography>;
    }
    return <Box>
        <IrrSummary responses={allResponses} question={question} />
        {droppedCount > 0 && <Alert severity="warning" sx={{
        mb: 2
      }}>
            Ignored {droppedCount} response{droppedCount === 1 ? '' : 's'} with the wrong answer shape
            (cross-contamination from an older bug when multiple skills shared one page).
          </Alert>}
        <PresetAnalysis answers={objAnswers} question={question} />
      </Box>;
  }
  if (!objAnswers.length) {
    return <Typography variant="body2" color="text.secondary">{t.resultsSkillNoResponses}</Typography>;
  }
  let schema = resolvedSchema;
  if (!schema?.length && question.skillId?.startsWith('preset_')) {
    schema = getPresetSkill(question.skillId.replace(/^preset_/, ''))?.resultSchema;
  }
  let inferredContract = null;
  if (!schema?.length && objAnswers.length) {
    inferredContract = inferSkillResultSchemaFromAnswers(objAnswers);
    schema = inferredContract.schema;
  }
  if (Array.isArray(schema)) {
    schema = schema.filter(f => f.key !== 'mode');
  }
  const contractMismatchCount = objAnswers.filter(({
    answer
  }) => {
    const check = checkAnswerAgainstResultSchema(answer, schema || [], question.skillConfig);
    return !check.recorded || check.fields.some(field => !field.ok);
  }).length;

  // Like imagerating / preset skills: charts rank or overlay by media inside each field.
  // No text-style "response list / readable summary" subsections.
  const chartSchema = (schema || []).filter(f => {
    if (!f?.key) return false;
    if (skillFieldNativeQuestion(question, f)) return true;
    if (['path', 'points', 'polygon', 'bbox', 'box', 'weights', 'allocations'].includes(f.key) && f.type === 'count') return false;
    return true;
  });
  const nativeParityContract = !inferredContract && chartSchema.length === 1 && !!skillFieldNativeQuestion(question, chartSchema[0]);
  return <Box>
      {droppedCount > 0 && <Alert severity="warning" sx={{
      mb: 2
    }}>
          Ignored {droppedCount} response{droppedCount === 1 ? '' : 's'} with the wrong answer shape
          (cross-contamination from an older bug when multiple skills shared one page).
        </Alert>}
      {contractMismatchCount > 0 && <Alert severity="warning" sx={{
      mb: 2
    }}>
          contract_mismatch: {contractMismatchCount} response{contractMismatchCount === 1 ? '' : 's'} did not match the frozen Skill result schema. Raw JSON is preserved below.
        </Alert>}
      {inferredContract && <Alert severity="info" sx={{
      mb: 2
    }}>
          Missing historical contract: inferred from {objAnswers.length} responses with {Math.round(inferredContract.confidence * 100)}% field-type agreement. This inference is read-only and was not written back.
        </Alert>}
      {chartSchema.length > 0 ? <Box sx={{
      mb: 1
    }}>
          {chartSchema.map(field => <NativeSkillFieldAnalysis key={field.key} sourceQuestion={question} field={field} answers={objAnswers} allResponses={allResponses} surveyConfig={surveyConfig} showHeader={chartSchema.length > 1} />)}
        </Box> : <Typography variant="body2" color="text.secondary">
          {t.resultsSkillNoResponses}
        </Typography>}
      {!nativeParityContract && <SkillRawResponses answers={enrichedAnswers} maxVisible={10} />}
    </Box>;
}

// ─── Text ranking analysis ────────────────────────────────────────────────────
// answer = [choiceValue_rank1, choiceValue_rank2, ...]
function RankingDistribution({
  answers,
  choices
}) {
  const labelMap = {};
  (choices || []).forEach(c => {
    if (typeof c === 'object' && c !== null) labelMap[c.value] = c.text || c.value;else labelMap[c] = c;
  });
  const rankPositions = {};
  const rankingLists = [];
  for (const {
    answer
  } of answers) {
    const ranked = Array.isArray(answer) ? answer : [];
    if (ranked.length) rankingLists.push(ranked);
    ranked.forEach((val, idx) => {
      if (!rankPositions[val]) rankPositions[val] = [];
      rankPositions[val].push(idx + 1);
    });
  }
  const items = Object.keys(rankPositions);
  const nItems = items.length;
  const bordaMap = computeBordaScores(rankPositions, nItems);
  const sorted = Object.entries(rankPositions).map(([val, ranks]) => ({
    val,
    avg: average(ranks),
    sd: stdDev(ranks) ?? 0,
    borda: bordaMap[val]?.borda,
    n: ranks.length
  })).sort((a, b) => (a.avg ?? 999) - (b.avg ?? 999));
  const maxRank = sorted.length;
  const w = kendallW(rankingLists, items);
  return <Box>
      {w != null && <Alert severity={w >= 0.5 ? 'success' : 'info'} sx={{
      mb: 2
    }}>
          Kendall&apos;s W = {w.toFixed(3)} — {interpretKendallW(w)}
        </Alert>}
      <Box sx={{
      display: 'flex',
      justifyContent: 'space-between',
      mb: 1
    }}>
        <Typography variant="caption" color="text.secondary">
          Average rank (1 = top) · Borda score · SD · use card Export for CSV
        </Typography>
      </Box>
      {sorted.map(({
      val,
      avg,
      sd,
      borda,
      n
    }, idx) => <Box key={val} sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1.5,
      mb: 1
    }}>
          <Chip size="small" label={`#${idx + 1}`} color={idx === 0 ? 'primary' : 'default'} sx={{
        width: 44
      }} />
          <Typography variant="body2" sx={{
        width: 160,
        flexShrink: 0
      }} noWrap>
            {labelMap[val] || val}
          </Typography>
          <Box sx={{
        flex: 1,
        height: 10,
        bgcolor: 'grey.100',
        borderRadius: 1,
        overflow: 'hidden'
      }}>
            <Box sx={{
          height: '100%',
          width: `${pct(maxRank - (avg ?? maxRank) + 1, maxRank)}%`,
          bgcolor: BAR_COLORS[idx % BAR_COLORS.length]
        }} />
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{
        width: 150,
        textAlign: 'right'
      }}>
            avg {avg?.toFixed(2) ?? '–'} ±{sd?.toFixed(2)} · Borda {borda?.toFixed(1)} · n={n}
          </Typography>
        </Box>)}
      {sorted.length === 0 && <Typography variant="body2" color="text.secondary">No responses yet.</Typography>}
    </Box>;
}

// "Pick the N most important and order them": every item, including those few people chose.
function TopNRanking({
  answers,
  choices,
  top
}) {
  const L = useL();
  const labelMap = {};
  (choices || []).forEach(c => {
    if (typeof c === 'object' && c !== null) labelMap[c.value] = c.text || c.value;else labelMap[c] = c;
  });
  const lists = answers.map(({
    answer
  }) => Array.isArray(answer) ? answer.map(String) : []).filter(list => list.length);
  const rows = topNRanking(lists, Object.keys(labelMap), top);
  const maxPoints = top;
  return <Box data-testid="ranking-top-n">
      <Typography variant="caption" color="text.secondary" sx={{
      display: 'block',
      mb: 1
    }}>
        {L(`Each person ranked their top ${top}: 1st = ${top} points … ${top}th = 1, not chosen = 0. Points are the mean over ${lists.length} answers.`, `每人只排前 ${top} 个：第 1 名 ${top} 分……第 ${top} 名 1 分，没选中 0 分；分数是 ${lists.length} 份回答的平均。`)}
      </Typography>
      {rows.map(({
      val,
      points,
      chosen,
      share,
      avgRank
    }, idx) => <Box key={val} sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1.5,
      mb: 1
    }}>
          <Chip size="small" label={`#${idx + 1}`} color={idx === 0 ? 'primary' : 'default'} sx={{
        width: 44
      }} />
          <Typography variant="body2" sx={{
        width: 160,
        flexShrink: 0
      }} noWrap>
            {labelMap[val] || val}
          </Typography>
          <Box sx={{
        flex: 1,
        height: 10,
        bgcolor: 'grey.100',
        borderRadius: 1,
        overflow: 'hidden'
      }}>
            <Box sx={{
          height: '100%',
          width: `${pct(points, maxPoints)}%`,
          bgcolor: BAR_COLORS[idx % BAR_COLORS.length]
        }} />
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{
        width: 190,
        textAlign: 'right'
      }}>
            {L(`${points.toFixed(2)} pts · top ${top}: ${chosen} (${Math.round(share * 100)}%)${avgRank != null ? ` · avg place ${avgRank.toFixed(1)}` : ''}`, `${points.toFixed(2)} 分 · 进前 ${top}：${chosen} 人（${Math.round(share * 100)}%）${avgRank != null ? ` · 平均第 ${avgRank.toFixed(1)}` : ''}`)}
          </Typography>
        </Box>)}
      {lists.length === 0 && <Typography variant="body2" color="text.secondary">{L('No responses yet.', '还没有回答。')}</Typography>}
    </Box>;
}

// ─── Native slider group / point allocation analysis ─────────────────────────

function useImageUrlResolver() {
  const resolvedUrl = useContext(ImageResolverContext);
  return value => {
    if (!value) return null;
    if (resolvedUrl?.has(value)) return resolvedUrl.get(value);
    if (typeof value === 'string' && (value.startsWith('http') || value.startsWith('/'))) return value;
    const key = imageKeyFromShown(value);
    return resolvedUrl?.get(key) || resolvedUrl?.get(value) || null;
  };
}

/**
 * Bottom tab per slider dimension (attribute); ranking inside is by image only
 * (imageslidergroup / mediaslidergroup).
 */
function ImageSliderGroupAnalysis({
  question,
  answers
}) {
  const getImageUrl = useImageUrlResolver();
  const dims = question.dimensions || [];
  const [tab, setTab] = useState(0);
  const dimKeys = dims.length ? dims.map(d => d.id) : [...new Set((answers || []).flatMap(({
    answer
  }) => answer && typeof answer === 'object' ? Object.keys(answer) : []))];
  const safeTab = Math.min(tab, Math.max(0, dimKeys.length - 1));
  const dimId = dimKeys[safeTab];
  const dimDef = dims.find(d => d.id === dimId);
  const {
    min: scaleMin,
    max: scaleMax
  } = sliderScale(dimDef, question);
  const dimTitle = dimDef ? dimensionDisplayName(dimDef, safeTab) : dimId;
  const {
    allVals,
    rankedItems
  } = useMemo(() => {
    if (!dimId) return {
      allVals: [],
      rankedItems: []
    };
    const vals = [];
    const perImage = {};
    for (const {
      answer,
      shown_images
    } of answers || []) {
      if (!shown_images?.length || typeof answer !== 'object' || !answer) continue;
      if (answer[dimId] == null || answer[dimId] === '') continue;
      const val = Number(answer[dimId]);
      if (!Number.isFinite(val)) continue;
      vals.push(val);
      const img = shown_images[0];
      const key = stimulusUnitKey(shown_images);
      if (!perImage[key]) perImage[key] = {
        url: img,
        vals: []
      };
      perImage[key].vals.push(val);
    }
    const ranked = Object.entries(perImage).map(([key, {
      url,
      vals: imgVals
    }]) => {
      const avg = average(imgVals);
      return {
        key,
        url,
        value: avg ?? scaleMin,
        label: `${avg?.toFixed(2) ?? '–'} / ${scaleMax} · n=${imgVals.length}`
      };
    }).sort((a, b) => b.value - a.value);
    return {
      allVals: vals,
      rankedItems: ranked
    };
  }, [answers, dimId, scaleMin, scaleMax]);
  if (!dimKeys.length) {
    return <Typography variant="body2" color="text.secondary">No dimensions configured.</Typography>;
  }
  const mean = average(allVals);
  const sd = stdDev(allVals) ?? 0;
  return <Box>
      <Box sx={{
      display: 'flex',
      justifyContent: 'space-between',
      mb: 0.5
    }}>
        <Typography variant="caption" color="text.secondary">{dimDef?.left || ''}</Typography>
        <Typography variant="caption" fontWeight={700}>
          {mean != null ? `avg ${mean.toFixed(2)} ± ${sd.toFixed(2)} (n=${allVals.length})` : 'no data'}
        </Typography>
        <Typography variant="caption" color="text.secondary">{dimDef?.right || ''}</Typography>
      </Box>
      {allVals.length > 0 && <DescriptiveStatsLine nums={allVals} />}
      {allVals.length >= 3 && <DensityHistogramChart scores={allVals} domainMin={scaleMin} domainMax={scaleMax} title={`${dimTitle} — score distribution`} caption="Blue bars: histogram (density). Orange curve: fitted normal PDF." xLabel={`Score (${scaleMin}–${scaleMax})`} padB={40} chartH={200} />}
      {rankedItems.length > 0 && <CompactImageRanking title={null} items={rankedItems} getImageUrl={getImageUrl} maxValue={scaleMax} formatLabel={(_, label) => label} />}
      {allVals.length === 0 && <Typography variant="body2" color="text.secondary">No responses yet.</Typography>}
      <Tabs value={safeTab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{
      mt: 1,
      borderTop: 1,
      borderColor: 'divider',
      minHeight: 40,
      '& .MuiTab-root': {
        minHeight: 40,
        textTransform: 'none',
        fontSize: 13
      }
    }}>
        {dimKeys.map((id, index) => {
        const def = dims.find(d => d.id === id);
        const label = def ? dimensionDisplayName(def, index) : id;
        return <Tab key={id} label={label} />;
      })}
      </Tabs>
      <Typography variant="caption" color="text.secondary" sx={{
      mt: 0.5,
      display: 'block'
    }}>
        Attribute: {dimTitle}
      </Typography>
    </Box>;
}

/**
 * Bottom tab per allocation choice (attribute); ranking inside is by image only
 * (imagepointallocation / mediapointallocation).
 */
function ImagePointAllocationAnalysis({
  question,
  answers
}) {
  const getImageUrl = useImageUrlResolver();
  const choices = (question.choices || []).map(c => typeof c === 'object' ? c : {
    value: c,
    text: c
  });
  const budget = question.budget || 100;
  const [tab, setTab] = useState(0);
  const choiceKeys = choices.length ? choices.map(c => c.value) : [...new Set((answers || []).flatMap(({
    answer
  }) => answer && typeof answer === 'object' ? Object.keys(answer) : []))];
  const safeTab = Math.min(tab, Math.max(0, choiceKeys.length - 1));
  const choiceKey = choiceKeys[safeTab];
  const choiceDef = choices.find(c => c.value === choiceKey);
  const choiceLabel = choiceDef ? choiceDef.text || choiceDef.value : choiceKey;
  let compliant = 0;
  (answers || []).forEach(({
    answer
  }) => {
    if (!answer || typeof answer !== 'object') return;
    if (allocationStatus(answer, question).valid) compliant += 1;
  });
  const rankedItems = useMemo(() => {
    if (!choiceKey) return [];
    const perImage = {};
    for (const {
      answer,
      shown_images
    } of answers || []) {
      if (!shown_images?.length || typeof answer !== 'object' || !answer) continue;
      const pts = Number(answer[choiceKey]);
      if (Number.isNaN(pts)) continue;
      const img = shown_images[0];
      const key = stimulusUnitKey(shown_images);
      if (!perImage[key]) perImage[key] = {
        url: img,
        vals: []
      };
      perImage[key].vals.push(pts);
    }
    return Object.entries(perImage).map(([key, {
      url,
      vals
    }]) => {
      const avg = average(vals);
      return {
        key,
        url,
        value: avg ?? 0,
        label: `${avg?.toFixed(1) ?? '–'} / ${budget} pts · n=${vals.length}`
      };
    }).sort((a, b) => b.value - a.value);
  }, [answers, choiceKey, budget]);
  if (!choiceKeys.length) {
    return <Typography variant="body2" color="text.secondary">No allocation choices configured.</Typography>;
  }
  return <Box>
      <Typography variant="caption" color="text.secondary" sx={{
      display: 'block',
      mb: 1
    }}>
        Within budget (partial use allowed): {compliant}/{answers.length} ({pct(compliant, answers.length)}%) ·
        Full budget used: {answers.filter(({
        answer
      }) => allocationStatus(answer, question).full).length}/{answers.length}
      </Typography>
      {rankedItems.length > 0 ? <CompactImageRanking title={null} items={rankedItems} getImageUrl={getImageUrl} maxValue={budget} formatLabel={(_, label) => label} /> : <Typography variant="body2" color="text.secondary">No responses yet.</Typography>}
      <Tabs value={safeTab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{
      mt: 1,
      borderTop: 1,
      borderColor: 'divider',
      minHeight: 40,
      '& .MuiTab-root': {
        minHeight: 40,
        textTransform: 'none',
        fontSize: 13
      }
    }}>
        {choiceKeys.map(ck => {
        const def = choices.find(c => c.value === ck);
        return <Tab key={ck} label={def ? def.text || def.value : ck} />;
      })}
      </Tabs>
      <Typography variant="caption" color="text.secondary" sx={{
      mt: 0.5,
      display: 'block'
    }}>
        Attribute: {choiceLabel}
      </Typography>
    </Box>;
}
function SliderGroupAnalysis({
  question,
  answers
}) {
  const dims = question.dimensions || [];
  const firstScale = sliderScale(dims[0], question);
  const comparable = dims.every(d => {
    const scale = sliderScale(d, question);
    return scale.min === firstScale.min && scale.max === firstScale.max;
  });
  const stats = dims.map(d => {
    const vals = answers.map(a => a.answer && a.answer[d.id] != null && a.answer[d.id] !== '' ? Number(a.answer[d.id]) : NaN).filter(Number.isFinite);
    const mean = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
    const sd = stdDev(vals) ?? 0;
    return {
      ...d,
      mean,
      sd,
      n: vals.length,
      vals,
      scale: sliderScale(d, question)
    };
  });
  return <Box>
      {comparable ? <SemanticProfileChart dimensions={stats} scaleMin={firstScale.min} scaleMax={firstScale.max} /> : <Alert severity="info" sx={{
      mb: 2
    }}>Dimensions use different ranges. Read each distribution on its own scale.</Alert>}
      {stats.map(s => <Box key={s.id} sx={{
      mb: 2
    }}>
          <Box sx={{
        display: 'flex',
        justifyContent: 'space-between',
        mb: 0.25
      }}>
            <Typography variant="caption" color="text.secondary">{s.left}</Typography>
            <Typography variant="caption" fontWeight={700}>
              {s.mean !== null ? `avg ${s.mean.toFixed(2)} ± ${s.sd.toFixed(2)} (n=${s.n})` : 'no data'}
            </Typography>
            <Typography variant="caption" color="text.secondary">{s.right}</Typography>
          </Box>
          {s.vals?.length >= 3 && <DensityHistogramChart scores={s.vals} domainMin={s.scale.min} domainMax={s.scale.max} title={`${dimensionDisplayName(s)} distribution`} padB={40} chartH={180} />}
        </Box>)}
    </Box>;
}
function PointAllocationAnalysis({
  question,
  answers
}) {
  const choices = (question.choices || []).map(c => typeof c === 'object' ? c : {
    value: c,
    text: c
  });
  const budget = question.budget || 100;
  let compliant = 0;
  const stats = choices.map(c => {
    const vals = answers.map(a => a.answer && typeof a.answer === 'object' ? Number(a.answer[c.value]) || 0 : 0);
    const mean = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
    const sd = stdDev(vals) ?? 0;
    return {
      ...c,
      mean,
      sd,
      vals
    };
  });
  answers.forEach(({
    answer
  }) => {
    if (!answer || typeof answer !== 'object') return;
    if (allocationStatus(answer, question).valid) compliant += 1;
  });
  const maxMean = Math.max(...stats.map(s => s.mean), 1);
  const allInOne = answers.filter(({
    answer
  }) => {
    if (!answer || typeof answer !== 'object') return false;
    const vals = Object.values(answer).map(Number);
    const max = Math.max(...vals);
    return max >= budget * 0.99;
  }).length;
  return <Box>
      <Typography variant="caption" color="text.secondary" sx={{
      display: 'block',
      mb: 1
    }}>
        Within budget (partial use allowed): {compliant}/{answers.length} ({pct(compliant, answers.length)}%) ·
        Full budget used: {answers.filter(({
        answer
      }) => allocationStatus(answer, question).full).length}/{answers.length} ·
        All-in-one allocation: {allInOne} ({pct(allInOne, answers.length)}%)
      </Typography>
      {stats.map(s => <Box key={s.value} sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1.5,
      mb: 1
    }}>
          <Typography variant="caption" sx={{
        width: 140,
        flexShrink: 0
      }} noWrap>{s.text}</Typography>
          <Box sx={{
        flex: 1,
        height: 14,
        bgcolor: 'grey.100',
        borderRadius: 1,
        overflow: 'hidden'
      }}>
            <Box sx={{
          width: `${s.mean / maxMean * 100}%`,
          height: '100%',
          bgcolor: 'primary.main'
        }} />
          </Box>
          <Typography variant="caption" fontWeight={700} sx={{
        width: 110,
        textAlign: 'right'
      }}>
            {s.mean.toFixed(1)} ± {s.sd.toFixed(1)}
          </Typography>
        </Box>)}
    </Box>;
}

// The page code the AI analysis reads field meanings from: the uploaded page
// for a site survey, the task's own HTML for an advanced custom task.
const taskHtmlCache = new Map();
export async function analysisPageHtml(question, surveyConfig) {
  const skillId = question?.type === 'skillquestion' ? String(question.skillId || '') : '';
  if (!skillId || skillId.startsWith('preset_')) return surveyConfig?.spSite?.html || '';
  const key = `${skillId}@${question.skillRevision || ''}`;
  if (!taskHtmlCache.has(key)) {
    taskHtmlCache.set(key, getSkillById(skillId, question.skillRevision || null).then((skill) => skill?.sourceHtml || '').catch(() => ''));
  }
  return taskHtmlCache.get(key);
}

// A question that changed between the versions looked at: why its cards are
// apart, and the one press that puts them together where the answers allow it.
function QuestionVersionLine({ question, language, onJoin }) {
  const zh = isChineseLanguage(language);
  const listed = (names) => (zh ? String(names || '').replace(/, /g, '、') : String(names || ''));
  const press = (together) => (event) => { event.stopPropagation(); onJoin?.(question.spSource, together); };
  const link = { textTransform: 'none', minWidth: 0, p: 0, ml: 0.75, fontSize: 'inherit', lineHeight: 'inherit', verticalAlign: 'baseline' };
  if (question.spJoined) {
    // Options only some versions offered, said once per group of versions.
    const byVersions = new Map();
    (question.spJoinedOptions || []).forEach(option => byVersions.set(option.versions, [...(byVersions.get(option.versions) || []), option.text]));
    const some = [...byVersions].map(([versions, texts]) => (zh
      ? `${texts.map(text => `「${text}」`).join('')}只有 ${listed(versions)} 有`
      : `${texts.map(text => `"${text}"`).join(', ')} ${texts.length > 1 ? 'were' : 'was'} offered in ${versions} only`));
    return <Typography variant="caption" color="text.secondary" component="div" data-testid="question-joined" sx={{ mb: 0.3 }}>
        {zh ? `${listed(question.spJoined)} 合在一起看。${some.length ? `选项${some.join('，')}。` : ''}` : `${question.spJoined} together.${some.length ? ` ${some.join('; ')}.` : ''}`}
        {onJoin && <Button size="small" data-testid="question-split" onClick={press(false)} sx={link}>{zh ? '按版本分开' : 'Apart by version'}</Button>}
      </Typography>;
  }
  if (!question.spVersionSplit) return null;
  if (question.spJoinable) {
    return <Typography variant="caption" color="text.secondary" component="div" data-testid="question-join-line" sx={{ mb: 0.3 }}>
        {zh ? '选项和其他版本不同，所以分开显示。' : 'Its options differ from the other versions, so it is shown apart.'}
        {onJoin && <Button size="small" data-testid="question-join" onClick={press(true)} sx={link}>{zh ? '合在一起看' : 'Look at them together'}</Button>}
      </Typography>;
  }
  const why = {
    type: ['The question type differs from the other versions, so the answers cannot be put together.', '题型和其他版本不同，答案不能合并，所以分开显示。'],
    scale: ['The scale differs from the other versions: the scores cannot be added up, so it is shown apart.', '量表范围和其他版本不同，分数不能直接合并，所以分开显示。'],
    options: ['Its options differ from the other versions; for this question type the answers cannot be put together.', '选项和其他版本不同，这种题型的答案不能直接合并，所以分开显示。'],
  }[question.spSplitWhy] || ['The answer format differs from the other versions, so it is shown apart.', '答案格式和其他版本不同，所以分开显示。'];
  return <Typography variant="caption" color="text.secondary" component="div" data-testid="question-split-why" sx={{ mb: 0.3 }}>
      {zh ? why[1] : why[0]}
    </Typography>;
}

// ─── Question Card ────────────────────────────────────────────────────────────

export function QuestionCard({
  question,
  answers,
  totalResponses,
  questionNumber,
  allResponses,
  surveyConfig,
  exportResponses,
  onExplain,
  aiAnalysis = null,
  onSaveAiAnalysis = null,
  onJoinVersions = null,
  defaultExpanded = false,
  // Studio: the figure and export buttons show once the card is open.
  plain = false
}) {
  const {
    t,
    language
  } = useRegion();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState(false);
  const exportLock = React.useRef(false);
  const type = question.type || 'text';
  // A page imported as it is: the platform does not know its questions, so nothing is analysed.
  // A page built to SP-Scheme declares its own questions and is analysed as usual.
  const siteSurvey = Boolean(surveyConfig?.spSite?.convertedFrom);
  // An advanced custom task (a skill question that is not a built-in preset) is the researcher's own HTML.
  const customTask = type === 'skillquestion' && !String(question.skillId || '').startsWith('preset_');
  const presetSkill = type === 'skillquestion' && !customTask ? getPresetSkill(question.skillId) : null;
  // A custom question or task is recorded as sent and analysed by the researcher.
  const unanalysedType = siteSurvey || type === 'custom' || customTask;
  // An AI analysis the researcher generated turns the card back into an analysed one.
  const aiReady = unanalysedType && Boolean(onSaveAiAnalysis) && !isDisplayOnlyQuestion(question);
  const aiRecords = useMemo(() => (aiReady ? buildAnalysisRecords(allResponses, question, { site: siteSurvey, titles: questionTitleMap(surveyConfig) }) : []), [aiReady, allResponses, question, siteSurvey, surveyConfig]);
  const unanalysed = unanalysedType && !aiAnalysis;
  // An "A / B" question of an AI page whose rounds record the two files elsewhere: the same answers as pictures.
  const pictureBlocks = useMemo(() => {
    if (!expanded || unanalysedType || !surveyConfig?.spSite) return null;
    const block = companionPairwiseBlock(allResponses, question);
    return block ? { blocks: computeAnalysisBlocks([block]), media: NO_EXTRA_MEDIA } : null;
  }, [expanded, unanalysedType, surveyConfig, allResponses, question]);
  // A custom task's own HTML tells the model what the recorded fields mean.
  const [taskHtml, setTaskHtml] = useState('');
  useEffect(() => {
    if (!aiReady || !customTask) return undefined;
    let cancelled = false;
    analysisPageHtml(question, surveyConfig).then(html => { if (!cancelled) setTaskHtml(html); });
    return () => { cancelled = true; };
  }, [aiReady, customTask, question, surveyConfig]);
  const pageHtml = customTask ? taskHtml : (surveyConfig?.spSite?.html || '');
  const zh = isChineseLanguage(language);
  const typeLabel = customTask ? (zh ? '高级自定义任务' : 'Advanced custom task')
    : presetSkill ? `${zh ? '交互题' : 'Interactive'} · ${presetSkill.builderLabel || presetSkill.name}` : type;
  const trialUnitCount = answers.length;
  // Answer rate is per submission; charts/stats use per-trial units in `answers`.
  const {
    participantCount,
    responseCount
  } = useMemo(() => {
    const answered = (allResponses || []).filter(row => expandQuestionAnswerUnits(row, question.name).length > 0);
    return {
      responseCount: answered.length,
      participantCount: new Set(answered.map((row, i) => row.participant_id || row.id || 'row_' + i)).size
    };
  }, [allResponses, question.name]);
  const withAi = body => aiReady
    ? <AiQuestionAnalysis question={question} records={aiRecords} otherQuestions={question.pageOnly ? (surveyConfig?.spSite?.pageQuestions || []) : (surveyConfig?.pages || []).flatMap(page => page.elements || [])} pageHtml={pageHtml} saved={aiAnalysis} onSave={entry => onSaveAiAnalysis(question.name, entry)}>{body}</AiQuestionAnalysis>
    : body;
  const renderAnalysis = () => {
    if (question.pageOnly) return withAi(null);
    if (customTask) {
      if (aiReady) return withAi(<CustomRecordAnalysis question={question} answers={answers} allResponses={allResponses} task hideNotice />);
      return <CustomRecordAnalysis question={question} answers={answers} allResponses={allResponses} task />;
    }
    if (type === 'skillquestion') {
      return <SkillQuestionAnalysis question={question} answers={answers} allResponses={allResponses} surveyConfig={surveyConfig} />;
    }
    if (type === 'mapannotation') {
      const questions = (surveyConfig?.pages || []).flatMap(page => page.elements || []);
      return <GeographicEvaluativePanel question={question} responses={allResponses || []} surveyConfig={surveyConfig} questions={questions} />;
    }
    if (type === 'custom' || (siteSurvey && !isDisplayOnlyQuestion(question))) {
      if (aiReady) return withAi(<CustomRecordAnalysis question={question} answers={answers} allResponses={allResponses} site={siteSurvey} hideNotice />);
      return <CustomRecordAnalysis question={question} answers={answers} allResponses={allResponses} site={siteSurvey} />;
    }
    const nativeBody = renderNativeQuestionAnalysisBody(question, answers, allResponses, surveyConfig);
    if (nativeBody) return pictureBlocks ? <><PlatformSummaryBlocks blocks={pictureBlocks.blocks} media={pictureBlocks.media} />{nativeBody}</> : nativeBody;
    if (isDisplayOnlyQuestion(question) || ['expression', 'image', 'html', 'mediadisplay'].includes(type)) {
      return <Typography variant="body2" color="text.secondary">
          Display-only question — no participant answers are collected.
        </Typography>;
    }
    return <Typography variant="body2" color="text.secondary">
        Unrecognized or unsupported question type &quot;{type}&quot; — no dedicated analysis view.
        Check CSV export for raw answer data.
      </Typography>;
  };
  const responseRate = pct(responseCount, totalResponses);
  const displayOnly = isDisplayOnlyQuestion(question);
  const canExport = !displayOnly && responseCount > 0;
  return <Card variant="outlined" data-site-unanalysed={unanalysed || undefined} sx={{
    mb: 2,
    ...(unanalysed ? { bgcolor: 'grey.50', color: 'text.secondary' } : null)
  }}>
      <Box sx={{
      display: 'flex',
      alignItems: 'center',
      flexWrap: plain ? { xs: 'wrap', sm: 'nowrap' } : 'nowrap',
      p: 2,
      cursor: 'pointer',
      '&:hover': {
        bgcolor: 'grey.50'
      }
    }} onClick={() => setExpanded(v => !v)}>
        <Box sx={{
        width: 32,
        height: 32,
        borderRadius: '50%',
        bgcolor: displayOnly || unanalysed ? 'grey.300' : 'primary.main',
        color: displayOnly || unanalysed ? 'text.secondary' : 'white',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        mr: 1.5,
        flexShrink: 0,
        fontSize: displayOnly ? '1rem' : '0.85rem',
        fontWeight: 'bold'
      }}>
          {displayOnly ? <TextFields sx={{
          fontSize: 18
        }} /> : questionNumber}
        </Box>

        <Box sx={{
        flexGrow: 1,
        flexBasis: 0,
        minWidth: 0
      }}>
          <Typography variant="subtitle2" sx={{
          fontWeight: 'bold',
          mb: 0.3
        }}>
            {question.title || question.name}
          </Typography>
          {Array.isArray(question.spOtherWordings) && question.spOtherWordings.length > 0 && <Typography variant="caption" color="text.secondary" component="div" data-testid="question-other-wordings" sx={{
          mb: 0.3
        }}>
              {isChineseLanguage(language) ? '其他版本的写法：' : 'Worded differently in '}
              {question.spOtherWordings.map(w => `${w.version}${isChineseLanguage(language) ? '「' : ' "'}${w.title}${isChineseLanguage(language) ? '」' : '"'}`).join(isChineseLanguage(language) ? '；' : '; ')}
            </Typography>}
          <QuestionVersionLine question={question} language={language} onJoin={onJoinVersions} />
          <ConditionWordingSummary question={question} surveyConfig={surveyConfig} responses={allResponses} />
          <Box sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1
        }}>
            <Chip icon={typeIcon(type)} label={typeLabel} size="small" variant="outlined" sx={{
            fontSize: '0.7rem'
          }} />
            {unanalysed && !displayOnly && <Chip label={aiReady ? (isChineseLanguage(language) ? '可生成 AI 分析' : 'AI analysis available') : (isChineseLanguage(language) ? '自行分析' : 'Analyse yourself')} size="small" variant="outlined" sx={{
            fontSize: '0.7rem'
          }} />}
            {aiAnalysis && unanalysedType && <Chip label={isChineseLanguage(language) ? 'AI 分析' : 'AI analysis'} size="small" color="secondary" variant="outlined" sx={{
            fontSize: '0.7rem'
          }} />}
            {question.spVersions && <Chip data-testid="question-versions" label={isChineseLanguage(language) ? `只有 ${String(question.spVersions).replace(/, /g, '、')}` : `${question.spVersions} only`} size="small" color="info" variant="outlined" sx={{
            fontSize: '0.7rem'
          }} />}
            {question.isAttentionCheck && <Chip label="Attention check" size="small" color="warning" variant="outlined" sx={{
            fontSize: '0.7rem'
          }} />}
            {displayOnly ? <Typography variant="caption" color="text.secondary">
                Display / instruction
              </Typography> : question.pageOnly ? <Typography variant="caption" color="text.secondary">
                {isChineseLanguage(language) ? `${aiRecords.length} 份答卷有页面记录` : `${aiRecords.length} submission(s) with page records`}
              </Typography> : <Typography variant="caption" color="text.secondary">
                {tf(t.resultsCounts, {
              answered: responseCount,
              total: totalResponses,
              rate: responseRate,
              people: participantCount
            })}
                {supportsTrialCount(type) && <> · {trialUnitCount} trial ratings</>}
              </Typography>}
          </Box>
        </Box>

        {onExplain && !unanalysed && (!plain || expanded) && <Button size="small" variant="outlined" sx={{
        mr: 1,
        flexShrink: 0
      }} onClick={e => {
        e.stopPropagation();
        onExplain(question);
      }}>
            {t.resultsExplainQuestion}
          </Button>}

        {/* Studio on a phone: the two buttons go on their own line under the title. */}
        <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0, ...(plain ? { order: { xs: 3, sm: 0 }, width: { xs: '100%', sm: 'auto' }, pl: { xs: 5.5, sm: 0 }, '&:not(:empty)': { mt: { xs: 1, sm: 0 } } } : null) }}>
        {canExport && !unanalysedType && (!plain || expanded) && <FigureDownloadButton question={question} responses={exportResponses || allResponses} questionNumber={questionNumber} language={language} onError={setExportError} />}
        {canExport && (!plain || expanded) && <Button size="small" variant="outlined" startIcon={<Download />} sx={{
        mr: 1,
        flexShrink: 0
      }} disabled={exporting} onClick={async e => {
        e.stopPropagation();
        if (exportLock.current) return;
        exportLock.current = true;
        setExporting(true);
        setExportError('');
        try {
          await new Promise(resolve => setTimeout(resolve, 30));
          let extra = [];
          if (aiAnalysis) {
            const records = buildAnalysisRecords(exportResponses || allResponses, question, { site: siteSurvey, titles: questionTitleMap(surveyConfig) });
            const run = await evaluateAnalysis(aiAnalysis, records, runAnalysisInSandbox, { pageHtml });
            if (run.ok) extra = aiAnalysisExportFiles(question, aiAnalysis, run.error ? run.platformBlocks : run.blocks);
          }
          downloadQuestionExportZip(question, exportResponses || allResponses, surveyConfig, extra);
          recordUserStep('export');
        } catch (err) {
          setExportError(err.message || 'Export failed');
        } finally {
          exportLock.current = false;
          setExporting(false);
        }
      }}>
            {plain ? uiPair(language, 'Export', '导出') : 'Export'}
          </Button>}
        </Box>

        <IconButton size="small" aria-label={`${expanded ? 'Collapse' : 'Expand'} analysis: ${question.name}`} aria-expanded={expanded} sx={{
        minWidth: 44,
        minHeight: 44
      }}>
          {expanded ? <ExpandLess /> : <ExpandMore />}
        </IconButton>
      </Box>

      {exporting && <Typography role="status" sx={{
      p: 1
    }}>{t.resultsPreparingExport}</Typography>}
      {exportError && <Alert severity="error" onClose={() => setExportError('')}>{exportError}</Alert>}
      <Collapse in={expanded} mountOnEnter unmountOnExit>
        <Divider />
        <CardContent>
          {!unanalysedType && answers.some(a => a.shown_images?.length > 1) && !['imagepicker', 'mediapicker', 'imageranking', 'mediaranking', 'skillquestion'].includes(type) && <Alert severity="info" sx={{
          mb: 2
        }}>{t.resultsGroupExplanation}</Alert>}
          {!unanalysedType && <AttentionCheckPassRate question={question} allResponses={allResponses} />}
          {responseCount === 0 && !isDisplayOnlyQuestion(question) && !(aiReady && aiRecords.length) ? <Typography variant="body2" color="text.secondary">No responses for this question yet.</Typography> : <>
              {renderAnalysis()}
              {responseCount > 0 && !unanalysedType && <PaperMethodsPanel question={question} allResponses={allResponses} surveyConfig={surveyConfig} />}
            </>}
        </CardContent>
      </Collapse>
    </Card>;
}

// Wide CSV lives in src/lib/responsesWideExport.js

// ─── Main Component ───────────────────────────────────────────────────────────

function readExcludeFlaggedFromConfig(surveyConfig) {
  return typeof surveyConfig?.excludeFlaggedFromAnalysis === 'boolean' ? surveyConfig.excludeFlaggedFromAnalysis : false; // default OFF for new projects
}

function readIncludePracticeFromConfig(surveyConfig) {
  return typeof surveyConfig?.includeResearcherPractice === 'boolean' ? surveyConfig.includeResearcherPractice : false;
}
export default function ResultsAnalysis({
  currentProject,
  surveyConfig: currentSurveyConfig,
  // The version the link gives now (Studio knows it). Where it is known, questions carry its titles
  // unless the researcher picks one version; where not, the draft stands in for its button.
  liveSurveyConfig = null,
  adminMode = false,
  onOpenMedia,
  onScopeChange,
  onAnalyzeCurrent,
  onExplainQuestion,
  onProjectUpdated,
  analysisBusy = false,
  initialDataSource = 'human',
  hideHeader = false,
  onProgressPeople = null,
  // The page has one plain look everywhere: one bar (the response count on the left, or
  // studioLead; icons and the download on the right), question charts first, and only what
  // differs from the default is named. Studio, the classic editor and the admin window show
  // the same page; `studio` is kept for callers and changes nothing.
  // eslint-disable-next-line no-unused-vars
  studio = false,
  studioLead = null
}) {
  const {
    t,
    language
  } = useRegion();
  const [responses, setResponses] = useState([]);
  // AI analyses the researcher generated, saved in the project's metadata.
  const [savedAnalyses, setSavedAnalyses] = useState(() => readSavedAnalyses(currentProject));
  useEffect(() => {
    setSavedAnalyses(readSavedAnalyses(currentProject));
  }, [currentProject]);
  const handleSaveAiAnalysis = useCallback(async (questionName, entry) => {
    const projectId = currentProject?.id;
    const metadata = await saveQuestionAnalysis(projectId, questionName, entry);
    setSavedAnalyses(readSavedAnalyses({ metadata }));
    onProjectUpdated?.({ metadata });
  }, [currentProject?.id, onProjectUpdated]);
  // Analysis panels (several questions together), saved the same way.
  const [savedPanels, setSavedPanels] = useState(() => readSavedPanels(currentProject));
  useEffect(() => {
    setSavedPanels(readSavedPanels(currentProject));
  }, [currentProject]);
  const handleChangePanels = useCallback(async (change) => {
    const metadata = await saveAnalysisPanels(currentProject?.id, change);
    setSavedPanels(readSavedPanels({ metadata }));
    onProjectUpdated?.({ metadata });
  }, [currentProject?.id, onProjectUpdated]);
  const [loading, setLoading] = useState(false);
  const [loadProgress, setLoadProgress] = useState(null);
  const [preparedCards, setPreparedCards] = useState(null);
  const [analysisProgress, setAnalysisProgress] = useState(null);
  const fetchSequence = React.useRef(0);
  const [error, setError] = useState(null);
  const [errorMeta, setErrorMeta] = useState(null);
  const [loadSkipped, setLoadSkipped] = useState([]);
  const [loadSource, setLoadSource] = useState(null);
  const [searchText, setSearchText] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sessionFilter, setSessionFilter] = useState('');
  const [requestedRevision, setRevisionFilter] = useState('');
  const [dataSource, setDataSource] = useState(initialDataSource === 'practice' ? 'practice' : 'human');
  // Versions are told apart among the responses that can be results. Test fills
  // (the link filled on the platform's sample images) are one entry of their own
  // beside the versions, whatever draft they were filled on.
  const versionRows = useMemo(() => responses.filter(row => !isTestFill(row)), [responses]);
  const testFillRevision = useMemo(() => {
    const fills = responses.filter(isTestFill);
    if (!fills.length) return '';
    const newest = fills.reduce((a, b) => (String(b.created_at || '') > String(a.created_at || '') ? b : a));
    return newest.survey_metadata?.survey_revision || 'historical_unknown';
  }, [responses]);
  const showsTestFills = dataSource === 'practice';
  // Newest published version first, named by the versions (v1, v2…) that used it.
  const revisionOptions = useMemo(() => [...new Set(versionRows.map(r => r.survey_metadata?.survey_revision || 'historical_unknown'))]
    .sort((a, b) => revisionNewestVersion(responses, b) - revisionNewestVersion(responses, a)), [versionRows, responses]);
  const recordedLabels = useMemo(() => revisionVersionLabels(responses, { beforeRelease: uiPair(language, 'Before publishing', '发布前') }), [responses, language]);
  // The version the link gives now has a button of its own even before anyone answered it ("v8 · 0").
  // Pressed, it shows that version's questions with no answers yet.
  const liveVersion = Number(currentProject?.publishedVersion ?? currentProject?.published_version) || 0;
  const liveHas = useMemo(() => versionRows.some(row => Number(row.survey_metadata?.published_version) === liveVersion), [versionRows, liveVersion]);
  // Only once every response is read: while the first page loads, a version may look empty that is not.
  const liveEmptyId = liveVersion > 0 && !liveHas && !loading && dataSource !== 'silicon' ? `live_v${liveVersion}` : '';
  const livePicked = Boolean(liveEmptyId) && !showsTestFills && requestedRevision === liveEmptyId;
  const knownLive = [liveSurveyConfig, currentProject?._releaseState?.survey_config_published].find(c => c && Array.isArray(c.pages)) || null;
  const liveConfig = knownLive || currentSurveyConfig;
  const revisionLabels = useMemo(() => (liveEmptyId ? { ...recordedLabels, [liveEmptyId]: `v${liveVersion}` } : recordedLabels), [recordedLabels, liveEmptyId, liveVersion]);
  // Responses from several versions open together (mergedVersions.js): questions
  // with the same answer format are one question, the others are shown per version.
  // The versions looked at: all of them unless some are picked; two or more are put together.
  const shownVersions = useMemo(() => {
    if (showsTestFills || revisionOptions.length < 2) return revisionOptions;
    const together = togetherVersions(requestedRevision);
    const picked = revisionOptions.filter(id => (together ? together.includes(id) : id === requestedRevision));
    return picked.length ? picked : revisionOptions;
  }, [showsTestFills, revisionOptions, requestedRevision]);
  const togetherIds = !showsTestFills && !livePicked && shownVersions.length > 1 ? shownVersions : null;
  const allVersions = Boolean(togetherIds) && togetherIds.length === revisionOptions.length;
  const revisionFilter = livePicked ? liveEmptyId : showsTestFills || togetherIds ? '' : recordedRevisionSelection(versionRows, revisionOptions.length > 1 ? shownVersions[0] : requestedRevision);
  // No version picked on purpose: the questions carry the titles the link gives now.
  const liveTitles = Boolean(knownLive) && !showsTestFills && !livePicked && (!requestedRevision || requestedRevision === ALL_VERSIONS);
  // What the analysis scope and the exports record as the version.
  const scopeRevision = togetherIds ? (allVersions ? ALL_VERSIONS : severalVersions(togetherIds)) : revisionFilter || null;
  // Questions shown per version that the researcher put together (kept in this browser).
  const [joinedQuestions, setJoinedQuestions] = useState([]);
  const versionName = useCallback(
    (id) => (id === 'historical_unknown' ? uiPair(language, 'earlier', '早期') : revisionLabels[id] || String(id).slice(-6)),
    [revisionLabels, language],
  );
  const mergedVersions = useMemo(() => (togetherIds ? mergeVersionRows(
    versionRows.filter(row => togetherIds.includes(row.survey_metadata?.survey_revision || 'historical_unknown')),
    currentSurveyConfig,
    { nameOf: versionName, join: joinedQuestions },
  ) : null), [togetherIds, versionRows, currentSurveyConfig, versionName, joinedQuestions]);
  // A page written in two languages declares its texts as { en, zh }: every screen and export below reads one string, in the researcher's language.
  const surveyConfig = useMemo(() => {
    if (livePicked) return plainSurveyTexts(liveConfig, language);
    const recorded = mergedVersions
      ? mergedVersions.config
      : showsTestFills
        ? recordedSurveyConfig(responses, currentSurveyConfig, testFillRevision)
        : recordedSurveyConfig(versionRows, currentSurveyConfig, revisionFilter);
    const newestShown = togetherIds ? togetherIds[0] : revisionFilter || revisionOptions[0];
    return plainSurveyTexts(liveTitles ? withLiveTitles(recorded, liveConfig, newestShown ? versionName(newestShown) : '') : recorded, language);
  }, [livePicked, liveConfig, liveTitles, togetherIds, revisionOptions, versionName, mergedVersions, revisionFilter, showsTestFills, testFillRevision, responses, versionRows, currentSurveyConfig, language]);
  const [recordPage, setRecordPage] = useState(0);
  const [recordsPerPage, setRecordsPerPage] = useState(25);
  const [includePractice, setIncludePractice] = useState(() => readIncludePracticeFromConfig(surveyConfig));
  const [excludeFlagged, setExcludeFlagged] = useState(() => readExcludeFlaggedFromConfig(surveyConfig));
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [view, setView] = useState('questions');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [progressOpen, setProgressOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [selectedQuestionName, setSelectedQuestionName] = useState('');
  const [siliconRunId, setSiliconRunId] = useState('');
  const [siliconAgreementFiles, setSiliconAgreementFiles] = useState([]);
  const [demographicFilters, setDemographicFilters] = useState([]);
  const [savedReport, setSavedReport] = useState(null);
  const [reportError, setReportError] = useState(null);
  const reportProjectRef = useRef(currentProject?.id);
  reportProjectRef.current = currentProject?.id;
  const compactLayout = useMediaQuery('(max-width:600px)');
  const timezone = defaultAnalysisTimezone();
  useEffect(() => {
    let prefs = {};
    try {
      prefs = JSON.parse(localStorage.getItem('sp-analysis-prefs:' + currentProject?.id) || '{}');
    } catch {/* storage unavailable */}
    setExcludeFlagged(prefs.excludeFlagged ?? readExcludeFlaggedFromConfig(surveyConfig));
    setIncludePractice(prefs.includePractice ?? readIncludePracticeFromConfig(surveyConfig));
    setJoinedQuestions(Array.isArray(prefs.joinedQuestions) ? prefs.joinedQuestions.filter(name => typeof name === 'string') : []);
    setDateFrom('');
    setDateTo('');
    setSessionFilter('');
    setRevisionFilter('');
    setSearchText('');
    setRecordPage(0);
    setView('questions');
    setSelectedQuestionName('');
    setDataSource(initialDataSource === 'practice' ? 'practice' : 'human');
    setSiliconRunId('');
    setSavedReport(readResultsReport(currentProject?.id));
    setReportError(null);
  }, [currentProject?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveAnalysisPreference = (key, value) => {
    try {
      const storageKey = 'sp-analysis-prefs:' + currentProject?.id;
      const previous = JSON.parse(localStorage.getItem(storageKey) || '{}');
      localStorage.setItem(storageKey, JSON.stringify({
        ...previous,
        [key]: value
      }));
    } catch {/* preference remains usable for this session */}
  };
  const handleExcludeFlaggedChange = checked => {
    setExcludeFlagged(checked);
    saveAnalysisPreference('excludeFlagged', checked);
  };
  // "Look at them together" / "Apart by version" on a question shown once per version.
  const handleJoinVersions = (name, together) => {
    const next = together ? [...new Set([...joinedQuestions, name])] : joinedQuestions.filter(item => item !== name);
    setJoinedQuestions(next);
    saveAnalysisPreference('joinedQuestions', next);
  };
  // A press on a version button: from "All" it shows that version alone; after that a press adds or removes one.
  const handleVersionPress = id => {
    if (dataSource === 'practice') setDataSource('human');
    if (id === liveEmptyId || livePicked || showsTestFills || allVersions || revisionOptions.length < 2) { setRevisionFilter(id); return; }
    const next = shownVersions.includes(id) ? shownVersions.filter(item => item !== id) : revisionOptions.filter(item => item === id || shownVersions.includes(item));
    if (!next.length || next.length === revisionOptions.length) setRevisionFilter(ALL_VERSIONS);
    else setRevisionFilter(next.length === 1 ? next[0] : severalVersions(next));
  };
  const handleIncludePracticeChange = checked => {
    setIncludePractice(checked);
    saveAnalysisPreference('includePractice', checked);
  };
  const resetFilters = () => {
    setDateFrom('');
    setDateTo('');
    setSessionFilter('');
    setRevisionFilter('');
    setSearchText('');
    setRecordPage(0);
    handleExcludeFlaggedChange(false);
    handleIncludePracticeChange(true);
  };
  const [detailTarget, setDetailTarget] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const exportLock = React.useRef(false);
  const runExport = async download => {
    if (exportLock.current) return;
    exportLock.current = true;
    setExporting(true);
    setExportError('');
    try {
      await new Promise(resolve => setTimeout(resolve, 30));
      await download();
      recordUserStep('export');
    } catch (err) {
      setExportError(err.message || 'Export failed. Please retry.');
    } finally {
      exportLock.current = false;
      setExporting(false);
    }
  };
  const loadAbort = React.useRef(null);
  const fetchResponses = useCallback(async () => {
    loadAbort.current?.abort();
    const abort = new AbortController();
    loadAbort.current = abort;
    const sequence = ++fetchSequence.current;
    setResponses([]);
    setDetailTarget(null);
    setDeleteTarget(null);
    setLoading(true);
    setLoadProgress({ loaded: 0, total: null, page: 0 });
    setError(null);
    setErrorMeta(null);
    setLoadSkipped([]);
    try {
      if ((adminMode || platformSupabase) && currentProject?.id) {
        const loadSession = createResponseLoadSession();
        let pages = 0;
        let committed = 0;
        const publish = (loaded, page) => {
          if (sequence !== fetchSequence.current) return;
          setLoadProgress({
            loaded,
            total: Number.isFinite(loadSession.total) ? loadSession.total : null,
            page
          });
        };
        let countStarted = false;
        const startCount = () => {
          if (countStarted || adminMode || abort.signal.aborted) return;
          countStarted = true;
          countOwnerResponses(currentProject.id, { signal: abort.signal }).then(total => {
            if (!Number.isFinite(total)) return;
            loadSession.total = total;
            publish(committed, pages);
          }).catch(() => {});
        };
        const all = await readAllResponsePages(async (offset, after) => adminMode ? fetchAdminResponsePage(currentProject.id, 0, after, loadSession, { signal: abort.signal }) : fetchOwnerResponsePage(currentProject.id, after, loadSession, {
          onProgress: loaded => {
            publish(committed + loaded, pages + 1);
            if (loaded > 0) startCount();
          },
          signal: abort.signal,
        }), {
          cancelled: () => sequence !== fetchSequence.current,
          onProgress: loaded => {
            committed = loaded;
            publish(loaded, ++pages);
            if (loaded > 0) startCount();
          }
        });
        const skipped = all.filter(row => row?._unreadable);
        setResponses(all.filter(row => !row?._unreadable));
        setLoadSkipped(skipped);
        setLoadSource('supabase');
      } else {
        // Self-hosted fallback: local file server
        const resp = await fetch('http://localhost:3001/api/responses');
        if (resp.ok) {
          const json = await resp.json();
          if (sequence !== fetchSequence.current) return;
          setResponses(json.responses || []);
          setLoadSource('file');
        } else {
          setError('No data source available. Configure Supabase environment variables.');
          setLoadSource(null);
        }
      }
    } catch (err) {
      if (sequence !== fetchSequence.current || err?.name === 'AbortError') return;
      setError(`Failed to load responses: ${err.message}`);
      setErrorMeta({
        requestId: err.requestId || null,
        stage: err.stage || null,
        code: err.code || null
      });
    } finally {
      if (sequence === fetchSequence.current) {
        setLoading(false);
        setLoadProgress(null);
      }
    }
  }, [currentProject?.id, adminMode]);
  useEffect(() => {
    if (currentProject?.id) fetchResponses();
    return () => {
      fetchSequence.current += 1;
      loadAbort.current?.abort();
    };
  }, [currentProject?.id, fetchResponses]);
  useEffect(() => {
    if (dataSource !== 'silicon' || !siliconRunId || !platformSupabase || !currentProject?.id || adminMode) return undefined;
    let cancelled = false;
    (async () => {
      const {
        data,
        error: sbError
      } = await platformSupabase.from('silicon_responses').select('*').eq('project_id', currentProject.id).eq('run_id', siliconRunId).order('created_at', {
        ascending: false
      });
      if (cancelled || sbError) return;
      setResponses((data || []).map(row => ({
        ...row,
        source: 'silicon',
        survey_metadata: {
          ...(row.survey_metadata || {}),
          silicon_run_id: siliconRunId
        }
      })));
    })();
    return () => {
      cancelled = true;
    };
  }, [adminMode, currentProject?.id, dataSource, siliconRunId]);

  // Flatten all questions from survey pages
  const allQuestions = useMemo(() => {
    if (!surveyConfig?.pages) return [];
    return surveyConfig.pages.flatMap(page => page.elements || []);
  }, [surveyConfig]);
  const answerableQuestions = useMemo(() => allQuestions.filter(isAnswerableQuestion), [allQuestions]);
  const answerableNumberByName = useMemo(() => {
    const map = new Map();
    let n = 0;
    for (const q of allQuestions) {
      if (isAnswerableQuestion(q)) {
        n += 1;
        map.set(q.name, n);
      }
    }
    return map;
  }, [allQuestions]);
  // Questions answered on the same screen as an image question get that image (analysis only; saved rows are untouched).
  // Put together: the copies of the versions looked at, then the versions left out (for the counts on their buttons) and the test fills.
  const analysisRows = useMemo(() => linkSameScreenMedia(mergedVersions
    ? [...mergedVersions.rows, ...versionRows.filter(row => !togetherIds.includes(row.survey_metadata?.survey_revision || 'historical_unknown')), ...responses.filter(isTestFill)]
    : responses, surveyConfig), [mergedVersions, togetherIds, versionRows, responses, surveyConfig]);
  // Everything the filters leave, whatever version it was answered on: the version buttons count these.
  // The researcher has seen results of their own study (test fills count: they show the same page).
  const sawResults = analysisRows.length > 0 && !adminMode;
  useEffect(() => {
    if (sawResults) recordUserStep('results_view');
  }, [sawResults]);
  const sawTestFill = useMemo(() => !adminMode && responses.some(isTestFill), [adminMode, responses]);
  useEffect(() => {
    if (sawTestFill) recordUserStep('test_fill');
  }, [sawTestFill]);
  const rowsOfSource = useCallback((source) => analysisRows.filter(row => {
    if (currentProject?.id && row.project_id && row.project_id !== currentProject.id) return false;
    if (!responseWithinDateRange(row, dateFrom, dateTo)) return false;
    if (sessionFilter && row.survey_metadata?.session_id !== sessionFilter) return false;
    if (source === 'practice') {
      if (!row.survey_metadata?.practice_mode) return false;
      // Test fills made on an earlier draft asked other questions: only the newest draft's are analysed.
      if (isTestFill(row) && (row.survey_metadata?.survey_revision || 'historical_unknown') !== testFillRevision) return false;
    } else if (source === 'silicon') {
      if (row.source !== 'silicon' && !row.survey_metadata?.silicon_run_id) return false;
    } else if (!rowIsResult(row, includePractice)) return false;
    if (source !== 'silicon' && (row.source === 'silicon' || row.survey_metadata?.silicon_run_id)) return false;
    return true;
  }), [analysisRows, currentProject?.id, dateFrom, dateTo, sessionFilter, includePractice, testFillRevision]);
  const scopeRows = useMemo(() => rowsOfSource(dataSource), [rowsOfSource, dataSource]);
  // The version buttons: each version's responses, and the practice and test fills as one more entry.
  const revisionCounts = useMemo(() => {
    const counts = {};
    (showsTestFills ? rowsOfSource('human') : scopeRows).forEach(row => {
      const id = row.survey_metadata?.survey_revision || 'historical_unknown';
      counts[id] = (counts[id] || 0) + 1;
    });
    return counts;
  }, [scopeRows, rowsOfSource, showsTestFills]);
  const practiceRowCount = useMemo(
    () => (dataSource === 'silicon' ? 0 : (showsTestFills ? scopeRows : rowsOfSource('practice')).length),
    [scopeRows, rowsOfSource, showsTestFills, dataSource],
  );
  const dateFilteredResponses = useMemo(() => {
    const shown = revisionFilter ? [revisionFilter] : togetherIds && !allVersions ? togetherIds : null;
    return shown ? scopeRows.filter(row => shown.includes(row.survey_metadata?.survey_revision || 'historical_unknown')) : scopeRows;
  }, [scopeRows, revisionFilter, togetherIds, allVersions]);
  // One line under the version buttons: what is shown now and what a press does.
  // The version the link gives now, and where a new fill counts. Said even when only one version has responses.
  const linkHint = useMemo(() => {
    if (showsTestFills || dataSource !== 'human') return '';
    if (!liveVersion) return adminMode || !currentProject ? '' : uiPair(language, 'Not published yet: the link shows the draft and responses count as "Before publishing".', '还没发布：链接显示草稿，回答算“发布前”。');
    return uiPair(
      language,
      `The link gives v${liveVersion}; new responses count as v${liveVersion}${liveHas ? '.' : ' (none yet).'}`,
      `链接现在是 v${liveVersion}，新回答算 v${liveVersion}${liveHas ? '。' : '（还没有回答）。'}`,
    );
  }, [showsTestFills, dataSource, liveVersion, liveHas, language, adminMode, currentProject]);
  const versionHint = useMemo(() => {
    if (showsTestFills || revisionOptions.length < 2) return '';
    const zh = isChineseLanguage(language);
    if (!togetherIds) {
      const name = versionName(revisionFilter);
      return zh ? `现在只看 ${name}。再点一个版本可以加进来一起看，点“全部”看所有版本。` : `Shown now: ${name} alone. Press another version to add it, or All for every version.`;
    }
    const names = togetherIds.map(versionName).join(zh ? '、' : ', ');
    const split = mergedVersions?.split.length || 0;
    const canJoin = (mergedVersions?.joinable || []).filter(name => !joinedQuestions.includes(name)).length;
    const parts = zh
      ? [
        allVersions ? `现在是 ${togetherIds.length} 个版本合在一起看。` : `现在是 ${names} 合在一起看。`,
        '答案格式没变的题合成一道，其余的题会标出版本。',
        split ? `有 ${split} 道题的答案格式变过，按版本分开显示。` : '',
        canJoin ? `${split === 1 ? '它' : `其中 ${canJoin} 道`}只是选项有增减，可以在题目上点“合在一起看”。` : '',
      ]
      : [
        allVersions ? `Shown now: all ${togetherIds.length} versions together.` : `Shown now: ${names} together.`,
        'A question whose answer format did not change is one question; the others show their versions.',
        split ? (split === 1 ? '1 question changed its answer format and is shown once per version.' : `${split} questions changed their answer format and are shown once per version.`) : '',
        canJoin ? `${split === 1 ? 'It' : `${canJoin} of them`} only gained or lost options and can be put together with "Look at them together" on the question.` : '',
      ];
    return parts.filter(Boolean).join(zh ? '' : ' ');
  }, [showsTestFills, revisionOptions.length, language, togetherIds, allVersions, revisionFilter, versionName, mergedVersions, joinedQuestions]);
  const handleDeleteResponse = async () => {
    if (adminMode || !deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteSurveyResponse({
        id: deleteTarget.id,
        filename: deleteTarget._filename,
        projectId: currentProject?.id
      });
      setResponses(prev => prev.filter(r => responseRecordKey(r) !== responseRecordKey(deleteTarget)));
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err.message || 'Failed to delete response');
    } finally {
      setDeleting(false);
    }
  };
  const formatResponseTime = row => {
    const ts = row.created_at || row.survey_metadata?.completion_time || row.saved_at;
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return ts;
    }
  };
  const qualitySummary = useMemo(() => summarizeQuality(dateFilteredResponses, surveyConfig || {}), [dateFilteredResponses, surveyConfig]);
  const filteredResponses = useMemo(() => {
    return dateFilteredResponses.filter(row => {
      if (excludeFlagged && surveyConfig) {
        const key = responseRecordKey(row);
        if (qualitySummary.perResponse[key]?.length) return false;
      }
      return rowMatchesDemographicFilters(row, demographicFilters);
    });
  }, [dateFilteredResponses, excludeFlagged, surveyConfig, qualitySummary, demographicFilters]);
  // Studies whose page saves progress: who is part-way, what they sent, shared places (platform data only).
  const savesProgress = Boolean(!adminMode && dataSource !== 'silicon' && (studySavesProgress(currentSurveyConfig) || studySavesProgress(surveyConfig)));
  const studyProgress = useStudyProgress(currentProject?.id, savesProgress, responses);
  // People still doing the task: what they have saved so far goes into the question charts and the
  // AI panels too (a switch, on by default), never into the downloads or the response count.
  const [withInProgress, setWithInProgress] = useState(true);
  const progressRows = useMemo(() => (savesProgress && dataSource === 'human' && studyProgress.data && !studyProgress.data.missing
    ? inProgressRows(studyProgress.people, surveyConfig) : []), [savesProgress, dataSource, studyProgress.data, studyProgress.people, surveyConfig]);
  const shownResponses = useMemo(() => (withInProgress && progressRows.length
    ? [...filteredResponses, ...progressRows.filter(row => rowMatchesDemographicFilters(row, demographicFilters))]
    : filteredResponses), [withInProgress, progressRows, filteredResponses, demographicFilters]);
  const mapSpec = useMemo(() => {
    const rec = (surveyConfig?.spAnalysisRecommendation?.items || []).find(item => item.method === 'geographic_evaluative_map') || {};
    const pair = resolveEvaluativeMapPair(allQuestions, rec);
    const liked = pair.positive;
    const area = listStudyAreas(liked)[0] || listStudyAreas(pair.negative)[0];
    if (!liked || !area) return null;
    return {
      likedQuestion: liked.name,
      dislikedQuestion: pair.mode === 'intensity' ? undefined : pair.negative?.name,
      studyArea: area,
      cellMeters: 250,
      mode: pair.mode === 'intensity' ? 'intensity' : 'paired'
    };
  }, [allQuestions, surveyConfig]);
  const mapEntries = useMemo(() => mapSpec ? [{ id: 'all', rows: filteredResponses, spec: mapSpec }] : [], [filteredResponses, mapSpec]);
  const { maps: overviewMaps, progress: mapProgress } = useGeographicEvaluativeMaps(mapEntries);
  const mapSample = overviewMaps?.all || null;
  useEffect(() => {
    setRecordPage(0);
  }, [dateFrom, dateTo, sessionFilter, revisionFilter, includePractice, dateFilteredResponses.length]);
  const sessionOptions = useMemo(() => {
    const ids = new Set();
    responses.forEach(r => {
      if (r.survey_metadata?.session_id) ids.add(r.survey_metadata.session_id);
    });
    return [...ids];
  }, [responses]);
  const practiceCount = useMemo(() => responses.filter(r => r.survey_metadata?.practice_mode && !isTestFill(r)).length, [responses]);
  const testFillCount = useMemo(() => responses.filter(row => isTestFill(row) && (row.survey_metadata?.survey_revision || 'historical_unknown') === testFillRevision).length, [responses, testFillRevision]);
  // Test fills on earlier drafts: counted in the hint, not analysed.
  const olderFillCount = useMemo(() => responses.filter(isTestFill).length - testFillCount, [responses, testFillCount]);

  // Filter questions by search
  const filteredQuestions = useMemo(() => {
    if (!searchText.trim()) return allQuestions;
    const lower = searchText.toLowerCase();
    return allQuestions.filter(q => (q.title || '').toLowerCase().includes(lower) || (q.name || '').toLowerCase().includes(lower));
  }, [allQuestions, searchText]);

  // Pre-collect answers + per-question denominators (practice only inflates that question)
  const questionAnswers = useMemo(() => {
    const map = {};
    for (const q of allQuestions) {
      map[q.name] = q.type === 'mediadisplay' ? collectShownMedia(q.name, filteredResponses) : collectAnswers(q.name, filteredResponses);
    }
    return map;
  }, [allQuestions, filteredResponses]);

  // Stats
  const totalResponses = filteredResponses.length;
  const sessionStats = useMemo(() => {
    const sessions = {};
    filteredResponses.forEach(r => {
      const sid = r.survey_metadata?.session_id;
      if (!sid) return;
      if (!sessions[sid]) sessions[sid] = {
        count: 0,
        participant: r.participant_id
      };
      sessions[sid].count += 1;
    });
    return Object.entries(sessions);
  }, [filteredResponses]);
  const answeredQuestions = answerableQuestions.filter(q => (questionAnswers[q.name]?.length || 0) > 0).length;
  const dateRange = useMemo(() => {
    if (!filteredResponses.length) return null;
    const dates = filteredResponses.map(r => r.created_at || r.survey_metadata?.completion_time).filter(Boolean).map(d => new Date(d)).sort((a, b) => a - b);
    if (!dates.length) return null;
    const fmt = d => d.toLocaleDateString();
    return dates.length === 1 ? fmt(dates[0]) : `${fmt(dates[0])} – ${fmt(dates[dates.length - 1])}`;
  }, [filteredResponses]);

  // Build name → URL lookup from preloadedImages + media URLs stored in responses
  const imageNameToUrl = useMemo(() => {
    const map = new Map();
    const imgs = currentProject?.preloadedImages || [];
    for (const img of imgs) {
      if (img.name && img.url) map.set(img.name, img.url);
      if (img.url) map.set(mediaIdentityKey(img.url), img.url);
    }
    for (const [key, url] of buildResponseMediaUrlMap(filteredResponses)) {
      if (!map.has(key)) map.set(key, url);
    }
    // "folder/name" ids (a name that sits in two folders) point at the file that was shown under them.
    for (const [id, url] of buildShownIdUrlMap(filteredResponses)) {
      if (id.includes('/') && !map.has(id)) map.set(id, url);
    }
    return map;
  }, [currentProject?.preloadedImages, filteredResponses]);
  const analysisScope = useMemo(() => createAnalysisScope({
    projectId: currentProject?.id,
    dataSource,
    siliconRunId,
    surveyRevision: scopeRevision,
    dateFrom,
    dateTo,
    timezone,
    sessionId: sessionFilter || null,
    includePractice: dataSource === 'practice' ? true : includePractice,
    excludeFlagged,
    demographicFilters
  }), [currentProject?.id, dataSource, siliconRunId, scopeRevision, dateFrom, dateTo, timezone, sessionFilter, includePractice, excludeFlagged, demographicFilters]);
  // SP-Scheme pages: say how much of the data the platform can analyse.
  const siteMatch = useMemo(() => (surveyConfig?.spSite?.html ? siteMatchLevel(surveyConfig) : null), [surveyConfig]);
  const siteConverted = Boolean(surveyConfig?.spSite?.convertedFrom);
  // A page imported as it is declares no questions: the overview shows a dash
  // (older imports may carry the question names a model once saw on it).
  const sitePageQuestions = siteConverted && !answerableQuestions.length ? (Array.isArray(surveyConfig?.spSite?.pageQuestions) ? surveyConfig.spSite.pageQuestions : []) : null;
  // A page imported as it is has no question cards: the page as a whole gets
  // one (older imports: each question a model once saw), analysed from the page records.
  const sitePageCards = useMemo(() => {
    if (!siteConverted || answerableQuestions.length) return [];
    const seen = Array.isArray(surveyConfig?.spSite?.pageQuestions) ? surveyConfig.spSite.pageQuestions.filter(q => q?.name) : [];
    const list = seen.length ? seen : [{ name: 'page', title: isChineseLanguage(language) ? '整份页面记录' : 'All page records', type: '' }];
    return list.map(q => ({ ...q, name: `__page__${q.name}`, pageName: q.name, type: q.type || 'custom', pageOnly: true }));
  }, [siteConverted, answerableQuestions.length, surveyConfig, language]);
  const siteCapturedCount = useMemo(() => (responses || []).reduce((n, row) => {
    const list = row?.responses?.[SP_SITE_REQUESTS_KEY];
    return n + (Array.isArray(list) ? list.length : Number(row?.survey_metadata?.sp_site?.captured_requests) || 0);
  }, 0), [responses]);
  const workbenchOverview = useMemo(() => computeResultsOverview({
    scope: analysisScope,
    rows: filteredResponses,
    surveyConfig,
    qualitySummary
  }), [analysisScope, filteredResponses, surveyConfig, qualitySummary]);
  useEffect(() => {
    onScopeChange?.(analysisScope, workbenchOverview);
  }, [analysisScope, workbenchOverview, onScopeChange]);
  const reportState = reportStaleness(savedReport, analysisScope, workbenchOverview.scope?.snapshotId);
  const handleAnalyze = async () => {
    const projectId = currentProject?.id;
    setReportError(null);
    try {
      await onAnalyzeCurrent?.({
        scope: workbenchOverview.scope || analysisScope,
        overview: workbenchOverview,
        onSaved: report => {
          if (!report || reportProjectRef.current !== projectId) return;
          try {
            const next = writeResultsReport(projectId, createResultsReport({
              scope: workbenchOverview.scope,
              overview: workbenchOverview,
              ...report
            }));
            if (next) setSavedReport(next);
          } catch {
            setReportError(t.resultsReportSaveError);
          }
        }
      });
    } catch {
      if (reportProjectRef.current === projectId) setReportError(t.resultsReportSaveError);
    }
  };
  const handleDeleteReport = () => {
    try {
      deleteResultsReport(currentProject?.id);
      setSavedReport(null);
      setReportError(null);
    } catch {
      setReportError(t.resultsReportDeleteError);
    }
  };
  const handleExplainQuestion = question => {
    setSelectedQuestionName(question?.name || '');
    setView('questions');
    onExplainQuestion?.({
      scope: {
        ...analysisScope,
        questionName: question?.name || selectedQuestionName
      },
      question,
      overview: workbenchOverview
    });
  };
  const selectedQuestion = allQuestions.find(q => q.name === selectedQuestionName) || filteredQuestions[0] || null;
  const heavyQuestionPrep = view === 'questions' && !loading && filteredResponses.length * Math.max(allQuestions.length, 1) > 2500;
  const questionCardProps = useMemo(() => {
    const map = new Map();
    if (view !== 'questions' || loading || heavyQuestionPrep) return map;
    for (const question of allQuestions) {
      map.set(question.name, buildQuestionCardProps(question, shownResponses, {
        questionNumber: answerableNumberByName.get(question.name) ?? null,
        surveyConfig,
        exportResponses: filteredResponses
      }));
    }
    return map;
  }, [view, loading, heavyQuestionPrep, allQuestions, shownResponses, filteredResponses, answerableNumberByName, surveyConfig]);
  useEffect(() => {
    if (!heavyQuestionPrep) {
      setPreparedCards(null);
      setAnalysisProgress(null);
      return undefined;
    }
    let cancelled = false;
    let index = 0;
    const map = new Map();
    const total = allQuestions.length;
    const tick = () => {
      if (cancelled) return;
      const started = performance.now();
      while (index < total && performance.now() - started < 24) {
        const question = allQuestions[index];
        map.set(question.name, buildQuestionCardProps(question, shownResponses, {
          questionNumber: answerableNumberByName.get(question.name) ?? null,
          surveyConfig,
          exportResponses: filteredResponses
        }));
        index += 1;
      }
      if (index < total) {
        setAnalysisProgress({ loaded: index, total });
        window.setTimeout(tick, 0);
        return;
      }
      setPreparedCards(map);
      setAnalysisProgress(null);
    };
    setPreparedCards(null);
    setAnalysisProgress({ loaded: 0, total: allQuestions.length });
    const timer = window.setTimeout(tick, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [heavyQuestionPrep, allQuestions, shownResponses, filteredResponses, answerableNumberByName, surveyConfig]);
  const readyQuestionCards = heavyQuestionPrep ? preparedCards : questionCardProps;
  const exportBlocked = exporting || loading || !filteredResponses.length;
  const panelPageHtml = useCallback((question) => analysisPageHtml(question, surveyConfig), [surveyConfig]);
  // Kept as one object until the progress really changes: the panels draw again when it does.
  const panelPeople = useMemo(() => (savesProgress && studyProgress.data && !studyProgress.data.missing ? studyProgress.people.filter(p => !p.is_test) : null), [savesProgress, studyProgress.data, studyProgress.people]);
  // What the panels read: under "practice and test fills" the test fills' own records too (their eye tracking,
  // marks, files), so a panel drawn on a test fill shows what it will show on real responses.
  const panelPeopleShown = useMemo(() => (showsTestFills && savesProgress && studyProgress.data && !studyProgress.data.missing ? studyProgress.people.filter(p => p.is_test) : panelPeople), [showsTestFills, savesProgress, studyProgress.data, studyProgress.people, panelPeople]);
  // Someone finished since the responses were read: read them again, so their answers show up too.
  const finishedSeen = useRef(null);
  const finishedNow = panelPeople ? panelPeople.filter(p => p.status === 'finished').length : null;
  useEffect(() => {
    if (finishedNow == null) { finishedSeen.current = null; return; }
    if (finishedSeen.current != null && finishedNow > finishedSeen.current && !loading) fetchResponses();
    finishedSeen.current = finishedNow;
    onProgressPeople?.(panelPeople);
  }, [finishedNow, panelPeople]); // eslint-disable-line react-hooks/exhaustive-deps
  const panelNumberOf = useCallback((name) => answerableNumberByName.get(name) || null, [answerableNumberByName]);
  const buildAiAnalysisFiles = async () => {
    const files = [];
    const questions = [...allQuestions, ...sitePageCards];
    for (const question of questions) {
      const saved = savedAnalyses[question.name];
      if (!saved) continue;
      const records = buildAnalysisRecords(filteredResponses, question, { site: siteConverted, titles: questionTitleMap(surveyConfig) });
      if (!records.length) continue;
      const run = await evaluateAnalysis(saved, records, runAnalysisInSandbox, { pageHtml: await analysisPageHtml(question, surveyConfig) });
      if (run.ok) files.push(...aiAnalysisExportFiles(question, saved, run.error ? run.platformBlocks : run.blocks));
    }
    for (let i = 0; i < savedPanels.length; i += 1) {
      const evaluated = await evaluatePanel(savedPanels[i], { questions: answerableQuestions, rows: shownResponses, site: siteConverted, pageHtmlOf: panelPageHtml, runner: runAnalysisInSandbox, people: panelPeopleShown });
      files.push(...panelExportFiles(savedPanels[i], evaluated, i));
    }
    // What participants saved along the way: progress, lists, files sent, answer changes, shared places.
    if (panelPeople) files.push(...progressExportFiles(studyProgress.people, studyProgress.tables));
    return files;
  };
  const [datasetOpen, setDatasetOpen] = useState(false);
  // Facts for the journal-style Methods draft in the Cite dialog (computed only when that tab opens).
  const getMethodsFacts = useCallback(() => {
    if (!surveyConfig || siteConverted) throw new Error('No survey to describe');
    let stimuli = [];
    try { stimuli = collectShownStimuli(answerableQuestions, filteredResponses, surveyConfig); } catch { stimuli = []; }
    return methodsFacts({
      surveyConfig, responses: filteredResponses, allResponses: dateFilteredResponses, excludeFlagged, stimuli,
      templateMeta: currentProject?.templateMeta || null,
    });
  }, [surveyConfig, siteConverted, answerableQuestions, filteredResponses, dateFilteredResponses, excludeFlagged, currentProject]);
  const exportFilters = () => ({
    date_from: dateFrom || null,
    date_to: dateTo || null,
    session_id: sessionFilter || null,
    survey_revision: scopeRevision,
    include_practice: includePractice,
    exclude_flagged: excludeFlagged,
    data_source: dataSource
  });
  // Citable dataset package: the full export plus README, license, citation
  // and stimulus manifest. The form is saved with the project for next time.
  const buildDatasetPackage = async (meta, onStep) => {
    try {
      const metadata = await saveDatasetRelease(currentProject?.id, meta);
      onProjectUpdated?.({ metadata });
    } catch {
      // Saving the form is a convenience; the package does not depend on it.
    }
    let stimulusRows = null;
    let stimulusFiles = [];
    if (meta.includeImages) {
      const stimuli = collectStimuli(allQuestions, filteredResponses, surveyConfig);
      const resolveUrl = source => /^(https?:|blob:|data:)/.test(source) ? source : imageNameToUrl.get(source) || imageNameToUrl.get(mediaIdentityKey(source)) || '';
      const fetched = await fetchStimulusFiles(stimuli, {
        resolveUrl,
        onProgress: (done, total) => onStep(uiPair(language, `Downloading images ${done}/${total}…`, `正在下载图片 ${done}/${total}…`))
      });
      stimulusRows = fetched.rows;
      stimulusFiles = fetched.files;
    }
    onStep(uiPair(language, 'Building the package…', '正在打包…'));
    await new Promise(resolve => setTimeout(resolve, 30));
    recordUserStep('export');
    return downloadDatasetPackage({
      meta,
      project: currentProject,
      surveyConfig,
      questions: allQuestions,
      filteredResponses,
      dateFilteredResponses,
      filters: exportFilters(),
      excludeFlagged,
      report: savedReport || null,
      aiAnalysisFiles: await buildAiAnalysisFiles(),
      siteConverted,
      stimulusRows,
      stimulusFiles
    });
  };
  const datasetItem = {
    id: 'dataset',
    label: uiPair(language, 'Citable dataset package (ZIP)…', '可引用的数据集包（ZIP）…'),
    disabled: exportBlocked || !surveyConfig,
    onClick: () => setDatasetOpen(true)
  };
  // Two choices only: the answers table, or everything in one ZIP. An uploaded
  // SP-Scheme page is not analysed, so it gets a single ZIP of its answers.
  const exportItems = siteConverted ? [{
    id: 'site',
    label: t.resultsExportSiteAnswers,
    disabled: exportBlocked,
    onClick: () => runExport(async () => downloadSiteResultsZip({
      project: currentProject,
      filteredResponses,
      wideCsv: buildResponsesWideCsv(filteredResponses, allQuestions, surveyConfig),
      aiAnalysisFiles: await buildAiAnalysisFiles()
    }))
  }, datasetItem] : [{
    id: 'csv',
    label: t.resultsExportTable,
    disabled: exportBlocked,
    onClick: () => runExport(() => downloadResponsesWideCsv(filteredResponses, allQuestions, surveyConfig))
  }, {
    id: 'bundle',
    label: t.resultsExportBundle,
    disabled: exportBlocked || !surveyConfig,
    onClick: () => runExport(async () => {
      const wideCsv = buildResponsesWideCsv(filteredResponses, allQuestions, surveyConfig);
      const aiAnalysisFiles = await buildAiAnalysisFiles();
      downloadResultsExportZip({
        aiAnalysisFiles,
        figureFiles: figureSvgFiles(figuresForSurvey(allQuestions, filteredResponses, { numberByName: answerableNumberByName }), { projectName: currentProject?.name || '' }),
        siliconAgreementFiles: dataSource === 'human' ? siliconAgreementFiles : [],
        project: currentProject,
        surveyConfig,
        questions: allQuestions,
        filteredResponses,
        dateFilteredResponses,
        excludeFlagged,
        wideCsv,
        report: savedReport || null,
        filters: exportFilters()
      });
    })
  }, {
    id: 'figures',
    label: uiPair(language, 'All figures (SVG + PNG, ZIP)', '全部论文图（SVG + PNG，ZIP）'),
    disabled: exportBlocked || !surveyConfig,
    onClick: () => runExport(async () => {
      const figures = figuresForSurvey(allQuestions, filteredResponses, { numberByName: answerableNumberByName });
      if (!figures.length) throw new Error(uiPair(language, 'No question in this survey has a figure to export.', '这份问卷没有可以导出的图。'));
      const folder = `figures_${currentProject?.id || 'survey'}`;
      const files = await figureZipFiles(figures, { png: true, dir: folder, projectName: currentProject?.name || '' });
      downloadZip(`${folder}.zip`, files);
    })
  }, datasetItem];
  // The row under the tabs: versions, then the two buttons that open task progress and the box to make an AI panel.
  const canMakePanel = view === 'questions' && !loading && !analysisProgress && Boolean(readyQuestionCards) && Boolean(surveyConfig) && allQuestions.length > 0 && !siteConverted && answerableQuestions.length > 0;
  const progressPeople = (studyProgress.people || []).filter(one => !one.is_test);
  const progressCounts = savesProgress && studyProgress.data && !studyProgress.data.missing
    ? { going: progressPeople.filter(one => one.status === 'in_progress').length, done: progressPeople.filter(one => one.status === 'finished').length }
    : null;
  return <ImageResolverContext.Provider value={imageNameToUrl}>
    <Box>
      {!hideHeader && <AdminPageHeader icon={<Assessment />} title={t.resultsTitle} description={t.resultsDescription} />}
      {currentProject?.ownResponseSupabase?.enabled && <Alert severity="info" sx={{ mb: 2 }}>{uiPair(language, 'Responses for this project are stored in your Supabase, not on SP-Survey. This page does not copy or analyze them.', '本项目的回答写入你的 Supabase，不在 SP-Survey 上。此页不会复制或分析这些回答。')}</Alert>}
      <ResultsToolbar studio lead={studioLead || <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75 }} data-testid="results-count">
          <Typography component="span" sx={{ fontSize: 28, fontWeight: 800, lineHeight: 1 }}>{loading || error ? '–' : filteredResponses.length}</Typography>
          <Typography component="span" color="text.secondary">{uiPair(language, filteredResponses.length === 1 ? 'response' : 'responses', '份回答')}</Typography>
          <Tooltip enterTouchDelay={0} leaveTouchDelay={6000} title={uiPair(language, 'Every fill through the link counts as a response, your own too. A fill finished in the preview is kept as a test fill and does not count.', '用链接填的每一份都算回答，你自己填的也算。预览里填完的存为试填，不算回答。')}>
            <IconButton size="small" aria-label={uiPair(language, 'What counts as a response', '什么算一份回答')} sx={{ alignSelf: 'center', color: 'text.disabled', p: 0.25 }}>
              <InfoOutlined sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
        </Box>} exportLabel={uiPair(language, 'Download data', '下载数据')} citeAction={<CitePlatformButton language={language} getMethodsFacts={getMethodsFacts} iconOnly />} refreshAction={<Tooltip title={t.resultsRefresh} placement="top" disableInteractive>
        <IconButton aria-label={t.resultsRefresh} onClick={fetchResponses} disabled={loading} size="small">
          <Refresh />
        </IconButton>
      </Tooltip>} t={t} onOpenFilters={() => setFiltersOpen(true)} onAnalyze={onAnalyzeCurrent ? handleAnalyze : undefined} analyzeDisabled={analysisBusy || loading || !filteredResponses.length} analyzeBusy={analysisBusy} exportItems={exportItems} exportHelp={siteConverted ? t.resultsExportSiteHelp : undefined} />
      <Paper variant="outlined" sx={{ border: 0, bgcolor: 'transparent', minWidth: 0 }}>
        <Box sx={{
          mb: 2
        }}>
          <Box sx={{
            mb: 1.5
          }}>
            <ResultsViewTabs t={t} value={view} onChange={setView} plain />
          </Box>
          <ResultsVersionSwitch
            plain
            extra={(savesProgress || canMakePanel) ? <>
              {savesProgress && <ResultsPillToggle open={progressOpen} onChange={setProgressOpen} data-testid="study-progress-open">
                {uiPair(language, 'Task progress', '任务进度')}
                {progressCounts && <Box component="span" sx={{ fontWeight: 400, ml: 0.75, opacity: 0.8 }}>{uiPair(language, `${progressCounts.going} in progress · ${progressCounts.done} finished`, `${progressCounts.going} 人进行中 · ${progressCounts.done} 人已完成`)}</Box>}
              </ResultsPillToggle>}
              {canMakePanel && <ResultsPillToggle open={panelOpen} onChange={setPanelOpen} data-testid="ai-panel-open">
                {uiPair(language, 'Pick questions to analyse together', '选几道题一起分析')}
              </ResultsPillToggle>}
            </> : null}
            extraHint={savesProgress && withInProgress && dataSource === 'human' && progressRows.length ? uiPair(language, `Charts also count what ${progressRows.length} not yet submitted ${progressRows.length === 1 ? 'has' : 'have'} answered.`, `图表也算上 ${progressRows.length} 位未提交者已填的答案。`) : ''}
            t={t}
            tf={tf}
            options={liveEmptyId ? [liveEmptyId, ...revisionOptions] : revisionOptions}
            labels={revisionLabels}
            counts={revisionCounts}
            value={showsTestFills ? [] : livePicked ? [liveEmptyId] : shownVersions}
            onChange={handleVersionPress}
            all={revisionOptions.length > 1 ? {
              shown: allVersions,
              name: uiPair(language, 'All', '全部'),
              onShow: () => { setRevisionFilter(ALL_VERSIONS); if (dataSource === 'practice') setDataSource('human'); },
            } : null}
            hint={[linkHint, versionHint].filter(Boolean).join(isChineseLanguage(language) ? '' : ' ')}
            showSingle
            testFills={practiceRowCount > 0 ? {
              count: practiceRowCount,
              shown: showsTestFills,
              name: practiceCount > 0 ? uiPair(language, 'Practice and test fills', '练习和试填') : uiPair(language, 'Test fills', '试填'),
              hint: showsTestFills
                ? uiPair(language, `Shown now: ${testFillCount} test fill(s) on the newest draft, filled in your preview or through the link on the platform's sample images before the study had images of its own${practiceCount > 0 ? `, and ${practiceCount} practice run(s)` : ''}. They are not part of the results or of a download.${olderFillCount > 0 ? ` ${olderFillCount} more ${olderFillCount === 1 ? 'was' : 'were'} filled on earlier drafts with other questions and ${olderFillCount === 1 ? 'is' : 'are'} not shown.` : ''}`, `现在看的是最新一版草稿上的 ${testFillCount} 份试填${practiceCount > 0 ? `和 ${practiceCount} 份练习` : ''}：在预览里填完的，或研究还没有自己的图片时用链接在平台示例图片上填的。不计入结果，也不在下载的数据里。${olderFillCount > 0 ? `另有 ${olderFillCount} 份是在更早的草稿上填的，题目不同，不显示。` : ''}`)
                : uiPair(language, 'Test fills are not part of the results. Press it to look at them.', '试填不计入结果，点它可以查看。'),
              onShow: () => setDataSource('practice'),
            } : null}
          />
          <ResultsScopeChips quiet revisionLabels={revisionLabels} hideRevision={revisionOptions.length > 1} scope={analysisScope} counts={{
            nIncluded: filteredResponses.length,
            // Test fills have their own button beside the versions; they are not responses left out by a filter.
            nLoaded: dataSource === 'human' ? responses.length - testFillCount : responses.length
          }} t={t} tf={tf} />
          {demographicFilters.length > 0 && <Chip size="small" variant="outlined" sx={{
            mt: 1
          }} label={tf(t.resultsAttributeFilters, {
            n: demographicFilters.length
          })} onClick={() => setFiltersOpen(true)} onDelete={() => setDemographicFilters([])} />}
          {loadSource && loadSource !== 'supabase' && <Typography variant="caption" color="text.secondary" sx={{
            display: 'block',
            mt: 1
          }}>
            {loadSource === 'supabase' ? t.resultsConnectedSupabase : t.resultsLocalFiles}
          </Typography>}
        </Box>
        <Box sx={{
          minWidth: 0
        }}>


      <DatasetPackageDialog open={datasetOpen} onClose={() => setDatasetOpen(false)} onBuild={buildDatasetPackage} project={currentProject} language={language} nSubmissions={filteredResponses.length} siteConverted={siteConverted} freeTextNames={freeTextQuestionNames(allQuestions)} reuseQuestions={datasetOpen ? reuseConsentQuestions(allQuestions).map(q => ({ ...q, yes: filteredResponses.filter(r => answeredYes(r, q.name)).length })) : []} />
      <ResultsFilterShell open={filtersOpen} onClose={() => setFiltersOpen(false)} t={t} onReset={() => {
            resetFilters();
            setDemographicFilters([]);
          }}>
        <ResultsFilterForm t={t} tf={tf} dateFrom={dateFrom} dateTo={dateTo} timezone={timezone} sessionFilter={sessionFilter} sessionOptions={sessionOptions} revisionFilter={revisionFilter} revisionOptions={revisionOptions} revisionLabels={revisionLabels} includePractice={includePractice} excludeFlagged={excludeFlagged} practiceCount={practiceCount} dataSource={dataSource} siliconRunId={siliconRunId} onChange={patch => {
              if (patch.dateFrom != null) setDateFrom(patch.dateFrom);
              if (patch.dateTo != null) setDateTo(patch.dateTo);
              if (patch.sessionFilter != null) setSessionFilter(patch.sessionFilter);
              if (patch.revisionFilter != null) setRevisionFilter(patch.revisionFilter);
              if (patch.includePractice != null) handleIncludePracticeChange(patch.includePractice);
              if (patch.excludeFlagged != null) handleExcludeFlaggedChange(patch.excludeFlagged);
              if (patch.dataSource != null) setDataSource(patch.dataSource);
              if (patch.siliconRunId != null) setSiliconRunId(patch.siliconRunId);
            }} />
        <Box sx={{
              mt: 2
            }}>
          <DemographicFilterBar questions={allQuestions} questionNumbers={answerableNumberByName} filters={demographicFilters} onChange={setDemographicFilters} />
        </Box>
      </ResultsFilterShell>

      {exporting && <Alert severity="info" sx={{
            mb: 2
          }} icon={<CircularProgress size={18} />}>{t.resultsPreparingExport}</Alert>}
      {exportError && <Alert severity="error" sx={{
            mb: 2
          }} onClose={() => setExportError('')}>{exportError}</Alert>}
      {mapProgress && <AnalysisProgressBar label={tf(t.resultsAnalysisProgress, { loaded: mapProgress.loaded, total: mapProgress.total })} loaded={mapProgress.loaded} total={mapProgress.total} />}
      {mapSample?.ok && <Typography variant="body2" color="text.secondary" sx={{
            mb: 2
          }}>
        {mapSample.mode === 'intensity' ? `Map overlap N ${mapSample.denominator ?? 0}, unfamiliar ${mapSample.unfamiliar}, skipped ${mapSample.skipped}, missing ${mapSample.missing}. Strength is the share of completed people who covered each cell.` : `Map paired N ${mapSample.pairedN}, unfamiliar ${mapSample.unfamiliar}, skipped ${mapSample.skipped}, missing ${mapSample.missing}. Explicit “no area” is included in the paired count.`}
      </Typography>}
      {dateFilteredResponses.some(r => !r.survey_metadata?.survey_response_contract?.questions) && <Alert severity="warning" sx={{
            mb: 2
          }}>{uiPair(language, 'Some historical responses have no recorded question definitions. Their original settings cannot be fully restored; analysis may use current settings as a reference. Verify against raw JSON.', '部分历史答卷没有保存题目定义，无法还原当时的全部设置。当前分析可能使用现有题目作为参考，请结合原始 JSON 复核。')}</Alert>}
      {dateFrom && dateTo && dateFrom > dateTo && <Alert severity="warning" sx={{
            mb: 2
          }}>Start date must be on or before end date.</Alert>}
      {error && <Alert severity="error" sx={{
            mb: 2
          }} action={<Button color="inherit" size="small" onClick={fetchResponses} disabled={loading}>
              {uiPair(language, 'Retry', '重试')}
            </Button>}>
          {error}
          {errorMeta?.requestId && <Typography variant="caption" display="block" sx={{
              mt: 0.5
            }}>
              {uiPair(language, 'Request', '请求编号')} {errorMeta.requestId}
              {errorMeta.stage ? ` · ${errorMeta.stage}` : ''}
            </Typography>}
        </Alert>}
      {!error && loadSkipped.length > 0 && <Alert severity="warning" sx={{
            mb: 2
          }}>
          {isChineseLanguage(language) ? `有 ${loadSkipped.length} 份答卷过大或无法解析，已跳过。其余答卷仍可分析。` : `${loadSkipped.length} response(s) were too large or unreadable and were skipped. The remaining responses are still available.`}
        </Alert>}

      {/* People part-way through a task: on top, whatever the view, also before anyone has submitted. */}
      {savesProgress && <ParticipantFilesContext.Provider value={currentProject?.id || ''}>
          <StudyProgressSection folded open={progressOpen} onOpenChange={setProgressOpen} projectId={currentProject?.id} progress={studyProgress} zh={isChineseLanguage(language)}
            inProgressAnswers={dataSource === 'human' && progressRows.length ? { count: progressRows.length, on: withInProgress, onChange: setWithInProgress } : null} />
        </ParticipantFilesContext.Provider>}

      {sessionStats.length > 0 && view === 'overview' && <Alert severity="info" sx={{
            mb: 2
          }}>
          Research sessions: {sessionStats.length} ({sessionStats.map(([sid, s]) => `${sid.slice(-6)}: ${s.count} rounds`).join(', ')})
        </Alert>}

      {/* Studio: nothing to say while the page is SP-Scheme; a question in the page's own format says so on its card. */}
      {siteMatch && (siteConverted || siteMatch.level === 'none') && <Alert severity={!siteConverted && siteMatch.level === 'full' ? 'info' : 'warning'} sx={{
            mb: 2
          }} data-testid="results-site-match">
          {siteConverted && (isChineseLanguage(language)
            ? `这份问卷是原样导入的页面（不符合 SP-Scheme），平台不知道它的题目含义，所以不默认分析。作答已原样记录：页面自己保存的作答在 __sp_page_state，页面发出的数据在 __sp_requests。可以在“题目”里点“生成分析”，由模型写分析代码、平台算法出图并写进导出（结果需自行核对）；也可以导出 CSV 或 JSON 后自行分析。`
            : `This survey is a page imported as it is (it does not match SP-Scheme), so the platform does not know what its answers mean and does not analyse them by default. Records are kept as they are: what the page saved in its own storage is under __sp_page_state and what it sent under __sp_requests. Under Questions, "Generate analysis" has the model write analysis code that the platform's algorithms chart and add to the export (check its result yourself); or export the CSV or JSON and analyse it yourself.`)}
          {!siteConverted && siteMatch.level === 'full' && (isChineseLanguage(language)
            ? `这份问卷是 SP-Scheme 页面；全部 ${siteMatch.total} 道题都是平台题型，下面的分析适用。`
            : `This survey is an SP-Scheme page; all ${siteMatch.total} questions use platform types, so the analysis below applies.`)}
          {!siteConverted && siteMatch.level === 'partial' && (isChineseLanguage(language)
            ? `这份问卷是 SP-Scheme 页面：${siteMatch.native} 道题可以分析；另外 ${siteMatch.custom} 道题按页面自己的格式原样记录（custom），平台不直接出图：在“题目”里点这道题的“生成分析”即可。`
            : `This survey is an SP-Scheme page: ${siteMatch.native} question(s) are analysed below; ${siteMatch.custom} are recorded in the page's own format (custom) and get no chart by default: under Questions, press "Generate analysis" on them.`)}
          {!siteConverted && siteMatch.level === 'custom' && (isChineseLanguage(language)
            ? `这份问卷是 SP-Scheme 页面，全部 ${siteMatch.total} 道题按页面自己的格式原样记录（custom），平台不直接出图：在“题目”里逐题点“生成分析”即可。`
            : `This survey is an SP-Scheme page and all ${siteMatch.total} questions are recorded in the page's own format (custom) and get no chart by default: under Questions, press "Generate analysis" on each.`)}
          {!siteConverted && siteMatch.level === 'none' && (isChineseLanguage(language)
            ? `这份问卷是 SP-Scheme 页面，没有声明任何题目。平台只原样记录页面发出的请求（共 ${siteCapturedCount} 条，在导出的 __sp_requests 里），不做任何分析，请导出后自行处理。`
            : `This survey is an SP-Scheme page with no questions declared. The platform only records the requests the page sent (${siteCapturedCount} in total, under __sp_requests in the export) and analyses nothing; export the data and process it yourself.`)}
        </Alert>}

      {/* Overview metrics */}
      {view === 'overview' && <Grid container spacing={2} sx={{
            mb: 3
          }}>
        <Grid size={{
              xs: 12,
              sm: 4
            }}>
          <Box sx={{
                px: 1,
                py: 0.5
              }}>
            <Typography variant="h4" sx={{
                  fontWeight: 700,
                  fontSize: 28
                }}>
              {loading || error ? '–' : totalResponses}
            </Typography>
            <Typography variant="body2" color="text.secondary">{t.resultsTotalResponses}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{
                  display: 'block',
                  mt: 0.5
                }}>
              {workbenchOverview.counts?.nParticipants || 0} {t.resultsParticipants}
              {' · '}
              {workbenchOverview.counts?.nTrials || 0} {t.resultsTrials}
              {dateRange ? ` · ${dateRange}` : ''}
            </Typography>
          </Box>
        </Grid>
        <Grid size={{
              xs: 12,
              sm: 4
            }}>
          <Box sx={{
                px: 1,
                py: 0.5
              }}>
            <Typography variant="h4" sx={{
                  fontWeight: 700,
                  fontSize: 28
                }}>
              {loading ? '–' : sitePageQuestions ? (sitePageQuestions.length || '–') : answerableQuestions.length}
            </Typography>
            <Typography variant="body2" color="text.secondary">{sitePageQuestions ? (isChineseLanguage(language) ? '页面题目（平台不分析）' : 'Questions on the page (not analysed)') : t.resultsAnswerableQuestions}</Typography>
            {sitePageQuestions && !sitePageQuestions.length && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                {isChineseLanguage(language) ? '题目由页面自己管理，每位参与者的数据见“回答记录”。' : 'The page manages its own questions; see Response records for each participant.'}
              </Typography>}
          </Box>
        </Grid>
        <Grid size={{
              xs: 12,
              sm: 4
            }}>
          <Box sx={{
                px: 1,
                py: 0.5
              }}>
            <Typography variant="h4" sx={{
                  fontWeight: 700,
                  fontSize: 28
                }}>
              {loading || !totalResponses || !answerableQuestions.length || sitePageQuestions ? '–' : `${pct(answeredQuestions, answerableQuestions.length)}%`}
            </Typography>
            <Tooltip title={t.resultsCoverageHelp} describeChild>
              <Typography tabIndex={0} variant="body2" color="text.secondary" sx={{
                    width: 'fit-content'
                  }}>{t.resultsQuestionCoverage}</Typography>
            </Tooltip>
          </Box>
        </Grid>
      </Grid>}

      {/* Response records — view & delete */}
      {view === 'records' && !loading && dateFilteredResponses.length > 0 && <Box>
          <Box sx={{
              mb: 2
            }}>
            <Box sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                flexWrap: 'wrap'
              }}>
              <Typography variant="subtitle1" sx={{
                  fontWeight: 700
                }}>
                {t.resultsResponseRecords}
              </Typography>
              <Chip size="small" variant="outlined" label={tf(t.resultsSubmissions, {
                  n: dateFilteredResponses.length
                })} />
            </Box>
          </Box>
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{
                mb: 1.5
              }}>
              {adminMode ? t.resultsRecordsViewHelp : t.resultsRecordsHelp}
            </Typography>
            {deleteError && <Alert severity="error" sx={{
                mb: 1.5
              }} onClose={() => setDeleteError(null)}>
                {deleteError}
              </Alert>}
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{uiPair(language, 'Participant', '参与者')}</TableCell>
                    <TableCell>{uiPair(language, 'Submitted', '提交时间')}</TableCell>
                    <TableCell>{uiPair(language, 'Completion code', '完成码')}</TableCell>
                    <TableCell>{uiPair(language, 'Quality', '质量')}</TableCell>
                    <TableCell align="right">{uiPair(language, 'Actions', '操作')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {dateFilteredResponses.slice(recordPage * recordsPerPage, (recordPage + 1) * recordsPerPage).map(row => {
                      const key = responseRecordKey(row);
                      const qKey = responseRecordKey(row);
                      const flags = surveyConfig ? qualitySummary.perResponse[qKey] || [] : [];
                      return <TableRow key={key} hover>
                        <TableCell sx={{
                          fontFamily: 'monospace',
                          fontSize: '0.8rem'
                        }}>
                          {row.participant_id || '—'}
                          {row.survey_metadata?.practice_mode && <Chip size="small" label={isTestFill(row) ? (isPreviewFill(row) ? uiPair(language, 'test fill (preview)', '试填（预览）') : uiPair(language, 'test fill (sample images)', '试填（示例图片）')) : `practice: ${row.survey_metadata.practice_question}`} color="secondary" variant="outlined" sx={{
                            ml: 1,
                            height: 20,
                            fontSize: '0.65rem'
                          }} />}
                        </TableCell>
                        <TableCell>{formatResponseTime(row)}</TableCell>
                        <TableCell sx={{
                          fontFamily: 'monospace'
                        }}>
                          {row.survey_metadata?.completion_code || '—'}
                        </TableCell>
                        <TableCell>
                          {flags.length === 0 ? <Chip label={uiPair(language, 'clean', '正常')} color="success" size="small" variant="outlined" /> : flags.map(f => <Chip key={f} label={QUALITY_FLAG_LABELS[f] || f} color="warning" size="small" sx={{
                            mr: 0.5,
                            mb: 0.5
                          }} />)}
                        </TableCell>
                        <TableCell align="right">
                          <Button size="small" onClick={() => setDetailTarget(row)}>{t.resultsViewResponse}</Button>
                          {!adminMode && <Tooltip title={uiPair(language, 'Delete this response', '删除这份答卷')}>
                            <IconButton size="small" color="error" onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(row);
                            }}>
                              <DeleteOutline fontSize="small" />
                            </IconButton>
                          </Tooltip>}
                        </TableCell>
                      </TableRow>;
                    })}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination component="div" count={dateFilteredResponses.length} page={Math.min(recordPage, Math.max(0, Math.ceil(dateFilteredResponses.length / recordsPerPage) - 1))} rowsPerPage={recordsPerPage} rowsPerPageOptions={[25, 50, 100]} labelRowsPerPage={t.resultsRowsPerPage} onPageChange={(_, page) => setRecordPage(page)} onRowsPerPageChange={e => {
                setRecordsPerPage(Number(e.target.value));
                setRecordPage(0);
              }} />
          </Box>
        </Box>}

      {/* Data quality panel */}
      {view === 'quality' && !loading && dateFilteredResponses.length > 0 && surveyConfig && <Box>
          <Box sx={{
              mb: 2
            }}>
            <Box sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                flexWrap: 'wrap',
                width: '100%',
                pr: 1
              }}>
              <VerifiedUser color="primary" fontSize="small" />
              <Typography variant="subtitle1" sx={{
                  fontWeight: 700
                }}>{t.resultsDataQuality}</Typography>
              <Chip label={tf(t.resultsClean, {
                  n: qualitySummary.clean
                })} color="success" size="small" variant="outlined" />
              <Chip label={tf(t.resultsFlagged, {
                  n: qualitySummary.flagged
                })} color="warning" size="small" variant="outlined" />
              <Chip label={tf(t.resultsInAnalysis, {
                  n: filteredResponses.length
                })} size="small" variant="outlined" />
            </Box>
          </Box>
          <Box>
            <Box sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                mb: 1.5,
                flexWrap: 'wrap'
              }}>
              <Button size="small" variant="outlined" startIcon={<Download />} onClick={() => {
                  const includedKeys = new Set((filteredResponses || []).map(r => responseRecordKey(r)));
                  downloadDataQualityCsv(dateFilteredResponses, surveyConfig, {
                    excludeFlagged,
                    includedKeys
                  });
                }}>
                {t.resultsExportCsv}
              </Button>
              <Box flex={1} />
              <FormControlLabel control={<Switch checked={excludeFlagged} onChange={e => handleExcludeFlaggedChange(e.target.checked)} size="small" />} label={t.resultsExcludeFlagged} />
            </Box>
            <Typography variant="caption" color="text.secondary" display="block" sx={{
                mb: 1
              }}>
              Flags: {Object.entries(QUALITY_FLAG_LABELS).map(([k, v]) => `${k} (${v})`).join(' · ')}
            </Typography>
            {qualitySummary.flagged > 0 && <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Participant</TableCell>
                      <TableCell>Flags</TableCell>
                      <TableCell>Duration (s)</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {dateFilteredResponses.filter(r => (qualitySummary.perResponse[responseRecordKey(r)] || []).length).slice(0, 20).map(r => {
                      const key = responseRecordKey(r);
                      const flags = qualitySummary.perResponse[key] || [];
                      return <TableRow key={key}>
                            <TableCell>{r.participant_id}</TableCell>
                            <TableCell>
                              {flags.map(f => <Chip key={f} label={QUALITY_FLAG_LABELS[f] || f} size="small" sx={{
                            mr: 0.5,
                            mb: 0.5
                          }} />)}
                            </TableCell>
                            <TableCell>{r.survey_metadata?.timing?.total_seconds ?? '—'}</TableCell>
                          </TableRow>;
                    })}
                  </TableBody>
                </Table>
              </TableContainer>}
          </Box>
        </Box>}

      {reportError && <Alert severity="error" sx={{
            mb: 2
          }} onClose={() => setReportError(null)}>{reportError}</Alert>}
      {view === 'overview' && dataSource === 'human' && !adminMode && !siteConverted && answerableQuestions.length > 0 && filteredResponses.length > 0 && <SiliconAgreementCard
          projectId={currentProject?.id}
          projectName={currentProject?.name || ''}
          questions={answerableQuestions}
          humanRows={filteredResponses}
          language={language}
          numberByName={answerableNumberByName}
          benchTasks={currentProject?.metadata?.spBenchTasks}
          onResult={setSiliconAgreementFiles} />}
      {view === 'overview' && !siteConverted && answerableQuestions.length > 0 && filteredResponses.length > 0 && <VariantContrastCard
          questions={answerableQuestions}
          responses={filteredResponses}
          language={language}
          numberByName={answerableNumberByName}
          projectName={currentProject?.name || ''} />}
      {view === 'overview' && dataSource === 'human' && !adminMode && !siteConverted && filteredResponses.length > 0 && <SpBenchTaskCard
          project={currentProject}
          questions={answerableQuestions}
          humanRows={filteredResponses}
          language={language}
          numberByName={answerableNumberByName}
          onProjectUpdated={onProjectUpdated} />}
      {view === 'overview' && savedReport && <Box sx={{
            mb: 3
          }}>
          <ResultsReportCard t={t} report={savedReport} onDelete={handleDeleteReport} updateDisabled={analysisBusy || loading || !filteredResponses.length} staleness={reportState} onUpdate={onAnalyzeCurrent ? handleAnalyze : undefined} onViewEvidence={finding => {
              setSelectedQuestionName(finding.questionName || finding.evidence?.questionName || '');
              setView('questions');
            }} />
        </Box>}

      {/* Loading */}
      {loading && <AnalysisProgressBar
          label={!loadProgress?.loaded
            ? t.resultsLoadStarting
            : Number.isFinite(loadProgress.total)
              ? tf(t.resultsLoadProgress, { loaded: loadProgress.loaded.toLocaleString(), total: loadProgress.total.toLocaleString() })
              : tf(t.resultsLoadProgressUnknown, { loaded: loadProgress.loaded.toLocaleString() })}
          loaded={loadProgress?.loaded || 0}
          total={Number.isFinite(loadProgress?.total) ? loadProgress.total : null}
        />}

      {/* No survey config */}
      {!loading && !surveyConfig && <Alert severity="info">
          No survey configured. Please set up your survey in Step 2 – Survey Builder first.
        </Alert>}

      {/* No responses yet */}
      {!loading && surveyConfig && (['records', 'quality'].includes(view) ? dateFilteredResponses.length : totalResponses) === 0 && !error && <Alert severity="info" sx={{
            mb: 2
          }}>
          {responses.length ? t.resultsFilteredEmpty : t.resultsEmpty}
        </Alert>}

      {/* Per-question analysis */}
      {view === 'questions' && !loading && analysisProgress && <AnalysisProgressBar label={tf(t.resultsAnalysisProgress, { loaded: analysisProgress.loaded, total: analysisProgress.total })} loaded={analysisProgress.loaded} total={analysisProgress.total} />}
      {view === 'questions' && !loading && !analysisProgress && readyQuestionCards && surveyConfig && allQuestions.length > 0 && <>

          {!siteConverted && answerableQuestions.length > 0 && <ParticipantFilesContext.Provider value={currentProject?.id || ''}>
            <AiAnalysisPanels folded making={panelOpen} onMakingChange={setPanelOpen} questions={answerableQuestions} rows={shownResponses} people={panelPeopleShown} panels={savedPanels} onChange={handleChangePanels} pageHtmlOf={panelPageHtml} numberOf={panelNumberOf} />
          </ParticipantFilesContext.Provider>}

          {compactLayout ? <TextField select size="small" label={t.resultsSelectQuestion} value={selectedQuestion?.name || ''} onChange={e => setSelectedQuestionName(e.target.value)} SelectProps={{
              native: true
            }} sx={{
              mb: 2,
              width: '100%'
            }}>
              {filteredQuestions.map(q => <option key={q.name} value={q.name}>
                  {(answerableNumberByName.get(q.name) ? `${answerableNumberByName.get(q.name)}. ` : '') + (q.title || q.name)}
                </option>)}
            </TextField> : allQuestions.length <= 8 ? null : <TextField size="small" placeholder={t.resultsQuestionSearch} value={searchText} onChange={e => setSearchText(e.target.value)} InputProps={{
              startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment>
            }} sx={{
              mb: 2,
              width: '100%',
              maxWidth: 320
            }} />}

          {filteredQuestions.length === 0 && <Typography variant="body2" color="text.secondary">No questions match your search.</Typography>}

          {surveyConfig.pages?.map(page => {
              const pageQuestions = filteredQuestions.filter(q => (page.elements || []).some(e => e.name === q.name) && (!compactLayout || !selectedQuestion || q.name === selectedQuestion.name));
              if (!pageQuestions.length) return null;
              return <Box key={page.name} sx={{
                mb: 3
              }}>
                {/* The recorded questions sit on one internal page ('recorded_revision'): no heading for it. */}
                {(page.title || page.name !== 'recorded_revision') && <Typography variant="overline" color="text.secondary" sx={{
                  display: 'block',
                  mb: 1.5,
                  fontWeight: 'bold',
                  letterSpacing: 1
                }}>
                  {page.title || page.name}
                </Typography>}
                {pageQuestions.map(question => <QuestionCard key={question.name} plain defaultExpanded={compactLayout || question.name === selectedQuestionName} onExplain={onExplainQuestion ? handleExplainQuestion : undefined} aiAnalysis={savedAnalyses[question.name] || null} onSaveAiAnalysis={handleSaveAiAnalysis} onJoinVersions={handleJoinVersions} {...readyQuestionCards.get(question.name)} />)}
              </Box>;
            })}
        </>}
      {view === 'questions' && !loading && surveyConfig && allQuestions.length === 0 && sitePageCards.length > 0 && <Box data-testid="results-site-page-cards">
          <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mb: 1.5, fontWeight: 'bold', letterSpacing: 1 }}>
            {isChineseLanguage(language) ? '页面题目（答案在页面记录里）' : 'Questions on the page (answers are in the page records)'}
          </Typography>
          {sitePageCards.map((question, index) => <QuestionCard key={question.name} question={question} answers={[]} totalResponses={filteredResponses.length} questionNumber={index + 1} allResponses={filteredResponses} surveyConfig={surveyConfig} exportResponses={filteredResponses} aiAnalysis={savedAnalyses[question.name] || null} onSaveAiAnalysis={handleSaveAiAnalysis} />)}
        </Box>}

        </Box>
      </Paper>

      <Dialog open={!!detailTarget} onClose={() => setDetailTarget(null)} maxWidth="md" fullWidth>
        <DialogTitle>{t.resultsSubmissionDetail} · {detailTarget?.participant_id}</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" sx={{
            mb: 2
          }}>
            {detailTarget && formatResponseTime(detailTarget)} · {t.resultsDetailSession}: {detailTarget?.survey_metadata?.session_id || '—'}
            {' · '}{t.resultsRevision}: {detailTarget?.survey_metadata?.survey_revision || t.resultsHistoricalRevision}
          </Typography>
          <Alert severity="info" sx={{
            mb: 2
          }}>
            {t.resultsQuality}: {(qualitySummary.perResponse[responseRecordKey(detailTarget)] || []).join(', ') || 'clean'}
          </Alert>
          {allQuestions.map(q => {
            const units = expandQuestionAnswerUnits(detailTarget, q.name, {
              requireAnswer: false
            });
            if (!units.length) return null;
            return <Box key={q.name} sx={{
              mb: 2
            }}>
              <Typography fontWeight={700}>{typeof q.title === 'string' ? q.title : q.name}</Typography>
              {units.map((unit, i) => <Box key={i} sx={{
                p: 1,
                borderBottom: '1px solid',
                borderColor: 'divider'
              }}>
                <Typography variant="caption">{t.resultsRecordTrial} {unit.trial_index + 1} · {unit.shown_images.map(stimulusUnitLabel).join(' + ') || t.resultsNoMedia}</Typography>
                <Box component="pre" sx={{
                  m: 0,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                  fontSize: '0.85rem'
                }}>{JSON.stringify(unit.answer, null, 2)}</Box>
              </Box>)}
            </Box>;
          })}
          {detailTarget && <SitePageRecords row={detailTarget} zh={isChineseLanguage(language)} />}
        </DialogContent>
        <DialogActions><Button onClick={() => setDetailTarget(null)}>{t.resultsClose}</Button></DialogActions>
      </Dialog>

      <Dialog open={!!deleteTarget} onClose={() => !deleting && setDeleteTarget(null)}>
        <DialogTitle>Delete response?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Permanently delete the submission from{' '}
            <strong>{deleteTarget?.participant_id || 'this participant'}</strong>
            {deleteTarget?.survey_metadata?.completion_code ? ` (code: ${deleteTarget.survey_metadata.completion_code})` : ''}
            ? This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)} disabled={deleting}>
            Cancel
          </Button>
          <Button onClick={handleDeleteResponse} color="error" variant="contained" disabled={deleting}>
            {deleting ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
    </ImageResolverContext.Provider>;
}