import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { hasReportContent } from '../../lib/resultsReportStore';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import { AdminActionBar, AdminActionButton } from './AdminPageLayout';
import React from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  FormControlLabel,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import FilterList from '@mui/icons-material/FilterList';
import AutoAwesome from '@mui/icons-material/AutoAwesome';
import Download from '@mui/icons-material/Download';
import ExpandMore from '@mui/icons-material/ExpandMore';

// A revision's name for people: the published versions that used it (v1, v2…), else the short id.
function revisionName(id, labels, t) {
  if (id === 'historical_unknown') return t.resultsHistoricalRevision;
  return labels?.[id] || String(id).slice(-12);
}

/**
 * The versions that have responses, as buttons on the page itself: which one
 * is shown, how many responses each holds, one press to switch. Shown when
 * responses come from more than one version, or when the study has test fills.
 * With several versions the first button is all of them together (`all`: shown,
 * name, onShow); test fills are one more button after the versions
 * (`testFills`: count, shown, name, hint, onShow). `hint` is the line under the buttons.
 */
/** The look of every small button in the row under the tabs: versions, task progress, the AI panel. */
export const resultsPillSx = { textTransform: 'none', borderRadius: 5, fontWeight: 600, minHeight: 32, px: 1.5, whiteSpace: 'nowrap' };
const pillOff = { color: 'text.primary', borderColor: 'divider', '&:hover': { borderColor: 'text.secondary', bgcolor: 'action.hover' } };

/**
 * A button of that row which opens a section below it and, pressed again, folds it:
 * tinted while open (a filled button is a version in view), with an arrow that turns.
 */
export function ResultsPillToggle({ open, onChange, icon = null, children, ...rest }) {
  return (
    <Button size="small" aria-expanded={Boolean(open)} variant="outlined" startIcon={icon}
      endIcon={<ExpandMore sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />}
      onClick={() => onChange(!open)} sx={{ ...resultsPillSx, ...(open ? { bgcolor: 'rgba(25, 118, 210, 0.08)' } : pillOff) }} {...rest}>
      {children}
    </Button>
  );
}

/** `extra`: more buttons of the same look, after the versions (the row is shown for them alone too). */
export function ResultsVersionSwitch({ t, tf, options = [], labels = {}, counts = {}, value, onChange, testFills = null, all = null, hint: versionHint = '', plain = false, extra = null, extraHint = '', showSingle = false }) {
  // `showSingle`: one version with responses still shows its button, so it is plain which version the results are from.
  const versions = options.length >= 2 || Boolean(testFills) || (showSingle && options.length === 1 && options[0] !== 'historical_unknown');
  if (!versions && !extra) return null;
  const total = options.reduce((sum, id) => sum + (counts[id] || 0), 0);
  const pill = plain ? resultsPillSx : { textTransform: 'none', borderRadius: 5, fontWeight: 600, minHeight: 32 };
  const off = plain ? pillOff : null;
  const versionsHint = !versions ? '' : testFills?.shown
    ? testFills.hint
    : [versionHint, testFills ? testFills.hint : ''].filter(Boolean).join(/[。！？]$/.test(versionHint) ? '' : ' ');
  const hint = [versionsHint, extraHint].filter(Boolean).join(/[。！？]$/.test(versionsHint) ? '' : ' ');
  return (
    <Box data-testid="results-version-switch" sx={plain ? { mb: 2 } : { border: 1, borderColor: 'primary.light', bgcolor: 'rgba(25, 118, 210, 0.04)', borderRadius: 1.5, p: 1.5, mb: 2 }}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ alignItems: 'center' }}>
        {versions && <Typography variant={plain ? 'body2' : 'subtitle2'} color={plain ? 'text.secondary' : undefined} sx={{ mr: 0.5 }}>{t.resultsRevision}</Typography>}
        {versions && all && (
          <Button
            size="small"
            data-testid="results-version-all"
            aria-pressed={Boolean(all.shown)}
            variant={all.shown ? 'contained' : 'outlined'}
            disableElevation
            onClick={() => { if (!all.shown) all.onShow(); }}
            sx={{ ...pill, ...(all.shown ? null : off) }}
          >
            {tf(t.resultsVersionCount, { name: all.name, n: total })}
          </Button>
        )}
        {versions && options.map((id) => {
          const on = !testFills?.shown && !all?.shown && (Array.isArray(value) ? value.includes(id) : id === value);
          return (
            <Button
              key={id}
              size="small"
              data-testid={`results-version-${id}`}
              aria-pressed={on}
              variant={on ? 'contained' : 'outlined'}
              disableElevation
              onClick={() => { if (!on || (Array.isArray(value) && options.length > 1)) onChange(id); }}
              sx={{ ...pill, ...(on ? null : off) }}
            >
              {tf(t.resultsVersionCount, { name: revisionName(id, labels, t), n: counts[id] || 0 })}
            </Button>
          );
        })}
        {testFills && (
          <Button
            size="small"
            data-testid="results-version-test-fills"
            aria-pressed={Boolean(testFills.shown)}
            variant={testFills.shown ? 'contained' : 'outlined'}
            color={plain && !testFills.shown ? 'primary' : 'warning'}
            disableElevation
            onClick={() => { if (!testFills.shown) testFills.onShow(); }}
            sx={{ ...pill, ...(testFills.shown ? null : off) }}
          >
            {tf(t.resultsVersionCount, { name: testFills.name, n: testFills.count })}
          </Button>
        )}
        {versions && extra && <Box aria-hidden sx={{ width: '1px', height: 20, bgcolor: 'divider', mx: 0.5 }} />}
        {extra}
      </Stack>
      {hint && <Typography variant={plain ? 'caption' : 'body2'} color="text.secondary" sx={{ display: 'block', mt: plain ? 0.75 : 1 }} data-testid="results-version-hint">
        {hint}
      </Typography>}
    </Box>
  );
}

/**
 * `quiet` (Studio): nothing while the page shows every response as it is; only
 * what has been narrowed (dates, practice runs, flagged left out) is named.
 */
export function ResultsScopeChips({ scope, counts, t, tf, revisionLabels = {}, hideRevision = false, quiet = false }) {
  const sourceLabel = scope.dataSource === 'silicon'
    ? t.resultsSourceSilicon
    : scope.dataSource === 'practice'
      ? t.resultsSourcePractice
      : t.resultsSourceHuman;
  const shown = counts?.nIncluded ?? counts?.nResponses ?? 0;
  const narrowed = Boolean(scope.dateFrom || scope.dateTo || scope.excludeFlagged || (scope.includePractice && scope.dataSource !== 'practice')
    || scope.dataSource === 'silicon' || (counts && shown !== (counts.nLoaded ?? 0)));
  if (quiet && !narrowed) return null;
  return (
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ alignItems: 'center' }} data-testid="results-scope">
      {!(quiet && scope.dataSource !== 'silicon') && <Chip size="small" label={`${t.resultsScopeNow}: ${sourceLabel}`} />}
      {scope.surveyRevision && !hideRevision && <Chip size="small" variant="outlined" label={`${t.resultsRevision}: ${revisionName(scope.surveyRevision, revisionLabels, t)}`} />}
      {(scope.dateFrom || scope.dateTo) && (
        <Chip size="small" variant="outlined" label={`${scope.dateFrom || '…'} – ${scope.dateTo || '…'}`} />
      )}
      {scope.includePractice && scope.dataSource !== 'practice' && <Chip size="small" variant="outlined" label={t.resultsIncludePractice} />}
      {scope.excludeFlagged && <Chip size="small" variant="outlined" label={t.resultsExcludeFlagged} />}
      {counts && (
        <Typography variant="caption" color="text.secondary">
          {tf(t.resultsScopeHint, { shown: counts.nIncluded ?? counts.nResponses ?? 0, total: counts.nLoaded ?? 0 })}
        </Typography>
      )}
    </Stack>
  );
}

export function ResultsFilterForm({
  t,
  tf,
  dateFrom,
  dateTo,
  timezone,
  sessionFilter,
  sessionOptions,
  revisionFilter,
  revisionOptions,
  revisionLabels = {},
  includePractice,
  excludeFlagged,
  practiceCount,
  dataSource,
  siliconRunId,
  onChange,
}) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <TextField
        select
        label={t.resultsDataSource}
        size="small"
        value={dataSource}
        onChange={(e) => onChange({ dataSource: e.target.value })}
        SelectProps={{ native: true }}
      >
        <option value="human">{t.resultsSourceHuman}</option>
        <option value="practice">{t.resultsSourcePractice}</option>
        <option value="silicon">{t.resultsSourceSilicon}</option>
      </TextField>
      {dataSource === 'silicon' && (
        <TextField
          size="small"
          label={t.resultsSiliconRun}
          value={siliconRunId}
          onChange={(e) => onChange({ siliconRunId: e.target.value })}
        />
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField type="date" label="From" size="small" InputLabelProps={{ shrink: true }} value={dateFrom} onChange={(e) => onChange({ dateFrom: e.target.value })} />
        <TextField type="date" label="To" size="small" InputLabelProps={{ shrink: true }} value={dateTo} onChange={(e) => onChange({ dateTo: e.target.value })} />
      </Stack>
      <Typography variant="caption" color="text.secondary">{tf(t.resultsDateTimezone, { tz: timezone })}</Typography>
      {sessionOptions.length > 0 && (
        <TextField select size="small" label={t.resultsDetailSession} value={sessionFilter} onChange={(e) => onChange({ sessionFilter: e.target.value })} SelectProps={{ native: true }}>
          <option value="">All sessions</option>
          {sessionOptions.map((sid) => <option key={sid} value={sid}>{sid.slice(-8)}</option>)}
        </TextField>
      )}
      {revisionOptions.some((id) => id !== 'historical_unknown') && (
        <TextField select size="small" label={t.resultsRevision} InputLabelProps={{ shrink: true }} value={revisionFilter} onChange={(e) => onChange({ revisionFilter: e.target.value })} SelectProps={{ native: true }}>
          <option value="">{t.resultsAllRevisions}</option>
          {revisionOptions.map((id) => <option key={id} value={id}>{revisionName(id, revisionLabels, t)}</option>)}
        </TextField>
      )}
      <FormControlLabel
        control={<Switch size="small" checked={includePractice} onChange={(e) => onChange({ includePractice: e.target.checked })} />}
        label={practiceCount > 0 ? `${t.resultsIncludePractice} (${practiceCount})` : t.resultsIncludePractice}
      />
      <FormControlLabel
        control={<Switch size="small" checked={excludeFlagged} onChange={(e) => onChange({ excludeFlagged: e.target.checked })} />}
        label={t.resultsExcludeFlagged}
      />
      <Typography variant="caption" color="text.secondary">{t.resultsQualityIsInfo}</Typography>
      <Typography variant="caption" color="text.secondary">{t.resultsFormalHuman}</Typography>
    </Stack>
  );
}

/** Filters, export and the AI analysis button (only when `onAnalyze` is given). */
export function ResultsToolbar({
  t,
  onOpenFilters,
  onAnalyze,
  analyzeDisabled,
  analyzeBusy,
  exportItems,
  exportHelp,
  refreshAction,
  citeAction = null,
  studio = false,
  lead = null,
  exportLabel = '',
}) {
  const [anchor, setAnchor] = React.useState(null);
  return (
    <>
      {studio ? (
        <Box role="group" aria-label={t.resultsTitle} data-testid="results-studio-bar" sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 2, minHeight: 40 }}>
          <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>{lead}</Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, color: 'text.secondary' }}>
            <Tooltip title={t.resultsFilters} placement="top" disableInteractive>
              <IconButton size="small" aria-label={t.resultsFilters} onClick={onOpenFilters} data-testid="results-filter-button"><FilterList /></IconButton>
            </Tooltip>
            {citeAction}
            {refreshAction}
          </Box>
          {onAnalyze && (
            <Button size="small" variant="outlined" startIcon={<AutoAwesome />} disabled={analyzeDisabled} onClick={onAnalyze}>
              {analyzeBusy ? t.resultsPreparingExport : t.resultsAnalyze}
            </Button>
          )}
          <Button id="results-export-button" variant="contained" disableElevation startIcon={<Download />} endIcon={<ExpandMore />}
            aria-haspopup="menu" aria-expanded={Boolean(anchor)} aria-controls={anchor ? 'results-export-menu' : undefined}
            onClick={(e) => setAnchor(e.currentTarget)} sx={{ whiteSpace: 'nowrap', px: { xs: 1.25, sm: 2 }, '& .MuiButton-endIcon': { ml: { xs: 0, sm: 1 } } }}>{exportLabel || t.resultsExportMenu}</Button>
        </Box>
      ) : <AdminActionBar
        label={t.resultsTitle}
        primaryAction={onAnalyze ? (
          <Button size="small" variant="contained" startIcon={<AutoAwesome />} disabled={analyzeDisabled} onClick={onAnalyze}>
            {analyzeBusy ? t.resultsPreparingExport : t.resultsAnalyze}
          </Button>
        ) : null}
      >
        <AdminActionButton startIcon={<FilterList />} onClick={onOpenFilters}>{t.resultsFilters}</AdminActionButton>
        <AdminActionButton id="results-export-button" startIcon={<Download />} endIcon={<ExpandMore />}
          aria-haspopup="menu" aria-expanded={Boolean(anchor)} aria-controls={anchor ? 'results-export-menu' : undefined}
          onClick={(e) => setAnchor(e.currentTarget)}>{t.resultsExportMenu}</AdminActionButton>
        {citeAction}
        {refreshAction}
      </AdminActionBar>}
      <Menu id="results-export-menu" anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} MenuListProps={{ 'aria-labelledby': 'results-export-button' }}>
        <Box component="li" role="presentation" sx={{ px: 2, py: 1, maxWidth: 300 }}>
          <Typography variant="caption" color="text.secondary">{exportHelp || t.resultsExportHelp}</Typography>
        </Box>
        {exportItems.map((item) => (
          <MenuItem key={item.id} disabled={item.disabled} onClick={() => { setAnchor(null); item.onClick(); }}>
            <Download fontSize="small" sx={{ mr: 1.5, color: 'text.secondary' }} />{item.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

/** The question charts come first; Overview is last, and left out with `overview={false}` (Studio). */
export function ResultsViewTabs({ t, value, onChange, plain = false, overview = true }) {
  return (
    <Tabs
      value={value}
      onChange={(_, next) => onChange(next)}
      variant="scrollable"
      allowScrollButtonsMobile
      aria-label={t.resultsViews}
      sx={plain ? { minHeight: 40, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { minHeight: 40, textTransform: 'none', minWidth: 0, px: 1.5, mr: 1 } } : undefined}
    >
      <Tab value="questions" label={t.resultsViewQuestions} />
      <Tab value="records" label={t.resultsResponseRecords} />
      <Tab value="quality" label={t.resultsDataQuality} />
      {overview && <Tab value="overview" label={t.resultsViewOverview} />}
    </Tabs>
  );
}

export function ResultsReportCard({ t, report, staleness, onViewEvidence, onUpdate, updateDisabled, onDelete }) {
  const [viewOpen, setViewOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  if (!report) return null;
  const hasContent = hasReportContent(report);
  const incomplete = !hasContent || (report.status && report.status !== 'completed');
  const title = incomplete ? t.resultsIncompleteReport : t.resultsLatestReport;
  const findings = Array.isArray(report.findings) ? report.findings.filter((finding) => typeof finding?.text === 'string') : [];
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
        <Typography variant="subtitle1" fontWeight={700}>{title}</Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          <AdminActionButton startIcon={<VisibilityOutlined />} onClick={() => setViewOpen(true)}>{t.resultsViewReport}</AdminActionButton>
          {onDelete && <AdminActionButton startIcon={<DeleteOutline />} onClick={() => setDeleteOpen(true)}>{t.resultsDeleteReport}</AdminActionButton>}
        </Stack>
      </Stack>
      {incomplete && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t.resultsReportIncompleteHelp}</Typography>}
      {staleness?.stale && !incomplete && (
        <Alert severity="warning" sx={{ mt: 1 }} action={onUpdate ? <Button color="inherit" size="small" disabled={updateDisabled} onClick={onUpdate}>{t.resultsAnalyze}</Button> : null}>
          {staleness.reason === 'scope_changed' ? t.resultsReportStaleScope : t.resultsReportStaleData}
        </Alert>
      )}
      <Dialog open={viewOpen} onClose={() => setViewOpen(false)} fullWidth maxWidth="md">
        <DialogTitle>{title}</DialogTitle>
        <DialogContent dividers>
          {incomplete && <Alert severity="warning" sx={{ mb: 2 }}>{t.resultsReportIncompleteHelp}</Alert>}
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {[report.savedAt, report.provider, report.model].filter(Boolean).join(' · ')}
          </Typography>
          {typeof report.narrative === 'string' && report.narrative.trim() && (
            <Box sx={{ overflowWrap: 'anywhere', '& pre': { overflowX: 'auto' }, '& table': { display: 'block', overflowX: 'auto' } }}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{report.narrative}</ReactMarkdown>
            </Box>
          )}
          {findings.map((finding, index) => (
            <Box key={finding.id || index} sx={{ mb: 1 }}>
              <Typography variant="body2">{finding.text}</Typography>
              {onViewEvidence && <Button size="small" onClick={() => { setViewOpen(false); onViewEvidence(finding); }}>{t.resultsViewEvidence}</Button>}
            </Box>
          ))}
        </DialogContent>
        <DialogActions><Button onClick={() => setViewOpen(false)}>{t.resultsClose}</Button></DialogActions>
      </Dialog>
      <Dialog open={deleteOpen} onClose={() => setDeleteOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t.resultsDeleteReport}</DialogTitle>
        <DialogContent><Typography variant="body2">{t.resultsDeleteReportConfirm}</Typography></DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteOpen(false)}>{t.resultsCancel}</Button>
          <Button color="error" variant="contained" onClick={() => { setDeleteOpen(false); setViewOpen(false); onDelete?.(); }}>{t.resultsDeleteReport}</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

export function ResultsFilterShell({ open, onClose, t, children, onReset }) {
  const mobile = useMediaQuery('(max-width:600px)');
  if (mobile) {
    return (
      <Drawer anchor="bottom" open={open} onClose={onClose} slotProps={{ paper: { sx: { maxHeight: '90dvh', borderRadius: '16px 16px 0 0' } } }}>
        <Box sx={{ p: 2 }}>
          <Typography variant="h6">{t.resultsFilters}</Typography>
          {children}
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button onClick={onReset}>{t.resultsResetFilters}</Button>
            <Button variant="contained" onClick={onClose}>{t.resultsApplyFilters}</Button>
          </Stack>
        </Box>
      </Drawer>
    );
  }
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t.resultsFilters}</DialogTitle>
      <DialogContent>{children}</DialogContent>
      <DialogActions>
        <Button onClick={onReset}>{t.resultsResetFilters}</Button>
        <Button variant="contained" onClick={onClose}>{t.resultsApplyFilters}</Button>
      </DialogActions>
    </Dialog>
  );
}
